import type { CenterMotion } from './center-motion.js';
import { createSwipe, decideRelease, rubberBand } from './gestures.js';
import type { SwipeCandidate, SwipeSession } from './gestures.js';
import { MOTION } from './motion.js';

/** What the center's swipes read from the panel at the moment they need it. */
interface CenterGestureOptions {
  readonly motion: CenterMotion;
  /** The column's width (CSS px): the drawer's threshold and, with `travel`, its full way. */
  readonly width: () => number;
  /** How far past its own width a closed card lies (`CENTER_MOTION.travel`). */
  readonly travel: () => number;
  /** The physical edge the drawer sits at: +1 right, -1 left (also in RTL). */
  readonly edge: () => 1 | -1;
  readonly open: () => boolean;
  /** Asks the app to close the center (its `setOpen(false)`). */
  readonly close: () => void;
  /** The listed notification a card's motion key stands for, if it is still listed and can be dismissed. */
  readonly idOf: (key: string) => string | null;
  /** Asks the app to dismiss a notification (`onDismiss`). */
  readonly dismiss: (id: string) => void;
  /**
   * Hands the release speed (px per second) and the side the card was swiped to (+1 right, -1 left)
   * to the copy that leaves for a swiped card, should it leave.
   */
  readonly fling: (key: string, velocity: number, direction: 1 | -1) => void;
  readonly now: () => number;
}

const towards = { negative: false, positive: true } as const;

/**
 * The most speed (px/ms) a release short of its threshold springs back with: the drawer springs
 * back open without passing closed on the way, whatever the swipe's own speed.
 */
const RETURN_SPEED = 2;
const returnSpeed = (velocity: number) => Number.isFinite(velocity) ? Math.max(-RETURN_SPEED, Math.min(RETURN_SPEED, velocity)) : 0;

/**
 * The notification center's swipes, on the Toaster's `createSwipe` and its thresholds
 * (`MOTION.swipe`): sideways only, vertical stays the list's native scrolling.
 *
 * Towards the drawer's edge, anywhere on the column, the drawer follows the fingers (resisting
 * outwards past open); let go past the threshold it asks the app to close and keeps the release
 * speed for the closing spring, short of it it springs back open. Away from the edge on a card that
 * can be dismissed, the card follows and fades; past the threshold the app is asked to dismiss it and
 * springs back while the app decides; its copy flies on with the release speed when the app takes it
 * out soon after, even from its place (a card the app keeps stays); a card of an expanded group
 * swipes on its own. Away from the edge elsewhere, a
 * collapsed stack included, nothing happens. A sideways trackpad stream over the
 * panel never reaches the browser's back and forward swipe, and the rest of a committed stream is
 * swallowed until it goes idle, even once the closing panel is inert. Reduced motion turns the
 * swipes off; the buttons stay.
 */
export function attachCenterGestures(root: HTMLElement, options: CenterGestureOptions) {
  const { motion } = options;
  const column = () => root.querySelector('.cloudlet-center-column');

  function drawerSession(): SwipeSession {
    const sign = options.edge();
    const range = () => Math.max(1, options.width() + options.travel());
    // The finger takes the drawer where it is, also in the middle of its spring.
    motion.grab();
    const from = Math.min(1, motion.value('p'));
    const commits = (offset: number, velocity: number) => decideRelease(offset * sign, velocity * sign, options.width(), towards) !== 0;
    return {
      move(offset) {
        if (!options.open()) return;
        const p = from - offset * sign / range();
        // Outwards past open the drawer resists.
        motion.drag(p <= 1 ? p : 1 + rubberBand((p - 1) * range(), MOTION.swipe.resist) / range());
      },
      decide: commits,
      end(offset, velocity) {
        if (!options.open()) return;
        // px/ms towards the edge → the position's speed in p per second.
        const speed = (value: number) => -value * sign * 1000 / range();
        // Released towards open with the swipe's own speed: when the app closes the center the spring
        // turns from there, keeping it; when the app keeps it open the drawer settles back.
        if (commits(offset, velocity)) {
          motion.release(speed(velocity));
          options.close();
          return;
        }
        motion.release(speed(returnSpeed(velocity)));
      },
      cancel() { if (options.open()) motion.release(0); },
    };
  }

  function cardSession(card: HTMLElement): SwipeSession | null {
    const key = card.dataset.cloudletMotionKey;
    const id = key ? options.idOf(key) : null;
    if (!key || id === null) return null;
    const sign = (options.edge() > 0 ? -1 : 1) as 1 | -1;
    const width = card.offsetWidth || options.width();
    const live = () => options.open() && card.isConnected;
    const commits = (offset: number, velocity: number) => decideRelease(offset * sign, velocity * sign, width, towards) !== 0;
    return {
      move(offset) {
        if (!live()) return;
        // Towards the edge a card barely gives.
        motion.dragCard(key, offset * sign >= 0 ? offset : rubberBand(offset, MOTION.swipe.resist));
      },
      decide: commits,
      end(offset, velocity) {
        if (!live()) return;
        if (commits(offset, velocity)) {
          options.fling(key, velocity * 1000, sign);
          options.dismiss(id);
        }
        // The card springs back while the app decides; taken out soon after (the panel's fling
        // window), it flies on from wherever the spring has taken it, with the swipe's speed.
        motion.releaseCard(key, returnSpeed(velocity) * 1000);
      },
      cancel() { if (live()) motion.releaseCard(key, 0); },
    };
  }

  function begin(target: Element): SwipeCandidate | null {
    if (motion.reduced || !options.open() || !column()?.contains(target)) return null;
    // A card of the list or of an expanded group; a collapsed stack is no card (it hides others).
    const card = target.closest<HTMLElement>('.cloudlet-center-list .cloudlet-card[data-cloudlet-motion-key]:not([data-cloudlet-place])');
    return {
      x: true, y: false,
      start: (_axis, direction) => direction === options.edge() ? drawerSession() : card ? cardSession(card) : null,
      release() {},
    };
  }

  const swipe = createSwipe(root, {
    begin,
    // Sideways streams over the open panel never turn into the browser's history swipe.
    claimsWheel: target => options.open() && root.contains(target),
    holdsStream: true,
    now: options.now,
  });
  return {
    /** Ends a running swipe; the swallowed rest of a committed trackpad stream goes on to its end. */
    cancel() { if (swipe.active) swipe.cancel(); },
    dispose: swipe.dispose,
  };
}
