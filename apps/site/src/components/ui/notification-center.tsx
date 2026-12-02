'use client';

import { NotificationCenter as CloudletNotificationCenter, type NotificationCenterProps } from '@cloudlet/toast/center';
import '@cloudlet/toast/styles.css';
import './notification-center.css';

export { useNotificationCenter } from '@cloudlet/toast/center';
export type { NotificationCenterProps, NotificationItem, UseNotificationCenterResult } from '@cloudlet/toast/center';
export { NotificationCenterButton } from './notification-center-button';
export type { NotificationCenterButtonLabels, NotificationCenterButtonProps } from './notification-center-button';

/**
 * The notification center's panel over the app's own list of notifications. A local theme
 * adapter: every prop goes to `NotificationCenter` of `@cloudlet/toast/center` as it is, and all
 * of the center's behavior stays in the package.
 */
export function NotificationCenter(props: NotificationCenterProps) {
  return <CloudletNotificationCenter {...props} />;
}
