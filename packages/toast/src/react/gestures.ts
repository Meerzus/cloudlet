import { MOTION } from './motion.js';
import { cssZoom } from './zoom.js';

const { swipe } = MOTION;

/**
 * Edge resistance (iOS-style rubber band): the result approaches `dimension`
 * asymptotically and keeps the sign of the raw finger travel.
 */
export function rubberBand(offset: number, dimension: number, coefficient: number = swipe.rubberBand): number {
  if (!Number.isFinite(offset) || !(dimension > 0)) return 0;
  const travel = Math.abs(offset);
  return Math.sign(offset) * (1 - 1 / (travel * coefficient / dimension + 1)) * dimension;
}

/**
 * Release decision along one axis. Returns the sign of the travel when the swipe
 * commits that way (distance past `MOTION.swipe.distance` of `dimension`, or a flick of
 * at least `flick` px released at `velocity` px/ms or faster), 0 when it springs back.
 * A direction without a destination never commits; a flick back always cancels.
 */
export function decideRelease(offset: number, velocity: number, dimension: number,
  allowed: { readonly negative: boolean; readonly positive: boolean }): -1 | 0 | 1 {
  const sign = offset > 0 ? 1 : offset < 0 ? -1 : 0;
  if (!sign || !(sign > 0 ? allowed.positive : allowed.negative)) return 0;
  const toward = Number.isFinite(velocity) ? velocity * sign : 0;
  if (toward <= -swipe.velocity) return 0;
  const distance = Math.abs(offset);
  if (dimension > 0 && distance > dimension * swipe.distance) return sign;
  return distance >= swipe.flick && toward >= swipe.velocity ? sign : 0;
}

/**
 * The release speed of one axis: the travel over the last `MOTION.swipe.window` ms of samples, in
 * px/ms, at most `maxVelocity` either way; a span shorter than one frame counts as one frame. The
 * sample just before the window anchors it. Of a wheel stream (`'wheel'`), a quiet time before a
 * burst counts too: batched deltas after a pause are no flick. A pointer (`'pointer'`) sends a move
 * whenever it moves, so a quiet time is stillness: the anchor stands until a frame before the next
 * sample, at most back to the window's start, and a finger that rests and then flicks is measured
 * over the flick.
 */
export function createVelocity(input: 'pointer' | 'wheel' = 'wheel') {
  const samples: { time: number; position: number }[] = [];
  return {
    reset(time: number, position: number) {
      samples.length = 0;
      samples.push({ time, position });
    },
    add(time: number, position: number) {
      samples.push({ time, position });
      // Keep the window and the one sample before it.
      while (samples.length > 2 && samples[1]!.time <= time - swipe.window) samples.shift();
    },
    get(): number {
      const last = samples[samples.length - 1];
      const anchor = samples[0];
      if (!last || !anchor || last === anchor) return 0;
      // A pointer rested at the anchor until a frame before its next move: within the window, that
      // rest is no travel time.
      const from = input === 'pointer'
        ? Math.max(anchor.time, Math.min(samples[1]!.time - 16, last.time - swipe.window)) : anchor.time;
      const span = Math.max(last.time - from, 16);
      const velocity = (last.position - anchor.position) / span;
      return Number.isFinite(velocity) ? Math.max(-swipe.maxVelocity, Math.min(swipe.maxVelocity, velocity)) : 0;
    },
  };
}
type Velocity = ReturnType<typeof createVelocity>;

export type SwipeAxis = 'x' | 'y';

/** A started swipe along one axis. Offsets are raw finger travel in CSS px. */
export interface SwipeSession {
  readonly move: (offset: number) => void;
  /** Velocity is CSS px/ms along the axis, positive in the direction of positive offsets. */
  readonly end: (offset: number, velocity: number) => void;
  /** Lost capture, a second pointer, orientation change or an external cancel. */
  readonly cancel: () => void;
  /**
   * Whether a release now would commit; a trackpad stream ends as soon as it does. Without it the
   * stream commits past `MOTION.swipe` of the root's width in either direction.
   */
  readonly decide?: (offset: number, velocity: number) => boolean;
}

/** What may start from one pointerdown or wheel stream; `release` ends the intent window. */
export interface SwipeCandidate {
  readonly x: boolean;
  readonly y: boolean;
  /** `direction` is the sign of the travel that decided the axis (+1 right or down). */
  readonly start: (axis: SwipeAxis, direction: 1 | -1) => SwipeSession | null;
  readonly release: () => void;
}

interface SwipeOptions {
  /** Null ignores the input; the candidate is released exactly once. */
  readonly begin: (target: Element, input: 'pointer' | 'wheel') => SwipeCandidate | null;
  /**
   * The open Island under a wheel stream: until the stream's axis is decided, and for every
   * mostly horizontal event after that, the browser gets no wheel event from it (no history swipe),
   * even where no swipe can start (an end of the slider, reduced motion, outside the slides).
   */
  readonly claimsWheel?: (target: Element) => boolean;
  /**
   * A wheel stream that started over the root stays the root's until it goes idle, wherever the
   * pointer is now: the rest of a committed swipe is swallowed even when the root has left the hit
   * test (the notification center's panel turns inert as a swipe closes it). Streams still start
   * only over the root, and the window has a wheel listener only while such a stream lasts.
   */
  readonly holdsStream?: boolean;
  readonly now: () => number;
}

interface PointerSwipe {
  readonly pointer: number;
  readonly candidate: SwipeCandidate;
  /** Viewport px per CSS px of the host (`cssZoom`): pointer travel is divided by it. */
  readonly zoom: number;
  readonly startX: number;
  readonly startY: number;
  session: SwipeSession | null;
  axis: SwipeAxis | null;
  captured: boolean;
  x: number;
  y: number;
  /** Release speeds over the last samples (CSS px/ms). */
  readonly velocityX: Velocity;
  readonly velocityY: Velocity;
  /** The time of the last sample. */
  sampled: number;
}

interface WheelSwipe {
  /** Started over the open Island (`claimsWheel`). */
  readonly claimed: boolean;
  /** Viewport px per CSS px of the host (`cssZoom`): wheel deltas are divided by it. */
  readonly zoom: number;
  /** Decided after `MOTION.swipe.intent` px of summed travel, like a pointer. */
  axis: SwipeAxis | null;
  travelX: number;
  travelY: number;
  candidate: SwipeCandidate | null;
  session: SwipeSession | null;
  /** Committed early: the rest of the stream (macOS momentum) is swallowed until it goes idle. */
  spent: boolean;
  spentAt: number;
  lastDx: number;
  offset: number;
  /** Release speed over the last deltas (CSS px/ms), of `offset`. */
  readonly velocity: Velocity;
  time: number;
  timer: number;
}

const interactive = 'button,a,input,select,textarea,summary,label,[role="button"],[role="link"],[contenteditable]:not([contenteditable="false"])';

/**
 * Pointer and trackpad ownership for one host. The axis is decided by the first
 * `MOTION.swipe.intent` px; an axis the target does not own is given back to the
 * browser (native scroll) for the rest of the gesture. Buttons and links never start
 * a swipe, except the collapsed pill, which is itself the swipe surface. Layout,
 * physics and store commands stay with the caller.
 *
 * Travel, velocity and thresholds are CSS px of the host: under a CSS `zoom` on an
 * ancestor, pointer and wheel input (viewport px) is divided by it, so content follows
 * the finger and every distance scales with the zoomed interface.
 */
export function createSwipe(root: HTMLElement, options: SwipeOptions) {
  const view = root.ownerDocument.defaultView;
  let current: PointerSwipe | null = null;
  let wheel: WheelSwipe | null = null;
  let suppressUntil = 0;
  let disposed = false;
  if (!view) return { cancel() {}, dispose() {}, get active() { return false; } };

  function finish(): PointerSwipe | null {
    const gesture = current;
    if (!gesture) return null;
    // Lost capture, store updates and callbacks can be synchronous/reentrant:
    // clear ownership before releasing anything.
    current = null;
    delete root.dataset.dragging;
    if (gesture.captured && root.hasPointerCapture?.(gesture.pointer)) root.releasePointerCapture(gesture.pointer);
    gesture.candidate.release();
    return gesture;
  }
  function endWheel(commit: boolean) {
    const stream = wheel;
    if (!stream) return;
    wheel = null;
    if (options.holdsStream) view!.removeEventListener('wheel', held as EventListener, false);
    view!.clearTimeout(stream.timer);
    if (stream.session) delete root.dataset.dragging;
    stream.candidate?.release();
    if (commit) stream.session?.end(stream.offset, stream.velocity.get());
    else stream.session?.cancel();
  }
  const cancel = () => {
    finish()?.session?.cancel();
    endWheel(false);
  };
  const secondPointer = (event: PointerEvent) => {
    if (current && event.pointerId !== current.pointer) cancel();
  };
  const down = (event: PointerEvent) => {
    // A new deliberate activation must work even if a previous browser did not
    // generate the compatibility click suppressed after an accepted drag.
    if (disposed || current || !event.isPrimary || event.button !== 0) return;
    suppressUntil = 0;
    const target = event.target;
    if (!(target instanceof view.Element)) return;
    const control = target.closest(interactive);
    if (control && root.contains(control) && !control.matches('[data-cloudlet-pill]')) return;
    endWheel(false);
    const candidate = options.begin(target, 'pointer');
    if (!candidate) return;
    const velocityX = createVelocity('pointer');
    const velocityY = createVelocity('pointer');
    velocityX.reset(event.timeStamp, 0);
    velocityY.reset(event.timeStamp, 0);
    current = {
      pointer: event.pointerId, candidate, zoom: cssZoom(root), startX: event.clientX, startY: event.clientY, session: null, axis: null,
      captured: false, x: 0, y: 0, velocityX, velocityY, sampled: event.timeStamp,
    };
  };
  function sample(gesture: PointerSwipe, event: PointerEvent) {
    // A busy main thread hands over the moves of several frames at once: their own times keep a
    // steady drag from reading as a flick. Out-of-order times are left to the event's own.
    for (const moved of event.getCoalescedEvents?.() ?? []) {
      const time = moved.timeStamp;
      if (!Number.isFinite(time) || time <= gesture.sampled || time >= event.timeStamp) continue;
      gesture.sampled = time;
      gesture.velocityX.add(time, (moved.clientX - gesture.startX) / gesture.zoom);
      gesture.velocityY.add(time, (moved.clientY - gesture.startY) / gesture.zoom);
    }
    gesture.x = (event.clientX - gesture.startX) / gesture.zoom;
    gesture.y = (event.clientY - gesture.startY) / gesture.zoom;
    // A pause before lifting the finger is in the window too: it is no flick.
    gesture.velocityX.add(event.timeStamp, gesture.x);
    gesture.velocityY.add(event.timeStamp, gesture.y);
    gesture.sampled = Math.max(gesture.sampled, event.timeStamp);
  }
  const move = (event: PointerEvent) => {
    const gesture = current;
    if (!gesture || event.pointerId !== gesture.pointer) return;
    sample(gesture, event);
    if (!gesture.session) {
      const horizontal = Math.abs(gesture.x);
      const vertical = Math.abs(gesture.y);
      if (Math.max(horizontal, vertical) < swipe.intent) return;
      // The first directional intent wins; an axis the target does not own stays native.
      const axis: SwipeAxis = horizontal > vertical ? 'x' : 'y';
      const travel = axis === 'x' ? gesture.x : gesture.y;
      const session = gesture.candidate[axis] ? gesture.candidate.start(axis, travel < 0 ? -1 : 1) : null;
      if (!session || current !== gesture) { cancel(); return; }
      gesture.session = session;
      gesture.axis = axis;
      try {
        root.setPointerCapture(gesture.pointer);
        gesture.captured = true;
      } catch { cancel(); return; }
      root.dataset.dragging = axis;
      // A text selection left in the host would turn the next press into native drag and drop.
      const selection = view.getSelection();
      if (selection?.anchorNode && root.contains(selection.anchorNode)) selection.removeAllRanges();
    }
    suppressUntil = options.now() + swipe.suppressClick;
    if (event.cancelable) event.preventDefault();
    gesture.session.move(gesture.axis === 'x' ? gesture.x : gesture.y);
  };
  const up = (event: PointerEvent) => {
    const gesture = current;
    if (!gesture || event.pointerId !== gesture.pointer) return;
    sample(gesture, event);
    finish();
    const x = gesture.axis === 'x';
    gesture.session?.end(x ? gesture.x : gesture.y, x ? gesture.velocityX.get() : gesture.velocityY.get());
  };
  const cancelled = (event: PointerEvent) => {
    if (current?.pointer === event.pointerId) cancel();
  };
  // Touch input is implicitly captured by the pressed element; moving the capture to
  // the host fires a bubbling lostpointercapture there. Only the host's own loss counts.
  const lost = (event: PointerEvent) => {
    if (event.target === root && current?.captured && current.pointer === event.pointerId) cancel();
  };
  // While the host owns a press, the browser must not start selecting or dragging content.
  const native = (event: Event) => { if (current && (event.type === 'dragstart' || current.session)) event.preventDefault(); };
  const click = (event: MouseEvent) => {
    // Keyboard/AT clicks have detail=0 and remain available during any return.
    if (event.detail === 0 || suppressUntil === 0 || options.now() > suppressUntil) return;
    suppressUntil = 0;
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  const scroll = (event: WheelEvent) => {
    // Pinch zoom (ctrl+wheel) and a running pointer swipe stay untouched.
    if (disposed || current || event.ctrlKey) return;
    if (options.holdsStream && !wheel && !(event.target instanceof view.Node && root.contains(event.target))) return;
    // Pixel deltas are viewport px; lines and pages are counted in the host's own CSS px.
    const zoom = wheel?.zoom ?? cssZoom(root);
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? root.clientWidth || 1 : 1 / zoom;
    const dx = event.deltaX * unit;
    const dy = event.deltaY * unit;
    const time = event.timeStamp;
    if (wheel?.spent) {
      // Momentum only decays. A new swipe accelerates or reverses and starts a fresh stream;
      // vertical scrolling stays native.
      const previous = wheel.lastDx;
      const renewed = time - wheel.spentAt > swipe.wheelLock
        && (Math.abs(dx) > Math.abs(previous) * 1.5 + 2 || (dx !== 0 && previous !== 0 && Math.sign(dx) !== Math.sign(previous)));
      if (renewed) endWheel(false);
      else {
        view.clearTimeout(wheel.timer);
        wheel.timer = view.setTimeout(() => endWheel(true), swipe.wheelIdle);
        wheel.lastDx = dx;
        if (Math.abs(dx) >= Math.abs(dy)) event.preventDefault();
        return;
      }
    }
    if (!wheel) {
      const claimed = event.target instanceof view.Element && (options.claimsWheel?.(event.target) ?? false);
      wheel = {
        claimed, zoom, axis: null, travelX: 0, travelY: 0, candidate: null, session: null,
        spent: false, spentAt: 0, lastDx: dx, offset: 0, velocity: createVelocity(), time, timer: 0,
      };
      // The stream's events outside the root reach the window only while the stream lasts: the
      // page's own wheel scrolling never waits on a listener that can cancel it.
      if (options.holdsStream) view.addEventListener('wheel', held as EventListener, { capture: false, passive: false });
    }
    const stream = wheel;
    view.clearTimeout(stream.timer);
    stream.timer = view.setTimeout(() => endWheel(true), swipe.wheelIdle);
    stream.lastDx = dx;
    if (!stream.axis) {
      // The first event alone does not decide: a trackpad swipe often lands diagonally (1, 2 px).
      stream.travelX += dx;
      stream.travelY += dy;
      const horizontal = Math.abs(stream.travelX);
      const vertical = Math.abs(stream.travelY);
      if (Math.max(horizontal, vertical) >= swipe.intent) {
        stream.axis = horizontal > vertical ? 'x' : 'y';
        const target = event.target;
        const candidate = stream.axis === 'x' && target instanceof view.Element ? options.begin(target, 'wheel') : null;
        // Fingers moving left scroll right (positive deltaX): the travel is the opposite of the deltas.
        const session = candidate?.x ? candidate.start('x', stream.travelX > 0 ? -1 : 1) : null;
        if (candidate && !session) candidate.release();
        if (session) {
          stream.candidate = candidate;
          stream.session = session;
          // The travel of the intent window counts, as a pointer's does.
          stream.offset = dx - stream.travelX;
          stream.velocity.reset(stream.time, stream.offset);
        }
      }
    }
    if (!stream.session) {
      // A stream that started vertical stays native until it goes idle; over the Island its
      // sideways events are still held back from the browser's back/forward swipe.
      if (stream.claimed && (!stream.axis || Math.abs(dx) > Math.abs(dy))) event.preventDefault();
      stream.time = time;
      return;
    }
    event.preventDefault();
    // Fingers moving left scroll right (positive deltaX): the content follows the fingers.
    stream.offset -= dx;
    stream.time = time;
    stream.velocity.add(time, stream.offset);
    root.dataset.dragging = 'x';
    stream.session.move(stream.offset);
    // A trackpad swipe commits as soon as its release would: macOS momentum keeps
    // sending wheel events for a second or more, which otherwise holds the preview in place.
    const velocity = stream.velocity.get();
    const commits = stream.session.decide
      ? stream.session.decide(stream.offset, velocity)
      : decideRelease(stream.offset, velocity, root.clientWidth || 0, { negative: true, positive: true }) !== 0;
    if (commits) {
      const session = stream.session;
      stream.session = null;
      stream.spent = true;
      stream.spentAt = time;
      delete root.dataset.dragging;
      stream.candidate?.release();
      session.end(stream.offset, velocity);
    }
  };
  /** The last wheel event the root heard: it reaches the window's listener too, and counts once. */
  let heard: Event | null = null;
  const own = (event: WheelEvent) => {
    heard = event;
    scroll(event);
  };
  const held = (event: WheelEvent) => {
    if (event === heard) return;
    scroll(event);
  };
  const listeners: [EventTarget, string, EventListener, boolean][] = [
    [view, 'pointerdown', secondPointer as EventListener, true],
    [root, 'pointerdown', down as EventListener, false],
    [view, 'pointermove', move as EventListener, true],
    [view, 'pointerup', up as EventListener, true],
    [view, 'pointercancel', cancelled as EventListener, true],
    [root, 'lostpointercapture', lost as EventListener, false],
    [root, 'click', click as EventListener, true],
    [root, 'dragstart', native, false],
    [root, 'selectstart', native, false],
    [root, 'wheel', own as EventListener, false],
    [view, 'orientationchange', cancel, false],
  ];
  if (view.screen?.orientation) listeners.push([view.screen.orientation, 'change', cancel, false]);
  for (const [target, type, listener, capture] of listeners) target.addEventListener(type, listener, { capture, passive: false });
  return {
    cancel,
    /** True while a pointer or trackpad swipe (or its intent window) owns the input. */
    get active() { return current !== null || wheel?.session != null; },
    dispose() {
      if (disposed) return;
      disposed = true;
      cancel();
      for (const [target, type, listener, capture] of listeners) target.removeEventListener(type, listener, capture);
    },
  };
}
