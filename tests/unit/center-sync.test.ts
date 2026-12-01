// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createNotificationCenter } from '@cloudlet/toast/center';
import type { NotificationCenterOptions, NotificationCenterStorage, NotificationCenterStoredEntry } from '@cloudlet/toast/center';
import type { Diagnostic, SemanticEvent } from '../../packages/toast/src/contracts/events.js';
import type { NotificationSpec } from '../../packages/toast/src/contracts/notifications.js';
import { decodeStored, encodeStored, newUid, type StoredRow } from '../../packages/toast/src/core/center-persist.js';
import { getCenterPort } from '../../packages/toast/src/core/center.js';
import { createDeferred } from '../support/deferred.js';
import { acknowledge, admit, attach, disposeHarnesses, harness } from '../support/controller-harness.js';

const NOW = 1_000_000;
const KEY = 'acme:sync';
const described = { kind: 'text' as const, text: 'More' };
/** One turn of the event loop: queued microtasks, settled promises and posted messages run. */
const turn = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/** A storage the tabs of one browser share, like `localStorage`, counting its calls. */
function sharedStorage(options: { readonly delay?: number } = {}) {
  const values = new Map<string, string>();
  const calls: string[] = [];
  const later = <T>(value: () => T): T | Promise<T> => options.delay === undefined ? value()
    : new Promise<T>((resolve) => setTimeout(() => resolve(value()), options.delay));
  const storage: NotificationCenterStorage = {
    getItem: (key) => { calls.push('getItem'); return later(() => values.get(key) ?? null); },
    setItem: (key, value) => { calls.push('setItem'); return later(() => { values.set(key, value); }) as void; },
    removeItem: (key) => { calls.push('removeItem'); return later(() => { values.delete(key); }) as void; },
  };
  const stored = () => {
    const value = values.get(KEY);
    return value === undefined ? undefined : JSON.parse(value) as { version: number; entries: (NotificationCenterStoredEntry & { uid: string })[];
      removed?: { uid: string; time: number }[] };
  };
  const writes = () => calls.filter((call) => call !== 'getItem').length;
  return { storage, values, calls, stored, writes };
}

/** A tab: a controller with an attached host and a center that keeps its entries in `storage`. */
function tab(storage: NotificationCenterStorage, extra: Omit<NotificationCenterOptions<unknown>, 'persist'> & {
  readonly revive?: NonNullable<NotificationCenterOptions<unknown>['persist']>['revive'];
} = {}) {
  const { revive, ...rest } = extra;
  const { controller, bridge } = harness();
  const center = createNotificationCenter(controller, { ...rest, persist: { key: KEY, storage, ...(revive ? { revive } : {}) } });
  const lease = attach(bridge);
  const events: SemanticEvent[] = [];
  controller.onEvent((event) => { events.push(event); });
  const show = (spec: NotificationSpec<unknown>) => {
    const handle = admit(controller, spec);
    if (bridge.getSnapshot().presentation?.handle === handle) acknowledge(bridge, lease, handle);
    return handle;
  };
  const titles = () => center.getSnapshot().entries.map((entry) => entry.content.title);
  const diagnostics = () => events.flatMap((event) => event.type === 'diagnostic' ? [(event as { diagnostic: Diagnostic }).diagnostic] : [])
    .map((item) => `${item.code}:${item.source}`);
  const port = getCenterPort(center as never);
  return { controller, bridge, center, show, events, titles, diagnostics, port };
}

/** Waits until the tabs stop writing: the storage's writes stay the same for a few turns. */
async function settle(storage: ReturnType<typeof sharedStorage>, quiet = 5): Promise<void> {
  let last = -1;
  let same = 0;
  for (let index = 0; index < 400 && same < quiet; index += 1) {
    await turn();
    const now = storage.calls.length;
    same = now === last ? same + 1 : 0;
    last = now;
  }
  if (same < quiet) throw new Error('The tabs never stopped writing to each other');
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
});
afterEach(() => {
  disposeHarnesses();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('the stored document', () => {
  const row = (uid: string, time: number, id = uid): StoredRow => ({ id, time, kind: 'info', priority: 'normal', title: id, rich: false,
    data: null, unseen: true, uid });

  it('gives each entry an identifier no other entry has', () => {
    const made = new Set(Array.from({ length: 1000 }, () => newUid()));
    expect(made.size).toBe(1000);
    for (const uid of made) expect(uid).toMatch(/^[0-9a-z]{28}$/);
  });

  it('writes the same text for the same entries in any order: newest first, then by identifier', () => {
    const entries = [row('b', NOW), row('a', NOW), row('c', NOW + 1)];
    const removed = [{ uid: 'x', time: NOW - 1 }, { uid: 'y', time: NOW }];
    const text = encodeStored(entries, removed);
    expect(encodeStored([...entries].reverse(), [...removed].reverse())).toBe(text);
    const decoded = decodeStored(text);
    if (decoded.problem !== undefined) throw new Error(decoded.problem);
    expect(decoded.entries.map((entry) => entry.uid)).toEqual(['c', 'a', 'b']);
    expect(decoded.removed).toEqual([{ uid: 'y', time: NOW }, { uid: 'x', time: NOW - 1 }]);
    // Without removals the field is left out.
    expect(JSON.parse(encodeStored(entries))).not.toHaveProperty('removed');
  });

  it('keeps the newest 100 entries and the newest 200 removals', () => {
    const entries = Array.from({ length: 130 }, (_, index) => row(`e${index}`, NOW - index));
    const removed = Array.from({ length: 250 }, (_, index) => ({ uid: `r${index}`, time: NOW - index }));
    const decoded = decodeStored(encodeStored(entries, removed));
    if (decoded.problem !== undefined) throw new Error(decoded.problem);
    expect(decoded.entries).toHaveLength(100);
    expect(decoded.entries.at(-1)!.uid).toBe('e99');
    expect(decoded.removed).toHaveLength(200);
    expect(decoded.removed.at(-1)!.uid).toBe('r199');
  });

  it('reads an entry without an identifier by its id, and writes it back the same way', () => {
    const text = '{"version":1,"entries":[{"id":"a","time":1,"kind":"info","priority":"normal","title":"A","rich":false,"data":null,"unseen":true},'
      + '{"id":"a","time":0,"kind":"info","priority":"normal","title":"Again","rich":false,"data":null,"unseen":true}]}';
    const decoded = decodeStored(text);
    if (decoded.problem !== undefined) throw new Error(decoded.problem);
    // The second has the same id, so the same identifier: left out, as before identifiers.
    expect(decoded.entries.map((entry) => entry.title)).toEqual(['A']);
    expect(decoded.skipped).toBe(1);
    expect(encodeStored(decoded.entries)).toBe('{"version":1,"entries":[{"id":"a","time":1,"kind":"info","priority":"normal","title":"A","rich":false,"data":null,"unseen":true}]}');
  });

  it('keeps entries with the same id and different identifiers, and leaves out a repeated identifier', () => {
    const decoded = decodeStored(encodeStored([row('u1', NOW, 'cloudlet-1:notification-1'), row('u2', NOW - 1, 'cloudlet-1:notification-1')]));
    if (decoded.problem !== undefined) throw new Error(decoded.problem);
    expect(decoded.entries.map((entry) => entry.uid)).toEqual(['u1', 'u2']);
    const twice = JSON.stringify({ version: 1, entries: [row('u1', NOW), row('u1', NOW - 1)], removed: [{ uid: '' }, 'x', { uid: 'r', time: 5 }] });
    const read = decodeStored(twice);
    if (read.problem !== undefined) throw new Error(read.problem);
    expect(read.entries).toHaveLength(1);
    expect(read.skipped).toBe(1);
    // A removal that is not one is left out silently.
    expect(read.removed).toEqual([{ uid: 'r', time: 5 }]);
  });

  it('never gives revive the identifier', async () => {
    const s = sharedStorage();
    s.values.set(KEY, encodeStored([row('secret-uid', NOW, 'a')]));
    const revive = vi.fn((_stored: NotificationCenterStoredEntry) => undefined);
    tab(s.storage, { revive });
    await settle(s);
    expect(revive).toHaveBeenCalledTimes(1);
    expect(revive.mock.calls[0]![0]).not.toHaveProperty('uid');
  });
});

describe('two tabs of one browser', () => {
  it('brings a notification of one tab into the other quietly: no toast, counted as unseen, through revive', async () => {
    const s = sharedStorage();
    const revive = vi.fn(() => undefined);
    const a = tab(s.storage);
    const b = tab(s.storage, { revive });
    await settle(s);
    a.show({ title: 'Deploy finished', description: described, data: { run: 7 } });
    await settle(s);
    expect(b.titles()).toEqual(['Deploy finished']);
    expect(b.center.getSnapshot().unseen).toBe(1);
    // No toast in the other tab: the entry is in its center only.
    expect(b.center.getSnapshot().entries[0]!.toast).toBe(false);
    expect(b.bridge.getSnapshot().presentation).toBeNull();
    expect(revive).toHaveBeenCalledWith(expect.objectContaining({ title: 'Deploy finished', data: { run: 7 } }));
    const admitted = b.events.filter((event) => event.type === 'admitted');
    expect(admitted).toHaveLength(1);
    expect(admitted[0]!.source).toBe('system');
    expect(a.center.getSnapshot().entries[0]!.toast).toBe(true);
  });

  it('removes in every tab what one tab removed: one entry, a group, everything', async () => {
    const s = sharedStorage();
    const a = tab(s.storage);
    const b = tab(s.storage);
    await settle(s);
    a.center.add({ id: 'one', title: 'One', time: NOW - 5 });
    a.center.add({ id: 'two', title: 'Two', time: NOW - 4, group: 'deploys' });
    a.center.add({ id: 'three', title: 'Three', time: NOW - 3, group: 'deploys' });
    a.center.add({ id: 'four', title: 'Four', time: NOW - 2 });
    await settle(s);
    expect(b.titles()).toEqual(['Four', 'Three', 'Two', 'One']);
    const one = b.center.getSnapshot().entries.find((entry) => entry.handle.id === 'one')!;
    expect(b.port.dismiss(one.handle, 'close-button')).toEqual({ status: 'applied' });
    await settle(s);
    expect(a.titles()).toEqual(['Four', 'Three', 'Two']);
    const closed = a.events.filter((event) => event.type === 'closed');
    expect(closed).toHaveLength(1);
    expect(closed[0]).toMatchObject({ reason: 'clear', source: 'system' });
    expect(a.port.clearGroup('deploys')).toEqual({ status: 'cleared', count: 2 });
    await settle(s);
    expect(b.titles()).toEqual(['Four']);
    b.center.clear();
    await settle(s);
    expect(a.titles()).toEqual([]);
    expect(s.stored()!.entries).toEqual([]);
    expect(s.stored()!.removed!.map((item) => item.time).sort()).toEqual([NOW - 5, NOW - 4, NOW - 3, NOW - 2].sort());
  });

  it('sees in every tab what one tab saw, and never takes it back', async () => {
    const s = sharedStorage();
    const a = tab(s.storage);
    const b = tab(s.storage);
    await settle(s);
    a.center.add({ id: 'x', title: 'X', time: NOW - 2 });
    b.center.add({ id: 'y', title: 'Y', time: NOW - 1 });
    await settle(s);
    expect([a.center.getSnapshot().unseen, b.center.getSnapshot().unseen]).toEqual([2, 2]);
    a.center.open();
    await settle(s);
    expect(b.center.getSnapshot().unseen).toBe(0);
    expect(s.stored()!.entries.map((entry) => entry.unseen)).toEqual([false, false]);
    // A document that says unseen again does not make a seen entry unseen.
    const unseenAgain = s.stored()!;
    s.values.set(KEY, JSON.stringify({ ...unseenAgain, entries: unseenAgain.entries.map((entry) => ({ ...entry, unseen: true })) }));
    a.center.add({ id: 'z', title: 'Z', time: NOW });
    await settle(s);
    expect(b.center.getSnapshot().unseen).toBe(0);
    expect(s.stored()!.entries.map((entry) => [entry.id, entry.unseen])).toEqual([['z', false], ['y', false], ['x', false]]);
  });

  it('keeps what arrives from another tab unseen in the open center of a hidden page, until it opens again', async () => {
    const s = sharedStorage();
    const a = tab(s.storage);
    const b = tab(s.storage);
    await settle(s);
    b.center.open();
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    a.center.add({ id: 'x', title: 'X', time: NOW });
    await settle(s);
    expect(b.titles()).toEqual(['X']);
    expect(b.center.getSnapshot().unseen).toBe(1);
    // An arrival of its own, open as it is, does not see the one from the other tab.
    b.center.add({ id: 'own', title: 'Own', time: NOW + 1 });
    await settle(s);
    expect(b.center.getSnapshot().unseen).toBe(1);
    expect(a.center.getSnapshot().unseen).toBe(1);
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    b.center.close();
    b.center.open();
    await settle(s);
    expect([a.center.getSnapshot().unseen, b.center.getSnapshot().unseen]).toEqual([0, 0]);
  });

  it('sees at once what arrives in the open center of a visible page', async () => {
    const s = sharedStorage();
    const a = tab(s.storage);
    const b = tab(s.storage);
    await settle(s);
    b.center.open();
    a.center.add({ id: 'x', title: 'X', time: NOW });
    await settle(s);
    expect([a.center.getSnapshot().unseen, b.center.getSnapshot().unseen]).toEqual([0, 0]);
  });

  it('loses nothing when two tabs write at the same moment', async () => {
    const s = sharedStorage();
    const a = tab(s.storage);
    const b = tab(s.storage);
    await settle(s);
    // Both write before either hears the other: B's text replaces A's in the storage.
    a.center.add({ id: 'x', title: 'X', time: NOW - 1 });
    b.center.add({ id: 'y', title: 'Y', time: NOW });
    await settle(s);
    expect(a.titles()).toEqual(['Y', 'X']);
    expect(b.titles()).toEqual(['Y', 'X']);
    expect(s.stored()!.entries.map((entry) => entry.id)).toEqual(['y', 'x']);
  });

  it('loses nothing when the same race happens with notifications the controller numbered', async () => {
    const s = sharedStorage();
    const a = tab(s.storage);
    const b = tab(s.storage);
    await settle(s);
    // In two tabs both controllers give the first notification the same id (one process gives each
    // controller a number of its own, so the ids are given here as the controllers would).
    const numbered = 'cloudlet-1:notification-1';
    a.center.add({ id: numbered, title: 'X', time: NOW - 1 });
    b.center.add({ id: numbered, title: 'Y', time: NOW });
    await settle(s);
    expect(a.titles().sort()).toEqual(['X', 'Y']);
    expect(b.titles().sort()).toEqual(['X', 'Y']);
    expect(s.stored()!.entries.map((entry) => entry.title)).toEqual(['Y', 'X']);
  });

  it('stops writing once the tabs agree, and a change that changes nothing writes nothing', async () => {
    const s = sharedStorage();
    const a = tab(s.storage);
    const b = tab(s.storage);
    const c = tab(s.storage);
    await settle(s);
    a.center.add({ id: 'x', title: 'X', time: NOW - 2 });
    b.center.add({ id: 'y', title: 'Y', time: NOW - 1 });
    c.show({ title: 'Z', description: described });
    await settle(s, 20);
    const writes = s.writes();
    // Each tab wrote its own entry, and at most once more to take in the others.
    expect(writes).toBeLessThanOrEqual(6);
    for (let index = 0; index < 20; index += 1) await turn();
    expect(s.writes()).toBe(writes);
    expect(new Set([a.titles().join(), b.titles().join(), c.titles().join()]).size).toBe(1);
  });

  it('treats one notification with the app id in two tabs as one', async () => {
    const s = sharedStorage();
    const a = tab(s.storage);
    const b = tab(s.storage);
    await settle(s);
    // Both tabs heard the same push from the server and show it with the same id.
    a.show({ id: 'order-42', title: 'Order 42 shipped', description: described });
    b.show({ id: 'order-42', title: 'Order 42 shipped', description: described });
    await settle(s);
    expect(a.titles()).toEqual(['Order 42 shipped']);
    expect(b.titles()).toEqual(['Order 42 shipped']);
    expect(s.stored()!.entries).toHaveLength(1);
    // Both keep the same identifier, so removing it in one tab removes it in the other.
    a.center.clear();
    await settle(s);
    expect(b.titles()).toEqual([]);
  });

  it('keeps the center at its capacity, and the newest entries', async () => {
    const s = sharedStorage();
    const a = tab(s.storage);
    const b = tab(s.storage);
    await settle(s);
    for (let index = 0; index < 100; index += 1) a.center.add({ id: `a${index}`, title: `A${index}`, time: NOW - 1000 + index });
    await settle(s);
    expect(b.titles()).toHaveLength(100);
    for (let index = 0; index < 5; index += 1) b.center.add({ id: `b${index}`, title: `B${index}`, time: NOW + index });
    await settle(s, 20);
    expect(a.titles()).toHaveLength(100);
    expect(a.titles().slice(0, 5)).toEqual(['B4', 'B3', 'B2', 'B1', 'B0']);
    expect(a.titles().at(-1)).toBe('A5');
    expect(b.titles()).toEqual(a.titles());
    expect(s.stored()!.entries).toHaveLength(100);
    // The center closed the oldest for its capacity: that is not a removal.
    expect(s.stored()!.removed).toBeUndefined();
  });

  it('does not pass on a later change of the text, and does not write the old text back', async () => {
    const s = sharedStorage();
    const a = tab(s.storage);
    const b = tab(s.storage);
    await settle(s);
    const handle = a.show({ title: 'Uploading 1 file', description: described });
    await settle(s);
    a.controller.update(handle, { title: 'Uploaded 1 file' });
    await settle(s);
    expect(b.titles()).toEqual(['Uploading 1 file']);
    expect(s.stored()!.entries[0]!.title).toBe('Uploaded 1 file');
    b.center.add({ id: 'later', title: 'Later', time: NOW + 1 });
    await settle(s);
    expect(s.stored()!.entries.map((entry) => entry.title)).toEqual(['Later', 'Uploaded 1 file']);
  });

  it('keeps in the storage an entry whose operation is in progress again here', async () => {
    const s = sharedStorage();
    const a = tab(s.storage);
    const b = tab(s.storage);
    await settle(s);
    const attempts = [createDeferred<number>(), createDeferred<number>()];
    let attempt = 0;
    const operation = a.controller.track(() => attempts[attempt++]!.promise, { id: 'upload', pending: { title: 'Uploading' },
      success: { title: 'Uploaded' }, error: { title: 'Upload failed', description: described } });
    attempts[0]!.reject(new Error('Offline'));
    await settle(s);
    expect(b.titles()).toEqual(['Upload failed']);
    expect(operation.retry().status).toBe('started');
    await settle(s);
    expect(a.titles()).toEqual(['Uploading']);
    expect(s.stored()!.entries.map((entry) => entry.title)).toEqual(['Upload failed']);
    expect(b.titles()).toEqual(['Upload failed']);
  });

  it('removes in every tab an entry the app drops through revive', async () => {
    const s = sharedStorage();
    const a = tab(s.storage);
    await settle(s);
    a.center.add({ id: 'old', title: 'Old', time: NOW - 1, data: { version: 1 } });
    a.center.add({ id: 'new', title: 'New', time: NOW, data: { version: 2 } });
    await settle(s);
    const b = tab(s.storage, { revive: (stored) => (stored.data as { version: number }).version < 2 ? null : undefined });
    await settle(s);
    expect(b.titles()).toEqual(['New']);
    expect(a.titles()).toEqual(['New']);
    expect(s.stored()!.entries.map((entry) => entry.id)).toEqual(['new']);
  });

  it('works the same over a storage that answers with promises', async () => {
    const s = sharedStorage({ delay: 3 });
    const a = tab(s.storage);
    const b = tab(s.storage);
    await settle(s, 10);
    a.center.add({ id: 'x', title: 'X', time: NOW - 1 });
    b.center.add({ id: 'y', title: 'Y', time: NOW });
    await settle(s, 10);
    expect(a.titles()).toEqual(['Y', 'X']);
    expect(b.titles()).toEqual(['Y', 'X']);
    b.center.clear();
    await settle(s, 10);
    expect(a.titles()).toEqual([]);
  });

  it('stops touching the storage after a reading that fails, with one diagnostic', async () => {
    const s = sharedStorage();
    const a = tab(s.storage);
    let fail = false;
    const flaky: NotificationCenterStorage = {
      getItem: (key) => { if (fail) throw new Error('Blocked'); return s.storage.getItem(key); },
      setItem: (key, value) => s.storage.setItem(key, value),
      removeItem: (key) => s.storage.removeItem!(key),
    };
    const b = tab(flaky);
    await settle(s);
    fail = true;
    a.center.add({ id: 'x', title: 'X', time: NOW - 1 });
    await settle(s);
    expect(b.titles()).toEqual([]);
    expect(b.diagnostics()).toEqual(['callback-error:center.storage']);
    fail = false;
    b.center.add({ id: 'y', title: 'Y', time: NOW });
    a.center.add({ id: 'z', title: 'Z', time: NOW + 1 });
    await settle(s);
    // B neither writes Y nor reads Z until the page is loaded again.
    expect(b.titles()).toEqual(['Y']);
    expect(s.stored()!.entries.map((entry) => entry.id)).toEqual(['z', 'x']);
  });

  it('stops hearing the other tabs once its controller is disposed', async () => {
    const s = sharedStorage();
    const a = tab(s.storage);
    const b = tab(s.storage);
    await settle(s);
    b.controller.dispose();
    const reads = s.calls.filter((call) => call === 'getItem').length;
    a.center.add({ id: 'x', title: 'X', time: NOW });
    await settle(s);
    expect(s.calls.filter((call) => call === 'getItem').length).toBe(reads);
  });

  it('without BroadcastChannel keeps its entries, and hears the storage event of localStorage only', async () => {
    vi.stubGlobal('BroadcastChannel', undefined);
    const s = sharedStorage();
    const a = tab(s.storage);
    const b = tab(s.storage);
    await settle(s);
    a.center.add({ id: 'x', title: 'X', time: NOW });
    await settle(s);
    // A storage of the app's own tells no one without a channel.
    expect(b.titles()).toEqual([]);
    expect(s.stored()!.entries.map((entry) => entry.id)).toEqual(['x']);
    // The browser fires `storage` in the other tabs when localStorage changes: another key is not heard,
    // this key or a whole storage emptied is.
    const reads = () => s.calls.filter((call) => call === 'getItem').length;
    const before = reads();
    window.dispatchEvent(new StorageEvent('storage', { key: 'another' }));
    await settle(s);
    expect(reads()).toBe(before);
    window.dispatchEvent(new StorageEvent('storage', { key: KEY }));
    await settle(s);
    expect(b.titles()).toEqual(['X']);
    a.center.clear();
    await settle(s);
    window.dispatchEvent(new StorageEvent('storage', { key: null }));
    await settle(s);
    expect(b.titles()).toEqual([]);
  });

  it('stops listening to the storage event once its controller is disposed', async () => {
    vi.stubGlobal('BroadcastChannel', undefined);
    const removed = vi.spyOn(window, 'removeEventListener');
    const s = sharedStorage();
    const a = tab(s.storage);
    await settle(s);
    a.controller.dispose();
    expect(removed).toHaveBeenCalledWith('storage', expect.any(Function));
  });
});
