import type { NotificationCenterController } from './contracts/center.js';
import type { CloudletController } from './contracts/controller.js';
import type { CancellationSignal } from './contracts/operations.js';
import { createNotificationCenter as connect } from './core/center.js';

// The notification center's entry. It carries no React and no client directive; the root entry
// never imports it, so an app without a center does not load its code.

export type {
  NotificationCenterController,
  NotificationCenterEntry,
  NotificationCenterSnapshot,
  NotificationCenterSpec,
} from './contracts/center.js';

/**
 * Connects the notification center to a controller. Connect it right after creating the controller:
 * notifications admitted before do not reach the center. A second call on the same controller
 * returns the same center, and nothing disconnects it; it lives as long as the controller.
 * Throws a TypeError for a controller this package instance did not create.
 */
export function createNotificationCenter<Slot = never, Signal extends CancellationSignal = CancellationSignal>(
  controller: Omit<CloudletController<Slot, Signal>, 'track'>,
): NotificationCenterController<Slot> {
  return connect<Slot>(controller);
}
