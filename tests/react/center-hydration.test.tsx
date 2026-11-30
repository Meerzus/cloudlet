import { act, cleanup, screen, within } from '@testing-library/react';
import { hydrateRoot, type Root } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { useEffect, useState, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NotificationCenter, createNotificationCenter, useNotificationCenter } from '@cloudlet/toast/center';
import type { NotificationCenterController, NotificationCenterStorage } from '@cloudlet/toast/center';
import { CloudletProvider, Toaster, createCloudlet, type ReactCloudletController } from '../../packages/toast/src/index.js';
import { createDeferred, type Deferred } from '../support/deferred.js';

// A page that server-renders the center's button and panel next to the Toaster and hydrates over
// entries a previous visit stored: the first client frame must be the server's (an empty center,
// a count of 0), the stored entries arrive right after it, and React reports nothing.

type Center = NotificationCenterController<ReactNode>;
const KEY = 'acme:notifications';
const NOW = 1_000_000;
const controllers: ReactCloudletController[] = [];
const roots: Root[] = [];
const containers: Element[] = [];
/** The unseen count of every render of the page's button, in order. */
let frames: number[] = [];

function connect(storage?: NotificationCenterStorage): { controller: ReactCloudletController; center: Center } {
  const controller = createCloudlet();
  controllers.push(controller);
  const center = createNotificationCenter(controller, { persist: { key: KEY, ...(storage ? { storage } : {}) } }) as Center;
  return { controller, center };
}

/** A storage over a map whose reads answer with a promise, settled by `answer()`. */
function promisedStorage(values: Map<string, string>) {
  const reads: Deferred<string | null>[] = [];
  const storage: NotificationCenterStorage = {
    getItem: vi.fn(() => {
      const read = createDeferred<string | null>();
      reads.push(read);
      return read.promise;
    }),
    setItem: vi.fn(async (key: string, value: string) => { values.set(key, value); }),
    removeItem: vi.fn(async (key: string) => { values.delete(key); }),
  };
  const answer = () => reads.splice(0).forEach((read) => read.resolve(values.get(KEY) ?? null));
  return { storage, answer, reads };
}
/** A storage over a map that answers at once, as `localStorage` does. */
function mapStorage(values: Map<string, string>): NotificationCenterStorage {
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => { values.set(key, value); },
    removeItem: (key) => { values.delete(key); },
  };
}

/** The visit before the reload: three entries, the oldest seen, the other two unseen. */
async function previousVisit(storage?: NotificationCenterStorage) {
  const { controller, center } = connect(storage);
  center.add({ id: 'invoice', title: 'Invoice paid', time: NOW - 300_000, kind: 'success' });
  center.open();
  center.close();
  center.add({ id: 'deploy', title: 'Deploy finished', time: NOW - 120_000, group: 'deploys' });
  center.add({ id: 'mail', title: 'Mail from Ann', time: NOW - 60_000, description: { kind: 'text', text: 'Lunch?' } });
  await settle();
  expect(center.getSnapshot().unseen).toBe(2);
  controller.dispose();
}

/** Lets queued microtasks and settled promises run. */
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
/** Runs pending microtasks only: what a page does between its module code and its hydration task. */
const microtasks = async () => { for (let index = 0; index < 5; index += 1) await Promise.resolve(); };

function Bell({ center }: { center: Center }) {
  const { open, unseen, triggerProps } = useNotificationCenter(center);
  return <BellView unseen={unseen} open={open} {...triggerProps} />;
}
/** The button itself; an owner without a center yet renders it with nothing to open. */
function BellView({ unseen, open, ...props }: { unseen: number; open: boolean } & Record<string, unknown>) {
  frames.push(unseen);
  return <button type="button" aria-expanded={open} {...props}>{`Bell ${unseen}`}</button>;
}

/** A page whose controller and center exist before hydration, created at module scope. */
function Page({ controller, center }: { controller: ReactCloudletController; center: Center }) {
  return (
    <CloudletProvider controller={controller}>
      <main>
        <h1>Inbox</h1>
        <Bell center={center} />
        <NotificationCenter center={center} />
      </main>
      <Toaster />
    </CloudletProvider>
  );
}

/** The App Router's owner: its effect creates the controller and the center, its cleanup disposes them. */
function Owner({ storage, created }: { storage?: NotificationCenterStorage; created?: (center: Center) => void }) {
  const [state, setState] = useState<{ controller: ReactCloudletController; center: Center } | null>(null);
  useEffect(() => {
    const controller = createCloudlet();
    const center = createNotificationCenter(controller, { persist: { key: KEY, ...(storage ? { storage } : {}) } }) as Center;
    created?.(center);
    setState({ controller, center });
    return () => controller.dispose();
  }, [storage, created]);
  return (
    <CloudletProvider controller={state?.controller ?? null}>
      <main>
        <h1>Inbox</h1>
        {state ? <Bell center={state.center} /> : <BellView unseen={0} open={false} aria-haspopup="dialog" />}
        {state && <NotificationCenter center={state.center} />}
      </main>
      <Toaster />
    </CloudletProvider>
  );
}

/** The server's HTML: no document, so the server's own center calls no storage. */
function serverHTML(page: (connected: { controller: ReactCloudletController; center: Center }) => ReactNode, storage?: NotificationCenterStorage) {
  vi.stubGlobal('document', undefined);
  try {
    const connected = connect(storage);
    const html = renderToString(page(connected));
    connected.controller.dispose();
    return html;
  } finally {
    vi.unstubAllGlobals();
  }
}

/** Hydrates the server's HTML and collects what React reports. */
async function hydrate(html: string, tree: ReactNode) {
  const container = document.createElement('div');
  containers.push(container);
  container.innerHTML = html;
  document.body.append(container);
  frames = [];
  const recoverable = vi.fn();
  await act(async () => { roots.push(hydrateRoot(container, tree, { onRecoverableError: recoverable })); });
  return { container, recoverable };
}

const bell = () => screen.getByRole('button', { name: /^Bell/u });
const panel = () => screen.getByRole('dialog', { name: 'Notifications' });
const titles = () => within(panel()).queryAllByRole('listitem').map((card) => within(card).getByRole('heading', { level: 3 }).textContent);

let errors: ReturnType<typeof vi.spyOn>;
let warnings: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  localStorage.clear();
  errors = vi.spyOn(console, 'error');
  warnings = vi.spyOn(console, 'warn');
});
afterEach(() => {
  act(() => roots.splice(0).forEach((root) => root.unmount()));
  cleanup();
  controllers.splice(0).forEach((instance) => instance.dispose());
  containers.splice(0).forEach((element) => element.remove());
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
});

function expectQuiet(recoverable: ReturnType<typeof vi.fn>) {
  expect(recoverable).not.toHaveBeenCalled();
  expect(errors).not.toHaveBeenCalled();
  expect(warnings).not.toHaveBeenCalled();
}

describe('server rendering and hydration of a center with stored entries', () => {
  it('hydrates over localStorage with the center created before hydration: the first frame is the server\'s, the entries follow', async () => {
    await previousVisit();
    const stored = localStorage.getItem(KEY);
    expect(stored).not.toBeNull();
    const html = serverHTML((connected) => <Page {...connected} />);
    expect(html).toContain('Bell 0');
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain('Invoice paid');

    const { controller, center } = connect();
    // What a page does between its module code and its hydration task: the stored entries are
    // already back in the center when React hydrates.
    await microtasks();
    expect(center.getSnapshot().unseen).toBe(2);
    const { recoverable } = await hydrate(html, <Page controller={controller} center={center} />);
    expectQuiet(recoverable);
    expect(frames[0]).toBe(0);
    expect(frames.at(-1)).toBe(2);
    expect(bell()).toHaveTextContent('Bell 2');
    act(() => bell().click());
    expect(titles()).toEqual(['Mail from Ann', 'Deploy finished', 'Invoice paid']);
    expect(localStorage.getItem(KEY)).not.toBeNull();
  });

  it('hydrates a center that is open before hydration, then shows the stored entries in the panel', async () => {
    await previousVisit();
    const html = serverHTML((connected) => {
      connected.center.open();
      return <Page {...connected} />;
    });
    expect(html).not.toContain('role="dialog"');
    expect(html).toContain('aria-expanded="false"');

    const { controller, center } = connect();
    center.open();
    await microtasks();
    const { recoverable } = await hydrate(html, <Page controller={controller} center={center} />);
    expectQuiet(recoverable);
    expect(frames[0]).toBe(0);
    expect(bell()).toHaveAttribute('aria-expanded', 'true');
    // Entries that come back while the center is open come back seen.
    expect(titles()).toEqual(['Mail from Ann', 'Deploy finished', 'Invoice paid']);
    expect(bell()).toHaveTextContent('Bell 0');
  });

  it('hydrates over a storage that answers with a promise, before and after hydration', async () => {
    const values = new Map<string, string>();
    await previousVisit(mapStorage(values));
    const html = serverHTML((connected) => <Page {...connected} />);

    // The promise settles before React hydrates.
    const early = promisedStorage(values);
    const first = connect(early.storage);
    await microtasks();
    early.answer();
    await microtasks();
    expect(first.center.getSnapshot().unseen).toBe(2);
    const hydrated = await hydrate(html, <Page {...first} />);
    expectQuiet(hydrated.recoverable);
    expect(frames[0]).toBe(0);
    expect(bell()).toHaveTextContent('Bell 2');
    act(() => roots.splice(0).forEach((root) => root.unmount()));
    cleanup();

    // The promise settles after hydration: the empty center stays until it does.
    const late = promisedStorage(values);
    const second = connect(late.storage);
    const later = await hydrate(html, <Page {...second} />);
    expectQuiet(later.recoverable);
    expect(late.reads).toHaveLength(1);
    expect(frames).toEqual([0]);
    expect(bell()).toHaveTextContent('Bell 0');
    await act(async () => { late.answer(); await settle(); });
    expectQuiet(later.recoverable);
    expect(bell()).toHaveTextContent('Bell 2');
    act(() => bell().click());
    expect(titles()).toEqual(['Mail from Ann', 'Deploy finished', 'Invoice paid']);
  });

  it('hydrates the App Router owner, whose effect creates the center, over localStorage and over a promise', async () => {
    await previousVisit();
    const html = renderToString(<Owner />);
    expect(html).toContain('Bell 0');

    const local = await hydrate(html, <Owner />);
    await act(settle);
    expectQuiet(local.recoverable);
    expect(frames[0]).toBe(0);
    expect(bell()).toHaveTextContent('Bell 2');
    act(() => roots.splice(0).forEach((root) => root.unmount()));
    cleanup();

    const values = new Map<string, string>([[KEY, localStorage.getItem(KEY)!]]);
    const promised = promisedStorage(values);
    const centers: Center[] = [];
    const created = (center: Center) => { centers.push(center); };
    const remote = await hydrate(renderToString(<Owner storage={promised.storage} created={created} />), <Owner storage={promised.storage} created={created} />);
    await act(settle);
    expectQuiet(remote.recoverable);
    expect(centers).toHaveLength(1);
    expect(bell()).toHaveTextContent('Bell 0');
    await act(async () => { promised.answer(); await settle(); });
    expectQuiet(remote.recoverable);
    expect(bell()).toHaveTextContent('Bell 2');
    expect(frames[0]).toBe(0);
  });
});
