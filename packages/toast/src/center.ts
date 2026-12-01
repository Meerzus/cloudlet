// The notification center's entry. It carries no client directive itself: the panel and the hook
// come through the client facade `center-react.ts`, as the root's React exports come through
// `react.ts`, so the subpath can be imported on the server. The root entry never imports this one,
// so an app without a center does not load its code.
//
// The center shows the app's own notifications: an array the app loads from wherever it likes and
// keeps up to date. It never changes the array itself; dismissing, clearing, actions and reading
// are callbacks, and the panel animates the difference between one array and the next.

export { NotificationCenter, useNotificationCenter } from './center-react.js';
export type {
  NotificationCenterBackdropConstants,
  NotificationCenterComponent,
  NotificationCenterLabels,
  NotificationCenterMotion,
  NotificationCenterMotionConstants,
  NotificationCenterMotionOverrides,
  NotificationCenterOpenOptions,
  NotificationCenterPart,
  NotificationCenterProps,
  NotificationCenterTriggerProps,
  NotificationItem,
  NotificationItemAction,
  NotificationParts,
  UseNotificationCenter,
  UseNotificationCenterResult,
} from './center-react.js';
