import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createNotificationCenter, type NotificationCenterOptions } from '@cloudlet/toast/center';
import type { FormAction, NotificationSpec } from '../../packages/toast/src/contracts/notifications.js';
import {
  toasterAgent, type CenterEntry, type CenterGroupEntry, type CenterNotificationEntry, type NotificationEntry, type ToasterCenterAgentEntry,
} from '../../packages/toast/src/agent.js';
import { getCenterPort } from '../../packages/toast/src/core/center.js';
import { acknowledge, admit, attach, harness } from '../support/controller-harness.js';

const described = { kind: 'text' as const, text: 'More' };
const START = Date.UTC(2026, 10, 30, 9, 0, 0);

/** A controller with a center, its port and the adapter given the center. */
function connected(options?: NotificationCenterOptions<unknown>) {
  const { controller, clock, bridge } = harness();
  const center = createNotificationCenter(controller, options);
  const port = getCenterPort(center as never);
  const agent = toasterAgent(controller, { center });
  let tick = 0;
  // Each notification a second after the last, so the order reads as arrival.
  const show = (title: string, extra: Partial<NotificationSpec<unknown>> = {}) => {
    vi.setSystemTime(START + ++tick * 1000);
    return admit(controller, { title, description: described, duration: null, ...extra });
  };
  const add = (title: string, extra: object = {}) => {
    const result = center.add({ title, description: described, time: START + ++tick * 1000, ...extra });
    if (result.status !== 'created') throw new Error(`Expected creation, received ${result.status}`);
    return result.handle;
  };
  const rows = () => agent.snapshot().map((entry) => [entry.ref, entry.component, 'label' in entry ? entry.label : null]);
  const find = <Component extends ToasterCenterAgentEntry['component']>(component: Component, label: string) => {
    const entry = agent.snapshot().find((item) => item.component === component && 'label' in item && item.label === label);
    if (!entry) throw new Error(`Missing ${component} ${label}`);
    return entry as Extract<ToasterCenterAgentEntry, { readonly component: Component }>;
  };
  const centerRecord = () => agent.snapshot().find((entry) => entry.component === 'center') as CenterEntry;
  return { controller, clock, bridge, center, port, agent, show, add, rows, find, centerRecord };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(START);
});
afterEach(() => { vi.useRealTimers(); });

describe('toasterAgent with a notification center', () => {
  it('reads as before without a center: no center records and no center key', () => {
    const { controller } = harness();
    createNotificationCenter(controller);
    admit(controller, { title: 'Kept', description: described, duration: null });
    const plain = toasterAgent(controller).snapshot();
    expect(plain.map((entry) => entry.component)).toEqual(['toaster', 'notification']);
    expect(plain[1]).not.toHaveProperty('center');
    // Given `center: undefined`, the adapter is the one without a center.
    expect(toasterAgent(controller, { name: 'other', center: undefined as never }).snapshot().map((entry) => entry.component))
      .toEqual(['toaster', 'notification']);
  });

  it('refuses a center of another controller, of no controller or not a center', () => {
    const { controller } = harness();
    const other = harness().controller;
    const foreign = createNotificationCenter(other);
    expect(() => toasterAgent(controller, { center: foreign })).toThrow(TypeError);
    // This controller has no center at all.
    expect(() => toasterAgent(controller, { center: { ...foreign } })).toThrow(TypeError);
    createNotificationCenter(controller);
    expect(() => toasterAgent(controller, { center: foreign })).toThrow(TypeError);
    expect(() => toasterAgent(controller, { center: null as never })).toThrow(TypeError);
    expect(() => toasterAgent(controller, { center: {} as never })).toThrow(TypeError);
  });

  it('lists the Toaster, its toasts, the center, then each group with its records and the single ones', () => {
    const t = connected();
    t.add('Deploy 1', { group: 'deploys' });
    t.add('Alone');
    t.add('Mail', { group: 'mail' });
    t.add('Deploy 2', { group: 'deploys' });
    t.show('Deploy live', { group: 'deploys' });
    t.show('Plain toast', { center: false });
    expect(t.rows()).toEqual([
      ['toaster', 'toaster', null],
      ['toaster:1', 'notification', 'Plain toast'],
      ['toaster:2', 'notification', 'Deploy live'],
      ['toaster:center', 'center', null],
      ['toaster:group:1', 'center-group', 'deploys'],
      ['toaster:3', 'center-notification', 'Deploy 2'],
      ['toaster:4', 'center-notification', 'Deploy 1'],
      ['toaster:group:2', 'center-group', 'mail'],
      ['toaster:5', 'center-notification', 'Mail'],
      ['toaster:6', 'center-notification', 'Alone'],
    ]);
    // The live toast stands only among the Toaster's notifications; its group lists its ref.
    expect(t.find('center-group', 'deploys').entries).toEqual(['toaster:2', 'toaster:3', 'toaster:4']);
    expect(t.find('notification', 'Deploy live').center).toEqual({ group: 'toaster:group:1', time: new Date(START + 5000).toISOString(), unseen: true });
    expect(t.find('notification', 'Plain toast').center).toBeNull();
  });

  it('describes the center: open, mounted, count and unseen, with no steps yet', () => {
    const t = connected();
    expect(t.centerRecord()).toEqual({ ref: 'toaster:center', component: 'center', actions: [], open: false, mounted: false, count: 0, unseen: 0 });
    t.add('Older');
    t.show('Live');
    expect(t.centerRecord()).toMatchObject({ open: false, count: 2, unseen: 2 });
    expect(t.center.open().status).toBe('applied');
    expect(t.centerRecord()).toMatchObject({ open: true, count: 2, unseen: 0 });
    expect(t.center.close().status).toBe('applied');
    t.add('Newer');
    expect(t.centerRecord()).toMatchObject({ open: false, count: 3, unseen: 1 });
  });

  it('describes a group: its key, count, unseen, expanded and entries newest first', () => {
    const t = connected({ groupBy: (entry) => entry.content.title.split(' ')[0] });
    t.add('Build 1');
    t.add('Build 2');
    t.add('Single');
    t.center.open();
    t.center.close();
    t.add('Build 3');
    const group = t.find('center-group', 'Build') as CenterGroupEntry;
    expect(group).toEqual({
      ref: 'toaster:group:1', component: 'center-group', actions: ['clear'], label: 'Build', count: 3, unseen: 1, expanded: false,
      entries: [t.find('center-notification', 'Build 3').ref, t.find('center-notification', 'Build 2').ref, t.find('center-notification', 'Build 1').ref],
    });
    // A key `groupBy` gives a group of one is still a group; it is never expanded.
    expect(t.find('center-group', 'Single')).toMatchObject({ count: 1, expanded: false, entries: [t.find('center-notification', 'Single').ref] });
    expect(t.port.setExpanded('Build', true).status).toBe('applied');
    expect(t.find('center-group', 'Build').expanded).toBe(true);
    expect(t.find('center-notification', 'Build 2').group).toBe('toaster:group:1');
  });

  it('describes a notification of the center with its time, unseen mark and group, without the toast fields', () => {
    const t = connected();
    const run = vi.fn();
    t.add('Deploy failed', {
      kind: 'error', priority: 'high', group: 'deploys',
      progress: { kind: 'determinate', value: 0.25, label: 'Quarter' },
      action: { kind: 'command', label: 'Retry', run, agent: 'allow' },
    });
    t.add('Shared', { description: { kind: 'rich', content: { type: 'b' }, announcement: 'Shared with Anna' } });
    expect(t.find('center-notification', 'Deploy failed')).toEqual({
      ref: 'toaster:2', component: 'center-notification', actions: ['dismiss', 'press'],
      label: 'Deploy failed', text: 'More', kind: 'error', priority: 'high', occurrences: 1,
      progress: { kind: 'determinate', value: 0.25, label: 'Quarter' }, draft: false, operation: null,
      action: { kind: 'command', label: 'Retry', status: 'idle', message: null, agent: 'allow' },
      time: new Date(START + 1000).toISOString(), unseen: true, group: 'toaster:group:1',
    });
    const shared = t.find('center-notification', 'Shared');
    expect(shared).toMatchObject({ text: 'Shared with Anna', group: null, time: '2026-11-30T09:00:02.000Z' });
    for (const key of ['location', 'remainingMs', 'pauseReasons', 'data', 'center']) expect(shared).not.toHaveProperty(key);
    t.center.open();
    expect(t.find('center-notification', 'Shared').unseen).toBe(false);
  });

  it('writes a time a Date cannot hold as the furthest one it can', () => {
    const t = connected();
    t.add('Far', { time: 1e20 });
    t.add('Early', { time: -1e20 });
    expect(t.find('center-notification', 'Far').time).toBe('+275760-09-13T00:00:00.000Z');
    expect(t.find('center-notification', 'Early').time).toBe('-271821-04-20T00:00:00.000Z');
  });

  it('keeps one ref for a notification before and after its toast leaves for the center', () => {
    const t = connected();
    const lease = attach(t.bridge);
    t.show('Steady', { center: false });
    const handle = t.show('Leaving', { duration: 4000, group: 'mail' });
    acknowledge(t.bridge, lease, handle);
    const before = t.find('notification', 'Leaving');
    expect(before.center).toEqual({ group: 'toaster:group:1', time: new Date(START + 2000).toISOString(), unseen: true });
    t.clock.advanceBy(60_000);
    expect(t.controller.getSnapshot().notifications.some((item) => item.handle === handle)).toBe(false);
    const after = t.find('center-notification', 'Leaving');
    expect(after.ref).toBe(before.ref);
    expect(after).toMatchObject({ group: 'toaster:group:1', time: before.center!.time, unseen: true });
    expect(t.agent.snapshot().filter((entry) => 'label' in entry && entry.label === 'Leaving')).toHaveLength(1);
    // Opening the center takes the live toast too: the same ref again.
    t.show('Live', { group: 'mail' });
    const liveRef = t.find('notification', 'Live').ref;
    t.center.open();
    expect(t.find('center-notification', 'Live').ref).toBe(liveRef);
    expect(t.find('center-group', 'mail').entries).toEqual([liveRef, before.ref]);
  });

  it('gives a notification added from a backend a record of its own with a new ref', () => {
    const t = connected();
    t.show('Toast');
    const before = t.agent.snapshot();
    t.add('From backend', { id: 'server-7' });
    const after = t.agent.snapshot();
    expect(after).not.toBe(before);
    expect(after.map((entry) => entry.ref)).toEqual(['toaster', 'toaster:1', 'toaster:center', 'toaster:2']);
    expect(t.find('center-notification', 'From backend').ref).toBe('toaster:2');
  });

  it('labels a group with the key groupBy gives', () => {
    const t = connected({ groupBy: (entry) => (entry.data as { readonly thread?: string } | null)?.thread });
    t.add('Reply 1', { data: { thread: 'thread-42' } });
    t.add('Reply 2', { data: { thread: 'thread-42' } });
    t.add('Note');
    expect(t.rows()).toEqual([
      ['toaster', 'toaster', null],
      ['toaster:center', 'center', null],
      ['toaster:1', 'center-notification', 'Note'],
      ['toaster:group:1', 'center-group', 'thread-42'],
      ['toaster:2', 'center-notification', 'Reply 2'],
      ['toaster:3', 'center-notification', 'Reply 1'],
    ]);
  });

  it('returns the same frozen array until the controller or the center changes', () => {
    const t = connected();
    t.add('One', { group: 'g' });
    t.add('Two', { group: 'g' });
    const first = t.agent.snapshot();
    expect(Object.isFrozen(first)).toBe(true);
    expect(first.every((entry) => Object.isFrozen(entry))).toBe(true);
    expect(t.agent.snapshot()).toBe(first);
    expect(t.port.setExpanded('g', true).status).toBe('applied');
    const expanded = t.agent.snapshot();
    expect(expanded).not.toBe(first);
    expect(t.agent.snapshot()).toBe(expanded);
    t.center.open();
    expect(t.agent.snapshot()).not.toBe(expanded);
  });

  it('keeps data, form values, hints and the form\'s own messages out of the snapshot', () => {
    const t = connected();
    const form: FormAction = {
      kind: 'form', label: 'Send', run: vi.fn(),
      fields: [
        { name: 'reply', kind: 'text', label: 'Reply', placeholder: 'Placeholder hint', defaultValue: 'Default text' },
        { name: 'note', kind: 'textarea', label: 'Note' },
      ],
      validate: (values) => ({ reply: `Rejected: ${values.reply}` }),
    };
    const handle = t.add('Question', { action: form, data: { account: 'internal-id-42' } });
    expect(t.port.setFormValue(handle, 'reply', 'Typed by the person').status).toBe('applied');
    expect(t.port.invokeAction(handle).status).toBe('invalid');
    const entry = t.find('center-notification', 'Question') as CenterNotificationEntry;
    expect(entry.draft).toBe(true);
    expect(entry.action).toMatchObject({
      kind: 'form', agent: 'confirm', error: null,
      fields: [
        { name: 'reply', label: 'Reply', filled: true, filledBy: 'user', error: "Not accepted by the form's own check" },
        { name: 'note', label: 'Note', filled: false, filledBy: null, error: null },
      ],
    });
    const json = JSON.stringify(t.agent.snapshot());
    for (const hidden of ['internal-id-42', 'Typed by the person', 'Placeholder hint', 'Default text', 'Rejected']) expect(json).not.toContain(hidden);
  });

  it('reads the panel mark: mounted while one mark or more is held, each change a commit', () => {
    const t = connected();
    const commits = vi.fn();
    t.controller.subscribe(commits);
    const first = t.port.mountPanel();
    expect(t.centerRecord().mounted).toBe(true);
    expect(commits).toHaveBeenCalledTimes(1);
    const second = t.port.mountPanel();
    expect(commits).toHaveBeenCalledTimes(1);
    first();
    first();
    expect(t.centerRecord().mounted).toBe(true);
    expect(commits).toHaveBeenCalledTimes(1);
    second();
    expect(t.centerRecord().mounted).toBe(false);
    expect(commits).toHaveBeenCalledTimes(2);
    // A mark after dispose commits nothing.
    t.controller.dispose();
    commits.mockClear();
    t.port.mountPanel()();
    expect(commits).not.toHaveBeenCalled();
    expect(t.agent.snapshot()).toEqual([]);
  });

  it('keeps the Toaster records as the adapter without a center has them, plus the center key', () => {
    const t = connected();
    attach(t.bridge);
    t.show('Toast', { action: { kind: 'command', label: 'Undo', run: vi.fn(), agent: 'allow' } });
    t.show('Plain', { center: false });
    const plain = toasterAgent(t.controller).snapshot();
    const withCenter = t.agent.snapshot();
    expect(withCenter.slice(0, plain.length).map((entry) => {
      if (entry.component !== 'notification') return entry;
      const { center, ...rest } = entry as NotificationEntry & { readonly center: unknown };
      void center;
      return rest;
    })).toEqual(plain);
  });
});
