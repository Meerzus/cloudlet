// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAgent, type ActResult, type AgentChange, type AgentOptions } from '@cloudlet/agent';
import { createNotificationCenter, type NotificationCenterOptions } from '@cloudlet/toast/center';
import { toasterAgent, type CenterGroupEntry, type CenterNotificationEntry } from '../../packages/toast/src/agent.js';
import type { SemanticEvent } from '../../packages/toast/src/contracts/events.js';
import type { NotificationHandle } from '../../packages/toast/src/contracts/identity.js';
import type { FormAction } from '../../packages/toast/src/contracts/notifications.js';
import { getCenterPort } from '../../packages/toast/src/core/center.js';
import { verbsOf } from '../../packages/agent/src/verbs.js';
import { admit, attach, harness } from '../support/controller-harness.js';
import { createDeferred } from '../support/deferred.js';

// An agent opens and closes the notification center, expands its groups, shows, clears and fills
// its notifications, and cancels or retries their operations, each as the agent and under the
// Toaster's rules: a person busy with the Toaster is not interrupted, and what they typed stays.

const START = Date.UTC(2026, 10, 30, 9, 0, 0);
const SECRET = 'Secret words';
const form = (extra: Partial<FormAction> = {}): FormAction => ({
  kind: 'form', label: 'Send', run: vi.fn(),
  fields: [
    { name: 'reply', kind: 'text', label: 'Reply', maxLength: 20 },
    { name: 'note', kind: 'textarea', label: 'Note' },
  ],
  ...extra,
});

function setup(options: AgentOptions = {}, centerOptions?: NotificationCenterOptions<unknown>) {
  const { controller, bridge, clock } = harness();
  const center = createNotificationCenter(controller, centerOptions);
  const port = getCenterPort(center as never);
  const lease = attach(bridge);
  let unmount: (() => void) | undefined = port.mountPanel();
  const agent = createAgent(options);
  agent.connect(toasterAgent(controller, { center }));
  const changes: AgentChange[] = [];
  agent.subscribe((batch) => { changes.push(...batch); });
  const events: SemanticEvent[] = [];
  controller.onEvent((event) => { events.push(event); });
  const focusRequests: unknown[] = [];
  bridge.subscribe(() => { const request = bridge.getSnapshot().focusRequest; if (request) focusRequests.push(request); });
  const answers: ActResult[] = [];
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
  const record = () => agent.snapshot().find((entry) => entry.ref === 'toaster:center')!;
  const act = async (ref: string, action: string, args?: unknown[]) => {
    const result = await agent.act({ steps: [{ ref, action, ...(args ? { args } : {}) }] });
    answers.push(result);
    return result;
  };
  /** `label key previous>value source`, with the reason in brackets. */
  const lines = () => changes.map((change) =>
    `${change.label ?? change.ref} ${change.key} ${JSON.stringify(change.previous)}>${JSON.stringify(change.value)}${change.reason ? ` [${change.reason}]` : ''} ${change.source}`);
  const forget = () => { changes.length = 0; events.length = 0; };
  const hidePanel = () => { unmount?.(); unmount = undefined; };
  /** The person hovers the Toaster. */
  const hover = (active: boolean) => bridge.setPause(lease, { scope: 'host', reason: 'hover', active });
  return { controller, bridge, clock, lease, center, port, agent, changes, events, focusRequests, answers, add, find, listed, group, record, act, lines, forget, hidePanel, hover };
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

describe('the center record', () => {
  it('open and close the center as the agent', async () => {
    const t = setup();
    t.add('Mail');
    t.forget();
    expect(t.record().actions).toEqual(['open']);
    expect(done(await t.act('toaster:center', 'open'))).toEqual({ step: 0, ref: 'toaster:center' });
    expect(t.center.getSnapshot().open).toBe(true);
    expect(t.record().actions).toEqual(['close']);
    expect(done(await t.act('toaster:center', 'close'))).toEqual({ step: 0, ref: 'toaster:center' });
    expect(t.center.getSnapshot().open).toBe(false);
    expect(t.lines()).toEqual(['toaster:center open false>true agent', 'toaster:center open true>false agent']);
    expect(t.focusRequests).toEqual([]);
  });

  it('opening moves the live toasts that go to the center, by the agent', async () => {
    const t = setup();
    admit(t.controller, { id: 'live', title: 'Live', description: { kind: 'text', text: 'More' }, duration: null, attention: 'stack' });
    const ref = t.find('notification', 'Live').ref;
    t.forget();
    done(await t.act('toaster:center', 'open'));
    expect(t.lines()).toEqual(['toaster:center open false>true agent', 'Live place "toaster">"center" agent']);
    expect(t.listed('Live').ref).toBe(ref);
  });

  it('open needs a mounted panel and is not listed without one', async () => {
    const t = setup();
    t.hidePanel();
    expect(t.record().actions).toEqual([]);
    expect(error(await t.act('toaster:center', 'open'))).toBe('No notification center is on screen: "open" needs one.');
    expect(t.center.getSnapshot().open).toBe(false);
    // An app may still open it; the agent closes it without a panel.
    t.center.open();
    done(await t.act('toaster:center', 'close'));
    expect(t.center.getSnapshot().open).toBe(false);
  });

  it('open is refused while the person is using the Toaster', async () => {
    const t = setup();
    t.hover(true);
    expect(error(await t.act('toaster:center', 'open'))).toBe('The person is using the Island. Try again later.');
    expect(t.center.getSnapshot().open).toBe(false);
    t.hover(false);
    done(await t.act('toaster:center', 'open'));
  });

  it('close is refused while a form in the center holds what the person typed, not what the agent filled', async () => {
    const t = setup();
    const handle = t.add('Anna', { action: form() });
    t.center.open();
    const ref = t.listed('Anna').ref;
    done(await t.act(ref, 'fill', ['reply', 'Agent reply']));
    expect(t.listed('Anna').draft).toBe(true);
    done(await t.act('toaster:center', 'close'));
    t.center.open();
    expect(t.port.setFormValue(handle, 'note', SECRET).status).toBe('applied');
    expect(error(await t.act('toaster:center', 'close'))).toBe('The person is typing in a form in the notification center. Try again later.');
    expect(t.center.getSnapshot().open).toBe(true);
  });

  it('refuses arguments and a verb it does not take now', async () => {
    const t = setup();
    t.add('Mail');
    expect(error(await t.act('toaster:center', 'open', ['now']))).toBe('"open" on "toaster:center" takes no arguments.');
    expect(error(await t.act('toaster:center', 'clear'))).toBe('"clear" is not available on "toaster:center" now. Available: open.');
    expect(error(await t.act('toaster:center', 'close'))).toBe('"close" is not available on "toaster:center" now. Available: open.');
  });
});

describe('a group record', () => {
  it('expand and collapse a group in the open center as the agent', async () => {
    const t = setup();
    t.add('Deploy 1', { group: 'deploys' });
    t.add('Deploy 2', { group: 'deploys' });
    t.center.open();
    const ref = t.group('deploys').ref;
    expect(t.group('deploys').actions).toEqual(['expand']);
    t.forget();
    expect(done(await t.act(ref, 'expand'))).toEqual({ step: 0, ref });
    expect(t.group('deploys')).toMatchObject({ expanded: true, actions: ['collapse'] });
    done(await t.act(ref, 'collapse'));
    expect(t.group('deploys')).toMatchObject({ expanded: false, actions: ['expand'] });
    expect(t.lines()).toEqual(['deploys expanded false>true agent', 'deploys expanded true>false agent']);
    expect(t.center.getSnapshot().groups[0]!.expanded).toBe(false);
  });

  it('refuses a group of one, a closed center and arguments', async () => {
    const t = setup();
    t.add('Deploy 1', { group: 'deploys' });
    t.add('Alone', { group: 'single' });
    t.add('Deploy 2', { group: 'deploys' });
    const deploys = t.group('deploys').ref;
    expect(t.group('deploys').actions).toEqual([]);
    expect(error(await t.act(deploys, 'expand')))
      .toBe('The notification center is closed: "expand" needs it open. "show" on one of the group\'s notifications opens it there.');
    t.center.open();
    expect(t.group('single').actions).toEqual([]);
    expect(error(await t.act(t.group('single').ref, 'expand'))).toBe('The group "single" holds one notification, so it does not expand.');
    expect(error(await t.act(deploys, 'expand', [true]))).toBe(`"expand" on "${deploys}" takes no arguments.`);
    expect(error(await t.act(deploys, 'collapse'))).toBe(`"collapse" is not available on "${deploys}" now. Available: expand.`);
  });
});

describe('a notification in the center', () => {
  it('show opens the center and expands its group without moving focus', async () => {
    const t = setup();
    t.add('Deploy 1', { group: 'deploys' });
    t.add('Deploy 2', { group: 'deploys' });
    t.add('Alone');
    const ref = t.listed('Deploy 1').ref;
    expect(t.listed('Deploy 1').actions).toEqual(['dismiss', 'show']);
    t.forget();
    expect(done(await t.act(ref, 'show'))).toEqual({ step: 0, ref });
    expect(t.center.getSnapshot()).toMatchObject({ open: true });
    expect(t.group('deploys').expanded).toBe(true);
    expect(t.lines()).toEqual(['toaster:center open false>true agent', 'deploys expanded false>true agent']);
    // Shown now, so not listed; a notification standing alone is shown by the open center.
    expect(t.listed('Deploy 1').actions).toEqual(['dismiss']);
    expect(t.listed('Alone').actions).toEqual(['dismiss']);
    expect(t.focusRequests).toEqual([]);
  });

  it('show in the open center only expands the group', async () => {
    const t = setup();
    t.add('Deploy 1', { group: 'deploys' });
    t.add('Deploy 2', { group: 'deploys' });
    t.center.open();
    t.forget();
    done(await t.act(t.listed('Deploy 2').ref, 'show'));
    expect(t.lines()).toEqual(['deploys expanded false>true agent']);
  });

  it('show needs a mounted panel and is refused while the person is using the Toaster', async () => {
    const t = setup();
    t.add('Mail');
    const ref = t.listed('Mail').ref;
    t.hover(true);
    expect(error(await t.act(ref, 'show'))).toBe('The person is using the Island. Try again later.');
    t.hover(false);
    t.hidePanel();
    expect(t.listed('Mail').actions).toEqual(['dismiss']);
    expect(error(await t.act(ref, 'show'))).toBe('No notification center is on screen: "show" needs one.');
    expect(t.center.getSnapshot().open).toBe(false);
  });

  it('dismiss clears it for the reason programmatic, as the agent, and its ref goes stale', async () => {
    const t = setup();
    t.add('Mail');
    const ref = t.listed('Mail').ref;
    t.forget();
    expect(done(await t.act(ref, 'dismiss'))).toEqual({ step: 0, ref, gone: true });
    expect(t.lines()).toEqual(['Mail present true>false [programmatic] agent']);
    expect(t.events).toMatchObject([{ type: 'closed', reason: 'programmatic', source: 'agent' }]);
    expect(error(await t.act(ref, 'dismiss'))).toContain(`"${ref}"`);
  });

  it('dismiss is not stopped by a running action or operation, but by what the person typed', async () => {
    const t = setup();
    const running = createDeferred<void>();
    const handle = t.add('Undo', { action: { kind: 'command', label: 'Undo', run: () => running.promise } });
    t.center.open();
    expect(t.port.invokeAction(handle).status).toBe('started');
    expect(t.listed('Undo').action?.status).toBe('pending');
    done(await t.act(t.listed('Undo').ref, 'dismiss'));
    running.resolve();
    const source = createDeferred<string>();
    t.controller.track(source.promise, { pending: { title: 'Saving' }, success: { title: 'Saved' }, error: { title: 'Failed' } });
    done(await t.act(t.listed('Saving').ref, 'dismiss'));
    source.resolve('ok');
    const anna = t.add('Anna', { action: form() });
    expect(t.port.setFormValue(anna, 'note', SECRET).status).toBe('applied');
    expect(error(await t.act(t.listed('Anna').ref, 'dismiss'))).toBe('The person typed in "Note". Dismissing the notification would lose it.');
    expect(t.listed('Anna')).toBeDefined();
  });

  it('fill writes a field as the agent, never over what the person typed', async () => {
    const t = setup();
    const handle = t.add('Anna', { action: form() });
    const ref = t.listed('Anna').ref;
    t.forget();
    expect(done(await t.act(ref, 'fill', ['reply', 'On my way']))).toEqual({ step: 0, ref });
    expect(t.lines()).toEqual(['Anna field:reply null>"agent" agent']);
    expect(t.listed('Anna').action?.fields?.[0]).toMatchObject({ name: 'reply', filled: true, filledBy: 'agent' });
    expect(t.port.forms().find((item) => item.handle === handle)?.values.reply).toBe('On my way');
    t.port.setFormValue(handle, 'note', SECRET);
    expect(error(await t.act(ref, 'fill', ['note', 'Agent note']))).toBe('The person typed in "Note". An agent can\'t overwrite it.');
    expect(t.port.forms().find((item) => item.handle === handle)?.values.note).toBe(SECRET);
    expect(error(await t.act(ref, 'fill', ['reply']))).toBe(`"fill" on "${ref}" takes a field name and a value.`);
    expect(error(await t.act(ref, 'fill', ['mood', 'x']))).toBe(`No field "mood" on "${ref}". Fields: "reply", "note".`);
    expect(error(await t.act(ref, 'fill', ['reply', 'x'.repeat(21)]))).toBe('"Reply" takes at most 20 characters.');
  });

  it('cancel and retry an operation in the center as the agent', async () => {
    const t = setup();
    t.center.open();
    const sources = [createDeferred<string>(), createDeferred<string>()];
    let attempts = 0;
    let signal: AbortSignal | undefined;
    const operation = t.controller.track((context) => { signal = context.signal; return sources[attempts++]!.promise; }, {
      pending: { title: 'Uploading' }, success: { title: 'Uploaded' }, error: { title: 'Upload failed' },
    });
    const ref = t.listed('Uploading').ref;
    expect(t.listed('Uploading').actions).toEqual(['dismiss', 'cancel']);
    expect(error(await t.act(ref, 'retry'))).toBe("This operation is still running, so it can't be retried yet.");
    t.forget();
    expect(done(await t.act(ref, 'cancel'))).toEqual({ step: 0, ref, result: 'requested' });
    expect(signal?.aborted).toBe(true);
    // The notification takes its cancelling title in the same commit.
    expect(t.lines()).toEqual(['Cancellation requested operation "pending">"cancel-requested" agent']);
    expect(error(await t.act(ref, 'cancel'))).toBe('Cancelling this operation was already requested.');
    sources[0]!.reject(new Error('Offline'));
    await expect(operation.result).rejects.toThrow('Offline');
    expect(t.listed('Upload failed').actions).toEqual(['dismiss', 'retry']);
    t.forget();
    expect(done(await t.act(ref, 'retry'))).toEqual({ step: 0, ref, result: 'started' });
    expect(attempts).toBe(2);
    expect(t.lines().filter((line) => line.endsWith('operation "rejected">"pending" agent'))).toHaveLength(1);
    sources[1]!.resolve('ok');
  });

  it('a notification that leaves between check and run is not stepped on', async () => {
    let gone: (() => void) | undefined;
    const t = setup({ allow: () => { gone?.(); return true; } });
    const handle = t.add('Mail');
    const ref = t.listed('Mail').ref;
    gone = () => { t.port.dismiss(handle, 'close-button'); };
    t.forget();
    const result = await t.act(ref, 'dismiss');
    expect(result.ok).toBe(false);
    expect(t.events).toMatchObject([{ type: 'closed', reason: 'close-button', source: 'user' }]);
    expect(t.lines()).toEqual(['Mail present true>false [close-button] user']);
  });

  it('a group that shrinks between check and run is not expanded', async () => {
    let shrink: (() => void) | undefined;
    const t = setup({ allow: () => { shrink?.(); return true; } });
    const first = t.add('Deploy 1', { group: 'deploys' });
    t.add('Deploy 2', { group: 'deploys' });
    t.center.open();
    shrink = () => { t.port.dismiss(first, 'close-button'); };
    const result = await t.act(t.group('deploys').ref, 'expand');
    expect(result.ok).toBe(false);
    expect(t.center.getSnapshot().groups[0]!.expanded).toBe(false);
  });

  it('press and submit are not offered in the center yet', async () => {
    const t = setup();
    t.add('Undo', { action: { kind: 'command', label: 'Undo', run: vi.fn(), agent: 'allow' } });
    const ref = t.listed('Undo').ref;
    expect(t.listed('Undo').actions).toEqual(['dismiss', 'show']);
    expect(error(await t.act(ref, 'press'))).toBe(`"press" is not available on "${ref}" now. Available: dismiss, show.`);
  });

  it('a form value never reaches an answer or a refusal', async () => {
    const t = setup();
    const handle = t.add('Anna', { action: form() });
    t.center.open();
    t.port.setFormValue(handle, 'reply', SECRET);
    const ref = t.listed('Anna').ref;
    await t.act(ref, 'fill', ['reply', 'Agent']);
    await t.act(ref, 'dismiss');
    await t.act('toaster:center', 'close');
    await t.act(ref, 'show');
    expect(JSON.stringify(t.answers)).not.toContain(SECRET);
    expect(JSON.stringify(t.agent.snapshot())).not.toContain(SECRET);
    expect(JSON.stringify(t.changes)).not.toContain(SECRET);
  });
});

describe('verbs of the center', () => {
  it('describes every verb each record of the center lists', async () => {
    const t = setup({}, { groupBy: (entry) => entry.content.title.split(' ')[0] });
    t.add('Build 1');
    t.add('Build 2', { action: form() });
    t.center.open();
    t.controller.track(() => new Promise<never>(() => {}), { pending: { title: 'Upload' }, success: { title: 'Done' }, error: { title: 'Failed' } });
    const failed = t.controller.track(() => Promise.reject(new Error('Offline')), { pending: { title: 'Sync' }, success: { title: 'Synced' }, error: { title: 'Sync failed' } });
    await expect(failed.result).rejects.toThrow('Offline');
    const component = toasterAgent(t.controller, { center: t.center });
    const { verbs } = component;
    expect(Object.keys(verbs)).toEqual(['toaster', 'notification', 'center', 'center-group', 'center-notification']);
    expect(Object.isFrozen(verbs) && Object.isFrozen(verbs.center) && Object.isFrozen(verbs['center-group']) && Object.isFrozen(verbs['center-notification'])).toBe(true);
    const listedVerbs = new Map<string, Set<string>>();
    const collect = () => {
      for (const entry of component.snapshot()) {
        const set = listedVerbs.get(entry.component) ?? new Set<string>();
        for (const action of entry.actions) set.add(action);
        listedVerbs.set(entry.component, set);
      }
    };
    collect();
    const build = component.snapshot().find((entry) => entry.component === 'center-group')!;
    await t.act(build.ref, 'expand');
    collect();
    t.center.close();
    collect();
    for (const kind of ['center', 'center-group', 'center-notification']) {
      for (const verb of listedVerbs.get(kind) ?? []) expect(verbs[kind]?.[verb], `${kind} ${verb}`).toMatch(/\S/);
    }
    expect([...listedVerbs.get('center')!].sort()).toEqual(['close', 'open']);
    expect([...listedVerbs.get('center-group')!].sort()).toEqual(['collapse', 'expand']);
    expect([...listedVerbs.get('center-notification')!].sort()).toEqual(['cancel', 'dismiss', 'fill', 'retry', 'show']);
    // Every verb described is one a record can list, and clearing by one notification at a time is named as no way around a person.
    expect(Object.keys(verbs.center!).sort()).toEqual(['close', 'open']);
    expect(Object.keys(verbs['center-group']!).sort()).toEqual(['collapse', 'expand']);
    expect(Object.keys(verbs['center-notification']!).sort()).toEqual(['cancel', 'dismiss', 'fill', 'retry', 'show']);
    expect(verbs['center-notification']!.dismiss).toContain("Clearing a group or the whole center is a person's step");
    expect(verbs['center-group']!.expand).toContain("Clearing a group or the whole center is a person's step");
  });

  it('reach the bridge, which describes every verb the snapshot lists', () => {
    const t = setup();
    t.add('Deploy 1', { group: 'deploys' });
    t.add('Deploy 2', { group: 'deploys', action: form() });
    const described = verbsOf(t.agent);
    expect(Object.keys(described)).toEqual(['toaster', 'center', 'center-group', 'center-notification']);
    const listed = t.agent.snapshot().flatMap((entry) => entry.actions.map((verb) => [entry.component, verb] as const));
    expect(listed.length).toBeGreaterThan(4);
    for (const [kind, verb] of listed) expect(described[kind]?.[verb], `${kind} ${verb}`).toEqual(expect.any(String));
  });
});
