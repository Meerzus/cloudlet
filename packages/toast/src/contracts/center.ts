import type { ClearResult, MutationResult } from './controller.js';
import type { NotificationHandle, Unsubscribe } from './identity.js';
import type { AdmissionResult, NotificationContent, NotificationData, NotificationKind, NotificationSpec, Priority } from './notifications.js';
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

/** Settings of a center, given to its first `createNotificationCenter` call. */
export interface NotificationCenterOptions<Slot = never> {
  /**
   * The key of the group an entry stands in, in place of the spec's `group` (which the entry it
   * receives carries); null or undefined lets it stand alone, and so does anything but a nonempty
   * string. Called again only when the entry changes. If it throws, the spec's `group` stands and
   * the center reports one `callback-error` diagnostic from `center.groupBy`.
   */
  readonly groupBy?: (entry: NotificationCenterEntry<Slot>) => string | null | undefined;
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
  /** Adds a notification straight to the center, without a toast. */
  readonly add: <Name extends string = string>(spec: NotificationCenterSpec<Slot, Name>) => AdmissionResult;
  /** Closes every notification of the center, live toasts that go to it included. */
  readonly clear: () => ClearResult;
}
