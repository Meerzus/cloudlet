import type { ClearResult, MutationResult } from './controller.js';
import type { NotificationHandle, Unsubscribe } from './identity.js';
import type {
  AdmissionResult, Description, NavigationAction, NotificationContent, NotificationData, NotificationKind, NotificationSpec, PrimaryAction, Priority,
} from './notifications.js';
import type { OperationSnapshot } from './operations.js';
import type { ActionSnapshot } from './snapshots.js';

/**
 * One notification the center keeps: a live toast that goes to the center, or a record that has
 * left the Toaster. The fields the Toaster's snapshot has mean the same here.
 */
export interface NotificationCenterEntry<Slot = never> {
  readonly handle: NotificationHandle;
  readonly kind: NotificationKind;
  readonly content: Readonly<NotificationContent<Slot>>;
  readonly priority: Priority;
  readonly occurrences: number;
  readonly operation: OperationSnapshot | null;
  readonly action: ActionSnapshot;
  /**
   * The key of the group the entry stands in: the spec's `group`, or what the center's `groupBy`
   * gave; null for a notification that stands alone.
   */
  readonly group: string | null;
  /** Wall-clock time in milliseconds since the epoch: when the controller admitted the notification, or the `time` given to `add`. */
  readonly time: number;
  /** A frozen copy of the spec's `data`; null for a notification without it. */
  readonly data: NotificationData | null;
  /** The notification's toast is still in the Toaster. */
  readonly toast: boolean;
}

/**
 * Entries that share a group key, or one entry that stands alone (`key: null`). The same object
 * until its entries or its `expanded` change.
 */
export interface NotificationCenterGroup<Slot = never> {
  /** The entries' `group`; null for a single entry without one. */
  readonly key: string | null;
  /** In the order of the snapshot's `entries`: newest first. */
  readonly entries: readonly NotificationCenterEntry<Slot>[];
  /**
   * The person expanded the group. Only a group of two entries or more is ever expanded; every
   * group is collapsed again when the center opens.
   */
  readonly expanded: boolean;
}

export interface NotificationCenterSnapshot<Slot = never> {
  /** The center is open: the Toaster shows nothing that goes to the center. */
  readonly open: boolean;
  /** Newest first by `time`; of two with the same time, the one that came later is first. */
  readonly entries: readonly NotificationCenterEntry<Slot>[];
  /**
   * The entries gathered by their `group`, in the order they are shown: each group where its
   * newest entry stands in `entries`.
   */
  readonly groups: readonly NotificationCenterGroup<Slot>[];
  /** Entries that arrived while the center was closed, since it was last opened. */
  readonly unseen: number;
}

/**
 * Where a center keeps its entries: `localStorage`, `sessionStorage` and storages shaped like
 * localforage fit as they are. Values are strings: the center gives `setItem` a string and reads
 * only a string (or null) back.
 *
 * Each method may return a promise, such as a storage over IndexedDB or a server. The center
 * brings its entries back when the promise of `getItem` fulfils, keeping whatever it admitted
 * meanwhile, and writes nothing until then. Writes go one at a time: while the promise of a
 * `setItem` or `removeItem` is pending, the next write waits, and a newer one takes the place of
 * the one waiting, so the storage always receives the center's latest entries last. What such a
 * promise fulfils with is ignored; a rejection is reported as a failed read or write. A promise
 * that never settles holds back the reading, or every write after it.
 */
export interface NotificationCenterStorage {
  getItem(key: string): string | null | PromiseLike<string | null>;
  setItem(key: string, value: string): void | PromiseLike<unknown>;
  /** Called when the center is empty; without it the center writes an empty list instead. */
  removeItem?(key: string): void | PromiseLike<unknown>;
}

/**
 * One entry as the center stores it: data only. What the store cannot hold (the icon, rich
 * content, functions, a form's fields and values) the app gives back through `revive`.
 */
export interface NotificationCenterStoredEntry {
  /** The notification's id: the spec's `id`, or the one the controller gave it. */
  readonly id: string;
  /** The entry's wall-clock time in milliseconds since the epoch. */
  readonly time: number;
  /** The kind the notification ended with; an entry still loading is not stored. */
  readonly kind: NotificationKind;
  readonly priority: Priority;
  readonly title: string;
  /** The text of the description: its `text`, or the `announcement` of a rich one. */
  readonly description?: string;
  /** The description was rich content; `description` holds its announcement. */
  readonly rich: boolean;
  /** The spec's `group`; a center's `groupBy` is asked again. */
  readonly group?: string;
  /** A link in full; of a command or a form, only what it was and its label. */
  readonly action?: NavigationAction | { readonly kind: 'command' | 'form'; readonly label: string };
  /** The spec's `data`; null without it. */
  readonly data: NotificationData | null;
  /** The entry counted as unseen. */
  readonly unseen: boolean;
}

/** What `revive` gives back to a stored entry: laid over its stored content. */
export interface NotificationCenterRevived<Slot = never> {
  readonly description?: Description<Slot>;
  readonly icon?: Slot;
  readonly action?: PrimaryAction;
}

/**
 * Keeping a center's entries across page loads, in the browser only.
 *
 * In a microtask after `createNotificationCenter` (never inside the call or a render), the center
 * reads `key` and brings its entries back the way `add` admits one: with their id, time, kind,
 * group and unseen mark, through `revive` when given, and with the system as the source of their
 * `admitted` event. A page that hydrates server markup reads the center's empty server snapshot
 * first; the entries come right after. A notification already shown or added with the same id wins
 * over the stored one, which is left out; an `add` of that id afterwards is an `id-conflict`. An id
 * the controller gave comes back as it was, or under a new one when a live notification has it. The
 * center keeps its usual capacity: of more stored entries, the newest come back. Text that is not a
 * stored document (not JSON, another shape, another version) leaves the center empty and reports one
 * `invalid-input` diagnostic from `center.persist`; an entry that is not valid is left out, with one
 * such diagnostic for all of them. `clear()` before the entries are back drops them and stores them
 * as removed; after `dispose()` nothing comes back and nothing is written. With a storage that
 * answers with a promise, the entries come back when it fulfils. A `getItem` that throws or rejects
 * brings nothing back and reports one `callback-error` diagnostic from `center.storage`; the center
 * then goes on in memory until the page is loaded again, writes nothing and no longer reads what
 * other tabs write, so the entries it could not read stay stored. Only a `clear()` that came before
 * the reading ended still removes the key.
 *
 * After every change of its entries the center writes them under `key` (once per microtask, and
 * only when the written text would differ) as `{"version":1,"entries":[…],"removed":[…]}`: the
 * entries newest first, at most 100, each with a random `uid` of its own, and the entries removed
 * lately as `{ uid, time }`, at most 200. A cleared center keeps the key with its removals, which
 * carry no text; one with nothing to keep, not even a removal, removes the key. Nothing is written
 * before the stored entries are back; then the center writes once, when what it holds differs from
 * what it read, so a document it could not read is replaced then. An entry still loading (an
 * operation in progress or the kind `loading`) is not stored; a settled one is stored as it ended,
 * and stays stored that way while a retry runs. Values typed into a form are never stored. Where there is no `document` (on the server) the
 * storage is never called. A write that fails (the quota, a blocked storage, a rejected promise)
 * reports one `callback-error` diagnostic from `center.storage` until a write succeeds again, and
 * the center goes on in memory.
 *
 * The text of the notifications stays in the browser: on a shared computer the next person can
 * read it. Keep secrets out of notifications that are stored, or use `sessionStorage` to keep them
 * for the tab only.
 *
 * Open tabs of one origin keep one center under the same key: after another tab wrote, the center
 * reads `key` again. A notification that reaches the center in one tab arrives in the others
 * quietly (no toast, counted as unseen, through `revive`, with the system as the source of its
 * `admitted` event); one removed in a tab (one entry, a group, `clear()`) closes in the others with
 * the reason `clear` and the system as the source; an entry seen in one tab is seen in all, except
 * that one arriving into the open center of a hidden tab stays unseen there until the center opens
 * again. Whether the center is open, which groups are expanded, operations in progress and a later
 * `update` of an entry's text stay with each tab. Two tabs writing at the same moment lose nothing;
 * one notification with the same app id in two tabs is one entry; an entry `revive` drops with
 * `null` is removed in every tab. A tab hears the others through the `storage` event of
 * `localStorage` and a `BroadcastChannel` named after the key, so a storage of the app's own syncs
 * too where `BroadcastChannel` exists; `sessionStorage` belongs to one tab. A reading after another
 * tab wrote that fails stops this tab touching the storage, as a first reading that fails does.
 *
 * A version of the package with an older format does not read entries written by a newer one, so
 * going back to it loses them. Give a notification loaded from a server its own stable `id`, so a
 * stored copy and the live one are the same notification.
 */
export interface NotificationCenterPersist<Slot = never> {
  /**
   * The storage key, used as it is: name it in your app's namespace, such as
   * `'acme:notifications'`. Two centers with one key write over each other.
   */
  readonly key: string;
  /** Omitted, `globalThis.localStorage`; where reading it throws, the center keeps nothing and reports one `callback-error` from `center.storage`. */
  readonly storage?: NotificationCenterStorage;
  /**
   * Gives a stored entry back what the storage could not keep: called once for each entry coming
   * back, synchronously, with the entry as it was stored (its stored id, even where it comes back
   * under a new one). Return the parts to lay over the stored content, such as the command of a
   * button by the entry's `data`; `undefined` (or `{}`) to take the entry as stored (a link works,
   * a command or a form is gone, rich content shows its announcement as text); or `null` to drop the
   * entry. A form comes back with its fields' default values. If it throws, the entry comes back as
   * stored and the center reports one `callback-error` diagnostic from `center.revive`; a result
   * that is not valid content does the same with one `invalid-input` diagnostic from `center.revive`.
   *
   * The center stores what it shows: an entry that came back without its command, form or rich
   * content (no `revive`, or one that threw or gave nothing for it) is written again that way as
   * soon as the entries are back, with no `action` of that kind and `rich: false`. Its `data` is
   * kept, so recognise an entry by its `data` rather than by `action` or `rich`, and a later
   * `revive` can still give the entry everything back.
   */
  readonly revive?: (stored: NotificationCenterStoredEntry) => NotificationCenterRevived<Slot> | null | undefined;
}

/** Settings of a center, given to its first `createNotificationCenter` call. */
export interface NotificationCenterOptions<Slot = never> {
  /**
   * The key of the group an entry stands in, in place of the spec's `group` (which the entry it
   * receives carries); null or undefined lets it stand alone, and so does anything but a nonempty
   * string. Called again only when the entry changes. If it throws, the spec's `group` stands and
   * the center reports one `callback-error` diagnostic from `center.groupBy`.
   */
  readonly groupBy?: (entry: NotificationCenterEntry<Slot>) => string | null | undefined;
  /** Keeps the center's entries in the browser's storage under a key of the app; omitted, nothing is stored. */
  readonly persist?: NotificationCenterPersist<Slot>;
}

/** A notification added to the center without a toast, such as one loaded from a server. */
export type NotificationCenterSpec<Slot = never, Name extends string = string> =
  Omit<NotificationSpec<Slot, Name>, 'dedupeKey' | 'center'> & {
    readonly dedupeKey?: never;
    readonly center?: never;
    /** Wall-clock time in milliseconds since the epoch; omitted, the time it is added. */
    readonly time?: number;
  };

/** The notification center of one controller, from `createNotificationCenter(controller)`. */
export interface NotificationCenterController<Slot = never> {
  /** The same object until the center changes; fits `useSyncExternalStore`. */
  readonly getSnapshot: () => NotificationCenterSnapshot<Slot>;
  /** A frozen empty, closed snapshot. */
  readonly getServerSnapshot: () => NotificationCenterSnapshot<Slot>;
  /** Calls `listener` after every controller commit that changed the center's snapshot. */
  readonly subscribe: (listener: () => void) => Unsubscribe;
  /** Opens the center: live toasts that go to it leave the Toaster, and new ones go straight to it. */
  readonly open: () => MutationResult;
  /** Closes the center; nothing goes back to the Toaster. */
  readonly close: () => MutationResult;
  /**
   * Adds a notification straight to the center, without a toast. Give one loaded from a server its
   * own stable `id`: with `persist`, the stored copy and the live one are then the same notification.
   */
  readonly add: <Name extends string = string>(spec: NotificationCenterSpec<Slot, Name>) => AdmissionResult;
  /** Closes every notification of the center, live toasts that go to it included. */
  readonly clear: () => ClearResult;
}
