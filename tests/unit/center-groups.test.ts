import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createNotificationCenter, type NotificationCenterEntry, type NotificationCenterOptions } from '@cloudlet/toast/center';
import type { SemanticEvent } from '../../packages/toast/src/contracts/events.js';
import type { NotificationSpec } from '../../packages/toast/src/contracts/notifications.js';
import { getCenterPort } from '../../packages/toast/src/core/center.js';
import { admit, harness, type Core } from '../support/controller-harness.js';

const described = { kind: 'text' as const, text: 'More' };

/** A controller with a center (and its port), recording events and subscribe calls. */
function connected(options?: NotificationCenterOptions<unknown>) {
  const { controller, clock } = harness();
  const center = createNotificationCenter(controller, options);
  const port = getCenterPort(center as never);
  const events: SemanticEvent[] = [];
  controller.onEvent((event) => events.push(event));
  const notified = vi.fn();
  center.subscribe(notified);
  let tick = 0;
  // Each notification a millisecond after the last, so the order reads as arrival.
  const show = (title: string, extra: Partial<NotificationSpec<unknown>> = {}) => {
    vi.setSystemTime(1_000_000 + ++tick);
    return admit(controller, { title, description: described, duration: null, ...extra });
  };
  const groups = () => center.getSnapshot().groups.map((group) =>
    [group.key, group.entries.map((entry) => entry.content.title), group.expanded]);
  const closed = () => events.filter((event) => event.type === 'closed').map((event) => [event.handle.id, event.reason, event.source]);
  const diagnostics = () => events.filter((event) => event.type === 'diagnostic').map((event) => event.diagnostic);
  return { controller, clock, center, port, events, notified, show, groups, closed, diagnostics };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(1_000_000);
});
afterEach(() => { vi.useRealTimers(); });

describe('groups of the notification center', () => {
  it('gathers entries by their group key, each group where its newest entry stands', () => {
    const t = connected();
    t.show('Deploy 1', { group: 'deploys' });
    t.show('Alone');
    t.show('Deploy 2', { group: 'deploys' });
    t.show('Mail', { group: 'mail' });
    t.show('Deploy 3', { group: 'deploys' });
    expect(t.groups()).toEqual([
      ['deploys', ['Deploy 3', 'Deploy 2', 'Deploy 1'], false],
      ['mail', ['Mail'], false],
      [null, ['Alone'], false],
    ]);
    const snapshot = t.center.getSnapshot();
    // The flat list stays as it was, and each group holds the very entries of it.
    expect(snapshot.entries.map((entry) => entry.content.title)).toEqual(['Deploy 3', 'Mail', 'Deploy 2', 'Alone', 'Deploy 1']);
    expect(snapshot.groups[0]!.entries[1]).toBe(snapshot.entries[2]);
    expect(Object.isFrozen(snapshot.groups) && Object.isFrozen(snapshot.groups[0]) && Object.isFrozen(snapshot.groups[0]!.entries)).toBe(true);
  });

  it('gives every notification without a key a group of its own', () => {
    const t = connected();
    t.show('One');
    t.show('Two');
    expect(t.groups()).toEqual([[null, ['Two'], false], [null, ['One'], false]]);
  });

  it('moves a group to the top when a new notification of it arrives', () => {
    const t = connected();
    t.show('Deploy 1', { group: 'deploys' });
    t.show('Deploy 2', { group: 'deploys' });
    t.show('Mail', { group: 'mail' });
    t.show('Alone');
    expect(t.groups().map(([key]) => key)).toEqual([null, 'mail', 'deploys']);
    t.show('Deploy 3', { group: 'deploys' });
    expect(t.groups()).toEqual([
      ['deploys', ['Deploy 3', 'Deploy 2', 'Deploy 1'], false], [null, ['Alone'], false], ['mail', ['Mail'], false]]);
    // An added record with an older time joins its group below the newer ones.
    t.center.add({ title: 'Deploy 0', group: 'deploys', time: 0 });
    expect(t.groups()[0]).toEqual(['deploys', ['Deploy 3', 'Deploy 2', 'Deploy 1', 'Deploy 0'], false]);
  });

  it('keeps every unchanged group and the snapshot itself, and stays silent while nothing of them changes', () => {
    const t = connected();
    t.show('Deploy 1', { group: 'deploys' });
    t.show('Deploy 2', { group: 'deploys' });
    const mail = t.show('Mail', { group: 'mail' });
    const plain = admit(t.controller, { title: 'Saved', duration: null });
    const before = t.center.getSnapshot();
    const calls = t.notified.mock.calls.length;
    t.controller.update(plain, { title: 'Saved again' });
    t.clock.advanceBy(10_000);
    expect(t.center.getSnapshot()).toBe(before);
    expect(t.notified).toHaveBeenCalledTimes(calls);
    t.controller.update(mail, { title: 'Mail, renamed' });
    const after = t.center.getSnapshot();
    expect(after).not.toBe(before);
    expect(t.notified).toHaveBeenCalledTimes(calls + 1);
    expect(after.groups[0]).not.toBe(before.groups[0]);
    expect(after.groups[1]).toBe(before.groups[1]);
  });
});

describe('the center groupBy', () => {
  it('groups by the key it gives, asked with the spec group, and lets null or junk stand alone', () => {
    const groupBy = vi.fn((entry: NotificationCenterEntry<unknown>) => {
      const title = entry.content.title;
      if (title.startsWith('Build')) return 'builds';
      if (title === 'Null') return null;
      if (title === 'Undefined') return undefined;
      if (title === 'Empty') return '';
      if (title === 'Blank') return '  ';
      if (title === 'Number') return 7 as never;
      return entry.group;
    });
    const t = connected({ groupBy });
    t.show('Build 1', { group: 'ignored' });
    t.show('Build 2');
    t.show('Null', { group: 'deploys' });
    t.show('Undefined', { group: 'deploys' });
    t.show('Empty', { group: 'deploys' });
    t.show('Blank', { group: 'deploys' });
    t.show('Number', { group: 'deploys' });
    t.show('Kept', { group: 'deploys' });
    expect(groupBy).toHaveBeenCalledWith(expect.objectContaining({ group: 'ignored', content: expect.objectContaining({ title: 'Build 1' }) }));
    expect(t.groups()).toEqual([
      ['deploys', ['Kept'], false], [null, ['Number'], false], [null, ['Blank'], false], [null, ['Empty'], false],
      [null, ['Undefined'], false], [null, ['Null'], false], ['builds', ['Build 2', 'Build 1'], false]]);
    // The entry carries the key it stands in.
    expect(t.center.getSnapshot().entries.map((entry) => entry.group)).toEqual(['deploys', null, null, null, null, null, 'builds', 'builds']);
    expect(t.diagnostics()).toEqual([]);
  });

  it('is asked once per new or changed entry, not on every snapshot', () => {
    const groupBy = vi.fn(() => 'all');
    const t = connected({ groupBy });
    const first = t.show('First');
    t.show('Second');
    admit(t.controller, { title: 'Not for the center' });
    t.center.getSnapshot();
    t.center.getSnapshot();
    expect(groupBy).toHaveBeenCalledTimes(2);
    t.controller.update(first, { title: 'First, renamed' });
    t.center.getSnapshot();
    expect(groupBy).toHaveBeenCalledTimes(3);
    // Leaving the Toaster changes the entry (toast: false), so it is asked again.
    t.center.open();
    t.center.getSnapshot();
    expect(groupBy).toHaveBeenCalledTimes(5);
  });

  it('falls back to the spec group when it throws and reports one diagnostic, while the commit is delivered', () => {
    const failure = new Error('groupBy broke');
    const t = connected({ groupBy: () => { throw failure; } });
    t.show('Deploy 1', { group: 'deploys' });
    // Reported by the commit itself, before anyone read the snapshot.
    expect(t.diagnostics()).toEqual([expect.objectContaining({ code: 'callback-error', source: 'center.groupBy', error: failure })]);
    t.show('Deploy 2', { group: 'deploys' });
    t.show('Alone');
    expect(t.groups()).toEqual([[null, ['Alone'], false], ['deploys', ['Deploy 2', 'Deploy 1'], false]]);
    expect(t.diagnostics()).toHaveLength(1);
  });

  it('keeps the first settings on a second call and refuses settings that are not valid', () => {
    const { controller } = harness();
    const center = createNotificationCenter(controller, { groupBy: () => 'first' });
    const second = vi.fn(() => 'second');
    expect(createNotificationCenter(controller, { groupBy: second })).toBe(center);
    expect(createNotificationCenter(controller)).toBe(center);
    admit(controller, { title: 'One', center: true });
    expect(center.getSnapshot().groups.map((group) => group.key)).toEqual(['first']);
    expect(second).not.toHaveBeenCalled();

    const fresh = () => harness().controller;
    expect(() => createNotificationCenter(fresh(), { groupBy: 'kind' as never })).toThrow(new TypeError('groupBy: Expected a function'));
    expect(() => createNotificationCenter(fresh(), { group: () => 'x' } as never)).toThrow(new TypeError('group: Unknown field'));
    expect(() => createNotificationCenter(fresh(), null as never)).toThrow(new TypeError('options: Expected a plain object'));
    expect(() => createNotificationCenter(fresh(), [] as never)).toThrow(TypeError);
    // Settings are checked on a second call too, and still change nothing.
    expect(() => createNotificationCenter(controller, { groupBy: 1 as never })).toThrow(TypeError);
    expect(createNotificationCenter(fresh(), { groupBy: undefined } as never).getSnapshot().groups).toEqual([]);
  });
});

describe('expanding groups through the center port', () => {
  it('expands and collapses a group as one commit without events', () => {
    const t = connected();
    t.show('Deploy 1', { group: 'deploys' });
    t.show('Deploy 2', { group: 'deploys' });
    t.show('Mail 1', { group: 'mail' });
    t.show('Mail 2', { group: 'mail' });
    const before = t.center.getSnapshot();
    const events = t.events.length;
    const calls = t.notified.mock.calls.length;
    const revision = t.controller.getSnapshot().revision;

    expect(t.port.setExpanded('deploys', true)).toEqual({ status: 'applied' });
    const after = t.center.getSnapshot();
    expect(t.groups()).toEqual([['mail', ['Mail 2', 'Mail 1'], false], ['deploys', ['Deploy 2', 'Deploy 1'], true]]);
    expect(after.groups[0]).toBe(before.groups[0]);
    expect(after.entries).toBe(before.entries);
    expect(t.notified).toHaveBeenCalledTimes(calls + 1);
    expect(t.controller.getSnapshot().revision).toBe(revision + 1);
    expect(t.events).toHaveLength(events);

    expect(t.port.setExpanded('deploys', true)).toEqual({ status: 'unchanged' });
    // Several groups can be expanded at once.
    expect(t.port.setExpanded('mail', true)).toEqual({ status: 'applied' });
    expect(t.groups().map(([, , expanded]) => expanded)).toEqual([true, true]);
    expect(t.port.setExpanded('deploys', false)).toEqual({ status: 'applied' });
    expect(t.groups().map(([, , expanded]) => expanded)).toEqual([true, false]);
    expect(t.events).toHaveLength(events);
  });

  it('collapses every group in the commit that opens the center, not when it closes', () => {
    const t = connected();
    t.show('Deploy 1', { group: 'deploys' });
    t.show('Deploy 2', { group: 'deploys' });
    t.port.setOpen(true);
    t.port.setExpanded('deploys', true);
    const calls = t.notified.mock.calls.length;
    t.port.setOpen(false);
    expect(t.notified).toHaveBeenCalledTimes(calls + 1);
    expect(t.center.getSnapshot()).toMatchObject({ open: false, groups: [{ key: 'deploys', expanded: true }] });
    t.center.open();
    expect(t.notified).toHaveBeenCalledTimes(calls + 2);
    expect(t.center.getSnapshot()).toMatchObject({ open: true, groups: [{ key: 'deploys', expanded: false }] });
  });

  it('forgets an expanded group once it shrinks to one entry or leaves', () => {
    const t = connected();
    const first = t.show('Deploy 1', { group: 'deploys' });
    const second = t.show('Deploy 2', { group: 'deploys' });
    t.port.setExpanded('deploys', true);
    t.controller.dismiss(second);
    expect(t.groups()).toEqual([['deploys', ['Deploy 1'], false]]);
    t.show('Deploy 3', { group: 'deploys' });
    expect(t.groups()).toEqual([['deploys', ['Deploy 3', 'Deploy 1'], false]]);

    // Shrinking without anyone reading the snapshot in between forgets it too.
    t.port.setExpanded('deploys', true);
    t.controller.dismiss(first);
    t.show('Deploy 4', { group: 'deploys' });
    expect(t.groups()).toEqual([['deploys', ['Deploy 4', 'Deploy 3'], false]]);
  });

  it('refuses a group that is gone or has one entry, and input that is not valid', () => {
    const t = connected();
    t.show('Deploy 1', { group: 'deploys' });
    t.show('Alone');
    expect(t.port.setExpanded('deploys', true)).toEqual({ status: 'rejected', reason: 'stale-handle' });
    expect(t.port.setExpanded('unknown', true)).toEqual({ status: 'rejected', reason: 'stale-handle' });
    expect(t.port.setExpanded(null as never, true)).toEqual({ status: 'rejected', reason: 'invalid-input' });
    expect(t.port.setExpanded('deploys', 'yes' as never)).toEqual({ status: 'rejected', reason: 'invalid-input' });
    expect(t.groups().every(([, , expanded]) => !expanded)).toBe(true);
    t.controller.dispose();
    expect(t.port.setExpanded('deploys', true)).toEqual({ status: 'rejected', reason: 'disposed' });
  });
});

describe('clearing through the center port', () => {
  it('clears every entry of a group as the person in one commit, live toasts included', () => {
    const t = connected();
    const onClose = vi.fn();
    const left = t.show('Deploy 1', { group: 'deploys', onClose });
    t.center.open();
    t.center.close();
    const live = t.show('Deploy 2', { group: 'deploys' });
    const mail = t.show('Mail', { group: 'mail' });
    expect(t.center.getSnapshot().entries.map((entry) => entry.toast)).toEqual([true, true, false]);
    const calls = t.notified.mock.calls.length;

    expect(t.port.clearGroup('deploys')).toEqual({ status: 'cleared', count: 2 });
    // In the group's order, newest first.
    expect(t.closed()).toEqual([[live.id, 'clear-button', 'user'], [left.id, 'clear-button', 'user']]);
    expect(onClose).toHaveBeenCalledWith({ handle: left, reason: 'clear-button', source: 'user' });
    expect(t.notified).toHaveBeenCalledTimes(calls + 1);
    expect(t.controller.getSnapshot().notifications.map((item) => item.handle)).toEqual([mail]);
    expect(t.groups()).toEqual([['mail', ['Mail'], false]]);
  });

  it('clears a group gathered by groupBy and nothing for a key no group has', () => {
    const t = connected({ groupBy: (entry) => entry.kind });
    t.show('Done', { kind: 'success' });
    t.show('Broke', { kind: 'error' });
    t.show('Done too', { kind: 'success' });
    const calls = t.notified.mock.calls.length;
    expect(t.port.clearGroup('unknown')).toEqual({ status: 'cleared', count: 0 });
    expect(t.port.clearGroup(null as never)).toEqual({ status: 'cleared', count: 0 });
    expect(t.notified).toHaveBeenCalledTimes(calls);
    expect(t.port.clearGroup('success')).toEqual({ status: 'cleared', count: 2 });
    expect(t.groups()).toEqual([['error', ['Broke'], false]]);
    t.controller.dispose();
    expect(t.port.clearGroup('error')).toEqual({ status: 'rejected', reason: 'disposed' });
  });

  it('clears the whole center as the person', () => {
    const t = connected();
    const one = t.show('Deploy 1', { group: 'deploys' });
    const two = t.show('Alone');
    const saved = admit(t.controller, { title: 'Saved', duration: null });
    expect(t.port.clearAll()).toEqual({ status: 'cleared', count: 2 });
    expect(t.closed()).toEqual([[one.id, 'clear-button', 'user'], [two.id, 'clear-button', 'user']]);
    expect(t.center.getSnapshot().groups).toEqual([]);
    expect(t.controller.getSnapshot().notifications.map((item) => item.handle)).toEqual([saved]);
  });
});

describe('a controller with a grouping center', () => {
  it('shows the Toaster the same notifications as one without a center', () => {
    const run = (connect: boolean) => {
      const { controller } = harness();
      if (connect) {
        const center = createNotificationCenter(controller as Core, { groupBy: () => 'all' });
        const port = getCenterPort(center as never);
        admit(controller, { title: 'One', group: 'deploys', description: described, duration: null });
        admit(controller, { title: 'Two', group: 'deploys', description: described, duration: null });
        port.setExpanded('all', true);
      } else {
        admit(controller, { title: 'One', group: 'deploys', description: described, duration: null });
        admit(controller, { title: 'Two', group: 'deploys', description: described, duration: null });
      }
      return controller.getSnapshot().notifications.map((item) => [item.content.title, item.location, item.remainingMs]);
    };
    expect(run(true)).toEqual(run(false));
  });
});
