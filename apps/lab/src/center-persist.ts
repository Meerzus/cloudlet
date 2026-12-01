import type { PrimaryAction } from '@cloudlet/toast';
import type { NotificationCenterRevived, NotificationCenterStorage, NotificationCenterStoredEntry } from '@cloudlet/toast/center';

/** The key the laboratory's center keeps its entries under. */
export const LAB_CENTER_KEY = 'cloudlet-lab:center';
/** The custom storage keeps its value in sessionStorage under a key of its own, apart from localStorage's. */
export const CUSTOM_KEY_SUFFIX = ':custom';
/** How long the custom storage takes to answer a read or a write. */
export const CUSTOM_DELAY = 150;

/**
 * The "Persist" switches, kept in the address: `persist=1` turns storing on, `storage=custom` swaps
 * localStorage for the slow storage over sessionStorage, `revive=0` leaves `revive` out.
 */
export interface PersistQuery {
  readonly persist: boolean;
  readonly storage: 'local' | 'custom';
  readonly revive: boolean;
}
export const persistQueryDefaults: PersistQuery = { persist: false, storage: 'local', revive: true };

export function readPersistQuery(params: URLSearchParams): PersistQuery {
  return {
    persist: params.get('persist') === '1',
    storage: params.get('storage') === 'custom' ? 'custom' : 'local',
    revive: params.get('revive') !== '0',
  };
}

/** Writes only what differs from the defaults and keeps every other parameter. */
export function writePersistQuery(params: URLSearchParams, query: PersistQuery) {
  if (query.persist) params.set('persist', '1'); else params.delete('persist');
  if (query.storage === 'custom') params.set('storage', 'custom'); else params.delete('storage');
  if (query.revive) params.delete('revive'); else params.set('revive', '0');
}

export const samePersistQuery = (a: PersistQuery, b: PersistQuery) =>
  a.persist === b.persist && a.storage === b.storage && a.revive === b.revive;

/**
 * The actions of the laboratory's toasts, by the name they carry in `data.demo`: a toast and the
 * entry `revive` brings back get the same functions.
 */
export const demoNames = ['undo', 'undo-fails', 'reply'] as const;
export type DemoName = typeof demoNames[number];
export const demoData = (name: DemoName) => ({ demo: name });

export function demoAction(name: DemoName): PrimaryAction {
  switch (name) {
    case 'undo': return { kind: 'command', label: 'Undo', run: () => Promise.resolve() };
    case 'undo-fails': return { kind: 'command', label: 'Undo', run: () => Promise.reject(new Error('offline')), errorMessage: () => 'Could not undo. You are offline.' };
    case 'reply': return { kind: 'form', label: 'Send', fields: [{ name: 'reply', kind: 'text', label: 'Reply', required: true }], run: () => Promise.resolve() };
  }
}

/** The name of the action a stored entry carried, from its `data`; null for anything else. */
export function demoNameOf(data: NotificationCenterStoredEntry['data']): DemoName | null {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  const name = (data as { readonly demo?: unknown }).demo;
  return demoNames.includes(name as DemoName) ? name as DemoName : null;
}

/** The laboratory's `revive`: the button or the form back by `data.demo`; anything else as stored. */
export function reviveDemo(stored: NotificationCenterStoredEntry): NotificationCenterRevived | undefined {
  const name = demoNameOf(stored.data);
  return name ? { action: demoAction(name) } : undefined;
}

/** What the custom storage is doing, for the "Stored" line: reads and writes sent, and how many are still on their way. */
export interface StorageActivity {
  readonly reads: number;
  readonly writes: number;
  readonly pending: number;
}

/**
 * A storage that answers every call with a promise, `delay` ms later, over `backing` under the key
 * plus `CUSTOM_KEY_SUFFIX`: the center's reading waits for it and its writes queue one at a time.
 */
export function createDelayedStorage(backing: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>, onActivity: (activity: StorageActivity) => void, delay = CUSTOM_DELAY) {
  let activity: StorageActivity = { reads: 0, writes: 0, pending: 0 };
  const change = (next: Partial<StorageActivity>) => { activity = { ...activity, ...next }; onActivity(activity); };
  const later = <T>(count: 'reads' | 'writes', work: () => T) => {
    change({ [count]: activity[count] + 1, pending: activity.pending + 1 });
    return new Promise<T>((resolve, reject) => {
      setTimeout(() => {
        try { resolve(work()); } catch (error) { reject(error); } finally { change({ pending: activity.pending - 1 }); }
      }, delay);
    });
  };
  const storage: NotificationCenterStorage = {
    getItem: key => later('reads', () => backing.getItem(key + CUSTOM_KEY_SUFFIX)),
    setItem: (key, value) => later('writes', () => backing.setItem(key + CUSTOM_KEY_SUFFIX, value)),
    removeItem: key => later('writes', () => backing.removeItem(key + CUSTOM_KEY_SUFFIX)),
  };
  return { storage, activity: () => activity };
}

/** What lies under a key: the stored text read straight from the storage that holds it. */
export interface StoredSummary {
  /** Entries in a stored document; null when nothing is stored or the text is not a document. */
  readonly entries: number | null;
  /** Entries the document remembers as removed, for the other tabs; 0 without any. */
  readonly removed: number;
  /** UTF-8 bytes of the text; 0 when nothing is stored. */
  readonly bytes: number;
  readonly text: string | null;
}

export function summarizeStored(text: string | null): StoredSummary {
  if (text === null) return { entries: null, removed: 0, bytes: 0, text };
  let entries: number | null = null;
  let removed = 0;
  try {
    const document = JSON.parse(text) as unknown;
    if (document && typeof document === 'object' && Array.isArray((document as { entries?: unknown }).entries)) {
      entries = (document as { entries: unknown[] }).entries.length;
      const gone = (document as { removed?: unknown }).removed;
      removed = Array.isArray(gone) ? gone.length : 0;
    }
  } catch { /* Not a document: shown as unreadable. */ }
  return { entries, removed, bytes: new TextEncoder().encode(text).length, text };
}

export function describeStored(summary: StoredSummary) {
  if (summary.text === null) return 'nothing';
  const size = `${summary.bytes} bytes`;
  if (summary.entries === null) return `unreadable, ${size}`;
  const removed = summary.removed ? `, ${summary.removed} removed` : '';
  return `${summary.entries} ${summary.entries === 1 ? 'entry' : 'entries'}${removed}, ${size}`;
}
