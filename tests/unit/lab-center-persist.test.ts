import { afterEach, describe, expect, it, vi } from 'vitest';
import type { NotificationCenterStoredEntry } from '../../packages/toast/src/center.js';
// The laboratory's "Persist" section: its address switches, its revive and its slow storage.
import {
  CUSTOM_DELAY, CUSTOM_KEY_SUFFIX, createDelayedStorage, demoAction, demoData, demoNameOf, describeStored, persistQueryDefaults,
  readPersistQuery, reviveDemo, samePersistQuery, summarizeStored, writePersistQuery,
} from '../../apps/lab/src/center-persist.js';
import type { StorageActivity } from '../../apps/lab/src/center-persist.js';

const query = (text: string) => readPersistQuery(new URLSearchParams(text));
const stored = (data: NotificationCenterStoredEntry['data'], action?: NotificationCenterStoredEntry['action']): NotificationCenterStoredEntry =>
  Object.freeze({ id: 'command-1', time: 1, kind: 'info', priority: 'normal', title: 'Message archived', rich: false, data, unseen: true, ...(action ? { action } : {}) });

function memory() {
  const values = new Map<string, string>();
  return {
    values,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
    removeItem: (key: string) => { values.delete(key); },
  };
}

afterEach(() => { vi.useRealTimers(); });

describe('laboratory center persist', () => {
  it('reads the switches from the address, anything unknown as the default', () => {
    expect(query('')).toEqual(persistQueryDefaults);
    expect(persistQueryDefaults).toEqual({ persist: false, storage: 'local', revive: true });
    expect(query('persist=1&storage=custom&revive=0')).toEqual({ persist: true, storage: 'custom', revive: false });
    expect(query('persist=true&storage=session&revive=no')).toEqual(persistQueryDefaults);
  });

  it('writes only what differs from the defaults and keeps the other parameters', () => {
    const params = new URLSearchParams('fixture=center&groupBy=kind&persist=1&storage=custom&revive=0');
    writePersistQuery(params, persistQueryDefaults);
    expect(params.toString()).toBe('fixture=center&groupBy=kind');
    const all = { persist: true, storage: 'custom', revive: false } as const;
    writePersistQuery(params, all);
    expect(params.toString()).toBe('fixture=center&groupBy=kind&persist=1&storage=custom&revive=0');
    expect(readPersistQuery(params)).toEqual(all);
    expect(samePersistQuery(readPersistQuery(params), all)).toBe(true);
    expect(samePersistQuery(all, { ...all, revive: true })).toBe(false);
  });

  it('gives the toasts their action and its name as data', () => {
    expect(demoData('undo')).toEqual({ demo: 'undo' });
    expect(demoAction('undo')).toMatchObject({ kind: 'command', label: 'Undo' });
    expect(demoAction('undo-fails')).toMatchObject({ kind: 'command', label: 'Undo' });
    expect(demoAction('reply')).toMatchObject({ kind: 'form', label: 'Send', fields: [{ name: 'reply', kind: 'text', label: 'Reply', required: true }] });
  });

  it('runs the same functions for a toast and for the entry revive brings back', async () => {
    const undo = demoAction('undo');
    const fails = demoAction('undo-fails');
    if (undo.kind !== 'command' || fails.kind !== 'command') throw new Error('expected commands');
    await expect(Promise.resolve(undo.run({} as never))).resolves.toBeUndefined();
    await expect(Promise.resolve(fails.run({} as never))).rejects.toThrow('offline');
    expect(fails.errorMessage?.(new Error('offline'))).toBe('Could not undo. You are offline.');
  });

  it('revives a button or a form by data.demo and leaves anything else as stored', () => {
    expect(reviveDemo(stored(demoData('undo'), { kind: 'command', label: 'Undo' }))?.action).toMatchObject({ kind: 'command', label: 'Undo' });
    expect(reviveDemo(stored(demoData('undo-fails'))))
      .toEqual({ action: expect.objectContaining({ kind: 'command', errorMessage: expect.any(Function) }) });
    expect(reviveDemo(stored(demoData('reply'), { kind: 'form', label: 'Send' }))?.action).toMatchObject({ kind: 'form', label: 'Send' });
    for (const data of [null, 'undo', ['undo'], { demo: 'archive' }, { other: 'undo' }, 3]) {
      expect(demoNameOf(data)).toBeNull();
      expect(reviveDemo(stored(data))).toBeUndefined();
    }
    // A link needs no revive: the entry keeps it as stored.
    expect(reviveDemo(stored(null, { kind: 'link', label: 'Open', href: '#center-persist' }))).toBeUndefined();
  });

  it('answers every call of the custom storage later, with a promise, under a key of its own', async () => {
    vi.useFakeTimers();
    const backing = memory();
    const activity: StorageActivity[] = [];
    const { storage } = createDelayedStorage(backing, value => activity.push(value));
    const write = storage.setItem('cloudlet-lab:center', '{"version":1,"entries":[]}');
    expect(write).toBeInstanceOf(Promise);
    expect(backing.values.size).toBe(0);
    expect(activity.at(-1)).toEqual({ reads: 0, writes: 1, pending: 1 });
    await vi.advanceTimersByTimeAsync(CUSTOM_DELAY - 1);
    expect(backing.values.size).toBe(0);
    await vi.advanceTimersByTimeAsync(1);
    await write;
    expect([...backing.values.keys()]).toEqual([`cloudlet-lab:center${CUSTOM_KEY_SUFFIX}`]);
    expect(activity.at(-1)).toEqual({ reads: 0, writes: 1, pending: 0 });

    const read = storage.getItem('cloudlet-lab:center');
    expect(read).toBeInstanceOf(Promise);
    await vi.advanceTimersByTimeAsync(CUSTOM_DELAY);
    await expect(read).resolves.toBe('{"version":1,"entries":[]}');

    const remove = storage.removeItem!('cloudlet-lab:center');
    await vi.advanceTimersByTimeAsync(CUSTOM_DELAY);
    await remove;
    expect(backing.values.size).toBe(0);
    expect(activity.at(-1)).toEqual({ reads: 1, writes: 2, pending: 0 });
  });

  it('rejects when the storage under it throws', async () => {
    vi.useFakeTimers();
    const backing = { ...memory(), setItem: () => { throw new Error('QuotaExceededError'); } };
    const { storage, activity } = createDelayedStorage(backing, () => undefined);
    const write = Promise.resolve(storage.setItem('key', 'value'));
    const settled = write.then(() => 'fulfilled', (error: Error) => error.message);
    await vi.advanceTimersByTimeAsync(CUSTOM_DELAY);
    await expect(settled).resolves.toBe('QuotaExceededError');
    expect(activity()).toEqual({ reads: 0, writes: 1, pending: 0 });
  });

  it('sums up what lies under the key', () => {
    expect(summarizeStored(null)).toEqual({ entries: null, removed: 0, bytes: 0, text: null });
    expect(describeStored(summarizeStored(null))).toBe('nothing');
    // ü and ß take two bytes each.
    const text = JSON.stringify({ version: 1, entries: [{ title: 'Grüße' }, { title: 'Hi' }] });
    expect(summarizeStored(text)).toMatchObject({ entries: 2, bytes: text.length + 2 });
    expect(describeStored(summarizeStored(text))).toBe(`2 entries, ${text.length + 2} bytes`);
    expect(describeStored(summarizeStored('{"version":1,"entries":[{}]}'))).toBe('1 entry, 28 bytes');
    expect(describeStored(summarizeStored('not a stored document'))).toBe('unreadable, 21 bytes');
    expect(summarizeStored('{"entries":3}').entries).toBeNull();
    // A cleared center keeps no entries, only what the other tabs need to remove them.
    const cleared = '{"version":1,"entries":[],"removed":[{"uid":"a","time":1},{"uid":"b","time":2}]}';
    expect(summarizeStored(cleared)).toMatchObject({ entries: 0, removed: 2 });
    expect(describeStored(summarizeStored(cleared))).toBe(`0 entries, 2 removed, ${cleared.length} bytes`);
  });
});
