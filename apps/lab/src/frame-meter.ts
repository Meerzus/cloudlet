/**
 * Frame intervals of the last motion: requestAnimationFrame runs only while something moves and
 * stops on its own once the page has stood still, so a page at rest spins nothing. "Moves" is a
 * change between two frames of what the page shows in motion (its `signature`): the scroll
 * positions, the notification center's motion rules and its running animations. Events only wake
 * the meter; a frame counts when the signature changed.
 *
 * The laboratory's "Frame meter", its "Measure" and the machine bench (which reads the meter's
 * readout) all count frames this way, so their numbers mean the same.
 */

/** A frame longer than this missed the screen at 60 Hz. */
export const SLOW_FRAME = 34;
/** The budget: p95 at most 20 ms and under 1 % of the frames over 34 ms. */
export const BUDGET = { p95: 20, slowShare: 0.01 } as const;
/** The page has stood still this long: the motion is over (the scroll tint returns the blur 150 ms after a scroll, over 120 ms). */
export const STILL_MS = 400;
/** A motion that never ends (an endless animation) is cut here. */
export const LONGEST_MS = 20_000;

export interface FrameStats {
  /** Intervals between the frames of the motion. */
  readonly frames: number;
  /** 95th percentile interval, ms. */
  readonly p95: number;
  /** Longest interval, ms. */
  readonly worst: number;
  /** Intervals over 34 ms. */
  readonly slow: number;
  /** `slow / frames`. */
  readonly slowShare: number;
  /** p95 ≤ 20 ms and fewer than 1 % of the intervals over 34 ms. */
  readonly inBudget: boolean;
}

const tenth = (value: number) => Math.round(value * 10) / 10;

export function inBudget(p95: number, slowShare: number) {
  return p95 <= BUDGET.p95 && slowShare < BUDGET.slowShare;
}

/** The numbers of a list of intervals; null for fewer than two (nothing moved long enough to say). */
export function frameStats(intervals: readonly number[]): FrameStats | null {
  if (intervals.length < 2) return null;
  const sorted = [...intervals].sort((a, b) => a - b);
  const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))]!;
  const worst = sorted[sorted.length - 1]!;
  const slow = intervals.filter(interval => interval > SLOW_FRAME).length;
  const slowShare = slow / intervals.length;
  return { frames: intervals.length, p95: tenth(p95), worst: tenth(worst), slow, slowShare: Math.round(slowShare * 10_000) / 10_000, inBudget: inBudget(p95, slowShare) };
}

/** The middle value (the lower of the two middles for an even count). */
export function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor((sorted.length - 1) / 2)]!;
}

/** Several runs of one scenario: the median of each number, the budget judged on those medians. */
export function medianStats(runs: readonly (FrameStats | null)[]): FrameStats | null {
  const measured = runs.filter((run): run is FrameStats => run !== null);
  if (!measured.length) return null;
  const p95 = median(measured.map(run => run.p95));
  const slowShare = median(measured.map(run => run.slowShare));
  return {
    frames: median(measured.map(run => run.frames)), p95, worst: median(measured.map(run => run.worst)),
    slow: median(measured.map(run => run.slow)), slowShare, inBudget: inBudget(p95, slowShare),
  };
}

/**
 * The intervals that belong to a motion: from the one that led to the first frame that changed to the
 * one after the last (it holds the paint of that change). `changed[k]` says whether frame k differs
 * from frame k − 1; `intervals[k]` is the time from frame k − 1 to frame k (`intervals[0]` unused).
 */
export function motionIntervals(intervals: readonly number[], changed: readonly boolean[]): number[] {
  const first = changed.indexOf(true);
  if (first < 0) return [];
  const last = changed.lastIndexOf(true);
  return intervals.slice(Math.max(1, first), Math.min(intervals.length, last + 2));
}

/**
 * What the page shows in motion, as text: the document's scroll, and for every notification center
 * its list's scroll, its motion rules (the drawer, the cards, the backdrop's layers) and whether an
 * animation runs in it. Reading it costs no layout.
 */
export function centerSignature(doc: Document): string {
  const view = doc.defaultView!;
  let text = `${view.scrollX},${view.scrollY}`;
  for (const root of doc.querySelectorAll<HTMLElement>('[data-cloudlet-center]')) {
    const scroller = root.querySelector('.cloudlet-center-scroll');
    const sheet = root.querySelector<HTMLStyleElement>('style[data-cloudlet-center-motion]')?.sheet;
    text += `|${scroller?.scrollTop ?? 0}|`;
    if (sheet) for (const rule of sheet.cssRules) text += rule.cssText;
    // A running finite animation (a swap, a reveal) changes every frame without a rule.
    const running = root.getAnimations({ subtree: true }).filter(animation =>
      animation.playState === 'running' && animation.effect?.getComputedTiming().iterations !== Infinity);
    for (const animation of running) text += `|${String(animation.currentTime)}`;
  }
  return text;
}

export interface FrameMeter {
  /** Something may start moving: watch the frames (a page that does not move reports nothing). */
  readonly poke: () => void;
  /**
   * Runs `action` and resolves with the numbers of the motion it caused once the page stood still
   * (and the action's promise settled), or null when nothing moved.
   */
  readonly measure: (action: () => unknown) => Promise<FrameStats | null>;
  /** Called with the numbers of every motion as it ends. */
  readonly subscribe: (listener: (stats: FrameStats) => void) => () => void;
  readonly dispose: () => void;
}

export function createFrameMeter(view: Window, signature: () => string): FrameMeter {
  const listeners = new Set<(stats: FrameStats) => void>();
  let waiters: ((stats: FrameStats | null) => void)[] = [];
  let raf = 0;
  let busy = 0;
  let disposed = false;
  let start = 0;
  let wake = 0;
  let moved = 0;
  let last = 0;
  let previous = '';
  let intervals: number[] = [];
  let changed: boolean[] = [];

  const finish = () => {
    raf = 0;
    const stats = frameStats(motionIntervals(intervals, changed));
    intervals = [];
    changed = [];
    if (stats) for (const listener of listeners) listener(stats);
    const done = waiters;
    waiters = [];
    for (const resolve of done) resolve(stats);
  };
  const tick = (now: number) => {
    if (disposed) return;
    const current = signature();
    intervals.push(last ? now - last : 0);
    changed.push(intervals.length > 1 && current !== previous);
    if (changed[changed.length - 1]) moved = now;
    previous = current;
    last = now;
    if (busy || now - Math.max(moved, wake) < STILL_MS) {
      if (now - start < LONGEST_MS) { raf = view.requestAnimationFrame(tick); return; }
    }
    finish();
  };
  const poke = () => {
    if (disposed) return;
    wake = view.performance.now();
    if (raf) return;
    start = wake;
    moved = 0;
    last = 0;
    previous = '';
    raf = view.requestAnimationFrame(tick);
  };

  return {
    poke,
    measure: async action => {
      const result = new Promise<FrameStats | null>(resolve => waiters.push(resolve));
      busy += 1;
      poke();
      try { await action(); } finally { busy -= 1; poke(); }
      return result;
    },
    subscribe: listener => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    dispose: () => {
      disposed = true;
      if (raf) view.cancelAnimationFrame(raf);
      raf = 0;
      for (const resolve of waiters) resolve(null);
      waiters = [];
      listeners.clear();
    },
  };
}

/** Wakes the meter on what starts a motion by hand: a scroll, a wheel or trackpad stream, a press, a drag, a key. */
export function wakeOnInput(doc: Document, meter: FrameMeter): () => void {
  const options = { capture: true, passive: true } as const;
  const poke = () => meter.poke();
  const drag = (event: PointerEvent) => { if (event.buttons) meter.poke(); };
  const types = ['scroll', 'wheel', 'pointerdown', 'keydown', 'touchmove'] as const;
  for (const type of types) doc.addEventListener(type, poke, options);
  doc.addEventListener('pointermove', drag, options);
  return () => {
    for (const type of types) doc.removeEventListener(type, poke, options);
    doc.removeEventListener('pointermove', drag, options);
  };
}
