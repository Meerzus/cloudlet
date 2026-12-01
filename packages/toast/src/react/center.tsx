import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { MouseEvent as ReactMouseEvent, ReactElement, ReactNode, RefObject } from 'react';
import { createPortal } from 'react-dom';
import type { NotificationCenterController, NotificationCenterEntry, NotificationCenterGroup } from '../contracts/center.js';
import type { CenterPort, FormDraft } from '../contracts/internal.js';
import type { NotificationHandle } from '../contracts/identity.js';
import type { NotificationKind } from '../contracts/notifications.js';
import { getCenterPort } from '../core/center.js';
import type { NotificationCenterLabels, NotificationCenterPart, NotificationCenterProps, UseNotificationCenterResult } from '../center-react.js';
import { content as announcementText, liveRegion } from './announcer.js';
import { Body, defaultLabels as toasterLabels, glyph, Heading, partClasses, slotRenderer } from './card.js';
import { appleEngine, BACKDROP_BLURS, BACKDROP_LAYERS, BACKDROP_SCROLL, CenterBackdropLayers, resolveBackdrop, resolveCenterBackdrop, useReducedTransparency, useScrollTint } from './center-backdrop.js';
import { attachCenterGestures } from './center-gestures.js';
import { useTwoStepClear } from './center-clear.js';
import type { TwoStepClear } from './center-clear.js';
import { cascadeDelay, createCenterMotion, LAG_CARDS, resolveCenterMotion, restClip, stackLook, stackVisual } from './center-motion.js';
import type { CenterMotion, StackBox } from './center-motion.js';
import { focusIfVisible } from './focus.js';
import { watchReducedMotion } from './reduced.js';
import type { PartClass } from './card.js';

// The notification center's panel and the hook for the app's button. The panel is a non-modal
// dialog portalled into `document.body`, beside the Toaster's host and on the same layer; its
// cards are the Island's card parts acting through the center's own port, always as the person.
// A closed center renders nothing once its drawer has left, and so do the server and the first
// client render.
//
// The drawer slides in from its edge and out on one interruptible position spring, the cards
// trailing each other; a card arriving in the open center grows in at the top, a cleared one leaves
// as an inert copy while the others move to their places. Every frame is written through the
// panel's own CSSOM rules, never a style attribute. A closing panel is inert and hidden from
// assistive technology at once; it leaves the document when its drawer has left.
//
// Two fingers or a finger towards the edge drag the drawer shut; away from the edge on a card they
// clear it (react/center-gestures.ts). The list scrolls natively.
//
// The list follows the center's groups: a group of two notifications or more is a stack that a
// click expands into its cards under a heading row, and "Show less" collapses again. Its cards
// spread out of the stack and gather back into it on the stack's springs, from where they are and
// as fast as they go, so a click mid-way turns them; the heading row and the button under the
// stack swap with a blur.
//
// A center has as many buttons as the app spreads the hook's props on. While it is open the panel
// owns Escape (focus in it, on one of its buttons or on the body) and a primary press outside it
// and its buttons closes it, letting the press through to the page. Focus goes to its heading when
// it opens; when it closes from inside, back to the button that opened it, else to what had focus
// before, else to its first button. A notification that arrives while it is open is spoken in its
// own polite live region.

type Center = NotificationCenterController<ReactNode>;

const kinds: Record<NotificationKind, string> = { success: 'Success', error: 'Error', info: 'Info', warning: 'Warning', loading: 'In progress' };
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** A card's time is redrawn this often while the center is open. */
const TICK = 30_000;
/** Arrivals are spoken together after this quiet window, as in the Toaster's announcer. */
const ANNOUNCE = 300;

const dates = new Map<string, Intl.DateTimeFormat>();
/** "Nov 23" in the document's language; an unknown language falls back to the default one. */
function shortDate(time: number, lang: string): string {
  let format = dates.get(lang);
  if (!format) {
    try { format = new Intl.DateTimeFormat(lang || undefined, { month: 'short', day: 'numeric' }); }
    catch { format = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' }); }
    dates.set(lang, format);
  }
  return format.format(time);
}
const relative = (lang: string) => (time: number, now: number) => {
  const age = Math.max(0, now - time);
  if (age < MINUTE) return 'now';
  if (age < HOUR) return `${Math.floor(age / MINUTE)}m`;
  if (age < DAY) return `${Math.floor(age / HOUR)}h`;
  if (age < 7 * DAY) return `${Math.floor(age / DAY)}d`;
  return shortDate(time, lang);
};

export const defaultCenterLabels: NotificationCenterLabels = {
  title: 'Notifications', close: 'Close notifications', clear: 'Clear notification', empty: 'No notifications',
  kind: kind => kinds[kind] ?? '', time: relative(''),
  retry: toasterLabels.retry, cancel: toasterLabels.cancel,
  group: key => key, more: (label, count) => `${label} · ${count} more`, stack: (label, count) => `${label}, ${count} notifications`,
  showLess: 'Show less',
  clearGroup: 'Clear', clearGroupConfirm: count => `Clear ${count}`, clearStack: label => `Clear ${label}`,
  clearAll: toasterLabels.clearAll, clearAllConfirm: toasterLabels.clearAllConfirm,
};

// The hook and the panel meet through the center: the panel's id for `aria-controls`, the center's
// buttons, and the one whose click opened it, for focus to come back to.
const panelIds = new WeakMap<object, string>();
let nextPanel = 0;
function panelId(center: Center): string {
  let id = panelIds.get(center);
  if (id === undefined) panelIds.set(center, id = `cloudlet-center-${++nextPanel}`);
  return id;
}
const buttons = new WeakMap<object, Set<HTMLElement>>();
const openers = new WeakMap<object, HTMLElement>();
/** The center's buttons: the elements a hook's ref holds. One that left the document is not a button. */
function centerButtons(center: Center): HTMLElement[] {
  return [...buttons.get(center) ?? []].filter(element => element.isConnected);
}
/** The same, in the document's order. */
function buttonsInOrder(center: Center): HTMLElement[] {
  return centerButtons(center).sort((a, b) => a.compareDocumentPosition(b) & a.DOCUMENT_POSITION_FOLLOWING ? -1 : 1);
}

/**
 * The ref and the click of one `useNotificationCenter(center)`. Every element the ref is given is a
 * button of the center until the ref lets it go, so the same props work on several buttons.
 *
 * React takes an element back by calling the ref with `null`, which does not say which element, and
 * a ref function of the app that changes at every render lets the button go and gives it back in
 * the same commit. So a `null` is settled once the commit is over: the elements that came back
 * stay; else the hook's only button goes, or all of them when as many `null`s came as it holds
 * buttons (the hook was given another center); short of that the one that left is told from the
 * others by having left the document. A ref of the app that never passes `null` on leaves its
 * element to that last rule alone.
 */
function connectButtons(center: Center) {
  const own = new Set<HTMLElement>();
  /** `null`s heard in this commit that no element has come back for. */
  let released = 0;
  let settling = false;
  const forget = (element: HTMLElement) => {
    own.delete(element);
    buttons.get(center)?.delete(element);
  };
  const settle = () => {
    settling = false;
    for (const element of [...own]) {
      if (element.isConnected) continue;
      forget(element);
      released -= 1;
    }
    if (released > 0 && released >= own.size) for (const element of [...own]) forget(element);
    released = 0;
  };
  const ref = (element: HTMLElement | null) => {
    if (!element) {
      released += 1;
      if (!settling) queueMicrotask(settle);
      settling = true;
      return;
    }
    let all = buttons.get(center);
    if (!all) buttons.set(center, all = new Set());
    // A button that is out of a live document has left for good: the center holds on to none.
    if (element.isConnected) for (const other of [...all]) if (!other.isConnected) all.delete(other);
    if (own.has(element)) released = Math.max(0, released - 1);
    own.add(element);
    all.add(element);
  };
  // React hands the click its event; a call without one is the hook's only button's.
  const onClick = (event?: { readonly currentTarget: EventTarget | null }) => {
    const actions = port(center);
    if (center.getSnapshot().open) { actions.setOpen(false); return; }
    const pressed = event?.currentTarget as HTMLElement | null | undefined;
    const opener = pressed ? own.has(pressed) ? pressed : null : own.size === 1 ? [...own][0]! : null;
    // Who opens it, for the panel to read as it opens: only a click of the hook opens as the person.
    if (opener) openers.set(center, opener);
    else openers.delete(center);
    actions.setOpen(true);
  };
  return { ref, onClick };
}

const port = (center: Center): CenterPort => getCenterPort(center as NotificationCenterController<unknown>);

/** The center's state and the props of the app's button that opens and closes it. */
export function useNotificationCenter(center: Center): UseNotificationCenterResult {
  const snapshot = useSyncExternalStore(center.subscribe, center.getSnapshot, center.getServerSnapshot);
  const { ref, onClick } = useMemo(() => connectButtons(center), [center]);
  return {
    open: snapshot.open,
    unseen: snapshot.unseen,
    triggerProps: { ref, 'aria-expanded': snapshot.open, 'aria-controls': snapshot.open ? panelId(center) : undefined, 'aria-haspopup': 'dialog', onClick },
  };
}

const subscribeMount = () => () => {};
const clientMounted = () => true;
const serverMounted = () => false;

/** The notification center's panel. Mount it once, anywhere under the app; it portals itself. */
export function NotificationCenter(props: NotificationCenterProps): ReactElement | null {
  const { center } = props;
  // Throws a TypeError for a center this package instance did not create.
  port(center);
  const mounted = useSyncExternalStore(subscribeMount, clientMounted, serverMounted);
  const snapshot = useSyncExternalStore(center.subscribe, center.getSnapshot, center.getServerSnapshot);
  // The panel stays while its drawer leaves; it goes when the closing spring has settled.
  const [shown, setShown] = useState(false);
  if (snapshot.open && !shown) setShown(true);
  const onClosed = useCallback(() => setShown(false), []);
  // The core learns that a panel is on screen, for the agent adapter; the server never marks it.
  useEffect(() => port(center).mountPanel(), [center]);
  // A center already open at the first client render is placed, not animated in.
  const placeOpen = useRef(true);
  useLayoutEffect(() => { if (mounted) placeOpen.current = false; });
  if (!mounted || !(shown || snapshot.open)) return null;
  return createPortal(<Panel {...props} open={snapshot.open} instant={placeOpen.current} onClosed={onClosed} entries={snapshot.entries} groups={snapshot.groups} />, document.body);
}

const NO_FORMS: readonly FormDraft[] = Object.freeze([]);
const noForms = () => NO_FORMS;
// A link in a card leaves the record where it is: the center is a history, not a queue.
const navigate = () => {};
const failedFormatters = new WeakSet<object>();
/** Controls that act once: a double click must not run an action, a retry or a clear twice. */
const ONE_SHOT = '[data-cloudlet-control="action"], [data-cloudlet-control="retry"], [data-cloudlet-control="cancel"], [data-cloudlet-control="clear"], '
  // A double click on a two-step button arms it and no more.
  + '[data-cloudlet-control="clear-all"], [data-cloudlet-control="group-clear"], [data-cloudlet-control="stack-clear"]';

function subscribeScheme(listener: () => void) {
  const media = globalThis.matchMedia?.('(prefers-color-scheme: dark)');
  media?.addEventListener('change', listener);
  return () => media?.removeEventListener('change', listener);
}
const darkScheme = () => globalThis.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false;


type PanelProps = NotificationCenterProps & {
  readonly open: boolean;
  /** Place the drawer open without motion when the panel mounts. */
  readonly instant: boolean;
  /** The closing spring settled: the panel can leave the document. */
  readonly onClosed: () => void;
  readonly entries: readonly NotificationCenterEntry<ReactNode>[];
  readonly groups: readonly NotificationCenterGroup<ReactNode>[];
};

function Panel(props: PanelProps) {
  const { center, side, theme, dir, labels: custom, classNames, nonce, open, entries, groups } = props;
  const rootRef = useRef<HTMLDivElement>(null);
  // The app's reduced transparency (an ancestor's attribute) or `tint` draw the tone in place of blur.
  const backdrop = resolveBackdrop(props.backdrop, useReducedTransparency(rootRef));
  // The engine is read once, when the panel mounts.
  const [apple] = useState(appleEngine);
  const { layers, scrollTint } = resolveCenterBackdrop(props.motion?.overrides?.backdrop, apple);
  const actions = port(center);
  const forms = useSyncExternalStore(actions.subscribe, actions.forms, noForms);
  const dark = useSyncExternalStore(subscribeScheme, darkScheme, () => false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!open) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), TICK);
    return () => clearInterval(timer);
  }, [open]);
  // Formatter failures are reported after the render that met them, once per formatter.
  const failures = useRef<unknown[]>([]);
  useEffect(() => {
    for (const error of failures.current.splice(0)) actions.reportDiagnostic({ code: 'formatter-error', source: 'NotificationCenter.labels', message: 'A label formatter failed', error });
  });

  const doc = document;
  const { styleRef, stackRef, listRef, exitsRef, leave, texts, folding, setBlur } = useDrawerMotion(props, rootRef);
  useScrollTint(open, backdrop === 'blur' && scrollTint, rootRef, setBlur);
  useCenterBehaviour(open, center, actions, rootRef, headingRef);
  const groupKey = useGroupKeys(groups);
  const toggle = useGroupToggle(actions, rootRef, groupKey);
  const lostFocus = useRefocus(groups, groupKey, rootRef, headingRef);
  // The two-step buttons shown in this render: Clear all from two notifications, and per group of
  // two or more its heading row's Clear (expanded) or its stack's clear button (collapsed).
  const clearable = entries.length >= 2;
  const present = groups.flatMap(group => group.key === null || group.entries.length < 2 ? [] : [`${group.expanded ? 'group' : 'stack'}:${group.key}`]);
  if (clearable) present.push(ALL);
  const twoStep = useTwoStepClear(present, open);
  useArrivals(open, center, entries, rootRef);
  const lang = doc.documentElement.lang;
  const labels: NotificationCenterLabels = { ...defaultCenterLabels, time: relative(lang), ...custom };
  function format<Args extends readonly unknown[]>(formatter: (...args: Args) => string, fallback: (...args: Args) => string, ...args: Args): string {
    try {
      const text = formatter(...args);
      if (typeof text !== 'string') throw new TypeError('Label formatter must return a string');
      return text;
    } catch (error) {
      if (!failedFormatters.has(formatter)) { failedFormatters.add(formatter); failures.current.push(error); }
      return fallback(...args);
    }
  }
  const sideValue = side === 'left' ? 'left' : 'right';
  const themeValue = theme === 'light' || theme === 'dark' ? theme : 'system';
  const direction = dir ?? (doc.documentElement.dir === 'rtl' ? 'rtl' : 'ltr');
  const part = partClasses<NotificationCenterPart>(classNames);
  const id = panelId(center);

  // Focus that lands in a rich slot goes back where it came from inside the panel, else to the heading.
  const rejectFocus = (previous: EventTarget | null) => {
    const view = doc.defaultView;
    if (view && previous instanceof view.HTMLElement && rootRef.current?.contains(previous) && !previous.closest('.cloudlet-slot')) {
      previous.focus({ preventScroll: true });
      return;
    }
    headingRef.current?.focus({ preventScroll: true });
  };
  const onClickCapture = (event: ReactMouseEvent) => {
    const target = (event.target as Element).closest('button');
    if (target?.matches(ONE_SHOT) && event.detail > 1) {
      event.preventDefault();
      event.stopPropagation();
    }
  };
  const confirmAll = format(labels.clearAllConfirm, defaultCenterLabels.clearAllConfirm, entries.length);
  const armedGroup = twoStep.armed?.replace(/^(?:group|stack):/u, '');
  const armedCount = twoStep.armed === null || twoStep.armed === ALL ? 0 : groups.find(group => group.key === armedGroup)?.entries.length ?? 0;
  // What the armed button would clear, said once by the polite status as the Island's Clear all does.
  const status = twoStep.armed === null ? '' : twoStep.armed === ALL ? confirmAll : format(labels.clearGroupConfirm, defaultCenterLabels.clearGroupConfirm, armedCount);
  const card = (entry: NotificationCenterEntry<ReactNode>, extra: { lag?: number; place?: StackPlace; level: 'h3' | 'h4'; when?: ReactElement }) =>
    <Card key={`h:${entry.handle.id}`} entry={entry} actions={actions}
      form={forms.find(form => form.handle === entry.handle)} part={part} rejectFocus={rejectFocus} lostFocus={lostFocus} leave={leave}
      kind={format(labels.kind, defaultCenterLabels.kind, entry.kind)} time={format(labels.time, relative(lang), entry.time, now)} labels={labels} {...extra} />;

  // A closing panel is gone for assistive technology at once (and inert, set with its drawer).
  return <div ref={rootRef} id={id} className={part('center', 'cloudlet-host cloudlet-center')} role="dialog" aria-labelledby={`${id}-title`}
    aria-hidden={open ? undefined : true}
    data-cloudlet-center="" data-side={sideValue} data-theme={themeValue} data-resolved-theme={themeValue === 'system' ? dark ? 'dark' : 'light' : themeValue}
    data-backdrop={backdrop} data-backdrop-layers={backdrop === 'blur' ? layers : undefined} dir={direction} onClickCapture={onClickCapture}>
    <style ref={styleRef} nonce={nonce} data-cloudlet-center-motion="" />
    <CenterBackdropLayers backdrop={backdrop} layers={layers} />
    <div className="cloudlet-center-column">
      <div className={part('header', 'cloudlet-center-header')}>
        <h2 ref={headingRef} id={`${id}-title`} tabIndex={-1} className={part('heading', 'cloudlet-center-heading')}>{labels.title}</h2>
        {clearable && <TwoStepButton control="clear-all" id={ALL} twoStep={twoStep} className={part('clear-all', 'cloudlet-clear cloudlet-center-clear-all')}
          label={labels.clearAll} confirm={confirmAll} onClear={() => {
            // The cards leave and the empty line takes their place: focus waits on the heading.
            headingRef.current?.focus({ preventScroll: true });
            actions.clearAll();
          }} />}
        <span role="status" className="cloudlet-live">{status}</span>
        <button type="button" data-cloudlet-control="dismiss" className={part('dismiss', 'cloudlet-close cloudlet-center-dismiss')} aria-label={labels.close}
          onClick={() => actions.setOpen(false)}>{glyph('m4.5 4.5 7 7m0-7-7 7')}</button>
      </div>
      {/* No Tab stop of its own (Firefox gives every scroller one): every card holds its clear
          button, so Tab reaches and scrolls the list card by card, right after the close button. */}
      <div className="cloudlet-center-scroll" tabIndex={-1}>
        <div ref={stackRef} className="cloudlet-center-stack">
          {groups.length
            ? <ul ref={listRef} className={part('list', 'cloudlet-center-list')}>{groups.map((group, index) => {
              const lag = Math.min(index, LAG_CARDS);
              if (group.key === null || group.entries.length < 2) return card(group.entries[0]!, { lag, level: 'h3' });
              const label = format(labels.group, defaultCenterLabels.group, group.key);
              const count = group.entries.length;
              return <Group key={`g:${group.key}`} group={group} motionKey={groupKey(group.key)} lag={lag} part={part} card={card}
                name={format(labels.stack, defaultCenterLabels.stack, label, count)} label={label}
                more={format(labels.more, defaultCenterLabels.more, label, count - 1)} showLess={labels.showLess} toggle={toggle}
                clear={labels.clearGroup} clearStack={format(labels.clearStack, defaultCenterLabels.clearStack, label)}
                confirm={format(labels.clearGroupConfirm, defaultCenterLabels.clearGroupConfirm, count)} twoStep={twoStep} lostFocus={lostFocus}
                texts={texts} folding={folding} onClear={() => actions.clearGroup(group.key!)} />;
            })}</ul>
            : <Empty className={part('empty', 'cloudlet-center-empty')} texts={texts}>{labels.empty}</Empty>}
          {/* Cleared cards leave from here as inert copies, outside the list and its order. */}
          <div ref={exitsRef} className="cloudlet-center-exits" aria-hidden="true" />
        </div>
      </div>
    </div>
  </div>;
}

/** The id of the header's Clear all among the two-step buttons; a group's are `group:` and `stack:` with its key. */
const ALL = 'all';

/**
 * A two-step text button: both labels share one cell, so it keeps its width when it arms; armed it
 * takes the error tint and its label says what the next press clears.
 */
function TwoStepButton({ control, id, twoStep, className, label, confirm, onClear }: {
  control: string; id: string; twoStep: TwoStepClear; className: string; label: string; confirm: string; onClear: () => void;
}) {
  const armed = twoStep.armed === id;
  return <button type="button" data-cloudlet-control={control} className={className} data-armed={armed}
    onClick={() => twoStep.press(id, onClear)} onBlur={() => twoStep.disarm(id)}>
    <span aria-hidden={armed || undefined}>{label}</span><span aria-hidden={!armed || undefined}>{confirm}</span>
  </button>;
}

/** A card's place in a collapsed stack: its top card, one of the two edges under it, or hidden behind them. */
type StackPlace = 'top' | 'edge' | 'hidden';
/** Edges under the top card of a collapsed stack, at most. */
const EDGES = 2;

/**
 * The panel's text that comes and goes with a group (its heading row, the button under its stack)
 * and the empty line: shown with a blur once the panel stands (`reveal`), and leaving as an inert
 * copy that blurs out where it stood (`leave`).
 */
interface TextMotion { readonly reveal: (element: HTMLElement) => void; readonly leave: (element: HTMLElement) => void }
function useText<T extends HTMLElement>(texts: TextMotion): RefObject<T | null> {
  const ref = useRef<T>(null);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    texts.reveal(element);
    return () => texts.leave(element);
  }, [texts]);
  return ref;
}
/** The reveal is done: the attribute goes, so a later change of the motion setting does not replay it. */
const revealed = (event: { target: EventTarget; currentTarget: Element }) => {
  if (event.target === event.currentTarget) event.currentTarget.removeAttribute('data-cloudlet-reveal');
};

function Empty({ className, texts, children }: { className: string; texts: TextMotion; children: ReactNode }) {
  const ref = useText<HTMLParagraphElement>(texts);
  return <p ref={ref} className={className} data-cloudlet-lag="0" onAnimationEnd={revealed}>{children}</p>;
}

/** Elements that act on their own: a click on them in a group never turns its motion. */
const CONTROLS = 'button, a[href], input, textarea, select, label, summary, [contenteditable], [tabindex]';

/**
 * A group of two notifications or more. Collapsed, it is a stack: the top card in full with its
 * actions and fields inert, up to two edges under it with nothing to read, the rest hidden behind
 * them, and a button that expands it, as a click anywhere on the stack does. Expanded, a heading
 * row (the group's name with its count, and "Show less") stands over all its cards; both buttons
 * collapse it, and so does a click on its cards while they are still spreading out of the stack.
 * Its cards stay the same elements, in the same nested list, either way.
 */
function Group({ group, motionKey: key, lag, part, card, name, label, more, showLess, toggle, clear, clearStack, confirm, twoStep, lostFocus, texts, folding, onClear }: {
  group: NotificationCenterGroup<ReactNode>; motionKey: string; lag: number; part: PartClass<NotificationCenterPart>;
  card: (entry: NotificationCenterEntry<ReactNode>, extra: { place?: StackPlace; level: 'h3' | 'h4'; when?: ReactElement }) => ReactElement;
  name: string; label: string; more: string; showLess: string; toggle: (key: string, expanded: boolean, from: Element) => void;
  clear: string; clearStack: string; confirm: string; twoStep: TwoStepClear; lostFocus: RefObject<NotificationHandle | null>;
  texts: TextMotion; folding: (key: string) => boolean; onClear: () => void;
}) {
  const { expanded, entries } = group;
  const groupKey = group.key!;
  const set = (value: boolean) => (event: ReactMouseEvent) => toggle(groupKey, value, event.currentTarget);
  const itemRef = useRef<HTMLLIElement>(null);
  const last = useRef(entries);
  last.current = entries;
  // A group cleared with focus in its heading row hands focus on as its last card would: to what follows it.
  useLayoutEffect(() => () => {
    const item = itemRef.current;
    if (lostFocus.current === null && item?.contains(item.ownerDocument.activeElement)) lostFocus.current = last.current[last.current.length - 1]!.handle;
  }, [lostFocus]);
  const stackId = `stack:${groupKey}`;
  const stackArmed = twoStep.armed === stackId;
  // In place of the top card's time on hover and focus; armed, it grows into a pill that says what it clears.
  const stackClear = <button type="button" data-cloudlet-control="stack-clear" data-armed={stackArmed}
    className={part('stack-clear', 'cloudlet-close cloudlet-card-clear cloudlet-center-stack-clear')} aria-label={stackArmed ? confirm : clearStack}
    onClick={event => { event.stopPropagation(); twoStep.press(stackId, onClear); }} onBlur={() => twoStep.disarm(stackId)}>
    {glyph('m4.5 4.5 7 7m0-7-7 7')}<span className="cloudlet-center-stack-clear-label" aria-hidden="true"><span>{confirm}</span></span>
  </button>;
  // A click on a collapsed stack, its top card or an edge, expands it; the button below is its keyboard way.
  // The second click of a double click that collapsed the group lands here: it expands nothing. While
  // the cards of an expanded group still spread out, a click on them (not on a control) turns them back.
  const onListClick = (event: ReactMouseEvent) => {
    if (event.detail > 1) return;
    if (!expanded) set(true)(event);
    else if (folding(key) && !event.currentTarget.contains((event.target as Element).closest(CONTROLS))) set(false)(event);
  };
  return <li ref={itemRef} className={part('group', 'cloudlet-center-group')} data-expanded={String(expanded)}
    data-peeks={expanded ? undefined : Math.min(entries.length - 1, EDGES)} data-cloudlet-motion-key={key} data-cloudlet-lag={lag}>
    <div role="group" aria-label={name} className="cloudlet-center-group-box">
      {expanded && <GroupHeader className={part('group-header', 'cloudlet-center-group-header')} texts={texts}>
        <h3 className="cloudlet-center-group-heading">
          <button type="button" data-cloudlet-control="group-title" className={part('group-title', 'cloudlet-center-group-title')}
            aria-expanded="true" onClick={set(false)}>
            <span className="cloudlet-center-group-label">{label}</span> <span className="cloudlet-center-group-count">{entries.length}</span>
          </button>
        </h3>
        <button type="button" data-cloudlet-control="show-less" className={part('show-less', 'cloudlet-action cloudlet-center-show-less')}
          onClick={set(false)}>{showLess}</button>
        <TwoStepButton control="group-clear" id={`group:${groupKey}`} twoStep={twoStep} className={part('group-clear', 'cloudlet-clear cloudlet-center-group-clear')}
          label={clear} confirm={confirm} onClear={onClear} />
      </GroupHeader>}
      <ul className={part('group-list', 'cloudlet-center-group-list')} onClick={onListClick}>
        {entries.map((entry, index) => card(entry, expanded ? { level: 'h4' }
          : index > EDGES ? { place: 'hidden', level: 'h4' } : index ? { place: 'edge', level: 'h4' } : { place: 'top', level: 'h3', when: stackClear }))}
      </ul>
      {!expanded && <MoreButton className={part('more', 'cloudlet-center-more')} texts={texts} onClick={set(true)}>{more}</MoreButton>}
    </div>
  </li>;
}

function GroupHeader({ className, texts, children }: { className: string; texts: TextMotion; children: ReactNode }) {
  const ref = useText<HTMLDivElement>(texts);
  return <div ref={ref} className={className} onAnimationEnd={revealed}>{children}</div>;
}

function MoreButton({ className, texts, onClick, children }: { className: string; texts: TextMotion; onClick: (event: ReactMouseEvent) => void; children: ReactNode }) {
  const ref = useText<HTMLButtonElement>(texts);
  return <button ref={ref} type="button" data-cloudlet-control="more" className={className} aria-expanded="false" onClick={onClick} onAnimationEnd={revealed}>{children}</button>;
}

/** A group's motion key (`g…`) names its CSSOM rule as a card's does; group keys are the app's strings. */
function useGroupKeys(groups: readonly NotificationCenterGroup<ReactNode>[]) {
  const keys = useRef(new Map<string, string>());
  // Keys of groups that left are forgotten after the commit; a group that comes back gets a new one.
  useLayoutEffect(() => {
    const present = new Set(groups.map(group => group.key));
    for (const key of keys.current.keys()) if (!present.has(key)) keys.current.delete(key);
  }, [groups]);
  return useCallback((key: string) => {
    let value = keys.current.get(key);
    if (value === undefined) keys.current.set(key, value = `g${++nextMotionKey}`);
    return value;
  }, []);
}

/**
 * Expanding and collapsing a group as the person, at once. When the pressed control leaves with the
 * change (or anything else in the group lost focus with it), focus goes to the group's name in its
 * heading when it expanded and to the button under the stack when it collapsed; focus that stayed
 * where it was is left alone, so a press of the pointer outside the group's controls moves nothing.
 */
function useGroupToggle(actions: CenterPort, rootRef: RefObject<HTMLDivElement | null>, groupKey: (key: string) => string) {
  const pending = useRef<{ key: string; expanded: boolean } | null>(null);
  useLayoutEffect(() => {
    const target = pending.current;
    pending.current = null;
    const root = rootRef.current;
    if (!target || !root) return;
    const active = root.ownerDocument.activeElement;
    if (active && active !== root.ownerDocument.body && active.isConnected) return;
    const item = root.querySelector(`.cloudlet-center-list > [data-cloudlet-motion-key="${target.key}"]`);
    focusIfVisible(item?.querySelector<HTMLElement>(target.expanded ? '.cloudlet-center-group-title' : '.cloudlet-center-more'));
  });
  return useCallback((key: string, expanded: boolean, from: Element) => {
    const doc = from.ownerDocument;
    const focused = !!from.closest('.cloudlet-center-group')?.contains(doc.activeElement);
    if (actions.setExpanded(key, expanded).status !== 'applied') return;
    if (focused) pending.current = { key: groupKey(key), expanded };
  }, [actions, groupKey]);
}

/** A finite time outside the range of a date has no machine-readable form. */
function isoTime(time: number): string | undefined {
  const date = new Date(time);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

// A card's motion key names its CSSOM rule; handle ids are the app's own strings, these never need escaping.
const motionKeys = new WeakMap<NotificationHandle, string>();
let nextMotionKey = 0;
function motionKey(handle: NotificationHandle): string {
  let key = motionKeys.get(handle);
  if (key === undefined) motionKeys.set(handle, key = String(++nextMotionKey));
  return key;
}

/**
 * One card. In a collapsed stack (`place`) the top card shows the stack's clear button in place of its
 * own (`when`) and keeps its actions and fields inert, out of Tab and the accessibility tree, while its title and
 * description read; an edge, and a card hidden behind the edges, is inert and hidden altogether. `lag`
 * only on the list's own items: a group trails as one.
 */
function Card({ entry, actions, form, part, rejectFocus, lostFocus, leave, lag, place, level, when, kind, time, labels }: {
  entry: NotificationCenterEntry<ReactNode>; actions: CenterPort; form: FormDraft | undefined; part: PartClass<NotificationCenterPart>;
  rejectFocus: (previous: EventTarget | null) => void; lostFocus: RefObject<NotificationHandle | null>;
  leave: (key: string, item: HTMLLIElement) => void; lag?: number | undefined; place?: StackPlace | undefined; level: 'h3' | 'h4';
  /** The top card of a collapsed stack: the stack's clear button in place of the card's own. */
  when?: ReactElement | undefined;
  kind: string; time: string; labels: NotificationCenterLabels;
}) {
  const titleId = `${useId()}-title`;
  const slot = slotRenderer(actions, entry.handle, rejectFocus, 'NotificationCenter.slot');
  const itemRef = useRef<HTMLLIElement>(null);
  const { handle } = entry;
  const key = motionKey(handle);
  // A layout cleanup runs before the item leaves the document: it can still see focus inside it,
  // and its look, for the copy that leaves in its place.
  useLayoutEffect(() => () => {
    const item = itemRef.current;
    if (item?.contains(item.ownerDocument.activeElement)) lostFocus.current = handle;
    if (item) leave(key, item);
  }, [handle, key, lostFocus, leave]);
  // Native `inert` (React 18 has no prop for it), on every commit: a form or an action may appear later.
  useLayoutEffect(() => {
    const item = itemRef.current;
    if (!item) return;
    item.toggleAttribute('inert', place === 'edge' || place === 'hidden');
    for (const element of item.querySelectorAll('.cloudlet-actions, .cloudlet-form')) element.toggleAttribute('inert', place === 'top');
  });
  return <li ref={itemRef} className={part('card', place === 'edge' ? `cloudlet-card ${part('edge', 'cloudlet-center-edge')}` : 'cloudlet-card')} data-kind={entry.kind}
    data-cloudlet-motion-key={key} data-cloudlet-lag={lag} data-cloudlet-place={place} aria-hidden={place === 'edge' || place === 'hidden' ? true : undefined}>
    <div className="cloudlet-card-head">
      {kind && <span className="cloudlet-live">{kind}</span>}
      <Heading notification={entry} slot={slot} part={part} titleId={titleId} level={level} ring="static" />
      <span className="cloudlet-when">
        <time className={part('time', 'cloudlet-time')} dateTime={isoTime(entry.time)}>{time}</time>
        {!place && <button type="button" data-cloudlet-control="clear" className={part('clear', 'cloudlet-close cloudlet-card-clear')}
          aria-label={labels.clear} aria-describedby={titleId}
          onClick={() => actions.dismiss(entry.handle, 'close-button')}>{glyph('m4.5 4.5 7 7m0-7-7 7')}</button>}
        {place === 'top' && when}
      </span>
    </div>
    <Body notification={entry} form={form} actions={actions} labels={labels} navigate={navigate} slot={slot} part={part} titleId={titleId} />
  </li>;
}

/** Scoped CSSOM rules of the panel's own `<style>`: the only place its motion is written. */
function ruleSet(sheet: CSSStyleSheet | null | undefined, scope: string) {
  const rules = new Map<string, CSSStyleDeclaration>();
  return {
    get(name: string, selector: string): CSSStyleDeclaration | null {
      let style = rules.get(name);
      if (!style && sheet) {
        const index = sheet.insertRule(`${scope}${selector} {}`, sheet.cssRules.length);
        rules.set(name, style = (sheet.cssRules[index] as CSSStyleRule).style);
      }
      return style ?? null;
    },
    drop(name: string) {
      const style = rules.get(name);
      if (!style || !sheet) return;
      rules.delete(name);
      for (let index = 0; index < sheet.cssRules.length; index++) {
        if ((sheet.cssRules[index] as CSSStyleRule).style === style) { sheet.deleteRule(index); return; }
      }
    },
    clear() {
      rules.clear();
      if (sheet) while (sheet.cssRules.length) sheet.deleteRule(0);
    },
  };
}
type Rules = ReturnType<typeof ruleSet>;
/** Writes `value`, or removes the property for its resting value (`''`). */
function put(style: CSSStyleDeclaration | null, property: string, value: string) {
  if (!style) return;
  if (value) style.setProperty(property, value); else style.removeProperty(property);
}
const clamp01 = (value: number) => Math.min(1, Math.max(0, value));
const round = (value: number) => Math.round(value * 100) / 100;

/**
 * What a leaving card's copy needs, captured while the card is still in the document; a card hidden
 * behind a stack's edges leaves without one.
 */
interface Leaving { readonly key: string; readonly item: HTMLLIElement; readonly copy: HTMLElement | null; readonly top: number; readonly left: number; readonly width: number }
/** A heading row, a button under a stack or the empty line that left: its copy blurs out where it stood. */
interface LeavingText { readonly element: HTMLElement; readonly copy: HTMLElement; readonly top: number; readonly left: number; readonly width: number; readonly opacity: number }
const REST_LOOK = { y: 0, s: 1, c: 0, vy: 0, vs: 0, clipping: false } as const;

/**
 * The drawer's motion: one position spring (and the reduced-motion fade), the trail of the cards,
 * a card growing in at the top, the copy of a cleared card leaving, the others moving to their new
 * places (FLIP from the layout positions of the previous commit), and the backdrop's layers
 * following the position. Reduced motion (the system, the prop, `data-reduced-motion` on an ancestor) turns all of
 * it into short opacity changes, live: the column and the backdrop's layers fade, never the root,
 * whose opacity would cut the blur off from the page.
 */
function useDrawerMotion(props: PanelProps, rootRef: RefObject<HTMLDivElement | null>) {
  const styleRef = useRef<HTMLStyleElement>(null);
  const stackRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const exitsRef = useRef<HTMLDivElement>(null);
  const latest = useRef(props);
  const motionRef = useRef<CenterMotion | null>(null);
  const live = useRef<{
    rules: Rules; positions: Places; measured: boolean; leaving: Leaving[]; texts: LeavingText[]; sync: () => void;
    /** Motion keys of every listed record at the last commit. */
    listed: Set<string>;
    /** What the writer needs to know of the cards in groups (refreshed with the places). */
    kinds: CardKinds;
    /** The cards each group last moved, for a click that turns them while they go. */
    folds: Map<string, readonly string[]>;
    /** Release speeds (px per second) of swiped cards, for the copies that leave in their place. */
    flings: Map<string, number>; width: () => number; travel: () => number; cancelSwipe: () => void;
    refresh: () => Places;
  } | null>(null);
  useLayoutEffect(() => { latest.current = props; });

  useLayoutEffect(() => {
    const root = rootRef.current!;
    const doc = root.ownerDocument;
    const view = doc.defaultView!;
    const rules = ruleSet(styleRef.current?.sheet, `#${root.id}`);
    let width = root.offsetWidth || root.getBoundingClientRect().width;
    let overrides = latest.current.motion?.overrides;
    let constants = resolveCenterMotion(overrides);
    const writeConstants = () => {
      const style = rules.get('root', '');
      put(style, '--cloudlet-center-swap', `${constants.swap}ms`);
      put(style, '--cloudlet-center-swap-blur', `${constants.swapBlur}px`);
      put(style, '--cloudlet-center-reduced', `${constants.reduced}ms`);
      put(style, '--cloudlet-center-stack-step', `${constants.stack.step}px`);
      put(style, '--cloudlet-center-stack-shrink', String(constants.stack.shrink));
      put(style, '--cloudlet-center-stack-reveal', `${constants.stack.reveal}ms`);
      put(style, '--cloudlet-center-stack-blur', `${constants.stack.blur}px`);
    };
    const kinds: CardKinds = { grouped: new Set(), edges: new Set(), hidden: new Set() };
    /** What was last written: the backdrop's layers, its blur layers apart, the column ('' for nothing). */
    let backdropFade = '';
    let blurFade = '';
    let columnFade = '';
    const opacityOf = (value: number) => value >= 1 ? '' : String(round(clamp01(value) * 1000) / 1000);
    /**
     * The backdrop's layers fade with the drawer's position and, under reduced motion, the panel's
     * fade: each layer on its own, never its container or the root. At 0 they are hidden, so a
     * closed or leaving center computes no blur; at 1 nothing is written. The blur layers take a
     * rule of their own only while the page's scroll hides them (`blur` below 1).
     */
    const writeBackdrop = () => {
      const shown = clamp01(motion.value('p')) * clamp01(motion.value('fade'));
      const fade = opacityOf(shown);
      if (fade !== backdropFade) {
        backdropFade = fade;
        const style = rules.get('backdrop', BACKDROP_LAYERS);
        put(style, 'opacity', fade);
        put(style, 'visibility', fade === '0' ? 'hidden' : '');
      }
      const scroll = clamp01(motion.value('blur'));
      const blur = scroll >= 1 ? '' : String(round(shown * scroll * 1000) / 1000);
      if (blur !== blurFade) {
        blurFade = blur;
        const style = rules.get('blur', BACKDROP_BLURS);
        put(style, 'opacity', blur);
        put(style, 'visibility', blur === '0' ? 'hidden' : '');
      }
    };
    /** Reduced motion fades the column (and through writeBackdrop the backdrop's layers). */
    const writeFade = () => {
      const fade = opacityOf(motion.value('fade'));
      if (fade !== columnFade) { columnFade = fade; put(rules.get('column', ' > .cloudlet-center-column'), 'opacity', fade); }
      writeBackdrop();
    };
    const writeDrawer = () => {
      const p = motion.value('p');
      const sign = latest.current.side === 'left' ? -1 : 1;
      const x = (1 - p) * (width + constants.travel) * sign;
      for (let index = 0; index <= LAG_CARDS; index++) {
        const offset = x * (1 + index * constants.lag);
        put(rules.get(`lag${index}`, ` [data-cloudlet-lag="${index}"]`), 'translate', Math.abs(offset) < 0.01 ? '' : `${round(offset)}px 0`);
      }
      writeBackdrop();
      // The header appears in the second half of the way.
      const header = clamp01(p * 1.6 - 0.5);
      put(rules.get('header', ' .cloudlet-center-header'), 'opacity', header >= 1 ? '' : String(round(header * 1000) / 1000));
    };
    const writeCard = (key: string) => {
      const x = motion.value(`x:${key}`);
      const y = motion.value(`y:${key}`);
      const scale = motion.value(`s:${key}`);
      // A card swiped sideways fades with its travel, down to 30 %.
      const opacity = motion.value(`o:${key}`) * (1 - Math.min(0.7, Math.abs(x) / Math.max(1, width)));
      const style = rules.get(`card${key}`, ` [data-cloudlet-motion-key="${key}"]`);
      const still = Math.abs(x) < 0.01 && Math.abs(y) < 0.01 && scale === 1;
      put(style, 'transform', still ? '' : Math.abs(x) < 0.01
        ? `translateY(${round(y)}px) scale(${Math.round(scale * 10000) / 10000})`
        : `translate(${round(x)}px, ${round(y)}px) scale(${Math.round(scale * 10000) / 10000})`);
      put(style, 'opacity', opacity >= 1 ? '' : String(Math.round(opacity * 1000) / 1000));
      // A card growing in at the top stays over the cards still moving down out of its way (a group
      // keeps its own order: each card over the next).
      put(style, 'z-index', scale !== 1 && !key.startsWith('x') && !kinds.grouped.has(key) ? '1' : '');
      // A card moving in a group is clipped from its top by its channel; at rest an edge's own clip
      // (the CSS) holds, and a copy keeps the clip it left with.
      const clip = motion.value(`c:${key}`);
      const copy = key.startsWith('x');
      const clipping = copy || motion.moving(`c:${key}`);
      put(style, 'clip-path', clipping && (clip > 0.01 || (!copy && kinds.edges.has(key))) ? `inset(${round(clip)}px -48px -48px)` : '');
      // A card hidden behind the edges shows while it fades out into its place.
      put(style, 'visibility', kinds.hidden.has(key) && opacity < 1 ? 'visible' : '');
    };
    const write = (changed: ReadonlySet<string>) => {
      const cards = new Set<string>();
      for (const key of changed) {
        if (key === 'p') writeDrawer();
        else if (key === 'fade') writeFade();
        else if (key === 'blur') writeBackdrop();
        else cards.add(key.slice(2));
      }
      for (const key of cards) writeCard(key);
    };
    let gestures: ReturnType<typeof attachCenterGestures> | null = null;
    const calm = watchReducedMotion(root, () => latest.current.reducedMotion === true, next => {
      root.dataset.reducedMotion = String(next);
      // Calm turns the swipes off, a running one too.
      if (next) gestures?.cancel();
      motion.setReducedMotion(next);
    });
    root.dataset.reducedMotion = String(calm.reduced);
    const motion = createCenterMotion({
      now: () => view.performance.now(),
      requestFrame: callback => view.requestAnimationFrame ? view.requestAnimationFrame(callback) : view.setTimeout(() => callback(view.performance.now()), 16),
      cancelFrame: frame => view.cancelAnimationFrame ? view.cancelAnimationFrame(frame) : view.clearTimeout(frame),
      write, reducedMotion: calm.reduced, timeScale: latest.current.motion?.timeScale, constants,
    });
    motionRef.current = motion;
    writeConstants();
    if (latest.current.instant) motion.place(true);
    // The first frame: the drawer at its starting place, before anything paints (under reduced
    // motion it stays in place and fades instead).
    if (!calm.reduced) writeDrawer();
    const flings = new Map<string, number>();
    gestures = attachCenterGestures(root, {
      motion, width: () => width, travel: () => constants.travel,
      edge: () => latest.current.side === 'left' ? -1 : 1,
      open: () => latest.current.center.getSnapshot().open,
      port: port(latest.current.center),
      handleOf: key => latest.current.center.getSnapshot().entries.find(entry => motionKey(entry.handle) === key)?.handle ?? null,
      fling: (key, velocity) => { if (velocity === null) flings.delete(key); else flings.set(key, velocity); },
      now: () => view.performance.now(),
    });
    const state = {
      flings, width: () => width, travel: () => constants.travel, cancelSwipe: () => gestures?.cancel(),
      rules, positions: new Map() as Places, measured: false, leaving: [] as Leaving[], texts: [] as LeavingText[], listed: new Set<string>(),
      kinds, folds: new Map<string, readonly string[]>(),
      /** Measures the places again, and writes each collapsed stack's top card height for its edges' clip. */
      refresh: () => {
        const next = places(listRef.current, stackRef.current);
        kinds.grouped.clear(); kinds.edges.clear(); kinds.hidden.clear();
        for (const [key, place] of next) {
          if (place.box) kinds.grouped.add(key);
          if (place.box?.kind === 'edge' || place.box?.kind === 'hidden') kinds.edges.add(key);
          if (place.box?.kind === 'hidden') kinds.hidden.add(key);
          if (place.first !== undefined) put(rules.get(`card${key}`, ` [data-cloudlet-motion-key="${key}"]`), '--cloudlet-center-stack-top', place.expanded ? '' : `${round(place.first)}px`);
        }
        return next;
      },
      sync: () => {
        const next = latest.current.motion?.overrides;
        if (next !== overrides) { overrides = next; constants = resolveCenterMotion(next); motion.setConstants(constants); writeConstants(); }
        motion.setTimeScale(latest.current.motion?.timeScale);
        calm.sync();
      },
    };
    live.current = state;
    // The column's width sets the travel; the list's size changes outside a commit refresh the places.
    const observer = view.ResizeObserver ? new view.ResizeObserver(() => {
      const measuredWidth = root.offsetWidth;
      if (measuredWidth && measuredWidth !== width) { width = measuredWidth; writeDrawer(); }
      state.positions = state.refresh();
    }) : null;
    observer?.observe(root);
    if (stackRef.current) observer?.observe(stackRef.current);
    return () => {
      observer?.disconnect();
      gestures?.dispose();
      gestures = null;
      calm.dispose();
      motion.dispose();
      motionRef.current = null;
      live.current = null;
      rules.clear();
      exitsRef.current?.replaceChildren();
      delete root.dataset.reducedMotion;
    };
  }, [rootRef]);

  // Opening and closing retarget the one spring from where the drawer is and how fast it moves.
  const { open, onClosed } = props;
  useLayoutEffect(() => {
    rootRef.current?.toggleAttribute('inert', !open);
    // Closed from elsewhere under a finger: the finger lets go of nothing.
    if (!open) live.current?.cancelSwipe();
    motionRef.current?.setOpen(open, open ? undefined : onClosed);
  }, [open, onClosed, rootRef]);

  // Every commit: props that tune the motion, the copies of the cards that left, the new places.
  useLayoutEffect(() => {
    const state = live.current;
    const motion = motionRef.current;
    if (!state || !motion) return;
    state.sync();
    const exits = exitsRef.current;
    const listed = new Set(latest.current.entries.map(entry => motionKey(entry.handle)));
    for (const leaving of state.leaving.splice(0)) {
      // Still in the document: StrictMode's simulated unmount, not a card that left. Still listed:
      // the card moved into or out of a group, or behind a collapsed stack; its channels stay.
      if (leaving.item.isConnected || !exits || listed.has(leaving.key)) continue;
      const { copy } = leaving;
      if (!copy) {
        motion.forget(leaving.key);
        state.rules.drop(`card${leaving.key}`);
        continue;
      }
      const key = `x${leaving.key}`;
      let from: { x: number; y: number; scale: number; opacity: number; clip?: number } = { x: motion.value(`x:${leaving.key}`), y: motion.value(`y:${leaving.key}`), scale: motion.value(`s:${leaving.key}`), opacity: motion.value(`o:${leaving.key}`) };
      // A card of a group leaves from where it looks (an edge lower, narrower and clipped), and its
      // copy shrinks from that place.
      let rest: StackLookValue | undefined;
      const box = state.positions.get(leaving.key);
      if (box?.box && box.origin !== undefined) {
        const geometry = motion.constants.stack;
        const copyBox: StackBox = { kind: 'plain', top: leaving.top, height: box.box.height, list: 0, first: 0, level: 0 };
        const inStack = (visual: ReturnType<typeof stackVisual>) => ({ ...visual, top: visual.top + box.origin!, bottom: visual.bottom + box.origin! });
        const look = stackLook(copyBox, inStack(stackVisual(box.box, { ...REST_LOOK, y: from.y, s: from.scale, c: motion.value(`c:${leaving.key}`), clipping: motion.moving(`c:${leaving.key}`) }, geometry)), geometry);
        rest = stackLook(copyBox, inStack(stackVisual(box.box, REST_LOOK, geometry)), geometry);
        from = { ...from, y: look.y, scale: look.s, clip: look.c };
      }
      // A swiped card flies on away from the edge, past the column, with the speed it was let go with.
      const velocity = state.flings.get(leaving.key);
      state.flings.delete(leaving.key);
      const fling = velocity === undefined || !from.x ? undefined
        : { to: Math.sign(from.x) * (state.width() + state.travel()), velocity };
      motion.forget(leaving.key);
      state.rules.drop(`card${leaving.key}`);
      copy.setAttribute('data-cloudlet-motion-key', key);
      const style = state.rules.get(`card${key}`, ` [data-cloudlet-motion-key="${key}"]`);
      put(style, 'top', `${leaving.top}px`);
      put(style, 'left', `${leaving.left}px`);
      put(style, 'width', `${leaving.width}px`);
      exits.append(copy);
      motion.exit(key, from, () => {
        copy.remove();
        motion.forget(key);
        state.rules.drop(`card${key}`);
      }, fling, rest);
    }
    // The heading rows, buttons under stacks and the empty line that left blur out as copies.
    for (const text of state.texts.splice(0)) {
      if (text.element.isConnected || !exits) continue;
      const key = `t${++nextMotionKey}`;
      const { copy } = text;
      copy.setAttribute('data-cloudlet-motion-key', key);
      const style = state.rules.get(`card${key}`, ` [data-cloudlet-motion-key="${key}"]`);
      put(style, 'top', `${text.top}px`);
      put(style, 'left', `${text.left}px`);
      put(style, 'width', `${text.width}px`);
      put(style, 'opacity', text.opacity >= 1 ? '' : String(round(text.opacity)));
      copy.setAttribute('data-cloudlet-unreveal', '');
      exits.append(copy);
      const view = exits.ownerDocument.defaultView!;
      let timer = 0;
      const done = () => { view.clearTimeout(timer); copy.remove(); state.rules.drop(`card${key}`); };
      copy.addEventListener('animationend', done, { once: true });
      // Without CSS animations (or once the panel is gone) the copy still goes.
      timer = view.setTimeout(done, (motion.reduced ? motion.constants.reduced : motion.constants.stack.reveal) + 100);
    }
    const next = state.refresh();
    if (state.measured) {
      const geometry = motion.constants.stack;
      const folds = new Map<string, string[]>();
      for (const [key, place] of next) {
        const before = state.positions.get(key);
        // A record that was listed already (a card that moved in or out of a group) is placed; only
        // an arrival grows in, unless it lands hidden behind a stack's edges.
        if (before === undefined) {
          if (latest.current.open && !state.listed.has(key) && place.box?.kind !== 'hidden') motion.enter(key);
          continue;
        }
        if (before.parent !== place.parent) continue;
        if (!place.box || !before.box) {
          if (before.top !== place.top) motion.shift(key, before.top - place.top);
          continue;
        }
        // A card of a group: from where it looks in its old place to its new place, on the stack's
        // springs when the group turned or the card changed places, else on the reflow's.
        const from = before.box;
        const to = place.box;
        if (from.kind === 'hidden' && to.kind === 'hidden') continue;
        const group = next.get(place.parent);
        const was = state.positions.get(place.parent);
        const turned = group?.expanded !== was?.expanded;
        const same = from.kind === to.kind && from.level === to.level;
        if (!turned && same && from.top === to.top && from.height === to.height && from.list === to.list && (to.kind === 'plain' || from.first === to.first)) continue;
        const spring = turned ? group?.expanded ? geometry.expand : geometry.collapse : same && to.kind === 'plain' ? motion.constants.reflow : geometry.collapse;
        const fade = to.kind === 'hidden' ? 'out' : from.kind === 'hidden' ? 'in' : undefined;
        motion.fold(key, look => stackLook(to, stackVisual(from, look, geometry), geometry), {
          spring, clip: restClip(to), fade, delay: cascadeDelay(spring, Math.min(place.index ?? 0, LAG_CARDS) * geometry.cascade),
        });
        let moved = folds.get(place.parent);
        if (!moved) folds.set(place.parent, moved = []);
        moved.push(key);
      }
      for (const [group, keys] of folds) state.folds.set(group, keys);
    }
    // A group that left (it was cleared, or shrank to one card) has no copy: its cards have theirs.
    for (const key of state.positions.keys()) {
      if (key.startsWith('g') && !next.has(key)) { motion.forget(key); state.rules.drop(`card${key}`); state.folds.delete(key); }
    }
    state.positions = next;
    state.listed = listed;
    state.measured = true;
  });

  /** From a card's layout cleanup: copy it while it is still in the document. */
  const leave = useCallback((key: string, item: HTMLLIElement) => {
    const state = live.current;
    if (!state || !motionRef.current) return;
    const stack = stackRef.current;
    let copy: HTMLElement | null = null;
    const place = item.dataset.cloudletPlace;
    if (place !== 'hidden') {
      copy = item.cloneNode(true) as HTMLElement;
      // The clear button stays in place of the time on the copy if it was showing.
      if (item.matches(':hover, :focus-within')) copy.setAttribute('data-cloudlet-swapped', '');
      copy.removeAttribute('data-cloudlet-place');
      // An edge's copy keeps its look: a shade off the card, nothing to read.
      if (place === 'edge') copy.setAttribute('data-cloudlet-edge', '');
      inertCopy(copy);
    }
    const { top, left } = offsetIn(item, stack);
    state.leaving.push({ key, item, copy, top, left, width: item.offsetWidth });
  }, []);

  /** Text that comes with a group or the empty line: a blur in, unless the panel is only being drawn; its leaving copy. */
  const texts = useMemo<TextMotion>(() => ({
    reveal(element) {
      if (live.current?.measured) element.setAttribute('data-cloudlet-reveal', '');
    },
    leave(element) {
      const state = live.current;
      const view = element.ownerDocument.defaultView;
      if (!state || !view) return;
      const copy = element.cloneNode(true) as HTMLElement;
      copy.removeAttribute('data-cloudlet-reveal');
      inertCopy(copy);
      const opacity = Number(view.getComputedStyle(element).opacity);
      const { top, left } = offsetIn(element, stackRef.current);
      state.texts.push({ element, copy, top, left, width: element.offsetWidth, opacity: Number.isFinite(opacity) ? opacity : 1 });
    },
  }), []);

  /** True while the cards a group last moved are still on their way. */
  const folding = useCallback((key: string) => {
    const motion = motionRef.current;
    const keys = live.current?.folds.get(key);
    return !!motion && !!keys && keys.some(card => motion.moving(`y:${card}`) || motion.moving(`s:${card}`));
  }, []);

  /** Shows or hides the backdrop's blur layers apart from the drawer (the scroll tint). */
  const setBlur = useCallback((shown: boolean) => { motionRef.current?.setBlur(shown, BACKDROP_SCROLL.fade); }, []);

  return { styleRef, stackRef, listRef, exitsRef, leave, texts, folding, motionRef, setBlur };
}

/** What the writer knows of the cards in groups: which are in one, which lie as edges (or hidden), which are hidden. */
interface CardKinds { readonly grouped: Set<string>; readonly edges: Set<string>; readonly hidden: Set<string> }
type StackLookValue = { readonly y: number; readonly s: number; readonly c: number };

/**
 * Layout places (offsetTop and offsetHeight, untouched by transforms) by motion key: the list's own
 * items (cards and groups) in the list, and the cards of a group in the group's own terms (`box`,
 * px from the top of its `li`, which lies at `origin` in the stack), so a group that moves moves its
 * cards with it and they only move for what changed inside it. A group records whether it is
 * expanded and the height of its first card (`first`).
 */
interface Place {
  readonly top: number;
  readonly parent: string;
  readonly expanded?: boolean;
  readonly first?: number;
  readonly box?: StackBox;
  readonly index?: number;
  readonly origin?: number;
}
type Places = Map<string, Place>;
function places(list: HTMLUListElement | null, stack: HTMLElement | null): Places {
  const result: Places = new Map();
  if (!list) return result;
  for (const item of list.children as HTMLCollectionOf<HTMLElement>) {
    const key = item.dataset.cloudletMotionKey;
    if (!key) continue;
    const nested = item.querySelector<HTMLElement>(':scope > .cloudlet-center-group-box > .cloudlet-center-group-list');
    if (!nested) { result.set(key, { top: item.offsetTop, parent: '' }); continue; }
    const cards = [...nested.children as HTMLCollectionOf<HTMLElement>];
    const first = cards[0]?.offsetHeight ?? 0;
    result.set(key, { top: item.offsetTop, parent: '', expanded: item.dataset.expanded === 'true', first });
    const origin = offsetIn(item, stack).top;
    const listTop = offsetIn(nested, stack).top - origin;
    cards.forEach((card, index) => {
      const cardKey = card.dataset.cloudletMotionKey;
      if (!cardKey) return;
      const place = card.dataset.cloudletPlace;
      const kind = place === 'edge' ? 'edge' : place === 'hidden' ? 'hidden' : 'plain';
      const box: StackBox = { kind, top: listTop + card.offsetTop, height: card.offsetHeight, list: listTop, first, level: kind === 'plain' ? 0 : kind === 'edge' ? index : EDGES };
      result.set(cardKey, { top: card.offsetTop, parent: key, box, index, origin });
    });
  }
  return result;
}

/** An element's layout offset inside `container` (an offset ancestor), untouched by transforms. */
function offsetIn(element: HTMLElement, container: HTMLElement | null): { top: number; left: number } {
  let top = 0;
  let left = 0;
  for (let node: HTMLElement | null = element; node && node !== container; node = node.offsetParent as HTMLElement | null) {
    top += node.offsetTop;
    left += node.offsetLeft;
  }
  return { top, left };
}

/** A copy that only looks: no ids, roles, tab stops or ARIA, inert. */
function inertCopy(copy: HTMLElement) {
  for (const element of [copy, ...copy.querySelectorAll('*')]) {
    for (const name of [...element.getAttributeNames()]) {
      if (name === 'id' || name === 'role' || name === 'tabindex' || name === 'for' || name === 'name' || name.startsWith('aria-')) element.removeAttribute(name);
    }
  }
  copy.setAttribute('inert', '');
}

/**
 * Escape, a press outside and focus in and out of the panel while it is open. Focus goes to the
 * heading at each opening (unless an agent opened it) and, when the center closes while focus is
 * inside the panel or on the body, to the first of these a person can reach: the button whose click
 * opened it, what had focus before it opened, the center's first button in the document. A closing
 * panel (its drawer still leaving) hears nothing.
 */
function useCenterBehaviour(open: boolean, center: Center, actions: CenterPort, rootRef: RefObject<HTMLDivElement | null>, headingRef: RefObject<HTMLHeadingElement | null>) {
  const restored = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (!open) return;
    const root = rootRef.current!;
    const doc = root.ownerDocument;
    const view = doc.defaultView!;
    const active = doc.activeElement;
    const previous = active instanceof view.HTMLElement && active !== doc.body && !root.contains(active) ? active : null;
    // The hook's click alone opens the center as the person; the app and an agent open it with no button.
    const opener = actions.openedBy() === 'user' ? openers.get(center) ?? null : null;
    // An agent opens the center for the person to look, not to take their focus from where it is.
    if (actions.openedBy() !== 'agent') headingRef.current?.focus({ preventScroll: true });
    const owned = (target: EventTarget | null) =>
      target instanceof view.Node && (root.contains(target) || centerButtons(center).some(button => button.contains(target)));
    // Captured on the document, so the center hears Escape first and nothing behind it does.
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing || event.keyCode === 229) return;
      const target = event.target;
      if (target !== doc.body && target !== doc.documentElement && !owned(target)) return;
      event.stopPropagation();
      actions.setOpen(false);
    };
    // A primary press outside the panel and every button of the center (each of them toggles it with
    // its click); the press itself goes on to the page.
    const onPointerDown = (event: PointerEvent) => {
      if (event.button !== 0 || event.ctrlKey) return;
      const path = event.composedPath();
      if (path.includes(root) || centerButtons(center).some(button => path.includes(button))) return;
      actions.setOpen(false);
    };
    doc.addEventListener('keydown', onKeyDown, true);
    doc.addEventListener('pointerdown', onPointerDown, true);
    return () => {
      doc.removeEventListener('keydown', onKeyDown, true);
      doc.removeEventListener('pointerdown', onPointerDown, true);
      // A layout cleanup runs while the panel is still in the document (closing or unmounting).
      const focused = doc.activeElement;
      if (focused && focused !== doc.body && !root.contains(focused)) return;
      restored.current = [opener, previous, ...buttonsInOrder(center)].find(element => focusIfVisible(element)) ?? null;
    };
  }, [open, center, actions, rootRef, headingRef]);
  // React puts focus back where it was before a commit when that element is still in the document:
  // the closing panel stays for its drawer to leave, so the restored focus is re-applied after it.
  useLayoutEffect(() => {
    const target = restored.current;
    restored.current = null;
    // The button that opened the center is remembered for as long as it is open.
    if (!open) openers.delete(center);
    if (open || !target) return;
    if (rootRef.current?.contains(target.ownerDocument.activeElement)) focusIfVisible(target);
  }, [open, center, rootRef]);
}

/**
 * A card that leaves while focus is in it hands focus to the card that followed it in its group, or
 * to the first control of the list's next item (a group cleared from its heading row or its stack
 * reports its last card), else to the panel's heading; a card that only moved (into a group, out of
 * one when it shrank) keeps focus on its own clear button. A card behind a collapsed stack stands for
 * the stack: focus goes to the button under it. The card reports itself from its layout cleanup;
 * this runs after the commit.
 */
function useRefocus(groups: readonly NotificationCenterGroup<ReactNode>[], groupKey: (key: string) => string,
  rootRef: RefObject<HTMLDivElement | null>, headingRef: RefObject<HTMLHeadingElement | null>): RefObject<NotificationHandle | null> {
  const lostFocus = useRef<NotificationHandle | null>(null);
  const listed = useRef(groups);
  useLayoutEffect(() => {
    const lost = lostFocus.current;
    const previous = listed.current;
    const before = previous.flatMap(group => group.entries);
    lostFocus.current = null;
    listed.current = groups;
    const root = rootRef.current;
    if (!lost || !root) return;
    const doc = root.ownerDocument;
    if (doc.activeElement && doc.activeElement !== doc.body) return;
    const groupOf = new Map(groups.flatMap(group => group.entries.map(entry => [entry.handle, group] as const)));
    const stayed = groupOf.has(lost);
    const next = stayed ? lost
      : before.slice(before.findIndex(entry => entry.handle === lost) + 1).find(entry => groupOf.has(entry.handle))?.handle;
    const group = next && groupOf.get(next);
    let target: HTMLElement | null | undefined = null;
    if (next && group) {
      // The card itself when it stayed or follows in the same group; else the next item of the list
      // takes focus on its first control: a card's clear button, a collapsed stack's clear button,
      // an expanded group's name. A card that moved behind a collapsed stack stands for it: its button.
      const from = previous.find(item => item.entries.some(entry => entry.handle === lost))?.key ?? null;
      const card = stayed || group.key === null || group.entries.length < 2 || group.key === from
        ? root.querySelector(`.cloudlet-center-list [data-cloudlet-motion-key="${motionKey(next)}"]:not([data-cloudlet-place])`) : null;
      const item = group.key === null ? null : root.querySelector(`.cloudlet-center-list > [data-cloudlet-motion-key="${groupKey(group.key)}"]`);
      target = card ? card.querySelector<HTMLElement>('[data-cloudlet-control="clear"]')
        : item?.querySelector<HTMLElement>(stayed ? '.cloudlet-center-more, .cloudlet-center-group-title' : '.cloudlet-center-stack-clear, .cloudlet-center-group-title');
    }
    if (!focusIfVisible(target)) headingRef.current?.focus({ preventScroll: true });
  }, [groups, groupKey, rootRef, headingRef]);
  return lostFocus;
}

/**
 * Speaks the notifications that arrive while the center is open, after a quiet window, in a polite
 * region inserted at each opening and again on the next frame (VoiceOver in Safari ignores a region
 * changed right after its only insertion). What was listed when it opened stays silent, and a
 * closed center (its drawer still leaving, too) has no region at all.
 */
function useArrivals(open: boolean, center: Center, entries: readonly NotificationCenterEntry<ReactNode>[], rootRef: RefObject<HTMLDivElement | null>) {
  const heard = useRef(new Set<NotificationHandle>());
  const listed = useRef(entries);
  const waiting = useRef<NotificationHandle[]>([]);
  const flushRef = useRef<() => void>(() => {});
  useLayoutEffect(() => { listed.current = entries; });
  useEffect(() => {
    if (!open) return;
    heard.current = new Set(listed.current.map(entry => entry.handle));
    const root = rootRef.current!;
    const doc = root.ownerDocument;
    const view = doc.defaultView!;
    const region = liveRegion(doc, 'polite');
    region.dataset.cloudletCenterAnnouncer = '';
    root.after(region);
    const frame = view.requestAnimationFrame?.(() => { if (region.isConnected) root.after(region); });
    let timer: number | undefined;
    flushRef.current = () => {
      if (timer !== undefined) return;
      timer = view.setTimeout(() => {
        timer = undefined;
        const handles = waiting.current.splice(0);
        if (doc.visibilityState === 'hidden') return;
        const current = center.getSnapshot().entries;
        const lines = handles.map(handle => current.find(entry => entry.handle === handle))
          .filter(entry => entry !== undefined).map(entry => announcementText(entry)).filter(Boolean);
        if (!lines.length) return;
        let text = lines.join('. ');
        // The same text again would leave the region unchanged and silent.
        if (region.textContent === text) text += '\u00a0';
        region.replaceChildren(doc.createTextNode(text));
      }, ANNOUNCE);
    };
    return () => {
      flushRef.current = () => {};
      waiting.current = [];
      view.clearTimeout(timer);
      if (frame !== undefined) view.cancelAnimationFrame(frame);
      region.remove();
    };
  }, [open, center, rootRef]);
  useEffect(() => {
    if (!open) return;
    let arrived = false;
    for (const entry of entries) {
      if (heard.current.has(entry.handle)) continue;
      heard.current.add(entry.handle);
      if (entry.content.announcementPriority === 'off') continue;
      waiting.current.push(entry.handle);
      arrived = true;
    }
    if (arrived) flushRef.current();
  }, [open, entries]);
}
