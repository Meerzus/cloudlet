import { useEffect, useState, useSyncExternalStore } from 'react';
import { CloudletProvider, Toaster, createCloudlet } from '@cloudlet/toast';
import type { ReactCloudletController } from '@cloudlet/toast';
import { NotificationCenter, useNotificationCenter } from '@cloudlet/toast/center';
import type { NotificationItem, UseNotificationCenterResult } from '@cloudlet/toast/center';
import { BACKDROP_TOKENS_CLASS, BackdropTokens, CenterBackdropPanel, useBackdropScheme, useBackdropTuning } from './center-backdrop-panel.js';
import { backdropOverrides, backdropTokens, backdropQueryDefaults, readBackdropQuery, writeBackdropQuery } from './center-backdrop.js';
import type { BackdropQuery } from './center-backdrop.js';
import { FrameMeterReadout, MeasureSection, useFrameMeter, useFrameMeterWake } from './center-frames-panel.js';
import type { MeasureHooks } from './center-measure.js';
import { CenterMotionPanel, useCenterTuning } from './center-motion-panel.js';
import { centerOverrides } from './center-motion.js';
import { Choice } from './choice.js';
import { fixtureLabels, nonce, pick } from './fixture-kit.js';
import { installMotionPreference } from './motion-preference.js';
import type { MotionPreference } from './motion-preference.js';
import { keepIslandOnLabControls } from './pilot.js';

// `?fixture=center`: the notification center on an app-owned list. The page keeps its notifications
// in a store of its own, as an app would keep what it fetched; "REST fetch" and the "WebSocket"
// switch simulate the two ways they arrive, and the center's callbacks (dismiss, clear, action,
// read) change the store, which hands the center a new array.

const groups = [['none', 'None'], ['Deploys', 'Deploys'], ['mail', 'mail'], ['builds', 'builds'], ['chat', 'chat']] as const;
type Group = typeof groups[number][0];
const sides = [['right', 'Right'], ['left', 'Left']] as const;
const themes = [['system', 'System'], ['light', 'Light'], ['dark', 'Dark']] as const;
const directions = [['ltr', 'LTR'], ['rtl', 'RTL']] as const;
const motions = [['system', 'As the system'], ['reduce', 'Reduce · emulated'], ['full', 'Full · explicit']] as const;
/** How the page answers a dismiss or a clear: at once, as an optimistic app does, or once its "server" confirms. */
const confirms = [['now', 'At once'], ['server', 'After the server · 800 ms'], ['never', 'Never']] as const;
type Confirm = typeof confirms[number][0];
type Option<T extends readonly (readonly [string, string])[]> = T[number][0];

/** The display switches live in the address, so a reload or a shared link opens the same page. */
interface Display {
  readonly side: Option<typeof sides>;
  readonly theme: Option<typeof themes>;
  readonly dir: Option<typeof directions>;
  readonly motion: MotionPreference;
  /** The `reducedMotion` prop of the Toaster and the center. */
  readonly reduced: boolean;
  /** `data-reduced-motion` on `<html>`, an ancestor of both portals. */
  readonly ancestor: boolean;
  /** The "Backdrop" section's switches. */
  readonly backdrop: BackdropQuery;
}
const defaults: Display = { side: 'right', theme: 'system', dir: 'ltr', motion: 'system', reduced: false, ancestor: false, backdrop: backdropQueryDefaults };
const values = <T extends readonly (readonly [string, string])[]>(options: T) => options.map(([value]) => value) as Option<T>[];
function readDisplay(params: URLSearchParams): Display {
  return {
    side: pick(params.get('side'), values(sides), defaults.side),
    theme: pick(params.get('theme'), values(themes), defaults.theme),
    dir: pick(params.get('dir'), values(directions), defaults.dir),
    motion: pick(params.get('motion'), values(motions), defaults.motion),
    reduced: params.get('reduced') === '1',
    ancestor: params.get('ancestor') === '1',
    backdrop: readBackdropQuery(params),
  };
}
function writeDisplay(display: Display) {
  const url = new URL(location.href);
  for (const key of ['side', 'theme', 'dir', 'motion'] as const) {
    if (display[key] === defaults[key]) url.searchParams.delete(key); else url.searchParams.set(key, display[key]);
  }
  for (const key of ['reduced', 'ancestor'] as const) {
    if (display[key]) url.searchParams.set(key, '1'); else url.searchParams.delete(key);
  }
  writeBackdropQuery(url.searchParams, display.backdrop);
  if (url.href !== location.href) history.replaceState(history.state, '', url);
}

const MINUTE = 60 * 1000;
/**
 * "Fill 20": a long list over a month, every time format of the cards, a few with actions and some
 * unread. "Fill 20 · groups" adds the same notifications with their `group`: three "Deploys" and two
 * "mail" stand as stacks of three and of two, the rest alone (or in the Group switch's group).
 */
const FILL: readonly { readonly title: string; readonly description: string; readonly kind?: 'success' | 'warning' | 'error'; readonly ago: number; readonly act?: 'undo' | 'reply'; readonly group?: string; readonly unread?: boolean }[] = [
  { title: 'Anna replied', description: 'Sounds good, see you at 7.', ago: 1, act: 'reply', unread: true },
  { title: 'Build 482 passed', description: 'main · 3 min 12 s', kind: 'success', ago: 4, group: 'Deploys', unread: true },
  { title: 'Message archived', description: 'The thread moved to the archive.', ago: 12, act: 'undo', group: 'mail' },
  { title: 'Deploy failed', description: 'staging · health check timed out', kind: 'error', ago: 35, group: 'Deploys', unread: true },
  { title: 'Storage almost full', description: '92 % of 50 GB used.', kind: 'warning', ago: 62 },
  { title: 'New sign-in', description: 'Safari on macOS, Berlin', ago: 2 * 60 },
  { title: 'Invoice paid', description: 'November · 3 seats', kind: 'success', ago: 3 * 60 },
  { title: 'Mark mentioned you', description: 'in “Launch checklist”', ago: 5 * 60, act: 'reply', group: 'mail' },
  { title: 'Backup finished', description: '1 284 files', kind: 'success', ago: 8 * 60 },
  { title: 'Review requested', description: 'feat: drawer motion', ago: 24 * 60 },
  { title: 'Calendar', description: 'Design review moved to Friday.', ago: 27 * 60 },
  { title: 'Payment method expires', description: 'Update it before December.', kind: 'warning', ago: 2 * 24 * 60 },
  { title: 'Weekly report', description: '12 tasks done, 3 left.', ago: 3 * 24 * 60 },
  { title: 'Lena shared a file', description: 'brand-assets.zip', ago: 4 * 24 * 60 },
  { title: 'Sync error', description: 'Two files could not be uploaded.', kind: 'error', ago: 6 * 24 * 60 },
  { title: 'Release 1.4.1', description: 'The changelog is ready.', kind: 'success', ago: 8 * 24 * 60, group: 'Deploys' },
  { title: 'Team invite accepted', description: 'Oleg joined the workspace.', ago: 10 * 24 * 60 },
  { title: 'Trial ends soon', description: 'Four days left.', kind: 'warning', ago: 14 * 24 * 60 },
  { title: 'Welcome', description: 'Your workspace is ready.', ago: 20 * 24 * 60 },
  { title: 'Account created', description: 'Thanks for signing up.', kind: 'success', ago: 30 * 24 * 60 },
];
const ACTIONS = { undo: [{ id: 'undo', label: 'Undo' }], reply: [{ id: 'reply', label: 'Reply' }, { id: 'mute', label: 'Mute' }] } as const;
/** What the simulated socket sends, in turn. */
const MESSAGES: readonly { readonly title: string; readonly description: string; readonly kind?: 'success' | 'warning' | 'error' | 'info'; readonly group?: string }[] = [
  { title: 'New comment', description: 'Anna replied to your post.', group: 'chat' },
  { title: 'Build 483 passed', description: 'main · 2 min 58 s', kind: 'success', group: 'builds' },
  { title: 'Mark sent a file', description: 'roadmap.pdf', group: 'chat' },
  { title: 'Disk usage high', description: '81 % of 50 GB used.', kind: 'warning' },
  { title: 'Build 484 failed', description: 'lint · 3 errors', kind: 'error', group: 'builds' },
];
const LOG_LIMIT = 12;
/** "Deploys ×3": three notifications of the group "Deploys", this far apart. */
const DEPLOY_GAP = 400;
const DEPLOYS = [
  { title: 'Deploy started', description: 'production · build 483', kind: 'info' as const },
  { title: 'Health checks passed', description: 'production · 12 of 12 instances', kind: 'success' as const },
  { title: 'Deploy finished', description: 'production · build 483 is live', kind: 'success' as const },
];
/** The simulated REST endpoint answers after this long; the socket sends a message this often. */
const FETCH_DELAY = 600;
const SOCKET_EVERY = 2500;
const SERVER_DELAY = 800;

/** The app's own list of notifications, outside React, as a store of fetched data would be. */
function createNotificationStore() {
  let items: readonly NotificationItem[] = [];
  const listeners = new Set<() => void>();
  const set = (next: readonly NotificationItem[]) => { items = next; for (const listener of listeners) listener(); };
  return {
    subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    get: () => items,
    /** New ones first; an id already listed is replaced in place, as a refetch does. */
    upsert(next: readonly NotificationItem[]) {
      const byId = new Map(next.map(item => [item.id, item]));
      set([...next.filter(item => !items.some(old => old.id === item.id)), ...items.map(item => byId.get(item.id) ?? item)]);
    },
    remove(ids: readonly string[]) { set(items.filter(item => !ids.includes(item.id))); },
    markRead(ids: readonly string[]) { set(items.map(item => ids.includes(item.id) && item.read === false ? { ...item, read: true } : item)); },
    clear() { set([]); },
  };
}
type Store = ReturnType<typeof createNotificationStore>;

type Preference = ReturnType<typeof installMotionPreference>;

/**
 * `?fixture=center`: a Toaster and the notification center over the page's own list, with the
 * "Center" panel (the bell, opening, the list's sources, how the page answers a dismiss), the list as
 * text, the center's callbacks as a log, "Display", "Backdrop" and "Center motion".
 */
export function createCenterFixture() {
  // The emulated media preference goes in before anything renders: the Toaster reads it on mount.
  const preference = installMotionPreference();
  const controller = createCloudlet();
  const store = createNotificationStore();
  return {
    dispose: () => { controller.dispose(); preference.dispose(); },
    element: <CloudletProvider controller={controller}>
      <CenterFixture controller={controller} store={store} preference={preference} />
    </CloudletProvider>,
  };
}

function CenterFixture({ controller, store, preference }: { controller: ReactCloudletController; store: Store; preference: Preference }) {
  const items = useSyncExternalStore(store.subscribe, store.get, store.get);
  const [group, setGroup] = useState<Group>('none');
  const [confirm, setConfirm] = useState<Confirm>('now');
  const [socket, setSocket] = useState(false);
  const [loading, setLoading] = useState(false);
  const [display, setDisplayState] = useState(() => readDisplay(new URLSearchParams(location.search)));
  const setDisplay = <K extends keyof Display>(key: K, value: Display[K]) => setDisplayState(current => ({ ...current, [key]: value }));
  const [{ tuning, timeScale }, setTuning] = useCenterTuning();
  const [backdropTuning, setBackdropTuning] = useBackdropTuning();
  const scheme = useBackdropScheme(display.theme);
  const meter = useFrameMeter();
  useFrameMeterWake(meter, display.backdrop.meter, store.subscribe);
  const center = useNotificationCenter();
  // The center opening or closing wakes the meter as a change of the list does.
  useEffect(() => { if (display.backdrop.meter) meter.poke(); }, [center.open, display.backdrop.meter, meter]);
  const [log, setLog] = useState<readonly string[]>([]);
  const note = (line: string) => setLog(lines => [line, ...lines].slice(0, LOG_LIMIT));
  // A tick re-renders the relative times in the list below.
  const [, setTick] = useState(0);
  const [counter] = useState(() => ({ next: 1, message: 0, timers: new Set<ReturnType<typeof setTimeout>>() }));
  const later = (run: () => void, ms: number) => {
    const timer = setTimeout(() => { counter.timers.delete(timer); run(); }, ms);
    counter.timers.add(timer);
  };
  useEffect(() => () => { for (const timer of counter.timers) clearTimeout(timer); counter.timers.clear(); }, [counter]);

  useEffect(() => keepIslandOnLabControls(window), []);
  useEffect(() => { writeDisplay(display); }, [display]);
  useEffect(() => { preference.set(display.motion); }, [preference, display.motion]);
  // The page follows the chosen theme, so a dark drawer is judged on a dark page.
  useEffect(() => {
    document.documentElement.dataset.centerPage = display.theme;
    return () => { delete document.documentElement.dataset.centerPage; };
  }, [display.theme]);
  useEffect(() => {
    if (!display.ancestor) return;
    document.documentElement.setAttribute('data-reduced-motion', '');
    return () => document.documentElement.removeAttribute('data-reduced-motion');
  }, [display.ancestor]);
  // The busy page lies under the whole document: <body> becomes its containing block.
  useEffect(() => {
    if (display.backdrop.page !== 'busy') return;
    document.documentElement.dataset.centerBusy = '';
    return () => { delete document.documentElement.dataset.centerBusy; };
  }, [display.backdrop.page]);
  useEffect(() => {
    if (!display.backdrop.transparency) return;
    document.documentElement.setAttribute('data-reduced-transparency', '');
    return () => document.documentElement.removeAttribute('data-reduced-transparency');
  }, [display.backdrop.transparency]);
  useEffect(() => {
    const timer = setInterval(() => setTick(tick => tick + 1), 1000);
    return () => clearInterval(timer);
  }, []);

  const nextId = (prefix: string) => `${prefix}-${counter.next++}`;
  const grouped = () => (group === 'none' ? {} : { group });
  /** One message of the simulated socket: it arrives unread, now. */
  const push = () => {
    const message = MESSAGES[counter.message++ % MESSAGES.length]!;
    const id = nextId('ws');
    store.upsert([{ id, title: message.title, description: message.description, time: Date.now(), read: false,
      ...(message.kind ? { kind: message.kind } : {}), ...(group === 'none' ? message.group ? { group: message.group } : {} : { group }) }]);
    note(`socket ${id}`);
  };
  useEffect(() => {
    if (!socket) return;
    const timer = setInterval(push, SOCKET_EVERY);
    return () => clearInterval(timer);
    // `push` reads the Group switch through the render it was made in: the interval restarts with it.
  }, [socket, group]);
  /** A page of the simulated REST endpoint: three older notifications, after a moment. */
  const fetchPage = () => {
    setLoading(true);
    note('GET /notifications');
    later(() => {
      const now = Date.now();
      const page: NotificationItem[] = [
        { id: nextId('rest'), title: 'Invoice ready', description: 'November is ready to download.', time: now - 2 * 60 * MINUTE, read: false, ...grouped() },
        { id: nextId('rest'), title: 'Password changed', description: 'From Safari on macOS.', kind: 'warning', time: now - 26 * 60 * MINUTE, ...grouped() },
        { id: nextId('rest'), title: 'Welcome back', description: 'Here is what you missed.', kind: 'info', time: now - 3 * 24 * 60 * MINUTE, ...grouped() },
      ];
      store.upsert(page);
      setLoading(false);
      note(`200 · ${page.length} notifications`);
    }, FETCH_DELAY);
  };
  /** Three notifications of the group "Deploys", a moment apart. */
  const deploys = () => {
    DEPLOYS.forEach((item, index) => {
      const add = () => {
        const id = nextId('deploy');
        store.upsert([{ id, title: item.title, description: item.description, kind: item.kind, group: 'Deploys', time: Date.now(), read: false }]);
        note(`socket ${id}`);
      };
      if (index === 0) add(); else later(add, index * DEPLOY_GAP);
    });
  };
  const fill = (withGroups: boolean) => {
    const now = Date.now();
    store.upsert(FILL.map(item => ({
      id: nextId('fill'), title: item.title, description: item.description, time: now - item.ago * MINUTE,
      ...(item.kind ? { kind: item.kind } : {}), ...(item.act ? { actions: ACTIONS[item.act] } : {}),
      ...(item.unread ? { read: false } : {}), ...(withGroups && item.group ? { group: item.group } : grouped()),
    })));
    note(`filled ${FILL.length}`);
  };
  /** The page answers a dismiss or a clear as the Confirm switch says. */
  const remove = (ids: readonly string[], what: string) => {
    note(`${what} ${ids.join(', ')}`);
    if (confirm === 'now') store.remove(ids);
    else if (confirm === 'server') later(() => { store.remove(ids); note(`removed ${ids.join(', ')}`); }, SERVER_DELAY);
  };
  const onAction = (id: string, action: string) => {
    note(`action ${id} · ${action}`);
    // Undo is done once it ran: the page takes the notification out; the others stay.
    if (action === 'undo') store.remove([id]);
  };
  const onRead = (ids: readonly string[]) => {
    note(`read ${ids.join(', ')}`);
    store.markRead(ids);
  };
  const backdrop = backdropOverrides(backdropTuning, display.backdrop);
  const motion = { timeScale, overrides: { ...centerOverrides(tuning), ...Object.keys(backdrop).length ? { backdrop } : {} } };
  const motionProps = { theme: display.theme, dir: display.dir, reducedMotion: display.reduced, ...(nonce() ? { nonce: nonce()! } : {}) };
  const unread = items.filter(item => item.read === false).length;

  /** "Measure" drives this page: the center, "Fill 20" and the Backdrop switches (on the busy page), put back when it ends. */
  const measureHooks = (): Omit<MeasureHooks, 'onProgress' | 'signal'> => {
    const before = display.backdrop;
    return {
      view: window, meter, fill: () => fill(false),
      open: () => center.setOpen(true),
      close: () => center.setOpen(false),
      setVariant: query => setDisplayState(current => ({ ...current, backdrop: { ...current.backdrop, ...query, page: 'busy' } })),
      restore: () => setDisplayState(current => ({ ...current, backdrop: before })),
    };
  };
  const measureExtra = () => ({
    page: 'busy', side: display.side, theme: display.theme, motion: display.motion, entries: store.get().length,
    // The tokens the knobs write (none: the package's own) and the layer count Progressive takes.
    tokens: Object.fromEntries(backdropTokens(backdropTuning)), progressiveLayers: backdropTuning.layers,
  });

  const now = Date.now();
  return <>
    {display.backdrop.page === 'busy' && <BusyPage />}
    <main className="center-fixture" data-side={display.side} data-page={display.backdrop.page}>
      <p className="eyebrow">Notification center</p>
      <h1>Center on the app&apos;s list</h1>
      <p>The page keeps its own notifications, as an app keeps what it fetched; the center shows them and asks the page to dismiss, clear, run an action or mark them read.</p>
      <p className="note">A press on this page&apos;s panels keeps the center open, so it can be driven and tuned while it shows; a press anywhere else closes it, as in an app.</p>
      <section aria-labelledby="center-panel" data-lab-keep-island="">
        <h2 id="center-panel">Center</h2>
        <div className="controls">
          <Bell center={center} unread={unread} />
          <label className="center-toggle"><input type="checkbox" checked={center.open}
            onChange={event => center.setOpen(event.target.checked)} />Center open</label>
          <button type="button" disabled={loading} onClick={fetchPage}>{loading ? 'Fetching…' : 'REST fetch'}</button>
          <label className="center-toggle"><input type="checkbox" checked={socket} onChange={event => setSocket(event.target.checked)} />WebSocket</label>
          <button type="button" onClick={push}>Socket message</button>
          <button type="button" onClick={deploys}>Deploys ×3</button>
          <button type="button" onClick={() => fill(false)}>Fill {FILL.length}</button>
          <button type="button" onClick={() => fill(true)}>Fill {FILL.length} · groups</button>
          <button type="button" onClick={() => store.markRead(store.get().map(item => item.id))}>Mark all read</button>
          <button type="button" onClick={() => { store.clear(); note('cleared by the page'); }}>Empty the list</button>
        </div>
        <div className="center-choices">
          <Choice label="Group" value={group} onChange={setGroup} options={groups} />
          <Choice label="Dismiss" value={confirm} onChange={setConfirm} options={confirms} />
        </div>
        <output data-testid="center-state">
          <span data-testid="center-unread">Unread: {unread}</span> · {center.open ? 'open' : 'closed'} · {items.length} notifications
        </output>
        <p className="note">REST fetch answers a page of three older notifications after {FETCH_DELAY} ms; WebSocket sends one every {SOCKET_EVERY / 1000} s, Socket message one now. Dismiss: At once is an optimistic app, After the server removes the notification {SERVER_DELAY} ms later (a swiped card springs back, then leaves), Never keeps it.</p>
      </section>
      <section aria-labelledby="center-display" data-lab-keep-island="" className="center-display">
        <h2 id="center-display">Display</h2>
        <div className="center-choices">
          <Choice label="Side" value={display.side} onChange={value => setDisplay('side', value)} options={sides} />
          <Choice label="Theme" value={display.theme} onChange={value => setDisplay('theme', value)} options={themes} />
          <Choice label="Direction" value={display.dir} onChange={value => setDisplay('dir', value)} options={directions} />
          <Choice label="Motion" value={display.motion} onChange={value => setDisplay('motion', value)} options={motions} />
        </div>
        <div className="center-checks">
          <label><input type="checkbox" checked={display.reduced} onChange={event => setDisplay('reduced', event.target.checked)} />reducedMotion prop</label>
          <label><input type="checkbox" checked={display.ancestor} onChange={event => setDisplay('ancestor', event.target.checked)} />data-reduced-motion on &lt;html&gt;</label>
        </div>
        <p className="note">Theme, direction and reduced motion go to the Toaster and the center alike; the side is physical. Motion emulates the media preference inside this page; the two boxes are the app&apos;s own setting, which only adds calm. Backdrop below: Blur, Tint or None, the blur&apos;s layers, the tone while the page scrolls, <code>data-reduced-transparency</code> and a busy page (<code>backdrop</code>, <code>layers</code>, <code>scrollTint=1</code>, <code>transparency=1</code>, <code>page=busy</code> in the address), with the tokens as knobs.</p>
      </section>
      <CenterBackdropPanel query={display.backdrop} onQuery={value => setDisplay('backdrop', value)} tuning={backdropTuning} onTuning={setBackdropTuning} scheme={scheme}>
        <MeasureSection hooks={measureHooks} extra={measureExtra} />
      </CenterBackdropPanel>
      <CenterMotionPanel tuning={tuning} timeScale={timeScale} onChange={setTuning} />
      <section aria-labelledby="center-toasts" data-lab-keep-island="">
        <h2 id="center-toasts">Toasts</h2>
        <p className="note">The Toaster stays apart from the center: a toast never goes into its list.</p>
        <div className="controls">
          <button type="button" onClick={() => controller.show({ title: 'Saved', kind: 'success' })}>Toast</button>
        </div>
      </section>
      <section aria-labelledby="center-list" data-lab-keep-island="">
        <h2 id="center-list">List</h2>
        {items.length
          ? <ol className="center-entries" data-testid="center-entries">{items.map(item =>
            <li key={item.id} data-testid="center-entry" data-id={item.id} data-read={item.read === false ? 'false' : 'true'}>
              <span><strong>{item.title}</strong> · {[item.group ?? 'no group', ago(Number(item.time), now), item.read === false ? 'unread' : 'read'].join(' · ')}</span>
              <span className="center-entry-actions">
                <button type="button" onClick={() => store.remove([item.id])}>Remove<span className="center-hidden"> {item.title}</span></button>
              </span>
            </li>)}</ol>
          : <p className="note" data-testid="center-empty">The list is empty.</p>}
      </section>
      <section aria-labelledby="center-log" data-lab-keep-island="">
        <h2 id="center-log">Callbacks</h2>
        <ol className="fixture-log" data-testid="center-log">{log.map((line, index) => <li key={`${log.length - index}`}>{line}</li>)}</ol>
      </section>
      {/* Outside the panels, so its press reaches the document as a press on an app's button does. */}
      <p className="center-second">
        <Inbox center={center} unread={unread} />
        <span className="note">A second button of the same center, outside the panels: it opens and closes the center too, and Escape gives focus back to the one that opened it.</span>
      </p>
    </main>
    <Toaster labels={fixtureLabels} {...motionProps} />
    <BackdropTokens tuning={backdropTuning} nonce={nonce()} />
    {display.backdrop.meter && <FrameMeterReadout meter={meter} side={display.side === 'right' ? 'left' : 'right'} />}
    <NotificationCenter center={center} notifications={items} side={display.side} backdrop={display.backdrop.backdrop} motion={motion}
      onDismiss={id => remove([id], 'dismiss')} onClear={ids => remove(ids, 'clear')} onAction={onAction} onRead={onRead}
      classNames={{ center: BACKDROP_TOKENS_CLASS }} {...motionProps} />
  </>;
}

/** A plain "2m" for the list; the cards' own relative time belongs to the drawer. */
function ago(time: number, now: number) {
  const seconds = Math.max(0, Math.floor((now - time) / 1000));
  if (seconds < 60) return `${seconds}s`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m`;
  if (seconds < 86_400) return `${Math.floor(seconds / 3600)}h`;
  return `${Math.floor(seconds / 86_400)}d`;
}

const BUSY_LINE = 'Deploy 4821 finished on production — the quick brown fox jumps over the lazy dog, twice. '.repeat(3);
const BUSY_HEADING = 'Release notes — November · '.repeat(3);
const BUSY_LINES = Array.from({ length: 260 }, (_, index) => index);
const BUSY_HEADINGS = Array.from({ length: 40 }, (_, index) => index);
/**
 * `page=busy`: stripes, diagonals and spots in gradients under lines of text and 64 px headings, at
 * least four screens long and following the page's theme, to judge the blur, its steps and the
 * center's contrast on. Its colours are the ones the center's contrast was measured over; keep them
 * at least as loud. Decoration only: hidden from assistive technology.
 */
function BusyPage() {
  return <div className="center-busy" aria-hidden="true" data-testid="center-busy">
    <div className="center-busy-lines">{BUSY_LINES.map(index => <p key={index}>{BUSY_LINE}</p>)}</div>
    <div className="center-busy-headings">{BUSY_HEADINGS.map(index => <p key={index}>{BUSY_HEADING}</p>)}</div>
  </div>;
}

/** The app's own bell on the center's hook: it opens and closes the drawer and shows the page's unread count. */
function Bell({ center, unread }: { center: UseNotificationCenterResult; unread: number }) {
  return <button type="button" className="center-bell" data-open={center.open} {...center.triggerProps}>
    <svg className="center-bell-icon" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false">
      <path d="M12 3a6 6 0 0 0-6 6v3.6l-1.6 2.7A1 1 0 0 0 5.3 17h13.4a1 1 0 0 0 .9-1.7L18 12.6V9a6 6 0 0 0-6-6Z" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
      <path d="M9.5 19.5a2.5 2.5 0 0 0 5 0" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
    <span>Notifications</span>
    {unread > 0 && <span className="center-bell-count" data-testid="center-bell-count"><span aria-hidden="true">{unread > 99 ? '99+' : unread}</span><span className="center-hidden">, {unread} unread</span></span>}
  </button>;
}

/** A second button of the same center: the same hook's props on another element. */
function Inbox({ center, unread }: { center: UseNotificationCenterResult; unread: number }) {
  return <button type="button" className="center-inbox" data-open={center.open} {...center.triggerProps}>Inbox{unread > 0 && ` (${unread > 99 ? '99+' : unread})`}</button>;
}
