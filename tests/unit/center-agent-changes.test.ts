// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAgent, type AgentChange } from '@cloudlet/agent';
import { createNotificationCenter, type NotificationCenterOptions, type NotificationCenterStorage } from '@cloudlet/toast/center';
import type { AgentChangeShape } from '../../packages/toast/src/agent.js';
import { toasterAgent } from '../../packages/toast/src/agent.js';
import type { FormAction, NotificationSpec } from '../../packages/toast/src/contracts/notifications.js';
import { getCenterPort } from '../../packages/toast/src/core/center.js';
import { createDeferred } from '../support/deferred.js';
import { acknowledge, admit, attach, harness } from '../support/controller-harness.js';

const START = Date.UTC(2026, 10, 30, 9, 0, 0);
const described = { kind: 'text' as const, text: 'More' };
const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/** `ref key previous>value source`, with the component and the reason in brackets, for compact assertions. */
const line = (change: AgentChange | AgentChangeShape) =>
  `${change.label ?? change.ref} ${change.component} ${change.key} ${JSON.stringify(change.previous)}>${JSON.stringify(change.value)}${change.reason ? ` [${change.reason}]` : ''} ${change.source}`;

/** A controller with a center, a mounted Toaster, the adapter given the center behind a bridge, and what the bridge hears. */
function connected(options: { readonly center?: NotificationCenterOptions<unknown>; readonly withCenter?: boolean } = {}) {
  const { controller, clock, bridge } = harness();
  const center = createNotificationCenter(controller, options.center);
  const port = getCenterPort(center as never);
  const lease = attach(bridge);
  const component = options.withCenter === false ? toasterAgent(controller) : toasterAgent(controller, { center });
  const agent = createAgent();
  agent.connect(component);
  const batches: (readonly AgentChange[])[] = [];
  agent.subscribe((changes) => { batches.push(changes); });
  const lines = () => batches.flat().map(line);
  const forget = () => { batches.length = 0; };
  let tick = 0;
  /** A toast, acknowledged so its time runs, a second after the last one. */
  const show = (title: string, extra: Partial<NotificationSpec<unknown>> = {}) => {
    vi.setSystemTime(START + ++tick * 1000);
    const handle = admit(controller, { title, description: described, attention: 'stack', duration: 4000, ...extra });
    if (bridge.getSnapshot().presentation?.handle === handle) acknowledge(bridge, lease, handle);
    return handle;
  };
  const add = (title: string, extra: object = {}) => {
    const result = center.add({ title, time: START + ++tick * 1000, ...extra });
    if (result.status !== 'created') throw new Error(`Expected creation, received ${result.status}`);
    return result.handle;
  };
  const refOf = (label: string) => {
    const entry = agent.snapshot().find((item) => item.label === label);
    if (!entry) throw new Error(`Missing ${label}`);
    return entry.ref;
  };
  return { controller, clock, bridge, lease, center, port, component, agent, batches, lines, forget, show, add, refOf };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(START);
  localStorage.clear();
});
afterEach(() => {
  vi.useRealTimers();
  localStorage.clear();
});

describe('change records of the notification center', () => {
  it('a toast whose time runs out leaves for the center as the system, keeping its ref', () => {
    const t = connected();
    t.show('Leaving', { group: 'mail' });
    const ref = t.refOf('Leaving');
    t.forget();
    t.clock.advanceBy(60_000);
    expect(t.batches.flat()).toEqual([
      { ref, component: 'center-notification', label: 'Leaving', key: 'place', value: 'center', previous: 'toaster', source: 'system' },
    ]);
    expect(t.agent.snapshot().find((entry) => entry.ref === ref)?.component).toBe('center-notification');
    // Closing it there is the same record leaving the snapshot.
    t.forget();
    t.port.clearAll();
    expect(t.lines()).toEqual(['Leaving center-notification present true>false [clear-button] user']);
  });

  it('opening the center is `open` by whoever opened it, and its live toasts leave as that one, after it', () => {
    const t = connected();
    t.show('First');
    t.show('Second');
    t.show('Kept', { center: false });
    const refs = ['First', 'Second'].map(t.refOf);
    t.forget();
    t.center.open();
    expect(t.lines()).toEqual([
      'toaster:center center open false>true app',
      'First center-notification place "toaster">"center" app',
      'Second center-notification place "toaster">"center" app',
    ]);
    expect(refs.map((ref) => t.agent.snapshot().find((entry) => entry.ref === ref)?.component)).toEqual(['center-notification', 'center-notification']);
    t.forget();
    t.center.close();
    t.port.setOpen(true);
    t.port.setOpen(false);
    expect(t.lines()).toEqual([
      'toaster:center center open true>false app',
      'toaster:center center open false>true user',
      'toaster:center center open true>false user',
    ]);
  });

  it('a toast the person\'s opening takes is moved by the person', () => {
    const t = connected();
    t.show('Taken');
    t.forget();
    t.port.setOpen(true);
    expect(t.lines()).toEqual(['toaster:center center open false>true user', 'Taken center-notification place "toaster">"center" user']);
  });

  it('a notification that comes straight to the center is `present` there: from a backend, while open, and from storage', async () => {
    const t = connected();
    t.add('From backend', { group: 'deploys' });
    t.center.open();
    t.forget();
    t.show('While open');
    expect(t.lines()).toEqual(['While open center-notification present false>true app']);

    // A stored entry comes back as the system's admission.
    const values = new Map<string, string>();
    const storage: NotificationCenterStorage = {
      getItem: (key) => values.get(key) ?? null,
      setItem: (key, value) => { values.set(key, value); },
      removeItem: (key) => { values.delete(key); },
    };
    const before = connected({ center: { persist: { key: 'k', storage } } });
    before.add('Stored');
    await flush();
    const after = connected({ center: { persist: { key: 'k', storage } } });
    await flush();
    expect(after.lines()).toEqual(['Stored center-notification present false>true system']);
  });

  it('a notification added from a backend is `present` as the app, and nothing speaks for counts or groups', () => {
    const t = connected();
    t.add('One', { group: 'g' });
    t.add('Two', { group: 'g' });
    expect(t.lines()).toEqual([
      'One center-notification present false>true app',
      'Two center-notification present false>true app',
    ]);
  });

  it('expanding a group is `expanded` by the person, and opening the center collapses it as the one who opens', () => {
    const t = connected();
    t.add('One', { group: 'g' });
    t.add('Two', { group: 'g' });
    t.port.setOpen(true);
    t.forget();
    expect(t.port.setExpanded('g', true).status).toBe('applied');
    t.port.setOpen(false);
    expect(t.port.setExpanded('g', false).status).toBe('applied');
    expect(t.port.setExpanded('g', true).status).toBe('applied');
    t.center.open();
    expect(t.lines()).toEqual([
      'g center-group expanded false>true user',
      'toaster:center center open true>false user',
      'g center-group expanded true>false user',
      'g center-group expanded false>true user',
      'toaster:center center open false>true app',
      'g center-group expanded true>false app',
    ]);
    expect(t.batches.flat()[0]).toMatchObject({ ref: 'toaster:group:1', component: 'center-group', label: 'g' });
  });

  it('a group that shrinks forgets it was expanded without a record of its own', () => {
    const t = connected();
    t.add('One', { group: 'g' });
    const two = t.add('Two', { group: 'g' });
    t.port.setExpanded('g', true);
    t.forget();
    t.port.dismiss(two, 'close-button');
    t.add('Three', { group: 'g' });
    t.center.open();
    expect(t.lines()).toEqual([
      'Two center-notification present true>false [close-button] user',
      'Three center-notification present false>true app',
      'toaster:center center open false>true app',
    ]);
  });

  it('a record in the center speaks with the Toaster\'s keys: field authors, action and operation', async () => {
    const t = connected();
    const failing: FormAction = {
      kind: 'form', label: 'Send', run: () => Promise.reject(new Error('No')),
      fields: [{ name: 'reply', kind: 'text', label: 'Reply' }],
    };
    const asked = t.add('Question', { action: failing });
    const work = createDeferred<string>();
    t.controller.track(work.promise, { id: 'job', pending: { title: 'Working' }, success: { title: 'Done' }, error: { title: 'Failed' } });
    t.center.open();
    t.forget();
    expect(t.port.setFormValue(asked, 'reply', 'Typed by the person').status).toBe('applied');
    expect(t.port.invokeAction(asked).status).toBe('started');
    await flush();
    work.resolve('ok');
    await flush();
    expect(t.lines()).toEqual([
      'Question center-notification field:reply null>"user" user',
      'Question center-notification action "idle">"pending" user',
      'Question center-notification action "pending">"failed" user',
      'Done center-notification operation "pending">"fulfilled" system',
    ]);
    expect(JSON.stringify(t.batches)).not.toContain('Typed by the person');
  });

  it('a commit is read as it was, when a listener of the app commits again before the adapter hears it', () => {
    const { controller, bridge } = harness();
    const center = createNotificationCenter(controller);
    const port = getCenterPort(center as never);
    attach(bridge);
    center.add({ title: 'One', group: 'g' });
    center.add({ title: 'Two', group: 'g' });
    // The app listens first: it closes the center the person opens, and opens it when they expand.
    controller.subscribe(() => {
      const state = center.getSnapshot();
      if (state.open && state.groups[0]?.expanded) center.close();
    });
    const batches: string[][] = [];
    toasterAgent(controller, { center }).subscribe((changes) => { batches.push((changes ?? []).map(line)); });
    port.setOpen(true);
    port.setExpanded('g', true);
    expect(batches).toEqual([
      ['toaster:center center open false>true user'],
      ['g center-group expanded false>true user'],
      ['toaster:center center open true>false app'],
    ]);
  });

  it('keeps every record out of the snapshot of an adapter that stopped listening and counts again on a new subscription', () => {
    const t = connected();
    t.add('Before');
    const component = toasterAgent(t.controller, { center: t.center, name: 'other' });
    const seen: string[] = [];
    const stop = component.subscribe((changes) => { seen.push(...(changes ?? []).map(line)); });
    t.center.open();
    stop();
    t.center.close();
    component.subscribe((changes) => { seen.push(...(changes ?? []).map(line)); });
    t.center.open();
    expect(seen).toEqual(['other:center center open false>true app', 'other:center center open false>true app']);
  });
});

describe('a toast leaving for the center, read without the center', () => {
  it('is `present: false` with the reason `center`, by whoever moved it, and nothing more is said of it', () => {
    const t = connected({ withCenter: false });
    t.show('Opened');
    const timed = t.show('Timed');
    const refs = ['Timed', 'Opened'].map(t.refOf);
    t.forget();
    t.clock.advanceBy(4000);
    t.port.setOpen(true);
    expect(t.batches.flat()).toEqual([
      { ref: refs[0], component: 'notification', label: 'Timed', key: 'present', value: false, previous: true, reason: 'center', source: 'system' },
      { ref: refs[1], component: 'notification', label: 'Opened', key: 'present', value: false, previous: true, reason: 'center', source: 'user' },
    ]);
    expect(t.agent.snapshot().map((entry) => entry.component)).toEqual(['toaster']);
    // What happens in the center is not this component's: closing there, arriving there, the center itself.
    t.forget();
    t.port.dismiss(timed, 'close-button');
    t.add('From backend');
    t.show('While open');
    t.port.setOpen(false);
    expect(t.batches.flat()).toEqual([]);
  });
});

describe('delivering the records', () => {
  it('two listeners that throw are two diagnostics, and the others still hear the records', () => {
    const diagnostics: unknown[] = [];
    const { controller } = harness({ onDiagnostic: (diagnostic) => { diagnostics.push([diagnostic.code, diagnostic.source, (diagnostic.error as Error).message]); } });
    const component = toasterAgent(controller);
    const after = vi.fn();
    component.subscribe(() => { throw new Error('first'); });
    component.subscribe(() => { throw new Error('second'); });
    component.subscribe(after);
    admit(controller, { title: 'a', duration: null });
    expect(after).toHaveBeenCalledTimes(1);
    expect(diagnostics).toEqual([['listener-error', 'subscribe', 'first'], ['listener-error', 'subscribe', 'second']]);
  });

  it('a second subscriber that comes while a commit is queued does not hear what it read on subscribing', () => {
    const { controller } = harness();
    const component = toasterAgent(controller);
    const first: string[][] = [];
    const second: string[][] = [];
    component.subscribe((changes) => { first.push((changes ?? []).map((change) => `${change.label} ${change.key}`)); });
    let joined = false;
    controller.onEvent((event) => {
      if (event.type !== 'admitted' || joined) return;
      joined = true;
      // Queued behind the commit being delivered; the new subscriber reads it in the snapshot.
      admit(controller, { title: 'queued', duration: null });
      component.subscribe((changes) => { second.push((changes ?? []).map((change) => `${change.label} ${change.key}`)); });
      expect(component.snapshot().map((entry) => ('label' in entry ? entry.label : undefined))).toEqual([undefined, 'queued', 'first']);
    });
    admit(controller, { title: 'first', duration: null });
    admit(controller, { title: 'third', duration: null });
    expect(first).toEqual([['first present'], ['queued present'], ['third present']]);
    expect(second).toEqual([[], ['third present']]);
  });
});
