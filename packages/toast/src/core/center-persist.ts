import type { NotificationCenterEntry, NotificationCenterPersist, NotificationCenterStorage, NotificationCenterStoredEntry } from '../contracts/center.js';
import type { NotificationData, NotificationKind, Priority } from '../contracts/notifications.js';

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
// Each entry also carries `uid`, an identifier of its own that no other notification has in any tab
// (the ids the controller gives repeat in every tab and after every reload), so that open tabs can
// tell an entry another tab removed from one they have not read yet. `revive` never sees it.
//
// The document is `{"version":1,"entries":[…],"removed":[…]}`: the entries newest first (of two
// with the same time, by `uid`), at most as many as the center keeps, and the entries removed lately
// as `{uid, time}`, newest first, at most 200; without any, the field is left out. The same entries
// always give the same text, so tabs that hold the same entries write nothing to each other. A later
// version of the format reads this one; this one reads no other. Reading gives the stored entries
// back as they were written, or the reason the document is not one; an entry that does not have the
// stored shape is left out and counted.

const freeze = Object.freeze;
// The core is typed without the DOM: the page's globals are read through this view.
const platform = globalThis as { readonly document?: unknown; readonly localStorage?: unknown };

/** The center runs in a page: there is a `document`. On the server, in a worker or in a test without the DOM there is none. */
export const inPage = () => platform.document !== undefined;

/** The version of the stored document this package writes. */
export const FORMAT_VERSION = 1;
/** Entries a document holds at most: the center's capacity, which is all a reload brings back. */
export const STORED_ENTRIES = 100;
/** Removed entries a document remembers at most. */
export const STORED_REMOVALS = 200;

/** The page is hidden: another tab or window is in front, or the browser is minimised. */
export const pageHidden = () => (platform.document as { readonly visibilityState?: unknown } | undefined)?.visibilityState === 'hidden';

/** A stored entry with the identifier the document gives it. */
export type StoredRow = NotificationCenterStoredEntry & { readonly uid: string };
/** An entry removed lately: its identifier and its time. */
export interface Removal {
  readonly uid: string;
  readonly time: number;
}

/**
 * The identifier of an entry written without one: the same in every tab that reads it, so a
 * document written before entries had identifiers reads as it did, a repeated id left out.
 */
const derivedUid = (id: string) => `id:${id}`;

/** A new identifier for an entry: random, so no other tab gives it. */
export function newUid(): string {
  const random = (globalThis as { readonly crypto?: { getRandomValues?: (array: Uint32Array) => Uint32Array } }).crypto;
  const words = new Uint32Array(4);
  if (typeof random?.getRandomValues === 'function') random.getRandomValues(words);
  else for (let index = 0; index < words.length; index += 1) words[index] = Math.floor(Math.random() * 0x1_0000_0000);
  return Array.from(words, (word) => word.toString(36).padStart(7, '0')).join('');
}

/**
 * The stored form of a center's entry, or null for one that is not stored (an operation in
 * progress, or the kind `loading`). `entry.group` must be the spec's group, not the one a
 * `groupBy` gave.
 */
export function storedEntry(entry: NotificationCenterEntry<unknown>, unseen: boolean, uid: string): StoredRow | null {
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
    uid,
  });
}

/** Newest first; of two with the same time, by identifier. */
const canonical = (a: { readonly time: number; readonly uid: string }, b: { readonly time: number; readonly uid: string }) =>
  b.time - a.time || (a.uid < b.uid ? -1 : a.uid > b.uid ? 1 : 0);

/**
 * The stored document of a center's entries and of those removed lately, in any order: the same
 * entries give the same text. An entry whose identifier was derived from its id is written
 * without it, as it was read.
 */
export function encodeStored(entries: readonly StoredRow[], removed: readonly Removal[] = []): string {
  const kept = [...entries].sort(canonical).slice(0, STORED_ENTRIES)
    .map((entry) => entry.uid === derivedUid(entry.id) ? withoutUid(entry) : entry);
  const gone = [...removed].sort(canonical).slice(0, STORED_REMOVALS).map(({ uid, time }) => ({ uid, time }));
  return JSON.stringify(gone.length ? { version: FORMAT_VERSION, entries: kept, removed: gone } : { version: FORMAT_VERSION, entries: kept });
}

/** The entry as `revive` receives it: without its identifier. */
export function withoutUid(entry: StoredRow): NotificationCenterStoredEntry {
  const { uid: _uid, ...rest } = entry;
  return freeze(rest);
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

const KINDS: readonly NotificationKind[] = ['info', 'success', 'warning', 'error'];
const PRIORITIES: readonly Priority[] = ['normal', 'high'];
const TARGETS: readonly unknown[] = ['_self', '_blank', '_parent', '_top'];

/**
 * An id the controller gave a notification without one (`cloudlet-1:notification-3`). After a
 * reload the controller gives the same ids again, to other notifications.
 */
export const givenByController = (id: string) => /^cloudlet-\d+:notification-\d+$/.test(id);

const plain = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const optionalString = (value: unknown) => value === undefined || typeof value === 'string';

/** A stored entry as it was written, or null for anything else. `data` is the parsed value, not yet checked or frozen. */
function readEntry(value: unknown): StoredRow | null {
  if (!plain(value)) return null;
  const { id, time, kind, priority, title, description, rich, group, action, data, unseen, uid } = value;
  if (uid !== undefined && (typeof uid !== 'string' || uid.length === 0)) return null;
  if (typeof id !== 'string' || id.length === 0 || typeof time !== 'number' || !Number.isFinite(time)
    || !KINDS.includes(kind as NotificationKind) || !PRIORITIES.includes(priority as Priority) || typeof title !== 'string'
    || !optionalString(description) || typeof rich !== 'boolean' || (rich && description === undefined) || !optionalString(group)
    || !('data' in value) || typeof unseen !== 'boolean') return null;
  let stored: NotificationCenterStoredEntry['action'];
  if (action !== undefined) {
    if (!plain(action) || typeof action.label !== 'string') return null;
    if (action.kind === 'link') {
      if (typeof action.href !== 'string' || (action.target !== undefined && !TARGETS.includes(action.target)) || !optionalString(action.rel)) return null;
      stored = freeze({ kind: 'link', label: action.label, href: action.href,
        ...(action.target === undefined ? {} : { target: action.target as '_self' }), ...(action.rel === undefined ? {} : { rel: action.rel as string }) });
    } else if (action.kind === 'command' || action.kind === 'form') {
      stored = freeze({ kind: action.kind, label: action.label });
    } else return null;
  }
  return freeze({
    id, time, kind: kind as NotificationKind, priority: priority as Priority, title,
    ...(description === undefined ? {} : { description: description as string }),
    rich,
    ...(group === undefined ? {} : { group: group as string }),
    ...(stored ? { action: stored } : {}),
    data: data as NotificationData,
    unseen,
    uid: uid ?? derivedUid(id),
  });
}

/** A removed entry as it was written, or null for anything else. */
function readRemoval(value: unknown): Removal | null {
  if (!plain(value)) return null;
  const { uid, time } = value;
  return typeof uid === 'string' && uid.length > 0 && typeof time === 'number' && Number.isFinite(time) ? freeze({ uid, time }) : null;
}

/**
 * What a stored document holds: its entries newest first, the entries removed lately and how many
 * entries were left out, or why it is not a document.
 */
export type Decoded =
  | { readonly entries: readonly StoredRow[]; readonly removed: readonly Removal[]; readonly skipped: number; readonly problem?: undefined }
  | { readonly problem: string };

/**
 * Reads a stored document. Text that is not JSON, JSON of another shape and a version other than
 * this one give the problem; an entry without the stored shape, or with the identifier of an entry
 * before it, is left out and counted. A removed entry that is not one is left out silently.
 */
export function decodeStored(text: unknown): Decoded {
  if (typeof text !== 'string') return { problem: 'Expected a string' };
  let document: unknown;
  try {
    document = JSON.parse(text);
  } catch {
    return { problem: 'Not JSON' };
  }
  if (!plain(document) || !('version' in document)) return { problem: 'Expected {"version":1,"entries":[…]}' };
  if (document.version !== FORMAT_VERSION) return { problem: `Unsupported version ${JSON.stringify(document.version) ?? String(document.version)}` };
  if (!Array.isArray(document.entries)) return { problem: 'Expected {"version":1,"entries":[…]}' };
  const entries: StoredRow[] = [];
  const uids = new Set<string>();
  let skipped = 0;
  for (const value of document.entries as unknown[]) {
    const entry = readEntry(value);
    if (!entry || uids.has(entry.uid)) skipped += 1;
    else {
      uids.add(entry.uid);
      entries.push(entry);
    }
  }
  const removed: Removal[] = [];
  if (Array.isArray(document.removed)) {
    for (const value of document.removed as unknown[]) {
      const removal = readRemoval(value);
      if (removal) removed.push(removal);
    }
  }
  return { entries, removed, skipped };
}

/**
 * The spec a stored entry comes back with before `revive`: its own content, a rich description as
 * the text of its announcement, a link but no command or form, and its time. The id is left out
 * where the controller is to give a new one.
 */
export function storedSpec(entry: NotificationCenterStoredEntry, keepId: boolean): Record<string, unknown> {
  return {
    ...(keepId ? { id: entry.id } : {}),
    kind: entry.kind,
    priority: entry.priority,
    title: entry.title,
    ...(entry.description === undefined ? {} : { description: { kind: 'text', text: entry.description } }),
    ...(entry.group === undefined ? {} : { group: entry.group }),
    ...(entry.action?.kind === 'link' ? { action: entry.action } : {}),
    ...(entry.data === null ? {} : { data: entry.data }),
    time: entry.time,
  };
}

/** What `revive` may give back, laid over the stored spec. */
const REVIVED = ['description', 'icon', 'action'];

/**
 * The stored spec with what `revive` gave laid over it, or null when the result is not a plain
 * object of `description`, `icon` and `action`. Reads the result's own properties, so a getter
 * that throws throws here.
 */
export function revivedSpec(spec: Record<string, unknown>, revived: unknown): Record<string, unknown> | null {
  if (revived === null || typeof revived !== 'object'
    || (Object.getPrototypeOf(revived) !== Object.prototype && Object.getPrototypeOf(revived) !== null)) return null;
  const keys = Reflect.ownKeys(revived);
  if (keys.some((key) => typeof key !== 'string' || !REVIVED.includes(key))) return null;
  const result = { ...spec };
  for (const key of keys as string[]) result[key] = (revived as Record<string, unknown>)[key];
  return result;
}

/** A value with a `then` function; a `then` getter that throws makes it none. */
function thenable(value: unknown): value is PromiseLike<unknown> {
  if (value === null || (typeof value !== 'object' && typeof value !== 'function')) return false;
  try {
    return typeof (value as PromiseLike<unknown>).then === 'function';
  } catch {
    return false;
  }
}

/** What tells a center that another tab wrote: `post` tells the others this one did; `close` ends it. */
export interface TabSignals {
  readonly post: () => void;
  readonly close: () => void;
}

type EventTargetLike = {
  readonly addEventListener?: (type: string, listener: (event: { readonly key?: unknown }) => void) => void;
  readonly removeEventListener?: (type: string, listener: (event: { readonly key?: unknown }) => void) => void;
};

/**
 * Listens for the writes of other tabs and windows of the same origin under `key`, and calls
 * `heard` for each: the page's `storage` event, which a browser fires for `localStorage` once the
 * other tab's change is visible here (Firefox makes it visible a moment after the other tab wrote),
 * and a `BroadcastChannel` named `channel`, on which `post` tells the others, which a storage of the
 * app's own needs. Either may be missing; with neither, null. A channel left open never keeps a
 * Node process alive. After `close` nothing is heard or posted.
 */
export function openTabSignals(channel: string, key: string, heard: () => void): TabSignals | null {
  type Channel = { onmessage: (() => void) | null; postMessage(message: unknown): void; close(): void; unref?: () => void };
  const Broadcast = (globalThis as { readonly BroadcastChannel?: new (name: string) => Channel }).BroadcastChannel;
  let broadcast: Channel | null = null;
  if (typeof Broadcast === 'function') {
    try {
      broadcast = new Broadcast(channel);
      broadcast.onmessage = () => heard();
      broadcast.unref?.();
    } catch {
      broadcast = null;
    }
  }
  const page = globalThis as EventTargetLike;
  // `key` is null when another tab emptied the whole storage.
  const changed = (event: { readonly key?: unknown }) => { if (event.key === key || event.key === null) heard(); };
  const listens = typeof page.addEventListener === 'function' && typeof page.removeEventListener === 'function';
  if (listens) page.addEventListener!('storage', changed);
  if (!broadcast && !listens) return null;
  let open = true;
  return freeze({
    post() {
      if (!open || !broadcast) return;
      try {
        broadcast.postMessage(1);
      } catch {
        // A channel the browser closed tells no one; the other tabs read again at their next change.
      }
    },
    close() {
      if (!open) return;
      open = false;
      broadcast?.close();
      if (listens) page.removeEventListener!('storage', changed);
    },
  });
}

/** What reading the storage gave: the stored value (null without one), or undefined when nothing could be read. */
export type StorageRead = { readonly value: unknown } | undefined;

export interface StorageLink {
  /**
   * Reads the stored value and gives it to `done`: a string, null without one, or `undefined`
   * when nothing could be read (no storage, or reading threw or rejected, which is reported once).
   * A storage that answers at once is given to `done` before `read` returns; one that answers with
   * a promise, when the promise settles. The value read is what the storage is known to hold, so
   * writing the same text again writes nothing; when nothing could be read, what it holds is not
   * known, and whether to write over it is the caller's to decide.
   */
  readonly read: (done: (read: StorageRead) => void) => void;
  /**
   * Writes the document `read` gives at the end of the current task. A later call before then
   * replaces it; the text is read once, then, and written only when it differs from the last one
   * written.
   */
  readonly schedule: (read: () => string) => void;
}

/**
 * Reads and writes a center's document under `key`. The storage is resolved at the first use: the
 * one given, else `globalThis.localStorage`; none there, nothing is read or written; reading it
 * throws, nothing is and `report` hears it once. A read or write that throws, or whose promise
 * rejects, goes to `report` once until a write succeeds again. Writes go one at a time: while the
 * promise of one is unsettled, the next waits, and a newer one takes the place of the one waiting,
 * so the last text the storage receives is the center's latest. `wrote` hears each write that
 * succeeded: at once for a storage that answers at once, when the promise fulfils for one that
 * answers with a promise. Callers create it only where there is a `document`.
 */
export function createStorageLink(key: string, given: NotificationCenterStorage | undefined, report: (error: unknown) => void,
  wrote: () => void = () => {}): StorageLink {
  let storage: NotificationCenterStorage | null | undefined = given;
  // The text the storage holds as far as the center knows: the last write that did not fail, or
  // null when it is not known.
  let written: string | null = null;
  let failed = false;
  // The document to write at the end of the task.
  let pending: (() => string) | null = null;
  // A write's promise is unsettled; `waiting` is the newest text to write after it.
  let busy = false;
  let waiting: string | undefined;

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

  function send(target: NotificationCenterStorage, text: string): void {
    if (busy) {
      waiting = text;
      return;
    }
    if (text === written) return;
    let result: unknown;
    try {
      result = text === EMPTY && typeof target.removeItem === 'function' ? target.removeItem(key) : target.setItem(key, text);
    } catch (error) {
      // What the storage held before stays written.
      fail(error);
      return;
    }
    if (!thenable(result)) {
      written = text;
      failed = false;
      wrote();
      return;
    }
    busy = true;
    // A rejection is reported, never left unhandled; the text it refused is written again with the next change.
    Promise.resolve(result).then(() => {
      written = text;
      failed = false;
      wrote();
    }, (error: unknown) => {
      written = null;
      fail(error);
    }).then(() => {
      busy = false;
      const next = waiting;
      waiting = undefined;
      if (next !== undefined) send(target, next);
    });
  }

  function flush(): void {
    const read = pending;
    pending = null;
    if (!read) return;
    const target = resolve();
    if (target) send(target, read());
  }

  /** Takes what the storage answered as what it holds. */
  function took(value: unknown): StorageRead {
    // Without a value the storage holds what an empty center would leave; anything but a string
    // is not a document, and the next write replaces it.
    written = typeof value === 'string' ? value : value === null || value === undefined ? EMPTY : null;
    return { value: value ?? null };
  }
  /** Nothing could be read: reported once, and what the storage holds is not known. */
  function lost(error: unknown): StorageRead {
    written = null;
    fail(error);
    return undefined;
  }

  return freeze({
    read(done: (read: StorageRead) => void) {
      const target = resolve();
      if (!target) return done(undefined);
      let value: unknown;
      try {
        value = target.getItem(key);
      } catch (error) {
        return done(lost(error));
      }
      if (!thenable(value)) return done(took(value));
      Promise.resolve(value).then(took, lost).then(done);
    },
    schedule(read: () => string) {
      if (!pending) void Promise.resolve().then(flush);
      pending = read;
    },
  });
}
