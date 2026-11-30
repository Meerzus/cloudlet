import type { NotificationCenterController, NotificationCenterOptions } from './contracts/center.js';
import type { CloudletController } from './contracts/controller.js';
import type { CancellationSignal } from './contracts/operations.js';
import { createNotificationCenter as connect } from './core/center.js';

// The notification center's entry. It carries no client directive itself: the panel and the hook
// come through the client facade `center-react.ts`, as the root's React exports come through
// `react.ts`, so `createNotificationCenter` still connects and reads on the server. The root entry
// never imports this one, so an app without a center does not load its code.

export type {
  NotificationCenterController,
  NotificationCenterEntry,
  NotificationCenterGroup,
  NotificationCenterOptions,
  NotificationCenterPersist,
  NotificationCenterRevived,
  NotificationCenterSnapshot,
  NotificationCenterSpec,
  NotificationCenterStorage,
  NotificationCenterStoredEntry,
} from './contracts/center.js';
export { NotificationCenter, useNotificationCenter } from './center-react.js';
export type {
  NotificationCenterBackdropConstants,
  NotificationCenterComponent,
  NotificationCenterLabels,
  NotificationCenterMotion,
  NotificationCenterMotionConstants,
  NotificationCenterMotionOverrides,
  NotificationCenterPart,
  NotificationCenterProps,
  NotificationCenterTriggerProps,
  UseNotificationCenter,
  UseNotificationCenterResult,
} from './center-react.js';

/**
 * Connects the notification center to a controller. Connect it right after creating the controller:
 * notifications admitted before do not reach the center. A second call on the same controller
 * returns the same center with the settings of the first call (so a remount or a hot reload with a
 * new `groupBy` changes nothing), and nothing disconnects it; it lives as long as the controller.
 * Throws a TypeError for a controller this package instance did not create, for settings that are
 * not a plain object or name an unknown field, for a `groupBy` that is not a function, and for a
 * `persist` that is not a plain object with a nonempty `key`, an optional `storage` with `getItem`
 * and `setItem` functions (and `removeItem`, if given, a function) and an optional `revive`
 * function.
 */
export function createNotificationCenter<Slot = never, Signal extends CancellationSignal = CancellationSignal>(
  controller: Omit<CloudletController<Slot, Signal>, 'track'>,
  options?: NotificationCenterOptions<Slot>,
): NotificationCenterController<Slot> {
  return connect<Slot>(controller, options);
}
