import { useEffect, useState, useSyncExternalStore } from 'react';
import type { ReactNode } from 'react';
import { createAgent } from '@cloudlet/agent';
import type { Agent } from '@cloudlet/agent';
import { CloudletProvider, Toaster, createCloudlet } from '@cloudlet/toast';
import type { AdmissionResult, ClearResult, Diagnostic, MutationResult, OperationHandle, ReactCloudletController } from '@cloudlet/toast';
import { NotificationCenter, createNotificationCenter, useNotificationCenter } from '@cloudlet/toast/center';
import type { NotificationCenterController, NotificationCenterEntry, NotificationCenterOptions, NotificationCenterSpec } from '@cloudlet/toast/center';
import { createAllowGate } from './agent-allow.js';
import type { AllowGate } from './agent-allow.js';
import { CenterAgentSection } from './center-agent-panel.js';
import { BACKDROP_TOKENS_CLASS, BackdropTokens, CenterBackdropPanel, useBackdropScheme, useBackdropTuning } from './center-backdrop-panel.js';
import { backdropOverrides, backdropTokens, backdropQueryDefaults, readBackdropQuery, writeBackdropQuery } from './center-backdrop.js';
import type { BackdropQuery } from './center-backdrop.js';
import { FrameMeterReadout, MeasureSection, useFrameMeter, useFrameMeterWake } from './center-frames-panel.js';
import type { MeasureHooks } from './center-measure.js';
import { CenterMotionPanel, useCenterTuning } from './center-motion-panel.js';
import { centerOverrides } from './center-motion.js';
import { CUSTOM_KEY_SUFFIX, LAB_CENTER_KEY, createDelayedStorage, demoAction, demoData, describeStored, readPersistQuery, reviveDemo, samePersistQuery, summarizeStored, writePersistQuery } from './center-persist.js';
import type { PersistQuery, StorageActivity } from './center-persist.js';
import { Choice } from './choice.js';
import { fixtureLabels, nonce, pick } from './fixture-kit.js';
import { installLabHook } from './lab-hook.js';
import { installMotionPreference } from './motion-preference.js';
import type { MotionPreference } from './motion-preference.js';
import { keepIslandOnLabControls } from './pilot.js';

type Center = NotificationCenterController<ReactNode>;
type Entry = NotificationCenterEntry<ReactNode>;

// No group by default: the drawer's end-to-end tests read a flat list; the others stack.
const groups = [['none', 'None'], ['Deploys', 'Deploys'], ['mail', 'mail'], ['builds', 'builds'], ['chat', 'chat']] as const;
type Group = typeof groups[number][0];
const sides = [['right', 'Right'], ['left', 'Left']] as const;
const themes = [['system', 'System'], ['light', 'Light'], ['dark', 'Dark']] as const;
const directions = [['ltr', 'LTR'], ['rtl', 'RTL']] as const;
const motions = [['system', 'As the system'], ['reduce', 'Reduce · emulated'], ['full', 'Full · explicit']] as const;
/** `key`: the spec's group as it comes; `kind`: the app's own `groupBy`, a group per kind of notification. */
const groupings = [['key', 'key'], ['kind', 'kind']] as const;
type Grouping = typeof groupings[number][0];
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
  /** `groupBy` of the center; a change builds a new controller and center (a center keeps its first settings). */
  readonly groupBy: Grouping;
  /** The "Backdrop" section's switches. */
  readonly backdrop: BackdropQuery;
}
const defaults: Display = { side: 'right', theme: 'system', dir: 'ltr', motion: 'system', reduced: false, ancestor: false, groupBy: 'key', backdrop: backdropQueryDefaults };
const values = <T extends readonly (readonly [string, string])[]>(options: T) => options.map(([value]) => value) as Option<T>[];
function readDisplay(params: URLSearchParams): Display {
  return {
    side: pick(params.get('side'), values(sides), defaults.side),
    theme: pick(params.get('theme'), values(themes), defaults.theme),
    dir: pick(params.get('dir'), values(directions), defaults.dir),
    motion: pick(params.get('motion'), values(motions), defaults.motion),
    reduced: params.get('reduced') === '1',
    ancestor: params.get('ancestor') === '1',
    groupBy: pick(params.get('groupBy'), values(groupings), defaults.groupBy),
    backdrop: readBackdropQuery(params),
  };
}
function writeDisplay(display: Display) {
  const url = new URL(location.href);
  for (const key of ['side', 'theme', 'dir', 'motion', 'groupBy'] as const) {
    if (display[key] === defaults[key]) url.searchParams.delete(key); else url.searchParams.set(key, display[key]);
  }
  for (const key of ['reduced', 'ancestor'] as const) {
    if (display[key]) url.searchParams.set(key, '1'); else url.searchParams.delete(key);
  }
  writeBackdropQuery(url.searchParams, display.backdrop);
  if (url.href !== location.href) history.replaceState(history.state, '', url);
}

/** A record loaded "from the backend" is an hour old, so it sorts below live toasts. */
const BACKEND_AGE = 60 * 60 * 1000;
const MINUTE = 60 * 1000;
/**
 * "Fill 20": a long list over a month, every time format of the cards, a few with an action or a
 * form. "Fill 20 · groups" adds the same records with their `group`: three "Deploys" and two
 * "mail" stand as stacks of three and of two, the rest alone (or in the Group switch's group).
 */
const FILL: readonly { readonly title: string; readonly description: string; readonly kind?: 'success' | 'warning' | 'error'; readonly ago: number; readonly act?: 'command' | 'form'; readonly group?: string }[] = [
  { title: 'Anna replied', description: 'Sounds good, see you at 7.', ago: 1, act: 'form' },
  { title: 'Build 482 passed', description: 'main · 3 min 12 s', kind: 'success', ago: 4, group: 'Deploys' },
  { title: 'Message archived', description: 'The thread moved to the archive.', ago: 12, act: 'command', group: 'mail' },
  { title: 'Deploy failed', description: 'staging · health check timed out', kind: 'error', ago: 35, group: 'Deploys' },
  { title: 'Storage almost full', description: '92 % of 50 GB used.', kind: 'warning', ago: 62 },
  { title: 'New sign-in', description: 'Safari on macOS, Berlin', ago: 2 * 60 },
  { title: 'Invoice paid', description: 'November · 3 seats', kind: 'success', ago: 3 * 60 },
  { title: 'Mark mentioned you', description: 'in “Launch checklist”', ago: 5 * 60, act: 'command', group: 'mail' },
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
const LOG_LIMIT = 12;
/** "Deploys ×3": three notifications of the group "Deploys", this far apart. */
const DEPLOY_GAP = 400;
const DEPLOYS = [
  { title: 'Deploy started', description: 'production · build 483', kind: 'info' as const },
  { title: 'Health checks passed', description: 'production · 12 of 12 instances', kind: 'success' as const },
  { title: 'Deploy finished', description: 'production · build 483 is live', kind: 'success' as const },
];

const pad = (value: number) => String(value).padStart(2, '0');
const clock = (time: number) => {
  const date = new Date(time);
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
};
/** A plain "2m" for the list; the cards' own relative time belongs to the drawer. */
function ago(time: number, now: number) {
  const seconds = Math.max(0, Math.floor((now - time) / 1000));
  if (seconds < 60) return `${seconds}s`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m`;
  if (seconds < 86_400) return `${Math.floor(seconds / 3600)}h`;
  return `${Math.floor(seconds / 86_400)}d`;
}
const describe = (result: AdmissionResult | MutationResult | ClearResult) =>
  result.status === 'created' ? `created ${result.handle.id}`
    : result.status === 'cleared' ? `cleared ${result.count}`
      : result.status === 'rejected' ? `rejected · ${result.reason}` : result.status;

type Preference = ReturnType<typeof installMotionPreference>;

/**
 * `?fixture=center`: one controller with the notification center connected right after it, a
 * Toaster and the "Center" panel — the center's entries as text, its unseen count, toasts of each
 * kind, records "from the backend", opening, clearing and the controller's close events; the
 * NotificationCenter drawer itself, opened by the bell on its hook or by "Center open", with its
 * side, theme, direction and reduced motion, and "Center motion": its numbers live, with presets.
 */
export function createCenterFixture() {
  // The emulated media preference goes in before anything renders: the Toaster reads it on mount.
  const preference = installMotionPreference();
  let builds = 0;
  // "Group by" and "Persist" build a new controller and center: a center keeps the settings of its first call.
  const build = (settings: Settings): Session => {
    builds += 1;
    const id = builds;
    const watch = createWatch();
    const controller = createCloudlet({ onDiagnostic: diagnostic => watch.diagnostic(diagnostic) });
    const custom = settings.persist.storage === 'custom' ? createDelayedStorage(sessionStorage, watch.activity) : null;
    const options: NotificationCenterOptions<ReactNode> = {
      ...(settings.grouping === 'kind' ? { groupBy: (entry: Entry) => entry.kind } : {}),
      ...(settings.persist.persist ? { persist: {
        key: LAB_CENTER_KEY,
        ...(custom ? { storage: custom.storage } : {}),
        ...(settings.persist.revive ? { revive: reviveDemo } : {}),
      } } : {}),
    };
    const center = createNotificationCenter<ReactNode>(controller, Object.keys(options).length ? options : undefined);
    return { id, settings, controller, center, watch };
  };
  const first = new URLSearchParams(location.search);
  let session = build({ grouping: readDisplay(first).groupBy, persist: readPersistQuery(first) });
  const listeners = new Set<() => void>();
  const store: SessionStore = {
    subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    get: () => session,
    configure: (change: Partial<Settings>) => {
      const settings = { ...session.settings, ...change };
      const url = new URL(location.href);
      if (settings.grouping === defaults.groupBy) url.searchParams.delete('groupBy'); else url.searchParams.set('groupBy', settings.grouping);
      writePersistQuery(url.searchParams, settings.persist);
      if (url.href !== location.href) history.replaceState(history.state, '', url);
      if (settings.grouping === session.settings.grouping && sameStoring(settings.persist, session.settings.persist)) {
        // Storage or Revive switched while Persist is off: the same center, only the address changes.
        if (!samePersistQuery(settings.persist, session.settings.persist)) { session = { ...session, settings }; for (const listener of listeners) listener(); }
        return;
      }
      const previous = session;
      session = build(settings);
      for (const listener of listeners) listener();
      // The old tree unmounts with this render; its controller goes once it has.
      setTimeout(() => previous.controller.dispose(), 0);
    },
  };
  // `agent=1`: the "Agent" section and the page's own agent; without it the page has neither.
  const withAgent = first.get('agent') === '1';
  return {
    dispose: () => { session.controller.dispose(); preference.dispose(); },
    element: <CenterRoot store={store} preference={preference} withAgent={withAgent} />,
  };
}

/** Two settings store alike when both keep nothing, or keep the same way. */
const sameStoring = (a: PersistQuery, b: PersistQuery) => (!a.persist && !b.persist) || samePersistQuery(a, b);

const DIAGNOSTIC_LIMIT = 6;
/** What the "Persist" section watches outside React: the controller's last diagnostics and the custom storage's calls. */
interface WatchState { readonly diagnostics: readonly Diagnostic[]; readonly activity: StorageActivity | null }
function createWatch() {
  let state: WatchState = { diagnostics: [], activity: null };
  const listeners = new Set<() => void>();
  const set = (next: WatchState) => { state = next; for (const listener of listeners) listener(); };
  return {
    subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    get: () => state,
    diagnostic: (diagnostic: Diagnostic) => set({ ...state, diagnostics: [diagnostic, ...state.diagnostics].slice(0, DIAGNOSTIC_LIMIT) }),
    activity: (activity: StorageActivity) => set({ ...state, activity }),
  };
}
type Watch = ReturnType<typeof createWatch>;

interface Settings { readonly grouping: Grouping; readonly persist: PersistQuery }
type Session = { readonly id: number; readonly settings: Settings; readonly controller: ReactCloudletController; readonly center: Center; readonly watch: Watch };
interface SessionStore { subscribe: (listener: () => void) => () => void; get: () => Session; configure: (change: Partial<Settings>) => void }
/** The page's agent outlives a new controller and center: the "Agent" section connects each in turn. */
interface PageAgent { readonly agent: Agent; readonly gate: AllowGate }
function createPageAgent(): PageAgent {
  const gate = createAllowGate();
  return { gate, agent: createAgent({ allow: gate.allow }) };
}

function CenterRoot({ store, preference, withAgent }: { store: SessionStore; preference: Preference; withAgent: boolean }) {
  const session = useSyncExternalStore(store.subscribe, store.get, store.get);
  const [page] = useState(() => (withAgent ? createPageAgent() : null));
  useEffect(() => (page ? installLabHook(window, page.agent) : undefined), [page]);
  // A new controller is a new page: its own counters, log and Group switch.
  return <CloudletProvider key={session.id} controller={session.controller}>
    <CenterFixture controller={session.controller} center={session.center} preference={preference} session={session} configure={store.configure} page={page} />
  </CloudletProvider>;
}

function CenterFixture({ controller, center, preference, session, configure, page }: {
  controller: ReactCloudletController; center: Center; preference: Preference; session: Session; configure: (change: Partial<Settings>) => void; page: PageAgent | null;
}) {
  const snapshot = useSyncExternalStore(center.subscribe, center.getSnapshot, center.getServerSnapshot);
  const toaster = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getServerSnapshot);
  const [group, setGroup] = useState<Group>('none');
  const [display, setDisplayState] = useState(() => readDisplay(new URLSearchParams(location.search)));
  const setDisplay = <K extends keyof Display>(key: K, value: Display[K]) => setDisplayState(current => ({ ...current, [key]: value }));
  const [{ tuning, timeScale }, setTuning] = useCenterTuning();
  const [backdropTuning, setBackdropTuning] = useBackdropTuning();
  const scheme = useBackdropScheme(display.theme);
  const meter = useFrameMeter();
  useFrameMeterWake(meter, display.backdrop.meter, center.subscribe);
  const [result, setResult] = useState('—');
  const [log, setLog] = useState<readonly string[]>([]);
  // A tick re-renders the relative times; each render reads the clock itself, so a fresh entry never shows as older.
  const [, setTick] = useState(0);
  const [counter] = useState(() => ({ next: 1, backend: null as NotificationCenterSpec<ReactNode> | null, operations: new Map<string, OperationHandle<void>>(), timers: new Set<ReturnType<typeof setTimeout>>() }));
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
  useEffect(() => controller.onEvent(event => {
    const line = event.type === 'closed' ? `closed ${event.handle.id} · ${event.reason} · ${event.source}`
      : event.type === 'admitted' ? `admitted ${event.handle.id} · ${event.source}`
        : event.type === 'action-failed' ? `action-failed ${event.handle.id} · ${event.message}` : null;
    if (line) setLog(lines => [line, ...lines].slice(0, LOG_LIMIT));
  }), [controller]);

  // Entries brought back from storage keep their ids: a new one skips the numbers they hold.
  const taken = (id: string) => center.getSnapshot().entries.some(entry => entry.handle.id === id)
    || controller.getSnapshot().notifications.some(item => item.handle.id === id);
  const next = (prefix: string) => {
    while (taken(`${prefix}-${counter.next}`)) counter.next += 1;
    const n = counter.next;
    counter.next += 1;
    return { id: `${prefix}-${n}`, n };
  };
  const grouped = () => (group === 'none' ? {} : { group });
  const text = (value: string) => ({ kind: 'text' as const, text: value });
  const report = (value: AdmissionResult | MutationResult | ClearResult) => setResult(describe(value));

  const toasts: readonly (readonly [string, () => AdmissionResult])[] = [
    ['With description', () => {
      const { id, n } = next('comment');
      return controller.show({ id, title: `New comment ${n}`, description: text('Anna replied to your post.'), ...grouped() });
    }],
    ['Saved', () => {
      const { id, n } = next('saved');
      return controller.show({ id, title: `Saved ${n}`, kind: 'success', ...grouped() });
    }],
    ['Saved · center: true', () => {
      const { id, n } = next('saved');
      return controller.show({ id, title: `Saved ${n} for later`, kind: 'success', center: true, ...grouped() });
    }],
    ['Description · center: false', () => {
      const { id, n } = next('local');
      return controller.show({ id, title: `Local hint ${n}`, description: text('Stays out of the center.'), center: false, ...grouped() });
    }],
    ['Command', () => {
      const { id, n } = next('command');
      return controller.show({ id, title: `Message archived ${n}`, description: text('The message moved to the archive.'), ...grouped(),
        action: demoAction('undo'), data: demoData('undo') });
    }],
    ['Command · error', () => {
      const { id, n } = next('command');
      return controller.show({ id, title: `Message archived ${n}`, description: text('Undo fails: the server is offline.'), ...grouped(),
        action: demoAction('undo-fails'), data: demoData('undo-fails') });
    }],
    ['Form', () => {
      const { id, n } = next('form');
      return controller.show({ id, title: `Anna asks ${n}`, description: text('Are you coming tonight?'), ...grouped(),
        action: demoAction('reply'), data: demoData('reply') });
    }],
  ];
  /** Three notifications of the group "Deploys" (with a description, so they reach the center), a moment apart. */
  const deploys = () => {
    DEPLOYS.forEach((item, index) => {
      const show = () => {
        const { id } = next('deploy');
        report(controller.show({ id, title: item.title, description: text(item.description), kind: item.kind, group: 'Deploys' }));
      };
      if (index === 0) { show(); return; }
      const timer = setTimeout(() => { counter.timers.delete(timer); show(); }, index * DEPLOY_GAP);
      counter.timers.add(timer);
    });
  };
  const operation = (succeed: boolean) => {
    const { id, n } = next('upload');
    const handle = controller.track(() => new Promise<void>((resolve, reject) => {
      setTimeout(() => (succeed ? resolve() : reject(new Error('offline'))), 2000);
    }), {
      id, ...grouped(),
      pending: { title: `Uploading ${n}`, description: text('report.pdf') },
      success: { title: `Uploaded ${n}`, description: text('report.pdf is ready.') },
      error: { title: `Upload ${n} failed`, description: text('No connection. Retry when you are online.') },
    });
    void handle.result.catch(() => undefined);
    counter.operations.set(id, handle);
    setResult(`tracked ${id}`);
  };
  /** A link survives a reload without `revive`: it opens the "Persist" section. */
  const link = () => {
    const { id, n } = next('link');
    report(controller.show({ id, title: `Docs updated ${n}`, description: text('The link opens the Persist section.'), ...grouped(),
      action: { kind: 'link', label: 'Open', href: '#center-persist' } }));
  };
  const backend = () => {
    const { id, n } = next('backend');
    counter.backend = { id, title: `From backend ${n}`, description: text('Loaded with the page.'), time: Date.now() - BACKEND_AGE, ...grouped() };
    report(center.add(counter.backend));
  };
  const fill = (withGroups: boolean) => {
    const now = Date.now();
    let added = 0;
    for (const item of FILL) {
      const { id } = next('fill');
      const name = item.act === 'command' ? 'undo' : item.act === 'form' ? 'reply' : null;
      const action = name ? { action: demoAction(name), data: demoData(name) } : {};
      const created = center.add({ id, title: item.title, description: text(item.description), time: now - item.ago * MINUTE,
        ...(item.kind ? { kind: item.kind } : {}), ...action, ...(withGroups && item.group ? { group: item.group } : grouped()) });
      if (created.status === 'created') added += 1;
    }
    setResult(`filled ${added} of ${FILL.length}`);
  };
  const backdrop = backdropOverrides(backdropTuning, display.backdrop);
  const motion = { timeScale, overrides: { ...centerOverrides(tuning), ...Object.keys(backdrop).length ? { backdrop } : {} } };
  const motionProps = { theme: display.theme, dir: display.dir, reducedMotion: display.reduced, ...(nonce() ? { nonce: nonce()! } : {}) };

  /** "Measure" drives this page: the center, "Fill 20" and the Backdrop switches (on the busy page), put back when it ends. */
  const measureHooks = (): Omit<MeasureHooks, 'onProgress' | 'signal'> => {
    const before = display.backdrop;
    return {
      view: window, meter, fill: () => fill(false),
      open: () => { center.open(); },
      close: () => { center.close(); },
      setVariant: query => setDisplayState(current => ({ ...current, backdrop: { ...current.backdrop, ...query, page: 'busy' } })),
      restore: () => setDisplayState(current => ({ ...current, backdrop: before })),
    };
  };
  const measureExtra = () => ({
    page: 'busy', side: display.side, theme: display.theme, motion: display.motion, entries: center.getSnapshot().entries.length,
    // The tokens the knobs write (none: the package's own) and the layer count Progressive takes.
    tokens: Object.fromEntries(backdropTokens(backdropTuning)), progressiveLayers: backdropTuning.layers,
  });

  const now = Date.now();
  return <>
    {display.backdrop.page === 'busy' && <BusyPage />}
    <main className="center-fixture" data-side={display.side} data-page={display.backdrop.page}>
      <p className="eyebrow">Notification center</p>
      <h1>Center memory</h1>
      <p>Toasts that go to the center leave the Toaster after 8 s and stay in the list below. Saved without a description and <code>center: false</code> never reach it.</p>
      <p className="note">A press on this page's panels keeps the center open, so it can be driven and tuned while it shows; a press anywhere else closes it, as in an app.</p>
      <section aria-labelledby="center-panel" data-lab-keep-island="">
        <h2 id="center-panel">Center</h2>
        <div className="controls">
          <Bell center={center} />
          <label className="center-toggle"><input type="checkbox" checked={snapshot.open}
            onChange={event => report(event.target.checked ? center.open() : center.close())} />Center open</label>
          <button type="button" onClick={() => fill(false)}>Fill {FILL.length}</button>
          <button type="button" onClick={() => fill(true)}>Fill {FILL.length} · groups</button>
          <button type="button" onClick={backend}>From backend</button>
          <button type="button" disabled={!counter.backend} onClick={() => counter.backend && report(center.add(counter.backend))}>Load again</button>
          <button type="button" onClick={() => report(center.clear())}>Clear all</button>
        </div>
        <output data-testid="center-state">
          <span data-testid="center-unseen">Unseen: {snapshot.unseen}</span> · {snapshot.open ? 'open' : 'closed'} · {snapshot.entries.length} entries
        </output>
        <output data-testid="center-result">Last result: {result}</output>
        <output data-testid="center-toaster">Toaster: {toaster.notifications.map(item => item.handle.id).join(', ') || 'empty'}</output>
      </section>
      <section aria-labelledby="center-display" data-lab-keep-island="" className="center-display">
        <h2 id="center-display">Display</h2>
        <div className="center-choices">
          <Choice label="Side" value={display.side} onChange={value => setDisplay('side', value)} options={sides} />
          <Choice label="Theme" value={display.theme} onChange={value => setDisplay('theme', value)} options={themes} />
          <Choice label="Direction" value={display.dir} onChange={value => setDisplay('dir', value)} options={directions} />
          <Choice label="Motion" value={display.motion} onChange={value => setDisplay('motion', value)} options={motions} />
          <Choice label="Group by" value={display.groupBy} onChange={grouping => configure({ grouping })} options={groupings} />
        </div>
        <div className="center-checks">
          <label><input type="checkbox" checked={display.reduced} onChange={event => setDisplay('reduced', event.target.checked)} />reducedMotion prop</label>
          <label><input type="checkbox" checked={display.ancestor} onChange={event => setDisplay('ancestor', event.target.checked)} />data-reduced-motion on &lt;html&gt;</label>
        </div>
        <p className="note">Theme, direction and reduced motion go to the Toaster and the center alike; the side is physical. Motion emulates the media preference inside this page; the two boxes are the app's own setting, which only adds calm. Group by <code>kind</code> passes <code>groupBy: entry =&gt; entry.kind</code>; a change starts the page over with a new controller and center. Backdrop below: Blur, Tint or None, the blur's layers, the tone while the page scrolls, <code>data-reduced-transparency</code> and a busy page (<code>backdrop</code>, <code>layers</code>, <code>scrollTint=1</code>, <code>transparency=1</code>, <code>page=busy</code> in the address), with the tokens as knobs.</p>
      </section>
      <PersistPanel session={session} configure={configure} link={link} />
      <CenterBackdropPanel query={display.backdrop} onQuery={value => setDisplay('backdrop', value)} tuning={backdropTuning} onTuning={setBackdropTuning} scheme={scheme}>
        <MeasureSection hooks={measureHooks} extra={measureExtra} />
      </CenterBackdropPanel>
      <CenterMotionPanel tuning={tuning} timeScale={timeScale} onChange={setTuning} />
      <section aria-labelledby="center-toasts" data-lab-keep-island="">
        <h2 id="center-toasts">Toasts</h2>
        <Choice label="Group" value={group} onChange={setGroup} options={groups} />
        <div className="controls">
          {toasts.map(([label, show]) => <button key={label} type="button" onClick={() => report(show())}>{label}</button>)}
          <button type="button" onClick={deploys}>Deploys ×3</button>
          <button type="button" onClick={() => operation(true)}>Operation · success</button>
          <button type="button" onClick={() => operation(false)}>Operation · error</button>
        </div>
      </section>
      {page && <CenterAgentSection agent={page.agent} gate={page.gate} controller={controller} center={center} />}
      <section aria-labelledby="center-list" data-lab-keep-island="">
        <h2 id="center-list">Entries</h2>
        {snapshot.entries.length
          ? <ol className="center-entries" data-testid="center-entries">{snapshot.entries.map(entry =>
            <EntryRow key={entry.handle.id} entry={entry} now={now} retry={retryOf(counter.operations, entry)}
              clear={() => report(controller.dismiss(entry.handle))} />)}</ol>
          : <p className="note" data-testid="center-empty">The center is empty.</p>}
      </section>
      <section aria-labelledby="center-log" data-lab-keep-island="">
        <h2 id="center-log">Events</h2>
        <p className="note">A toast leaving for the center sends no <code>closed</code>; only a record that leaves for good does.</p>
        <ol className="fixture-log" data-testid="center-log">{log.map((line, index) => <li key={`${log.length - index}`}>{line}</li>)}</ol>
      </section>
      {/* Outside the panels, so its press reaches the document as a press on an app's button does. */}
      <p className="center-second">
        <Inbox center={center} />
        <span className="note">A second button of the same center, outside the panels: it opens and closes the center too, and Escape gives focus back to the one that opened it.</span>
      </p>
    </main>
    <Toaster labels={fixtureLabels} {...motionProps} />
    <BackdropTokens tuning={backdropTuning} nonce={nonce()} />
    {display.backdrop.meter && <FrameMeterReadout meter={meter} side={display.side === 'right' ? 'left' : 'right'} />}
    <NotificationCenter center={center} side={display.side} backdrop={display.backdrop.backdrop} motion={motion}
      classNames={{ center: BACKDROP_TOKENS_CLASS }} {...motionProps} />
  </>;
}

const persistModes = [['off', 'Off'], ['on', 'On']] as const;
const storages = [['local', 'Local'], ['custom', 'Custom']] as const;

/** Reads what lies under the key in each storage, straight from it: the custom one's sessionStorage, not its slow getItem. */
function readStored() {
  const read = (storage: Storage, key: string) => { try { return storage.getItem(key); } catch { return null; } };
  return { local: summarizeStored(read(localStorage, LAB_CENTER_KEY)), custom: summarizeStored(read(sessionStorage, LAB_CENTER_KEY + CUSTOM_KEY_SUFFIX)) };
}

/**
 * "Persist": the center keeps its entries under `cloudlet-lab:center` in localStorage or in the
 * slow custom storage, with or without the laboratory's `revive`; "Stored" shows what lies there and
 * "Diagnostics" the controller's last ones.
 */
function PersistPanel({ session, configure, link }: { session: Session; configure: (change: Partial<Settings>) => void; link: () => void }) {
  const query = session.settings.persist;
  const watch = useSyncExternalStore(session.watch.subscribe, session.watch.get, session.watch.get);
  // The center writes in a microtask after its change: read again after it. The custom storage's calls re-render through the watch.
  const [, setVersion] = useState(0);
  const refresh = () => setVersion(version => version + 1);
  useEffect(() => session.center.subscribe(() => { setTimeout(refresh, 0); }), [session.center]);
  // Another tab's write that changes nothing in this center still changes what is stored.
  useEffect(() => {
    window.addEventListener('storage', refresh);
    return () => window.removeEventListener('storage', refresh);
  }, []);
  const stored = readStored();
  const selected = query.storage === 'custom' ? stored.custom : stored.local;
  const set = (change: Partial<PersistQuery>) => configure({ persist: { ...query, ...change } });
  const write = (text: string | null) => {
    const storage = query.storage === 'custom' ? sessionStorage : localStorage;
    const key = query.storage === 'custom' ? LAB_CENTER_KEY + CUSTOM_KEY_SUFFIX : LAB_CENTER_KEY;
    if (text === null) storage.removeItem(key); else storage.setItem(key, text);
    refresh();
  };
  const activity = watch.activity;
  return <section aria-labelledby="center-persist" data-lab-keep-island="" className="center-persist" data-testid="center-persist">
    <h2 id="center-persist">Persist</h2>
    <div className="center-choices">
      <Choice label="Persist" value={query.persist ? 'on' : 'off'} onChange={value => set({ persist: value === 'on' })} options={persistModes} />
      <Choice label="Storage" value={query.storage} onChange={storage => set({ storage })} options={storages} />
    </div>
    <div className="center-checks">
      <label><input type="checkbox" checked={query.revive} onChange={event => set({ revive: event.target.checked })} />Revive</label>
    </div>
    <div className="controls">
      <button type="button" onClick={link}>Link</button>
      <button type="button" onClick={() => write(null)}>Forget storage</button>
      <button type="button" onClick={() => write('not a stored document')}>Spoil storage</button>
      <a className="center-another-tab" href={location.href} target="_blank" rel="noopener" data-testid="center-another-tab">Open another tab</a>
    </div>
    <output data-testid="center-stored" data-storage={query.storage}
      data-entries={selected.entries ?? ''} data-removed={selected.removed} data-bytes={selected.bytes}
      data-local-entries={stored.local.entries ?? ''} data-local-bytes={stored.local.bytes}
      data-custom-entries={stored.custom.entries ?? ''} data-custom-bytes={stored.custom.bytes}>
      Stored · {query.storage === 'custom' ? 'Custom' : 'Local'}: {describeStored(selected)}
      {' · '}{query.storage === 'custom' ? `localStorage: ${describeStored(stored.local)}` : `Custom: ${describeStored(stored.custom)}`}
      {activity && ` · Custom calls: ${activity.reads} read${activity.reads === 1 ? '' : 's'}, ${activity.writes} write${activity.writes === 1 ? '' : 's'}, ${activity.pending} in flight`}
    </output>
    <div className="center-diagnostics" data-testid="center-diagnostics" data-count={watch.diagnostics.length}>
      Diagnostics: {watch.diagnostics.length ? '' : 'none'}
      {watch.diagnostics.length > 0 && <ol className="fixture-log">{watch.diagnostics.map((diagnostic, index) =>
        <li key={`${watch.diagnostics.length - index}`} data-testid="center-diagnostic" data-code={diagnostic.code} data-source={diagnostic.source}>
          {diagnostic.code} · {diagnostic.source} · {diagnostic.message}</li>)}</ol>}
    </div>
    <details>
      <summary>Stored text</summary>
      <pre className="center-stored-text" data-testid="center-stored-text">{selected.text ?? '(nothing)'}</pre>
    </details>
    <p className="note">Persist On keeps the center under <code>{LAB_CENTER_KEY}</code>: Local in localStorage (the center&apos;s default), Custom in a storage that answers every call with a promise 150 ms later, over sessionStorage under <code>{LAB_CENTER_KEY + CUSTOM_KEY_SUFFIX}</code> (the tab only), so its reading waits and its writes queue. Revive gives the buttons and forms of the toasts back by their <code>data</code>; without it they come back without one, while a link (Link above) keeps working. A switch starts the page over with a new controller and center (<code>persist=1</code>, <code>storage=custom</code>, <code>revive=0</code> in the address). Forget storage removes the key and Spoil storage writes text that is not a stored document, both in the storage chosen, without touching the center: its next change writes again, a reload shows the result. Open another tab opens this page again: with Local, the two tabs keep one center — a notification sent in one appears quietly in the other, clearing removes it in both, and opening the center in one clears the badge of the other (Custom lives in sessionStorage, which each tab has of its own).</p>
  </section>;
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

/** The app's own bell on the center's hook: it opens and closes the drawer and shows the unseen count. */
function Bell({ center }: { center: Center }) {
  const { unseen, open, triggerProps } = useNotificationCenter(center);
  return <button type="button" className="center-bell" data-open={open} {...triggerProps}>
    <svg className="center-bell-icon" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false">
      <path d="M12 3a6 6 0 0 0-6 6v3.6l-1.6 2.7A1 1 0 0 0 5.3 17h13.4a1 1 0 0 0 .9-1.7L18 12.6V9a6 6 0 0 0-6-6Z" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
      <path d="M9.5 19.5a2.5 2.5 0 0 0 5 0" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
    <span>Notifications</span>
    {unseen > 0 && <span className="center-bell-count" data-testid="center-bell-count"><span aria-hidden="true">{unseen > 99 ? '99+' : unseen}</span><span className="center-hidden">, {unseen} unseen</span></span>}
  </button>;
}

/** A second button of the same center, on a hook of its own: every button of a center opens and closes it. */
function Inbox({ center }: { center: Center }) {
  const { unseen, open, triggerProps } = useNotificationCenter(center);
  return <button type="button" className="center-inbox" data-open={open} {...triggerProps}>Inbox{unseen > 0 && ` (${unseen > 99 ? '99+' : unseen})`}</button>;
}

function retryOf(operations: ReadonlyMap<string, OperationHandle<void>>, entry: Entry) {
  const handle = operations.get(entry.handle.id);
  return handle && entry.operation?.status === 'rejected' ? () => { handle.retry(); } : null;
}

function EntryRow({ entry, now, clear, retry }: { entry: Entry; now: number; clear: () => void; retry: (() => void) | null }) {
  const { title } = entry.content;
  const parts = [
    entry.group ?? 'no group',
    `${clock(entry.time)} (${ago(entry.time, now)})`,
    entry.toast ? 'toast' : 'center',
    ...(entry.occurrences > 1 ? [`×${entry.occurrences}`] : []),
    ...(entry.operation ? [`operation ${entry.operation.status}`] : []),
  ];
  return <li data-testid="center-entry" data-id={entry.handle.id} data-place={entry.toast ? 'toast' : 'center'}>
    <span><strong>{title}</strong> · {parts.join(' · ')}</span>
    <span className="center-entry-actions">
      {retry && <button type="button" onClick={retry}>Retry<span className="center-hidden"> {title}</span></button>}
      <button type="button" onClick={clear}>Clear<span className="center-hidden"> {title}</span></button>
    </span>
  </li>;
}
