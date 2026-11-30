'use client';

import type { ReactElement, ReactNode } from 'react';
import type { NotificationCenterController } from './contracts/center.js';
import type { NotificationKind } from './contracts/notifications.js';
import type { CloudletLabels } from './react.js';

// The notification center's React interface. `center.ts` re-exports it, as the root entry does
// `react.ts`, so the subpath stays readable on the server while these values are client code.

export interface NotificationCenterLabels {
  /** The panel's visible heading and accessible name, "Notifications" by default. */
  readonly title: string;
  /** The panel's close button. */
  readonly close: string;
  /** The button that clears one card, in place of its time. */
  readonly clear: string;
  /** The line of an open center without notifications. */
  readonly empty: string;
  /** The hidden word before a card's title that tells a screen reader its kind; an empty string says nothing. */
  readonly kind: (kind: NotificationKind) => string;
  /** A card's time: `time` and `now` are milliseconds since the epoch. "now", "2m", "1h", "3d", then a date, by default. */
  readonly time: (time: number, now: number) => string;
  readonly retry: CloudletLabels['retry'];
  readonly cancel: CloudletLabels['cancel'];
  readonly cancellationRequested: CloudletLabels['cancellationRequested'];
}

/** Styling hooks of the notification center; see `NotificationCenterProps.classNames`. */
export type NotificationCenterPart = 'center' | 'header' | 'heading' | 'dismiss' | 'list' | 'card' | 'time' | 'clear' | 'empty'
  | 'icon' | 'title' | 'body' | 'description' | 'actions' | 'action' | 'form' | 'field' | 'field-error';

export interface NotificationCenterProps {
  /** The center from `createNotificationCenter(controller)`. */
  readonly center: NotificationCenterController<ReactNode>;
  /** Physical: the panel stays at that edge in RTL too. Default `right`. */
  readonly side?: 'left' | 'right';
  readonly theme?: 'system' | 'light' | 'dark';
  readonly dir?: 'ltr' | 'rtl';
  readonly labels?: Partial<NotificationCenterLabels>;
  /** Extra classes per part, added to the own `cloudlet-*` classes (never replacing them). */
  readonly classNames?: Partial<Record<NotificationCenterPart, string>>;
}

/** Spread on the app's own button: it opens and closes the center as the person. */
export interface NotificationCenterTriggerProps {
  readonly ref: (element: HTMLElement | null) => void;
  readonly 'aria-expanded': boolean;
  /** The panel's id while it is open. */
  readonly 'aria-controls': string | undefined;
  readonly 'aria-haspopup': 'dialog';
  readonly onClick: () => void;
}

export interface UseNotificationCenterResult {
  readonly open: boolean;
  /** Notifications that arrived while the center was closed, since it was last opened. */
  readonly unseen: number;
  readonly triggerProps: NotificationCenterTriggerProps;
}

/** Public component and hook signatures. */
export type NotificationCenterComponent = (props: NotificationCenterProps) => ReactElement | null;
export type UseNotificationCenter = (center: NotificationCenterController<ReactNode>) => UseNotificationCenterResult;

export { NotificationCenter, useNotificationCenter } from './react/center.js';
