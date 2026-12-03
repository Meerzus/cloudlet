'use client';

import { useEffect, useId, useLayoutEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { SpringConfig } from '@/lib/spring';
import {
  DEFAULT_LABELS,
  PRESS_INPUTS,
  announcement,
  areaList,
  fill,
  useOnboardingEngine,
  type OnboardingEngine,
  type OnboardingLabels,
  type OnboardingSurface,
  type OnboardingTourProps,
} from './engine';
import {
  centerOf,
  chooseSide,
  closedHole,
  fullHole,
  inflate,
  overlayPath,
  pillAt,
  placePill,
  roundedRectPath,
  targetShown,
  type OnboardingPlacement,
  type PillLayout,
  type Rect,
  type ResolveOptions,
  type Size,
} from './geometry';
import { SPRING_STEP, SpringChannel } from './spring-channel';
import './onboarding.css';

export type { OnboardingPlacement, OnboardingTarget } from './geometry';
export type { OnboardingDuration, OnboardingRemind } from './storage';

export {
  DEFAULT_LABELS,
  OnboardingTargetFound,
  useControllable,
  useOnboardingReminder,
  useTargetWarnings,
  type OnboardingAdvance,
  type OnboardingBeforeContext,
  type OnboardingFinish,
  type OnboardingLabels,
  type OnboardingReminderOptions,
  type OnboardingStep,
  type OnboardingWait,
} from './engine';

export interface OnboardingProps extends OnboardingTourProps {
  /** `dim` (default) darkens the page around a cutout; `none` leaves the page bright with a ring on the target. */
  readonly overlay?: 'dim' | 'none';
  /**
   * How the tour leaves when the app closes it through `open`: `collapse` (default) folds it back into
   * the element it opened from, like Skip; `complete` opens the cutout past the screen, like Done.
   */
  readonly exit?: 'collapse' | 'complete';
  readonly labels?: Partial<OnboardingLabels>;
  /** Moves without flight, like the system's reduced motion or a `data-reduced-motion` ancestor of `<body>`. */
  readonly reducedMotion?: boolean;
  /** Class on the tour's layer; set `--onboarding-*` variables through it. */
  readonly className?: string;
}


// --- Motion ---------------------------------------------------------------------------------------

/** The Island's motion numbers: its shape springs, the slide, the header's blur swap and the reduced fade. Shared with the checklist. */
export const MOTION = {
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
  /** The rings of the step's areas, one path of every area's outline. */
  readonly areaRing: SVGPathElement;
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

/**
 * Something of the page lies over the target's centre — a sticky header it has slid under — so the
 * cutout would show that and a press in it would land there. The tour's own layer does not count.
 */
function covered(target: Element, rect: Rect, layer: Element): boolean {
  const document = target.ownerDocument;
  if (typeof document.elementsFromPoint !== 'function') return false;
  const top = document.elementsFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2).find((element) => !layer.contains(element));
  return top !== undefined && !target.contains(top);
}

/** Inside an element that stays put while the page scrolls (a fixed or sticky header), itself included. */
function pinned(element: Element): boolean {
  const view = element.ownerDocument.defaultView;
  if (!view) return false;
  for (let node: Element | null = element; node; node = node.parentElement) {
    const position = view.getComputedStyle(node).position;
    if (position === 'fixed' || position === 'sticky') return true;
  }
  return false;
}

/**
 * The cutout's top or bottom edge, `PADDING` outside the target, would lie under something pinned to
 * the viewport — a sticky header the target sits right below — or inside the page's
 * `scroll-padding-top`. A target that is itself pinned scrolls nowhere and does not count.
 */
function edgeHidden(target: Element, rect: Rect, layer: Element): boolean {
  const document = target.ownerDocument;
  const view = document.defaultView;
  if (!view || pinned(target)) return false;
  const inset = parseFloat(view.getComputedStyle(document.documentElement).scrollPaddingTop);
  if (Number.isFinite(inset) && inset > 0 && rect.y - PADDING < inset) return true;
  if (typeof document.elementsFromPoint !== 'function') return false;
  const x = rect.x + rect.width / 2;
  return [rect.y - PADDING + 1, rect.y + rect.height + PADDING - 1].some((y) => {
    const top = document.elementsFromPoint(x, y).find((element) => !layer.contains(element));
    return top !== undefined && !target.contains(top) && !top.contains(target) && pinned(top);
  });
}

const sameSize = (a: Rect, b: Rect) => Math.abs(a.width - b.width) < 0.5 && Math.abs(a.height - b.height) < 0.5;
const px = (value: number) => `${Math.round(value * 100) / 100}px`;

/** A pointer that moved this far (px) while pressed is dragging. */
const DRAG_DISTANCE = 4;
/** After a drag, a key or a transition, the tour keeps measuring each frame until its target and areas have held still this many frames. */
const CALM_FRAMES = 12;

/** Where the step's areas get the page: what the component resolves for the current step. */
type AreaSource = () => readonly Element[];

/** Hooks the stage calls back on the component with. */
interface StageCallbacks {
  /** Finds the current step's target again, for a target the page replaced (a card re-rendered into its new column). */
  readonly relocate: () => Element | null;
  /** The current step's areas as elements, in order; one not on the page is left out. */
  readonly areas: AreaSource;
  /** The target or the set of areas is another element now: listeners move to it. */
  readonly onElementsChange: () => void;
  /** The step's target, not found when the step showed, is on the page after all: the stage follows it now. */
  readonly onFound: (element: Element) => void;
  /** The press or the drag is over: what it held back (moving focus) may happen now. */
  readonly onRelease: () => void;
}

/** The area's cutout: a rectangle and its corner radius. */
interface AreaHole {
  readonly rect: Rect;
  readonly radius: number;
}

const sameHoles = (a: readonly AreaHole[], b: readonly AreaHole[]) =>
  a.length === b.length && a.every((hole, index) => {
    const other = b[index]!;
    return Math.abs(hole.rect.x - other.rect.x) < 0.01 && Math.abs(hole.rect.y - other.rect.y) < 0.01 && Math.abs(hole.rect.width - other.rect.width) < 0.01 && Math.abs(hole.rect.height - other.rect.height) < 0.01 && Math.abs(hole.radius - other.radius) < 0.01;
  });

/**
 * The tour's moving parts: the cutout (x, y, width, height, radius on `shapeOpen`) and the pill
 * (position on `slide`, size on `shapeClose`), stepped in one requestAnimationFrame loop that runs
 * only while something moves. Each frame writes the path's `d` and the pill's transform and size,
 * and only what changed. The pill follows the cutout where it is now, so it trails a moving cutout
 * by its own spring.
 *
 * While the person drags something — a pointer pressed and moved, an HTML drag — and for a few calm
 * frames after it, a key or a transition on the page, a second loop measures the target and the
 * step's areas every frame: the cutout moves with the target exactly (a transform, which no observer
 * reports, included) and the area cutouts with theirs. During a drag the pill holds where it stands,
 * lets presses through, and the page does not scroll to the target; once the drag ends the pill
 * springs to its place beside the target.
 */
class Stage {
  private parts: StageParts | null = null;
  private callbacks: StageCallbacks | null = null;
  /** The step's areas and their cutouts as last measured. */
  private areaElements: readonly Element[] = [];
  private areaHoles: readonly AreaHole[] = [];
  private areaObserver: ResizeObserver | null = null;
  /** A pointer is pressed on the page (outside the tour), from where. */
  private press: { readonly x: number; readonly y: number } | null = null;
  /** The person drags something: the pill holds, Esc and the arrows are the app's. */
  private drag = false;
  /** An HTML drag (dragstart → dragend) is going on. */
  private nativeDrag = false;
  /** A step shown during a press or a drag did not scroll its target into view: it does once they end. */
  private revealLater = false;
  private trackFrame = 0;
  private calm = 0;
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
  /** Where the cutout is headed (around the target, or the point it closes into); `null` for a step without a target. */
  private aim: Rect | null = null;
  /** The step waits for its target: the cutout holds on the previous target or closes where it is. */
  private waiting = false;
  /** The point the cutout closes into after its target went away; kept so later re-aims do not drift. */
  private point: Rect | null = null;
  /** The pill stands beside that point; a cutout that was already closed (a step in the centre) keeps the pill in the centre. */
  private besidePoint = false;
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
  private readonly written = { dim: '', ring: '', transform: '', width: '', height: '', areas: '' };

  private get channels() {
    return [...Object.values(this.hole), ...Object.values(this.pill)];
  }

  get active() {
    return this.mode === 'step';
  }

  /** The person is dragging something, or holds a pointer pressed on the page. */
  get dragging() {
    return this.drag || this.press !== null;
  }

  /** The target the cutout follows now (the page may have replaced the one the step resolved). */
  get element() {
    return this.target;
  }

  /** The step's areas on the page, as last measured. */
  get areas() {
    return this.areaElements;
  }

  attach(parts: StageParts, callbacks: StageCallbacks) {
    this.parts = parts;
    this.callbacks = callbacks;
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
    this.stopTracking();
    clearTimeout(this.timer);
    this.targetObserver?.disconnect();
    this.sizeObserver?.disconnect();
    this.areaObserver?.disconnect();
    this.targetObserver = null;
    this.sizeObserver = null;
    this.areaObserver = null;
    this.textAnimation = null;
    this.parts = null;
    this.callbacks = null;
    this.mode = 'idle';
    this.settled = null;
    this.target = null;
    this.targetRect = null;
    this.waiting = false;
    this.point = null;
    this.areaElements = [];
    this.areaHoles = [];
    this.press = null;
    this.drag = false;
    this.nativeDrag = false;
    this.revealLater = false;
    this.written.dim = this.written.ring = this.written.transform = this.written.width = this.written.height = this.written.areas = '';
  }

  // --- Drags ---------------------------------------------------------------------------------------

  /** A pointer went down on the page: measure each frame until it is up and things are calm again. */
  pointerDown(x: number, y: number) {
    if (this.mode !== 'step') return;
    this.press = { x, y };
    this.track();
  }

  /**
   * A pressed pointer that moved past a few px drags. One that moves with no button down is not
   * pressed: its `pointerup` got lost (a Ctrl+click's context menu on macOS takes it), so the press
   * ends here, and so does an HTML drag that never sent its `dragend` — the browser sends no pointer
   * events during one. A touch or a pen in contact reports a button, so only a lifted one ends it.
   */
  pointerMove(x: number, y: number, buttons: number) {
    if (buttons === 0) {
      this.noNativeDrag();
      this.pointerUp();
      return;
    }
    const press = this.press;
    if (!press || this.drag || Math.hypot(x - press.x, y - press.y) < DRAG_DISTANCE) return;
    this.setDrag(true);
  }

  /** The pointer is up (or cancelled): the drag ends, unless an HTML drag goes on. */
  pointerUp() {
    if (this.press === null && !this.drag) return;
    const was = this.dragging;
    this.press = null;
    if (!this.nativeDrag) this.setDrag(false);
    this.track();
    this.afterRelease(was);
  }

  /**
   * A pointer went down or up (not cancelled) anywhere: no HTML drag goes on, as the browser sends no
   * pointer events through one. A `dragstart` whose `dragend` never came is over.
   */
  noNativeDrag() {
    if (!this.nativeDrag) return;
    const was = this.dragging;
    this.nativeDrag = false;
    if (this.press === null) this.setDrag(false);
    this.track();
    this.afterRelease(was);
  }

  /** An HTML drag started (a `dragstart` the page let through) or ended (`dragend`, `drop`). */
  nativeDragChange(on: boolean) {
    const was = this.dragging;
    this.nativeDrag = on;
    if (on) this.press = null;
    this.setDrag(on);
    this.track();
    this.afterRelease(was);
  }

  /** The press or the drag just ended: a target the step could not scroll to during it scrolls into view now, and the component may move focus. */
  private afterRelease(was: boolean) {
    if (!was || this.dragging) return;
    if (this.revealLater && this.mode === 'step' && !this.waiting && this.target && targetShown(this.target)) this.reveal(this.target);
    this.revealLater = false;
    this.callbacks?.onRelease();
  }

  /** Something may move the target or its areas (a key, a transition): measure until calm. */
  nudge() {
    this.track();
  }

  private setDrag(on: boolean) {
    if (this.drag === on) return;
    this.drag = on;
    if (this.parts) {
      if (on) this.parts.root.dataset.dragging = '';
      else delete this.parts.root.dataset.dragging;
    }
    // The held pill springs to its place beside the target.
    if (!on && this.mode === 'step') this.update();
  }

  /** Starts the measuring loop, or keeps it going for another calm stretch. */
  private track() {
    this.calm = 0;
    if (this.trackFrame || !this.parts || this.mode !== 'step' || typeof requestAnimationFrame !== 'function') return;
    this.trackFrame = requestAnimationFrame(this.trackTick);
  }

  private stopTracking() {
    if (this.trackFrame) cancelAnimationFrame(this.trackFrame);
    this.trackFrame = 0;
  }

  private readonly trackTick = () => {
    this.trackFrame = 0;
    if (!this.parts || this.mode !== 'step') return;
    const moved = this.followTarget();
    const areasMoved = this.measureAreas();
    this.calm = moved || areasMoved ? 0 : this.calm + 1;
    if (this.dragging || this.calm < CALM_FRAMES) this.trackFrame = requestAnimationFrame(this.trackTick);
  };

  /**
   * Moves the cutout with the target as it is this frame: the whole movement shifts by how far the
   * target moved and grew, so a spring in flight goes on and a settled cutout sits on it exactly. A
   * target that went away is looked for again. True when the target moved.
   */
  private followTarget(): boolean {
    const target = this.target;
    if (!target || !targetShown(target)) {
      // A dragged source a library hides or takes out of the page: the cutout holds where it was until the drag ends.
      if (target && this.drag) return false;
      if (this.relocated() || (target && !this.point)) {
        this.aimAtTarget(MOTION.shapeOpen);
        return true;
      }
      return false;
    }
    if (!this.targetRect || !this.aim) {
      this.aimAtTarget(MOTION.shapeOpen);
      return true;
    }
    const rect = rectOf(target);
    const was = this.targetRect;
    const dx = rect.x - was.x;
    const dy = rect.y - was.y;
    const dw = rect.width - was.width;
    const dh = rect.height - was.height;
    if (Math.abs(dx) < 0.01 && Math.abs(dy) < 0.01 && Math.abs(dw) < 0.01 && Math.abs(dh) < 0.01) return false;
    const before = this.pillGoal(this.holeNow());
    this.targetRect = rect;
    this.aim = inflate(rect, PADDING);
    this.hole.x.shift(dx);
    this.hole.y.shift(dy);
    this.hole.width.shift(dw);
    this.hole.height.shift(dh);
    if (this.still) this.finishNow();
    else if (!this.dragging) {
      // Outside a drag (a layout transition) the pill keeps its distance as it does on a scroll.
      const after = this.pillGoal(this.holeNow());
      this.pill.x.shift(after.x - before.x);
      this.pill.y.shift(after.y - before.y);
    }
    this.render();
    if (this.channels.some((channel) => channel.moving)) this.kick();
    return true;
  }

  /**
   * The target the step resolved is gone or hidden and the page shows another for it: follow that
   * one. A step shown without its target (it was not found in time) takes it once it is there. Not
   * during a drag: the selector may find another element while the dragged one is hidden or moved.
   */
  private relocated(): boolean {
    // A waiting step's target is the watch's to find.
    if (this.waiting || this.mode !== 'step' || (this.drag && this.target)) return false;
    const found = this.callbacks?.relocate() ?? null;
    if (!found || found === this.target || !targetShown(found)) return false;
    const late = this.target === null;
    this.follow(found);
    if (late) this.callbacks?.onFound(found);
    else this.callbacks?.onElementsChange();
    return true;
  }

  /**
   * Measures the step's areas and writes their cutouts and rings when they changed. A new set of
   * elements is observed for size and reported, so listeners move to it. True when a cutout moved.
   */
  measureAreas(): boolean {
    const parts = this.parts;
    if (!parts) return false;
    const found = this.mode === 'step' && this.callbacks ? this.callbacks.areas() : this.areaElements;
    const elements = found.filter((element) => targetShown(element));
    if (elements.length !== this.areaElements.length || elements.some((element, index) => element !== this.areaElements[index])) {
      this.areaElements = elements;
      this.areaObserver?.disconnect();
      this.areaObserver = null;
      if (elements.length > 0 && typeof ResizeObserver === 'function') {
        this.areaObserver = new ResizeObserver(() => {
          if (this.measureAreas()) this.render();
        });
        for (const element of elements) this.areaObserver.observe(element);
      }
      this.callbacks?.onElementsChange();
    }
    const holes = elements.map((element) => this.elementRect(element, PADDING));
    if (sameHoles(holes, this.areaHoles)) return false;
    this.areaHoles = holes;
    this.render();
    return true;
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
  open(origin: Element | null, target: Element | null, placement: OnboardingPlacement, waiting = false) {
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
    if (waiting) this.hold(placement, false);
    else this.show(target, placement, false);
  }

  /**
   * Points the cutout at `target` (or closes it in the centre) and moves the pill next to it. From a
   * waiting step the cutout flies on from wherever it is.
   */
  show(target: Element | null, placement: OnboardingPlacement, changed: boolean) {
    const parts = this.parts;
    if (!parts || this.mode !== 'step') return;
    this.placement = placement;
    this.waiting = false;
    this.follow(target);
    this.viewport = viewportOf(parts.root);
    // Never during a press or a drag: the page under the person's pointer stays where it is, and the
    // target scrolls once they let go.
    this.revealLater = target !== null && this.dragging;
    if (target && !this.dragging) this.reveal(target);
    // A new step brings its own clips: written before paint, so the dimming never shows without them.
    if (!this.measureAreas()) this.render();
    this.measurePill(false);
    this.aimAtTarget(MOTION.shapeOpen);
    if (this.still && changed && typeof parts.pill.animate === 'function') {
      parts.pill.animate({ opacity: [0, 1] }, { duration: MOTION.reduced, easing: 'linear' });
    }
  }

  /**
   * The step waits for its target. The cutout stays on the previous step's target while that is
   * still shown, and keeps following it; otherwise it closes into a point in the middle of where it
   * is now — not the viewport's corner a detached element measures at, nor its centre. The pill
   * stands beside it.
   */
  hold(placement: OnboardingPlacement, changed: boolean) {
    const parts = this.parts;
    if (!parts || this.mode !== 'step') return;
    this.placement = placement;
    this.waiting = true;
    this.revealLater = false;
    if (this.target && !targetShown(this.target)) this.follow(null);
    this.viewport = viewportOf(parts.root);
    if (!this.measureAreas()) this.render();
    this.measurePill(false);
    this.aimAtTarget(MOTION.shapeOpen);
    if (this.still && changed && typeof parts.pill.animate === 'function') {
      parts.pill.animate({ opacity: [0, 1] }, { duration: MOTION.reduced, easing: 'linear' });
    }
  }

  /** Something on the page changed: a target that went away closes the cutout where it is (not during a drag, which holds it). */
  recheck() {
    if (this.mode === 'step' && this.target && !this.point && !this.drag && !targetShown(this.target)) this.aimAtTarget(MOTION.shapeOpen);
  }

  /** A target out of view, under a sticky header or with the cutout's edge under one, scrolls into the middle; the cutout chases it as it comes (scroll events move it). */
  private reveal(target: Element) {
    const parts = this.parts;
    if (!parts) return;
    this.viewport = viewportOf(parts.root);
    const rect = rectOf(target);
    if ((!inView(rect, this.viewport) || covered(target, rect, parts.root) || edgeHidden(target, rect, parts.root)) && typeof target.scrollIntoView === 'function') {
      target.scrollIntoView({ block: 'center', inline: 'nearest', behavior: this.still ? 'instant' : 'smooth' });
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
    this.stopTracking();
    this.press = null;
    this.nativeDrag = false;
    this.revealLater = false;
    this.setDrag(false);
    this.targetObserver?.disconnect();
    this.targetObserver = null;
    this.target = null;
    this.waiting = false;
    this.point = null;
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

  /** Watches `target`'s size, so the cutout follows it. */
  private follow(target: Element | null) {
    if (target === this.target) return;
    this.targetObserver?.disconnect();
    this.targetObserver = null;
    this.target = target;
    this.point = null;
    if (target && typeof ResizeObserver === 'function') {
      this.targetObserver = new ResizeObserver(() => this.aimAtTarget(MOTION.shapeOpen));
      this.targetObserver.observe(target);
    }
  }

  /**
   * Re-measures the target and aims the cutout there. A target that went away (removed, or hidden so
   * it measures 0 × 0 in the corner) and a waiting step without one close the cutout into a point
   * where it is; a step without a target closes it in the centre.
   */
  private aimAtTarget(config: SpringConfig) {
    if (!this.parts || this.mode !== 'step') return;
    if (this.target && !targetShown(this.target)) {
      // During a drag a hidden or removed target keeps its cutout until the drag ends.
      if (this.drag) return;
      this.relocated();
    }
    const target = this.target;
    if (target && targetShown(target)) {
      const raw = rectOf(target);
      this.point = null;
      this.targetRect = raw;
      this.aim = inflate(raw, PADDING);
      this.aimHole(this.aim, radiusOf(target, raw) + PADDING, config);
    } else if (target || this.waiting) {
      if (!this.point) {
        const hole = this.holeNow();
        this.point = centerOf(hole);
        this.besidePoint = hole.width >= 0.5 || hole.height >= 0.5;
      }
      this.targetRect = null;
      this.aim = this.besidePoint ? this.point : null;
      this.aimHole(this.point, 0, config);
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
      // During a drag the pill holds where it stands; it moves on once the drag ends.
      if (!this.drag) {
        const goal = this.pillGoal(this.holeNow());
        this.pill.x.retarget(goal.x);
        this.pill.y.retarget(goal.y);
      }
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

  /** Every channel at its target, nothing moving. The cutout lands first, so the pill is steered beside where it now is. */
  private finishNow() {
    for (const channel of Object.values(this.hole)) channel.jump(channel.target);
    this.steer();
    for (const channel of Object.values(this.pill)) channel.jump(channel.target);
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
    // Each area clips the dimming by the viewport less its cutout; chained, the clips leave the dimming
    // outside every cutout, overlapping ones too (an evenodd path would fill where two holes overlap).
    const clips = parts.root.querySelectorAll<SVGPathElement>('.onboarding-area-clip > path');
    const frame = overlayPath(this.viewport, null, 0);
    const areaPaths = Array.from(clips, (_, index) => {
      const hole = this.areaHoles[index];
      return hole ? frame + roundedRectPath(hole.rect, hole.radius) : frame;
    });
    const areaRing = this.areaHoles.map((hole) => roundedRectPath(hole.rect, hole.radius)).join('');
    const areas = `${areaPaths.join('|')}|${areaRing}`;
    if (areas !== this.written.areas) {
      clips.forEach((clip, index) => clip.setAttribute('d', areaPaths[index]!));
      parts.areaRing.setAttribute('d', areaRing);
      this.written.areas = areas;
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
    if (this.mode === 'step') {
      this.measureAreas();
      this.aimAtTarget(MOTION.shapeOpen);
    } else this.render();
  };

  /**
   * A scroll that moves the target carries the cutout and the pill with it at once — the whole
   * movement shifts, so a transition in flight goes on — instead of letting a spring chase the page.
   * A target that also changed size re-aims on the spring.
   */
  private readonly onScroll = () => {
    if (this.mode !== 'step') return;
    // The areas move with the page; the measuring loop, when it runs, moves the target's cutout itself.
    this.measureAreas();
    if (this.trackFrame) return;
    const target = this.target;
    if (!target || !this.targetRect || !this.aim) return;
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

  /** The tour's own frames are not news about the page. */
  owns(node: EventTarget | null): boolean {
    return node instanceof Node && this.parts?.root.contains(node) === true;
  }
}

// --- State ----------------------------------------------------------------------------------------


/** Reduced motion: the system, the property or a `data-reduced-motion` ancestor; any of them stills the tour (and the checklist). */
export function prefersStill(root: Element | null, property: boolean): boolean {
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

/** A press this recent still counts as what opened the tour. */
const PRESS_FRESH = 1000;

/** The last press on the page: Safari (and Firefox on macOS) do not focus a button pressed with the mouse. */
interface Press {
  readonly element: Element;
  readonly at: number;
}

/** The focusable element a fresh press landed on, outside the tour: where focus goes back when nothing had it at the opening. */
function pressedOutside(root: Element, press: Press | null): Element | null {
  if (!press || now() - press.at > PRESS_FRESH || !press.element.isConnected || root.contains(press.element)) return null;
  const control = press.element.closest(TABBABLE);
  return control && canFocus(control) ? control : null;
}

/** An inert copy of the text for the blur swap: no ids or names, hidden from assistive tech. Shared with the checklist. */
export function snapshot(text: HTMLElement): HTMLElement {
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

// --- Keyboard and focus ---------------------------------------------------------------------------

/** Widgets that move something with the arrow keys themselves. */
const ARROW_ROLES = ['combobox', 'grid', 'listbox', 'menu', 'menubar', 'radiogroup', 'scrollbar', 'searchbox', 'separator', 'slider', 'spinbutton', 'tablist', 'textbox', 'toolbar', 'tree', 'treegrid'];
const ARROW_WIDGET = ARROW_ROLES.map((role) => `[role="${role}"]`).join(', ');

/** Focus sits where keys type or move something (a field, an editable region, a widget that takes arrows): the tour leaves its keys alone. */
function ownsKeys(element: Element | null): boolean {
  if (!element) return false;
  if (element.closest('[contenteditable]:not([contenteditable="false"])')) return true;
  if (element instanceof HTMLTextAreaElement || element instanceof HTMLSelectElement) return true;
  if (element instanceof HTMLInputElement) return !PRESS_INPUTS.has(element.type);
  return element.closest(ARROW_WIDGET) !== null;
}

/**
 * Focus is on something draggable, or inside it: an HTML `draggable`, an element whose
 * `aria-roledescription` speaks of dragging (dnd-kit's "draggable", "sortable"), one with
 * `aria-grabbed`, or a drag handle of @hello-pangea/dnd. Its keys move it.
 */
function draggable(element: Element | null): boolean {
  if (!element) return false;
  if (element.closest('[draggable="true"], [aria-grabbed], [data-rfd-drag-handle-draggable-id]')) return true;
  const described = element.closest('[aria-roledescription]')?.getAttribute('aria-roledescription')?.toLowerCase() ?? '';
  return /drag|sortable/.test(described);
}

const TABBABLE = 'a[href], area[href], button, input, select, textarea, iframe, summary, audio[controls], video[controls], [contenteditable]:not([contenteditable="false"]), [tabindex]';

/** Can take focus now: connected, enabled, not inert or hidden. */
function canFocus(element: Element): element is HTMLElement | SVGElement {
  if (!(element instanceof HTMLElement || element instanceof SVGElement) || !element.isConnected) return false;
  if ((element as HTMLButtonElement).disabled === true || element.closest('[inert]')) return false;
  // Where checkVisibility exists it sees display: none, visibility: hidden and content-visibility.
  const check = (element as HTMLElement & { checkVisibility?: (options?: object) => boolean }).checkVisibility;
  return typeof check === 'function' ? check.call(element, { visibilityProperty: true, contentVisibilityAuto: true }) : true;
}

/** A radio button Tab passes over: another of its group is checked, or none is and it is not the first. */
function skippedRadio(element: Element, candidates: readonly Element[]): boolean {
  if (!(element instanceof HTMLInputElement) || element.type !== 'radio' || !element.name) return false;
  const group = candidates.filter((other): other is HTMLInputElement => other instanceof HTMLInputElement && other.type === 'radio' && other.name === element.name && other.form === element.form);
  const checked = group.find((radio) => radio.checked);
  return checked ? checked !== element : group[0] !== element;
}

/** The elements Tab reaches in `container` (itself included), in the browser's order: positive `tabindex` first, then the document's. */
function tabbables(container: Element): (HTMLElement | SVGElement)[] {
  const candidates = [...(container.matches(TABBABLE) ? [container] : []), ...Array.from(container.querySelectorAll(TABBABLE))];
  const reachable = candidates.filter((element): element is HTMLElement | SVGElement => canFocus(element) && (element as HTMLElement).tabIndex >= 0 && !(element instanceof HTMLInputElement && element.type === 'hidden'));
  const order = reachable.filter((element) => !skippedRadio(element, reachable));
  // A stable sort: equal positive indexes and all the zeros keep the document's order.
  return order.sort((a, b) => {
    const [x, y] = [(a as HTMLElement).tabIndex, (b as HTMLElement).tabIndex];
    return x > 0 && y > 0 ? x - y : x > 0 ? -1 : y > 0 ? 1 : 0;
  });
}

/** Nothing has focus: the page itself does. */
const focusLost = (document: Document) => {
  const active = document.activeElement;
  return !active || active === document.body || active === document.documentElement;
};


/** The live region speaks a step this long after it shows: quick presses speak only where they stop, and the region exists before it changes (Safari's VoiceOver skips a region that changes as it appears). */
const ANNOUNCE_DELAY = 300;

/** The count's pulse while a step waits (onboarding.css, `onboarding-pulse`): its cycle in ms and its lowest opacity. */
const PULSE = { cycle: 1200, low: 0.45, settle: 240 } as const;

/** The pulse's opacity this long after it started: a cosine from 1 down to `low` and back, as the CSS keyframes ease it. */
function pulseOpacity(elapsed: number): number {
  return 1 - ((1 - PULSE.low) * (1 - Math.cos((2 * Math.PI * elapsed) / PULSE.cycle))) / 2;
}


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
 * is. A step whose target is not on the page yet waits for it, up to the step's `timeout`: the pill
 * shows the step with Next off, the cutout holds where it was and flies to the target once it
 * appears. A step's `before` runs each time it becomes current, to open a menu or go to another page,
 * and the promise it returns is waited for the same way; its signal aborts when the step stops being
 * current. A step without a target, or one whose target never showed, stands in the centre. Under
 * reduced motion (system, `reducedMotion`, or `data-reduced-motion` on `<body>` or `<html>`) the
 * tour moves without flight and fades in 80 ms.
 *
 * The pill is a dialog that does not lock the page (`aria-modal="false"`). Opening moves focus into
 * it; Tab and Shift+Tab go round the pill's buttons and the target, → and ← go to the next and the
 * previous step, Esc skips — except while focus is in a field, an editable region or a widget that
 * takes arrows. A live region speaks "Step 2 of 5. Title. Text". Closing (or unmounting while open)
 * returns focus to the element that had it when the tour opened, or to the control pressed to open it
 * where the browser does not focus a pressed button. The app closing it through `open` folds it back,
 * or opens it away like Done with `exit="complete"`. A step with `advanceOn` also goes on when
 * the target is pressed, or on its event there; with `requireAction` only so, without Next. With `storageKey` the tour remembers that it was completed or skipped and
 * does not open on its own again; with `remind` as well it opens on its own again every so often for
 * a while — at mount or when the person comes back to the tab, never while they type in a field or
 * have a modal dialog open.
 *
 * Renders into `<body>` in the top layer (`popover="manual"`; `position: fixed` where popovers are
 * missing), nothing on the server. Styles: onboarding.css, imported here (`--onboarding-*`).
 */
export function Onboarding(props: OnboardingProps) {
  const { steps, overlay = 'dim', exit = 'collapse', labels: partial, reducedMotion = false, testIdAttribute, className } = props;
  const labels = { ...DEFAULT_LABELS, ...partial };
  const finding: ResolveOptions = { testIdAttribute };

  const ids = useId();
  const titleId = `${ids}-title`;
  const bodyId = `${ids}-body`;
  /** The ids of the areas' clips, without the punctuation of React's ids, safe in `url(#…)`. */
  const areaClip = `onboarding-${ids.replace(/[^\w-]/g, '')}-area`;
  const stage = useRef<Stage | null>(null);
  stage.current ??= new Stage();
  const root = useRef<HTMLDivElement>(null);
  const dim = useRef<SVGPathElement>(null);
  const ring = useRef<SVGPathElement>(null);
  const halo = useRef<SVGPathElement>(null);
  const areaRing = useRef<SVGPathElement>(null);
  const pill = useRef<HTMLDivElement>(null);
  const sizer = useRef<HTMLDivElement>(null);
  const text = useRef<HTMLDivElement>(null);
  const leaving = useRef<HTMLDivElement>(null);
  const buttons = useRef<HTMLDivElement>(null);
  const live = useRef<HTMLDivElement>(null);
  const count = useRef<HTMLSpanElement>(null);
  const origin = useRef<Element | null>(null);
  const copy = useRef<HTMLElement | null>(null);
  /** The steps as the engine last gave them; the stage's callbacks and the focus rules read it. */
  const engine = useRef<OnboardingEngine | null>(null);
  const latest = useRef({ reducedMotion, exit, placement: 'auto' as OnboardingPlacement, finding });
  /** The last press on the page (see `pressedOutside`). */
  const press = useRef<Press | null>(null);
  /** The tour is showing as of the last commit: an unmount then returns focus. */
  const shown = useRef(false);
  /** A step change or a wait during a press or a drag left focus where it was: decided again once it ends, with the previous step's target. */
  const focusLater = useRef<{ readonly previous: Element | null } | null>(null);

  /**
   * Focus moves into the pill when it was lost, sits on a pill button that went away or turned off,
   * or stayed on the previous step's target (`previous`). Never during a press or a drag: focus stays
   * with what the person is moving, and the decision waits for them to let go.
   */
  const refocus = (previous: Element | null) => {
    const element = root.current;
    const dialog = pill.current;
    const s = stage.current;
    if (!element || !dialog || !s?.active) return;
    if (s.dragging) {
      focusLater.current = { previous: focusLater.current?.previous ?? previous };
      return;
    }
    focusLater.current = null;
    const document = element.ownerDocument;
    const active = document.activeElement;
    const stale = active !== null && dialog.contains(active) && active !== dialog && !canFocus(active);
    const behind = active !== null && previous !== null && previous.contains(active) && engine.current?.target.current?.contains(active) !== true;
    if (focusLost(document) || stale || behind) dialog.focus({ preventScroll: true });
  };
  const refocusNow = useRef(refocus);
  refocusNow.current = refocus;

  // Reduced motion changed while the layer is up: the stage follows it before the step is placed again.
  useLayoutEffect(() => {
    if (root.current) stage.current?.setStill(prefersStill(root.current, reducedMotion));
  }, [reducedMotion]);

  // The highlight as the engine's surface: the stage draws, the component moves focus.
  const surface: OnboardingSurface = {
    get document() {
      return root.current?.ownerDocument ?? null;
    },
    get active() {
      return stage.current?.active === true;
    },
    layoutKey: overlay,
    // The layer's lifetime: attach the stage, lift the layer into the top layer, follow reduced motion live.
    attach: () => {
      const parts = { root: root.current, dim: dim.current, ring: ring.current, halo: halo.current, areaRing: areaRing.current, pill: pill.current, sizer: sizer.current, text: text.current, leaving: leaving.current };
      const s = stage.current;
      if (!s || Object.values(parts).some((part) => part === null)) return undefined;
      const element = parts.root as HTMLDivElement;
      if (element.hasAttribute('popover')) {
        try {
          element.showPopover();
        } catch {
          element.removeAttribute('popover');
        }
      }
      s.attach(parts as unknown as StageParts, {
        relocate: () => engine.current?.relocate() ?? null,
        areas: () => engine.current?.resolveAreas() ?? [],
        onElementsChange: () => engine.current?.elementsChanged(s.element),
        onFound: (found) => engine.current?.found(found),
        onRelease: () => {
          const later = focusLater.current;
          if (later) refocusNow.current(later.previous);
        },
      });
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
        copy.current = null;
      };
    },
    contains: (node) => root.current?.contains(node) === true,
    open: (target, waiting) => {
      const element = root.current;
      if (!element) return;
      origin.current = focusedOutside(element) ?? pressedOutside(element, press.current);
      stage.current?.open(origin.current, target, latest.current.placement, waiting);
      pill.current?.focus({ preventScroll: true });
    },
    show: (target, changed) => {
      if (changed && copy.current) stage.current?.swap(copy.current);
      stage.current?.show(target, latest.current.placement, changed);
    },
    hold: (changed) => {
      if (changed && copy.current) stage.current?.swap(copy.current);
      stage.current?.hold(latest.current.placement, changed);
    },
    moved: (previous) => {
      // Focus stays on the pressed button; it moves into the pill when it was lost, sits on a button
      // that went away or turned off, or stayed on the previous step's target — once any press or
      // drag is over.
      focusLater.current = null;
      refocus(previous);
    },
    recheck: () => stage.current?.recheck(),
    close: (reason, target, done) => {
      const element = root.current;
      if (!element) return;
      const document = element.ownerDocument;
      // Focus goes back to where it was at the opening when it is in the tour, on its target or lost
      // (the closing layer is inert); focus the app has put elsewhere stays. First, so a scroll it
      // causes is done before the collapse measures the origin.
      const active = document.activeElement;
      const back = origin.current;
      if (back && canFocus(back) && (focusLost(document) || element.contains(active) || (active !== null && target?.contains(active) === true))) {
        back.focus();
      }
      focusLater.current = null;
      const kind = reason === 'completed' ? 'complete' : reason === 'skipped' ? 'collapse' : latest.current.exit;
      stage.current?.close(kind, origin.current, done);
    },
    areas: () => stage.current?.areas ?? [],
  };

  const tour = useOnboardingEngine(props, surface);
  engine.current = tour;
  const { showing, present, step, index, last, pending, waits, optOut, toggleOptOut, next, back, finish } = tour;
  const placement = step?.placement ?? 'auto';
  latest.current = { reducedMotion, exit, placement, finding };
  const areaCount = areaList(step).length;

  // Next turns off while the step waits, and goes away when a step that requires the action finds its
  // target late: focus on it moves into the pill, as from Back on the first step.
  useLayoutEffect(() => {
    if (pending || waits) refocus(null);
  }, [pending, waits]);

  // Presses on the page, so a tour opened by a button the browser did not focus can still return there.
  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      if (event.target instanceof Element) press.current = { element: event.target, at: now() };
    };
    document.addEventListener('pointerdown', onPointerDown, { capture: true, passive: true });
    return () => document.removeEventListener('pointerdown', onPointerDown, { capture: true });
  }, []);

  // Drags and other movement while the tour shows: a pointer pressed on the page, an HTML drag, a key
  // (a keyboard drag moves things too) or a transition starts the stage's per-frame measuring, so the
  // cutouts follow the target and the areas wherever the app moves them. Capturing listeners on the
  // document hear them before the app's own handlers can stop them; the tour's own layer is not news.
  useEffect(() => {
    const s = stage.current;
    const element = root.current;
    if (!showing || !s || !element) return;
    const document = element.ownerDocument;
    const view = document.defaultView;
    const outside = (event: Event) => !s.owns(event.target);
    const onPointerDown = (event: PointerEvent) => {
      s.noNativeDrag();
      if (outside(event) && (event.button === 0 || event.pointerType !== 'mouse')) s.pointerDown(event.clientX, event.clientY);
    };
    const onPointerMove = (event: PointerEvent) => s.pointerMove(event.clientX, event.clientY, event.buttons);
    // A `pointercancel` is what the browser sends as an HTML drag starts: that drag goes on.
    const onPointerUp = (event: Event) => {
      if (event.type === 'pointerup') s.noNativeDrag();
      s.pointerUp();
    };
    // A `dragstart` is a drag only if the page lets it through: one an app cancels (a swipe that owns
    // its pointer, an image kept from being dragged) gets no `dragend`. It is decided once the event
    // has been everywhere — on the window, or a task later for one whose propagation was stopped.
    let starting: DragEvent | null = null;
    let startTimer: ReturnType<typeof setTimeout> | undefined;
    const decideDrag = () => {
      clearTimeout(startTimer);
      const event = starting;
      starting = null;
      if (event && !event.defaultPrevented) s.nativeDragChange(true);
    };
    const onDragStart = (event: DragEvent) => {
      if (!outside(event)) return;
      starting = event;
      clearTimeout(startTimer);
      startTimer = setTimeout(decideDrag, 0);
    };
    const onDragStarted = (event: Event) => {
      if (event === starting) decideDrag();
    };
    const onDragEnd = () => {
      starting = null;
      clearTimeout(startTimer);
      s.nativeDragChange(false);
    };
    const onNudge = (event: Event) => {
      if (outside(event)) s.nudge();
    };
    const capture = { capture: true, passive: true } as const;
    document.addEventListener('pointerdown', onPointerDown, capture);
    document.addEventListener('pointermove', onPointerMove, capture);
    document.addEventListener('pointerup', onPointerUp, capture);
    document.addEventListener('pointercancel', onPointerUp, capture);
    document.addEventListener('dragstart', onDragStart, capture);
    view?.addEventListener('dragstart', onDragStarted, { passive: true });
    document.addEventListener('dragend', onDragEnd, capture);
    document.addEventListener('drop', onDragEnd, capture);
    document.addEventListener('keydown', onNudge, capture);
    document.addEventListener('keyup', onNudge, capture);
    for (const type of ['transitionrun', 'transitionend', 'animationstart', 'animationend']) document.addEventListener(type, onNudge, capture);
    // A pointer released outside the window sends nothing here; leaving the window ends the press.
    view?.addEventListener('blur', onPointerUp);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, capture);
      document.removeEventListener('pointermove', onPointerMove, capture);
      document.removeEventListener('pointerup', onPointerUp, capture);
      document.removeEventListener('pointercancel', onPointerUp, capture);
      clearTimeout(startTimer);
      document.removeEventListener('dragstart', onDragStart, capture);
      view?.removeEventListener('dragstart', onDragStarted);
      document.removeEventListener('dragend', onDragEnd, capture);
      document.removeEventListener('drop', onDragEnd, capture);
      document.removeEventListener('keydown', onNudge, capture);
      document.removeEventListener('keyup', onNudge, capture);
      for (const type of ['transitionrun', 'transitionend', 'animationstart', 'animationend']) document.removeEventListener(type, onNudge, capture);
      view?.removeEventListener('blur', onPointerUp);
    };
  }, [showing]);

  // Unmounted while showing: focus in the tour, on its target or lost goes back to where it was at the
  // opening, as a close would send it. Runs before React removes the layer.
  useLayoutEffect(() => {
    shown.current = showing;
  });
  useLayoutEffect(
    () => () => {
      const element = root.current;
      const back = origin.current;
      if (!shown.current || !element || !back || !canFocus(back)) return;
      const document = element.ownerDocument;
      const active = document.activeElement;
      if (focusLost(document) || element.contains(active) || (active !== null && engine.current?.target.current?.contains(active) === true)) back.focus();
    },
    [],
  );

  // A fresh copy of the text after every commit: the next step change blurs it out.
  useLayoutEffect(() => {
    if (present && text.current) copy.current = snapshot(text.current);
  });

  const act = useRef({ next, back, finish, waits, pending });
  act.current = { next, back, finish, waits, pending };

  // The live region speaks the step once the person has stopped on it: while the step waits, its place,
  // its title and `labels.waiting`; once it shows, the whole step. A step that shows before the delay
  // is spoken whole at the delay, with no waiting words first.
  // A tour of one step has no place to tell: its pill shows no count, and the region speaks no "Step 1 of 1".
  const position = step && steps.length > 1 ? fill(labels.position, index + 1, steps.length) : '';
  const spoken = step ? announcement(position, step.title, step.body) : '';
  const speech = step ? (pending ? announcement(position, step.title, labels.waiting) : spoken) : '';
  const said = useRef(false);
  const saying = useRef(speech);
  saying.current = speech;
  useEffect(() => {
    const region = live.current;
    said.current = false;
    if (!showing || !region) return;
    region.textContent = '';
    const timer = setTimeout(() => {
      said.current = true;
      region.textContent = saying.current;
    }, ANNOUNCE_DELAY);
    return () => clearTimeout(timer);
  }, [showing, spoken]);
  // The wait ends after the step was spoken as waiting: the whole step now. Runs after the effect above, which resets `said` on a new step.
  useEffect(() => {
    const region = live.current;
    if (said.current && region && region.textContent !== speech) region.textContent = speech;
  }, [speech]);

  // The count pulses while the step waits (onboarding.css). When the wait ends the pulse is gone at
  // once, so the count eases from the opacity it had back to full instead of snapping. A count that did
  // not pulse (reduced motion, forced colours, the app's own styles) has nothing to ease.
  const pulseSince = useRef<number | null>(null);
  useLayoutEffect(() => {
    const element = count.current;
    if (pending) {
      const pulsing = element !== null && element.ownerDocument.defaultView?.getComputedStyle(element).animationName === 'onboarding-pulse';
      pulseSince.current = pulsing ? now() : null;
      return;
    }
    const since = pulseSince.current;
    pulseSince.current = null;
    if (since === null || !element || typeof element.animate !== 'function') return;
    const opacity = pulseOpacity(now() - since);
    if (opacity > 0.98) return;
    element.animate({ opacity: [opacity, 1] }, { duration: (PULSE.settle * (1 - opacity)) / (1 - PULSE.low), easing: 'ease-out' });
  }, [pending]);

  // Keys while the tour is open: → ← Esc, and Tab round the pill and the target.
  useEffect(() => {
    const element = root.current;
    if (!showing || !element) return;
    const document = element.ownerDocument;
    const cycle = (event: KeyboardEvent) => {
      const dialog = pill.current;
      const row = buttons.current;
      if (!dialog || !row) return;
      const active = document.activeElement;
      const target = engine.current?.target.current ?? null;
      const aim = target?.isConnected ? target : null;
      // The target and the step's areas, each once (an area may hold the target, or the other way round).
      const live = [aim, ...(stage.current?.areas ?? [])].filter((item): item is Element => item !== null && item.isConnected);
      const zones = live.filter((item) => !live.some((other) => other !== item && other.contains(item)));
      const inside = active !== null && (dialog.contains(active) || zones.some((zone) => zone.contains(active)));
      // Focus the app or the person put elsewhere on the page (the page stays live) keeps its own Tab.
      if (!inside && !focusLost(document)) return;
      const order = [...tabbables(row), ...zones.flatMap((zone) => tabbables(zone))];
      event.preventDefault();
      if (order.length === 0) {
        dialog.focus({ preventScroll: true });
        return;
      }
      const at = active ? order.indexOf(active as HTMLElement) : -1;
      const to = at === -1 ? (event.shiftKey ? order.length - 1 : 0) : (at + (event.shiftKey ? -1 : 1) + order.length) % order.length;
      order[to]?.focus();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      if (event.key === 'Tab') {
        if (!event.ctrlKey && !event.metaKey) cycle(event);
        return;
      }
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft' && event.key !== 'Escape') return;
      if (ownsKeys(document.activeElement)) return;
      // A drag in progress, or focus on something draggable (a keyboard drag moves it with the arrows
      // and cancels with Esc), keeps its keys: Esc must not skip the tour in the middle of a drag.
      if (stage.current?.dragging || draggable(document.activeElement)) return;
      const actions = act.current;
      if (event.key === 'Escape') {
        event.preventDefault();
        actions.finish('skipped');
        return;
      }
      const rtl = pill.current ? document.defaultView?.getComputedStyle(pill.current).direction === 'rtl' : false;
      const forward = (event.key === 'ArrowRight') !== rtl;
      // A step that waits for a press on its target, or for the target itself, is not stepped over from the keyboard.
      if (forward && (actions.waits || actions.pending)) return;
      event.preventDefault();
      if (forward) actions.next();
      else actions.back();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [showing]);

  if (!present || !step || typeof document === 'undefined') return null;

  // One step leads nowhere: no count and no Back, in the live row and in its hidden copy alike.
  const single = steps.length === 1;
  const counter = fill(labels.counter, index + 1, steps.length);
  const actions = (isLive: boolean): ReactNode => (
    <>
      {optOut.offered ? (
        // Its own line above the buttons (the row wraps), riding the pill's bottom edge with them; the hidden copy reserves its height.
        <div className="onboarding-optout">
          <label>
            <input
              type="checkbox"
              tabIndex={isLive ? undefined : -1}
              checked={optOut.checked}
              onChange={isLive ? (event) => toggleOptOut(event.currentTarget.checked) : undefined}
              readOnly={!isLive}
            />
            <span>{labels.dontShowAgain}</span>
          </label>
        </div>
      ) : null}
      <button type="button" className="onboarding-button onboarding-skip" tabIndex={isLive ? undefined : -1} onClick={isLive ? () => finish('skipped') : undefined}>
        {labels.skip}
      </button>
      <span className="onboarding-spacer" />
      {single ? null : (
        <button type="button" className="onboarding-button" disabled={index === 0} tabIndex={isLive ? undefined : -1} onClick={isLive ? back : undefined}>
          {labels.back}
        </button>
      )}
      {waits ? null : (
        <button type="button" className="onboarding-button onboarding-primary" disabled={pending} tabIndex={isLive ? undefined : -1} onClick={isLive ? next : undefined}>
          {last ? labels.done : labels.next}
        </button>
      )}
    </>
  );

  return createPortal(
    <div
      ref={root}
      className={`onboarding${className ? ` ${className}` : ''}`}
      popover={popoverSupported() ? 'manual' : undefined}
      data-overlay={overlay}
      data-pending={pending ? '' : undefined}
      data-state="enter"
      inert={!showing}
      onClick={contain}
      onPointerDown={contain}
      onMouseDown={contain}
    >
      <svg className="onboarding-scrim" aria-hidden="true" focusable="false">
        {areaCount > 0 ? (
          <defs>
            {/* One clip per area — the viewport less its cutout — each clipped by the next: the dimming shows (and catches presses) outside every area. */}
            {Array.from({ length: areaCount }, (_, at) => (
              <clipPath key={at} id={`${areaClip}-${at}`} className="onboarding-area-clip" clipPathUnits="userSpaceOnUse" clipPath={at + 1 < areaCount ? `url(#${areaClip}-${at + 1})` : undefined}>
                <path clipRule="evenodd" />
              </clipPath>
            ))}
          </defs>
        ) : null}
        {/* Presses on the dimming land here and stop; pressing it must not pull focus off the page either. */}
        <path
          ref={dim}
          className="onboarding-dim"
          fillRule="evenodd"
          clipPath={areaCount > 0 ? `url(#${areaClip}-0)` : undefined}
          onPointerDown={(event) => event.preventDefault()}
          onMouseDown={(event) => event.preventDefault()}
        />
        <path ref={areaRing} className="onboarding-area-ring" />
        <path ref={halo} className="onboarding-halo" />
        <path ref={ring} className="onboarding-ring" />
      </svg>
      <div ref={pill} className="onboarding-pill" role="dialog" aria-modal="false" aria-busy={pending ? true : undefined} aria-labelledby={titleId} aria-describedby={step.body ? bodyId : undefined} tabIndex={-1}>
        <div ref={sizer} className="onboarding-sizer">
          <div ref={text} className="onboarding-text">
            <div className="onboarding-head">
              <span id={titleId} className="onboarding-title">{step.title}</span>
              {single ? null : <span ref={count} className="onboarding-count">{counter}</span>}
            </div>
            {step.body ? <p id={bodyId} className="onboarding-body">{step.body}</p> : null}
          </div>
          {/* Reserves the row of buttons in the pill's measured size; the live row sits on the pill's bottom edge. */}
          <div className="onboarding-actions onboarding-measure" aria-hidden="true" inert>
            {actions(false)}
          </div>
        </div>
        <div ref={leaving} className="onboarding-leaving" aria-hidden="true" inert />
        <div ref={buttons} className="onboarding-actions onboarding-live">{actions(true)}</div>
      </div>
      {/* Speaks each step; filled a moment after the step shows (see ANNOUNCE_DELAY). */}
      <div ref={live} className="onboarding-announcer" aria-live="polite" aria-atomic="true" />
    </div>,
    document.body,
  );
}
