'use client';

import { useOptionalCloudlet, type ReactCloudletController } from '@cloudlet/toast';
import { useIslandGuide, type IslandGuideAction, type IslandGuideContent, type IslandGuideFrame, type UseIslandGuideResult } from '@cloudlet/toast/guide';
import { useEffect, useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import type { SpringConfig } from '@/lib/spring';
import {
  DEFAULT_LABELS,
  fill,
  useOnboardingEngine,
  type OnboardingEngine,
  type OnboardingLabels,
  type OnboardingSurface,
  type OnboardingTourProps,
} from '../onboarding/engine';
import { centerOf, inflate, roundedRectPath, targetShown, type Rect, type Size } from '../onboarding/geometry';
import { SPRING_STEP, SpringChannel } from '../onboarding/spring-channel';
import { bendToward, nearestIn, threadEnds, threadPath, type Point } from './thread';
import './onboarding-island.css';

export type {
  OnboardingAdvance,
  OnboardingBeforeContext,
  OnboardingFinish,
  OnboardingStep,
  OnboardingWait,
} from '../onboarding/engine';
export type { OnboardingPlacement, OnboardingTarget } from '../onboarding/geometry';

/** The words of the tour in the Island: the tour's own and its name. */
export interface OnboardingIslandLabels extends OnboardingLabels {
  /** The tour's name: screen readers name the Island by it while the tour holds it, and agents read it. */
  readonly tour: string;
  /** What the Island says for a moment after Done, before it folds back. */
  readonly complete: string;
}

export const ISLAND_LABELS: OnboardingIslandLabels = {
  ...DEFAULT_LABELS,
  tour: 'Product tour',
  complete: "You're all set",
};

export interface OnboardingIslandProps extends OnboardingTourProps {
  /**
   * The controller whose Toaster carries the tour; the one of the nearest `CloudletProvider` when
   * omitted. Without either the tour shows nothing (and says so in development).
   */
  readonly controller?: ReactCloudletController | null;
  /**
   * How the tour leaves when the app closes it through `open`: `collapse` (default) folds the Island
   * back at once, like Skip; `complete` says "You're all set" first, like Done.
   */
  readonly exit?: 'collapse' | 'complete';
  readonly labels?: Partial<OnboardingIslandLabels>;
  /**
   * The name agents read for the tour in the Toaster's record (`guest: { ref }`), so they steer it
   * through the tour's own record; `labels.tour` when omitted. `useOnboardingIslandAgent` sets it to
   * the record's `ref`. Screen readers keep naming the Island by `labels.tour`. An empty string
   * counts as omitted.
   */
  readonly guestRef?: string;
  /**
   * Moves the ring and the thread without flight or bend, like the system's reduced motion or a
   * `data-reduced-motion` ancestor of `<body>`. The Island itself follows the Toaster's own setting.
   */
  readonly reducedMotion?: boolean;
  /** Class on the layer of the ring and the thread; set `--onboarding-island-*` variables through it. */
  readonly className?: string;
}

// --- Numbers --------------------------------------------------------------------------------------

/** The ring moves on the spring the highlight's cutout and the Island's shape open on (`shapeOpen`: 900 / 60 / 2). */
const SHAPE: SpringConfig = { stiffness: 900, damping: 60, mass: 2 };
/** The thread's bend eases towards the pointer on a soft, nearly critical spring (ω 15, ζ 0.9). */
const BEND: SpringConfig = { stiffness: 225, damping: 27, mass: 1 };
/** The ring stands this far outside the target, in px, as the highlight's ring does. */
const PADDING = 6;
/** Room kept between a target scrolled into view and the Island, in px. */
const GAP = 12;
/** The ring grows out of a dot this wide where the thread leaves the Island. */
const DOT = 8;
/** Longest frame the springs integrate at once (a backgrounded tab must not teleport them). */
const MAX_FRAME = 0.064;
/** After a press, a key or a transition, the marks follow the target each frame until it held still this many frames. */
const CALM_FRAMES = 12;
/** "You're all set" stays this long before the Island folds; shorter under reduced motion. */
const COMPLETE_HOLD = 1300;
const COMPLETE_HOLD_REDUCED = 600;
/** The marks fade out over this long when the tour closes (onboarding-island.css), 80 ms under reduced motion. */
const FADE = 200;
const REDUCED = 80;
/** A press this recent opened the tour: focus goes into the Island. */
const PRESS_FRESH = 1000;
/** How long the tour may stay without a controller or a Toaster before development says so. */
const MISSING_GRACE = 500;

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

function viewportOf(element: Element): Size {
  const document = element.ownerDocument;
  const view = document.defaultView;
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

/**
 * Inside an element that stays put while the page scrolls (a fixed header, or a sticky one on the
 * screen), itself included. A sticky element out of view is still in the page's flow: a scroll brings it.
 */
function pinned(element: Element): boolean {
  const view = element.ownerDocument.defaultView;
  if (!view) return false;
  for (let node: Element | null = element; node; node = node.parentElement) {
    const position = view.getComputedStyle(node).position;
    if (position === 'fixed') return true;
    if (position === 'sticky') {
      const box = node.getBoundingClientRect();
      if (box.bottom > 0 && box.top < viewportOf(element).height) return true;
    }
  }
  return false;
}

const sameSize = (a: Rect, b: Rect) => Math.abs(a.width - b.width) < 0.5 && Math.abs(a.height - b.height) < 0.5;
const toRect = (frame: IslandGuideFrame): Rect => ({ x: frame.x, y: frame.y, width: frame.width, height: frame.height });

/** The Toaster host that draws the guide: its stacking level and accent colour are the marks'. */
const guideHost = (document: Document) => document.querySelector<HTMLElement>('.cloudlet-host[data-guide]');

/** Reduced motion: the system, the property, a `data-reduced-motion` ancestor, or the Toaster's own setting. */
function prefersStill(root: Element | null, property: boolean): boolean {
  if (property || typeof window === 'undefined') return true;
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return true;
  if (root?.parentElement?.closest('[data-reduced-motion]') != null) return true;
  return root ? guideHost(root.ownerDocument)?.dataset.reducedMotion === 'true' : false;
}

// --- Marks ----------------------------------------------------------------------------------------

interface MarkParts {
  readonly root: HTMLElement;
  readonly ring: SVGPathElement;
  readonly halo: SVGPathElement;
  readonly areas: SVGPathElement;
  readonly thread: SVGPathElement;
}

interface MarkCallbacks {
  /** Finds the current step's target again, for a target the page replaced. */
  readonly relocate: () => Element | null;
  /** The current step's areas as elements; one not on the page is left out. */
  readonly areas: () => readonly Element[];
  /** The target or the set of areas is another element now: `advanceOn` listeners move to it. */
  readonly onElementsChange: () => void;
  /** The step's target, not found when the step showed, is on the page after all. */
  readonly onFound: (element: Element) => void;
}

interface AreaRing {
  readonly rect: Rect;
  readonly radius: number;
}

const sameAreas = (a: readonly AreaRing[], b: readonly AreaRing[]) =>
  a.length === b.length && a.every((ring, index) => {
    const other = b[index]!;
    return Math.abs(ring.rect.x - other.rect.x) < 0.01 && Math.abs(ring.rect.y - other.rect.y) < 0.01 && Math.abs(ring.rect.width - other.rect.width) < 0.01 && Math.abs(ring.rect.height - other.rect.height) < 0.01 && Math.abs(ring.radius - other.radius) < 0.01;
  });

/**
 * The ring on the target and the thread from the Island to it. The ring (x, y, width, height and
 * radius on `SHAPE`) flies from target to target as one shape and grows out of a dot where the
 * thread leaves the Island; the thread is a quadratic curve from the Island's live frame to the
 * nearest point of the ring as it is this frame, so it follows the ring in flight and the Island as
 * it morphs, and its middle bends towards the pointer (`BEND`). One requestAnimationFrame loop runs
 * only while a spring moves; each frame writes the paths that changed. A scroll carries the ring with
 * its target at once; a press, a key or a transition on the page has the marks follow the target
 * every frame until it holds still. Under reduced motion everything lands at once and nothing bends.
 */
class Mark {
  private parts: MarkParts | null = null;
  private callbacks: MarkCallbacks | null = null;
  private readonly ring = {
    x: new SpringChannel(0, SHAPE),
    y: new SpringChannel(0, SHAPE),
    width: new SpringChannel(0, SHAPE),
    height: new SpringChannel(0, SHAPE),
    radius: new SpringChannel(0, SHAPE),
  };
  private readonly bend = { x: new SpringChannel(0, BEND), y: new SpringChannel(0, BEND) };
  /** A step is on the screen: opened and not closing. */
  private on = false;
  /** The ring stands on a target. */
  private lit = false;
  /** The step waits (`before`, its target): its target is the engine's watch to find, not the marks'. */
  private waiting = false;
  /** The ring lit before the Island had a frame: it grows out of the Island once that comes. */
  private fromIsland = false;
  /** The marks keep the Island's last frame while they fade out. */
  private frozen = false;
  private still = false;
  private target: Element | null = null;
  /** The target's rectangle at the last measure: a scroll moves the ring by the difference. */
  private targetRect: Rect | null = null;
  private island: Rect | null = null;
  private pointer: Point | null = null;
  private pressed = false;
  private areaElements: readonly Element[] = [];
  private areaRings: readonly AreaRing[] = [];
  private frame = 0;
  private last = 0;
  private carry = 0;
  private trackFrame = 0;
  private calm = 0;
  private targetObserver: ResizeObserver | null = null;
  private areaObserver: ResizeObserver | null = null;
  private readonly written = { ring: '', thread: '', areas: '' };

  get active() {
    return this.on;
  }

  /** The target the ring follows now (the page may have replaced the one the step resolved). */
  get element() {
    return this.target;
  }

  get areas() {
    return this.areaElements;
  }

  attach(parts: MarkParts, callbacks: MarkCallbacks) {
    this.parts = parts;
    this.callbacks = callbacks;
    const document = parts.root.ownerDocument;
    document.defaultView?.addEventListener('resize', this.onResize);
    document.addEventListener('scroll', this.onScroll, { capture: true, passive: true });
  }

  detach() {
    const root = this.parts?.root;
    if (root) {
      root.ownerDocument.defaultView?.removeEventListener('resize', this.onResize);
      root.ownerDocument.removeEventListener('scroll', this.onScroll, { capture: true });
    }
    this.stop();
    this.stopTracking();
    this.targetObserver?.disconnect();
    this.areaObserver?.disconnect();
    this.targetObserver = null;
    this.areaObserver = null;
    this.parts = null;
    this.callbacks = null;
    this.on = this.lit = this.waiting = this.fromIsland = this.frozen = this.pressed = false;
    this.target = null;
    this.targetRect = null;
    this.island = null;
    this.pointer = null;
    this.areaElements = [];
    this.areaRings = [];
    this.written.ring = this.written.thread = this.written.areas = '';
  }

  setStill(still: boolean) {
    this.still = still || typeof requestAnimationFrame !== 'function';
    if (this.parts) this.parts.root.dataset.motion = this.still ? 'reduced' : 'full';
    if (this.still) {
      this.finishNow();
      this.render();
    }
  }

  /** Where the Island is drawn this frame, or null while nothing is drawn. */
  setIsland(frame: IslandGuideFrame | null) {
    const parts = this.parts;
    if (!parts || (this.frozen && frame === null)) return;
    const had = this.island !== null;
    this.island = frame ? toRect(frame) : null;
    if (this.island) delete parts.root.dataset.away;
    else parts.root.dataset.away = '';
    if (this.island && !had) this.adopt();
    if (this.island && this.fromIsland && this.lit) {
      // The first frame of the Island: the ring that lit without one grows out of it now.
      this.fromIsland = false;
      this.growFromIsland();
      this.retie();
    }
    this.update();
  }

  open() {
    if (!this.parts) return;
    this.on = true;
    this.waiting = false;
    this.frozen = false;
    this.parts.root.dataset.state = 'open';
  }

  /** Puts the ring on `target`, or takes it away for a step without one. `changed`: another step was shown before. */
  show(target: Element | null, changed: boolean) {
    if (!this.parts || !this.on) return;
    this.waiting = false;
    this.follow(target);
    if (target && targetShown(target)) this.light(changed);
    else this.dark();
    this.measureAreas();
  }

  /** The step waits: the ring stays on the previous target while that is still shown, or goes. */
  hold() {
    if (!this.parts || !this.on) return;
    this.waiting = true;
    if (this.target && !targetShown(this.target)) {
      this.follow(null);
      this.dark();
    }
    this.measureAreas();
  }

  /** Something on the page changed: a target that went away is looked for again, or the ring goes. */
  recheck() {
    if (!this.on || !this.target || targetShown(this.target)) return;
    if (!this.relocated()) this.dark();
  }

  /** The tour closes: the marks fade out where they are. */
  close() {
    const parts = this.parts;
    if (!parts) return;
    this.on = false;
    this.waiting = false;
    this.frozen = true;
    this.pressed = false;
    this.stopTracking();
    this.targetObserver?.disconnect();
    this.targetObserver = null;
    this.target = null;
    this.targetRect = null;
    parts.root.dataset.state = 'closing';
  }

  owns(node: EventTarget | null): boolean {
    return node instanceof Node && this.parts?.root.contains(node) === true;
  }

  /** The pointer is here (or gone): the thread's middle leans towards it. */
  pointerAt(point: Point | null) {
    this.pointer = point;
    if (!this.still && this.lit) this.kick();
  }

  /** A pointer went down or up on the page: while it is down, and for a few calm frames after, the marks follow the target every frame. */
  press(down: boolean) {
    if (!this.on) return;
    this.pressed = down;
    this.track();
  }

  /** Something may move the target (a key, a transition): follow it until calm. */
  nudge() {
    this.track();
  }

  /**
   * Scrolls `target` into the part of the viewport the Island leaves free: a target out of view comes
   * to the middle of that part, one under the Island moves just clear of it (`GAP`). A pinned target
   * scrolls nowhere; the thread reaches its visible edge instead. `island` is where the Island rests.
   */
  reveal(target: Element, island: IslandGuideFrame | null) {
    const parts = this.parts;
    if (!parts || !this.on || typeof target.scrollIntoView !== 'function' || pinned(target)) return;
    const viewport = viewportOf(parts.root);
    const rect = rectOf(target);
    let top = 0;
    let bottom = 0;
    if (island) {
      if (island.y + island.height / 2 > viewport.height / 2) bottom = Math.max(0, viewport.height - island.y) + GAP;
      else top = Math.max(0, island.y + island.height) + GAP;
    }
    const inView = rect.x >= 0 && rect.y >= 0 && rect.x + rect.width <= viewport.width && rect.y + rect.height <= viewport.height;
    const clear = rect.y >= top && rect.y + rect.height <= viewport.height - bottom;
    if (inView && clear) return;
    // The scroll margin widens the target by the Island's band for this one call: the browser keeps
    // its own scroll padding and nested scrollers, and the target lands clear of the Island.
    // The app's own inline value comes back as it was, `!important` included.
    const style = (target as HTMLElement | SVGElement).style as CSSStyleDeclaration | undefined;
    const widened = style ? ([['scroll-margin-top', top], ['scroll-margin-bottom', bottom]] as const).filter(([, size]) => size > 0) : [];
    const before = widened.map(([name]) => [name, style!.getPropertyValue(name), style!.getPropertyPriority(name)] as const);
    try {
      for (const [name, size] of widened) style!.setProperty(name, `${size}px`);
      target.scrollIntoView({ block: inView ? 'nearest' : 'center', inline: 'nearest', behavior: this.still ? 'instant' : 'smooth' });
    } finally {
      for (const [name, value, priority] of before) {
        if (value) style!.setProperty(name, value, priority);
        else style!.removeProperty(name);
      }
    }
  }

  // --- Internals -----------------------------------------------------------------------------------

  /** The Toaster's stacking level and accent: the marks sit right under the Island in its colour. */
  private adopt() {
    const parts = this.parts;
    if (!parts) return;
    const host = guideHost(parts.root.ownerDocument);
    const view = parts.root.ownerDocument.defaultView;
    if (!host || !view) return;
    const style = view.getComputedStyle(host);
    const level = parseInt(style.zIndex, 10);
    if (Number.isFinite(level)) parts.root.style.zIndex = String(level - 1);
    const accent = style.getPropertyValue('--cloudlet-guide-accent').trim();
    if (accent) parts.root.style.setProperty('--onboarding-island-accent', accent);
    else parts.root.style.removeProperty('--onboarding-island-accent');
  }

  private light(changed: boolean) {
    const target = this.target;
    const parts = this.parts;
    if (!target || !parts) return;
    const rect = rectOf(target);
    const aim = inflate(rect, PADDING);
    if (!this.lit) {
      // A ring that was not on a target grows out of the Island (or, before it has a frame, out of the
      // middle of the target, and from the Island once that comes).
      this.lit = true;
      parts.root.dataset.lit = '';
      this.fromIsland = this.island === null && !this.still;
      this.jumpRing(centerOf(aim), 0);
      this.aimRing(aim, radiusOf(target, rect) + PADDING);
      if (this.island) this.growFromIsland();
      this.retie();
    } else {
      if (changed) this.retie();
      this.aimRing(aim, radiusOf(target, rect) + PADDING);
    }
    this.targetRect = rect;
    this.update();
  }

  private dark() {
    this.lit = false;
    this.fromIsland = false;
    this.targetRect = null;
    if (this.parts) delete this.parts.root.dataset.lit;
    this.render();
  }

  /** The ring jumps to a dot on the Island's edge facing where it is headed, and flies on from there. */
  private growFromIsland() {
    if (!this.island) return;
    const { x, y, width, height, radius } = this.ring;
    const goal = { x: x.target, y: y.target, width: width.target, height: height.target };
    const corner = radius.target;
    const at = nearestIn(this.island, { x: goal.x + goal.width / 2, y: goal.y + goal.height / 2 });
    this.jumpRing({ x: at.x - DOT / 2, y: at.y - DOT / 2, width: DOT, height: DOT }, DOT / 2);
    this.aimRing(goal, corner);
  }

  /** The thread draws itself again from the Island to the target. */
  private retie() {
    const thread = this.parts?.thread;
    if (!thread || this.still) return;
    thread.style.transition = 'none';
    thread.style.strokeDashoffset = '1';
    // The start is styled before the transition comes back.
    void thread.ownerDocument.defaultView?.getComputedStyle(thread).strokeDashoffset;
    thread.style.transition = '';
    thread.style.strokeDashoffset = '';
  }

  /** Watches `target`'s size, so the ring follows it. */
  private follow(target: Element | null) {
    if (target === this.target) return;
    this.targetObserver?.disconnect();
    this.targetObserver = null;
    this.target = target;
    if (target && typeof ResizeObserver === 'function') {
      this.targetObserver = new ResizeObserver(() => this.aimAtTarget());
      this.targetObserver.observe(target);
    }
  }

  /**
   * The target the step resolved is gone and the page shows another for it: follow that one. A step
   * shown without its target (it was not found in time) takes it once it is there.
   */
  private relocated(): boolean {
    // A waiting step's target is the engine's watch to find: the ring does not light on it early.
    if (this.waiting) return false;
    const found = this.callbacks?.relocate() ?? null;
    if (!found || found === this.target || !targetShown(found)) return false;
    const late = this.target === null;
    this.follow(found);
    this.light(false);
    if (late) this.callbacks?.onFound(found);
    else this.callbacks?.onElementsChange();
    return true;
  }

  private aimAtTarget() {
    if (!this.on || !this.lit) return;
    const target = this.target;
    if (!target || !targetShown(target)) {
      if (!this.relocated()) this.dark();
      return;
    }
    const rect = rectOf(target);
    this.targetRect = rect;
    this.aimRing(inflate(rect, PADDING), radiusOf(target, rect) + PADDING);
    this.update();
  }

  /** Measures the step's areas and writes their dashed rings when they changed; a new set of elements is reported. */
  private measureAreas(): boolean {
    const found = this.on && this.callbacks ? this.callbacks.areas() : [];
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
    const rings = elements.map((element) => {
      const raw = rectOf(element);
      return { rect: inflate(raw, PADDING), radius: radiusOf(element, raw) + PADDING };
    });
    if (sameAreas(rings, this.areaRings)) return false;
    this.areaRings = rings;
    this.render();
    return true;
  }

  private track() {
    this.calm = 0;
    if (this.trackFrame || !this.parts || !this.on || typeof requestAnimationFrame !== 'function') return;
    this.trackFrame = requestAnimationFrame(this.trackTick);
  }

  private stopTracking() {
    if (this.trackFrame) cancelAnimationFrame(this.trackFrame);
    this.trackFrame = 0;
  }

  private readonly trackTick = () => {
    this.trackFrame = 0;
    if (!this.parts || !this.on) return;
    const moved = this.followTarget();
    const areasMoved = this.measureAreas();
    this.calm = moved || areasMoved ? 0 : this.calm + 1;
    if (this.pressed || this.calm < CALM_FRAMES) this.trackFrame = requestAnimationFrame(this.trackTick);
  };

  /** Moves the ring with its target as it is this frame: the whole movement shifts, so a flight goes on. True when it moved. */
  private followTarget(): boolean {
    const target = this.target;
    // No target yet: the step showed without one after its wait ran out, and the page may show it now.
    if (!target) return this.on && !this.lit ? this.relocated() : false;
    if (!this.lit) return false;
    if (!targetShown(target)) {
      if (!this.relocated()) this.dark();
      return true;
    }
    const was = this.targetRect;
    const rect = rectOf(target);
    if (!was || !sameSize(rect, was)) {
      this.aimAtTarget();
      return true;
    }
    const dx = rect.x - was.x;
    const dy = rect.y - was.y;
    if (Math.abs(dx) < 0.01 && Math.abs(dy) < 0.01) return false;
    this.targetRect = rect;
    this.ring.x.shift(dx);
    this.ring.y.shift(dy);
    this.render();
    if (this.moving()) this.kick();
    return true;
  }

  private ringNow(): Rect {
    return { x: this.ring.x.value, y: this.ring.y.value, width: Math.max(0, this.ring.width.value), height: Math.max(0, this.ring.height.value) };
  }

  private jumpRing(rect: Rect, radius: number) {
    this.ring.x.jump(rect.x);
    this.ring.y.jump(rect.y);
    this.ring.width.jump(rect.width);
    this.ring.height.jump(rect.height);
    this.ring.radius.jump(radius);
  }

  private aimRing(rect: Rect, radius: number) {
    this.ring.x.retarget(rect.x);
    this.ring.y.retarget(rect.y);
    this.ring.width.retarget(rect.width);
    this.ring.height.retarget(rect.height);
    this.ring.radius.retarget(radius);
  }

  /** The thread's two ends as the marks stand now, or null when it is not drawn. */
  private ends() {
    if (!this.lit || !this.island) return null;
    return threadEnds(this.island, this.ringNow());
  }

  private steer() {
    const ends = this.still ? null : this.ends();
    const bend = ends ? bendToward(ends.from, ends.to, this.pointer) : { x: 0, y: 0 };
    this.bend.x.retarget(bend.x);
    this.bend.y.retarget(bend.y);
  }

  private moving() {
    return [...Object.values(this.ring), ...Object.values(this.bend)].some((channel) => channel.moving);
  }

  /** A change of aim: under reduced motion everything lands at once, otherwise the loop runs. */
  private update() {
    if (this.still) {
      this.finishNow();
      this.render();
    } else {
      this.render();
      this.kick();
    }
  }

  private finishNow() {
    for (const channel of Object.values(this.ring)) channel.jump(channel.target);
    for (const channel of Object.values(this.bend)) channel.jump(0);
  }

  private kick() {
    if (this.frame || !this.parts || typeof requestAnimationFrame !== 'function') return;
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
    const steps = Math.floor((elapsed + this.carry) / SPRING_STEP + 1e-6);
    this.carry = elapsed + this.carry - steps * SPRING_STEP;
    this.steer();
    let moving = false;
    for (const channel of [...Object.values(this.ring), ...Object.values(this.bend)]) moving = channel.advance(steps * SPRING_STEP) || moving;
    this.render();
    if (moving) this.frame = requestAnimationFrame(this.tick);
  };

  private render() {
    const parts = this.parts;
    if (!parts) return;
    const rect = this.ringNow();
    const radius = Math.max(0, Math.min(this.ring.radius.value, rect.width / 2, rect.height / 2));
    const ring = rect.width > 0 || rect.height > 0 ? roundedRectPath(rect, radius) : '';
    if (ring !== this.written.ring) {
      parts.ring.setAttribute('d', ring);
      parts.halo.setAttribute('d', ring);
      this.written.ring = ring;
    }
    // A closing tour keeps the thread it had while it fades.
    const ends = this.on ? this.ends() : null;
    const thread = ends ? threadPath(ends.from, ends.to, { x: this.bend.x.value, y: this.bend.y.value }) : this.on ? '' : this.written.thread;
    if (thread !== this.written.thread) {
      parts.thread.setAttribute('d', thread);
      this.written.thread = thread;
    }
    const areas = this.areaRings.map((area) => roundedRectPath(area.rect, area.radius)).join('');
    if (areas !== this.written.areas) {
      parts.areas.setAttribute('d', areas);
      this.written.areas = areas;
    }
  }

  private readonly onResize = () => {
    if (!this.on) return;
    this.measureAreas();
    this.aimAtTarget();
  };

  /** A scroll that moves the target carries the ring with it at once, instead of letting a spring chase the page. */
  private readonly onScroll = () => {
    if (!this.on) return;
    this.measureAreas();
    if (this.trackFrame) return;
    this.followTarget();
  };
}

// --- Component ------------------------------------------------------------------------------------

/** What the tour's steps put in the Island, without the callbacks (they never change). */
type GuideData = Omit<IslandGuideContent, 'onAction' | 'onDismiss'>;

const keyOf = (data: GuideData) => JSON.stringify(data);

/** Warned once per page load for each kind of missing piece. */
const warned = new Set<string>();
function warnOnce(kind: string, message: string) {
  if (process.env.NODE_ENV === 'production' || warned.has(kind)) return;
  warned.add(kind);
  console.warn(message);
}

/**
 * A product tour carried by the Toaster's Island. The page stays bright and pressable: each step's
 * title, text and "1/N" show in the Island where it stands, with Skip, Back and Next (Done on the
 * last step); the step's target gets a thin ring and a thread runs from the Island to it. The ring
 * flies from target to target as one shape, the thread draws itself again for each new target and
 * leans towards the pointer; quick presses pick the movement up where it is. A target out of view
 * or under the Island scrolls clear of it; a pinned target under the Island keeps its ring and the
 * thread reaches its visible edge. A step without a target shows in the Island alone.
 *
 * The steps, their waits (`before`, a target not on the page yet, `advanceOn`, `requireAction`,
 * `timeout`), `storageKey` and `remind` work as in `Onboarding`; a waiting step pulses its count in
 * the Island and Next is off. Notifications that arrive during the tour wait in the stack (its badge
 * counts them) and open once it ends; a timed one keeps its own clock and may expire before that.
 *
 * Focus moves into the Island, on Next, only when the app opens the tour through `open` right after a
 * press (a "Start tour" button); a tour that opens on its own (`defaultOpen`, `remind`) or by an agent
 * leaves focus where it is and is announced. The Island is a landmark named by `labels.tour`: Tab and
 * F6 reach it, ← → go back and on and Esc skips while focus is in it, and focus that was in it
 * returns where it was when the tour ends. Done says "You're all set" for about 1.3 s (0.6 s under
 * reduced motion) before the Island folds back.
 *
 * Needs a `Toaster` of the same controller (`controller`, else the nearest `CloudletProvider`'s):
 * without a controller or a Toaster nothing shows, and development says so. The ring and the thread
 * render into `<body>` right under the Island's stacking level, nothing on the server. Styles:
 * onboarding-island.css, imported here (`--onboarding-island-*`).
 */
export function OnboardingIsland(props: OnboardingIslandProps) {
  const { open: openProp, controller: given, exit = 'collapse', labels: partial, guestRef, reducedMotion = false, className } = props;
  const labels: OnboardingIslandLabels = { ...ISLAND_LABELS, ...partial };
  const provided = useOptionalCloudlet();
  const controller = given ?? provided;
  const guide = useIslandGuide(controller);

  const mark = useRef<Mark | null>(null);
  mark.current ??= new Mark();
  const root = useRef<HTMLDivElement>(null);
  const ring = useRef<SVGPathElement>(null);
  const halo = useRef<SVGPathElement>(null);
  const areas = useRef<SVGPathElement>(null);
  const thread = useRef<SVGPathElement>(null);
  const engine = useRef<OnboardingEngine | null>(null);
  const latest = useRef({ guide, exit, reducedMotion });
  latest.current = { guide, exit, reducedMotion };
  /** When the person last pressed something on the page (a pointer, Enter or Space). */
  const pressedAt = useRef(-Infinity);
  /** The tour was closed in some commit since mount: an opening after that is news, not the starting state. */
  const sawClosed = useRef(false);
  /** The next show moves focus into the Island. */
  const focusNext = useRef(false);
  /** What the Island shows now, and through which `show`; a new controller shows it again. */
  const shown = useRef<{ key: string; show: UseIslandGuideResult['show']; status: string } | null>(null);
  /** The target to scroll clear of the Island once it knows where it rests. */
  const revealFor = useRef<Element | null>(null);
  const closing = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const still = () => prefersStill(root.current, latest.current.reducedMotion);

  const handlers = useRef({
    onAction: (id: string) => {
      const tour = engine.current;
      if (!tour) return;
      if (id === 'next') tour.next();
      else if (id === 'back') tour.back();
      else if (id === 'skip') tour.finish('skipped');
      else if (id === 'opt-out') {
        tour.toggleOptOut(true);
        tour.finish('skipped');
      }
    },
    onDismiss: () => engine.current?.finish('skipped'),
  });

  const requestReveal = (target: Element | null) => {
    revealFor.current = target;
  };

  /** Scrolls the waiting target clear of the Island once its resting frame is known (at once without a Toaster). */
  const tryReveal = () => {
    const target = revealFor.current;
    const m = mark.current;
    if (!target || !m?.active) return;
    const { frame } = latest.current.guide;
    if (!frame && shown.current?.status === 'shown') return;
    revealFor.current = null;
    if (target.isConnected && targetShown(target)) m.reveal(target, frame);
  };

  const surface: OnboardingSurface = {
    get document() {
      return root.current?.ownerDocument ?? null;
    },
    get active() {
      return mark.current?.active === true;
    },
    attach: () => {
      const element = root.current;
      const m = mark.current;
      if (!element || !m || !ring.current || !halo.current || !areas.current || !thread.current) return undefined;
      m.attach(
        { root: element, ring: ring.current, halo: halo.current, areas: areas.current, thread: thread.current },
        {
          relocate: () => engine.current?.relocate() ?? null,
          areas: () => engine.current?.resolveAreas() ?? [],
          onElementsChange: () => engine.current?.elementsChanged(m.element),
          // Found late: the step is on its target now, and a target out of sight or under the Island is scrolled clear of it.
          onFound: (found) => {
            requestReveal(found);
            engine.current?.found(found);
          },
        },
      );
      const refresh = () => m.setStill(still());
      refresh();
      const query = window.matchMedia?.('(prefers-reduced-motion: reduce)');
      query?.addEventListener?.('change', refresh);
      const observer = typeof MutationObserver === 'function' ? new MutationObserver(refresh) : null;
      const document = element.ownerDocument;
      for (const node of [document.documentElement, document.body]) observer?.observe(node, { attributes: true, attributeFilter: ['data-reduced-motion'] });
      return () => {
        query?.removeEventListener?.('change', refresh);
        observer?.disconnect();
        m.detach();
      };
    },
    // The marks and the Toaster's own frames (the Island morphing, notifications arriving) are not news about the page.
    contains: (node) => {
      if (root.current?.contains(node)) return true;
      const element = node instanceof Element ? node : node.parentElement;
      return element?.closest('.cloudlet-host') != null;
    },
    open: (target, waiting) => {
      clearTimeout(closing.current);
      // Opened by the app right after a press: the person asked for the tour, focus goes into it.
      focusNext.current = openProp !== undefined && sawClosed.current && now() - pressedAt.current < PRESS_FRESH;
      shown.current = null;
      const m = mark.current;
      m?.setStill(still());
      m?.open();
      if (waiting) m?.hold();
      else {
        m?.show(target, false);
        requestReveal(target);
      }
    },
    show: (target, changed) => {
      mark.current?.show(target, changed);
      requestReveal(target);
    },
    hold: () => {
      // A reveal queued for the previous step must not scroll the page while this one waits.
      revealFor.current = null;
      mark.current?.hold();
    },
    // Focus stays where the person put it: the Island keeps it on its own buttons.
    moved: () => {},
    recheck: () => mark.current?.recheck(),
    close: (reason, _target, done) => {
      const m = mark.current;
      m?.close();
      revealFor.current = null;
      focusNext.current = false;
      shown.current = null;
      clearTimeout(closing.current);
      const reduced = still();
      const complete = reason === 'completed' || (reason === null && latest.current.exit === 'complete');
      if (complete && latest.current.guide.active) {
        latest.current.guide.show({ title: labels.complete, actions: [], label: labels.tour, ref: guestRef || undefined });
        closing.current = setTimeout(() => {
          latest.current.guide.hide();
          done();
        }, reduced ? COMPLETE_HOLD_REDUCED : COMPLETE_HOLD);
        return;
      }
      latest.current.guide.hide();
      closing.current = setTimeout(done, reduced ? REDUCED : FADE);
    },
    areas: () => mark.current?.areas ?? [],
  };

  const tour = useOnboardingEngine(props, surface);
  engine.current = tour;
  const { showing, present, steps, step, index, last, pending, waits, optOut } = tour;

  // The step in the Island: shown when the Island's content changes, when focus should move into it,
  // and again through a new controller's `show` (one that came after the tour opened). Runs after the
  // engine has placed the step in this commit.
  const single = steps.length === 1;
  const data: GuideData | null = step
    ? {
        title: step.title,
        body: step.body,
        counter: single ? undefined : fill(labels.counter, index + 1, steps.length),
        pending,
        label: labels.tour,
        ref: guestRef || undefined,
        actions: [
          { id: 'skip', label: labels.skip, variant: 'quiet' },
          ...(optOut.offered ? [{ id: 'opt-out', label: labels.dontShowAgain, variant: 'quiet' } satisfies IslandGuideAction] : []),
          ...(single ? [] : [{ id: 'back', label: labels.back, disabled: index === 0, role: 'back' } satisfies IslandGuideAction]),
          ...(waits ? [] : [{ id: 'next', label: last ? labels.done : labels.next, variant: 'primary', disabled: pending, role: 'next' } satisfies IslandGuideAction]),
        ],
      }
    : null;
  const key = data ? keyOf(data) : '';
  useLayoutEffect(() => {
    if (!showing || !data || !mark.current?.active) return;
    const was = shown.current;
    if (was && was.key === key && was.show === guide.show && !focusNext.current) return;
    const result = guide.show({ ...data, ...handlers.current }, focusNext.current ? { focus: true } : undefined);
    focusNext.current = false;
    shown.current = { key, show: guide.show, status: result.status };
    if (result.status === 'rejected' && result.reason === 'occupied') {
      warnOnce('occupied', 'OnboardingIsland: another useIslandGuide holds the Island, so the tour waits until it gives it back.');
    }
  });

  // A target waiting to be scrolled clear of the Island: tried after each commit and when the Island
  // knows where it rests.
  useLayoutEffect(() => {
    tryReveal();
  });
  useEffect(() => {
    tryReveal();
  }, [guide.frame]);

  // The Island's live frame, every frame of its motion, outside React.
  const subscribeFrame = guide.subscribeFrame;
  useLayoutEffect(() => {
    if (!present) return;
    return subscribeFrame((frame) => mark.current?.setIsland(frame));
  }, [present, subscribeFrame]);

  // The starting state is not news: a tour that opens later, after a press, takes focus.
  useLayoutEffect(() => {
    if (!tour.open) sawClosed.current = true;
  });

  // Presses on the page: when the app opens the tour right after one, the person asked for it.
  useEffect(() => {
    const onPointerDown = () => {
      pressedAt.current = now();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Enter' || event.key === ' ') pressedAt.current = now();
    };
    document.addEventListener('pointerdown', onPointerDown, { capture: true, passive: true });
    document.addEventListener('keydown', onKeyDown, { capture: true, passive: true });
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, { capture: true });
      document.removeEventListener('keydown', onKeyDown, { capture: true });
    };
  }, []);

  // While the tour shows: the pointer bends the thread; a press, a key or a transition on the page has
  // the marks follow the target each frame until it holds still. The marks' own layer is not news.
  useEffect(() => {
    const m = mark.current;
    if (!showing || !m) return;
    const view = document.defaultView;
    const onPointerMove = (event: PointerEvent) => {
      if (event.pointerType !== 'touch') m.pointerAt({ x: event.clientX, y: event.clientY });
    };
    const onPointerOut = (event: PointerEvent) => {
      if (event.relatedTarget === null) m.pointerAt(null);
    };
    const onPointerDown = (event: PointerEvent) => {
      if (!m.owns(event.target)) m.press(true);
    };
    const onPointerUp = () => m.press(false);
    const onNudge = (event: Event) => {
      if (!m.owns(event.target)) m.nudge();
    };
    const onBlur = () => {
      m.pointerAt(null);
      m.press(false);
    };
    const capture = { capture: true, passive: true } as const;
    document.addEventListener('pointermove', onPointerMove, capture);
    document.addEventListener('pointerout', onPointerOut, capture);
    document.addEventListener('pointerdown', onPointerDown, capture);
    document.addEventListener('pointerup', onPointerUp, capture);
    document.addEventListener('pointercancel', onPointerUp, capture);
    const nudges = ['keydown', 'keyup', 'transitionrun', 'transitionend', 'animationstart', 'animationend', 'dragend', 'drop'];
    for (const type of nudges) document.addEventListener(type, onNudge, capture);
    view?.addEventListener('blur', onBlur);
    return () => {
      document.removeEventListener('pointermove', onPointerMove, capture);
      document.removeEventListener('pointerout', onPointerOut, capture);
      document.removeEventListener('pointerdown', onPointerDown, capture);
      document.removeEventListener('pointerup', onPointerUp, capture);
      document.removeEventListener('pointercancel', onPointerUp, capture);
      for (const type of nudges) document.removeEventListener(type, onNudge, capture);
      view?.removeEventListener('blur', onBlur);
    };
  }, [showing]);

  // Development hears when the tour has nowhere to show: no controller, or no Toaster of it.
  useEffect(() => {
    if (process.env.NODE_ENV === 'production' || !showing) return;
    const timer = setTimeout(() => {
      if (!controller) {
        warnOnce('controller', 'OnboardingIsland: no controller — pass `controller` or render it inside a CloudletProvider with one; the tour shows nothing until then.');
      } else if (shown.current?.status === 'waiting') {
        warnOnce('toaster', 'OnboardingIsland: no Toaster of this controller is mounted, so the tour shows nothing; it appears once one mounts.');
      }
    }, MISSING_GRACE);
    return () => clearTimeout(timer);
  }, [showing, controller]);

  // "You're all set" ends with the component.
  useEffect(() => () => clearTimeout(closing.current), []);

  if (!present || typeof document === 'undefined') return null;

  return createPortal(
    <div ref={root} className={`onboarding-island${className ? ` ${className}` : ''}`} data-state="enter" data-away="" aria-hidden="true">
      <svg className="onboarding-island-marks" focusable="false">
        <path ref={areas} className="onboarding-island-area" />
        <path ref={thread} className="onboarding-island-thread" pathLength={1} />
        <path ref={halo} className="onboarding-island-halo" />
        <path ref={ring} className="onboarding-island-ring" />
      </svg>
    </div>,
    document.body,
  );
}
