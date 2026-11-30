import type { NotificationCenterEntry, NotificationCenterPersist, NotificationCenterStorage, NotificationCenterStoredEntry } from '../contracts/center.js';

// Keeping a notification center's entries in the browser's storage. Only `core/center.ts` imports
// this module, so it loads with the center's subpath and never with the root.
//
// The format is data only, the same shape `revive` receives: the entry's id, wall-clock time,
// kind, priority, title, the text of its description (a rich one by its announcement), the spec's
// group, a link in full or the kind and label of a command or a form, the app's `data` and whether
// it counts as unseen. Nothing of the toast (icon, duration, attention, announcement priority,
// progress, occurrences) and no function, form field or form value is written. An entry still
// loading is left out: its outcome is unknown after a reload.
//
// The document is `{"version":1,"entries":[…]}`, newest first. A later version of the format
// reads this one; this one reads no other.

const freeze = Object.freeze;
// The core is typed without the DOM: the page's globals are read through this view.
const platform = globalThis as { readonly document?: unknown; readonly localStorage?: unknown };

/** The center runs in a page: there is a `document`. On the server, in a worker or in a test without the DOM there is none. */
export const inPage = () => platform.document !== undefined;

/** The version of the stored document this package writes. */
export const FORMAT_VERSION = 1;

/**
 * The stored form of a center's entry, or null for one that is not stored (an operation in
 * progress, or the kind `loading`). `entry.group` must be the spec's group, not the one a
 * `groupBy` gave.
 */
export function storedEntry(entry: NotificationCenterEntry<unknown>, unseen: boolean): NotificationCenterStoredEntry | null {
  if (entry.kind === 'loading' || entry.operation?.status === 'pending') return null;
  const { title, description, action } = entry.content;
  return freeze({
    id: entry.handle.id,
    time: entry.time,
    kind: entry.kind,
    priority: entry.priority,
    title,
    ...(description ? { description: description.kind === 'text' ? description.text : description.announcement } : {}),
    rich: description?.kind === 'rich',
    ...(entry.group === null ? {} : { group: entry.group }),
    ...(!action ? {} : action.kind === 'link'
      ? { action: freeze({ kind: action.kind, label: action.label, href: action.href,
        ...(action.target === undefined ? {} : { target: action.target }), ...(action.rel === undefined ? {} : { rel: action.rel }) }) }
      : { action: freeze({ kind: action.kind, label: action.label }) }),
    data: entry.data,
    unseen,
  });
}

/** The stored document of a center's entries, given newest first. */
export function encodeStored(entries: readonly NotificationCenterStoredEntry[]): string {
  return JSON.stringify({ version: FORMAT_VERSION, entries });
}

/** The text an empty center would write where its storage cannot remove the key. */
const EMPTY = encodeStored([]);

/**
 * Checks a center's `persist` setting. Returns the problems as `path: message`, as the center's
 * settings report them, and a copy of a valid setting.
 */
export function checkPersist(value: unknown): { readonly issues: readonly string[]; readonly persist?: NotificationCenterPersist<unknown> } {
  if (value === null || typeof value !== 'object' || (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)) {
    return { issues: ['persist: Expected a plain object'] };
  }
  const issues: string[] = [];
  for (const key of Reflect.ownKeys(value)) {
    if (key !== 'key' && key !== 'storage' && key !== 'revive') issues.push(`persist.${String(key)}: Unknown field`);
  }
  const { key, storage, revive } = value as { readonly key?: unknown; readonly storage?: unknown; readonly revive?: unknown };
  if (typeof key !== 'string' || key.length === 0) issues.push('persist.key: Expected a nonempty string');
  if (storage !== undefined) {
    const methods = storage as Partial<Record<'getItem' | 'setItem' | 'removeItem', unknown>> | null;
    if (methods === null || typeof methods !== 'object' || typeof methods.getItem !== 'function' || typeof methods.setItem !== 'function') {
      issues.push('persist.storage: Expected an object with getItem and setItem functions');
    } else if (methods.removeItem !== undefined && typeof methods.removeItem !== 'function') {
      issues.push('persist.storage.removeItem: Expected a function');
    }
  }
  if (revive !== undefined && typeof revive !== 'function') issues.push('persist.revive: Expected a function');
  if (issues.length) return { issues };
  return { issues, persist: freeze({ key: key as string,
    ...(storage === undefined ? {} : { storage: storage as NotificationCenterStorage }),
    ...(revive === undefined ? {} : { revive: revive as NonNullable<NotificationCenterPersist<unknown>['revive']> }) }) };
}

export interface StorageWriter {
  /**
   * Writes the document `read` gives at the end of the current task. A later call before then
   * replaces it; the text is read once, then, and written only when it differs from the last one
   * written.
   */
  readonly schedule: (read: () => string) => void;
}

/**
 * Writes a center's document under `key`. The storage is resolved at the first write: the one
 * given, else `globalThis.localStorage`; none there, nothing is written; reading it throws, nothing
 * is written and `report` hears it once. A write that throws or whose promise rejects goes to
 * `report` once until a write succeeds again. Callers create it only where there is a `document`.
 */
export function createStorageWriter(key: string, given: NotificationCenterStorage | undefined, report: (error: unknown) => void): StorageWriter {
  let storage: NotificationCenterStorage | null | undefined = given;
  // The text the storage holds as far as the center knows: the last write that did not fail.
  let written: string | null = null;
  let failed = false;
  let pending: (() => string) | null = null;

  const fail = (error: unknown) => {
    if (failed) return;
    failed = true;
    report(error);
  };
  const resolve = (): NotificationCenterStorage | null => {
    if (storage !== undefined) return storage;
    try {
      const local = platform.localStorage;
      storage = local !== null && typeof local === 'object' && typeof (local as NotificationCenterStorage).setItem === 'function'
        ? local as NotificationCenterStorage : null;
    } catch (error) {
      // A browser that blocks the page's data throws on reading `localStorage` itself.
      storage = null;
      report(error);
    }
    return storage;
  };

  function flush(): void {
    const read = pending;
    pending = null;
    if (!read) return;
    const target = resolve();
    if (!target) return;
    const text = read();
    if (text === written) return;
    let result: unknown;
    try {
      result = text === EMPTY && typeof target.removeItem === 'function' ? target.removeItem(key) : target.setItem(key, text);
    } catch (error) {
      fail(error);
      return;
    }
    written = text;
    if (result !== null && (typeof result === 'object' || typeof result === 'function')) {
      // Not awaited: the next write does not wait for this one. A rejection is reported, not left unhandled.
      Promise.resolve(result).then(() => { if (written === text) failed = false; }, (error: unknown) => {
        if (written === text) written = null;
        fail(error);
      });
    } else {
      failed = false;
    }
  }

  return freeze({
    schedule(read: () => string) {
      if (!pending) void Promise.resolve().then(flush);
      pending = read;
    },
  });
}
