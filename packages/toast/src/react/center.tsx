import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, version } from 'react';
import type { MouseEvent as ReactMouseEvent, ReactElement, ReactNode, RefObject } from 'react';
import { createPortal } from 'react-dom';
import type {
  NotificationCenterLabels, NotificationCenterOpenOptions, NotificationCenterPart, NotificationCenterProps, NotificationItem, NotificationParts,
  UseNotificationCenterResult,
} from '../center-react.js';
import { glyph, glyphs } from './card.js';
import { appleEngine, BACKDROP_BLURS, BACKDROP_LAYERS, BACKDROP_SCROLL, CenterBackdropLayers, resolveBackdrop, resolveCenterBackdrop, useReducedTransparency, useScrollTint } from './center-backdrop.js';
import { attachCenterGestures } from './center-gestures.js';
import { useTwoStepClear } from './center-clear.js';
import type { TwoStepClear } from './center-clear.js';
import { cascadeDelay, createCenterMotion, LAG_CARDS, resolveCenterMotion, restClip, stackLook, stackVisual } from './center-motion.js';
import type { CenterMotion, StackBox } from './center-motion.js';
import { focusIfVisible } from './focus.js';
import { watchReducedMotion } from './reduced.js';

// The notification center's panel and the hook for the app's buttons. The panel shows the app's
// own list of notifications: it keeps no notification of its own and never changes the list;
// dismissing, clearing, actions and reading go back to the app through callbacks, and each new
// array is laid out against the previous one. It is a non-modal dialog portalled into
// `document.body`; a closed center renders nothing once its drawer has left, and so do the server
// and the first client render.
//
// The drawer slides in from its edge and out on one interruptible position spring, the cards
// trailing each other; a card that arrives while the center is open grows in at the top, one the
// app took out leaves as an inert copy while the others move to their places. Every frame is
// written through the panel's own CSSOM rules, never a style attribute. A closing panel is inert
// and hidden from assistive technology at once; it leaves the document when its drawer has left.
//
// Two fingers or a finger towards the edge drag the drawer shut; away from the edge on a card they
// ask the app to dismiss it (react/center-gestures.ts). The list scrolls natively.
//
// Notifications with one `group` form a group: two or more are a stack that a click expands into
// its cards under a heading row, and "Show less" collapses again. Its cards spread out of the stack
// and gather back into it on the stack's springs, from where they are and as fast as they go, so a
// click mid-way turns them; the heading row and the button under the stack swap with a blur. Every
// group is collapsed again when the center opens.
//
// A center has as many buttons as the app spreads the hook's props on. While it is open the panel
// owns Escape (focus in it, on one of its buttons or on the body) and a primary press outside it
// and its buttons closes it, letting the press through to the page. Focus goes to its heading when
// it opens; when it closes from inside, back to the button that opened it, else to what had focus
// before, else to its first button. A notification that arrives while it is open is spoken in its
// own polite live region.

const kinds: Record<string, string> = { success: 'Success', error: 'Error', info: 'Info', warning: 'Warning', loading: 'In progress' };
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** A card's time is redrawn this often while the center is open. */
const TICK = 30_000;
/** Arrivals are spoken together after this quiet window, as in the Toaster's announcer. */
const ANNOUNCE = 300;
/**
 * A swiped card's fling is used by a copy that leaves this soon after the swipe asked to dismiss it,
 * also once the card has sprung back to its place.
 */
const FLING_WINDOW = 600;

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
  if (!Number.isFinite(time)) return '';
  const age = Math.max(0, now - time);
  if (age < MINUTE) return 'now';
  if (age < HOUR) return `${Math.floor(age / MINUTE)}m`;
  if (age < DAY) return `${Math.floor(age / HOUR)}h`;
  if (age < 7 * DAY) return `${Math.floor(age / DAY)}d`;
  return shortDate(time, lang);
};

export const defaultCenterLabels: NotificationCenterLabels = {
  title: 'Notifications', close: 'Close notifications', clear: 'Clear notification', empty: 'No notifications',
  kind: kind => kinds[kind] ?? '', unread: 'Unread', time: relative(''),
  group: key => key, more: (label, count) => `${label} · ${count} more`, stack: (label, count) => `${label}, ${count} notifications`,
  showLess: 'Show less',
  clearGroup: 'Clear', clearGroupConfirm: count => `Clear ${count}`, clearStack: label => `Clear ${label}`,
  clearAll: 'Clear all', clearAllConfirm: count => `Clear ${count}`,
};

/**
 * What the hook and the panel share for one center: the panel's id for `aria-controls`, the
 * center's buttons, the one whose click opened it (for focus to come back to), and its state.
 */
interface CenterLink {
  readonly id: string;
  readonly buttons: Set<HTMLElement>;
  opener: HTMLElement | null;
  readonly isOpen: () => boolean;
  readonly request: (open: boolean) => void;
}
/** By the hook's `setOpen`, the one function of its result that never changes. */
const links = new WeakMap<object, CenterLink>();

/** The center's buttons: the elements a hook's ref holds. One that left the document is not a button. */
function centerButtons(link: CenterLink): HTMLElement[] {
  return [...link.buttons].filter(element => element.isConnected);
}
/** The same, in the document's order. */
function buttonsInOrder(link: CenterLink): HTMLElement[] {
  return centerButtons(link).sort((a, b) => a.compareDocumentPosition(b) & a.DOCUMENT_POSITION_FOLLOWING ? -1 : 1);
}

/**
 * The ref and the click of one `useNotificationCenter()`. Every element the ref is given is a
 * button of the center until the ref lets it go, so the same props work on several buttons.
 *
 * React takes an element back by calling the ref with `null`, which does not say which element, and
 * a ref function of the app that changes at every render lets the button go and gives it back in
 * the same commit. So a `null` is settled once the commit is over: the elements that came back
 * stay; else the hook's only button goes, or all of them when as many `null`s came as it holds
 * buttons; short of that the one that left is told from the others by having left the document, or,
 * when the others came back in the commit, by not coming back. A ref of the app that never passes `null` on leaves its element to that last rule alone.
 *
 * React 19 and later call the cleanup a ref returns in place of `null`, which names the element: the
 * hook's own ref returns one there, so a button that keeps its place in the document but loses the
 * props is let go at once. React 18 would warn about the returned function, so it gets none.
 */
function connectButtons(link: CenterLink) {
  const own = link.buttons;
  /** `null`s heard in this commit that no element has come back for. */
  let released = 0;
  /** Elements given back in this commit after a `null`: the app's ref changes at every render. */
  const returned = new Set<HTMLElement>();
  let settling = false;
  const settle = () => {
    settling = false;
    for (const element of [...own]) {
      if (element.isConnected) continue;
      own.delete(element);
      released -= 1;
    }
    if (released > 0 && released >= own.size) own.clear();
    else if (released > 0 && returned.size) {
      // Every button that stayed came back: the ones that did not are those the `null`s let go.
      const others = [...own].filter(element => !returned.has(element));
      if (others.length === released) for (const element of others) own.delete(element);
    }
    released = 0;
    returned.clear();
  };
  const ref = (element: HTMLElement | null): (() => void) | undefined => {
    if (!element) {
      released += 1;
      if (!settling) queueMicrotask(settle);
      settling = true;
      return undefined;
    }
    // A button that is out of a live document has left for good: the center holds on to none. Its
    // `null` in this commit, if it sent one, is settled with it.
    if (element.isConnected) {
      for (const other of [...own]) {
        if (other.isConnected) continue;
        own.delete(other);
        released = Math.max(0, released - 1);
      }
    }
    if (own.has(element)) released = Math.max(0, released - 1);
    if (settling) returned.add(element);
    own.add(element);
    return cleanups ? () => { own.delete(element); } : undefined;
  };
  // React hands the click its event; a call without one is the hook's only button's.
  const onClick = (event?: { readonly currentTarget: EventTarget | null }) => {
    if (link.isOpen()) { link.request(false); return; }
    const pressed = event?.currentTarget as HTMLElement | null | undefined;
    link.opener = pressed ? own.has(pressed) ? pressed : null : own.size === 1 ? [...own][0]! : null;
    link.request(true);
  };
  return { ref, onClick };
}

/** React 19 and later call a ref's returned cleanup in place of the ref with `null`. */
const cleanups = Number.parseInt(version, 10) >= 19;

/** The panel's id: React's `useId`, without the characters a CSS selector would need escaped. */
function usePanelId(): string {
  return `cloudlet-center-${useId().replace(/[^\w-]/gu, '')}`;
}

/**
 * The center's open state and the props of the app's buttons that open and close it: uncontrolled
 * (`defaultOpen`) or controlled (`open` with `onOpenChange`).
 */
export function useNotificationCenter(options?: NotificationCenterOpenOptions): UseNotificationCenterResult {
  const [inner, setInner] = useState(() => options?.defaultOpen === true);
  const controlled = typeof options?.open === 'boolean';
  const open = controlled ? options!.open! : inner;
  const state = useRef({ open, controlled, onOpenChange: options?.onOpenChange });
  // Read by the callbacks, which never change: the latest props.
  state.current = { open, controlled, onOpenChange: options?.onOpenChange };
  const id = usePanelId();
  const [link] = useState<CenterLink>(() => {
    // A request already made in this task: one press can reach the close button and the press
    // outside, and is asked once. It never stands for the app's answer, which may be no (a
    // controlled `open` the app keeps): the next task reads the open state from the props again.
    let pending: { readonly open: boolean } | null = null;
    const isOpen = () => pending ? pending.open : state.current.open;
    const request = (next: boolean) => {
      if (next === isOpen()) return;
      const current = state.current;
      const made = { open: next };
      pending = made;
      if (!current.controlled) setInner(next);
      current.onOpenChange?.(next);
      // Queued after React's own render of the change, so the props say it by then.
      queueMicrotask(() => { if (pending === made) pending = null; });
    };
    return { id, buttons: new Set(), opener: null, isOpen, request };
  });
  const { ref, onClick } = useMemo(() => connectButtons(link), [link]);
  links.set(link.request, link);
  return useMemo(() => ({
    open,
    setOpen: link.request,
    triggerProps: { ref, 'aria-expanded': open, 'aria-controls': open ? link.id : undefined, 'aria-haspopup': 'dialog' as const, onClick },
  }), [open, link, ref, onClick]);
}

const subscribeMount = () => () => {};
const clientMounted = () => true;
const serverMounted = () => false;

/**
 * The notification center's panel. Mount it once, anywhere under the app; it portals itself. Its
 * open state comes from `center` (`useNotificationCenter()`), else from its own `open`,
 * `defaultOpen` and `onOpenChange`.
 */
export function NotificationCenter(props: NotificationCenterProps): ReactElement | null {
  const own = useNotificationCenter({ open: props.open, defaultOpen: props.defaultOpen, onOpenChange: props.onOpenChange });
  const state = props.center ?? own;
  // A center of another shape than the hook's result keeps its own `open` and `setOpen`.
  const link = links.get(state.setOpen) ?? links.get(own.setOpen)!;
  const open = state.open === true;
  const mounted = useSyncExternalStore(subscribeMount, clientMounted, serverMounted);
  // The panel stays while its drawer leaves; it goes when the closing spring has settled.
  const [shown, setShown] = useState(false);
  if (open && !shown) setShown(true);
  const onClosed = useCallback(() => setShown(false), []);
  // A center already open at the first client render is placed, not animated in.
  const placeOpen = useRef(true);
  useLayoutEffect(() => { if (mounted) placeOpen.current = false; });
  if (!mounted || !(shown || open)) return null;
  return createPortal(<Panel {...props} link={link} setOpen={state.setOpen} open={open} instant={placeOpen.current} onClosed={onClosed} />, document.body);
}

/** One notification as the panel lays it out. */
interface Entry {
  readonly id: string;
  readonly item: NotificationItem;
  /** Milliseconds since the epoch; NaN for a time that is not one. */
  readonly time: number;
  /** The item's `group`; null without a nonempty one. */
  readonly group: string | null;
}
/** Entries that share a group key, or one entry that stands alone (`key: null`). */
interface Group {
  readonly key: string | null;
  /** Newest first. */
  readonly entries: readonly Entry[];
  /** Only a group of two entries or more is ever expanded. */
  readonly expanded: boolean;
}

const timeOf = (time: unknown) => typeof time === 'number' ? time : time instanceof Date ? time.getTime() : Number.NaN;
/**
 * The list newest first (of two at the same time, or without one, the earlier in the array first);
 * an item without a string id, or with the id of an earlier one, is left out.
 */
function arrange(notifications: readonly NotificationItem[]): Entry[] {
  const seen = new Set<string>();
  const entries: { entry: Entry; index: number }[] = [];
  (Array.isArray(notifications) ? notifications : []).forEach((item, index) => {
    if (!item || typeof item !== 'object' || typeof item.id !== 'string' || seen.has(item.id)) return;
    seen.add(item.id);
    const group = typeof item.group === 'string' && item.group ? item.group : null;
    entries.push({ entry: { id: item.id, item, time: timeOf(item.time), group }, index });
  });
  const key = (time: number) => Number.isNaN(time) ? -Infinity : time;
  entries.sort((a, b) => key(b.entry.time) - key(a.entry.time) || a.index - b.index);
  return entries.map(({ entry }) => entry);
}
/** The entries gathered by their group, each group where its newest entry stands. */
function gather(entries: readonly Entry[], expanded: ReadonlySet<string>): Group[] {
  const groups: { key: string | null; entries: Entry[] }[] = [];
  const byKey = new Map<string, Entry[]>();
  for (const entry of entries) {
    if (entry.group === null) { groups.push({ key: null, entries: [entry] }); continue; }
    const members = byKey.get(entry.group);
    if (members) { members.push(entry); continue; }
    const fresh = [entry];
    byKey.set(entry.group, fresh);
    groups.push({ key: entry.group, entries: fresh });
  }
  return groups.map(group => ({ ...group, expanded: group.key !== null && group.entries.length >= 2 && expanded.has(group.key) }));
}

/** Controls that act once: a double click must not run an action or a clear twice. */
const ONE_SHOT = '[data-cloudlet-control="action"], [data-cloudlet-control="clear"], '
  // A double click on a two-step button arms it and no more.
  + '[data-cloudlet-control="clear-all"], [data-cloudlet-control="group-clear"], [data-cloudlet-control="stack-clear"]';

function subscribeScheme(listener: () => void) {
  const media = globalThis.matchMedia?.('(prefers-color-scheme: dark)');
  media?.addEventListener('change', listener);
  return () => media?.removeEventListener('change', listener);
}
const darkScheme = () => globalThis.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false;

/** Adds the application's `classNames` part to an own `cloudlet-*` class, never replacing it. */
type PartClass = (part: NotificationCenterPart, own: string) => string;
function partClasses(classNames: NotificationCenterProps['classNames']): PartClass {
  return (part, own) => {
    const extra = classNames?.[part];
    return typeof extra === 'string' && extra.trim() ? `${own} ${extra.trim()}` : own;
  };
}

type PanelProps = NotificationCenterProps & {
  readonly link: CenterLink;
  readonly setOpen: (open: boolean) => void;
  readonly open: boolean;
  /** Place the drawer open without motion when the panel mounts. */
  readonly instant: boolean;
  /** The closing spring settled: the panel can leave the document. */
  readonly onClosed: () => void;
};

/** What a card's controls ask the app for; null where the app gave no callback for it. */
interface Requests {
  readonly dismiss: ((id: string) => void) | null;
  readonly clear: ((ids: readonly string[]) => void) | null;
  readonly action: (id: string, actionId: string) => void;
}

function Panel(props: PanelProps) {
  const { link, side, theme, dir, labels: custom, classNames, nonce, open, notifications } = props;
  const rootRef = useRef<HTMLDivElement>(null);
  // The app's reduced transparency (an ancestor's attribute) or `tint` draw the tone in place of blur.
  const backdrop = resolveBackdrop(props.backdrop, useReducedTransparency(rootRef));
  // The engine is read once, when the panel mounts.
  const [apple] = useState(appleEngine);
  const { layers, scrollTint } = resolveCenterBackdrop(props.motion?.overrides?.backdrop, apple);
  const dark = useSyncExternalStore(subscribeScheme, darkScheme, () => false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!open) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), TICK);
    return () => clearInterval(timer);
  }, [open]);
  // The callbacks of the latest render, behind functions that never change.
  const latest = useRef(props);
  latest.current = props;
  const requests = useMemo(() => ({
    dismiss: (id: string) => {
      const { onDismiss, onClear } = latest.current;
      if (onDismiss) onDismiss(id); else onClear?.([id]);
    },
    clear: (ids: readonly string[]) => {
      const { onDismiss, onClear } = latest.current;
      if (onClear) onClear(ids); else if (onDismiss) for (const id of ids) onDismiss(id);
    },
    action: (id: string, actionId: string) => latest.current.onAction?.(id, actionId),
  }), []);
  const can: Requests = {
    dismiss: props.onDismiss || props.onClear ? requests.dismiss : null,
    clear: props.onClear || props.onDismiss ? requests.clear : null,
    action: requests.action,
  };
  const entries = useMemo(() => arrange(notifications), [notifications]);
  // Expanded groups, all collapsed again at each opening.
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());
  const [wasOpen, setWasOpen] = useState(open);
  if (wasOpen !== open) {
    setWasOpen(open);
    if (open && expanded.size) setExpanded(new Set());
  }
  // A group that left or shrank to one notification is no longer expanded when it comes back.
  const stale = [...expanded].filter(key => entries.filter(entry => entry.group === key).length < 2);
  if (stale.length) setExpanded(new Set([...expanded].filter(key => !stale.includes(key))));
  const groups = useMemo(() => gather(entries, expanded), [entries, expanded]);
  const keys = useMotionKeys(entries);

  const doc = document;
  const { styleRef, stackRef, listRef, exitsRef, leave, texts, folding, setBlur } = useDrawerMotion(props, rootRef, keys, can.dismiss !== null);
  useScrollTint(open, backdrop === 'blur' && scrollTint, rootRef, setBlur);
  useCenterBehaviour(open, props.instant, link, props.setOpen, rootRef, headingRef);
  const groupKey = useGroupKeys(groups);
  const toggle = useGroupToggle(groups, setExpanded, rootRef, groupKey);
  const lostFocus = useRefocus(groups, groupKey, keys, rootRef, headingRef);
  // The two-step buttons shown in this render: Clear all from two notifications, and per group of
  // two or more its heading row's Clear (expanded) or its stack's clear button (collapsed).
  const clearable = can.clear !== null && entries.length >= 2;
  const present = can.clear === null ? [] : groups.flatMap(group => group.key === null || group.entries.length < 2 ? [] : [`${group.expanded ? 'group' : 'stack'}:${group.key}`]);
  if (clearable) present.push(ALL);
  const twoStep = useTwoStepClear(present, open);
  useArrivals(open, entries, keys, rootRef);
  useRead(open, entries, latest);
  const lang = doc.documentElement.lang;
  const labels: NotificationCenterLabels = { ...defaultCenterLabels, time: relative(lang), ...custom };
  function format<Args extends readonly unknown[]>(formatter: (...args: Args) => string, fallback: (...args: Args) => string, ...args: Args): string {
    try {
      const text = formatter(...args);
      if (typeof text !== 'string') throw new TypeError('Label formatter must return a string');
      return text;
    } catch {
      return fallback(...args);
    }
  }
  const sideValue = side === 'left' ? 'left' : 'right';
  const themeValue = theme === 'light' || theme === 'dark' ? theme : 'system';
  const direction = dir ?? (doc.documentElement.dir === 'rtl' ? 'rtl' : 'ltr');
  const part = partClasses(classNames);
  const id = link.id;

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
  const card = (entry: Entry, extra: { lag?: number; place?: StackPlace; level: 'h3' | 'h4'; when?: ReactElement }) =>
    <Card key={`h:${entry.id}`} entry={entry} motionKey={keys.of(entry.id)} requests={can} render={props.renderNotification}
      part={part} lostFocus={lostFocus} leave={leave}
      kind={typeof entry.item.kind === 'string' ? format(labels.kind, defaultCenterLabels.kind, entry.item.kind) : ''}
      time={format(labels.time, relative(lang), entry.time, now)} labels={labels} {...extra} />;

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
            can.clear?.(entries.map(entry => entry.id));
          }} />}
        <span role="status" className="cloudlet-live">{status}</span>
        <button type="button" data-cloudlet-control="dismiss" className={part('dismiss', 'cloudlet-close cloudlet-center-dismiss')} aria-label={labels.close}
          onClick={() => props.setOpen(false)}>{glyph('m4.5 4.5 7 7m0-7-7 7')}</button>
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
              const clear = can.clear;
              return <GroupItem key={`g:${group.key}`} group={group} motionKey={groupKey(group.key)} lag={lag} part={part} card={card}
                name={format(labels.stack, defaultCenterLabels.stack, label, count)} label={label}
                more={format(labels.more, defaultCenterLabels.more, label, count - 1)} showLess={labels.showLess} toggle={toggle}
                clear={labels.clearGroup} clearStack={format(labels.clearStack, defaultCenterLabels.clearStack, label)}
                confirm={format(labels.clearGroupConfirm, defaultCenterLabels.clearGroupConfirm, count)} twoStep={twoStep} lostFocus={lostFocus}
                texts={texts} folding={folding} onClear={clear && (() => clear(group.entries.map(entry => entry.id)))} />;
            })}</ul>
            : <Empty className={part('empty', 'cloudlet-center-empty')} texts={texts}>{labels.empty}</Empty>}
          {/* Cards that left the list leave from here as inert copies, outside the list and its order. */}
          <div ref={exitsRef} className="cloudlet-center-exits" aria-hidden="true" />
        </div>
      </div>
    </div>
  </div>;
}

/**
 * Motion keys by notification id: a card's key names its CSSOM rule and its motion channels, and
 * ids are the app's own strings, which these never need escaping for. The key of an id that left
 * the list is forgotten after the commit; one that comes back gets a new key.
 */
interface MotionKeys {
  readonly of: (id: string) => string;
  /** The listed id a key stands for. */
  readonly idOf: (key: string) => string | null;
}
function useMotionKeys(entries: readonly Entry[]): MotionKeys {
  const [map] = useState(() => new Map<string, string>());
  const [back] = useState(() => new Map<string, string>());
  useLayoutEffect(() => {
    const present = new Set(entries.map(entry => entry.id));
    for (const [id, key] of map) if (!present.has(id)) { map.delete(id); back.delete(key); }
  }, [entries, map, back]);
  return useMemo(() => ({
    of(id: string) {
      let key = map.get(id);
      if (key === undefined) { map.set(id, key = String(++nextMotionKey)); back.set(key, id); }
      return key;
    },
    idOf: (key: string) => back.get(key) ?? null,
  }), [map, back]);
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
    onClick={event => twoStep.press(id, onClear, event.detail)} onBlur={() => twoStep.disarm(id)}>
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
function GroupItem({ group, motionKey: key, lag, part, card, name, label, more, showLess, toggle, clear, clearStack, confirm, twoStep, lostFocus, texts, folding, onClear }: {
  group: Group; motionKey: string; lag: number; part: PartClass;
  card: (entry: Entry, extra: { place?: StackPlace; level: 'h3' | 'h4'; when?: ReactElement }) => ReactElement;
  name: string; label: string; more: string; showLess: string; toggle: (key: string, expanded: boolean, from: Element) => void;
  clear: string; clearStack: string; confirm: string; twoStep: TwoStepClear; lostFocus: RefObject<string | null>;
  /** Null without a clear callback: the group has no two-step buttons. */
  texts: TextMotion; folding: (key: string) => boolean; onClear: (() => void) | null;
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
    if (lostFocus.current === null && item?.contains(item.ownerDocument.activeElement)) lostFocus.current = last.current[last.current.length - 1]!.id;
  }, [lostFocus]);
  const stackId = `stack:${groupKey}`;
  const stackArmed = twoStep.armed === stackId;
  // In place of the top card's time on hover and focus; armed, it grows into a pill that says what it clears.
  const stackClear = onClear && <button type="button" data-cloudlet-control="stack-clear" data-armed={stackArmed}
    className={part('stack-clear', 'cloudlet-close cloudlet-card-clear cloudlet-center-stack-clear')} aria-label={stackArmed ? confirm : clearStack}
    onClick={event => { event.stopPropagation(); twoStep.press(stackId, onClear, event.detail); }} onBlur={() => twoStep.disarm(stackId)}>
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
        {onClear && <TwoStepButton control="group-clear" id={`group:${groupKey}`} twoStep={twoStep} className={part('group-clear', 'cloudlet-clear cloudlet-center-group-clear')}
          label={clear} confirm={confirm} onClear={onClear} />}
      </GroupHeader>}
      <ul className={part('group-list', 'cloudlet-center-group-list')} onClick={onListClick}>
        {entries.map((entry, index) => card(entry, expanded ? { level: 'h4' }
          : index > EDGES ? { place: 'hidden', level: 'h4' } : index ? { place: 'edge', level: 'h4' } : { place: 'top', level: 'h3', ...stackClear ? { when: stackClear } : {} }))}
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
function useGroupKeys(groups: readonly Group[]) {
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
function useGroupToggle(groups: readonly Group[], setExpanded: (change: (expanded: ReadonlySet<string>) => ReadonlySet<string>) => void,
  rootRef: RefObject<HTMLDivElement | null>, groupKey: (key: string) => string) {
  const pending = useRef<{ key: string; expanded: boolean } | null>(null);
  const listed = useRef(groups);
  listed.current = groups;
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
    const group = listed.current.find(item => item.key === key);
    // Only a group of two or more expands, and only a change counts.
    if (!group || group.entries.length < 2 || group.expanded === expanded) return;
    const doc = from.ownerDocument;
    const focused = !!from.closest('.cloudlet-center-group')?.contains(doc.activeElement);
    setExpanded(current => {
      const next = new Set(current);
      if (expanded) next.add(key); else next.delete(key);
      return next;
    });
    if (focused) pending.current = { key: groupKey(key), expanded };
  }, [setExpanded, groupKey]);
}

/** A finite time outside the range of a date has no machine-readable form. */
function isoTime(time: number): string | undefined {
  const date = new Date(time);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

let nextMotionKey = 0;

/** The status icon of a known kind, or the item's own icon; null without either. */
function StatusIcon({ item, part }: { item: NotificationItem; part: PartClass }) {
  const { kind, icon } = item;
  const known = kind === 'loading' || (typeof kind === 'string' && Object.hasOwn(glyphs, kind));
  if ((icon === undefined || icon === null || icon === false) && !known) return null;
  return <div className={part('icon', 'cloudlet-icon')} data-kind={kind} aria-hidden="true">
    {icon !== undefined && icon !== null && icon !== false
      ? <span className="cloudlet-glyph">{icon}</span>
      : kind === 'loading'
        ? <svg viewBox="0 0 16 16" className="cloudlet-glyph cloudlet-spinner"><circle cx="8" cy="8" r="5.5" strokeDasharray="22 13" /></svg>
        : <svg viewBox="0 0 16 16" className="cloudlet-glyph"><path d={glyphs[kind as keyof typeof glyphs]} /></svg>}
  </div>;
}

/**
 * One card. In a collapsed stack (`place`) the top card shows the stack's clear button in place of its
 * own (`when`) and keeps its actions inert, out of Tab and the accessibility tree, while its title and
 * description read; an edge, and a card hidden behind the edges, is inert and hidden altogether. `lag`
 * only on the list's own items: a group trails as one. `render` draws the content from the default parts.
 */
function Card({ entry, motionKey: key, requests, render, part, lostFocus, leave, lag, place, level, when, kind, time, labels }: {
  entry: Entry; motionKey: string; requests: Requests; render: NotificationCenterProps['renderNotification']; part: PartClass;
  lostFocus: RefObject<string | null>;
  leave: (key: string, item: HTMLLIElement) => void; lag?: number | undefined; place?: StackPlace | undefined; level: 'h3' | 'h4';
  /** The top card of a collapsed stack: the stack's clear button in place of the card's own. */
  when?: ReactElement | undefined;
  kind: string; time: string; labels: NotificationCenterLabels;
}) {
  const titleId = `${useId()}-title`;
  const itemRef = useRef<HTMLLIElement>(null);
  const { id, item } = entry;
  // A layout cleanup runs before the item leaves the document: it can still see focus inside it,
  // and its look, for the copy that leaves in its place.
  useLayoutEffect(() => () => {
    const element = itemRef.current;
    if (element?.contains(element.ownerDocument.activeElement)) lostFocus.current = id;
    if (element) leave(key, element);
  }, [id, key, lostFocus, leave]);
  // Native `inert` (React 18 has no prop for it), on every commit: the app's content may change.
  useLayoutEffect(() => {
    const element = itemRef.current;
    if (!element) return;
    element.toggleAttribute('inert', place === 'edge' || place === 'hidden');
    for (const actions of element.querySelectorAll('.cloudlet-actions')) actions.toggleAttribute('inert', place === 'top');
  });
  const unread = item.read === false;
  const Title = level;
  const dismiss = () => requests.dismiss?.(id);
  const action = (actionId: string) => requests.action(id, actionId);
  const icon = <StatusIcon item={item} part={part} />;
  const title = <Title id={titleId} tabIndex={-1} className={part('title', 'cloudlet-title')}>{item.title}</Title>;
  const hasDescription = item.description !== undefined && item.description !== null && item.description !== false && item.description !== '';
  const description = hasDescription ? <div className={part('description', 'cloudlet-description')}>
    {typeof item.description === 'string' || typeof item.description === 'number' ? <p>{item.description}</p> : item.description}
  </div> : null;
  const buttons = Array.isArray(item.actions) ? item.actions.filter(button => button && typeof button.id === 'string') : [];
  const actions = buttons.length ? <div className={part('actions', 'cloudlet-actions')}>
    {buttons.map((button, index) => <button key={button.id} type="button" data-cloudlet-control="action"
      className={index ? part('action', 'cloudlet-action') : `${part('action', 'cloudlet-action')} cloudlet-primary`}
      onClick={() => action(button.id)}>{button.label}</button>)}
  </div> : null;
  const clock = <span className="cloudlet-when">
    <time className={part('time', 'cloudlet-time')} dateTime={isoTime(entry.time)}>{time}</time>
    {!place && requests.dismiss && <button type="button" data-cloudlet-control="clear" className={part('clear', 'cloudlet-close cloudlet-card-clear')}
      aria-label={labels.clear} aria-describedby={titleId} onClick={dismiss}>{glyph('m4.5 4.5 7 7m0-7-7 7')}</button>}
    {place === 'top' && when}
  </span>;
  const iconShown = item.icon !== undefined && item.icon !== null && item.icon !== false
    || item.kind === 'loading' || (typeof item.kind === 'string' && Object.hasOwn(glyphs, item.kind));
  const content = <>
    <div className="cloudlet-card-head">
      <div className="cloudlet-heading">{icon}{title}</div>
      {clock}
    </div>
    {(description || actions) && <div className={part('body', 'cloudlet-body')} data-kind={item.kind}>{description}{actions}</div>}
  </>;
  const parts: NotificationParts = { icon: iconShown ? icon : null, title, description, actions, time: clock, titleId, dismiss, action, content };
  return <li ref={itemRef} className={part('card', place === 'edge' ? `cloudlet-card ${part('edge', 'cloudlet-center-edge')}` : 'cloudlet-card')}
    data-kind={item.kind} data-read={unread ? 'false' : undefined} data-icon={iconShown ? undefined : 'none'}
    data-cloudlet-motion-key={key} data-cloudlet-lag={lag} data-cloudlet-place={place} aria-hidden={place === 'edge' || place === 'hidden' ? true : undefined}>
    {/* Read before the title: the kind, then whether it is unread. */}
    {kind && <span className="cloudlet-live">{kind}</span>}
    {unread && <><span className="cloudlet-live">{labels.unread}</span><span className={part('unread', 'cloudlet-center-unread')} aria-hidden="true" /></>}
    {render ? render(item, parts) : content}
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
function useDrawerMotion(props: PanelProps, rootRef: RefObject<HTMLDivElement | null>, keys: MotionKeys, swipeable: boolean) {
  const styleRef = useRef<HTMLStyleElement>(null);
  const stackRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const exitsRef = useRef<HTMLDivElement>(null);
  const latest = useRef({ props, keys, swipeable });
  const motionRef = useRef<CenterMotion | null>(null);
  const live = useRef<{
    rules: Rules; positions: Places; measured: boolean; leaving: Leaving[]; texts: LeavingText[]; sync: () => void;
    /** Motion keys of every listed record at the last commit. */
    listed: Set<string>;
    /** What the writer needs to know of the cards in groups (refreshed with the places). */
    kinds: CardKinds;
    /** The cards each group last moved, for a click that turns them while they go. */
    folds: Map<string, readonly string[]>;
    /** Release speeds (px per second) of swiped cards and when they were let go, for the copies that leave in their place. */
    flings: Map<string, { readonly velocity: number; readonly direction: 1 | -1; readonly at: number }>; now: () => number; width: () => number; travel: () => number; cancelSwipe: () => void;
    refresh: () => Places;
  } | null>(null);
  useLayoutEffect(() => { latest.current = { props, keys, swipeable }; });

  useLayoutEffect(() => {
    const root = rootRef.current!;
    const doc = root.ownerDocument;
    const view = doc.defaultView!;
    const rules = ruleSet(styleRef.current?.sheet, `#${root.id}`);
    let width = root.offsetWidth || root.getBoundingClientRect().width;
    let overrides = latest.current.props.motion?.overrides;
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
      const sign = latest.current.props.side === 'left' ? -1 : 1;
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
    const calm = watchReducedMotion(root, () => latest.current.props.reducedMotion === true, next => {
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
      write, reducedMotion: calm.reduced, timeScale: latest.current.props.motion?.timeScale, constants,
    });
    motionRef.current = motion;
    writeConstants();
    if (latest.current.props.instant) motion.place(true);
    // The first frame: the drawer at its starting place, before anything paints (under reduced
    // motion it stays in place and fades instead).
    if (!calm.reduced) writeDrawer();
    const flings = new Map<string, { velocity: number; direction: 1 | -1; at: number }>();
    gestures = attachCenterGestures(root, {
      motion, width: () => width, travel: () => constants.travel,
      edge: () => latest.current.props.side === 'left' ? -1 : 1,
      open: () => latest.current.props.open,
      close: () => latest.current.props.setOpen(false),
      idOf: key => latest.current.swipeable ? latest.current.keys.idOf(key) : null,
      dismiss: id => {
        const { onDismiss, onClear } = latest.current.props;
        if (onDismiss) onDismiss(id); else onClear?.([id]);
      },
      fling: (key, velocity, direction) => {
        const at = view.performance.now();
        for (const [other, swiped] of flings) if (at - swiped.at >= FLING_WINDOW) flings.delete(other);
        flings.set(key, { velocity, direction, at });
      },
      now: () => view.performance.now(),
    });
    const state = {
      now: () => view.performance.now(), flings, width: () => width, travel: () => constants.travel, cancelSwipe: () => gestures?.cancel(),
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
        const next = latest.current.props.motion?.overrides;
        if (next !== overrides) { overrides = next; constants = resolveCenterMotion(next); motion.setConstants(constants); writeConstants(); }
        motion.setTimeScale(latest.current.props.motion?.timeScale);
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
    const { notifications } = latest.current.props;
    // Not an array (an app's `data?.items` while it loads): nothing is listed, as `arrange` reads it.
    const listed = new Set((Array.isArray(notifications) ? notifications : []).flatMap(item => {
      const key = item && typeof item.id === 'string' ? latest.current.keys.of(item.id) : null;
      return key === null ? [] : [key];
    }));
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
      // A swiped card flies on away from the edge, past the column, with the speed it was let go with,
      // from wherever its spring back has taken it.
      const swiped = state.flings.get(leaving.key);
      state.flings.delete(leaving.key);
      const fling = swiped && state.now() - swiped.at < FLING_WINDOW
        ? { to: swiped.direction * (state.width() + state.travel()), velocity: swiped.velocity } : undefined;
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
          if (latest.current.props.open && !state.listed.has(key) && place.box?.kind !== 'hidden') motion.enter(key);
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
    // A card leaves once: the latest capture replaces an earlier one. StrictMode's simulated unmount
    // of a card that just mounted captures it after this commit's copies were made, and that capture
    // waits for the next commit; were it the one where the card leaves, two copies under one key
    // would share its exit, and the one whose completion was replaced would stay for good.
    state.leaving = state.leaving.filter(leaving => leaving.key !== key);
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
      // As a card's: the latest capture of one element replaces an earlier one.
      state.texts = state.texts.filter(text => text.element !== element);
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
 * heading at each opening (not when the panel is placed open on its first client render) and, when
 * the center closes while focus is inside the panel or on the body, to the first of these a person
 * can reach: the button whose click opened it, what had focus before it opened, the center's first
 * button in the document. A closing panel (its drawer still leaving) hears nothing.
 */
function useCenterBehaviour(open: boolean, instant: boolean, link: CenterLink, setOpen: (open: boolean) => void,
  rootRef: RefObject<HTMLDivElement | null>, headingRef: RefObject<HTMLHeadingElement | null>) {
  const restored = useRef<HTMLElement | null>(null);
  const first = useRef(instant);
  const close = useRef(setOpen);
  close.current = setOpen;
  // The rendered state: a cleanup that runs with the panel still open is StrictMode's simulated
  // unmount (the effect runs again at once) or the panel leaving while open.
  const shown = useRef(open);
  shown.current = open;
  /** Where focus came from at this opening; StrictMode's second run of the effect is the same opening. */
  const opening = useRef<{ readonly previous: HTMLElement | null; readonly opener: HTMLElement | null } | null>(null);
  /** A restore waiting to see whether the panel was only unmounted for show. */
  const waiting = useRef<(() => void) | null>(null);
  useLayoutEffect(() => {
    if (!open) return;
    waiting.current = null;
    const root = rootRef.current!;
    const doc = root.ownerDocument;
    const view = doc.defaultView!;
    let from = opening.current;
    if (!from) {
      const active = doc.activeElement;
      // The button whose click opened it; the app's own `setOpen(true)` opens with none.
      from = opening.current = {
        previous: active instanceof view.HTMLElement && active !== doc.body && !root.contains(active) ? active : null,
        opener: link.opener,
      };
      if (!first.current) headingRef.current?.focus({ preventScroll: true });
    }
    first.current = false;
    const { previous, opener } = from;
    const owned = (target: EventTarget | null) =>
      target instanceof view.Node && (root.contains(target) || centerButtons(link).some(button => button.contains(target)));
    // Captured on the document, so the center hears Escape first and nothing behind it does.
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing || event.keyCode === 229) return;
      const target = event.target;
      if (target !== doc.body && target !== doc.documentElement && !owned(target)) return;
      event.stopPropagation();
      close.current(false);
    };
    // A primary press outside the panel and every button of the center (each of them toggles it with
    // its click); the press itself goes on to the page.
    const onPointerDown = (event: PointerEvent) => {
      if (event.button !== 0 || event.ctrlKey) return;
      const path = event.composedPath();
      if (path.includes(root) || centerButtons(link).some(button => path.includes(button))) return;
      close.current(false);
    };
    doc.addEventListener('keydown', onKeyDown, true);
    doc.addEventListener('pointerdown', onPointerDown, true);
    return () => {
      doc.removeEventListener('keydown', onKeyDown, true);
      doc.removeEventListener('pointerdown', onPointerDown, true);
      // A layout cleanup runs while the panel is still in the document (closing or unmounting).
      const inside = () => {
        const focused = doc.activeElement;
        return !focused || focused === doc.body || root.contains(focused);
      };
      const restore = () => [opener, previous, ...buttonsInOrder(link)].find(element => focusIfVisible(element)) ?? null;
      if (!shown.current) {
        opening.current = null;
        if (inside()) restored.current = restore();
        return;
      }
      // Still open: StrictMode runs the effect again at once and the panel keeps focus; a panel that
      // leaves while open gives it back once it has gone.
      if (!inside()) return;
      const later = () => {
        if (waiting.current !== later) return;
        waiting.current = null;
        opening.current = null;
        if (inside()) restore();
      };
      waiting.current = later;
      queueMicrotask(later);
    };
  }, [open, link, rootRef, headingRef]);
  // React puts focus back where it was before a commit when that element is still in the document:
  // the closing panel stays for its drawer to leave, so the restored focus is re-applied after it.
  useLayoutEffect(() => {
    const target = restored.current;
    restored.current = null;
    // The button that opened the center is remembered for as long as it is open.
    if (!open) link.opener = null;
    if (open || !target) return;
    if (rootRef.current?.contains(target.ownerDocument.activeElement)) focusIfVisible(target);
  }, [open, link, rootRef]);
}

/**
 * A card that leaves while focus is in it hands focus to the card that followed it in its group, or
 * to the first control of the list's next item (a group cleared from its heading row or its stack
 * reports its last card), else to the panel's heading; a card that only moved (into a group, out of
 * one when it shrank) keeps focus on its own clear button. A card behind a collapsed stack stands for
 * the stack: focus goes to the button under it. The card reports itself from its layout cleanup;
 * this runs after the commit.
 */
function useRefocus(groups: readonly Group[], groupKey: (key: string) => string, keys: MotionKeys,
  rootRef: RefObject<HTMLDivElement | null>, headingRef: RefObject<HTMLHeadingElement | null>): RefObject<string | null> {
  const lostFocus = useRef<string | null>(null);
  const listed = useRef(groups);
  useLayoutEffect(() => {
    const lost = lostFocus.current;
    const previous = listed.current;
    const before = previous.flatMap(group => group.entries);
    lostFocus.current = null;
    listed.current = groups;
    const root = rootRef.current;
    if (lost === null || !root) return;
    const doc = root.ownerDocument;
    if (doc.activeElement && doc.activeElement !== doc.body) return;
    const groupOf = new Map(groups.flatMap(group => group.entries.map(entry => [entry.id, group] as const)));
    const stayed = groupOf.has(lost);
    const next = stayed ? lost
      : before.slice(before.findIndex(entry => entry.id === lost) + 1).find(entry => groupOf.has(entry.id))?.id;
    const group = next === undefined ? undefined : groupOf.get(next);
    let target: HTMLElement | null | undefined = null;
    if (next !== undefined && group) {
      // The card itself when it stayed or follows in the same group; else the next item of the list
      // takes focus on its first control: a card's clear button, a collapsed stack's clear button,
      // an expanded group's name. A card that moved behind a collapsed stack stands for it: its button.
      const from = previous.find(item => item.entries.some(entry => entry.id === lost))?.key ?? null;
      const card = stayed || group.key === null || group.entries.length < 2 || group.key === from
        ? root.querySelector(`.cloudlet-center-list [data-cloudlet-motion-key="${keys.of(next)}"]:not([data-cloudlet-place])`) : null;
      const item = group.key === null ? null : root.querySelector(`.cloudlet-center-list > [data-cloudlet-motion-key="${groupKey(group.key)}"]`);
      // A card without a clear button (no dismiss callback, a custom card) takes focus on its title.
      target = card ? card.querySelector<HTMLElement>('[data-cloudlet-control="clear"]') ?? card.querySelector<HTMLElement>('.cloudlet-title')
        : item?.querySelector<HTMLElement>(stayed ? '.cloudlet-center-more, .cloudlet-center-group-title'
          : '.cloudlet-center-stack-clear, .cloudlet-center-group-title, .cloudlet-center-more');
    }
    if (!focusIfVisible(target)) headingRef.current?.focus({ preventScroll: true });
  }, [groups, groupKey, keys, rootRef, headingRef]);
  return lostFocus;
}

/** An empty, visually hidden, atomic live region, as the Toaster's announcer makes them. */
function liveRegion(doc: Document, priority: 'polite' | 'assertive'): HTMLElement {
  const element = doc.createElement('div');
  element.className = 'cloudlet-announcer';
  element.setAttribute('aria-live', priority);
  element.setAttribute('aria-atomic', 'true');
  return element;
}

/** The text a screen reader hears for a card that arrived: its title and description as shown. */
function cardText(card: Element | null): string {
  if (!card) return '';
  const parts = [card.querySelector('.cloudlet-title'), card.querySelector('.cloudlet-description')];
  const text = parts.map(part => part?.textContent?.trim() ?? '').filter(Boolean);
  return (text.length ? text : [card.textContent?.trim() ?? '']).join('. ').replace(/\s+/gu, ' ');
}

/**
 * Speaks the notifications that arrive while the center is open, after a quiet window, in a polite
 * region inserted at each opening and again on the next frame (VoiceOver in Safari ignores a region
 * changed right after its only insertion). What was listed when it opened stays silent, and a
 * closed center (its drawer still leaving, too) has no region at all.
 */
function useArrivals(open: boolean, entries: readonly Entry[], keys: MotionKeys, rootRef: RefObject<HTMLDivElement | null>) {
  const heard = useRef(new Set<string>());
  const listed = useRef(entries);
  const waiting = useRef<string[]>([]);
  const flushRef = useRef<() => void>(() => {});
  useLayoutEffect(() => { listed.current = entries; });
  useEffect(() => {
    if (!open) return;
    heard.current = new Set(listed.current.map(entry => entry.id));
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
        const ids = waiting.current.splice(0);
        if (doc.visibilityState === 'hidden') return;
        const present = new Set(listed.current.map(entry => entry.id));
        const lines = ids.filter(id => present.has(id))
          .map(id => cardText(root.querySelector(`.cloudlet-center-list [data-cloudlet-motion-key="${keys.of(id)}"]`))).filter(Boolean);
        if (!lines.length) return;
        let text = lines.join('. ');
        // The same text again would leave the region unchanged and silent.
        if (region.textContent === text) text += ' ';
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
  }, [open, keys, rootRef]);
  useEffect(() => {
    if (!open) return;
    let arrived = false;
    for (const entry of entries) {
      if (heard.current.has(entry.id)) continue;
      heard.current.add(entry.id);
      waiting.current.push(entry.id);
      arrived = true;
    }
    if (arrived) flushRef.current();
  }, [open, entries]);
}

/**
 * Reports the unread notifications the person has seen to `onRead`: after a commit with the center
 * open on a visible page, the unread ids listed then, each once per opening (an app that keeps one
 * unread is not asked again until the center opens again). A page that becomes visible again reports
 * what it missed.
 */
function useRead(open: boolean, entries: readonly Entry[], latest: RefObject<NotificationCenterProps>) {
  const reported = useRef(new Set<string>());
  /** The opening `reported` belongs to; StrictMode's second run of the effect is the same opening. */
  const opened = useRef(false);
  const [visible, setVisible] = useState(0);
  useEffect(() => {
    if (!open) { opened.current = false; return; }
    if (!opened.current) reported.current = new Set();
    opened.current = true;
    const onVisibility = () => { if (document.visibilityState !== 'hidden') setVisible(count => count + 1); };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [open]);
  useEffect(() => {
    if (!open || document.visibilityState === 'hidden') return;
    const ids = entries.filter(entry => entry.item.read === false && !reported.current.has(entry.id)).map(entry => entry.id);
    if (!ids.length) return;
    for (const id of ids) reported.current.add(id);
    latest.current?.onRead?.(ids);
  }, [open, entries, visible, latest]);
}
