'use client';

import {
  NotificationCenter as CloudletNotificationCenter,
  type NotificationCenterProps,
  type UseNotificationCenterResult,
} from '@cloudlet/toast/center';
import type { ComponentPropsWithoutRef } from 'react';
import '@cloudlet/toast/styles.css';
import './notification-center.css';

export { useNotificationCenter } from '@cloudlet/toast/center';
export type { NotificationCenterProps, NotificationItem, UseNotificationCenterResult } from '@cloudlet/toast/center';

/**
 * The notification center's panel over the app's own list of notifications. A local theme
 * adapter: every prop goes to `NotificationCenter` of `@cloudlet/toast/center` as it is, and all
 * of the center's behavior stays in the package.
 */
export function NotificationCenter(props: NotificationCenterProps) {
  return <CloudletNotificationCenter {...props} />;
}

export interface NotificationCenterButtonLabels {
  /** The button's accessible name with nothing unread: "Notifications" by default. */
  readonly name: string;
  /** The accessible name with `count` unread notifications: "Notifications, 3 unread" by default. */
  readonly unread: (count: number) => string;
}

const LABELS: NotificationCenterButtonLabels = {
  name: 'Notifications',
  unread: (count) => `Notifications, ${count} unread`,
};

/** The badge shows counts up to this one; above it, `99+`. The accessible name keeps the exact count. */
const MAX_BADGE = 99;

/** What the center's hook gives the button; the button sets these itself. */
type OwnProps = 'type' | 'children' | 'onClick' | 'aria-label' | 'aria-expanded' | 'aria-controls' | 'aria-haspopup';

export interface NotificationCenterButtonProps extends Omit<ComponentPropsWithoutRef<'button'>, OwnProps> {
  /** The center this button opens and closes: `useNotificationCenter()`. Several buttons may share one. */
  center: UseNotificationCenterResult;
  /** The badge: the app's own count, such as its unread notifications. 0 or less shows none. */
  count?: number;
  labels?: Partial<NotificationCenterButtonLabels>;
}

/**
 * A bell button that opens and closes the notification center, with a badge of the app's `count`.
 * The count is in the button's accessible name; the badge itself is hidden from screen readers.
 */
export function NotificationCenterButton({ center, count = 0, labels, className, ...props }: NotificationCenterButtonProps) {
  const texts = { ...LABELS, ...labels };
  const unread = Number.isFinite(count) && count > 0 ? Math.floor(count) : 0;
  const badge = unread > MAX_BADGE ? `${MAX_BADGE}+` : String(unread);
  return (
    <button
      {...props}
      {...center.triggerProps}
      type="button"
      data-slot="notification-center-button"
      className={className ? `notification-center-button ${className}` : 'notification-center-button'}
      aria-label={unread > 0 ? texts.unread(unread) : texts.name}
    >
      <svg
        className="notification-center-button-icon"
        viewBox="0 0 24 24"
        width="16"
        height="16"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        focusable="false"
      >
        <path d="M12 3a6 6 0 0 0-6 6v3.6l-1.6 2.7A1 1 0 0 0 5.3 17h13.4a1 1 0 0 0 .9-1.7L18 12.6V9a6 6 0 0 0-6-6Z" />
        <path d="M9.5 19.5a2.5 2.5 0 0 0 5 0" />
      </svg>
      {unread > 0 && (
        <span className="notification-center-button-badge" aria-hidden="true">
          <span key={badge} className="notification-center-button-count">{badge}</span>
        </span>
      )}
    </button>
  );
}
