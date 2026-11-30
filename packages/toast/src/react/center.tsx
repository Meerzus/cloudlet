import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore } from 'react';
import type { MouseEvent as ReactMouseEvent, ReactElement, ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { NotificationCenterController, NotificationCenterEntry } from '../contracts/center.js';
import type { CenterPort, FormDraft } from '../contracts/internal.js';
import type { NotificationKind } from '../contracts/notifications.js';
import { getCenterPort } from '../core/center.js';
import type { NotificationCenterLabels, NotificationCenterPart, NotificationCenterProps, UseNotificationCenterResult } from '../center-react.js';
import { Body, defaultLabels as toasterLabels, glyph, Heading, partClasses, slotRenderer } from './card.js';
import type { PartClass } from './card.js';

// The notification center's panel and the hook for the app's button. The panel is a non-modal
// dialog portalled into `document.body`, beside the Toaster's host and on the same layer; its
// cards are the Island's card parts acting through the center's own port, always as the person.
// A closed center renders nothing, and so do the server and the first client render.

type Center = NotificationCenterController<ReactNode>;

const kinds: Record<NotificationKind, string> = { success: 'Success', error: 'Error', info: 'Info', warning: 'Warning', loading: 'In progress' };
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** A card's time is redrawn this often while the center is open. */
const TICK = 30_000;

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
  retry: toasterLabels.retry, cancel: toasterLabels.cancel, cancellationRequested: toasterLabels.cancellationRequested,
};

// The hook and the panel meet through the center: the panel's id for `aria-controls`, and the
// button that opened it, for focus to come back to.
const panelIds = new WeakMap<object, string>();
let nextPanel = 0;
function panelId(center: Center): string {
  let id = panelIds.get(center);
  if (id === undefined) panelIds.set(center, id = `cloudlet-center-${++nextPanel}`);
  return id;
}
const triggers = new WeakMap<object, HTMLElement>();
/** The connected button of `useNotificationCenter` for this center, if any. */
export function centerTrigger(center: Center): HTMLElement | null {
  const element = triggers.get(center);
  return element?.isConnected ? element : null;
}

const port = (center: Center): CenterPort => getCenterPort(center as NotificationCenterController<unknown>);

/** The center's state and the props of the app's button that opens and closes it. */
export function useNotificationCenter(center: Center): UseNotificationCenterResult {
  const snapshot = useSyncExternalStore(center.subscribe, center.getSnapshot, center.getServerSnapshot);
  const ref = useCallback((element: HTMLElement | null) => {
    if (element) triggers.set(center, element);
  }, [center]);
  const onClick = useCallback(() => { port(center).setOpen(!center.getSnapshot().open); }, [center]);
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
  if (!mounted || !snapshot.open) return null;
  return createPortal(<Panel {...props} entries={snapshot.entries} />, document.body);
}

const NO_FORMS: readonly FormDraft[] = Object.freeze([]);
const noForms = () => NO_FORMS;
// A link in a card leaves the record where it is: the center is a history, not a queue.
const navigate = () => {};
const failedFormatters = new WeakSet<object>();
/** Controls that act once: a double click must not run an action, a retry or a clear twice. */
const ONE_SHOT = '[data-cloudlet-control="action"], [data-cloudlet-control="retry"], [data-cloudlet-control="cancel"], [data-cloudlet-control="clear"]';

function subscribeScheme(listener: () => void) {
  const media = globalThis.matchMedia?.('(prefers-color-scheme: dark)');
  media?.addEventListener('change', listener);
  return () => media?.removeEventListener('change', listener);
}
const darkScheme = () => globalThis.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false;

function Panel({ center, side, theme, dir, labels: custom, classNames, entries }: NotificationCenterProps & { entries: readonly NotificationCenterEntry<ReactNode>[] }) {
  const actions = port(center);
  const forms = useSyncExternalStore(actions.subscribe, actions.forms, noForms);
  const dark = useSyncExternalStore(subscribeScheme, darkScheme, () => false);
  const rootRef = useRef<HTMLDivElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), TICK);
    return () => clearInterval(timer);
  }, []);
  // Formatter failures are reported after the render that met them, once per formatter.
  const failures = useRef<unknown[]>([]);
  useEffect(() => {
    for (const error of failures.current.splice(0)) actions.reportDiagnostic({ code: 'formatter-error', source: 'NotificationCenter.labels', message: 'A label formatter failed', error });
  });

  const doc = document;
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

  return <div ref={rootRef} id={id} className={part('center', 'cloudlet-host cloudlet-center')} role="dialog" aria-labelledby={`${id}-title`}
    data-cloudlet-center="" data-side={sideValue} data-theme={themeValue} data-resolved-theme={themeValue === 'system' ? dark ? 'dark' : 'light' : themeValue}
    dir={direction} onClickCapture={onClickCapture}>
    <div className="cloudlet-center-tone" aria-hidden="true" />
    <div className="cloudlet-center-column">
      <div className={part('header', 'cloudlet-center-header')}>
        <h2 ref={headingRef} id={`${id}-title`} tabIndex={-1} className={part('heading', 'cloudlet-center-heading')}>{labels.title}</h2>
        <button type="button" data-cloudlet-control="dismiss" className={part('dismiss', 'cloudlet-close cloudlet-center-dismiss')} aria-label={labels.close}
          onClick={() => actions.setOpen(false)}>{glyph('m4.5 4.5 7 7m0-7-7 7')}</button>
      </div>
      <div className="cloudlet-center-scroll">
        {entries.length
          ? <ul className={part('list', 'cloudlet-center-list')}>{entries.map(entry => <Card key={entry.handle.id} entry={entry} actions={actions}
            form={forms.find(form => form.handle === entry.handle)} part={part} rejectFocus={rejectFocus}
            kind={format(labels.kind, defaultCenterLabels.kind, entry.kind)}
            time={format(labels.time, relative(lang), entry.time, now)} labels={labels} />)}</ul>
          : <p className={part('empty', 'cloudlet-center-empty')}>{labels.empty}</p>}
      </div>
    </div>
  </div>;
}

/** A finite time outside the range of a date has no machine-readable form. */
function isoTime(time: number): string | undefined {
  const date = new Date(time);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

function Card({ entry, actions, form, part, rejectFocus, kind, time, labels }: {
  entry: NotificationCenterEntry<ReactNode>; actions: CenterPort; form: FormDraft | undefined; part: PartClass<NotificationCenterPart>;
  rejectFocus: (previous: EventTarget | null) => void; kind: string; time: string; labels: NotificationCenterLabels;
}) {
  const titleId = `${useId()}-title`;
  const slot = slotRenderer(actions, entry.handle, rejectFocus, 'NotificationCenter.slot');
  return <li className={part('card', 'cloudlet-card')} data-kind={entry.kind}>
    <div className="cloudlet-card-head">
      {kind && <span className="cloudlet-live">{kind}</span>}
      <Heading notification={entry} slot={slot} part={part} titleId={titleId} level="h3" ring="static" />
      <span className="cloudlet-when">
        <time className={part('time', 'cloudlet-time')} dateTime={isoTime(entry.time)}>{time}</time>
        <button type="button" data-cloudlet-control="clear" className={part('clear', 'cloudlet-close cloudlet-card-clear')}
          aria-label={labels.clear} aria-describedby={titleId}
          onClick={() => actions.dismiss(entry.handle, 'close-button')}>{glyph('m4.5 4.5 7 7m0-7-7 7')}</button>
      </span>
    </div>
    <Body notification={entry} form={form} actions={actions} labels={labels} navigate={navigate} slot={slot} part={part} titleId={titleId} />
  </li>;
}
