import { Component, createRef, useLayoutEffect, useRef } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent, ReactNode } from 'react';
import type { HostLease, RendererBridge, RendererSnapshot } from '../contracts/internal.js';
import type { NotificationHandle } from '../contracts/identity.js';
import type { NotificationSnapshot } from '../contracts/snapshots.js';
import type { ToasterOffsets, ToasterProps } from '../react.js';
import { Body, closeButton, defaultLabels, Heading, partClasses, SlidePreview, slotRenderer } from './card.js';
import { createAnnouncer } from './announcer.js';
import { createSwipe, decideRelease, rubberBand } from './gestures.js';
import type { SwipeCandidate, SwipeSession } from './gestures.js';
import { createShellMotion, MOTION, resolveMotion } from './motion.js';
import type { Fling, ShapeMode, ShellFrame, ShellGeometry, ShellMotion, SwapLayer } from './motion.js';
import { createRoundedRectPath } from './shape.js';
import { emptyView, planShell, shellView } from './plan.js';
import type { ShellPlan, ShellView } from './plan.js';
import { visibleViewport } from './viewport.js';
import { cssZoom } from './zoom.js';
import { createTwoStep } from './two-step.js';
import type { GuideChannel, GuideEntry } from './guide-channel.js';
import type { IslandGuideContent } from '../guide-react.js';

interface HostProps {
  readonly bridge: RendererBridge<ReactNode>;
  readonly lease: HostLease;
  readonly snapshot: RendererSnapshot<ReactNode>;
  /** The guide's content while a guest holds the Island (`useIslandGuide`); null otherwise. */
  readonly guide: GuideEntry | null;
  /** Where the host reports the guide's frame. */
  readonly channel: GuideChannel;
  readonly options: ToasterProps;
  readonly document: Document;
}

type Presented = NotificationSnapshot<ReactNode>;

/** Snapshots are frozen inert DOM pictures: no ids, roles, aria, links or nested snapshots. */
function inertClone<T extends Element>(element: T): T {
  const clone = element.cloneNode(true) as T;
  for (const node of [clone, ...clone.querySelectorAll('*')]) {
    for (const { name } of [...node.attributes]) {
      if (name === 'id' || name === 'role' || name === 'tabindex' || name === 'href' || name.startsWith('aria-')
        || name.startsWith('data-cloudlet-')) node.removeAttribute(name);
    }
  }
  for (const nested of clone.querySelectorAll(snapshotContainers)) nested.replaceChildren();
  for (const removed of clone.querySelectorAll('.cloudlet-live,.cloudlet-pill')) removed.remove();
  return clone;
}
const snapshotContainers = '.cloudlet-exit,.cloudlet-slide-out,.cloudlet-chrome-out,.cloudlet-heading-out,.cloudlet-body-out,.cloudlet-badge-out,.cloudlet-page-out,'
  + '.cloudlet-guide-out,.cloudlet-guide-title-out,.cloudlet-guide-counter-out,.cloudlet-guide-body-out';
type Layer = 'exit' | 'slide' | 'chrome' | SwapLayer;

/** The guide's texts that blur-swap when a step changes them, and the motion layer each one uses. */
const guideSwaps = { title: 'header', counter: 'page', body: 'body' } as const;
type GuideText = keyof typeof guideSwaps;
/** Where an empty stack's guide grows from and shrinks into: a dot in the Island's place. */
const DOT: ShellGeometry = { width: 12, height: 12, radius: 6 };

interface GuidePending {
  /** The shell the guide grows out of: its silhouette at this instant and an inert picture of its content. */
  readonly from: { readonly geometry: ShellGeometry; readonly clone: Element; readonly width: number; readonly height: number; readonly depth: number } | null;
  /** Pictures of the texts a new step changes, where they were on screen (the box may move as it changes size). */
  readonly swaps: Partial<Record<GuideText, { readonly clone: Element; readonly rect: DOMRect; readonly width: number }>>;
  /** The texts the new step changes (a swap may have nothing to picture: a counter that appears). */
  readonly changed: readonly GuideText[];
}

interface Pending {
  readonly plan: ShellPlan;
  readonly clones: Partial<Record<Layer, Element>>;
  /** Visual position of the shared heading before a morph, for FLIP. */
  readonly heading: DOMRect | null;
  /** Layout height before the commit: bottom-edge snapshots keep their distance to the bottom. */
  readonly height: number;
  /** Visual position of the stack before a commit that moves it to another edge or side, for FLIP. */
  readonly place: DOMRect | null;
  readonly guide: GuidePending;
}

/**
 * Owns all DOM focus, motion and environmental resources for one attachment.
 * One persistent shell renders both the collapsed pill and the Island: an SVG
 * rounded-rect path, the same path as HTML clip-path, and measured HTML inside.
 */
export class Host extends Component<HostProps> {
  readonly #runtime = createHostRuntime(this);
  override componentDidMount = this.#runtime.componentDidMount;
  override getSnapshotBeforeUpdate = this.#runtime.getSnapshotBeforeUpdate;
  override componentDidUpdate = this.#runtime.componentDidUpdate;
  override componentWillUnmount = this.#runtime.componentWillUnmount;
  override render = this.#runtime.render;
}

const rulePaths = {
  viewport: '',
  host: '',
  shell: ' .cloudlet-stack > .cloudlet-shell',
  bg: ' .cloudlet-stack > .cloudlet-shell > .cloudlet-bg',
  clip: ' .cloudlet-stack > .cloudlet-shell > .cloudlet-clip',
  badge: ' .cloudlet-stack > .cloudlet-shell > .cloudlet-badge',
  badgeIn: ' .cloudlet-stack > .cloudlet-shell > .cloudlet-badge > .cloudlet-badge-value',
  badgeOut: ' .cloudlet-stack > .cloudlet-shell > .cloudlet-badge > .cloudlet-badge-out',
  slideOut: ' .cloudlet-stack > .cloudlet-shell > .cloudlet-clip > .cloudlet-slide-out',
  peek: ' .cloudlet-stack > .cloudlet-shell > .cloudlet-clip > .cloudlet-peek',
  chrome: ' .cloudlet-stack > .cloudlet-shell > .cloudlet-clip > :is(.cloudlet-close,.cloudlet-indicator)',
  chromeOut: ' .cloudlet-stack > .cloudlet-shell > .cloudlet-clip > .cloudlet-chrome-out',
  headerIn: ' .cloudlet-stack > .cloudlet-shell > .cloudlet-clip > .cloudlet-slide > .cloudlet-header > .cloudlet-heading',
  headerOut: ' .cloudlet-stack > .cloudlet-shell > .cloudlet-clip > .cloudlet-slide > .cloudlet-header > .cloudlet-heading-out',
  body: ' .cloudlet-stack > .cloudlet-shell > .cloudlet-clip > .cloudlet-slide > .cloudlet-body',
  bodyOut: ' .cloudlet-stack > .cloudlet-shell > .cloudlet-clip > .cloudlet-slide > .cloudlet-body-out',
  pageIn: ' .cloudlet-stack > .cloudlet-shell > .cloudlet-clip > .cloudlet-indicator > .cloudlet-page > .cloudlet-page-value',
  pageOut: ' .cloudlet-stack > .cloudlet-shell > .cloudlet-clip > .cloudlet-indicator > .cloudlet-page > .cloudlet-page-out',
  tail1: ' .cloudlet-stack > [data-cloudlet-tail="1"]',
  tail2: ' .cloudlet-stack > [data-cloudlet-tail="2"]',
  exit: ' .cloudlet-stack > .cloudlet-exit',
  exitClip: ' .cloudlet-stack > .cloudlet-exit > .cloudlet-shell > .cloudlet-clip',
  exitBg: ' .cloudlet-stack > .cloudlet-exit > .cloudlet-shell > .cloudlet-bg',
  exitBadge: ' .cloudlet-stack > .cloudlet-exit > .cloudlet-shell > .cloudlet-badge',
  guide: ' .cloudlet-stack > .cloudlet-guide',
  guideBg: ' .cloudlet-stack > .cloudlet-guide > .cloudlet-bg',
  guideClip: ' .cloudlet-stack > .cloudlet-guide > .cloudlet-guide-clip',
  guideOut: ' .cloudlet-stack > .cloudlet-guide > .cloudlet-guide-clip > .cloudlet-guide-out',
  guideChrome: ' .cloudlet-stack > .cloudlet-guide > .cloudlet-guide-clip > :is(.cloudlet-guide-header,.cloudlet-guide-actions)',
  guideTitle: ' .cloudlet-stack > .cloudlet-guide > .cloudlet-guide-clip > .cloudlet-guide-header > .cloudlet-guide-title',
  guideTitleOut: ' .cloudlet-stack > .cloudlet-guide > .cloudlet-guide-clip > .cloudlet-guide-title-out',
  guideCounter: ' .cloudlet-stack > .cloudlet-guide > .cloudlet-guide-clip > .cloudlet-guide-header > .cloudlet-guide-counter',
  guideCounterOut: ' .cloudlet-stack > .cloudlet-guide > .cloudlet-guide-clip > .cloudlet-guide-counter-out',
  guideBody: ' .cloudlet-stack > .cloudlet-guide > .cloudlet-guide-clip > .cloudlet-guide-body',
  guideBodyOut: ' .cloudlet-stack > .cloudlet-guide > .cloudlet-guide-clip > .cloudlet-guide-body-out',
  guideBadge: ' .cloudlet-stack > .cloudlet-guide > .cloudlet-badge',
} as const;
type Rule = keyof typeof rulePaths;

const clamp01 = (value: number) => Math.max(0, Math.min(1, value));
/** Native `inert` without relying on React 19's boolean prop (React 18.2 is supported). */
const inertRef = (node: HTMLElement | null) => node?.setAttribute('inert', '');
const px = (value: number) => `${Math.round(value * 100) / 100}px`;
const blur = (amount: number, reduced: boolean) => reduced || amount <= 0.01 ? 'none' : `blur(${px(amount)})`;
function token(style: CSSStyleDeclaration | undefined, name: string, fallback: number) {
  const value = parseFloat(style?.getPropertyValue(name) ?? '');
  return Number.isFinite(value) ? value : fallback;
}
/**
 * A waiting guide's counter pulses (styles.css, `cloudlet-guide-pulse`): its cycle in ms, its lowest
 * opacity, and how long a full ease back to 1 takes when the wait ends.
 */
const PULSE = { cycle: 1200, low: 0.45, settle: 240 } as const;
/** The pulse's opacity this long after it started: a cosine from 1 down to `low` and back, as the keyframes ease it. */
const pulseOpacity = (elapsed: number) => 1 - ((1 - PULSE.low) * (1 - Math.cos((2 * Math.PI * elapsed) / PULSE.cycle))) / 2;

// Keep React's pre-mutation lifecycle for focus and snapshots. Attachment state is
// closure-private, so ordinary lexical minification needs no property mangling.
function createHostRuntime(owner: Host) {
  // Toaster keys Host by lease; these capabilities stay fixed for its lifetime.
  const { bridge, lease, document: doc } = owner.props;
  const view = doc.defaultView;
  const rootRef = createRef<HTMLDivElement>();
  const styleRef = createRef<HTMLStyleElement>();
  const stackRef = createRef<HTMLDivElement>();
  const shellRef = createRef<HTMLDivElement>();
  const clipRef = createRef<HTMLDivElement>();
  const bgRef = createRef<SVGSVGElement>();
  const pathRef = createRef<SVGPathElement>();
  const exitRef = createRef<HTMLDivElement>();
  const slideOutRef = createRef<HTMLDivElement>();
  const chromeOutRef = createRef<HTMLDivElement>();
  /** The guide's box while it is drawn; the resize observer follows it. */
  let guideElement: HTMLDivElement | null = null;
  const guideRef = (node: HTMLDivElement | null) => {
    if (guideElement) observer?.unobserve(guideElement);
    guideElement = node;
    if (node) {
      observer?.observe(node);
      for (const out of node.querySelectorAll('.cloudlet-guide-clip > [class$="-out"]')) out.setAttribute('inert', '');
    }
  };
  /**
   * The guide's own sampler, created with the first guide: its silhouette (one rounded rectangle,
   * like the shell's) grows out of a dot or the stack's pill, morphs to each step and shrinks back.
   */
  let guideMotion: ShellMotion | null = null;
  /** `shown` while a guide holds the Island; `leaving` while the last one shrinks into the stack or a dot. */
  let guideState: 'none' | 'shown' | 'leaving' = 'none';
  /** The content drawn last: a leaving guide keeps it until it is gone. */
  let lastGuide: IslandGuideContent | null = null;
  /** Layout box of the guide (the target shape), its viewport position without the host's flight, and its zoom. */
  let guideLayout = { width: 0, height: 0 };
  let guideBase: { x: number; y: number } | null = null;
  let guideZoom = 1;
  /** The silhouette as the guide's sampler drew it last, and the host's flight offset as the shell's sampler did. */
  let guideShape = { width: 0, height: 0 };
  let hostOffset = { x: 0, y: 0 };
  let liveMuted = false;
  let guideBadgeCount = 1;
  /** Bumped by every arrival and departure: completions of an earlier one do nothing. */
  let departure = 0;
  /** A guide leaving into the pill: first its shape morphs to the shell's (`morph`), then the shell fades in over it (`appear`). */
  let handoff: 'morph' | 'appear' | null = null;
  let releaseHandoff: (() => void) | null = null;
  /** The commit that gives the Island back places the shell at once: the guide's shape does the moving. */
  let shellAtOnce = false;
  /** When the counter started pulsing, to ease it back from the phase it is in when the wait ends. */
  let pulseSince: number | null = null;
  let shellRadius = 0;
  /** The shell's sampler has had a shape (it writes nothing before one). */
  let shellShaped = false;
  const announcer = createAnnouncer(bridge, lease, doc, () => owner.props.options.announcements);
  let previousFocus: HTMLElement | null = null;
  let navigating: NotificationHandle | null = null;
  let focusedBefore: HTMLElement | null = null;
  let restoreAfterCommit = false;
  /** Where focus was before it entered the guide (Tab, F6, `show(…, { focus: true })`): F6 and `hide()` give it back there. */
  let guideReturn: HTMLElement | null = null;
  /** The guide's control that had focus before a commit that keeps the guide (a new step may remove or disable it). */
  let guideFocusedBefore: HTMLElement | null = null;
  /** Where the commit that gives the Island back took focus out of the guide; React may put it back on the inert copy. */
  let guideHandback: Element | null = null;
  /** The step last read in the polite region: a new title, counter or body is read again. */
  let guideSpoken: string | null = null;
  let cleanup: (() => void) | null = null;
  let rules: Partial<Record<Rule, CSSStyleDeclaration>> = {};
  let mounted = false;
  let activation: Element | null = null;
  let repeating = false;
  let motion: ShellMotion | null = null;
  // `ToasterMotion.overrides` (debugging): resolved only when the object changes.
  let overrides = owner.props.options.motion?.overrides;
  let constants = resolveMotion(overrides);
  const syncConstants = () => {
    const next = owner.props.options.motion?.overrides;
    if (next === overrides) return;
    overrides = next;
    constants = resolveMotion(next);
    motion?.setConstants(constants);
    guideMotion?.setConstants(constants);
  };
  let reduced = false;
  /** Re-resolves reduced motion (system, `reducedMotion`, an ancestor's attribute); set while mounted. */
  let syncReduced: (() => void) | null = null;
  let hovering = false;
  let observer: ResizeObserver | null = null;
  /** Live layout box of the shell (the target shape); the SVG and clip follow it. */
  let layout = { width: 0, height: 0, bodyTop: 0 };
  /** Top of the body that left in the running slide (the outgoing snapshot sits there). */
  let slideTop = 0;
  /** When the body last changed: a stream of updates crossfades once (`bodyQuiet`), then changes in place. */
  let lastBodyUpdate = -Infinity;
  let tokens = { tailOffset: 4, tailScale: 0.9, pillHeight: 44 };
  let measurable = false;
  let shapeMode: ShapeMode = 'instant';
  /** Motion groups that still hide the presented content; presentation waits for none. */
  const revealing = new Set<string>();
  /** Tails kept mounted while they retract or fade out. */
  let heldTails = 0;
  let badgeCount = 2;
  let progressFill: SVGCircleElement | null = null;
  let progressHandle: NotificationHandle | null = null;
  let progressActive = false;
  let unreadable: NotificationHandle | null = null;
  let swipe: ReturnType<typeof createSwipe> | null = null;
  /** Document direction of the last render: physical swipe/slide sides mirror in RTL. */
  let rtl = false;
  /** Inert neighbour shown only while a finger drags the Island content; side +1 is physically right. */
  let peek: { readonly handle: NotificationHandle; readonly side: 1 | -1 } | null = null;
  /** The record a running swipe (or its intent window) belongs to; a change of target cancels it. */
  let gestureTarget: { readonly handle: NotificationHandle; readonly open: boolean } | null = null;
  /** A committed swipe dismiss: its exit snapshot keeps flying from the release point. */
  let fling: (Fling & { readonly handle: NotificationHandle }) | null = null;
  /** Clear all: the first press arms it, a second press within `CLEAR_CONFIRM` clears the stack (as the center's buttons). */
  const clearing = createTwoStep({ onChange: () => { if (mounted) owner.forceUpdate(); }, timers: view });
  // Formatter failures found during render are reported after commit, once per function.
  const failedFormatters = new WeakSet<object>();
  const formatterErrors: unknown[] = [];
  function format<Args extends readonly unknown[]>(formatter: (...args: Args) => string, fallback: (...args: Args) => string, ...args: Args): string {
    try {
      const text = formatter(...args);
      if (typeof text !== 'string') throw new TypeError('Label formatter must return a string');
      return text;
    } catch (error) {
      if (!failedFormatters.has(formatter)) { failedFormatters.add(formatter); formatterErrors.push(error); }
      return fallback(...args);
    }
  }
  function reportFormatterErrors() {
    for (const error of formatterErrors.splice(0)) bridge.reportDiagnostic(lease, { code: 'formatter-error',
      source: 'Toaster.labels', message: 'A label formatter failed', error });
  }
  const pause = (reason: 'focus' | 'hover' | 'document-hidden' | 'window-blur', active: boolean) =>
    bridge.setPause(lease, { scope: 'host', reason, active });
  const hover = (active: boolean) => {
    if (hovering === active) return;
    hovering = active;
    pause('hover', active);
    motion?.setHover(active);
  };
  const rejectSlotFocus = (previous: EventTarget | null) => {
    rememberExternal(previous);
    if (view && previous instanceof view.HTMLElement && !previous.closest('.cloudlet-slot') && restoreFocus(previous)) return;
    if (!restoreFocus(previousFocus)) {
      const active = doc.activeElement;
      if (view && active instanceof view.HTMLElement) active.blur();
      rootRef.current?.focus({ preventScroll: true });
    }
  };

  function rememberExternal(element: EventTarget | null) {
    if (view && element instanceof view.HTMLElement && element !== doc.body
      && !rootRef.current?.contains(element)) previousFocus = element;
  }
  function restoreFocus(element: HTMLElement | null): boolean {
    if (!element?.isConnected || element.closest('[hidden],[inert],[aria-hidden="true"]')
      || element.matches(':disabled')) return false;
    for (let ancestor: HTMLElement | null = element; ancestor; ancestor = ancestor.parentElement) {
      const style = view?.getComputedStyle(ancestor);
      if (style?.display === 'none' || style?.visibility === 'hidden' || style?.visibility === 'collapse'
        || style?.contentVisibility === 'hidden') return false;
    }
    element.focus({ preventScroll: true });
    return doc.activeElement === element;
  }
  function restoreExternalFocus(): boolean {
    if (restoreFocus(previousFocus)) return true;
    for (const element of doc.querySelectorAll<HTMLElement>('button,a[href],input,select,textarea,summary,[tabindex]')) {
      if (element.tabIndex >= 0 && !element.closest('.cloudlet-host') && restoreFocus(element)) return true;
    }
    // The application may have removed every external control. Leave the empty
    // notification region without adding a permanent stop to the document order.
    const original = doc.body.getAttribute('tabindex');
    doc.body.setAttribute('tabindex', '-1');
    const restored = restoreFocus(doc.body);
    if (original === null) doc.body.removeAttribute('tabindex'); else doc.body.setAttribute('tabindex', original);
    return restored;
  }
  const syncFocus = (element: Element | null) => {
    const inside = !!element && !!rootRef.current?.contains(element);
    pause('focus', inside);
    // Focus on the guide is on no notification.
    const onGuide = !!element && !!guideElement?.contains(element);
    bridge.setFocused(lease, inside && !onGuide ? bridge.getSnapshot().presentation?.handle ?? null : null);
  };
  /** The guide's first stop: its `primary` button, else its first enabled one, else the landmark itself. */
  function enterGuide(): boolean {
    const element = guideElement;
    if (!element) return false;
    const buttons = [...element.querySelectorAll<HTMLElement>('.cloudlet-guide-actions > button:not(:disabled)')];
    const target = buttons.find(button => button.dataset.variant === 'primary') ?? buttons[0] ?? element;
    return restoreFocus(target) || restoreFocus(element);
  }
  /** Notes where focus comes from as it enters the guide; a move inside it keeps the first origin. */
  function rememberGuideReturn(from: EventTarget | null) {
    if (view && from instanceof view.HTMLElement && from !== doc.body && !guideElement?.contains(from)) guideReturn = from;
  }
  /** Focus leaves the guide for where it came from, else the page's first stop outside the Toaster. */
  function leaveGuide(): boolean {
    const target = guideReturn;
    guideReturn = null;
    return restoreFocus(target) || restoreExternalFocus();
  }
  /** F6 (or Shift+F6) toggles between the page and the guide while one is shown. */
  function onPageKey(event: KeyboardEvent) {
    if (event.key !== 'F6' || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
    if (guideState !== 'shown' || !owner.props.guide || !guideElement) return;
    const active = doc.activeElement;
    event.preventDefault();
    if (active && guideElement.contains(active)) { leaveGuide(); return; }
    rememberGuideReturn(active);
    enterGuide();
  }
  function measureViewport() {
    if (!mounted || !view) return;
    const width = doc.documentElement.clientWidth || view.innerWidth;
    const height = doc.documentElement.clientHeight || view.innerHeight;
    const rect = visibleViewport(width, height, view.visualViewport);
    // The viewport is measured in viewport pixels, a `zoom` on <html> included; the host's insets
    // are CSS pixels inside the zoom of its ancestors.
    const zoom = cssZoom(rootRef.current);
    for (const edge of ['top', 'right', 'bottom', 'left', 'width', 'height'] as const) {
      rules.viewport?.setProperty(`--cloudlet-viewport-${edge}`, `${rect[edge] / zoom}px`);
    }
    reportGuide();
  }
  /** Where the guide comes to rest and where it is drawn, for `useIslandGuide()`; null without one. */
  function reportGuide() {
    if (mounted && owner.props.guide && guideState === 'shown') measureGuide('close');
    else if (!owner.props.guide) owner.props.channel.setFrame(null);
  }
  function guideClip() { return guideElement?.querySelector<HTMLElement>(':scope > .cloudlet-guide-clip') ?? null; }
  /**
   * The guide's layout box is its target shape; the silhouette springs to it (`start` places it
   * first: the pill or the dot it grows out of). The resting frame is that box without the host's
   * flight; the live frame follows the silhouette.
   */
  function measureGuide(mode: ShapeMode, start?: ShellGeometry, live = true) {
    const element = guideElement;
    const clip = guideClip();
    if (guideState !== 'shown' || !element || !clip || !view || !guideMotion) return;
    const rect = element.getBoundingClientRect();
    const zoom = cssZoom(element);
    const width = rect.width / zoom;
    const height = rect.height / zoom;
    if (!(width > 0 && height > 0)) { owner.props.channel.setFrame(null); return; }
    const corner = parseFloat(view.getComputedStyle(clip).borderTopLeftRadius);
    guideLayout = { width, height };
    guideZoom = zoom;
    // The box carries the host's running flight (a new `position`): the resting place is without it.
    guideBase = { x: rect.left - hostOffset.x * zoom, y: rect.top - hostOffset.y * zoom };
    // Reduced motion: the shape is at its end at once, no frame of it anywhere else.
    if (start && !reduced) guideMotion.setShape(start, 'instant');
    // The writer reports the live frame; before a flight starts, the frame it would report was never drawn.
    liveMuted = !live;
    guideMotion.setShape({ width, height, radius: Math.min(Number.isFinite(corner) ? corner : 24, width / 2, height / 2) }, mode);
    liveMuted = false;
    // Nothing runs: the silhouette is where its target is (reduced motion, an unchanged size).
    if (!guideMotion.running) guideShape = { width, height };
    owner.props.channel.setFrame({ x: guideBase.x, y: guideBase.y, width: rect.width, height: rect.height });
    if (live) reportLive();
  }
  /** The silhouette's frame at this instant, in viewport pixels: anchored in the guide's box as the writer draws it. */
  function reportLive() {
    if (liveMuted || guideState !== 'shown' || !guideBase || !owner.props.guide) return;
    const { width, height } = guideShape;
    const left = (guideLayout.width - width) * anchor();
    const top = bottomEdge() ? guideLayout.height - height : 0;
    owner.props.channel.setLive({ x: guideBase.x + (hostOffset.x + left) * guideZoom, y: guideBase.y + (hostOffset.y + top) * guideZoom,
      width: width * guideZoom, height: height * guideZoom });
  }
  const bottomEdge = () => rootRef.current?.dataset.edge === 'bottom';
  const edgeSign = (): -1 | 1 => bottomEdge() ? 1 : -1;
  /** Where the layers hang in the stack's layout box: 0 at its left, ½ in the centre, 1 at its right (CSS `--cloudlet-anchor`). */
  const anchor = () => { const align = rootRef.current?.dataset.align; return align === 'left' ? 0 : align === 'right' ? 1 : 0.5; };

  /** The only DOM writer of animated values: scoped CSSOM rules and SVG attributes. */
  function write(frame: ShellFrame) {
    const r = rules;
    const { reduced: still } = frame;
    // A position change: the host flies from where it was to its new edge (no transform at rest).
    if (r.host) r.host.transform = frame.hostX || frame.hostY ? `translate(${px(frame.hostX)}, ${px(frame.hostY)})` : '';
    if (hostOffset.x !== frame.hostX || hostOffset.y !== frame.hostY) {
      hostOffset = { x: frame.hostX, y: frame.hostY };
      reportLive();
    }
    const width = Math.max(0, frame.width);
    const height = Math.max(0, frame.height);
    const radius = Math.min(Math.max(0, frame.radius), width / 2, height / 2);
    // At the bottom edge the silhouette grows upwards: it is anchored to the layout bottom.
    const bottom = bottomEdge();
    const top = bottom ? layout.height - height : 0;
    // A side position keeps the silhouette against its edge of the layout box: the morph grows away from it.
    const along = anchor();
    const hang = `translateX(${-along * 100}%)`;
    const left = (layout.width - width) * along;
    if (r.shell) {
      r.shell.opacity = String(clamp01(frame.opacity));
      r.shell.transform = still ? 'none' : `translate(${px(frame.dragX)}, ${px(frame.y + frame.dragY)}) scale(${frame.scale})`;
    }
    const svg = bgRef.current;
    if (svg) {
      svg.setAttribute('width', String(width));
      svg.setAttribute('height', String(height));
      pathRef.current?.setAttribute('d', createRoundedRectPath(width, height, radius));
    }
    // The shadow token is a box-shadow: the SVG box follows the path's corners.
    if (r.bg) {
      r.bg.borderRadius = px(radius);
      // Layout keeps the box at the top and a transform carries it to the bottom edge: a growing
      // silhouette then moves no layout start point, so the morph is not counted as layout shift (CLS).
      r.bg.top = '0px'; r.bg.bottom = 'auto';
      r.bg.transform = `${hang} translateY(${px(top)})`;
    }
    if (r.clip) r.clip.clipPath = `path("${createRoundedRectPath(width, height, radius, left, top)}")`;
    if (r.badge) {
      const scale = still ? 1 : constants.badge.scale + (1 - constants.badge.scale) * frame.badge;
      // Outer corner: top right, mirrored in RTL; the bottom corner at the bottom edge. The badge hangs from the layout centre.
      const x = (rtl ? left + 10 : left + width - 10) - layout.width / 2;
      r.badge.opacity = String(clamp01(frame.badge));
      r.badge.transform = `translate(calc(${px(x)} - 50%), ${bottom ? '6px' : '-6px'}) scale(${scale})`;
    }
    // Tails peek out one step towards the centre of the screen.
    const inward = bottom ? -1 : 1;
    for (const index of [1, 2] as const) {
      const rule = r[`tail${index}`];
      if (!rule) continue;
      const slot = frame[`tail${index}`];
      rule.width = px(width);
      rule.height = px(Math.min(height, tokens.pillHeight));
      rule.opacity = String(clamp01(frame[`tail${index}Opacity`]));
      rule.transform = `${hang} translateY(${px(inward * slot * (tokens.tailOffset + constants.hoverLift * frame.lift))}) scale(${Math.pow(tokens.tailScale, slot)})`;
    }
    if (r.slideOut) {
      r.slideOut.transform = still ? 'none' : `translateX(${px(frame.slide - frame.slideDirection * frame.slideWidth)})`;
      r.slideOut.opacity = String(clamp01(frame.slideOut));
    }
    if (r.peek) {
      r.peek.width = px(layout.width);
      r.peek.top = px(layout.bodyTop);
      r.peek.transform = `translateX(${px(frame.slide + (peek?.side ?? 0) * layout.width)})`;
    }
    const shift = still ? 'none' : `translate(${px(frame.headX)}, ${px(frame.headY)})`;
    if (r.headerIn) r.headerIn.transform = shift;
    if (r.headerOut) r.headerOut.transform = shift;
    for (const [rule, value] of [[r.headerIn, frame.headerIn], [r.headerOut, frame.headerOut],
      [r.badgeIn, frame.badgeIn], [r.badgeOut, frame.badgeOut], [r.pageIn, frame.pageIn], [r.pageOut, frame.pageOut]] as const) {
      if (!rule) continue;
      rule.opacity = String(clamp01(value));
      rule.filter = blur((1 - clamp01(value)) * constants.blur, still);
    }
    if (r.chrome) {
      r.chrome.opacity = String(clamp01(frame.chrome));
      r.chrome.transform = still ? 'none' : `translateY(${px((1 - clamp01(frame.chrome)) * constants.chromeOffset)})`;
    }
    if (r.chromeOut) r.chromeOut.opacity = String(clamp01(frame.chromeOut));
    if (r.body) {
      // The body carries the slide between notifications; the header above it blur-swaps instead.
      r.body.opacity = String(clamp01(frame.chrome) * clamp01(frame.bodyIn) * clamp01(frame.slideIn));
      r.body.transform = still ? 'none'
        : `translateX(${px(frame.slide)}) translateY(${px((1 - clamp01(frame.chrome)) * constants.chromeOffset + (1 - clamp01(frame.bodyIn)) * constants.bodyOffset)})`;
    }
    if (r.bodyOut) r.bodyOut.opacity = String(clamp01(frame.bodyOut));
    if (r.exit) {
      r.exit.opacity = String(clamp01(frame.exitOpacity));
      r.exit.transform = still ? hang : `${hang} translate(${px(frame.exitX)}, ${px(frame.exitY)}) scale(${frame.exitScale})`;
    }
    if (progressActive && progressFill?.isConnected) progressFill.setAttribute('stroke-dasharray', `${Math.round(frame.progress * 10000) / 100} 100`);
  }
  /**
   * The guide's writer, as `write` is the shell's: one rounded rectangle for the SVG background and
   * the clip-path, anchored in the guide's layout box as the shell's is in the stack's, so a guide
   * that grows out of the pill starts exactly on it. Content fades in and out with `chrome`; titles,
   * counter and text blur-swap.
   */
  function writeGuide(frame: ShellFrame) {
    const r = rules;
    const { reduced: still } = frame;
    const width = Math.max(0, frame.width);
    const height = Math.max(0, frame.height);
    const radius = Math.min(Math.max(0, frame.radius), width / 2, height / 2);
    guideShape = { width, height };
    const along = anchor();
    const top = bottomEdge() ? guideLayout.height - height : 0;
    const left = (guideLayout.width - width) * along;
    if (r.guide) r.guide.opacity = String(clamp01(frame.opacity));
    const svg = guideElement?.querySelector(':scope > .cloudlet-bg');
    if (svg) {
      svg.setAttribute('width', String(width));
      svg.setAttribute('height', String(height));
      svg.firstElementChild?.setAttribute('d', createRoundedRectPath(width, height, radius));
    }
    if (r.guideBg) {
      r.guideBg.borderRadius = px(radius);
      r.guideBg.top = '0px'; r.guideBg.bottom = 'auto';
      r.guideBg.transform = `translateX(${-along * 100}%) translateY(${px(top)})`;
    }
    if (r.guideClip) r.guideClip.clipPath = `path("${createRoundedRectPath(width, height, radius, left, top)}")`;
    const chrome = clamp01(frame.chrome);
    const rise = still ? 'none' : `translateY(${px((1 - chrome) * constants.chromeOffset)})`;
    if (r.guideChrome) { r.guideChrome.opacity = String(chrome); r.guideChrome.transform = rise; }
    if (r.guideBody) {
      r.guideBody.opacity = String(chrome * clamp01(frame.bodyIn));
      r.guideBody.filter = blur((1 - clamp01(frame.bodyIn)) * constants.blur, still);
      r.guideBody.transform = rise;
    }
    for (const [rule, value] of [[r.guideTitle, frame.headerIn], [r.guideTitleOut, frame.headerOut], [r.guideCounter, frame.pageIn],
      [r.guideCounterOut, frame.pageOut], [r.guideBodyOut, frame.bodyOut]] as const) {
      if (!rule) continue;
      rule.opacity = String(clamp01(value));
      rule.filter = blur((1 - clamp01(value)) * constants.blur, still);
    }
    if (r.guideOut) r.guideOut.opacity = String(clamp01(frame.chromeOut));
    if (r.guideBadge) {
      const scale = still ? 1 : constants.badge.scale + (1 - constants.badge.scale) * frame.badge;
      const x = (rtl ? left + 10 : left + width - 10) - guideLayout.width / 2;
      r.guideBadge.opacity = String(clamp01(frame.badge));
      r.guideBadge.transform = `translate(calc(${px(x)} - 50%), ${bottomEdge() ? '6px' : '-6px'}) scale(${scale})`;
    }
    reportLive();
  }

  /**
   * Layout size of the stack equals the shell's target box and is unaffected by its transforms.
   * The rectangle is in viewport pixels and the shape is written in the stack's CSS pixels: a CSS
   * `zoom` on an ancestor is divided out, or the shell would grow by it.
   */
  function measure() {
    const stack = stackRef.current;
    const clip = clipRef.current;
    const presented = shellView(owner.props.snapshot).presented;
    if (!stack || !clip || !view || !motion || !presented) { measurable = false; return; }
    // A guide holds the Island: the shell is hidden, and its notification is not read meanwhile.
    if (owner.props.guide) { measurable = false; syncReadable(presented); return; }
    const rect = stack.getBoundingClientRect();
    const zoom = cssZoom(stack);
    const bounds = { width: rect.width / zoom, height: rect.height / zoom };
    measurable = bounds.width > 0 && bounds.height > 0;
    syncReadable(presented);
    if (!measurable) return;
    const host = view.getComputedStyle(rootRef.current!);
    tokens = { tailOffset: token(host, '--cloudlet-tail-offset', 4), tailScale: token(host, '--cloudlet-tail-scale', 0.9),
      pillHeight: token(host, '--cloudlet-pill-height', 44) };
    const open = owner.props.snapshot.island.open;
    const corner = parseFloat(view.getComputedStyle(clip).borderTopLeftRadius);
    const radius = Math.min(Number.isFinite(corner) ? corner : open ? 24 : bounds.height / 2, bounds.height / 2, bounds.width / 2);
    layout = { width: bounds.width, height: bounds.height, bodyTop: bodyElement()?.offsetTop ?? 0 };
    shellRadius = radius;
    shellShaped = true;
    // A guide that leaves into the pill morphs to it: the shell meanwhile is where it ends up.
    const atOnce = shellAtOnce || (guideState === 'leaving' && handoff === 'morph');
    shellAtOnce = false;
    motion.setShape({ width: bounds.width, height: bounds.height, radius }, atOnce ? 'instant' : shapeMode);
    shapeMode = 'close';
    syncScrollStop();
  }
  /**
   * A body that scrolls is a named tab stop (WCAG 2.1.1): Safari never makes scrollers focusable,
   * and a focused action below a long description cannot scroll back up to it.
   */
  function syncScrollStop() {
    const body = bodyElement();
    if (!body) return;
    const title = heading()?.querySelector('[data-cloudlet-title]')?.id;
    if (body.scrollHeight - body.clientHeight > 1 && title) {
      body.tabIndex = 0;
      body.setAttribute('role', 'group');
      body.setAttribute('aria-labelledby', title);
    } else for (const name of ['tabindex', 'role', 'aria-labelledby']) body.removeAttribute(name);
  }
  /** A readable record that loses its geometry (hidden host, zero viewport) stops spending time. */
  function syncReadable(presented: Presented | null) {
    const next = presented && !measurable && bridge.getSnapshot().presentation?.readable ? presented.handle : null;
    if (next === unreadable) return;
    if (unreadable) bridge.setPause(lease, { scope: 'notification', handle: unreadable, reason: 'content-transition', active: false });
    unreadable = next;
    if (next) bridge.setPause(lease, { scope: 'notification', handle: next, reason: 'content-transition', active: true });
  }
  /** The presented record is readable once its live slide is visible and no transition still hides it. */
  function acknowledgePresentation() {
    const presentation = bridge.getSnapshot().presentation;
    if (!presentation?.token || presentation.readable || revealing.size) return;
    const node = shellRef.current?.querySelector(`[data-cloudlet-presented="${presentation.handle.generation}"]`);
    const bounds = node?.getBoundingClientRect();
    if (!node || !measurable || !bounds?.width || !bounds.height || view?.getComputedStyle(node).visibility === 'hidden') return;
    bridge.acknowledgePresentation(lease, presentation.handle, presentation.token);
  }
  const reveal = (group: string) => {
    revealing.add(group);
    return () => { revealing.delete(group); acknowledgePresentation(); };
  };
  const relayout = () => { measureViewport(); measure(); acknowledgePresentation(); };
  function primaryFocus(): HTMLElement | null {
    const root = rootRef.current;
    return (owner.props.snapshot.island.open ? root?.querySelector<HTMLElement>('.cloudlet-slide [data-cloudlet-title]') : null)
      ?? root?.querySelector<HTMLElement>('[data-cloudlet-pill]') ?? null;
  }
  function commitFocusRequest() {
    const request = owner.props.snapshot.focusRequest;
    if (!request || bridge.getSnapshot().focusRequest?.token !== request.token) return;
    const root = rootRef.current;
    const target = request.target;
    let element: HTMLElement | null = null;
    if (target.kind === 'anchor') element = root;
    // The acknowledgement lives in the Island; collapsed, the pill names the missed count.
    else if (target.kind === 'overflow') element = root?.querySelector('[data-cloudlet-overflow]') ?? root?.querySelector('[data-cloudlet-pill]') ?? null;
    else if (target.kind === 'notification') {
      const presented = shellRef.current?.querySelector<HTMLElement>(`[data-cloudlet-presented="${target.handle.generation}"]`);
      element = !presented ? null : target.control
        ? shellRef.current!.querySelector(`[data-cloudlet-control="${target.control}"]`) : primaryFocus();
    }
    rememberExternal(doc.activeElement);
    const focused = restoreFocus(element);
    bridge.acknowledgeFocus(lease, request.token, focused ? 'focused' : 'unavailable');
  }
  function clear(layer: Element | null | undefined) { layer?.replaceChildren(); }
  function heading() { return shellRef.current?.querySelector<HTMLElement>(':scope > .cloudlet-clip > .cloudlet-slide > .cloudlet-header > .cloudlet-heading') ?? null; }
  function bodyElement() { return shellRef.current?.querySelector<HTMLElement>(':scope > .cloudlet-clip > .cloudlet-slide > .cloudlet-body') ?? null; }
  /** Pre-mutation pictures of every layer the commit is about to change (one per layer). */
  function takeSnapshots(plan: ShellPlan): Partial<Record<Layer, Element>> {
    const shell = shellRef.current;
    const clip = clipRef.current;
    if (!shell || !clip || !measurable) return {};
    const clones: Partial<Record<Layer, Element>> = {};
    if (plan.presence === 'exit' || plan.presence === 'rise' || plan.presence === 'replace') {
      clones.exit = inertClone(shell);
      // The snapshot keeps the silhouette it had at this instant.
      if (rules.exitClip) rules.exitClip.clipPath = rules.clip?.clipPath ?? '';
      if (rules.exitBg) rules.exitBg.borderRadius = rules.bg?.borderRadius ?? '';
      if (rules.exitBadge) { rules.exitBadge.opacity = rules.badge?.opacity ?? ''; rules.exitBadge.transform = rules.badge?.transform ?? ''; }
      if (rules.exit) rules.exit.width = px(layout.width);
    }
    const leaving = bodyElement();
    if (plan.slide && leaving) {
      // Only the body slides out; the heading blur-swaps in place (plan.header).
      clones.slide = inertClone(leaving);
      slideTop = leaving.offsetTop;
      if (rules.slideOut) rules.slideOut.width = px(layout.width);
    }
    if (plan.morph === 'close') {
      const chrome = inertClone(clip);
      // The live header stays on top; only body, close and indicator fade out.
      chrome.querySelector('.cloudlet-header')?.classList.add('cloudlet-ghost');
      clones.chrome = chrome;
      if (rules.chromeOut) rules.chromeOut.width = px(layout.width);
    }
    const head = heading();
    if (plan.header && head) clones.header = inertClone(head);
    const body = bodyElement();
    // Rapid updates (progress text every 150 ms) must not restart the crossfade: within
    // `bodyQuiet` of the previous update the new text lands in place.
    const now = motion?.now() ?? 0;
    const rapid = plan.body && now - lastBodyUpdate < (motion?.constants.bodyQuiet ?? 0);
    if (plan.body) lastBodyUpdate = now;
    if (plan.body && !plan.slide && body && !rapid && !motion?.swapping('body')) {
      clones.body = inertClone(body);
      if (rules.bodyOut) rules.bodyOut.top = px(body.offsetTop);
    }
    const badge = shell.querySelector(':scope > .cloudlet-badge > .cloudlet-badge-value');
    if (plan.badge && badge) clones.badge = inertClone(badge);
    const page = clip.querySelector(':scope > .cloudlet-indicator > .cloudlet-page > .cloudlet-page-value');
    if (plan.page && page) clones.page = inertClone(page);
    return clones;
  }
  function place(layer: Layer, clone: Element) {
    const shell = shellRef.current;
    const container = layer === 'exit' ? exitRef.current : layer === 'slide' ? slideOutRef.current
      : layer === 'chrome' ? chromeOutRef.current
        : layer === 'header' ? shell?.querySelector(':scope > .cloudlet-clip > .cloudlet-slide > .cloudlet-header > .cloudlet-heading-out')
          : layer === 'body' ? shell?.querySelector(':scope > .cloudlet-clip > .cloudlet-slide > .cloudlet-body-out')
            : layer === 'badge' ? shell?.querySelector(':scope > .cloudlet-badge > .cloudlet-badge-out')
              : shell?.querySelector(':scope > .cloudlet-clip > .cloudlet-indicator > .cloudlet-page > .cloudlet-page-out');
    if (!container) return null;
    // Set the native attribute without relying on React 19's inert prop support.
    container.setAttribute('inert', '');
    container.replaceChildren(clone);
    return container;
  }
  function animate(previous: ShellView, next: ShellView, pending: Pending | null) {
    if (!motion) return;
    const plan = pending?.plan ?? planShell(previous, next);
    // Before any write of this commit: the writer must know which bar it owns.
    syncProgress(next);
    const containers: Partial<Record<Layer, Element | null>> = {};
    for (const [layer, clone] of Object.entries(pending?.clones ?? {}) as [Layer, Element][]) containers[layer] = place(layer, clone);
    const done = (layer: Layer) => () => clear(containers[layer]);
    const tailsDone = () => { if (heldTails) { heldTails = 0; owner.forceUpdate(); } };
    const exitDone = () => clear(exitRef.current);
    if (plan.presence === 'enter') shapeMode = 'instant';
    else if (plan.morph === 'open') shapeMode = 'open';
    measure();
    const from = pending?.heading;
    const to = from && plan.morph !== 'none' ? heading()?.getBoundingClientRect() : null;
    // Both rectangles are viewport pixels; the shift is written in the shell's CSS pixels.
    const zoom = from && to ? cssZoom(shellRef.current) : 1;
    if (from && to) motion.shiftHeading((from.left - to.left) / zoom, (from.top - to.top) / zoom, plan.morph === 'open' ? 'open' : 'close');
    const edge = edgeSign();
    const flung = fling && previous.presented?.handle === fling.handle && !next.stack.includes(fling.handle) ? fling : undefined;
    if (fling && !next.stack.includes(fling.handle)) fling = null;
    if (plan.presence === 'exit' || plan.presence === 'rise' || plan.presence === 'replace') {
      if (containers.exit) motion.exit(edge, exitDone, flung);
      else if (flung) motion.release('dragX', 0);
      if (plan.presence === 'exit') motion.hide();
    }
    // An arrival keeps the shell: the title blur-swaps and the width springs to the new text.
    if (plan.presence === 'enter' || plan.presence === 'replace') {
      motion.enter(edge, reveal('presence'));
      if (plan.presence === 'enter') {
        motion.setTails(next.depth, 'settle', 0, tailsDone);
        if (next.open) motion.open(); else motion.setBadge(next.badge);
      }
    }
    if (plan.presence === 'rise') {
      motion.rise(-edge * tokens.tailOffset, tokens.tailScale, reveal('presence'));
      motion.swap('header', reveal('header'), true);
    }
    if (plan.tails === 'arrival' || plan.tails === 'rise' || plan.tails === 'settle') {
      if (next.depth < previous.depth) heldTails = Math.max(heldTails, previous.depth);
      motion.setTails(next.depth, plan.tails, previous.depth, tailsDone);
    }
    if (plan.morph === 'open') {
      heldTails = Math.max(heldTails, previous.depth);
      motion.open(tailsDone);
    } else if (plan.morph === 'close') motion.collapse(next.depth, next.badge, { chrome: done('chrome'), tails: tailsDone });
    // Bottom edge: a snapshot keeps its distance to the anchored bottom while the layout height changes.
    const offset = bottomEdge() && pending ? layout.height - pending.height : 0;
    if (rules.slideOut) rules.slideOut.top = px(offset + slideTop);
    if (rules.chromeOut && containers.chrome) rules.chromeOut.top = px(offset);
    if (plan.slide) {
      const finished = reveal('slide');
      // The plan is logical (+1 towards older records); older records lie to the left in RTL.
      motion.slide(rtl ? -plan.slide as 1 | -1 : plan.slide, layout.width, () => { clear(containers.slide); finished(); });
    }
    if (containers.header) {
      const finished = reveal('header');
      motion.swap('header', () => { clear(containers.header); finished(); });
    }
    if (containers.body) motion.swap('body', done('body'));
    if (containers.badge) motion.swap('badge', done('badge'));
    if (containers.page) motion.swap('page', done('page'));
    if (!next.open && previous.presented && next.presented && plan.morph === 'none') motion.setBadge(next.badge);
    // Terminal updates of the same record re-pend its presentation before the swap hides it.
    const presentation = bridge.getSnapshot().presentation;
    if (plan.begin && plan.header && next.presented && presentation?.token && presentation.readable
      && presentation.handle === next.presented.handle) bridge.beginPresentation(lease, next.presented.handle, presentation.token);
  }
  function syncProgress(next: ShellView) {
    const presented = next.presented;
    // The ring lives around the shared status icon: in the pill and in the Island.
    const progress = presented?.content.progress;
    const fill = heading()?.querySelector<SVGCircleElement>(':scope > .cloudlet-icon > .cloudlet-ring > .cloudlet-progress-fill') ?? null;
    const determinate = progress?.kind === 'determinate';
    // A new ring, record or determinate phase starts at its value; later values tween.
    const appeared = fill !== progressFill || presented?.handle !== progressHandle || !progressActive;
    progressFill = fill;
    progressHandle = presented?.handle ?? null;
    progressActive = determinate && !!fill;
    motion?.setProgress(determinate ? progress.value : null, appeared);
  }
  function setPeek(next: typeof peek) {
    if (peek?.handle === next?.handle && peek?.side === next?.side) return;
    peek = next;
    owner.forceUpdate();
  }
  /** Stack: the pill follows the finger; a release past the threshold dismisses it (`reason: 'swipe'`). */
  function dismissSession(handle: NotificationHandle): SwipeSession {
    return {
      move: offset => motion?.drag('dragX', offset),
      end: (offset, velocity) => {
        const decision = decideRelease(offset, velocity, layout.width, { negative: true, positive: true });
        if (decision) {
          fling = { handle, direction: decision, distance: layout.width, velocity: velocity * 1000 };
          if (bridge.dismiss(lease, handle, 'swipe').status === 'applied') return;
          fling = null;
        }
        motion?.release('dragX', velocity * 1000);
      },
      cancel: () => motion?.release('dragX', 0),
    };
  }
  /** Physical neighbour of a record: side +1 is to the right, where older records lie in LTR. */
  function neighbour(handle: NotificationHandle, side: 1 | -1): NotificationHandle | null {
    const stack = owner.props.snapshot.stack;
    const index = stack.indexOf(handle);
    return index < 0 ? null : stack[index + side * (rtl ? -1 : 1)] ?? null;
  }
  /**
   * Island: the content follows the finger inside the fixed shell with the inert
   * neighbour beside it; without a neighbour the edge resists. A release towards a
   * neighbour navigates and the slide continues from the release point and velocity.
   */
  function navigateSession(handle: NotificationHandle): SwipeSession {
    const follow = (offset: number) => {
      const side = offset < 0 ? 1 : -1;
      const target = offset ? neighbour(handle, side) : null;
      setPeek(target ? { handle: target, side } : null);
      return target ? Math.max(-layout.width, Math.min(layout.width, offset)) : rubberBand(offset, layout.width);
    };
    const settle = (velocity: number) => motion?.release('slide', velocity, () => setPeek(null));
    return {
      move: offset => motion?.drag('slide', follow(offset)),
      end: (offset, velocity) => {
        const decision = decideRelease(offset, velocity, layout.width,
          { negative: !!neighbour(handle, 1), positive: !!neighbour(handle, -1) });
        const target = decision ? neighbour(handle, decision < 0 ? 1 : -1) : null;
        if (target) {
          const shown = peek;
          // The commit replaces the preview by the live slide at the same place.
          peek = null;
          motion?.fling('slide', velocity * 1000);
          if (bridge.navigate(lease, target).status === 'applied') return;
          peek = shown;
        }
        settle(peek ? velocity * 1000 : 0);
      },
      cancel: () => settle(0),
    };
  }
  /** Island header: a vertical swipe towards the screen edge collapses to the stack (not a dismiss). */
  function collapseSession(): SwipeSession {
    const toward = bottomEdge() ? 1 : -1;
    // Towards the edge the Island stretches softly; away from it the resistance is strong.
    const resist = (offset: number) => rubberBand(offset, offset * toward > 0 ? layout.height : MOTION.swipe.resist);
    return {
      move: offset => motion?.drag('dragY', resist(offset)),
      end: (offset, velocity) => {
        motion?.release('dragY', 0);
        // The edge is a short reach away (gutter + safe area): `edge` px also commits.
        const reach = Math.min(layout.height, MOTION.swipe.edge / MOTION.swipe.distance);
        if (decideRelease(offset, velocity, reach, { negative: toward < 0, positive: toward > 0 })) bridge.collapseIsland(lease);
      },
      cancel: () => motion?.release('dragY', 0),
    };
  }
  /** Which swipes a pointerdown or a wheel stream may start; reduced motion turns swipes off. */
  function beginSwipe(target: Element, input: 'pointer' | 'wheel'): SwipeCandidate | null {
    const shell = shellRef.current;
    const clip = clipRef.current;
    const { presented, open } = shellView(owner.props.snapshot);
    if (reduced || !motion || !measurable || !shell || !clip || !presented || !shell.contains(target)) return null;
    let x: boolean;
    let y = false;
    if (!open) x = input === 'pointer' && !!target.closest('[data-cloudlet-pill]');
    else {
      x = clip.contains(target);
      y = x && input === 'pointer' && !!target.closest('.cloudlet-clip > .cloudlet-slide > .cloudlet-header');
    }
    if (!x && !y) return null;
    const { handle } = presented;
    // Hold the record from the first contact: TTL, attention and the target cannot change under the finger.
    if (bridge.setPause(lease, { scope: 'notification', handle, reason: 'gesture', active: true }).status === 'rejected') return null;
    gestureTarget = { handle, open };
    let released = false;
    return {
      x, y,
      start: axis => !open ? dismissSession(handle) : axis === 'x' ? navigateSession(handle) : collapseSession(),
      release() {
        if (released) return;
        released = true;
        gestureTarget = null;
        bridge.setPause(lease, { scope: 'notification', handle, reason: 'gesture', active: false });
      },
    };
  }
  /** A wheel stream over the open Island never reaches the browser's back/forward swipe. */
  function claimsWheel(target: Element): boolean {
    const shell = shellRef.current;
    return !!shell && shellView(owner.props.snapshot).open && shell.contains(target);
  }
  /** Pre-mutation pictures for the guide: the shell it grows out of, the texts a new step changes. */
  function takeGuideSnapshots(previous: HostProps): GuidePending {
    const before = previous.guide?.content ?? null;
    const after = owner.props.guide?.content ?? null;
    const empty: GuidePending = { from: null, swaps: {}, changed: [] };
    if (!after) return empty;
    if (guideState !== 'shown') {
      const shell = shellRef.current;
      const clip = clipRef.current;
      const shown = shellView(previous.snapshot);
      // The shell is on screen: the guide grows out of its silhouette as it is at this instant.
      if (!motion || !shell || !clip || !measurable || previous.guide || !shown.presented || shell.hidden) return empty;
      return { ...empty, from: { geometry: motion.geometry(), clone: inertClone(clip), width: layout.width, height: layout.height, depth: shown.depth } };
    }
    if (!before || before === after) return empty;
    const clip = guideClip();
    const changed = (Object.keys(guideSwaps) as GuideText[]).filter(text => before[text] !== after[text]);
    const swaps: GuidePending['swaps'] = {};
    for (const text of changed) {
      const node = clip?.querySelector<HTMLElement>(`.cloudlet-guide-${text}`);
      if (node && before[text]) swaps[text] = { clone: inertClone(node), rect: node.getBoundingClientRect(), width: node.offsetWidth };
    }
    return { from: null, swaps, changed };
  }
  function ensureGuideMotion(): ShellMotion | null {
    if (!guideMotion && mounted && view) {
      guideMotion = createShellMotion({
        now: () => view.performance.now(), requestFrame: callback => view.requestAnimationFrame(callback),
        cancelFrame: id => view.cancelAnimationFrame(id), write: writeGuide, reducedMotion: reduced,
        timeScale: owner.props.options.motion?.timeScale, constants,
      });
    }
    return guideMotion;
  }
  const releaseTails = () => { if (heldTails) { heldTails = 0; owner.forceUpdate(); } };
  /**
   * A guide takes the Island: out of the pill (its silhouette and a fading picture of its content),
   * out of a dot when the stack is empty, or back from where a leaving guide is, at its speed.
   */
  function arrive(from: GuidePending['from']) {
    const shape = ensureGuideMotion();
    if (!shape || !motion) return;
    const returning = guideState === 'leaving';
    departure++;
    handoff = null;
    releaseHandoff?.(); releaseHandoff = null;
    shellRef.current?.removeAttribute('inert');
    if (rules.guide) rules.guide.width = '';
    guideState = 'shown';
    const out = guideClip()?.querySelector(':scope > .cloudlet-guide-out');
    if (!returning) {
      out?.replaceChildren();
      if (from) {
        shape.show();
        if (out) {
          out.replaceChildren(from.clone);
          // The picture keeps the shell's layout box; its silhouette lands where the guide's starts.
          if (rules.guideOut) rules.guideOut.width = px(from.width);
        }
        // Tails retract under the growing guide.
        heldTails = Math.max(heldTails, Math.min(2, from.depth));
        motion.open(releaseTails);
      } else shape.hide();
    }
    // The shell's sampler writes the host's flight; it starts writing once it has a shape.
    if (!shellShaped) { shellShaped = true; motion.setShape({ width: 0, height: 0, radius: 0 }, 'instant'); }
    shape.fade(1);
    shape.content(true, () => out?.replaceChildren());
    measureGuide('open', returning ? undefined : from?.geometry ?? DOT);
    if (from && rules.guideOut) {
      rules.guideOut.left = px((guideLayout.width - from.width) * anchor());
      rules.guideOut.top = px(bottomEdge() ? guideLayout.height - from.height : 0);
    }
  }
  /**
   * The guide gives the Island back: its shape morphs into the shell's (the pill, or the Island the
   * attention queue opens) and the shell fades in over it, or, with nothing in the stack, it shrinks
   * into a dot and fades. Runs again on every commit while it leaves, so a notification that arrives
   * meanwhile turns a shrink into a handoff.
   */
  function depart() {
    const shape = guideMotion;
    if (!shape || !motion) { finishDeparture(); return; }
    if (guideState !== 'leaving') {
      guideState = 'leaving';
      departure++;
      handoff = 'morph';
      releaseHandoff = reveal('handoff');
      // Out of the flow (styles.css, `data-leaving`): the box keeps its width while the shell lays out under it.
      if (rules.guide) rules.guide.width = px(guideLayout.width);
      shape.content(false);
      shape.setBadge(false);
    }
    const id = departure;
    const presented = shellView(owner.props.snapshot).presented;
    if (presented && measurable) {
      if (handoff === 'morph') {
        motion.hide();
        // Invisible until it takes over: no press reaches it.
        shellRef.current?.setAttribute('inert', '');
      }
      shape.fade(1);
      shape.setShape({ width: layout.width, height: layout.height, radius: shellRadius }, 'close', () => {
        if (id !== departure || handoff !== 'morph') return;
        handoff = 'appear';
        shellRef.current?.removeAttribute('inert');
        motion?.fade(1, () => { if (id === departure) finishDeparture(); });
      });
    } else {
      handoff = 'morph';
      shape.setShape(DOT, 'close');
      shape.fade(0, () => { if (id === departure) finishDeparture(); });
    }
  }
  function finishDeparture() {
    if (guideState !== 'leaving' && lastGuide === null) return;
    guideState = 'none';
    handoff = null;
    departure++;
    lastGuide = null;
    pulseSince = null;
    shellRef.current?.removeAttribute('inert');
    if (rules.guide) rules.guide.width = '';
    releaseHandoff?.(); releaseHandoff = null;
    const current = shellView(owner.props.snapshot);
    if (current.presented && motion) {
      motion.show();
      if (!current.open) {
        // The tails come back out from under the pill.
        motion.setTails(current.depth, 'arrival', 0, releaseTails);
        motion.setBadge(current.badge);
      }
    }
    if (mounted) owner.forceUpdate();
  }
  /** After a commit: arrival, a new step (blur swaps, the shape to the new size), departure, the badge and the pulse. */
  function syncGuide(previous: HostProps | null, pending: GuidePending | null) {
    const guide = owner.props.guide;
    if (guide) {
      if (guideState !== 'shown') arrive(pending?.from ?? null);
      else if (pending?.changed.length && guideMotion) {
        const clip = guideClip();
        const box = clip?.getBoundingClientRect();
        const zoom = cssZoom(clip);
        for (const text of pending.changed) {
          const layer = guideSwaps[text];
          const picture = pending.swaps[text];
          const container = clip?.querySelector(`:scope > .cloudlet-guide-${text}-out`);
          const rule = rules[text === 'title' ? 'guideTitleOut' : text === 'counter' ? 'guideCounterOut' : 'guideBodyOut'];
          if (picture && container) {
            container.replaceChildren(picture.clone);
            // Where the text was on screen, in the new box: a centred box that grows moves its start.
            if (rule && box) { rule.top = px((picture.rect.top - box.top) / zoom); rule.left = px((picture.rect.left - box.left) / zoom); rule.width = px(picture.width); }
          }
          guideMotion.swap(layer, () => container?.replaceChildren(), !picture);
        }
      }
      if (guideState === 'shown') guideMotion?.setBadge(shellView(owner.props.snapshot).count > 0);
    } else if (previous?.guide || guideState === 'leaving') depart();
    // Drawn by a render that never showed (or a host without motion): nothing to shrink.
    else if (lastGuide) finishDeparture();
    syncPulse();
    guideElement?.toggleAttribute('inert', guideState === 'leaving');
    syncGuideFocus();
    speakGuide();
  }
  /** The app's focus request (`show(…, { focus: true })`), and focus a new step removed or disabled. */
  function syncGuideFocus() {
    const before = guideFocusedBefore;
    guideFocusedBefore = null;
    if (guideState !== 'shown' || !owner.props.guide) return;
    if (owner.props.channel.takeFocus()) {
      rememberGuideReturn(doc.activeElement);
      enterGuide();
      return;
    }
    const active = doc.activeElement;
    if (before && (!active || active === doc.body || active === rootRef.current || (active === before && before.matches(':disabled')))) enterGuide();
  }
  /** A step that arrives or changes its title, counter or body is read in the polite region. */
  function speakGuide() {
    const content = guideState === 'shown' ? owner.props.guide?.content : null;
    if (!content) { guideSpoken = null; return; }
    const text = [content.title, content.counter, content.body].filter(value => !!value?.trim()).join('. ');
    if (text === guideSpoken) return;
    guideSpoken = text;
    if (text) announcer.say(text);
  }
  /** A wait that ends eases the counter back from the phase its pulse is in, instead of snapping to full. */
  function syncPulse() {
    const value = guideElement?.querySelector<HTMLElement>('.cloudlet-guide-header > .cloudlet-guide-counter > .cloudlet-guide-counter-value');
    const waiting = guideState === 'shown' && owner.props.guide?.content.pending === true;
    if (waiting) {
      if (pulseSince === null && value && view?.getComputedStyle(value).animationName === 'cloudlet-guide-pulse') pulseSince = view.performance.now();
      return;
    }
    const since = pulseSince;
    pulseSince = null;
    if (since === null || !value || !view || typeof value.animate !== 'function') return;
    const opacity = pulseOpacity(view.performance.now() - since);
    if (opacity > 0.98) return;
    value.animate({ opacity: [opacity, 1] }, { duration: (PULSE.settle * (1 - opacity)) / (1 - PULSE.low), easing: 'ease-out' });
  }
  function componentDidMount() {
    const root = rootRef.current;
    const shell = shellRef.current;
    if (!root || !view || !shell) return;
    mounted = true;
    const sheet = styleRef.current?.sheet;
    const instance = `[data-cloudlet-instance="${owner.props.snapshot.controller}"]`;
    if (sheet) {
      for (const [name, path] of Object.entries(rulePaths) as [Rule, string][]) {
        const index = sheet.insertRule(`${instance}${path} {}`, sheet.cssRules.length);
        rules[name] = (sheet.cssRules[index] as CSSStyleRule).style;
      }
    }
    for (const container of [exitRef.current, slideOutRef.current, chromeOutRef.current]) container?.setAttribute('inert', '');
    announcer.mount(root);
    swipe = createSwipe(root, { begin: beginSwipe, claimsWheel, now: () => view.performance.now() });
    const media = view.matchMedia?.('(prefers-reduced-motion: reduce)');
    // The app's setting can only add calm: the system, the prop or `data-reduced-motion` on any
    // ancestor (by presence, as the registry components read it). The search starts at the parent,
    // so the host's own output attribute never feeds back.
    let fromAncestor = !!root.parentElement?.closest('[data-reduced-motion]');
    const resolveReduced = () => (media?.matches ?? false) || owner.props.options.reducedMotion === true || fromAncestor;
    reduced = resolveReduced();
    root.dataset.reducedMotion = String(reduced);
    motion = createShellMotion({
      now: () => view.performance.now(), requestFrame: callback => view.requestAnimationFrame(callback),
      cancelFrame: id => view.cancelAnimationFrame(id), write, reducedMotion: reduced,
      timeScale: owner.props.options.motion?.timeScale, constants,
    });
    const preference = () => {
      const next = resolveReduced();
      if (next === reduced) return;
      reduced = next;
      root.dataset.reducedMotion = String(reduced);
      if (reduced) swipe?.cancel();
      motion?.setReducedMotion(reduced);
      guideMotion?.setReducedMotion(reduced);
    };
    syncReduced = preference;
    // Only the ancestor chain, only this attribute: the host's own attribute is not observed.
    const ancestors = view.MutationObserver ? new view.MutationObserver(() => {
      fromAncestor = !!root.parentElement?.closest('[data-reduced-motion]');
      preference();
    }) : null;
    for (let node = root.parentElement; node && ancestors; node = node.parentElement) {
      ancestors.observe(node, { attributes: true, attributeFilter: ['data-reduced-motion'] });
    }
    // `auto` follows the same breakpoint as the stylesheet: re-render when it flips.
    const wide = view.matchMedia?.('(min-width: 48rem)');
    // `data-resolved-theme` follows the system scheme while the theme is `system`.
    const scheme = view.matchMedia?.('(prefers-color-scheme: dark)');
    const followScheme = () => { if ((owner.props.options.theme ?? 'system') === 'system') owner.forceUpdate(); };
    const placement = () => { if ((owner.props.options.position ?? 'auto') === 'auto') { swipe?.cancel(); owner.forceUpdate(); } };
    const visibility = () => pause('document-hidden', doc.visibilityState === 'hidden');
    // A pointer press outside the open Island collapses it to the stack.
    const outside = (event: Event) => {
      const snapshot = bridge.getSnapshot();
      // Unsent text holds the Island open; Escape and the pill's own controls still collapse it.
      const draft = snapshot.notifications.some(item => item.handle === snapshot.island.current && item.draft);
      if (snapshot.island.open && !draft && event.target instanceof view.Node && !root.contains(event.target)) bridge.collapseIsland(lease);
    };
    // No mouseout reaches the host when the hovered card is removed or hidden under a still pointer
    // (React then never sees the leave): the next pointer over anything outside releases the pause.
    const hoverOutside = (event: Event) => {
      if (hovering && !(event.target instanceof view.Node && root.contains(event.target))) hover(false);
    };
    const listeners: [EventTarget, string, EventListener, boolean?][] = [
      [doc, 'visibilitychange', visibility],
      [doc, 'pointerdown', outside, true],
      [doc, 'pointerover', hoverOutside, true],
      [doc, 'keydown', onPageKey as EventListener],
      [view, 'focus', () => pause('window-blur', false)],
      [view, 'blur', () => pause('window-blur', true)],
      [view, 'resize', relayout],
    ];
    if (media) listeners.push([media, 'change', preference]);
    if (wide) listeners.push([wide, 'change', placement]);
    if (scheme) listeners.push([scheme, 'change', followScheme]);
    if (view.visualViewport) listeners.push([view.visualViewport, 'resize', relayout], [view.visualViewport, 'scroll', measureViewport]);
    for (const [target, type, listener, capture] of listeners) target.addEventListener(type, listener, capture);
    cleanup = () => {
      for (const [target, type, listener, capture] of listeners) target.removeEventListener(type, listener, capture);
      ancestors?.disconnect();
      syncReduced = null;
    };
    // Measure HTML only: the clip's layout box never depends on animated values.
    observer = view.ResizeObserver ? new view.ResizeObserver(() => { measure(); acknowledgePresentation(); reportGuide(); }) : null;
    if (clipRef.current) observer?.observe(clipRef.current);
    if (guideElement) observer?.observe(guideElement);
    observer?.observe(root);
    visibility();
    pause('window-blur', !doc.hasFocus());
    syncFocus(doc.activeElement);
    measureViewport();
    reportFormatterErrors();
    animate(emptyView, shellView(owner.props.snapshot), null);
    syncGuide(null, null);
    acknowledgePresentation();
    commitFocusRequest();
    reportGuide();
  }
  function getSnapshotBeforeUpdate(previous: HostProps): Pending | null {
    const before = shellView(previous.snapshot);
    const after = shellView(owner.props.snapshot);
    const plan = planShell(before, after);
    const pending = { plan, clones: takeSnapshots(plan), heading: plan.morph !== 'none' && measurable ? heading()?.getBoundingClientRect() ?? null : null,
      height: layout.height, place: moves() ? (guideState !== 'none' ? guideElement : stackRef.current)?.getBoundingClientRect() ?? null : null,
      guide: takeGuideSnapshots(previous) };
    // The guide gives the Island back: the shell is placed at once and the guide's shape morphs into it.
    if (previous.guide && !owner.props.guide) shellAtOnce = true;
    const focused = doc.activeElement;
    const inGuide = !!focused && !!guideElement?.contains(focused);
    guideFocusedBefore = inGuide && owner.props.guide && view && focused instanceof view.HTMLElement ? focused : null;
    if (inGuide && previous.guide && !owner.props.guide) {
      // Focus in a guide that leaves goes back to where it came from, not to the Toaster's anchor.
      focusedBefore = null;
      leaveGuide();
      guideHandback = doc.activeElement;
      return pending;
    }
    const navigation = navigating;
    navigating = null;
    focusedBefore = null;
    // Navigation keeps browser focus semantics: never redirect focus after a followed link.
    if (navigation && previous.snapshot.notifications.some(item => item.handle === navigation)
      && !owner.props.snapshot.notifications.some(item => item.handle === navigation)) return pending;
    const root = rootRef.current;
    const active = doc.activeElement;
    if (!root || !view || !(active instanceof view.HTMLElement) || active === root || !root.contains(active)
      // `clearAll` turning false removes the clear button without a snapshot change.
      || (structure(previous.snapshot) === structure(owner.props.snapshot) && clearable(previous) === clearable(owner.props))) return pending;
    // The commit may remove or hide the focused branch: park focus on the stable anchor
    // (or outside after the last record) before React mutates the DOM.
    focusedBefore = active;
    const next = owner.props.snapshot;
    restoreAfterCommit = !next.notifications.length && !next.overflow.pending;
    if (!restoreAfterCommit || !restoreExternalFocus()) root.focus({ preventScroll: true });
    return pending;
  }
  function componentDidUpdate(previous: HostProps, _state: unknown, pending: Pending | null) {
    const before = focusedBefore;
    focusedBefore = null;
    if (guideHandback) {
      const target = guideHandback;
      guideHandback = null;
      // React may restore pre-commit focus onto the leaving, inert copy: leave it again.
      if (doc.activeElement !== target && !(view && target instanceof view.HTMLElement && restoreFocus(target))) restoreExternalFocus();
    }
    if (restoreAfterCommit) {
      restoreAfterCommit = false;
      // React may restore pre-commit focus; leave the empty region again.
      restoreExternalFocus();
    } else if (before && !restoreFocus(before)) {
      // A removed or hidden control hands focus to the Island title, then the pill, then overflow.
      const target = primaryFocus() ?? rootRef.current?.querySelector<HTMLElement>('[data-cloudlet-overflow]') ?? null;
      if (!restoreFocus(target)) rootRef.current?.focus({ preventScroll: true });
    }
    // The button left (collapse, the stack shrank, the prop): the next one starts unarmed.
    clearing.retain(() => clearable(owner.props));
    motion?.setTimeScale(owner.props.options.motion?.timeScale);
    guideMotion?.setTimeScale(owner.props.options.motion?.timeScale);
    syncConstants();
    syncReduced?.();
    // After the motion settings: a render that moves the stack and changes its `move` spring or reduced motion flies on the new ones.
    if (pending?.place) {
      // The guide's resting place first (the host is not yet flying): the flight's frames start from where it was.
      if (owner.props.guide && guideState === 'shown') measureGuide('close', undefined, false);
      move(pending.place);
    }
    // A swipe never continues on another record or state (arrival, programmatic dismiss, Escape).
    const next = shellView(owner.props.snapshot);
    if (gestureTarget && (gestureTarget.handle !== next.presented?.handle || gestureTarget.open !== next.open)) swipe?.cancel();
    if (peek && (!next.open || !next.stack.includes(peek.handle))) { swipe?.cancel(); setPeek(null); }
    if (previous.snapshot !== owner.props.snapshot) animate(shellView(previous.snapshot), next, pending);
    else measure();
    syncGuide(previous, pending?.guide ?? null);
    reportFormatterErrors();
    acknowledgePresentation();
    commitFocusRequest();
    // Focus moved by this lifecycle during commit emits no React focus events: reconcile the pause.
    syncFocus(doc.activeElement);
    reportGuide();
  }
  /** True before a commit that puts the visible stack on another edge or side (`position`, or `auto` crossing its breakpoint). */
  function moves(): boolean {
    const root = rootRef.current;
    if (!root || (guideState === 'none' && (!measurable || !shellView(owner.props.snapshot).presented))) return false;
    const { bottom, align } = placement(owner.props.options);
    return root.dataset.edge !== (bottom ? 'bottom' : 'top') || root.dataset.align !== align;
  }
  /**
   * FLIP of the whole host: the layout jump to the new edge is cancelled by a translate that springs
   * back to 0, interruptibly (a quick second change continues from where the stack is, at its speed).
   * Both rectangles include the running translate; under reduced motion the stack is there at once.
   */
  function move(from: DOMRect) {
    const to = (guideState !== 'none' ? guideElement : stackRef.current)?.getBoundingClientRect();
    if (!to || !motion) return;
    // A finger never keeps dragging a stack that flies away.
    swipe?.cancel();
    const zoom = cssZoom(rootRef.current);
    motion.move((from.left - to.left) / zoom, (from.top - to.top) / zoom);
  }
  function componentWillUnmount() {
    owner.props.channel.setFrame(null);
    swipe?.dispose(); swipe = null;
    peek = null; fling = null;
    clearing.dispose();
    announcer.dispose();
    mounted = false;
    cleanup?.(); cleanup = null;
    observer?.disconnect(); observer = null;
    motion?.dispose(); motion = null;
    guideMotion?.dispose(); guideMotion = null;
    guideState = 'none'; lastGuide = null; departure++;
    revealing.clear();
    const sheet = styleRef.current?.sheet;
    if (sheet) while (sheet.cssRules.length) sheet.deleteRule(0);
    rules = {};
    for (const container of [exitRef.current, slideOutRef.current, chromeOutRef.current]) clear(container);
    progressFill = null;
    const active = doc.activeElement;
    if (rootRef.current?.contains(active) && !restoreExternalFocus()) {
      // There is no surviving internal anchor when the entire host is removed.
      (active as HTMLElement | null)?.blur();
    }
  }
  /** Where `position` puts the stack: `auto` is the bottom edge below 48rem, as the stylesheet. */
  function placement(options: ToasterProps) {
    const position = options.position ?? 'auto';
    const named = String(position);
    const bottom = named.startsWith('bottom-') || (position === 'auto' && view?.matchMedia?.('(min-width: 48rem)').matches === false);
    const align = named.endsWith('-left') ? 'left' : named.endsWith('-right') ? 'right' : 'center';
    return { position, bottom, align };
  }
  const clearable = (props: HostProps) => props.options.clearAll !== false && shellView(props.snapshot).open && props.snapshot.stack.length > 1;
  const navigate = (handle: NotificationHandle) => {
    navigating = handle;
    if (bridge.dismiss(lease, handle, 'navigation').status !== 'applied') navigating = null;
  };
  function onIslandKey(event: ReactKeyboardEvent, stack: readonly NotificationHandle[], index: number, rtl: boolean) {
    if (event.defaultPrevented) return;
    let next: number | null = null;
    // An IME composition owns Escape and the arrows until it ends.
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      bridge.collapseIsland(lease);
      return;
    }
    // The arrows, Home and End move the caret inside a form field.
    if ((event.target as Element).closest('input, textarea')) return;
    // A focused scrolling body keeps Home/End for its own scroll.
    if ((event.key === 'Home' || event.key === 'End') && event.target === bodyElement() && bodyElement()?.tabIndex === 0) return;
    if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = stack.length - 1;
    else if (event.key === 'ArrowRight') next = index + (rtl ? -1 : 1);
    else if (event.key === 'ArrowLeft') next = index + (rtl ? 1 : -1);
    const handle = next === null ? undefined : stack[next];
    if (!handle) return;
    event.preventDefault();
    bridge.navigate(lease, handle);
  }
  /** An app callback of the guide; a throw is reported, never thrown into React's event handling. */
  function callGuide(source: 'onAction' | 'onDismiss', callback: () => void) {
    try { callback(); } catch (error) {
      bridge.reportDiagnostic(lease, { code: 'callback-error', source: `useIslandGuide.${source}`, message: `useIslandGuide ${source} failed`, error });
    }
  }
  /** Escape asks to leave the guide; the arrows press its `back` and `next` buttons, mirrored in RTL. */
  function onGuideKey(event: ReactKeyboardEvent, rtl: boolean) {
    if (event.defaultPrevented || event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
    const content = owner.props.guide?.content;
    if (!content) return;
    if (event.key === 'Escape') {
      const onDismiss = content.onDismiss;
      if (!onDismiss) return;
      event.preventDefault();
      callGuide('onDismiss', onDismiss);
      return;
    }
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    const role = (event.key === 'ArrowRight') !== rtl ? 'next' : 'back';
    const action = content.actions.find(item => item.role === role);
    if (!action) return;
    event.preventDefault();
    const onAction = content.onAction;
    if (action.disabled !== true && onAction) callGuide('onAction', () => onAction(action.id));
  }
  function render() {
    const { snapshot, options } = owner.props;
    const live = owner.props.guide?.content ?? null;
    if (live) lastGuide = live;
    // A guide that left stays drawn, inert, until its shape is gone into the stack or a dot.
    const guide = live ?? lastGuide;
    const leaving = !live && !!guide;
    const labels = { ...defaultLabels, ...options.labels };
    const instance = snapshot.controller ?? 'cloudlet';
    const dir = options.dir ?? (doc.documentElement.dir === 'rtl' ? 'rtl' : 'ltr');
    const theme = options.theme ?? 'system';
    rtl = dir === 'rtl';
    const islandId = `${instance}-island`;
    const current = shellView(snapshot);
    const { presented, open, total, index, missed } = current;
    if (current.badge) badgeCount = current.count;
    const preview = open && peek ? snapshot.notifications.find(item => item.handle === peek!.handle) : undefined;
    const { position, bottom, align } = placement(options);
    // Under a guide the stack has no tails (the guide stands in its place); those that were there retract.
    const tails = guide ? Math.min(2, heldTails) : Math.min(2, Math.max(current.depth, heldTails));
    if (current.count > 0) guideBadgeCount = current.count;
    const compact = !!guide && !guide.body && guide.actions.length === 0;
    const slot = presented ? slotRenderer(bridge, lease, presented.handle, rejectSlotFocus) : null;
    const page = format(labels.page, defaultLabels.page, index + 1, total);
    const confirm = format(labels.clearAllConfirm, defaultLabels.clearAllConfirm, total);
    const part = partClasses(options.classNames);
    const armed = clearing.armed() !== null;
    return <>
      {options.offsets && <OffsetStyles key={options.nonce ?? ''} instance={instance} offsets={options.offsets} nonce={options.nonce} />}
      <div ref={rootRef} className={part('host', 'cloudlet-host')} role="region" aria-label={labels.region} tabIndex={-1}
        data-cloudlet-focus-anchor="" data-cloudlet-instance={instance} data-theme={theme}
        data-resolved-theme={theme === 'system' ? view?.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light' : theme}
        data-position={position} data-edge={bottom ? 'bottom' : 'top'} data-align={align} data-state={open ? 'island' : 'stack'}
        data-island-reason={snapshot.island.reason ?? undefined} data-overflow={snapshot.overflow.pending} data-guide={live ? '' : undefined} dir={dir}
        onPointerDownCapture={event => { activation = (event.target as Element).closest('button'); }}
        onPointerCancelCapture={() => { activation = null; }}
        onKeyDownCapture={event => {
          if ((event.key === 'Enter' || event.key === ' ') && (event.target as Element).closest('button')) {
            repeating = event.repeat;
            if (event.repeat) event.preventDefault();
            else activation = (event.target as Element).closest('button');
          }
        }}
        onKeyUpCapture={() => { repeating = false; }}
        onClickCapture={event => {
          const target = (event.target as Element).closest('button');
          // A double click must not fire a one-shot action twice; close, the pill and the dots are
          // repeatable on purpose (each click dismisses or shows another record).
          // The clear button counts too: a double click must not arm and confirm it at once.
          const oneShot = !!target?.matches('[data-cloudlet-control="action"], [data-cloudlet-control="retry"], [data-cloudlet-control="cancel"], [data-cloudlet-control="clear"]');
          if (target && (repeating || (oneShot && event.detail > 1) || (activation && activation !== target))) { event.preventDefault(); event.stopPropagation(); }
          activation = null;
        }}
        onFocus={event => {
          rememberExternal(event.relatedTarget);
          if (guideElement?.contains(event.target as Node)) rememberGuideReturn(event.relatedTarget);
          // A rich slot capture handler can already have redirected this focus.
          syncFocus(doc.activeElement);
        }}
        onBlur={event => syncFocus(view && event.relatedTarget instanceof view.Element ? event.relatedTarget : null)}
        onMouseEnter={() => hover(true)}
        onMouseLeave={() => hover(false)}>
        <style ref={styleRef} nonce={options.nonce} data-cloudlet-motion="" />
        <div ref={stackRef} className={part('stack', 'cloudlet-stack')} data-empty={!presented}>
          {[1, 2].filter(tail => tail <= tails).map(tail => <div key={tail} className={part('tail', 'cloudlet-tail')} data-cloudlet-tail={tail} aria-hidden="true" />)}
          <div ref={shellRef} id={islandId} className={part('island', 'cloudlet-shell')} hidden={!presented || !!live} data-state={open ? 'island' : 'stack'}
            data-kind={presented?.kind}
            {...(open ? { role: 'region', 'aria-roledescription': labels.carousel, 'aria-label': labels.island, 'aria-describedby': `${islandId}-hint` } : {})}
            onKeyDown={open ? event => onIslandKey(event, snapshot.stack, index, dir === 'rtl') : undefined}>
            <svg ref={bgRef} className="cloudlet-bg" aria-hidden="true" focusable="false"><path ref={pathRef} /></svg>
            <div ref={clipRef} className="cloudlet-clip">
              <div ref={slideOutRef} className="cloudlet-slide-out" aria-hidden="true" />
              {presented && slot && <div className="cloudlet-slide" data-cloudlet-presented={presented.handle.generation}
                data-kind={presented.kind} data-current="true"
                {...(open ? { role: 'group', 'aria-roledescription': labels.slide, 'aria-label': page } : {})}>
                <div className={part('header', 'cloudlet-header')} aria-hidden={open ? undefined : 'true'}>
                  <Heading notification={presented} slot={slot} part={part} titleId={`${islandId}-title`} />
                  <div className="cloudlet-heading-out" aria-hidden="true" />
                </div>
                {open && <Body notification={presented} form={snapshot.forms.find(form => form.handle === presented.handle)} bridge={bridge}
                  lease={lease} labels={labels} navigate={navigate} slot={slot} part={part} titleId={`${islandId}-title`} />}
                <div className="cloudlet-body-out" aria-hidden="true" />
              </div>}
              {preview && <div ref={inertRef} className="cloudlet-peek" aria-hidden="true"><SlidePreview notification={preview} labels={labels} part={part} /></div>}
              {presented && open && closeButton(labels, part, () => bridge.dismiss(lease, presented.handle, 'close-button'))}
              {open && (total > 1 || missed > 0) && <div className={part('indicator', 'cloudlet-indicator')}>{total > 5
                ? <p className="cloudlet-page" aria-hidden="true"><span className="cloudlet-page-value">{page}</span><span className="cloudlet-page-out" /></p>
                : total > 1 && <div className="cloudlet-dots">{snapshot.stack.map((handle, position) =>
                  <button key={handle.generation} type="button" className="cloudlet-dot-button" aria-current={position === index ? 'true' : undefined}
                    aria-label={format(labels.page, defaultLabels.page, position + 1, total)} onClick={() => bridge.navigate(lease, handle)}>
                    <span className="cloudlet-dot" aria-hidden="true" />
                  </button>)}</div>}
                {clearable(owner.props) && <>
                  {/* Both labels share one cell, so the button keeps its width when it arms. */}
                  <button type="button" className={part('clear', 'cloudlet-clear')} data-cloudlet-control="clear" data-armed={armed}
                    onClick={event => clearing.press('clear', () => bridge.clearAll(lease), event.detail)} onBlur={() => clearing.disarm()}>
                    <span aria-hidden={armed || undefined}>{labels.clearAll}</span><span aria-hidden={!armed || undefined}>{confirm}</span>
                  </button>
                  <span role="status" className="cloudlet-live">{armed ? confirm : ''}</span>
                </>}
                {missed > 0 && <div className={part('overflow', 'cloudlet-overflow')}>
                  <p>{format(labels.overflowCount, defaultLabels.overflowCount, missed)}</p>
                  <button type="button" data-cloudlet-overflow="" onClick={() => bridge.acknowledgeOverflow(lease)}>{labels.acknowledgeOverflow}</button>
                </div>}</div>}
              {open && <span id={`${islandId}-hint`} className="cloudlet-live">{labels.collapse}</span>}
              <div ref={chromeOutRef} className="cloudlet-chrome-out" aria-hidden="true" />
            </div>
            {presented && !open && <button type="button" className={part('pill', 'cloudlet-pill')} data-cloudlet-pill=""
              aria-expanded="false" aria-controls={islandId} onClick={() => bridge.openIsland(lease, 'user')}
              aria-label={[format(labels.stackSummary, defaultLabels.stackSummary, presented.content.title, total, missed),
                ...(presented.draft ? [labels.draft] : [])].join(', ')} />}
            <span className={part('badge', 'cloudlet-badge')} aria-hidden="true"><span className="cloudlet-badge-value">{badgeCount}</span><span className="cloudlet-badge-out" /></span>
          </div>
          {/* A landmark named by the guide (its title without a label); F6 and focus requests land on it when it has no button. */}
          {guide && <div ref={guideRef} className={part('guide', 'cloudlet-guide')} role="region" tabIndex={-1}
            {...(guide.label ? { 'aria-label': guide.label } : { 'aria-labelledby': `${islandId}-guide-title` })}
            aria-busy={guide.pending ? 'true' : undefined}
            data-pending={guide.pending ? 'true' : undefined} data-compact={compact ? '' : undefined} data-leaving={leaving ? '' : undefined}
            onKeyDown={leaving ? undefined : event => onGuideKey(event, dir === 'rtl')}>
            <svg className="cloudlet-bg" aria-hidden="true" focusable="false"><path /></svg>
            <div className="cloudlet-guide-clip">
              {/* The pill the guide grew out of, fading; then each text's outgoing copy while a new step blur-swaps it. */}
              <div className="cloudlet-guide-out" aria-hidden="true" />
              <div className={part('guide-header', 'cloudlet-guide-header')}>
                <span className="cloudlet-guide-dot" aria-hidden="true" />
                <p id={`${islandId}-guide-title`} className={part('guide-title', 'cloudlet-guide-title')}>{guide.title}</p>
                {guide.counter ? <span className={part('guide-counter', 'cloudlet-guide-counter')}><span className="cloudlet-guide-counter-value">{guide.counter}</span></span> : null}
              </div>
              {guide.body ? <p className={part('guide-body', 'cloudlet-guide-body')}>{guide.body}</p> : null}
              {guide.actions.length > 0 && <div className={part('guide-actions', 'cloudlet-guide-actions')}>{guide.actions.map(action =>
                <button key={action.id} type="button" className={part('guide-action', 'cloudlet-guide-action')} data-variant={action.variant ?? 'default'}
                  data-cloudlet-control="guide-action" disabled={action.disabled === true}
                  onClick={() => { const onAction = owner.props.guide?.content.onAction; if (onAction) callGuide('onAction', () => onAction(action.id)); }}>
                  {action.label}
                </button>)}</div>}
              <div className="cloudlet-guide-title-out" aria-hidden="true" />
              <div className="cloudlet-guide-counter-out" aria-hidden="true" />
              <div className="cloudlet-guide-body-out" aria-hidden="true" />
            </div>
            {/* The notifications that wait in the stack (missed ones included). */}
            <span className={part('badge', 'cloudlet-badge cloudlet-guide-badge')} aria-hidden="true">{guideBadgeCount}</span>
          </div>}
          <div ref={exitRef} className="cloudlet-exit" aria-hidden="true" />
        </div>
      </div>
    </>;
  }
  return { componentDidMount, getSnapshotBeforeUpdate, componentDidUpdate, componentWillUnmount, render };
}

/** Changes that can remove or hide a focused control. */
function structure(snapshot: RendererSnapshot<ReactNode>): string {
  const presented = snapshot.notifications.find(item => item.location === 'current');
  return [snapshot.island.open, snapshot.guest !== null, snapshot.overflow.pending, snapshot.stack.map(handle => handle.generation).join(','),
    presented?.handle.generation, presented?.content.action?.kind, presented?.action.status, presented?.operation?.status,
    presented?.operation?.canRetry, presented?.operation?.canCancel].join('|');
}

/** Only these generated blocks use nonce. No style attribute or cssText is used. */
function OffsetStyles({ instance, offsets, nonce }: { instance: string; offsets: ToasterOffsets; nonce: string | undefined }) {
  const ref = useRef<HTMLStyleElement>(null);
  useLayoutEffect(() => {
    const sheet = ref.current?.sheet;
    if (!sheet) return;
    const index = sheet.insertRule(`[data-cloudlet-instance="${instance}"] {}`);
    const rule = sheet.cssRules[index] as CSSStyleRule;
    for (const group of ['gutter', 'obstruction'] as const) {
      for (const edge of ['top', 'right', 'bottom', 'left'] as const) {
        const value = offsets[group]?.[edge];
        if (typeof value === 'number' && Number.isFinite(value) && value >= 0) rule.style.setProperty(`--cloudlet-${group}-${edge}`, `${value}px`);
      }
    }
    return () => { sheet.deleteRule(index); };
  }, [instance, offsets]);
  return <style ref={ref} nonce={nonce} data-cloudlet-offsets={instance} />;
}
