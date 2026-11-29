import type { ClearResult, MutationResult } from './controller.js';
import type { NotificationHandle, Unsubscribe } from './identity.js';
import type { AdmissionResult, NotificationContent, NotificationKind, NotificationSpec, Priority } from './notifications.js';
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
  /** The spec's `group`; null for a notification that stands alone. */
  readonly group: string | null;
  /** Wall-clock time in milliseconds since the epoch: when the controller admitted the notification, or the `time` given to `add`. */
  readonly time: number;
  /** The notification's toast is still in the Toaster. */
  readonly toast: boolean;
}

export interface NotificationCenterSnapshot<Slot = never> {
  /** The center is open: the Toaster shows nothing that goes to the center. */
  readonly open: boolean;
  /** Newest first by `time`; of two with the same time, the one that came later is first. */
  readonly entries: readonly NotificationCenterEntry<Slot>[];
  /** Entries that arrived while the center was closed, since it was last opened. */
  readonly unseen: number;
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
