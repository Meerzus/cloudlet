// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createNotificationCenter } from '@cloudlet/toast/center';
import type { NotificationCenterOptions, NotificationCenterStorage } from '@cloudlet/toast/center';
import type { Diagnostic } from '../../packages/toast/src/contracts/events.js';
import type { FormAction, NotificationSpec } from '../../packages/toast/src/contracts/notifications.js';
import { getCenterPort } from '../../packages/toast/src/core/center.js';
import { createDeferred } from '../support/deferred.js';
import { acknowledge, admit, attach, disposeHarnesses, harness } from '../support/controller-harness.js';

const NOW = 1_000_000;
const KEY = 'acme:notifications';
const described = { kind: 'text' as const, text: 'More' };
/** Lets queued microtasks and settled promises run. */
const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/** A storage that records every call and keeps values like `localStorage`. */
function spyStorage(options: { readonly remove?: boolean } = {}) {
  const values = new Map<string, string>();
  const calls: [string, ...string[]][] = [];
  const storage: NotificationCenterStorage = {
    getItem: vi.fn((key: string) => { calls.push(['getItem', key]); return values.get(key) ?? null; }),
    setItem: vi.fn((key: string, value: string) => { calls.push(['setItem', key, value]); values.set(key, value); }),
    ...(options.remove === false ? {} : { removeItem: vi.fn((key: string) => { calls.push(['removeItem', key]); values.delete(key); }) }),
  };
  /** The stored document, parsed; undefined without the key. */
  const stored = () => {
    const value = values.get(KEY);
    return value === undefined ? undefined : JSON.parse(value) as { version: number; entries: Record<string, unknown>[] };
  };
  return { storage, values, calls, stored };
}

/** A controller with a center that keeps its entries, an attached host and its diagnostics. */
function connected(persist: NotificationCenterOptions<unknown>['persist'], extra: Omit<NotificationCenterOptions<unknown>, 'persist'> = {}) {
  const { controller, bridge, clock } = harness();
  const center = createNotificationCenter(controller, { ...extra, ...(persist ? { persist } : {}) });
  const lease = attach(bridge);
  const diagnostics: Diagnostic[] = [];
  controller.onEvent((event) => { if (event.type === 'diagnostic') diagnostics.push(event.diagnostic); });
  const show = (spec: NotificationSpec<unknown>) => {
    const handle = admit(controller, spec);
    if (bridge.getSnapshot().presentation?.handle === handle) acknowledge(bridge, lease, handle);
    return handle;
  };
  const reports = () => diagnostics.map((item) => `${item.code}:${item.source}`);
  return { controller, bridge, clock, center, show, diagnostics, reports };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  localStorage.clear();
});
afterEach(() => {
  disposeHarnesses();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
});

describe('a center without persist', () => {
  it('never touches localStorage', async () => {
    const access = vi.spyOn(globalThis, 'localStorage', 'get');
    const set = vi.spyOn(Storage.prototype, 'setItem');
    const remove = vi.spyOn(Storage.prototype, 'removeItem');
    const t = connected(undefined);
    t.center.add({ title: 'Invoice', time: NOW - 1000 });
    t.show({ title: 'Saved', description: described });
    t.center.open();
    t.center.clear();
    await flush();
    expect(access).not.toHaveBeenCalled();
    expect(set).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
  });
});

describe('what a center writes', () => {
  it('writes the entries newest first in the version 1 format, data only', async () => {
    const s = spyStorage();
    const t = connected({ key: KEY, storage: s.storage }, { groupBy: () => 'by-app' });
    const run = vi.fn();
    t.center.add({ id: 'backend-1', title: 'Invoice paid', time: NOW - 60_000, kind: 'success', priority: 'high', group: 'billing',
      description: described, data: { invoice: 'INV-1', lines: [1, 2] },
      action: { kind: 'link', label: 'Open', href: '/invoices/1', target: '_blank', rel: 'noopener' } });
    t.center.add({ id: 'command', title: 'Deploy', time: NOW - 30_000, icon: { glyph: 'rocket' }, duration: null, attention: 'open',
      announcementPriority: 'assertive', progress: { kind: 'determinate', value: 0.5 },
      action: { kind: 'command', label: 'Undo', run, agent: 'allow' }, description: { kind: 'rich', content: { node: 'b' }, announcement: 'Bold text' } });
    t.center.add({ id: 'form', title: 'Reply', time: NOW - 10_000, action: { kind: 'form', label: 'Send', run,
      fields: [{ name: 'reply', kind: 'text', label: 'Reply', defaultValue: 'Hi' }] } });
    t.center.add({ id: 'plain', title: 'Plain', time: NOW - 90_000, action: { kind: 'link', label: 'Docs', href: 'https://example.com' } });
    expect(s.calls).toEqual([]);
    await flush();
    expect(s.calls.map(([method, key]) => [method, key])).toEqual([['getItem', KEY], ['setItem', KEY]]);
    expect(s.stored()).toEqual({ version: 1, entries: [
      { id: 'form', time: NOW - 10_000, kind: 'info', priority: 'normal', title: 'Reply', rich: false,
        action: { kind: 'form', label: 'Send' }, data: null, unseen: true, uid: expect.any(String) },
      { id: 'command', time: NOW - 30_000, kind: 'info', priority: 'normal', title: 'Deploy', description: 'Bold text', rich: true,
        action: { kind: 'command', label: 'Undo' }, data: null, unseen: true, uid: expect.any(String) },
      { id: 'backend-1', time: NOW - 60_000, kind: 'success', priority: 'high', title: 'Invoice paid', description: 'More', rich: false,
        group: 'billing', action: { kind: 'link', label: 'Open', href: '/invoices/1', target: '_blank', rel: 'noopener' },
        data: { invoice: 'INV-1', lines: [1, 2] }, unseen: true, uid: expect.any(String) },
      { id: 'plain', time: NOW - 90_000, kind: 'info', priority: 'normal', title: 'Plain', rich: false,
        action: { kind: 'link', label: 'Docs', href: 'https://example.com' }, data: null, unseen: true, uid: expect.any(String) },
    ] });
    // The fields come in one order, so the same entries always write the same text.
    expect(Object.keys(s.stored()!.entries[2]!)).toEqual(['id', 'time', 'kind', 'priority', 'title', 'description', 'rich', 'group', 'action', 'data', 'unseen', 'uid']);
    // Each entry has an identifier of its own, which no other notification in any tab has.
    expect(new Set(s.stored()!.entries.map((entry) => entry.uid)).size).toBe(4);
    expect(run).not.toHaveBeenCalled();
  });

  it('stores live toasts that go to the center, and what was seen once the center opens', async () => {
    const s = spyStorage();
    const t = connected({ key: KEY, storage: s.storage });
    const live = t.show({ title: 'Live', description: described });
    t.show({ title: 'Toast only' });
    await flush();
    expect(s.stored()!.entries.map((entry) => [entry.id, entry.unseen])).toEqual([[live.id, true]]);
    t.center.open();
    await flush();
    expect(s.stored()!.entries.map((entry) => [entry.id, entry.unseen])).toEqual([[live.id, false]]);
    t.center.add({ id: 'while-open', title: 'While open', time: NOW + 1 });
    await flush();
    expect(s.stored()!.entries.map((entry) => [entry.id, entry.unseen])).toEqual([['while-open', false], [live.id, false]]);
  });

  it('leaves out an operation in progress and the loading kind, and stores a settled operation as it ended', async () => {
    const s = spyStorage();
    const t = connected({ key: KEY, storage: s.storage });
    const work = createDeferred<number>();
    const operation = t.controller.track(work.promise, { id: 'upload', pending: { title: 'Uploading', description: described },
      success: { title: 'Uploaded', description: { kind: 'text', text: 'Three files' } }, error: { title: 'Failed' } });
    expect(operation.admission.status).toBe('created');
    t.center.add({ id: 'spinner', title: 'Waiting', kind: 'loading', time: NOW - 5 });
    t.center.add({ id: 'done', title: 'Done', time: NOW - 10 });
    await flush();
    expect(s.stored()!.entries.map((entry) => entry.id)).toEqual(['done']);
    work.resolve(3);
    await flush();
    expect(s.stored()!.entries).toEqual([
      { id: 'upload', time: NOW, kind: 'success', priority: 'normal', title: 'Uploaded', description: 'Three files', rich: false, data: null, unseen: true,
        uid: expect.any(String) },
      expect.objectContaining({ id: 'done' }),
    ]);
  });

  it('never writes what a person typed into a form', async () => {
    const s = spyStorage();
    const t = connected({ key: KEY, storage: s.storage });
    const form: FormAction = { kind: 'form', label: 'Send', run: vi.fn(), fields: [{ name: 'reply', kind: 'text', label: 'Reply', defaultValue: 'Draft' }] };
    const handle = t.show({ title: 'Message', action: form, data: { thread: 7 } });
    t.center.open();
    expect(getCenterPort(t.center as never).setFormValue(handle, 'reply', 'my secret answer')).toEqual({ status: 'applied' });
    t.center.add({ id: 'later', title: 'Later', time: NOW + 1 });
    await flush();
    const written = s.calls.filter(([method]) => method === 'setItem').map(([, , value]) => value).join('\n');
    expect(written).toContain('"thread":7');
    expect(written).not.toContain('my secret answer');
    expect(written).not.toContain('Draft');
  });

  it('writes once for several changes in one task, and not at all when the text would not change', async () => {
    const s = spyStorage();
    const t = connected({ key: KEY, storage: s.storage });
    t.center.add({ id: 'a', title: 'A', time: NOW - 3 });
    t.center.add({ id: 'b', title: 'B', time: NOW - 2 });
    const live = t.show({ title: 'C', description: described });
    await flush();
    expect(s.calls.filter(([method]) => method === 'setItem')).toHaveLength(1);
    expect(s.stored()!.entries.map((entry) => entry.id)).toEqual([live.id, 'b', 'a']);
    // Progress belongs to the toast: the entry changes, the stored text does not.
    t.controller.update(live, { progress: { kind: 'determinate', value: 0.5 } });
    t.controller.update(live, { icon: { glyph: 'new' } });
    await flush();
    expect(s.calls.filter(([method]) => method === 'setItem')).toHaveLength(1);
    // Opening with nothing unseen left changes nothing stored either.
    t.center.open();
    await flush();
    t.center.close();
    t.center.open();
    await flush();
    expect(s.calls.filter(([method]) => method === 'setItem')).toHaveLength(2);
    // The stored entries are read once, when the center connects.
    expect(s.calls.filter(([method]) => method === 'getItem')).toHaveLength(1);
  });

  it('keeps no text once the center is cleared, only what other tabs need to remove the same entries', async () => {
    const s = spyStorage();
    const t = connected({ key: KEY, storage: s.storage });
    t.center.add({ id: 'a', title: 'A', time: NOW });
    await flush();
    const uid = s.stored()!.entries[0]!.uid;
    t.center.clear();
    await flush();
    expect(s.calls.at(-1)).toEqual(['setItem', KEY, expect.any(String)]);
    expect(s.stored()).toEqual({ version: 1, entries: [], removed: [{ uid, time: NOW }] });
    expect(s.values.get(KEY)).not.toContain('"A"');
  });

  it('removes the key when it has nothing to keep, or writes an empty list to a storage without removeItem', async () => {
    const stale = '{"version":1,"entries":[{"id":"stale"}]}';
    const s = spyStorage();
    s.values.set(KEY, stale);
    connected({ key: KEY, storage: s.storage });
    await flush();
    expect(s.calls.at(-1)).toEqual(['removeItem', KEY]);
    expect(s.values.has(KEY)).toBe(false);

    const bare = spyStorage({ remove: false });
    bare.values.set(KEY, stale);
    connected({ key: KEY, storage: bare.storage });
    await flush();
    expect(bare.values.get(KEY)).toBe('{"version":1,"entries":[]}');
  });

  it('keeps what it wrote when the controller is disposed', async () => {
    const s = spyStorage();
    const t = connected({ key: KEY, storage: s.storage });
    t.center.add({ id: 'a', title: 'A', time: NOW });
    await flush();
    t.center.add({ id: 'b', title: 'B', time: NOW + 1 });
    t.controller.dispose();
    await flush();
    // The change before `dispose()` in the same task is written; the disposal's closing is not.
    expect(s.stored()!.entries.map((entry) => entry.id)).toEqual(['b', 'a']);
    expect(s.calls.map(([method]) => method)).toEqual(['getItem', 'setItem', 'setItem']);
  });

  it('writes to localStorage by default', async () => {
    const t = connected({ key: KEY });
    t.center.add({ id: 'a', title: 'A', time: NOW, data: ['x'] });
    await flush();
    expect(JSON.parse(localStorage.getItem(KEY)!)).toEqual({ version: 1, entries: [
      { id: 'a', time: NOW, kind: 'info', priority: 'normal', title: 'A', rich: false, data: ['x'], unseen: true, uid: expect.any(String) },
    ] });
    t.center.clear();
    await flush();
    expect(JSON.parse(localStorage.getItem(KEY)!)).toEqual({ version: 1, entries: [], removed: [{ uid: expect.any(String), time: NOW }] });
  });

  it('uses the storage it is given instead of localStorage', async () => {
    const s = spyStorage();
    const set = vi.spyOn(Storage.prototype, 'setItem');
    const t = connected({ key: KEY, storage: s.storage });
    t.center.add({ id: 'a', title: 'A', time: NOW });
    await flush();
    expect(s.stored()!.entries).toHaveLength(1);
    expect(set).not.toHaveBeenCalled();
    expect(localStorage.length).toBe(0);
  });
});

describe('a write that fails', () => {
  it('reports one diagnostic until a write succeeds, and the center goes on in memory', async () => {
    const s = spyStorage();
    const quota = new DOMException('Quota exceeded', 'QuotaExceededError');
    let full = true;
    s.storage.setItem = vi.fn((key: string, value: string) => { if (full) throw quota; s.values.set(key, value); });
    const t = connected({ key: KEY, storage: s.storage });
    t.center.add({ id: 'a', title: 'A', time: NOW });
    await flush();
    t.center.add({ id: 'b', title: 'B', time: NOW + 1 });
    await flush();
    expect(t.reports()).toEqual(['callback-error:center.storage']);
    expect(t.diagnostics[0]).toMatchObject({ message: 'center.storage failed', error: quota });
    expect(t.center.getSnapshot().entries.map((entry) => entry.handle.id)).toEqual(['b', 'a']);
    full = false;
    t.center.add({ id: 'c', title: 'C', time: NOW + 2 });
    await flush();
    expect(s.stored()!.entries.map((entry) => entry.id)).toEqual(['c', 'b', 'a']);
    full = true;
    t.center.add({ id: 'd', title: 'D', time: NOW + 3 });
    await flush();
    expect(t.reports()).toEqual(['callback-error:center.storage', 'callback-error:center.storage']);
  });

  it('reports a rejected promise instead of leaving it unhandled', async () => {
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    try {
      const failure = new Error('Offline');
      const storage: NotificationCenterStorage = { getItem: () => null, setItem: vi.fn(() => Promise.reject(failure)) };
      const t = connected({ key: KEY, storage });
      t.center.add({ id: 'a', title: 'A', time: NOW });
      await flush();
      await flush();
      expect(t.diagnostics).toMatchObject([{ code: 'callback-error', source: 'center.storage', error: failure }]);
      expect(unhandled).not.toHaveBeenCalled();
      // The text the storage refused is written again with the next change.
      t.center.add({ id: 'b', title: 'B', time: NOW + 1 });
      await flush();
      expect(storage.setItem).toHaveBeenCalledTimes(2);
    } finally {
      process.off('unhandledRejection', unhandled);
    }
  });

  it('keeps nothing when reading localStorage throws, and says so once', async () => {
    const blocked = new DOMException('The operation is insecure.', 'SecurityError');
    const access = vi.spyOn(globalThis, 'localStorage', 'get').mockImplementation(() => { throw blocked; });
    const t = connected({ key: KEY });
    t.center.add({ id: 'a', title: 'A', time: NOW });
    await flush();
    t.center.add({ id: 'b', title: 'B', time: NOW + 1 });
    await flush();
    expect(access).toHaveBeenCalledTimes(1);
    expect(t.diagnostics).toMatchObject([{ code: 'callback-error', source: 'center.storage', error: blocked }]);
    expect(t.center.getSnapshot().entries).toHaveLength(2);
  });
});

describe('on the server', () => {
  it('calls no storage where there is no document', async () => {
    vi.stubGlobal('document', undefined);
    const access = vi.spyOn(globalThis, 'localStorage', 'get');
    const s = spyStorage();
    const own = connected({ key: KEY, storage: s.storage });
    const local = connected({ key: KEY });
    for (const t of [own, local]) {
      t.center.add({ id: 'a', title: 'A', time: NOW });
      t.show({ title: 'Live', description: described });
      t.center.open();
      t.center.clear();
    }
    await flush();
    expect(s.calls).toEqual([]);
    expect(access).not.toHaveBeenCalled();
  });
});

describe('the persist setting', () => {
  it('throws a TypeError naming each problem', () => {
    const create = (persist: unknown) => () => createNotificationCenter(harness().controller, { persist } as never);
    expect(create(null)).toThrow(new TypeError('persist: Expected a plain object'));
    expect(create('key')).toThrow(new TypeError('persist: Expected a plain object'));
    expect(create(new (class Persist { key = KEY })())).toThrow(new TypeError('persist: Expected a plain object'));
    expect(create({})).toThrow(new TypeError('persist.key: Expected a nonempty string'));
    expect(create({ key: '' })).toThrow(new TypeError('persist.key: Expected a nonempty string'));
    expect(create({ key: 7 })).toThrow(new TypeError('persist.key: Expected a nonempty string'));
    expect(create({ key: KEY, storage: null })).toThrow(new TypeError('persist.storage: Expected an object with getItem and setItem functions'));
    expect(create({ key: KEY, storage: { getItem: () => null } })).toThrow(new TypeError('persist.storage: Expected an object with getItem and setItem functions'));
    expect(create({ key: KEY, storage: { getItem: () => null, setItem: () => {}, removeItem: 'no' } }))
      .toThrow(new TypeError('persist.storage.removeItem: Expected a function'));
    expect(create({ key: KEY, revive: {} })).toThrow(new TypeError('persist.revive: Expected a function'));
    expect(create({ key: KEY, ttl: 10, [Symbol('x')]: 1 })).toThrow(new TypeError('persist.ttl: Unknown field; persist.Symbol(x): Unknown field'));
    expect(() => createNotificationCenter(harness().controller, { groupBy: 1, persist: { key: '' } } as never))
      .toThrow(new TypeError('groupBy: Expected a function; persist.key: Expected a nonempty string'));
  });

  it('takes localStorage, sessionStorage and optional fields given as undefined', () => {
    for (const persist of [{ key: KEY, storage: localStorage }, { key: KEY, storage: sessionStorage, revive: () => undefined },
      { key: KEY, storage: undefined, revive: undefined }]) {
      // Optional fields given as undefined are taken at runtime, as the other settings are.
      expect(() => createNotificationCenter(harness().controller, { persist } as never)).not.toThrow();
    }
  });

  it('keeps the setting of the first call on the same controller', async () => {
    const first = spyStorage();
    const second = spyStorage();
    const { controller } = harness();
    const center = createNotificationCenter(controller, { persist: { key: KEY, storage: first.storage } });
    expect(createNotificationCenter(controller, { persist: { key: 'other', storage: second.storage } })).toBe(center);
    center.add({ id: 'a', title: 'A', time: NOW });
    await flush();
    expect(first.stored()!.entries).toHaveLength(1);
    expect(second.calls).toEqual([]);
  });
});
