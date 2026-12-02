'use client';

import type { ReactCloudletController } from './react.js';

// The Island guide's React interface. `guide.ts` re-exports it, as the root entry does `react.ts`,
// so the subpath stays readable on the server while the hook is client code.

/** How a button of the guide looks: `primary` is filled, `quiet` has no background, `default` is neutral. */
export type IslandGuideActionVariant = 'primary' | 'quiet' | 'default';

/** A button of the guide; a press calls `onAction(id)`. */
export interface IslandGuideAction {
  /** Unique among the guide's actions. */
  readonly id: string;
  readonly label: string;
  /** `default` when omitted. */
  readonly variant?: IslandGuideActionVariant | undefined;
  /** A disabled button does not call `onAction`. */
  readonly disabled?: boolean | undefined;
}

/**
 * What the Island shows while the app holds it: data, not a component. The Toaster draws it in its
 * own theme: a dot, the title, the counter at the inline end, the body under them and a row of
 * buttons. `show` takes the whole object every time; the newest one replaces the previous. Optional
 * fields may be `undefined`, so a step can be copied field by field.
 */
export interface IslandGuideContent {
  readonly title: string;
  readonly body?: string | undefined;
  /** A short position such as `2/5`, set in monospace figures at the end of the title row. */
  readonly counter?: string | undefined;
  /** In the order given; ids unique. An empty array draws no row. */
  readonly actions: readonly IslandGuideAction[];
  /** Waiting for something outside the guide (the next step's target, the app): the counter shows it. */
  readonly pending?: boolean | undefined;
  /**
   * The guide's name for agents: `toasterAgent` reports the Island as taken by it and refuses to open
   * notifications while it is there ("A tour is in progress in the Island: …"). A nonempty string.
   */
  readonly label?: string | undefined;
  /** A button was pressed. */
  readonly onAction?: ((id: string) => void) | undefined;
  /** Escape inside the guide: the person asks to leave it. The guide stays until `hide()`. */
  readonly onDismiss?: (() => void) | undefined;
}

/**
 * Where the guide is on screen, in viewport CSS pixels (as `getBoundingClientRect` gives them):
 * for whatever the app draws towards it.
 */
export interface IslandGuideFrame {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/**
 * The outcome of `show`:
 * - `shown`: the Island shows the content now;
 * - `waiting` (`no-host`): the guide holds the Island, but no `Toaster` of this controller is
 *   mounted, so nothing is drawn; it appears once one mounts;
 * - `rejected`: nothing changed. `occupied`: another `useIslandGuide` holds the Island (one guide per
 *   controller; it keeps it until its `hide()` or unmount). `no-controller`: neither an argument nor a
 *   `CloudletProvider` with a controller. `disposed`: the controller was disposed. `invalid-input`:
 *   the content is not an `IslandGuideContent` (also reported as an `invalid-input` diagnostic).
 */
export type IslandGuideResult =
  | { readonly status: 'shown' }
  | { readonly status: 'waiting'; readonly reason: 'no-host' }
  | { readonly status: 'rejected'; readonly reason: 'occupied' | 'no-controller' | 'disposed' | 'invalid-input' };

export interface UseIslandGuideResult {
  /**
   * Puts the content in the Island, or replaces what this hook put there. While the guide is there
   * the Island shows it alone: notifications still arrive into the stack and its badge counts them,
   * but none opens the Island, even with `attention: 'open'`, until `hide()`. Call it from an event
   * handler or an effect, not during render. The same function every render.
   */
  readonly show: (content: IslandGuideContent) => IslandGuideResult;
  /** Gives the Island back; notifications waiting for it then open as usual. The same function every render. */
  readonly hide: () => void;
  /** This hook holds the Island. */
  readonly active: boolean;
  /** Where the guide was drawn last; null while this hook holds nothing or nothing is drawn. */
  readonly frame: IslandGuideFrame | null;
}

/** Public hook signature. */
export type UseIslandGuide = (controller?: ReactCloudletController | null) => UseIslandGuideResult;

export { useIslandGuide } from './react/guide-hook.js';
