'use client';

import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { SpringConfig } from '@/lib/spring';
import {
  centerOf,
  chooseSide,
  closedHole,
  describeTarget,
  fullHole,
  inflate,
  overlayPath,
  pillAt,
  placePill,
  resolveTarget,
  roundedRectPath,
  type OnboardingPlacement,
  type OnboardingTarget,
  type PillLayout,
  type Rect,
  type Size,
} from './geometry';
import { SPRING_STEP, SpringChannel } from './spring-channel';
import './onboarding.css';

export type { OnboardingPlacement, OnboardingTarget } from './geometry';

export interface OnboardingStep {
  /** Unique within the list; `step`, `defaultStep` and `onStepChange` speak in ids. */
  readonly id: string;
  /** What the step points at; without one (or when it is not found) the pill stands in the centre. */
  readonly target?: OnboardingTarget;
  readonly title: string;
  readonly body?: string;
  /** Side of the target for the pill; `auto` (the default) picks the side where it fits. */
  readonly placement?: OnboardingPlacement;
  /** Go on when the person presses the target instead of Next. */
  readonly advanceOn?: 'click';
}

export interface OnboardingFinish {
  /** `completed`: Done on the last step. `skipped`: Skip. */
  readonly reason: 'completed' | 'skipped';
  /** Id of the step the tour was on. */
  readonly step: string;
}

export interface OnboardingLabels {
  readonly next: string;
  readonly back: string;
  readonly done: string;
  readonly skip: string;
}

export const DEFAULT_LABELS: OnboardingLabels = { next: 'Next', back: 'Back', done: 'Done', skip: 'Skip' };

export interface OnboardingProps {
  readonly steps: readonly OnboardingStep[];
  /** Whether the tour is shown (controlled). */
  readonly open?: boolean;
  /** Whether the tour opens on its own after mount (uncontrolled). */
  readonly defaultOpen?: boolean;
  /** Called when the person closes the tour (Done, Skip); not when the app closes it through `open`. */
  readonly onOpenChange?: (open: boolean) => void;
  /** Id of the current step (controlled). */
  readonly step?: string;
  /** Step the tour starts on (uncontrolled); the first step by default. */
  readonly defaultStep?: string;
  readonly onStepChange?: (id: string) => void;
  /** How the person closed the tour; not called when the app closes it through `open`. */
  readonly onFinish?: (finish: OnboardingFinish) => void;
  /** localStorage key for "show once". */
  readonly storageKey?: string;
  /** `dim` (default) darkens the page around a cutout; `none` leaves the page bright with a ring on the target. */
  readonly overlay?: 'dim' | 'none';
  readonly labels?: Partial<OnboardingLabels>;
  /** Moves without flight, like the system's reduced motion or a `data-reduced-motion` ancestor of `<body>`. */
  readonly reducedMotion?: boolean;
  /** Class on the tour's layer; set `--onboarding-*` variables through it. */
  readonly className?: string;
}

// --- Motion ---------------------------------------------------------------------------------------

/** The Island's motion numbers: its shape springs, the slide, the header's blur swap and the reduced fade. */
const MOTION = {
  shapeOpen: { stiffness: 900, damping: 60, mass: 2 } satisfies SpringConfig,
  shapeClose: { stiffness: 900, damping: 45, mass: 1 } satisfies SpringConfig,
  slide: { stiffness: 1200, damping: 60, mass: 1 } satisfies SpringConfig,
  blurOut: 200,
  blurIn: 260,
  blur: 6,
  /** The content unblurs a moment after the shape has started to grow. */
  contentDelay: 70,
  /** Reduced motion: no flight, a short fade. */
  reduced: 80,
  /** The dimming and the pill fade out over at least this long when the tour closes. */
  fadeOut: 300,
} as const;

/** Cutout around the target, the gap to the pill and the pill's distance from the viewport's edges, in px. */
const PADDING = 6;
const LAYOUT: PillLayout = { gap: 12, margin: 12 };
/** The opening grows from the focused element, a hair outside its edge. */
const ORIGIN_PADDING = 2;
/** Corner radius of the cutout that opens past the screen when the tour is completed. */
const FULL_RADIUS = 48;
/** Longest frame the springs integrate at once (a backgrounded tab must not teleport them). */
const MAX_FRAME = 0.064;

interface StageParts {
  readonly root: HTMLElement;
  readonly dim: SVGPathElement;
  readonly ring: SVGPathElement;
  readonly halo: SVGPathElement;
  readonly pill: HTMLElement;
  readonly sizer: HTMLElement;
  readonly text: HTMLElement;
  readonly leaving: HTMLElement;
}

type Mode = 'idle' | 'step' | 'collapse' | 'complete';

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

function viewportOf(element: Element): Size {
  const document = element.ownerDocument;
  const view = document.defaultView;
  // clientWidth leaves out a classic scrollbar; jsdom reports 0 for it.
  return { width: document.documentElement.clientWidth || view?.innerWidth || 0, height: document.documentElement.clientHeight || view?.innerHeight || 0 };
}

function rectOf(element: Element): Rect {
  const box = element.getBoundingClientRect();
  return { x: box.left, y: box.top, width: box.width, height: box.height };
}

/** The element's top-left corner radius in px (a percentage of its shorter side). */
function radiusOf(element: Element, rect: Rect): number {
  const view = element.ownerDocument.defaultView;
  const value = view ? view.getComputedStyle(element).borderTopLeftRadius : '';
  const number = parseFloat(value);
  if (!Number.isFinite(number)) return 0;
  return value.trim().endsWith('%') ? (Math.min(rect.width, rect.height) * number) / 100 : number;
}

/** Fully inside the viewport, so no scroll is needed to show it. */
function inView(rect: Rect, viewport: Size): boolean {
  return rect.y >= 0 && rect.x >= 0 && rect.y + rect.height <= viewport.height && rect.x + rect.width <= viewport.width;
}

const sameSize = (a: Rect, b: Rect) => Math.abs(a.width - b.width) < 0.5 && Math.abs(a.height - b.height) < 0.5;
const px = (value: number) => `${Math.round(value * 100) / 100}px`;

/**
 * The tour's moving parts: the cutout (x, y, width, height, radius on `shapeOpen`) and the pill
 * (position on `slide`, size on `shapeClose`), stepped in one requestAnimationFrame loop that runs
 * only while something moves. Each frame writes the path's `d` and the pill's transform and size,
 * and only what changed. The pill follows the cutout where it is now, so it trails a moving cutout
 * by its own spring.
 */
class Stage {
  private parts: StageParts | null = null;
  private readonly hole = {
    x: new SpringChannel(0, MOTION.shapeOpen),
    y: new SpringChannel(0, MOTION.shapeOpen),
    width: new SpringChannel(0, MOTION.shapeOpen),
    height: new SpringChannel(0, MOTION.shapeOpen),
    radius: new SpringChannel(0, MOTION.shapeOpen),
  };
  private readonly pill = {
    x: new SpringChannel(0, MOTION.slide),
    y: new SpringChannel(0, MOTION.slide),
    width: new SpringChannel(0, MOTION.shapeClose),
    height: new SpringChannel(0, MOTION.shapeClose),
  };
  private mode: Mode = 'idle';
  private still = false;
  private viewport: Size = { width: 0, height: 0 };
  private target: Element | null = null;
  /** The target's rectangle at the last measure: a scroll moves the cutout by the difference. */
  private targetRect: Rect | null = null;
  /** Where the cutout is headed (around the target); `null` for a step without a target. */
  private aim: Rect | null = null;
  private placement: OnboardingPlacement = 'auto';
  private pillSize: Size = { width: 0, height: 0 };
  /** Where a collapsing pill shrinks to. */
  private sink: Rect | null = null;
  private frame = 0;
  private last = 0;
  private carry = 0;
  private closedAt = 0;
  private settled: (() => void) | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private targetObserver: ResizeObserver | null = null;
  private sizeObserver: ResizeObserver | null = null;
  private textAnimation: Animation | null = null;
  private readonly written = { dim: '', ring: '', transform: '', width: '', height: '' };

  private get channels() {
    return [...Object.values(this.hole), ...Object.values(this.pill)];
  }

  get active() {
    return this.mode === 'step';
  }

  attach(parts: StageParts) {
    this.parts = parts;
    const { root, sizer } = parts;
    const view = root.ownerDocument.defaultView;
    view?.addEventListener('resize', this.onResize);
    root.ownerDocument.addEventListener('scroll', this.onScroll, { capture: true, passive: true });
    if (typeof ResizeObserver === 'function') {
      this.sizeObserver = new ResizeObserver(() => this.measurePill());
      this.sizeObserver.observe(sizer);
    }
  }

  detach() {
    const root = this.parts?.root;
    if (root) {
      root.ownerDocument.defaultView?.removeEventListener('resize', this.onResize);
      root.ownerDocument.removeEventListener('scroll', this.onScroll, { capture: true });
    }
    this.stop();
    clearTimeout(this.timer);
    this.targetObserver?.disconnect();
    this.sizeObserver?.disconnect();
    this.targetObserver = null;
    this.sizeObserver = null;
    this.textAnimation = null;
    this.parts = null;
    this.mode = 'idle';
    this.settled = null;
    this.target = null;
    this.targetRect = null;
    this.written.dim = this.written.ring = this.written.transform = this.written.width = this.written.height = '';
  }

  setStill(still: boolean) {
    this.still = still || typeof requestAnimationFrame !== 'function';
    if (this.parts) this.parts.root.dataset.motion = this.still ? 'reduced' : 'full';
    if (this.still) this.finishNow();
  }

  /**
   * Opens on `target`: the cutout starts on `origin` (the element that had focus) or, without one,
   * as a point in the middle of the target, and the pill grows out of the same place. The first
   * frame is placed before paint; only then do the springs move. An open that interrupts a close
   * picks the shapes up where they are.
   */
  open(origin: Element | null, target: Element | null, placement: OnboardingPlacement) {
    const parts = this.parts;
    if (!parts) return;
    clearTimeout(this.timer);
    this.settled = null;
    const resuming = this.mode === 'collapse' || this.mode === 'complete';
    this.mode = 'step';
    this.viewport = viewportOf(parts.root);
    if (!resuming) {
      const start = this.originRect(origin, target);
      this.jumpHole(start.rect, start.radius);
      this.pill.x.jump(start.rect.x + start.rect.width / 2);
      this.pill.y.jump(start.rect.y + start.rect.height / 2);
      this.pill.width.jump(0);
      this.pill.height.jump(0);
      this.render();
      // The layer appears from transparent: the state flips after the first frame's styles exist.
      parts.root.dataset.state = 'enter';
      void parts.root.offsetWidth;
      if (!this.still) this.fadeText(true);
    }
    parts.root.dataset.state = 'open';
    this.show(target, placement, false);
  }

  /** Points the cutout at `target` (or closes it in the centre) and moves the pill next to it. */
  show(target: Element | null, placement: OnboardingPlacement, changed: boolean) {
    const parts = this.parts;
    if (!parts || this.mode !== 'step') return;
    this.placement = placement;
    if (target !== this.target) {
      this.targetObserver?.disconnect();
      this.target = target;
      if (target && typeof ResizeObserver === 'function') {
        this.targetObserver = new ResizeObserver(() => this.aimAtTarget(MOTION.shapeOpen));
        this.targetObserver.observe(target);
      }
    }
    this.viewport = viewportOf(parts.root);
    if (target) {
      const rect = rectOf(target);
      // A target out of view scrolls into the middle; the cutout chases it as it comes (scroll events move it).
      if (!inView(rect, this.viewport) && typeof target.scrollIntoView === 'function') {
        target.scrollIntoView({ block: 'center', inline: 'nearest', behavior: this.still ? 'instant' : 'smooth' });
      }
    }
    this.measurePill(false);
    this.aimAtTarget(MOTION.shapeOpen);
    if (this.still && changed && typeof parts.pill.animate === 'function') {
      parts.pill.animate({ opacity: [0, 1] }, { duration: MOTION.reduced, easing: 'linear' });
    }
  }

  /**
   * The text swaps through a 6 px blur: `previous` (an inert copy of the text before the change)
   * blurs out over the live text that blurs in. A swap that interrupts a swap starts the outgoing
   * copy from what is on screen now.
   */
  swap(previous: HTMLElement) {
    const parts = this.parts;
    if (!parts || this.still || typeof parts.text.animate !== 'function') return;
    const shown = parseFloat(parts.text.ownerDocument.defaultView?.getComputedStyle(parts.text).opacity ?? '1');
    const from = Number.isFinite(shown) ? shown : 1;
    this.textAnimation?.cancel();
    parts.leaving.replaceChildren(previous);
    previous
      .animate({ opacity: [from, 0], filter: [`blur(${MOTION.blur * (1 - from)}px)`, `blur(${MOTION.blur}px)`] }, { duration: MOTION.blurOut, easing: 'ease-in', fill: 'forwards' })
      .finished.then(() => previous.remove(), () => {});
    this.fadeText(false);
  }

  /**
   * Closes: `collapse` shrinks the cutout and the pill back into `origin` (or the middle of the
   * cutout), `complete` opens the cutout past the screen; the dimming fades either way. `done`
   * runs once everything has settled, unless the tour opens again first.
   */
  close(kind: 'collapse' | 'complete', origin: Element | null, done: () => void) {
    const parts = this.parts;
    if (!parts) {
      done();
      return;
    }
    if (this.mode === 'idle') {
      done();
      return;
    }
    this.mode = kind;
    this.closedAt = now();
    this.settled = done;
    this.targetObserver?.disconnect();
    this.targetObserver = null;
    this.target = null;
    parts.root.dataset.state = 'closing';
    this.viewport = viewportOf(parts.root);
    if (kind === 'complete') {
      const full = fullHole(this.viewport, FULL_RADIUS);
      this.aimHole(full, FULL_RADIUS, MOTION.shapeClose);
    } else {
      const into = origin?.isConnected ? this.elementRect(origin, ORIGIN_PADDING) : null;
      const rect = into?.rect ?? centerOf(this.holeNow());
      this.aimHole(rect, into?.radius ?? 0, MOTION.shapeClose);
      this.sink = rect;
    }
    if (this.still) {
      this.finishNow();
      this.render();
      this.timer = setTimeout(() => this.settle(), MOTION.reduced);
      return;
    }
    this.kick();
  }

  // --- Internals -----------------------------------------------------------------------------------

  private elementRect(element: Element, padding: number) {
    const raw = rectOf(element);
    return { rect: inflate(raw, padding), radius: radiusOf(element, raw) + padding };
  }

  private originRect(origin: Element | null, target: Element | null): { rect: Rect; radius: number } {
    if (origin?.isConnected) return this.elementRect(origin, ORIGIN_PADDING);
    if (target) return { rect: centerOf(rectOf(target)), radius: 0 };
    return { rect: closedHole(this.viewport), radius: 0 };
  }

  private holeNow(): Rect {
    return { x: this.hole.x.value, y: this.hole.y.value, width: Math.max(0, this.hole.width.value), height: Math.max(0, this.hole.height.value) };
  }

  private jumpHole(rect: Rect, radius: number) {
    this.hole.x.jump(rect.x);
    this.hole.y.jump(rect.y);
    this.hole.width.jump(rect.width);
    this.hole.height.jump(rect.height);
    this.hole.radius.jump(radius);
  }

  private aimHole(rect: Rect, radius: number, config: SpringConfig) {
    this.hole.x.retarget(rect.x, config);
    this.hole.y.retarget(rect.y, config);
    this.hole.width.retarget(rect.width, config);
    this.hole.height.retarget(rect.height, config);
    this.hole.radius.retarget(radius, config);
  }

  /** Re-measures the target and aims the cutout there (a step without a target closes it in the centre). */
  private aimAtTarget(config: SpringConfig) {
    if (!this.parts || this.mode !== 'step') return;
    const target = this.target;
    if (target && target.isConnected) {
      const raw = rectOf(target);
      this.targetRect = raw;
      this.aim = inflate(raw, PADDING);
      this.aimHole(this.aim, radiusOf(target, raw) + PADDING, config);
    } else {
      this.targetRect = null;
      this.aim = null;
      this.aimHole(closedHole(this.viewport), 0, config);
    }
    this.update();
  }

  private measurePill(update = true) {
    const sizer = this.parts?.sizer;
    if (!sizer) return;
    this.pillSize = { width: sizer.offsetWidth, height: sizer.offsetHeight };
    if (update) this.update();
  }

  /** Where the pill heads now: beside the cutout as it is this frame, or into the collapse point. */
  private steer() {
    if (this.mode === 'step') {
      const goal = this.pillGoal(this.holeNow());
      this.pill.x.retarget(goal.x);
      this.pill.y.retarget(goal.y);
      this.pill.width.retarget(this.pillSize.width);
      this.pill.height.retarget(this.pillSize.height);
    } else if (this.mode === 'collapse' && this.sink) {
      this.pill.x.retarget(this.sink.x + this.sink.width / 2);
      this.pill.y.retarget(this.sink.y + this.sink.height / 2);
      this.pill.width.retarget(0);
      this.pill.height.retarget(0);
    }
  }

  private pillGoal(hole: Rect) {
    if (!this.aim) return placePill(null, this.pillSize, this.viewport, this.placement, LAYOUT);
    // The side is chosen for where the cutout is going, so it does not flip mid-flight.
    const side = chooseSide(this.aim, this.pillSize, this.viewport, this.placement, LAYOUT);
    return pillAt(hole, this.pillSize, this.viewport, side, LAYOUT);
  }

  /** A change of aim: under reduced motion everything lands at once, otherwise the loop runs. */
  private update() {
    if (this.still) {
      this.finishNow();
      this.render();
    } else {
      this.kick();
    }
  }

  /** Every channel at its target, nothing moving. */
  private finishNow() {
    this.steer();
    for (const channel of this.channels) channel.jump(channel.target);
  }

  private kick() {
    if (this.frame || !this.parts) return;
    this.last = now();
    this.carry = 0;
    this.frame = requestAnimationFrame(this.tick);
  }

  private stop() {
    if (this.frame) cancelAnimationFrame(this.frame);
    this.frame = 0;
  }

  private readonly tick = (time: number) => {
    this.frame = 0;
    if (!this.parts) return;
    const elapsed = Math.min(MAX_FRAME, Math.max(0, (time - this.last) / 1000));
    this.last = time;
    // Whole integration steps; the remainder carries into the next frame so no time is lost or gained.
    const steps = Math.floor((elapsed + this.carry) / SPRING_STEP + 1e-6);
    this.carry = elapsed + this.carry - steps * SPRING_STEP;
    this.steer();
    let moving = false;
    for (const channel of this.channels) moving = channel.advance(steps * SPRING_STEP) || moving;
    this.render();
    if (moving) this.frame = requestAnimationFrame(this.tick);
    else this.settle();
  };

  /** Settled: a closing tour reports once its fade has also run. */
  private settle() {
    if (this.mode !== 'collapse' && this.mode !== 'complete') return;
    const left = (this.still ? MOTION.reduced : MOTION.fadeOut) - (now() - this.closedAt);
    if (left > 1) {
      clearTimeout(this.timer);
      this.timer = setTimeout(() => this.settle(), left);
      return;
    }
    const done = this.settled;
    this.settled = null;
    this.mode = 'idle';
    done?.();
  }

  private render() {
    const parts = this.parts;
    if (!parts) return;
    const hole = this.holeNow();
    const radius = Math.max(0, this.hole.radius.value);
    const dim = overlayPath(this.viewport, hole, radius);
    const ring = roundedRectPath(hole, radius);
    if (dim !== this.written.dim) {
      parts.dim.setAttribute('d', dim);
      this.written.dim = dim;
    }
    if (ring !== this.written.ring) {
      parts.ring.setAttribute('d', ring);
      parts.halo.setAttribute('d', ring);
      this.written.ring = ring;
    }
    const transform = `translate3d(${px(this.pill.x.value)}, ${px(this.pill.y.value)}, 0)`;
    const width = px(Math.max(0, this.pill.width.value));
    const height = px(Math.max(0, this.pill.height.value));
    if (transform !== this.written.transform) {
      parts.pill.style.transform = transform;
      this.written.transform = transform;
    }
    if (width !== this.written.width) {
      parts.pill.style.width = width;
      this.written.width = width;
    }
    if (height !== this.written.height) {
      parts.pill.style.height = height;
      this.written.height = height;
    }
  }

  private fadeText(opening: boolean) {
    const text = this.parts?.text;
    if (!text || typeof text.animate !== 'function') return;
    this.textAnimation?.cancel();
    this.textAnimation = text.animate(
      { opacity: [0, 1], filter: [`blur(${MOTION.blur}px)`, 'blur(0px)'] },
      { duration: MOTION.blurIn, delay: opening ? MOTION.contentDelay : 0, easing: 'ease-out', fill: 'backwards' },
    );
  }

  private readonly onResize = () => {
    if (!this.parts) return;
    this.viewport = viewportOf(this.parts.root);
    if (this.mode === 'step') this.aimAtTarget(MOTION.shapeOpen);
    else this.render();
  };

  /**
   * A scroll that moves the target carries the cutout and the pill with it at once — the whole
   * movement shifts, so a transition in flight goes on — instead of letting a spring chase the page.
   * A target that also changed size re-aims on the spring.
   */
  private readonly onScroll = () => {
    const target = this.target;
    if (this.mode !== 'step' || !target || !this.targetRect || !this.aim) return;
    const rect = rectOf(target);
    if (!sameSize(rect, this.targetRect)) {
      this.aimAtTarget(MOTION.shapeOpen);
      return;
    }
    const dx = rect.x - this.targetRect.x;
    const dy = rect.y - this.targetRect.y;
    if (dx === 0 && dy === 0) return;
    const before = this.pillGoal(this.holeNow());
    this.targetRect = rect;
    this.aim = inflate(rect, PADDING);
    this.hole.x.shift(dx);
    this.hole.y.shift(dy);
    const after = this.pillGoal(this.holeNow());
    // The pill moves only as far as its goal does: one held at the viewport's edge stays there.
    this.pill.x.shift(after.x - before.x);
    this.pill.y.shift(after.y - before.y);
    this.render();
    if (this.channels.some((channel) => channel.moving)) this.kick();
  };
}

// --- State ----------------------------------------------------------------------------------------

/** A value the app may control; without control the component keeps its own. */
function useControllable<T>(controlled: T | undefined, initial: T, onChange?: (value: T) => void) {
  const [own, setOwn] = useState(initial);
  const isControlled = controlled !== undefined;
  const value = isControlled ? controlled : own;
  const set = (next: T) => {
    if (!isControlled) setOwn(next);
    onChange?.(next);
  };
  return [value, set, setOwn] as const;
}

/** Reduced motion: the system, the property or a `data-reduced-motion` ancestor; any of them stills the tour. */
function prefersStill(root: Element | null, property: boolean): boolean {
  if (property) return true;
  if (typeof window === 'undefined') return true;
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return true;
  return root?.parentElement?.closest('[data-reduced-motion]') != null;
}

/** The element that had focus when the tour opened, unless it is the page itself or inside the tour. */
function focusedOutside(root: Element): Element | null {
  const active = root.ownerDocument.activeElement;
  if (!active || active === root.ownerDocument.body || active === root.ownerDocument.documentElement || root.contains(active)) return null;
  return active;
}

/** An inert copy of the text for the blur swap: no ids or names, hidden from assistive tech. */
function snapshot(text: HTMLElement): HTMLElement {
  const copy = text.cloneNode(true) as HTMLElement;
  for (const node of [copy, ...Array.from(copy.querySelectorAll('*'))]) {
    node.removeAttribute('id');
    for (const attribute of Array.from(node.attributes)) if (attribute.name.startsWith('aria-')) node.removeAttribute(attribute.name);
  }
  copy.style.width = `${text.offsetWidth}px`;
  return copy;
}

const popoverSupported = () => typeof HTMLElement !== 'undefined' && 'popover' in HTMLElement.prototype;

/** Stops React events from the tour's portal before they bubble into the app's tree around `<Onboarding>`. */
const contain = (event: { stopPropagation: () => void }) => event.stopPropagation();

// --- Component ------------------------------------------------------------------------------------

/**
 * A product tour. Over the page it dims everything but a cutout around the step's target; the
 * cutout is one shape that springs from target to target, and a dark pill with the step's title,
 * text and "1/N" follows it with Back, Next (Done on the last step) and Skip. A press beside the
 * target does nothing; the target itself stays live. `overlay="none"` leaves the page bright and
 * pressable and rings the target instead.
 *
 * The tour opens out of the element that had focus (or the middle of the first target), Skip folds
 * it back there, Done opens the cutout past the screen. Quick presses pick the movement up where it
 * is. A step without a target, or one whose target is not found, stands in the centre. Under
 * reduced motion (system, `reducedMotion`, or `data-reduced-motion` on `<body>` or `<html>`) the
 * tour moves without flight and fades in 80 ms.
 *
 * Renders into `<body>` in the top layer (`popover="manual"`; `position: fixed` where popovers are
 * missing), nothing on the server. Styles: onboarding.css, imported here (`--onboarding-*`).
 */
export function Onboarding({
  steps,
  open: openProp,
  defaultOpen = false,
  onOpenChange,
  step: stepProp,
  defaultStep,
  onStepChange,
  onFinish,
  overlay = 'dim',
  labels: partial,
  reducedMotion = false,
  className,
}: OnboardingProps) {
  const labels = { ...DEFAULT_LABELS, ...partial };
  const initialStep = defaultStep ?? steps[0]?.id ?? '';
  const [open, setOpen] = useControllable(openProp, defaultOpen, onOpenChange);
  const [stepId, setStepId, setOwnStep] = useControllable(stepProp, initialStep, onStepChange);
  const found = steps.findIndex((item) => item.id === stepId);
  const index = found === -1 ? 0 : found;
  const step = steps[index];
  const last = index === steps.length - 1;

  // Nothing renders on the server or in the hydration pass; the tour decides after mount.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const showing = mounted && open && step !== undefined;
  // The layer stays while it closes: `exiting` holds it until the stage has settled.
  const [wasShowing, setWasShowing] = useState(showing);
  const [exiting, setExiting] = useState(false);
  if (showing !== wasShowing) {
    setWasShowing(showing);
    if (!showing) setExiting(true);
  }
  const present = showing || exiting;

  const ids = useId();
  const titleId = `${ids}-title`;
  const bodyId = `${ids}-body`;
  const stage = useRef<Stage | null>(null);
  stage.current ??= new Stage();
  const root = useRef<HTMLDivElement>(null);
  const dim = useRef<SVGPathElement>(null);
  const ring = useRef<SVGPathElement>(null);
  const halo = useRef<SVGPathElement>(null);
  const pill = useRef<HTMLDivElement>(null);
  const sizer = useRef<HTMLDivElement>(null);
  const text = useRef<HTMLDivElement>(null);
  const leaving = useRef<HTMLDivElement>(null);
  const origin = useRef<Element | null>(null);
  /** How the person closed the tour; the app closing it through `open` leaves it null (a collapse). */
  const closing = useRef<'collapse' | 'complete' | null>(null);
  const shownIndex = useRef<number | null>(null);
  const copy = useRef<HTMLElement | null>(null);
  const latest = useRef({ steps, step, reducedMotion, stepControlled: stepProp !== undefined, initialStep });
  latest.current = { steps, step, reducedMotion, stepControlled: stepProp !== undefined, initialStep };

  // The layer's lifetime: attach the stage, lift the layer into the top layer, follow reduced motion live.
  useLayoutEffect(() => {
    const parts = { root: root.current, dim: dim.current, ring: ring.current, halo: halo.current, pill: pill.current, sizer: sizer.current, text: text.current, leaving: leaving.current };
    const s = stage.current;
    if (!present || !s || Object.values(parts).some((part) => part === null)) return;
    const element = parts.root as HTMLDivElement;
    if (element.hasAttribute('popover')) {
      try {
        element.showPopover();
      } catch {
        element.removeAttribute('popover');
      }
    }
    s.attach(parts as unknown as StageParts);
    const refresh = () => s.setStill(prefersStill(element, latest.current.reducedMotion));
    refresh();
    const query = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    query?.addEventListener?.('change', refresh);
    const observer = typeof MutationObserver === 'function' ? new MutationObserver(refresh) : null;
    const document = element.ownerDocument;
    for (const node of [document.documentElement, document.body]) observer?.observe(node, { attributes: true, attributeFilter: ['data-reduced-motion'] });
    return () => {
      query?.removeEventListener?.('change', refresh);
      observer?.disconnect();
      s.detach();
      shownIndex.current = null;
      copy.current = null;
    };
  }, [present]);

  useLayoutEffect(() => {
    if (present && root.current) stage.current?.setStill(prefersStill(root.current, reducedMotion));
  }, [present, reducedMotion]);

  // Open, change step, close.
  const stepKey = step?.id;
  const placement = step?.placement ?? 'auto';
  useLayoutEffect(() => {
    const s = stage.current;
    const element = root.current;
    if (!s || !element) return;
    if (!showing) {
      if (!present) return;
      const kind = closing.current ?? 'collapse';
      closing.current = null;
      shownIndex.current = null;
      s.close(kind, origin.current, () => {
        setExiting(false);
        // An uncontrolled tour starts over next time.
        if (!latest.current.stepControlled) setOwnStep(latest.current.initialStep);
      });
      return;
    }
    const current = latest.current.step;
    if (!current) return;
    const target = resolveTarget(current.target, element.ownerDocument);
    if (current.target !== undefined && target === null && process.env.NODE_ENV !== 'production') {
      console.warn(`Onboarding: the target of step "${current.id}" (${describeTarget(current.target)}) is not in the document; the step shows in the centre.`);
    }
    if (!s.active) {
      origin.current = focusedOutside(element);
      s.open(origin.current, target, placement);
    } else {
      const changed = shownIndex.current !== null && shownIndex.current !== index;
      if (changed && copy.current) s.swap(copy.current);
      s.show(target, placement, changed);
    }
    shownIndex.current = index;
  }, [showing, present, index, stepKey, placement, overlay]);

  // A fresh copy of the text after every commit: the next step change blurs it out.
  useLayoutEffect(() => {
    if (present && text.current) copy.current = snapshot(text.current);
  });

  const finish = (reason: OnboardingFinish['reason']) => {
    if (!open || !step) return;
    closing.current = reason === 'completed' ? 'complete' : 'collapse';
    onFinish?.({ reason, step: step.id });
    setOpen(false);
  };
  const next = () => {
    if (!open) return;
    const following = steps[index + 1];
    if (following) setStepId(following.id);
    else finish('completed');
  };
  const back = () => {
    const previous = steps[index - 1];
    if (open && previous) setStepId(previous.id);
  };

  if (!present || !step || typeof document === 'undefined') return null;

  const counter = `${index + 1}/${steps.length}`;
  const actions = (live: boolean): ReactNode => (
    <>
      <button type="button" className="onboarding-button onboarding-skip" tabIndex={live ? undefined : -1} onClick={live ? () => finish('skipped') : undefined}>
        {labels.skip}
      </button>
      <span className="onboarding-spacer" />
      <button type="button" className="onboarding-button" disabled={index === 0} tabIndex={live ? undefined : -1} onClick={live ? back : undefined}>
        {labels.back}
      </button>
      <button type="button" className="onboarding-button onboarding-primary" tabIndex={live ? undefined : -1} onClick={live ? next : undefined}>
        {last ? labels.done : labels.next}
      </button>
    </>
  );

  return createPortal(
    <div
      ref={root}
      className={`onboarding${className ? ` ${className}` : ''}`}
      popover={popoverSupported() ? 'manual' : undefined}
      data-overlay={overlay}
      data-state="enter"
      onClick={contain}
      onPointerDown={contain}
      onMouseDown={contain}
    >
      <svg className="onboarding-scrim" aria-hidden="true" focusable="false">
        {/* Presses on the dimming land here and stop; pressing it must not pull focus off the page either. */}
        <path ref={dim} className="onboarding-dim" fillRule="evenodd" onPointerDown={(event) => event.preventDefault()} onMouseDown={(event) => event.preventDefault()} />
        <path ref={halo} className="onboarding-halo" />
        <path ref={ring} className="onboarding-ring" />
      </svg>
      <div ref={pill} className="onboarding-pill" role="dialog" aria-modal="false" aria-labelledby={titleId} aria-describedby={step.body ? bodyId : undefined}>
        <div ref={sizer} className="onboarding-sizer">
          <div ref={text} className="onboarding-text">
            <div className="onboarding-head">
              <span id={titleId} className="onboarding-title">{step.title}</span>
              <span className="onboarding-count">{counter}</span>
            </div>
            {step.body ? <p id={bodyId} className="onboarding-body">{step.body}</p> : null}
          </div>
          {/* Reserves the row of buttons in the pill's measured size; the live row sits on the pill's bottom edge. */}
          <div className="onboarding-actions onboarding-measure" aria-hidden="true" inert>
            {actions(false)}
          </div>
        </div>
        <div ref={leaving} className="onboarding-leaving" aria-hidden="true" inert />
        <div className="onboarding-actions onboarding-live">{actions(true)}</div>
      </div>
    </div>,
    document.body,
  );
}
