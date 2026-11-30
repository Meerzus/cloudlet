'use client';

import {
  NotificationCenter as CloudletNotificationCenter,
  useNotificationCenter,
  type NotificationCenterController,
  type NotificationCenterProps as CloudletNotificationCenterProps,
  type NotificationCenterTriggerProps,
} from '@cloudlet/toast/center';
import type { ComponentPropsWithoutRef, ReactNode } from 'react';
import '@cloudlet/toast/styles.css';
import './notification-center.css';

/** A center of the application's controller, from `createNotificationCenter(controller)`. */
type Center = NotificationCenterController<ReactNode>;

export interface NotificationCenterProps extends Omit<CloudletNotificationCenterProps, 'center'> {
  /**
   * The center from `createNotificationCenter(controller)`, created and disposed with the
   * application's controller. `null` until the owner creates it: nothing renders.
   */
  center: Center | null;
}

/**
 * The notification center's panel. A local theme adapter: every prop goes to `NotificationCenter`
 * of `@cloudlet/toast/center` as it is, and all of the center's behavior stays in the package.
 */
export function NotificationCenter({ center, ...props }: NotificationCenterProps) {
  return center ? <CloudletNotificationCenter center={center} {...props} /> : null;
}

export interface NotificationCenterButtonLabels {
  /** The button's accessible name with nothing new: "Notifications" by default. */
  readonly name: string;
  /** The accessible name with `count` new notifications: "Notifications, 3 new" by default. */
  readonly unseen: (count: number) => string;
}

const LABELS: NotificationCenterButtonLabels = {
  name: 'Notifications',
  unseen: (count) => `Notifications, ${count} new`,
};

/** The badge shows counts up to this one; above it, `99+`. The accessible name keeps the exact count. */
const MAX_BADGE = 99;

/** What the center's hook gives the button; the button sets these itself. */
type OwnProps = 'type' | 'children' | 'onClick' | 'aria-label' | 'aria-expanded' | 'aria-controls' | 'aria-haspopup';

export interface NotificationCenterButtonProps extends Omit<ComponentPropsWithoutRef<'button'>, OwnProps> {
  /**
   * The center this button opens and closes. `null` until the owner creates it: the same button,
   * disabled, closed and without a count, so the server's HTML and the first client frame agree.
   */
  center: Center | null;
  labels?: Partial<NotificationCenterButtonLabels>;
}

/**
 * A bell button that opens and closes the notification center as the person, with a badge counting
 * the notifications that arrived while the center was closed. The count is in the button's
 * accessible name; the badge itself is hidden from screen readers.
 */
export function NotificationCenterButton({ center, ...props }: NotificationCenterButtonProps) {
  return center ? <ConnectedButton center={center} {...props} /> : <BellButton {...props} unseen={0} open={false} pending />;
}

function ConnectedButton({ center, ...props }: Omit<NotificationCenterButtonProps, 'center'> & { center: Center }) {
  const { open, unseen, triggerProps } = useNotificationCenter(center);
  return <BellButton {...props} unseen={unseen} open={open} trigger={triggerProps} />;
}

interface BellButtonProps extends Omit<NotificationCenterButtonProps, 'center'> {
  unseen: number;
  open: boolean;
  /** No center yet: the button waits, disabled. */
  pending?: boolean;
  /** The center's hook: its ref, `aria-controls` and the click that opens and closes the center. */
  trigger?: NotificationCenterTriggerProps;
}

function BellButton({ unseen, open, pending, trigger, labels, className, disabled, ...props }: BellButtonProps) {
  const texts = { ...LABELS, ...labels };
  const count = unseen > MAX_BADGE ? `${MAX_BADGE}+` : String(unseen);
  return (
    <button
      {...props}
      {...trigger}
      type="button"
      data-slot="notification-center-button"
      className={className ? `notification-center-button ${className}` : 'notification-center-button'}
      disabled={pending || disabled}
      aria-label={unseen > 0 ? texts.unseen(unseen) : texts.name}
      aria-expanded={open}
      aria-haspopup="dialog"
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
      {unseen > 0 && (
        <span className="notification-center-button-badge" aria-hidden="true">
          <span key={count} className="notification-center-button-count">{count}</span>
        </span>
      )}
    </button>
  );
}
