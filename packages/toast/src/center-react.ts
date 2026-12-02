'use client';

import type { ReactElement, ReactNode } from 'react';
import type { CloudletSpring, CloudletTimedSpring } from './react.js';

// The notification center's React interface. `center.ts` re-exports it, as the root entry does
// `react.ts`, so the subpath stays readable on the server while these values are client code.

/** A button of a notification; a press calls `onAction(item.id, action.id)`. */
export interface NotificationItemAction {
  /** Unique among the notification's actions. */
  readonly id: string;
  readonly label: string;
}

/**
 * One notification of the app's list. The app owns the list: it loads it from wherever it likes (a
 * REST endpoint, a WebSocket, local state) and gives the center a new array whenever it changes;
 * the center never changes it itself.
 */
export interface NotificationItem {
  /** Stable and unique in the list: the center follows a notification by its id across arrays. */
  readonly id: string;
  readonly title: ReactNode;
  readonly description?: ReactNode;
  /** When it happened: a `Date` or milliseconds since the epoch. The list shows the newest first. */
  readonly time: Date | number;
  /** Notifications with the same nonempty `group` stack into one group; without it one stands alone. */
  readonly group?: string;
  /**
   * `success`, `error`, `info`, `warning` or `loading` draw the Toaster's status icon and tint; any
   * other string is the app's own kind (`data-kind` on the card) and draws no icon of its own.
   */
  readonly kind?: string;
  /** `false` marks the notification unread (`data-read="false"` and a dot); omitted, it reads as read. */
  readonly read?: boolean;
  /** Replaces the kind's icon. */
  readonly icon?: ReactNode;
  readonly actions?: readonly NotificationItemAction[];
  /** The app's own data, passed back untouched in `renderNotification`. */
  readonly data?: unknown;
}

/**
 * The parts of the default card, for `renderNotification` to place as it likes. The center keeps
 * the card's frame (`li`, its motion and swipe); what the function returns is its content.
 */
export interface NotificationParts {
  /** The status icon or `item.icon`; null without either. */
  readonly icon: ReactNode;
  /** The title as the card's heading, with `titleId`. */
  readonly title: ReactElement;
  /** The description in its part; null without one. */
  readonly description: ReactNode;
  /** The action buttons in their row; null without actions. */
  readonly actions: ReactNode;
  /**
   * The time and, in its place on hover and focus, the clear button. Leave it out and the card has
   * no clear button: it still clears by swipe and with its group.
   */
  readonly time: ReactElement;
  /** The id of the title's heading, for the app's own `aria-labelledby`. */
  readonly titleId: string;
  /** Asks the app to dismiss this notification, as its clear button does (`onDismiss`). */
  readonly dismiss: () => void;
  /** Runs an action of this notification, as its button does (`onAction`). */
  readonly action: (actionId: string) => void;
  /** The default content: the head (icon, title, time) and the body (description, actions). */
  readonly content: ReactElement;
}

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
  readonly kind: (kind: string) => string;
  /** The hidden word before the title of an unread notification, "Unread" by default. */
  readonly unread: string;
  /** A card's time: `time` and `now` are milliseconds since the epoch. "now", "2m", "1h", "3d", then a date, by default. */
  readonly time: (time: number, now: number) => string;
  /** A group's name from its key (the notifications' `group`): the key as it is by default. */
  readonly group: (key: string) => string;
  /** The button under a collapsed stack that expands it: "Deploys · 2 more" by default; `count` is the notifications under the top one. */
  readonly more: (label: string, count: number) => string;
  /** The accessible name of a group of `count` notifications: "Deploys, 3 notifications" by default. */
  readonly stack: (label: string, count: number) => string;
  /** The button that collapses an expanded group, beside its name. */
  readonly showLess: string;
  /** The two-step button in an expanded group's heading row that clears the group: "Clear" by default. */
  readonly clearGroup: string;
  /** The same button armed, and the polite status then: "Clear 3" by default; `count` is the group's notifications. */
  readonly clearGroupConfirm: (count: number) => string;
  /**
   * The accessible name of a collapsed stack's clear button, in place of its top card's time: "Clear
   * Deploys" by default. Armed, it reads `clearGroupConfirm`.
   */
  readonly clearStack: (label: string) => string;
  /** The two-step button in the panel's header that clears every notification, shown from two: "Clear all" by default. */
  readonly clearAll: string;
  /** The same button armed, and the polite status then: "Clear 5" by default; `count` is every notification of the list. */
  readonly clearAllConfirm: (count: number) => string;
}

/** Styling hooks of the notification center; see `NotificationCenterProps.classNames`. */
export type NotificationCenterPart = 'center' | 'header' | 'heading' | 'dismiss' | 'list' | 'card' | 'time' | 'clear' | 'empty'
  | 'group' | 'group-header' | 'group-title' | 'show-less' | 'group-list' | 'edge' | 'more' | 'clear-all' | 'group-clear' | 'stack-clear'
  | 'icon' | 'title' | 'body' | 'description' | 'actions' | 'action' | 'unread';

/**
 * The notification center's motion constants: durations in ms at `timeScale: 1`, offsets and blur
 * in CSS px. Reported by the laboratory's tuning panel; see `NotificationCenterMotion.overrides`.
 */
export interface NotificationCenterMotionConstants {
  /** The drawer's position spring opening. */
  readonly open: CloudletSpring;
  /** The drawer's position spring closing. */
  readonly close: CloudletSpring;
  /** How far past the column's width a closed card lies, in px. */
  readonly travel: number;
  /** The share of the way each next card trails the previous one by (0.12 = 12 %), up to the eighth card. */
  readonly lag: number;
  /** A card arriving in the open center: scale from `scale` on the spring, opacity over `fade` ms. */
  readonly enter: CloudletTimedSpring & { readonly scale: number; readonly fade: number };
  /** A card leaving the list. */
  readonly exit: CloudletTimedSpring;
  /** The other cards moving to their new places. */
  readonly reflow: CloudletSpring;
  /** The time and the clear button in its place: swap duration and blur radius in px. */
  readonly swap: number;
  readonly swapBlur: number;
  /** Reduced motion: opening, closing and the list change opacity only, for this long. */
  readonly reduced: number;
  /**
   * A group of two notifications or more. Collapsed, up to two edges lie under its top card, each
   * `step` px lower than the one above and narrower by `shrink` of the card's width (0.06 = 6 %, so
   * 0.94 and 0.88). Its cards move between the stack and the list on `expand` and `collapse`; an
   * edge's content shows over `reveal` ms from a `blur` px blur, as the group's heading row and the
   * button under the stack swap; the n-th card of the group starts once the first has covered
   * n × `cascade` of its way (0.06 = 6 % per card, up to the eighth; 0 moves them together).
   */
  readonly stack: {
    readonly expand: CloudletSpring;
    readonly collapse: CloudletSpring;
    readonly step: number;
    readonly shrink: number;
    readonly reveal: number;
    readonly blur: number;
    readonly cascade: number;
  };
}

/**
 * The notification center's backdrop constants for `backdrop="blur"`; see
 * `NotificationCenterMotion.overrides`. `layers` is how many blur layers stand under the tone: from
 * the strongest (`--cloudlet-center-blur`, at the edge) each next one, nearer the column's inner
 * side, has half the radius; one layer is a single blur of 0.7 × `--cloudlet-center-blur` fading in
 * from the band's inner edge. Without an override, an Apple engine (`navigator.vendor`) gets one.
 * `scrollTint` shows the tone alone while the page scrolls under the open center: a scroll anywhere
 * in the document but the panel's own list fades the blur layers out over 120 ms, and 150 ms without
 * one fades them back (at once under reduced motion).
 */
export interface NotificationCenterBackdropConstants {
  /** An integer from 1 to 8; 4 by default. */
  readonly layers: number;
  /** `false` by default. */
  readonly scrollTint: boolean;
}

type PartialMotion<T> = { readonly [K in keyof T]?: T[K] extends number ? number : PartialMotion<T[K]> };
/**
 * Partial `NotificationCenterMotionConstants`; nested springs and the stack's fields may be partial
 * too. `backdrop` takes `NotificationCenterBackdropConstants` fields: `layers` an integer from 1 to
 * 8, `scrollTint` a boolean; any other value keeps the default.
 */
export type NotificationCenterMotionOverrides = PartialMotion<NotificationCenterMotionConstants> & {
  readonly backdrop?: Partial<NotificationCenterBackdropConstants>;
};

export interface NotificationCenterMotion {
  /**
   * Debugging and laboratory aid: slows every transition (0.5 = twice as slow).
   * Default 1; a non-finite or nonpositive value falls back to 1. Not recommended in production.
   */
  readonly timeScale?: number;
  /**
   * Debugging and laboratory channel: replaces the motion constants live, for transitions started
   * after the change. A field that is not a finite number in range (stiffness and mass > 0, the rest
   * ≥ 0) keeps its default. Not a styling API: the values may change between releases.
   */
  readonly overrides?: NotificationCenterMotionOverrides;
}

/** Whether the center is open, uncontrolled or controlled; for `useNotificationCenter` and the panel. */
export interface NotificationCenterOpenOptions {
  /** Controls the open state; pair it with `onOpenChange`. */
  readonly open?: boolean | undefined;
  /** The first open state of an uncontrolled center; `false` by default. */
  readonly defaultOpen?: boolean | undefined;
  /** Called with the next state when a trigger, Escape, a press outside, the close button or a swipe asks to open or close. */
  readonly onOpenChange?: ((open: boolean) => void) | undefined;
}

export interface NotificationCenterProps extends NotificationCenterOpenOptions {
  /**
   * The center's open state and its triggers, from `useNotificationCenter()`. Without it the panel
   * keeps its own state from `open`, `defaultOpen` and `onOpenChange`, and has no trigger of its own.
   */
  readonly center?: UseNotificationCenterResult;
  /**
   * The app's notifications, in any order (the panel shows the newest first). Give a new array when
   * it changes: the panel animates what arrived, left and moved. Of two with one id the first counts.
   */
  readonly notifications: readonly NotificationItem[];
  /**
   * A card's clear button or a swipe asks to dismiss it. Without it a card has no clear button and
   * does not swipe; with only `onClear`, these call `onClear([id])`.
   */
  readonly onDismiss?: ((id: string) => void) | undefined;
  /**
   * A group's two-step Clear (its ids) or the header's Clear all (every id of the list) asks to clear
   * these notifications. Without it the two-step buttons call `onDismiss` for each id, and with
   * neither callback there are none.
   */
  readonly onClear?: ((ids: readonly string[]) => void) | undefined;
  /** A press of one of a notification's `actions`. The card stays: the app removes it if it wants. */
  readonly onAction?: ((id: string, actionId: string) => void) | undefined;
  /**
   * Unread notifications (`read: false`) the person has seen: those listed when the panel opens and
   * those that arrive while it is open (on a visible page), each id once per opening.
   */
  readonly onRead?: ((ids: readonly string[]) => void) | undefined;
  /** Draws a card's content from the default parts; the center keeps its frame, motion and swipe. */
  readonly renderNotification?: ((item: NotificationItem, parts: NotificationParts) => ReactNode) | undefined;
  /** Physical: the panel stays at that edge in RTL too. Default `right`. */
  readonly side?: 'left' | 'right';
  readonly theme?: 'system' | 'light' | 'dark';
  readonly dir?: 'ltr' | 'rtl';
  readonly labels?: Partial<NotificationCenterLabels>;
  /** Extra classes per part, added to the own `cloudlet-*` classes (never replacing them). */
  readonly classNames?: Partial<Record<NotificationCenterPart, string>>;
  /**
   * What lies under the panel's column and a band past it, at its edge: `blur` (the default: the
   * page blurred progressively, strongest at the edge, under a tone of `--cloudlet-center-blur-tint`;
   * one blur layer in Safari and other Apple engines; the tone of `tint` in a window narrower than
   * 48rem and where `backdrop-filter` is unsupported), `tint` (a tone, `--cloudlet-center-tint` of
   * `--cloudlet-background`, even under the column and fading out across the band) or `none` (nothing: the panel's header and
   * empty line then stand on the page, whose contrast is the app's). Any other value is `blur`.
   * Reduced transparency draws the tone of `tint` in place of `blur`: `data-reduced-transparency` on
   * an ancestor of the panel (it is portalled into the body, so on `<body>` or `<html>`; by presence,
   * live) and the system's `prefers-reduced-transparency: reduce`; an app cannot turn the blur on
   * against the system. The panel's root says the app's result in `data-backdrop` (`tint` under the
   * attribute; the system's setting is CSS and stays out of it), and with `blur` how many blur layers
   * it has in `data-backdrop-layers`. Read on every render.
   */
  readonly backdrop?: 'blur' | 'tint' | 'none';
  /** Read on every render. */
  readonly motion?: NotificationCenterMotion;
  /**
   * The app's own reduced-motion setting. `true` removes motion whatever the system says; `false`
   * and omitting it follow the system and `data-reduced-motion` on an ancestor of the panel (it is
   * portalled into the body, so on `<body>` or `<html>`; the attribute counts by presence). An app
   * cannot turn motion on against the system's `prefers-reduced-motion: reduce`. Read on every render.
   */
  readonly reducedMotion?: boolean;
  /** The nonce of the panel's own `<style>`, whose CSSOM rules carry its motion under a strict CSP. Read when the panel opens. */
  readonly nonce?: string;
}

/**
 * Spread on the app's own button: it opens and closes the center. A center takes as many buttons
 * as these props are spread on; focus returns to the one that opened it.
 */
export interface NotificationCenterTriggerProps {
  /** Returns a cleanup for the element under React 19 and later, which call it in place of `null`. */
  readonly ref: (element: HTMLElement | null) => (() => void) | undefined;
  readonly 'aria-expanded': boolean;
  /** The panel's id while it is open. */
  readonly 'aria-controls': string | undefined;
  readonly 'aria-haspopup': 'dialog';
  readonly onClick: (event?: { readonly currentTarget: EventTarget | null }) => void;
}

export interface UseNotificationCenterResult {
  readonly open: boolean;
  /** Opens or closes the center, as the app; a controlled center asks through `onOpenChange`. The same function every render. */
  readonly setOpen: (open: boolean) => void;
  readonly triggerProps: NotificationCenterTriggerProps;
}

/** Public component and hook signatures. */
export type NotificationCenterComponent = (props: NotificationCenterProps) => ReactElement | null;
export type UseNotificationCenter = (options?: NotificationCenterOpenOptions) => UseNotificationCenterResult;

export { NotificationCenter } from './react/center.js';
export { useNotificationCenter } from './react/center-hook.js';
