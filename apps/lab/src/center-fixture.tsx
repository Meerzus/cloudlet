import { useEffect, useState, useSyncExternalStore } from 'react';
import type { ReactNode } from 'react';
import { CloudletProvider, Toaster, createCloudlet } from '@cloudlet/toast';
import type { AdmissionResult, ClearResult, MutationResult, OperationHandle, ReactCloudletController } from '@cloudlet/toast';
import { NotificationCenter, createNotificationCenter, useNotificationCenter } from '@cloudlet/toast/center';
import type { NotificationCenterController, NotificationCenterEntry, NotificationCenterSpec } from '@cloudlet/toast/center';
import { BACKDROP_TOKENS_CLASS, BackdropTokens, CenterBackdropPanel, useBackdropTuning } from './center-backdrop-panel.js';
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
  // "Group by" builds a new controller and center: a center keeps the settings of its first call.
  const build = (grouping: Grouping) => {
    const controller = createCloudlet();
    const center = createNotificationCenter<ReactNode>(controller, grouping === 'kind' ? { groupBy: entry => entry.kind } : undefined);
    return { grouping, controller, center };
  };
  let session = build(readDisplay(new URLSearchParams(location.search)).groupBy);
  const listeners = new Set<() => void>();
  const store = {
    subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    get: () => session,
    regroup: (grouping: Grouping) => {
      if (grouping === session.grouping) return;
      const previous = session;
      const url = new URL(location.href);
      if (grouping === defaults.groupBy) url.searchParams.delete('groupBy'); else url.searchParams.set('groupBy', grouping);
      history.replaceState(history.state, '', url);
      session = build(grouping);
      for (const listener of listeners) listener();
      // The old tree unmounts with this render; its controller goes once it has.
      setTimeout(() => previous.controller.dispose(), 0);
    },
  };
  return {
    dispose: () => { session.controller.dispose(); preference.dispose(); },
    element: <CenterRoot store={store} preference={preference} />,
  };
}

type Session = { readonly grouping: Grouping; readonly controller: ReactCloudletController; readonly center: Center };
function CenterRoot({ store, preference }: {
  store: { subscribe: (listener: () => void) => () => void; get: () => Session; regroup: (grouping: Grouping) => void }; preference: Preference;
}) {
  const session = useSyncExternalStore(store.subscribe, store.get, store.get);
  // A new controller is a new page: its own counters, log and Group switch.
  return <CloudletProvider key={session.grouping} controller={session.controller}>
    <CenterFixture controller={session.controller} center={session.center} preference={preference} regroup={store.regroup} />
  </CloudletProvider>;
}

function CenterFixture({ controller, center, preference, regroup }: {
  controller: ReactCloudletController; center: Center; preference: Preference; regroup: (grouping: Grouping) => void;
}) {
  const snapshot = useSyncExternalStore(center.subscribe, center.getSnapshot, center.getServerSnapshot);
  const toaster = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getServerSnapshot);
  const [group, setGroup] = useState<Group>('none');
  const [display, setDisplayState] = useState(() => readDisplay(new URLSearchParams(location.search)));
  const setDisplay = <K extends keyof Display>(key: K, value: Display[K]) => setDisplayState(current => ({ ...current, [key]: value }));
  const [{ tuning, timeScale }, setTuning] = useCenterTuning();
  const [backdropTuning, setBackdropTuning] = useBackdropTuning();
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

  const next = (prefix: string) => {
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
        action: { kind: 'command', label: 'Undo', run: () => Promise.resolve() } });
    }],
    ['Command · error', () => {
      const { id, n } = next('command');
      return controller.show({ id, title: `Message archived ${n}`, description: text('Undo fails: the server is offline.'), ...grouped(),
        action: { kind: 'command', label: 'Undo', run: () => Promise.reject(new Error('offline')), errorMessage: () => 'Could not undo. You are offline.' } });
    }],
    ['Form', () => {
      const { id, n } = next('form');
      return controller.show({ id, title: `Anna asks ${n}`, description: text('Are you coming tonight?'), ...grouped(),
        action: { kind: 'form', label: 'Send', fields: [{ name: 'reply', kind: 'text', label: 'Reply', required: true }], run: () => Promise.resolve() } });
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
      const action = item.act === 'command' ? { action: { kind: 'command' as const, label: 'Undo', run: () => Promise.resolve() } }
        : item.act === 'form' ? { action: { kind: 'form' as const, label: 'Send', fields: [{ name: 'reply', kind: 'text' as const, label: 'Reply', required: true }], run: () => Promise.resolve() } }
          : {};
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
          <Choice label="Group by" value={display.groupBy} onChange={regroup} options={groupings} />
        </div>
        <div className="center-checks">
          <label><input type="checkbox" checked={display.reduced} onChange={event => setDisplay('reduced', event.target.checked)} />reducedMotion prop</label>
          <label><input type="checkbox" checked={display.ancestor} onChange={event => setDisplay('ancestor', event.target.checked)} />data-reduced-motion on &lt;html&gt;</label>
        </div>
        <p className="note">Theme, direction and reduced motion go to the Toaster and the center alike; the side is physical. Motion emulates the media preference inside this page; the two boxes are the app's own setting, which only adds calm. Group by <code>kind</code> passes <code>groupBy: entry =&gt; entry.kind</code>; a change starts the page over with a new controller and center. Backdrop below: Blur, Tint or None, the blur's layers, the tone while the page scrolls, <code>data-reduced-transparency</code> and a busy page (<code>backdrop</code>, <code>layers</code>, <code>scrollTint=1</code>, <code>transparency=1</code>, <code>page=busy</code> in the address), with the tokens as knobs.</p>
      </section>
      <CenterBackdropPanel query={display.backdrop} onQuery={value => setDisplay('backdrop', value)} tuning={backdropTuning} onTuning={setBackdropTuning}>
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
    </main>
    <Toaster labels={fixtureLabels} {...motionProps} />
    <BackdropTokens tuning={backdropTuning} nonce={nonce()} />
    {display.backdrop.meter && <FrameMeterReadout meter={meter} side={display.side === 'right' ? 'left' : 'right'} />}
    <NotificationCenter center={center} side={display.side} backdrop={display.backdrop.backdrop} motion={motion}
      classNames={{ center: BACKDROP_TOKENS_CLASS }} {...motionProps} />
  </>;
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
