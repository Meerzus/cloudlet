import { useEffect, useState, useSyncExternalStore } from 'react';
import type { ReactNode } from 'react';
import { CloudletProvider, Toaster, createCloudlet } from '@cloudlet/toast';
import type { AdmissionResult, ClearResult, MutationResult, OperationHandle, ReactCloudletController } from '@cloudlet/toast';
import { NotificationCenter, createNotificationCenter, useNotificationCenter } from '@cloudlet/toast/center';
import type { NotificationCenterController, NotificationCenterEntry, NotificationCenterSpec } from '@cloudlet/toast/center';
import { Choice } from './choice.js';
import { fixtureLabels, nonce } from './fixture-kit.js';
import { keepIslandOnLabControls } from './pilot.js';

type Center = NotificationCenterController<ReactNode>;
type Entry = NotificationCenterEntry<ReactNode>;

const groups = [['none', 'None'], ['mail', 'mail'], ['builds', 'builds'], ['chat', 'chat']] as const;
type Group = typeof groups[number][0];
const sides = [['right', 'Right'], ['left', 'Left']] as const;
type Side = typeof sides[number][0];

/** A record loaded "from the backend" is an hour old, so it sorts below live toasts. */
const BACKEND_AGE = 60 * 60 * 1000;
const LOG_LIMIT = 12;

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

/**
 * `?fixture=center`: one controller with the notification center connected right after it, a
 * Toaster and the "Center" panel — the center's entries as text, its unseen count, toasts of each
 * kind, records "from the backend", opening, clearing and the controller's close events; the
 * NotificationCenter drawer itself, opened by a button on its hook or by "Center open".
 */
export function createCenterFixture() {
  const controller = createCloudlet();
  const center = createNotificationCenter<ReactNode>(controller);
  return {
    controller,
    element: <CloudletProvider controller={controller}><CenterFixture controller={controller} center={center} /></CloudletProvider>,
  };
}

function CenterFixture({ controller, center }: { controller: ReactCloudletController; center: Center }) {
  const snapshot = useSyncExternalStore(center.subscribe, center.getSnapshot, center.getServerSnapshot);
  const toaster = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getServerSnapshot);
  const [group, setGroup] = useState<Group>('mail');
  const [side, setSide] = useState<Side>('right');
  const [result, setResult] = useState('—');
  const [log, setLog] = useState<readonly string[]>([]);
  // A tick re-renders the relative times; each render reads the clock itself, so a fresh entry never shows as older.
  const [, setTick] = useState(0);
  const [counter] = useState(() => ({ next: 1, backend: null as NotificationCenterSpec<ReactNode> | null, operations: new Map<string, OperationHandle<void>>() }));

  useEffect(() => keepIslandOnLabControls(window), []);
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
    ['Form', () => {
      const { id, n } = next('form');
      return controller.show({ id, title: `Anna asks ${n}`, description: text('Are you coming tonight?'), ...grouped(),
        action: { kind: 'form', label: 'Send', fields: [{ name: 'reply', kind: 'text', label: 'Reply', required: true }], run: () => Promise.resolve() } });
    }],
  ];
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

  const now = Date.now();
  return <>
    <main className="center-fixture">
      <p className="eyebrow">Notification center</p>
      <h1>Center memory</h1>
      <p>Toasts that go to the center leave the Toaster after 8 s and stay in the list below. Saved without a description and <code>center: false</code> never reach it.</p>
      <section aria-labelledby="center-toasts" data-lab-keep-island="">
        <h2 id="center-toasts">Toasts</h2>
        <Choice label="Group" value={group} onChange={setGroup} options={groups} />
        <div className="controls">
          {toasts.map(([label, show]) => <button key={label} type="button" onClick={() => report(show())}>{label}</button>)}
          <button type="button" onClick={() => operation(true)}>Operation · success</button>
          <button type="button" onClick={() => operation(false)}>Operation · error</button>
        </div>
      </section>
      <section aria-labelledby="center-panel" data-lab-keep-island="">
        <h2 id="center-panel">Center</h2>
        <Choice label="Side" value={side} onChange={setSide} options={sides} />
        <div className="controls">
          <Bell center={center} />
          <label className="center-toggle"><input type="checkbox" checked={snapshot.open}
            onChange={event => report(event.target.checked ? center.open() : center.close())} />Center open</label>
          <button type="button" onClick={backend}>From backend</button>
          <button type="button" disabled={!counter.backend} onClick={() => counter.backend && report(center.add(counter.backend))}>Load again</button>
          <button type="button" onClick={() => report(center.clear())}>Clear all</button>
        </div>
        <output data-testid="center-state">
          <span data-testid="center-unseen">Unseen: {snapshot.unseen}</span> · {snapshot.open ? 'open' : 'closed'} · {snapshot.entries.length} entries
        </output>
        <output data-testid="center-result">Last result: {result}</output>
        <output data-testid="center-toaster">Toaster: {toaster.notifications.map(item => item.handle.id).join(', ') || 'empty'}</output>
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
    <Toaster labels={fixtureLabels} {...(nonce() ? { nonce: nonce()! } : {})} />
    <NotificationCenter center={center} side={side} {...(nonce() ? { nonce: nonce()! } : {})} />
  </>;
}

/** The app's own button on the center's hook: it opens and closes the drawer and shows the unseen count. */
function Bell({ center }: { center: Center }) {
  const { unseen, triggerProps } = useNotificationCenter(center);
  return <button type="button" className="center-bell" {...triggerProps}>
    Notifications{unseen > 0 && <span className="center-bell-count"><span aria-hidden="true">{unseen}</span><span className="center-hidden">, {unseen} unseen</span></span>}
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
