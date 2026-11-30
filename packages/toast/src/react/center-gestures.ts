import type { CenterPort } from '../contracts/internal.js';
import type { NotificationHandle } from '../contracts/identity.js';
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
  readonly port: CenterPort;
  /** The listed record a card's motion key stands for, if it is still listed. */
  readonly handleOf: (key: string) => NotificationHandle | null;
  /** Hands the release speed (px per second) to the copy that leaves for a swiped card; null takes it back. */
  readonly fling: (key: string, velocity: number | null) => void;
  readonly now: () => number;
}

const towards = { negative: false, positive: true } as const;

/**
 * The most speed (px/ms) a release short of its threshold springs back with. The release speed is
 * the last step of the stream over its time, so events delivered in a burst (after a stall, over a
 * remote connection) would hand the spring hundreds of px/ms and send the drawer past closed and
 * back; a finger lets go of a swipe this short far slower.
 */
const RETURN_SPEED = 2;
const returnSpeed = (velocity: number) => Number.isFinite(velocity) ? Math.max(-RETURN_SPEED, Math.min(RETURN_SPEED, velocity)) : 0;

/**
 * The notification center's swipes, on the Toaster's `createSwipe` and its thresholds
 * (`MOTION.swipe`): sideways only, vertical stays the list's native scrolling.
 *
 * Towards the drawer's edge, anywhere on the column, the drawer follows the fingers (resisting
 * outwards past open); let go past the threshold it closes as the person with the release speed,
 * short of it it springs back open with that speed. Away from the edge on a card, the card follows
 * and fades; past the threshold it is cleared as the person (`swipe`) and its copy flies on with the
 * release speed; a card of an expanded group swipes on its own. Away from the edge elsewhere, a
 * collapsed stack included, nothing happens. A sideways trackpad stream over the
 * panel never reaches the browser's back and forward swipe, and the rest of a committed stream is
 * swallowed until it goes idle, even once the closing panel is inert. Reduced motion turns the
 * swipes off; the buttons stay.
 */
export function attachCenterGestures(root: HTMLElement, options: CenterGestureOptions) {
  const { motion, port } = options;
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
        motion.drag(p <= 1 ? p : 1 + rubberBand((p - 1) * range(), MOTION.swipe.minDistance) / range());
      },
      decide: commits,
      end(offset, velocity) {
        if (!options.open()) return;
        // px/ms towards the edge → the position's speed in p per second.
        const speed = (value: number) => -value * sign * 1000 / range();
        if (commits(offset, velocity)) {
          motion.fling(speed(velocity));
          if (port.setOpen(false).status === 'applied') return;
        }
        motion.release(speed(returnSpeed(velocity)));
      },
      cancel() { if (options.open()) motion.release(0); },
    };
  }

  function cardSession(card: HTMLElement): SwipeSession | null {
    const key = card.dataset.cloudletMotionKey;
    const handle = key ? options.handleOf(key) : null;
    if (!key || !handle) return null;
    const sign = -options.edge();
    const width = card.offsetWidth || options.width();
    const live = () => options.open() && card.isConnected;
    const commits = (offset: number, velocity: number) => decideRelease(offset * sign, velocity * sign, width, towards) !== 0;
    return {
      move(offset) {
        if (!live()) return;
        // Towards the edge a card barely gives.
        motion.dragCard(key, offset * sign >= 0 ? offset : rubberBand(offset, MOTION.swipe.minDistance));
      },
      decide: commits,
      end(offset, velocity) {
        if (!live()) return;
        if (commits(offset, velocity)) {
          options.fling(key, velocity * 1000);
          if (port.dismiss(handle, 'swipe').status === 'applied') return;
          options.fling(key, null);
        }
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
