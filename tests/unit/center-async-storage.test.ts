// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createNotificationCenter } from '@cloudlet/toast/center';
import type { NotificationCenterOptions, NotificationCenterStorage, NotificationCenterStoredEntry } from '@cloudlet/toast/center';
import type { Diagnostic } from '../../packages/toast/src/contracts/events.js';
import { disposeHarnesses, harness } from '../support/controller-harness.js';
import { createDeferred, type Deferred } from '../support/deferred.js';

const NOW = 1_000_000;
const KEY = 'acme:notifications';
/** Lets queued microtasks and settled promises run. */
const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/** A stored document of these entries, filling the fields an entry always has, in the order the center writes them. */
const document = (entries: readonly Partial<NotificationCenterStoredEntry>[]) => JSON.stringify({ version: 1,
  entries: entries.map(({ id, time = NOW, kind = 'info', priority = 'normal', title = 'Stored', unseen = true }) =>
    ({ id, time, kind, priority, title, rich: false, data: null, unseen })) });

/**
 * A storage whose every call answers with a promise the test settles by hand. `values` holds what
 * a fulfilled write left; `calls` lists every call in order.
 */
function manualStorage() {
  const values = new Map<string, string>();
  const calls: [string, ...string[]][] = [];
  const reads: Deferred<string | null>[] = [];
  const writes: Deferred<void>[] = [];
  const write = (call: [string, ...string[]], apply: () => void) => {
    calls.push(call);
    const deferred = createDeferred<void>();
    deferred.promise.then(apply, () => {});
    writes.push(deferred);
    return deferred.promise;
  };
  const storage: NotificationCenterStorage = {
    getItem: vi.fn((key: string) => {
      calls.push(['getItem', key]);
      const deferred = createDeferred<string | null>();
      reads.push(deferred);
      return deferred.promise;
    }),
    setItem: vi.fn((key: string, value: string) => write(['setItem', key, value], () => values.set(key, value))),
    removeItem: vi.fn((key: string) => write(['removeItem', key], () => values.delete(key))),
  };
  /** The ids of the entries a write call sent, or null for a removal. */
  const sent = () => calls.filter(([method]) => method !== 'getItem')
    .map(([method, , value]) => method === 'removeItem' ? null : (JSON.parse(value!) as { entries: { id: string }[] }).entries.map((entry) => entry.id));
  return { storage, values, calls, reads, writes, sent };
}

/** A controller with a center that keeps its entries in `storage`, and its diagnostics. */
function connected(persist: NonNullable<NotificationCenterOptions<unknown>['persist']>) {
  const { controller } = harness();
  const center = createNotificationCenter(controller, { persist });
  const diagnostics: Diagnostic[] = [];
  controller.onEvent((event) => { if (event.type === 'diagnostic') diagnostics.push(event.diagnostic); });
  const reports = () => diagnostics.map((item) => `${item.code}:${item.source}`);
  const ids = () => center.getSnapshot().entries.map((item) => item.handle.id);
  return { controller, center, diagnostics, reports, ids };
}

const unhandled = vi.fn();
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  localStorage.clear();
  unhandled.mockClear();
  process.on('unhandledRejection', unhandled);
});
afterEach(async () => {
  disposeHarnesses();
  // A rejection nobody handled is reported after the microtasks that could have handled it.
  await flush();
  process.off('unhandledRejection', unhandled);
  expect(unhandled).not.toHaveBeenCalled();
  vi.useRealTimers();
  vi.restoreAllMocks();
  localStorage.clear();
});

describe('a storage whose getItem answers with a promise', () => {
  it('brings the stored entries back when the promise fulfils, and writes to that storage only', async () => {
    const s = manualStorage();
    const t = connected({ key: KEY, storage: s.storage });
    await flush();
    expect(s.calls).toEqual([['getItem', KEY]]);
    expect(t.ids()).toEqual([]);
    s.reads[0]!.resolve(document([{ id: 'a', time: NOW - 1 }, { id: 'b', time: NOW - 2, unseen: false }]));
    await flush();
    expect(t.ids()).toEqual(['a', 'b']);
    expect(t.center.getSnapshot().unseen).toBe(1);
    // The center holds what was read: nothing to write.
    expect(s.sent()).toEqual([]);
    t.center.add({ id: 'c', title: 'C', time: NOW });
    await flush();
    expect(s.sent()).toEqual([['c', 'a', 'b']]);
    expect(localStorage.length).toBe(0);
    expect(t.diagnostics).toEqual([]);
  });

  it('keeps what the center admitted while reading, skips a stored entry with the same id, and writes once after', async () => {
    const s = manualStorage();
    const t = connected({ key: KEY, storage: s.storage });
    await flush();
    t.center.add({ id: 'early', title: 'Early', time: NOW - 5 });
    t.center.add({ id: 'same', title: 'Live', time: NOW - 1 });
    await flush();
    expect(s.sent()).toEqual([]);
    s.reads[0]!.resolve(document([{ id: 'same', title: 'Stored', time: NOW - 2 }, { id: 'stored', time: NOW - 3 }]));
    await flush();
    expect(t.ids()).toEqual(['same', 'stored', 'early']);
    expect(t.center.getSnapshot().entries[0]!.content.title).toBe('Live');
    expect(s.sent()).toEqual([['same', 'stored', 'early']]);
  });

  it('drops what it reads and stores it as removed when the center is cleared while reading', async () => {
    const s = manualStorage();
    const t = connected({ key: KEY, storage: s.storage });
    await flush();
    t.center.add({ id: 'cleared', title: 'Cleared', time: NOW - 2 });
    t.center.clear();
    await flush();
    s.reads[0]!.resolve(document([{ id: 'stored' }]));
    await flush();
    expect(t.ids()).toEqual([]);
    // No text is left, only what other tabs need to remove the same entries: the one read and the one cleared.
    expect(s.calls.slice(1)).toEqual([['setItem', KEY, expect.any(String)]]);
    const written = JSON.parse(s.calls[1]![2]!) as { entries: unknown[]; removed: { uid: string; time: number }[] };
    expect(written.entries).toEqual([]);
    expect(written.removed).toEqual([{ uid: 'id:stored', time: NOW }, { uid: expect.any(String), time: NOW - 2 }]);
  });

  it('keeps and writes what came after a clear while reading', async () => {
    const s = manualStorage();
    const t = connected({ key: KEY, storage: s.storage });
    await flush();
    t.center.clear();
    t.center.add({ id: 'after', title: 'After', time: NOW });
    s.reads[0]!.resolve(document([{ id: 'stored' }]));
    await flush();
    expect(t.ids()).toEqual(['after']);
    expect(s.sent()).toEqual([['after']]);
  });

  it('brings back and writes nothing when the controller is disposed while reading', async () => {
    const s = manualStorage();
    const t = connected({ key: KEY, storage: s.storage });
    await flush();
    t.center.add({ id: 'early', title: 'Early', time: NOW });
    t.controller.dispose();
    s.reads[0]!.resolve(document([{ id: 'stored' }]));
    await flush();
    expect(s.calls).toEqual([['getItem', KEY]]);
    expect(t.diagnostics).toEqual([]);
  });

  it('reports nothing for a promise that rejects after the controller is disposed', async () => {
    const s = manualStorage();
    const t = connected({ key: KEY, storage: s.storage });
    await flush();
    t.controller.dispose();
    s.reads[0]!.reject(new Error('Late'));
    await flush();
    expect(s.calls).toEqual([['getItem', KEY]]);
    expect(t.diagnostics).toEqual([]);
  });

  it('reports a rejected getItem once, goes on empty and never writes over what it could not read', async () => {
    const s = manualStorage();
    const failure = new Error('Offline');
    const t = connected({ key: KEY, storage: s.storage });
    await flush();
    s.reads[0]!.reject(failure);
    await flush();
    expect(t.ids()).toEqual([]);
    expect(t.diagnostics).toMatchObject([{ code: 'callback-error', source: 'center.storage', error: failure }]);
    expect(s.sent()).toEqual([]);
    t.center.add({ id: 'a', title: 'A', time: NOW });
    await flush();
    t.center.open();
    await flush();
    t.center.clear();
    await flush();
    // The center goes on in memory; the storage keeps what it held.
    expect(s.sent()).toEqual([]);
    expect(s.calls).toEqual([['getItem', KEY]]);
    expect(t.reports()).toEqual(['callback-error:center.storage']);
  });

  it('removes the key for a clear() that came before a reading that then failed', async () => {
    const s = manualStorage();
    const t = connected({ key: KEY, storage: s.storage });
    await flush();
    t.center.clear();
    s.reads[0]!.reject(new Error('Offline'));
    await flush();
    expect(s.sent()).toEqual([null]);
    s.writes[0]!.resolve();
    t.center.add({ id: 'a', title: 'A', time: NOW });
    await flush();
    expect(s.sent()).toEqual([null, ['a']]);
  });

  it('still brings entries back from a storage that answers at once, in the microtask after the call', async () => {
    const values = new Map([[KEY, document([{ id: 'stored' }])]]);
    const storage: NotificationCenterStorage = { getItem: (key) => values.get(key) ?? null, setItem: vi.fn() };
    const t = connected({ key: KEY, storage });
    expect(t.ids()).toEqual([]);
    await Promise.resolve();
    expect(t.ids()).toEqual(['stored']);
    await flush();
    expect(storage.setItem).not.toHaveBeenCalled();
  });

  it('leaves a storage that throws in getItem as it is: no change of the center writes to it', async () => {
    const storage: NotificationCenterStorage = { getItem: () => { throw new Error('Blocked'); }, setItem: vi.fn(), removeItem: vi.fn() };
    const t = connected({ key: KEY, storage });
    await flush();
    expect(t.reports()).toEqual(['callback-error:center.storage']);
    t.center.add({ id: 'a', title: 'A', time: NOW });
    await flush();
    t.center.clear();
    await flush();
    expect(t.ids()).toEqual([]);
    expect(storage.setItem).not.toHaveBeenCalled();
    expect(storage.removeItem).not.toHaveBeenCalled();
    expect(t.reports()).toEqual(['callback-error:center.storage']);
  });
});

describe('writes that answer with a promise', () => {
  /** A center whose reading is over, with an empty storage. */
  async function ready() {
    const s = manualStorage();
    const t = connected({ key: KEY, storage: s.storage });
    await flush();
    s.reads[0]!.resolve(null);
    await flush();
    return { s, t };
  }

  it('sends one write at a time: of three quick changes, the one in flight and the last', async () => {
    const { s, t } = await ready();
    t.center.add({ id: 'a', title: 'A', time: NOW - 3 });
    await flush();
    t.center.add({ id: 'b', title: 'B', time: NOW - 2 });
    await flush();
    t.center.add({ id: 'c', title: 'C', time: NOW - 1 });
    await flush();
    expect(s.sent()).toEqual([['a']]);
    s.writes[0]!.resolve();
    await flush();
    expect(s.sent()).toEqual([['a'], ['c', 'b', 'a']]);
    s.writes[1]!.resolve();
    await flush();
    expect(s.sent()).toHaveLength(2);
    expect(JSON.parse(s.values.get(KEY)!).entries.map((entry: { id: string }) => entry.id)).toEqual(['c', 'b', 'a']);
  });

  it('sends the removal after the write in flight when the center came back to the entries it carries', async () => {
    const { s, t } = await ready();
    t.center.add({ id: 'a', title: 'A', time: NOW - 2 });
    await flush();
    const b = t.center.add({ id: 'b', title: 'B', time: NOW - 1 });
    await flush();
    if (b.status !== 'created') throw new Error('Expected an added entry');
    t.controller.dismiss(b.handle);
    await flush();
    s.writes[0]!.resolve();
    await flush();
    // The entries are the same; the document now also tells other tabs that B was removed.
    expect(s.sent()).toEqual([['a'], ['a']]);
    expect(JSON.parse(s.calls.at(-1)![2]!).removed).toEqual([{ uid: expect.any(String), time: NOW - 1 }]);
  });

  it('writes the emptied center in the same line as the writes', async () => {
    const { s, t } = await ready();
    t.center.add({ id: 'a', title: 'A', time: NOW });
    await flush();
    t.center.clear();
    await flush();
    expect(s.calls.slice(1)).toEqual([['setItem', KEY, expect.any(String)]]);
    s.writes[0]!.resolve();
    await flush();
    expect(s.sent()).toEqual([['a'], []]);
    s.writes[1]!.resolve();
    await flush();
    expect(JSON.parse(s.values.get(KEY)!)).toEqual({ version: 1, entries: [], removed: [{ uid: expect.any(String), time: NOW }] });
  });

  it('reports a rejected write once until one succeeds, and sends the newest text after a rejection', async () => {
    const { s, t } = await ready();
    t.center.add({ id: 'a', title: 'A', time: NOW - 3 });
    await flush();
    t.center.add({ id: 'b', title: 'B', time: NOW - 2 });
    await flush();
    s.writes[0]!.reject(new Error('Quota'));
    await flush();
    expect(t.reports()).toEqual(['callback-error:center.storage']);
    expect(s.sent()).toEqual([['a'], ['b', 'a']]);
    s.writes[1]!.reject(new Error('Quota'));
    await flush();
    expect(t.reports()).toEqual(['callback-error:center.storage']);
    // The text refused is written again with the next change; a success clears the flag.
    t.center.add({ id: 'c', title: 'C', time: NOW - 1 });
    await flush();
    s.writes[2]!.resolve();
    await flush();
    t.center.clear();
    await flush();
    expect(s.sent()).toEqual([['a'], ['b', 'a'], ['c', 'b', 'a'], []]);
    s.writes[3]!.reject(new Error('Blocked'));
    await flush();
    expect(t.reports()).toEqual(['callback-error:center.storage', 'callback-error:center.storage']);
    expect(t.ids()).toEqual([]);
  });

  it('reports nothing for a write that rejects after the controller is disposed', async () => {
    const { s, t } = await ready();
    t.center.add({ id: 'a', title: 'A', time: NOW });
    await flush();
    t.controller.dispose();
    s.writes[0]!.reject(new Error('Late'));
    await flush();
    expect(t.diagnostics).toEqual([]);
  });

  it('sends the change made before dispose once the write in flight settles', async () => {
    const { s, t } = await ready();
    t.center.add({ id: 'a', title: 'A', time: NOW - 1 });
    await flush();
    t.center.add({ id: 'b', title: 'B', time: NOW });
    t.controller.dispose();
    await flush();
    s.writes[0]!.resolve();
    await flush();
    expect(s.sent()).toEqual([['a'], ['b', 'a']]);
  });
});
