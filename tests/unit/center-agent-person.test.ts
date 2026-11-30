// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAgent, type ActResult, type AgentChange, type AgentOptions } from '@cloudlet/agent';
import { createNotificationCenter, type NotificationCenterOptions } from '@cloudlet/toast/center';
import { toasterAgent, type CenterGroupEntry, type CenterNotificationEntry } from '../../packages/toast/src/agent.js';
import type { SemanticEvent } from '../../packages/toast/src/contracts/events.js';
import type { NotificationHandle } from '../../packages/toast/src/contracts/identity.js';
import type { CommandAction, FormAction } from '../../packages/toast/src/contracts/notifications.js';
import { getCenterPort } from '../../packages/toast/src/core/center.js';
import { createCloudlet } from '../../packages/toast/src/index.js';
import { admit, attach, harness } from '../support/controller-harness.js';
import { createDeferred } from '../support/deferred.js';

// The steps of the notification center only a person may take: pressing and submitting follow the
// action's marker, clearing a group or the whole center needs the app's approval, and a step that
// needs a person opens the center for them, through the same wait as the Island, without moving
// focus. A press that began on a toast keeps waiting once the toast has left for the center.

const START = Date.UTC(2026, 10, 30, 9, 0, 0);
const SECRET = 'Secret words';
const command = (extra: Partial<CommandAction> = {}): CommandAction => ({ kind: 'command', label: 'Undo', run: vi.fn(), ...extra });
const form = (extra: Partial<FormAction> = {}): FormAction => ({
  kind: 'form', label: 'Send', run: vi.fn(),
  fields: [
    { name: 'reply', kind: 'text', label: 'Reply', required: true },
    { name: 'note', kind: 'textarea', label: 'Note' },
  ],
  ...extra,
});

const OPEN_ON = (verb: string, label: string, title: string) =>
  `Needs a person: "${label}" on "${title}". The notification center is open on it. Ask them to ${verb} "${label}" themselves.`;
const LATER_ON = (title: string) =>
  `Needs a person: "Undo" on "${title}". The notification center will open on it once they stop using the Toaster. Ask them to press "Undo" themselves.`;

function setup(options: AgentOptions = {}, centerOptions?: NotificationCenterOptions<unknown>) {
  const { controller, bridge, clock } = harness();
  const center = createNotificationCenter(controller, centerOptions);
  const port = getCenterPort(center as never);
  const lease = attach(bridge);
  let unmount: (() => void) | undefined = port.mountPanel();
  const agent = createAgent(options);
  const component = toasterAgent(controller, { center });
  agent.connect(component);
  const changes: AgentChange[] = [];
  agent.subscribe((batch) => { changes.push(...batch); });
  const events: SemanticEvent[] = [];
  controller.onEvent((event) => { events.push(event); });
  const focusRequests: unknown[] = [];
  bridge.subscribe(() => { const request = bridge.getSnapshot().focusRequest; if (request) focusRequests.push(request); });
  let tick = 0;
  const add = (title: string, extra: object = {}): NotificationHandle => {
    const result = center.add({ title, time: START + ++tick * 1000, ...extra });
    if (result.status !== 'created') throw new Error(`Expected creation, received ${result.status}`);
    return result.handle;
  };
  const find = (component: string, label: string) => {
    const found = agent.snapshot().find((entry) => entry.component === component && entry.label === label);
    if (!found) throw new Error(`Missing ${component} ${label}`);
    return found;
  };
  const listed = (label: string) => find('center-notification', label) as CenterNotificationEntry;
  const group = (label: string) => find('center-group', label) as CenterGroupEntry;
  const act = (ref: string, action: string, args?: unknown[]) => agent.act({ steps: [{ ref, action, ...(args ? { args } : {}) }] });
  /** `label key previous>value source`, with the reason in brackets. */
  const lines = () => changes.map((change) =>
    `${change.label ?? change.ref} ${change.key} ${JSON.stringify(change.previous)}>${JSON.stringify(change.value)}${change.reason ? ` [${change.reason}]` : ''} ${change.source}`);
  const forget = () => { changes.length = 0; events.length = 0; };
  const hidePanel = () => { unmount?.(); unmount = undefined; };
  /** The person hovers the Toaster. */
  const hover = (active: boolean) => bridge.setPause(lease, { scope: 'host', reason: 'hover', active });
  const state = () => center.getSnapshot();
  return { controller, bridge, clock, lease, center, port, agent, component, changes, events, focusRequests, add, find, listed, group, act, lines, forget, hidePanel, hover, state };
}

const done = (result: ActResult) => {
  expect(result).toMatchObject({ ok: true });
  return result.steps[0]!;
};
const error = (result: ActResult) => {
  if (result.ok) throw new Error(`Expected an error, received ${JSON.stringify(result)}`);
  return result.error.message;
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(START);
  localStorage.clear();
});
afterEach(() => {
  vi.useRealTimers();
  localStorage.clear();
});

/** Two notifications in the group `deploys`, the older with an Undo under `confirm`, and one alone. */
function scene(options: AgentOptions = {}, extra: Partial<CommandAction> = {}) {
  const t = setup(options);
  const run = vi.fn();
  t.add('Deploy 1', { group: 'deploys', action: command({ run, ...extra }) });
  t.add('Deploy 2', { group: 'deploys' });
  t.add('Alone');
  t.forget();
  return { ...t, run };
}

describe('press and submit in the center follow the action marker', () => {
  it('without the app\'s approval needs a person: the center opens on it with its group expanded, nothing runs', async () => {
    const t = scene();
    const ref = t.listed('Deploy 1').ref;
    expect(t.listed('Deploy 1').actions).toEqual(['dismiss', 'show', 'press']);
    expect(error(await t.act(ref, 'press'))).toBe(OPEN_ON('press', 'Undo', 'Deploy 1'));
    expect(t.run).not.toHaveBeenCalled();
    expect(t.state().open).toBe(true);
    expect(t.group('deploys').expanded).toBe(true);
    expect(t.lines()).toEqual(['toaster:center open false>true agent', 'deploys expanded false>true agent']);
    expect(t.listed('Deploy 1').action?.status).toBe('idle');
    expect(t.focusRequests).toEqual([]);
  });

  it('in the open center only expands the group', async () => {
    const t = scene();
    t.center.open();
    t.forget();
    error(await t.act(t.listed('Deploy 1').ref, 'press'));
    expect(t.lines()).toEqual(['deploys expanded false>true agent']);
  });

  it('when the app says false, or does not answer, the center opens on it as well', async () => {
    const t = scene({ allow: () => false });
    expect(error(await t.act(t.listed('Deploy 1').ref, 'press'))).toBe(OPEN_ON('press', 'Undo', 'Deploy 1'));
    expect(t.run).not.toHaveBeenCalled();
    expect(t.state().open).toBe(true);
  });

  it('runs when the app approves it and closes it for action-success, by the agent', async () => {
    const allow = vi.fn(() => true);
    const t = scene({ allow });
    const ref = t.listed('Deploy 1').ref;
    expect(done(await t.act(ref, 'press'))).toEqual({ step: 0, ref, gone: true });
    expect(allow).toHaveBeenCalledWith(expect.objectContaining({ ref, action: 'press', needsPerson: true }), expect.anything());
    expect(t.run).toHaveBeenCalledTimes(1);
    expect(t.events).toMatchObject([
      { type: 'action-started', source: 'agent' },
      { type: 'closed', reason: 'action-success', source: 'agent' },
    ]);
    expect(t.lines()).toEqual(['Deploy 1 action "idle">"pending" agent', 'Deploy 1 present true>false [action-success] agent']);
    expect(t.state().open).toBe(false);
  });

  it('runs under allow without asking for a person', async () => {
    const t = scene({}, { agent: 'allow' });
    done(await t.act(t.listed('Deploy 1').ref, 'press'));
    expect(t.run).toHaveBeenCalledTimes(1);
    expect(t.state().open).toBe(false);
  });

  it('never runs under deny and never asks the app', async () => {
    const allow = vi.fn(() => true);
    const t = scene({ allow }, { agent: 'deny' });
    const ref = t.listed('Deploy 1').ref;
    expect(t.listed('Deploy 1').actions).toEqual(['dismiss', 'show']);
    expect(error(await t.act(ref, 'press'))).toBe('Not allowed: the app does not let an agent press "Undo" on "Deploy 1". Look for no other way.');
    expect(allow).not.toHaveBeenCalled();
    expect(t.run).not.toHaveBeenCalled();
    expect(t.state().open).toBe(false);
  });

  it('a failed command reports its message, and a running one is not pressed again', async () => {
    const running = createDeferred<void>();
    const t = scene({}, { agent: 'allow', run: () => running.promise, errorMessage: (cause) => (cause as Error).message });
    const ref = t.listed('Deploy 1').ref;
    const pressed = t.act(ref, 'press');
    await Promise.resolve();
    expect(t.listed('Deploy 1').actions).not.toContain('press');
    // The agent's calls run one at a time, so the second press is checked on the component itself.
    expect(t.component.check({ ref, action: 'press', args: [] })).toEqual({ available: false, message: '"Undo" is already running.' });
    running.reject(new Error('Offline'));
    expect(error(await pressed)).toBe('"Undo" failed: Offline');
    expect(t.listed('Deploy 1').action).toMatchObject({ status: 'failed', message: 'Offline' });
  });

  it('a form: fill as the agent, then submit once the app approves; a refusal names fields, never values', async () => {
    const run = vi.fn();
    const t = setup({ allow: () => true });
    const handle = t.add('Anna', {
      action: form({ run, validate: (values) => values.note === SECRET ? { note: `Not "${values.note}"` } : true }),
    });
    const ref = t.listed('Anna').ref;
    expect(t.listed('Anna').actions).toEqual(['dismiss', 'show', 'fill', 'submit']);
    expect(error(await t.act(ref, 'submit'))).toBe('"Send" was not sent. "Reply": This field is required.');
    t.port.setFormValue(handle, 'note', SECRET);
    done(await t.act(ref, 'fill', ['reply', 'On my way']));
    const refused = error(await t.act(ref, 'submit'));
    expect(refused).toBe('"Send" was not sent. The form\'s own check did not accept "Note".');
    expect(refused).not.toContain(SECRET);
    expect(run).not.toHaveBeenCalled();
    t.port.setFormValue(handle, 'note', 'Later');
    expect(done(await t.act(ref, 'submit'))).toEqual({ step: 0, ref, gone: true });
    expect(run).toHaveBeenCalledWith(expect.objectContaining({ values: { reply: 'On my way', note: 'Later' } }));
    expect(t.events.at(-1)).toMatchObject({ type: 'closed', reason: 'action-success', source: 'agent' });
    expect(JSON.stringify(t.changes)).not.toContain(SECRET);
  });

  it('a form without the app\'s approval needs a person and opens the center on it', async () => {
    const run = vi.fn();
    const t = setup();
    t.add('Anna', { action: form({ run }) });
    const ref = t.listed('Anna').ref;
    done(await t.act(ref, 'fill', ['reply', 'On my way']));
    expect(error(await t.act(ref, 'submit'))).toBe(OPEN_ON('submit', 'Send', 'Anna'));
    expect(run).not.toHaveBeenCalled();
    expect(t.state().open).toBe(true);
  });

  it('a press approved on a toast runs in the center when the toast left for it while the app answered', async () => {
    const run = vi.fn();
    let leave: (() => void) | undefined;
    const t = setup({ allow: () => { leave?.(); return true; } });
    admit(t.controller, { id: 'live', title: 'Live', duration: null, attention: 'stack', action: command({ run }) });
    const ref = t.find('notification', 'Live').ref;
    leave = () => { t.center.open(); };
    expect(done(await t.act(ref, 'press'))).toEqual({ step: 0, ref, gone: true });
    expect(run).toHaveBeenCalledTimes(1);
  });
});

describe('a press begun on a toast that left for the center waits for its outcome there', () => {
  const started = (extra: Partial<CommandAction>) => {
    const t = setup();
    admit(t.controller, { id: 'live', title: 'Live', duration: null, attention: 'stack', action: command({ agent: 'allow', ...extra }) });
    return { ...t, ref: t.find('notification', 'Live').ref };
  };

  it('a failure in the center is a failure', async () => {
    const running = createDeferred<void>();
    const t = started({ run: () => running.promise, errorMessage: (cause) => (cause as Error).message });
    const pressed = t.act(t.ref, 'press');
    await Promise.resolve();
    t.center.open();
    expect(t.listed('Live').ref).toBe(t.ref);
    running.reject(new Error('Offline'));
    expect(error(await pressed)).toBe('"Undo" failed: Offline');
  });

  it('a success in the center closes it and the step is done', async () => {
    const running = createDeferred<void>();
    const t = started({ run: () => running.promise });
    const pressed = t.act(t.ref, 'press');
    await Promise.resolve();
    t.center.open();
    running.resolve();
    expect(done(await pressed)).toEqual({ step: 0, ref: t.ref, gone: true });
  });

  it('a wait that ends while it is open in the center is pending, not gone', async () => {
    const running = createDeferred<void>();
    const t = started({ run: () => running.promise });
    const abort = new AbortController();
    const pressed = t.component.run({ ref: t.ref, action: 'press', args: [] }, { signal: abort.signal, approved: 'allow' });
    await Promise.resolve();
    t.center.open();
    abort.abort();
    expect(await pressed).toEqual({ status: 'done', result: 'pending' });
    running.resolve();
  });
});

describe('clearing a group or the whole center needs the app\'s approval', () => {
  it('a group without approval needs a person: the center opens, nothing is cleared', async () => {
    const t = scene();
    const ref = t.group('deploys').ref;
    expect(error(await t.act(ref, 'clear')))
      .toBe(`Needs a person: "clear" on "${ref}". The notification center is open on the group "deploys". Ask them to clear it themselves.`);
    expect(t.state()).toMatchObject({ open: true });
    expect(t.state().entries).toHaveLength(3);
    expect(t.events.filter((event) => event.type === 'closed')).toEqual([]);
    expect(t.lines()).toEqual(['toaster:center open false>true agent']);
    expect(t.focusRequests).toEqual([]);
  });

  it('the whole center without approval needs a person: the center opens, nothing is cleared', async () => {
    const t = scene({ allow: () => false });
    expect(error(await t.act('toaster:center', 'clear')))
      .toBe('Needs a person: "clear" on "toaster:center". The notification center is open. Ask them to clear it themselves.');
    expect(t.state()).toMatchObject({ open: true });
    expect(t.state().entries).toHaveLength(3);
  });

  it('a group the app approves is cleared for the reason clear, by the agent, live toasts that go to it included', async () => {
    const t = setup({ allow: () => true });
    t.add('Deploy 1', { group: 'deploys' });
    admit(t.controller, { id: 'live', title: 'Deploy 3', group: 'deploys', description: { kind: 'text', text: 'More' }, duration: null, attention: 'stack' });
    t.add('Alone');
    const ref = t.group('deploys').ref;
    expect(t.group('deploys').entries).toHaveLength(2);
    t.forget();
    expect(done(await t.act(ref, 'clear'))).toEqual({ step: 0, ref, gone: true });
    expect(t.events).toMatchObject([
      { type: 'closed', reason: 'clear', source: 'agent' },
      { type: 'closed', reason: 'clear', source: 'agent' },
    ]);
    expect(t.state().entries.map((entry) => entry.content.title)).toEqual(['Alone']);
    expect(t.lines()).toEqual(['Deploy 1 present true>false [clear] agent', 'Deploy 3 present true>false [clear] agent']);
    expect(t.agent.snapshot().some((entry) => entry.ref === ref)).toBe(false);
  });

  it('the whole center the app approves is cleared, and its record stays', async () => {
    const t = scene({ allow: () => true });
    expect(done(await t.act('toaster:center', 'clear'))).toEqual({ step: 0, ref: 'toaster:center' });
    expect(t.state().entries).toEqual([]);
    expect(t.events.filter((event) => event.type === 'closed')).toHaveLength(3);
    expect(t.events.every((event) => event.type !== 'closed' || (event.reason === 'clear' && event.source === 'agent'))).toBe(true);
    expect(t.agent.snapshot().find((entry) => entry.ref === 'toaster:center')).toMatchObject({ count: 0, actions: ['open'] });
  });

  it('a notification that joins the group while the app answers makes the step stale: nothing is cleared', async () => {
    let join: (() => void) | undefined;
    const t = setup({ allow: () => { join?.(); return true; } });
    t.add('Deploy 1', { group: 'deploys' });
    t.add('Deploy 2', { group: 'deploys' });
    join = () => { t.add('Deploy 3', { group: 'deploys' }); };
    const ref = t.group('deploys').ref;
    expect(error(await t.act(ref, 'clear'))).toBe(`"clear" on "${ref}" changed while it waited, so it did not run. Read the snapshot and try again.`);
    expect(t.state().entries).toHaveLength(3);
  });

  it('a notification that leaves or comes while the app answers makes clearing the center stale', async () => {
    let change: (() => void) | undefined;
    const t = setup({ allow: () => { change?.(); return true; } });
    const first = t.add('Deploy 1');
    t.add('Deploy 2');
    change = () => { t.port.dismiss(first, 'close-button'); };
    expect(error(await t.act('toaster:center', 'clear'))).toContain('changed while it waited');
    expect(t.state().entries).toHaveLength(1);
    change = () => { t.add('Deploy 3'); };
    expect(error(await t.act('toaster:center', 'clear'))).toContain('changed while it waited');
    expect(t.state().entries).toHaveLength(2);
    change = undefined;
    done(await t.act('toaster:center', 'clear'));
    expect(t.state().entries).toEqual([]);
  });

  it('is refused while a form in it holds what the person typed', async () => {
    const t = setup({ allow: () => true });
    const handle = t.add('Anna', { group: 'people', action: form() });
    t.add('Bob', { group: 'people' });
    t.port.setFormValue(handle, 'note', SECRET);
    const message = 'The person typed in the form of "Anna". Clearing it would lose that.';
    expect(error(await t.act(t.group('people').ref, 'clear'))).toBe(message);
    expect(error(await t.act('toaster:center', 'clear'))).toBe(message);
    expect(t.state().entries).toHaveLength(2);
  });

  it('lists clear on a group and on a center that holds something, and refuses arguments', async () => {
    const t = setup();
    expect(t.agent.snapshot().find((entry) => entry.ref === 'toaster:center')?.actions).toEqual(['open']);
    expect(error(await t.act('toaster:center', 'clear'))).toBe('"clear" is not available on "toaster:center" now. Available: open.');
    t.add('Deploy 1', { group: 'deploys' });
    expect(t.group('deploys').actions).toEqual(['clear']);
    expect(error(await t.act(t.group('deploys').ref, 'clear', ['all']))).toBe(`"clear" on "${t.group('deploys').ref}" takes no arguments.`);
  });
});

describe('a person busy with the Toaster, and no panel', () => {
  it('the center opens on it once they stop using the Toaster, after the attention delay', async () => {
    const t = scene();
    t.hover(true);
    expect(error(await t.act(t.listed('Deploy 1').ref, 'press'))).toBe(LATER_ON('Deploy 1'));
    t.clock.advanceBy(10_000);
    expect(t.state().open).toBe(false);
    t.hover(false);
    t.clock.advanceBy(599);
    expect(t.state().open).toBe(false);
    t.clock.advanceBy(1);
    expect(t.state().open).toBe(true);
    expect(t.group('deploys').expanded).toBe(true);
    expect(t.lines()).toEqual(['toaster:center open false>true agent', 'deploys expanded false>true agent']);
    expect(t.focusRequests).toEqual([]);
  });

  it('a group and the center wait the same way', async () => {
    const t = scene();
    t.hover(true);
    expect(error(await t.act(t.group('deploys').ref, 'clear'))).toContain('The notification center will open on the group "deploys" once they stop using the Toaster.');
    expect(error(await t.act('toaster:center', 'clear'))).toContain('The notification center will open once they stop using the Toaster.');
    t.hover(false);
    t.clock.advanceBy(600);
    expect(t.state().open).toBe(true);
  });

  it('the newest request wins over one for the Island, and the other way round', async () => {
    const t = scene();
    admit(t.controller, { id: 'toast', title: 'Toast', duration: null, attention: 'stack', center: false, action: command() });
    t.hover(true);
    error(await t.act(t.find('notification', 'Toast').ref, 'press'));
    error(await t.act(t.listed('Deploy 1').ref, 'press'));
    t.hover(false);
    t.clock.advanceBy(600);
    expect(t.state().open).toBe(true);
    expect(t.controller.getSnapshot().island.open).toBe(false);
    t.center.close();
    t.hover(true);
    error(await t.act(t.listed('Deploy 1').ref, 'press'));
    error(await t.act(t.find('notification', 'Toast').ref, 'press'));
    t.hover(false);
    t.clock.advanceBy(600);
    expect(t.state().open).toBe(false);
    expect(t.controller.getSnapshot().island.open).toBe(true);
  });

  it('a request is dropped when its notification closes or the panel unmounts', async () => {
    const t = scene();
    t.hover(true);
    error(await t.act(t.listed('Deploy 1').ref, 'press'));
    t.port.dismiss(t.state().entries.find((entry) => entry.content.title === 'Deploy 1')!.handle, 'close-button');
    t.hover(false);
    t.clock.advanceBy(10_000);
    expect(t.state().open).toBe(false);
    t.hover(true);
    error(await t.act('toaster:center', 'clear'));
    t.hidePanel();
    t.hover(false);
    t.clock.advanceBy(10_000);
    expect(t.state().open).toBe(false);
  });

  it('without a panel nothing opens and the agent is told to explain', async () => {
    const t = scene();
    t.hidePanel();
    expect(error(await t.act(t.listed('Deploy 1').ref, 'press')))
      .toBe('Needs a person: "Undo" on "Deploy 1". No notification center is on screen, so tell them what it does.');
    expect(error(await t.act(t.group('deploys').ref, 'clear')))
      .toBe(`Needs a person: "clear" on "${t.group('deploys').ref}". No notification center is on screen, so tell them what to clear.`);
    expect(error(await t.act('toaster:center', 'clear')))
      .toBe('Needs a person: "clear" on "toaster:center". No notification center is on screen, so tell them what to clear.');
    expect(t.state().open).toBe(false);
    expect(t.state().entries).toHaveLength(3);
  });

  it('a toast still opens the Island, as without a center', async () => {
    const t = setup();
    admit(t.controller, { id: 'toast', title: 'Toast', duration: null, attention: 'stack', action: command() });
    expect(error(await t.act(t.find('notification', 'Toast').ref, 'press')))
      .toBe('Needs a person: "Undo" on "Toast". The Island is open on it. Ask them to press "Undo" themselves.');
    expect(t.controller.getSnapshot().island.open).toBe(true);
    expect(t.state().open).toBe(false);
  });
});

describe('verbs of the steps that need a person', () => {
  it('say when a person is needed and that clearing one by one is no way around it', () => {
    const { verbs } = setup().component;
    for (const text of [verbs.center!.clear!, verbs['center-group']!.clear!]) {
      expect(text).toContain('Needs a person');
      expect(text).toContain("Clearing a group or the whole center is a person's step: dismissing its notifications one by one does not get around it.");
    }
    for (const verb of ['press', 'submit']) {
      expect(verbs['center-notification']![verb]).toContain('needs a person unless the app approves it');
      expect(verbs['center-notification']![verb]).toContain('Never under "deny"');
    }
  });

  it("say that the Toaster's clear leaves the center's notifications, as it does", async () => {
    const t = setup();
    t.add('Deploy 1', { group: 'deploys' });
    t.add('Deploy 2', { group: 'deploys' });
    admit(t.controller, { id: 'live', title: 'Deploy 3', description: { kind: 'text', text: 'Live' }, group: 'deploys', duration: null, attention: 'stack' });
    expect(t.group('deploys').count).toBe(3);
    const { verbs } = t.component;
    expect(verbs.toaster!.clear).toContain('the notifications already in the center stay');
    expect(verbs.toaster!.clear).toContain('"clear" on the center\'s record, a person\'s step');
    // The Toaster's own step closes the live toast only; the center keeps what it holds.
    expect(done(await t.act('toaster', 'clear'))).toEqual({ step: 0, ref: 'toaster' });
    expect(t.group('deploys').count).toBe(2);
    expect(t.center.getSnapshot().entries.map((entry) => entry.content.title)).toEqual(['Deploy 2', 'Deploy 1']);
    // Without a center the Toaster's verbs are those of 1.4.
    expect(toasterAgent(createCloudlet()).verbs.toaster!.clear).toBe('No arguments. Closes every notification at once.');
  });
});
