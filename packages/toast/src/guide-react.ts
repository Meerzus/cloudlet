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
  /**
   * What the button does in the guide's sequence, for the keyboard: while focus is in the guide,
   * the arrow towards the reading end (→ in a left-to-right document) presses the `next` button and
   * the other arrow presses `back`, unless it is disabled. At most one button of each.
   */
  readonly role?: IslandGuideActionRole | undefined;
}

/** A button's place in the guide's sequence: `back` and `next` answer the arrow keys. */
export type IslandGuideActionRole = 'back' | 'next';

/** How `show` treats focus. */
export interface IslandGuideShowOptions {
  /**
   * Moves focus into the guide, on its `primary` button (or its first enabled one): for a guide a
   * person has just asked for, such as a tour started by a button. Without it focus stays where it
   * is, and the guide is reachable with Tab or F6 and announced. Applies to this call only; when no
   * `Toaster` is mounted yet, focus moves once one draws the guide.
   */
  readonly focus?: boolean | undefined;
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
  /** Waiting for something outside the guide (the next step's target, the app): the counter shows it and the guide is `aria-busy`. */
  readonly pending?: boolean | undefined;
  /**
   * The guide's name for people: screen readers name its landmark by it (by the title when
   * omitted). It also names the guest for agents when `ref` is omitted. A nonempty string.
   */
  readonly label?: string | undefined;
  /**
   * The guide's name for agents: `toasterAgent` reports the Island as taken by it (`guest: { ref }`)
   * and refuses to open notifications while it is there ("A tour is in progress in the Island: …").
   * Give the `ref` of the guide's own record on the agent bridge, so an agent steers the guide
   * through that record; `label` when omitted. A nonempty string.
   */
  readonly ref?: string | undefined;
  /** A button was pressed. */
  readonly onAction?: ((id: string) => void) | undefined;
  /** Escape while focus is in the guide: the person asks to leave it. The guide stays until `hide()`. */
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
   * but none opens the Island, even with `attention: 'open'`, until `hide()`. The guide is a landmark
   * that Tab reaches in its place and F6 jumps to and back from; a new title, counter or body is
   * read in the Toaster's polite live region. Focus moves into it only with `{ focus: true }`. Call
   * it from an event handler or an effect, not during render. The same function every render.
   */
  readonly show: (content: IslandGuideContent, options?: IslandGuideShowOptions) => IslandGuideResult;
  /**
   * Gives the Island back; notifications waiting for it then open as usual. Focus that was in the
   * guide returns to where it was before it entered the guide. The same function every render.
   */
  readonly hide: () => void;
  /** This hook holds the Island. */
  readonly active: boolean;
  /**
   * Where the guide comes to rest: its box as laid out for the content it shows, once its shape has
   * grown or morphed to it (and once the stack has flown to a new `position`). It changes when the
   * content or the layout does, not on every frame of the motion, so a render that reads it is not
   * repeated per frame. Null while this hook holds nothing or nothing is drawn.
   */
  readonly frame: IslandGuideFrame | null;
  /**
   * Follows the shape as it is drawn, frame by frame: `listener` gets the frame at once and then on
   * every animation frame in which the shape moves (growing out of a dot or the stack's pill, a new
   * step's size, the stack flying to a new `position`), outside React, so nothing renders per frame.
   * Under reduced motion the shape is at its end at once, and so are the frames. Null while this hook
   * holds nothing or nothing is drawn. Returns the function that stops listening. A listener that
   * throws is reported as a `callback-error` diagnostic. The same function until the controller changes.
   */
  readonly subscribeFrame: (listener: (frame: IslandGuideFrame | null) => void) => () => void;
}

/** Public hook signature. */
export type UseIslandGuide = (controller?: ReactCloudletController | null) => UseIslandGuideResult;

export { useIslandGuide } from './react/guide-hook.js';
