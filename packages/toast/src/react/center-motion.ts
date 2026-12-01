import type { NotificationCenterMotionConstants, NotificationCenterMotionOverrides } from '../center-react.js';
import { spring, tween as tweenGenerator } from './generators.js';
import type { Generator } from './generators.js';

const critical = (stiffness: number, mass = 1) => 2 * Math.sqrt(stiffness * mass);

/**
 * The notification center's motion, the one place to tune it (as MOTION is the Toaster's).
 * Durations are milliseconds at `timeScale: 1`; offsets and blur are CSS px. Starting values, to
 * be tuned on the laboratory.
 */
export const CENTER_MOTION: NotificationCenterMotionConstants = {
  /** The drawer's position opening: critically damped. */
  open: { stiffness: 320, damping: critical(320), mass: 1 },
  /** Closing: one and a half times stiffer, still critical. */
  close: { stiffness: 480, damping: critical(480), mass: 1 },
  /** A closed card lies this far past the column's own width, off the screen with its shadow. */
  travel: 56,
  /** Each next card trails the previous one by this share of the way (up to the eighth card). */
  lag: 0.12,
  /** A card that arrives in the open center grows like the Toaster's first pill. */
  enter: { duration: 200, bounce: 0.25, scale: 0.25, fade: 160 },
  /** A cleared card leaves like the Toaster's dismissed pill. */
  exit: { duration: 300, bounce: 0 },
  /** The other cards move to their new places on this spring. */
  reflow: { stiffness: 448, damping: critical(448), mass: 1 },
  /** The time and the clear button in its place swap with a blur. */
  swap: 180, swapBlur: 4,
  /** Reduced motion: opening, closing and the list change opacity only, for this long. */
  reduced: 80,
  /**
   * A group: its cards move between the stack and the list on `expand` and `collapse` (the Island's
   * shape springs, a little under critical: the cards pass their places slightly and settle);
   * collapsed, each edge under the top card lies `step` px lower and `shrink` narrower than the one
   * above; an edge's content shows over `reveal` ms from a `blur` px blur, as the heading row and
   * the button under the stack swap; `cascade` 0 moves the cards together.
   */
  stack: {
    expand: { stiffness: 900, damping: 60, mass: 2 },
    collapse: { stiffness: 900, damping: 45, mass: 1 },
    step: 10, shrink: 0.06, reveal: 160, blur: 4, cascade: 0,
  },
};

/** Cards after the eighth trail like the eighth. */
export const LAG_CARDS = 8;

const positive = new Set(['stiffness', 'mass']);

/**
 * Resolves `NotificationCenterMotion.overrides` (a debugging channel) onto the starting values with
 * the Toaster's contract: a field that is not a finite number in range (stiffness and mass > 0, the
 * rest ≥ 0) keeps its default; unknown keys are ignored.
 */
export function resolveCenterMotion(overrides: NotificationCenterMotionOverrides | undefined): NotificationCenterMotionConstants {
  if (!overrides || typeof overrides !== 'object') return CENTER_MOTION;
  const valid = (key: string, value: unknown): value is number =>
    typeof value === 'number' && Number.isFinite(value) && (positive.has(key) ? value > 0 : value >= 0);
  // Nested to any depth (the stack's springs sit inside `stack`): every number of the defaults is a field.
  const resolve = (base: Record<string, unknown>, override: unknown): Record<string, unknown> => {
    const source = override && typeof override === 'object' ? override as Record<string, unknown> : {};
    const result: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(base)) {
      result[key] = typeof value === 'number' ? valid(key, source[key]) ? source[key] : value : resolve(value as Record<string, unknown>, source[key]);
    }
    return result;
  };
  return resolve(CENTER_MOTION as unknown as Record<string, unknown>, overrides) as unknown as NotificationCenterMotionConstants;
}

type Spring = NotificationCenterMotionConstants['reflow'];
const delays = new Map<string, number>();
/**
 * How long (ms at `timeScale: 1`) a card waits so that it starts once the first card of its group
 * has covered `share` of its way on `spring` from rest: the stack's cascade. Cached per spring.
 */
export function cascadeDelay(spec: Spring, share: number): number {
  if (!(share > 0)) return 0;
  const goal = Math.min(share, 0.95) * PERMILLE;
  const name = `${spec.stiffness}/${spec.damping}/${spec.mass}/${goal}`;
  let delay = delays.get(name);
  if (delay === undefined) {
    const generator = spring({ from: 0, to: PERMILLE, velocity: 0, ...spec });
    delay = 0;
    while (delay < 5000 && generator.next(delay).value < goal) delay++;
    if (delays.size > 64) delays.clear();
    delays.set(name, delay);
  }
  return delay;
}

/**
 * A card of a group in the group's own terms (px from the top of its `li`, layout values untouched
 * by transforms). `plain` is a card in the flow, its look scaled from its top centre: the top card
 * of a stack and every card of an expanded group. `edge` (levels 1 and 2) and `hidden` (behind the
 * second edge, at level 2) are bottom-aligned with the top card (`list` + `first`), lowered by
 * `step × level` and narrowed from their bottom centre by the CSS, and clipped at rest to the top
 * card's height (`restClip`).
 */
export interface StackBox {
  readonly kind: 'plain' | 'edge' | 'hidden';
  /** Plain: the card's layout top. */
  readonly top: number;
  /** The card's own height. */
  readonly height: number;
  /** The top of the group's list, and the height of the stack's top card. */
  readonly list: number;
  readonly first: number;
  /** 0 for a plain card, 1 or 2 for an edge, 2 for a hidden card. */
  readonly level: number;
}
/** A card's channels in its box's terms: offset, scale and clip from the top, with the speeds (per second). */
export interface StackLook { readonly y: number; readonly s: number; readonly c: number; readonly vy: number; readonly vs: number }
/** What a card looks like in the group: the visible top and bottom, its scale, and their speeds. */
export interface StackVisual { readonly top: number; readonly bottom: number; readonly scale: number; readonly vbottom: number; readonly vscale: number }
type StackGeometry = Pick<NotificationCenterMotionConstants['stack'], 'step' | 'shrink'>;

/** The clip from the top a card's place gives it at rest: an edge shows the top card's height. */
export const restClip = (box: StackBox) => box.kind === 'plain' ? 0 : Math.max(0, box.height - box.first);
const narrowing = (box: StackBox, geometry: StackGeometry) => Math.max(0.05, 1 - box.level * geometry.shrink);

/** How a card looks with `look` in `box`; the clip in force is the channel's while it runs (`clipping`), else the place's own. */
export function stackVisual(box: StackBox, look: StackLook & { readonly clipping: boolean }, geometry: StackGeometry): StackVisual {
  const clip = look.clipping ? look.c : restClip(box);
  if (box.kind === 'plain') {
    const base = box.top + look.y;
    return { top: base + clip * look.s, bottom: base + box.height * look.s, scale: look.s, vbottom: look.vy + box.height * look.vs, vscale: look.vs };
  }
  const narrow = narrowing(box, geometry);
  const bottom = box.list + box.first + box.level * geometry.step + narrow * look.y;
  const scale = narrow * look.s;
  return { top: bottom - scale * (box.height - clip), bottom, scale, vbottom: narrow * look.vy, vscale: narrow * look.vs };
}

/** The channels that give a card in `box` the look `visual`: the inverse of `stackVisual`, the clip within the card. */
export function stackLook(box: StackBox, visual: StackVisual, geometry: StackGeometry): StackLook {
  const scale = Math.max(1e-3, visual.scale);
  const c = Math.min(box.height, Math.max(0, box.height - (visual.bottom - visual.top) / scale));
  if (box.kind === 'plain') {
    return { y: visual.bottom - box.top - box.height * scale, s: scale, c, vy: visual.vbottom - box.height * visual.vscale, vs: visual.vscale };
  }
  const narrow = narrowing(box, geometry);
  return { y: (visual.bottom - box.list - box.first - box.level * geometry.step) / narrow, s: scale / narrow, c, vy: visual.vbottom / narrow, vs: visual.vscale / narrow };
}

/**
 * The drawer's position runs on the spring in thousandths: the generators stop a spring within
 * 0.5 units at under 2 units/s once its range is 5 units or more, so a 0–1000 range settles within
 * 0.05 % of the travel (a fraction of a pixel), where 0–1 would snap the last 0.5 %.
 */
const PERMILLE = 1000;

type Spec =
  | { readonly stiffness: number; readonly damping: number; readonly mass: number }
  | { readonly duration: number; readonly bounce: number }
  | { readonly tween: number };
interface ChannelState {
  value: number;
  target: number;
  /** Real-time units per second, independent of timeScale. */
  velocity: number;
  animation: { generator: Generator; start: number } | null;
}

/**
 * Channels: `p` (drawer position in thousandths), `fade` (the panel's opacity, reduced motion only),
 * `blur` (the backdrop's blur layers apart from the drawer: 0 while the page scrolls under the
 * center, with the backdrop's scroll tint) and per card `x:<key>` (sideways offset under a finger, px), `y:<key>` (offset from its layout
 * place, px), `s:<key>` (scale), `c:<key>` (clip from its top, px, while it moves in a group) and
 * `o:<key>` (opacity).
 */
const resting = (key: string) => key === 'p' || key.startsWith('x:') || key.startsWith('y:') || key.startsWith('c:') ? 0 : 1;
/** Spatial channels jump under reduced motion; opacity channels fade for `reduced` ms. */
const spatial = (key: string) => key === 'p' || key.startsWith('x:') || key.startsWith('y:') || key.startsWith('s:') || key.startsWith('c:');
const CARD_CHANNELS = ['x:', 'y:', 's:', 'c:', 'o:'] as const;

interface CenterMotionOptions {
  readonly now: () => number;
  readonly requestFrame: (callback: (time: number) => void) => number;
  readonly cancelFrame: (frame: number) => void;
  /** The sole DOM writer (CSSOM rules), with the channels that changed since the last write. */
  readonly write: (changed: ReadonlySet<string>) => void;
  readonly reducedMotion?: boolean | undefined;
  readonly timeScale?: number | undefined;
  readonly constants?: NotificationCenterMotionConstants | undefined;
}

const validScale = (value: number | undefined) => typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 1;

/**
 * One RAF sampler per center over the generators of generators.ts. Every retarget starts from the
 * current value and velocity, so opening in the middle of closing turns the drawer without a jerk;
 * nothing is scheduled at rest; completion callbacks run from a frame, only for the latest request
 * of their group. A finger (the gestures) can take the position over: `grab`, `drag`, then
 * `release` back to the open position or `fling` before the center closes.
 */
export function createCenterMotion(options: CenterMotionOptions) {
  const channels = new Map<string, ChannelState>();
  const groups = new Map<string, { keys: readonly string[]; done: () => void }>();
  const changed = new Set<string>();
  let frame: number | null = null;
  let disposed = false;
  let reduced = options.reducedMotion ?? false;
  let timeScale = validScale(options.timeScale);
  let m = options.constants ?? CENTER_MOTION;

  function channel(key: string): ChannelState {
    let state = channels.get(key);
    if (!state) {
      const value = resting(key);
      channels.set(key, state = { value, target: value, velocity: 0, animation: null });
    }
    return state;
  }
  const busy = (keys: Iterable<string>) => { for (const key of keys) if (channels.get(key)?.animation) return true; return false; };
  function sample(time: number) {
    for (const [key, state] of channels) {
      const animation = state.animation;
      if (!animation) continue;
      const elapsed = Math.max(0, (time - animation.start) * timeScale);
      const next = animation.generator.next(elapsed);
      state.value = next.value;
      state.velocity = next.done ? 0 : (animation.generator.velocity?.(elapsed) ?? 0) * timeScale;
      if (next.done) { state.animation = null; state.value = state.target; }
      changed.add(key);
    }
  }
  function flush() {
    if (disposed || !changed.size) return;
    const keys = new Set(changed);
    changed.clear();
    options.write(keys);
  }
  function schedule() {
    if (!disposed && frame === null) frame = options.requestFrame(tick);
  }
  function complete() {
    for (const [name, group] of [...groups]) {
      if (disposed) return;
      if (groups.get(name) !== group || busy(group.keys)) continue;
      groups.delete(name);
      group.done();
    }
  }
  function tick() {
    frame = null;
    if (disposed) return;
    // The sampler's own clock, as every request reads it: a frame's timestamp can precede a request
    // made earlier in the same frame, which would step the curve back.
    sample(options.now());
    flush();
    complete();
    // A completion may place a channel (a hidden card's opacity back at rest).
    flush();
    if (groups.size || busy(channels.keys())) schedule();
  }
  function jump(key: string, value: number) {
    const state = channel(key);
    if (state.value !== value || state.animation) changed.add(key);
    state.value = state.target = value;
    state.velocity = 0;
    state.animation = null;
  }
  /** Retargets a channel from its value and speed; `delay` (ms at `timeScale: 1`) holds it where it is first. */
  function to(key: string, target: number, spec: Spec, time: number, delay = 0) {
    const state = channel(key);
    if (reduced) {
      if (spatial(key)) return jump(key, target);
      spec = { tween: m.reduced };
      delay = 0;
    }
    state.target = target;
    if (state.value === target && !state.animation) return;
    const generator = 'tween' in spec
      ? tweenGenerator(state.value, target, spec.tween)
      : spring({ from: state.value, to: target, velocity: state.velocity / timeScale, ...spec });
    state.animation = { generator, start: time + delay / timeScale };
  }
  /** Puts a channel at `value` with `velocity` (real-time units per second), for a retarget that follows. */
  function set(key: string, value: number, velocity: number) {
    const state = channel(key);
    const next = Number.isFinite(value) ? value : state.target;
    if (state.value !== next) changed.add(key);
    state.value = next;
    state.velocity = Number.isFinite(velocity) ? velocity : 0;
  }
  function after(name: string, keys: readonly string[], done?: () => void) {
    if (done) groups.set(name, { keys, done }); else groups.delete(name);
  }
  function request(change: (time: number) => void) {
    if (disposed) return;
    const time = options.now();
    sample(time);
    change(time);
    flush();
    if (groups.size || busy(channels.keys())) schedule();
  }
  const enterSpring = () => ({ duration: m.enter.duration, bounce: m.enter.bounce });
  const exitSpring = () => ({ duration: m.exit.duration, bounce: m.exit.bounce });

  return {
    /** The current value of a channel; `p` in 0–1 (a spring released with speed may pass 1). */
    value(key: string): number {
      const state = channels.get(key);
      const value = state ? state.value : resting(key);
      return key === 'p' ? value / PERMILLE : value;
    },
    /** Opens or closes on the position spring from where the drawer is and how fast it moves. */
    setOpen(open: boolean, done?: () => void) {
      request(time => {
        if (reduced) {
          // Calm: the cards stay in place and the panel fades in or out.
          const fade = channel('fade');
          if (open && fade.target === 1 && channel('p').value === 0) jump('fade', 0);
          jump('p', PERMILLE);
          to('fade', open ? 1 : 0, { tween: m.reduced }, time);
        } else {
          jump('fade', 1);
          to('p', open ? PERMILLE : 0, open ? m.open : m.close, time);
        }
        after('drawer', ['p', 'fade'], done);
      });
    },
    /**
     * Shows (1) or hides (0) the backdrop's blur layers apart from the drawer, over `duration` ms
     * from where they are; at once under reduced motion.
     */
    setBlur(shown: boolean, duration: number) {
      request(time => {
        if (reduced) jump('blur', shown ? 1 : 0);
        else to('blur', shown ? 1 : 0, { tween: duration }, time);
      });
    },
    /** Places the drawer without motion (an open center on the first client render). */
    place(open: boolean) {
      request(() => { jump('p', open ? PERMILLE : 0); jump('fade', 1); groups.delete('drawer'); });
    },
    /** A finger takes the position: the spring stops where it is. */
    grab() {
      request(() => { const state = channel('p'); jump('p', state.value); groups.delete('drawer'); });
    },
    /** The finger moves the drawer to `p` (0 closed, 1 open). */
    drag(p: number) {
      request(() => { if (Number.isFinite(p)) jump('p', p * PERMILLE); });
    },
    /** The finger lets go short of closing: back to open with its speed (p per second). */
    release(velocity: number, done?: () => void) {
      request(time => {
        const state = channel('p');
        state.velocity = Number.isFinite(velocity) ? velocity * PERMILLE : 0;
        to('p', PERMILLE, m.open, time);
        after('drawer', ['p', 'fade'], done);
      });
    },
    /** Sets the speed (p per second) the following `setOpen(false)` starts with. */
    fling(velocity: number) {
      const state = channel('p');
      if (!disposed && !state.animation) state.velocity = Number.isFinite(velocity) ? velocity * PERMILLE : 0;
    },
    /** A card that arrives in the open center grows in from the top. */
    enter(key: string) {
      request(time => {
        if (!reduced) { jump(`s:${key}`, m.enter.scale); to(`s:${key}`, 1, enterSpring(), time); }
        jump(`o:${key}`, 0);
        to(`o:${key}`, 1, { tween: m.enter.fade }, time);
      });
    },
    /** A card's layout place moved by `delta` px: it starts where it was and springs to the new place. */
    shift(key: string, delta: number) {
      request(time => {
        if (!Number.isFinite(delta) || Math.abs(delta) < 0.5) return;
        const state = channel(`y:${key}`);
        state.value += delta;
        changed.add(`y:${key}`);
        to(`y:${key}`, 0, m.reflow, time);
      });
    },
    /**
     * A card of a group moved between places (the stack's top, its edges, behind them, the list of
     * an expanded group): `rebase` turns its current channels into its new place's terms, so it
     * looks where it was and keeps its speed, and it springs to the place on `spring` (the clip to
     * `clip`, the place's own). `delay` holds a card that stands still (the cascade). `fade: 'in'`
     * shows a card that was hidden over `stack.reveal` ms; `'out'` fades it out, then leaves it to
     * its place's own hiding at full opacity.
     */
    fold(key: string, rebase: (look: StackLook & { readonly clipping: boolean }) => StackLook,
      options: { readonly spring: Spec; readonly clip: number; readonly delay?: number | undefined; readonly fade?: 'in' | 'out' | undefined }) {
      request(time => {
        const y = channel(`y:${key}`);
        const s = channel(`s:${key}`);
        const c = channel(`c:${key}`);
        const o = channel(`o:${key}`);
        const still = !y.animation && !s.animation && !c.animation;
        const next = rebase({ y: y.value, s: s.value, c: c.value, vy: y.velocity, vs: s.velocity, clipping: !!c.animation });
        const delay = still ? Math.max(0, options.delay ?? 0) : 0;
        set(`y:${key}`, next.y, next.vy);
        set(`s:${key}`, next.s, next.vs);
        set(`c:${key}`, next.c, 0);
        to(`y:${key}`, 0, options.spring, time, delay);
        to(`s:${key}`, 1, options.spring, time, delay);
        to(`c:${key}`, options.clip, options.spring, time, delay);
        const fade = { tween: m.stack.reveal };
        if (options.fade === 'out') {
          to(`o:${key}`, 0, fade, time, delay);
          after(`fade:${key}`, [`o:${key}`], () => jump(`o:${key}`, 1));
          return;
        }
        groups.delete(`fade:${key}`);
        if (options.fade === 'in' && !o.animation && o.value === 1) jump(`o:${key}`, 0);
        if (o.value !== 1 || o.animation) to(`o:${key}`, 1, fade, time, delay);
      });
    },
    /**
     * Starts a leaving card (its inert copy) from a card's current look, then fades and shrinks it.
     * A swiped card (`fling`) instead keeps flying sideways to `fling.to` px from where the finger let
     * it go, with the release speed (px per second), and fades. `rest` is where the copy's card lay,
     * in the copy's terms (an edge of a stack: lower, narrower, clipped); it shrinks from there.
     */
    exit(key: string, from: { x?: number; y: number; scale: number; opacity: number; clip?: number }, done: () => void,
      fling?: { readonly to: number; readonly velocity: number }, rest?: { readonly y: number; readonly s: number; readonly c: number }) {
      request(time => {
        jump(`x:${key}`, from.x ?? 0); jump(`y:${key}`, from.y); jump(`s:${key}`, from.scale); jump(`o:${key}`, from.opacity);
        jump(`c:${key}`, from.clip ?? 0);
        const home = rest ?? { y: 0, s: 1, c: 0 };
        // Calm: the copy only fades where it stands.
        if (!reduced && fling) {
          channel(`x:${key}`).velocity = Number.isFinite(fling.velocity) ? fling.velocity : 0;
          to(`x:${key}`, fling.to, m.reflow, time);
          to(`y:${key}`, home.y, m.reflow, time);
        } else if (!reduced) {
          to(`x:${key}`, 0, m.reflow, time);
          to(`y:${key}`, home.y, m.reflow, time);
          to(`s:${key}`, home.s * m.enter.scale, exitSpring(), time);
          to(`c:${key}`, home.c, m.reflow, time);
        }
        to(`o:${key}`, 0, exitSpring(), time);
        after(`exit:${key}`, CARD_CHANNELS.map(prefix => prefix + key), done);
      });
    },
    /** A finger moves a card sideways to `x` px. */
    dragCard(key: string, x: number) {
      request(() => { if (Number.isFinite(x)) jump(`x:${key}`, x); });
    },
    /** The finger lets a card go short of clearing it: back to its place with its speed (px per second). */
    releaseCard(key: string, velocity: number) {
      request(time => {
        const state = channel(`x:${key}`);
        state.velocity = Number.isFinite(velocity) ? velocity : 0;
        to(`x:${key}`, 0, m.reflow, time);
      });
    },
    /** Drops a card's channels (it left the list, or its copy finished leaving). */
    forget(key: string) {
      for (const prefix of CARD_CHANNELS) channels.delete(prefix + key);
      groups.delete(`exit:${key}`);
      groups.delete(`fade:${key}`);
    },
    /** True while a channel runs (or waits out its delay). */
    moving(key: string): boolean { return !!channels.get(key)?.animation; },
    setReducedMotion(next: boolean) {
      if (disposed || reduced === next) return;
      request(time => {
        reduced = next;
        if (!reduced) {
          // Leave the calm state: the panel is fully shown, the position carries on.
          if (channel('fade').target === 1) jump('fade', 1);
          return;
        }
        for (const [key, state] of channels) {
          if (!state.animation) continue;
          if (spatial(key) || key === 'blur') jump(key, state.target);
          else { state.animation = null; state.velocity = 0; to(key, state.target, { tween: m.reduced }, time); }
        }
      });
    },
    setTimeScale(next: number | undefined) {
      const scale = validScale(next);
      if (disposed || scale === timeScale) return;
      const time = options.now();
      sample(time);
      // Rebase running animations so their generator time stays continuous.
      for (const state of channels.values()) {
        if (state.animation) state.animation.start = time - (time - state.animation.start) * timeScale / scale;
      }
      timeScale = scale;
    },
    /** New constants apply to transitions started from now on; running ones keep their curves. */
    setConstants(next: NotificationCenterMotionConstants) { m = next; },
    get constants() { return m; },
    get reduced() { return reduced; },
    /** True while a frame is scheduled; a center at rest never keeps a RAF loop. */
    get running() { return frame !== null; },
    dispose() {
      if (disposed) return;
      disposed = true;
      if (frame !== null) options.cancelFrame(frame);
      frame = null;
      groups.clear();
      channels.clear();
    },
  };
}

export type CenterMotion = ReturnType<typeof createCenterMotion>;
