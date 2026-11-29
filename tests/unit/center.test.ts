import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createNotificationCenter } from '@cloudlet/toast/center';
import type { SemanticEvent } from '../../packages/toast/src/contracts/events.js';
import { acknowledge, admit, attach, harness, type Core } from '../support/controller-harness.js';

const command = { kind: 'command' as const, label: 'Undo', run: () => {} };
const titles = (center: ReturnType<typeof createNotificationCenter<unknown>>) =>
  center.getSnapshot().entries.map((entry) => entry.content.title);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(1_000_000);
});
afterEach(() => { vi.useRealTimers(); });

describe('notification center subpath', () => {
  it('keeps the toasts that go to the center by its rule', () => {
    const { controller } = harness();
    const center = createNotificationCenter(controller);
    admit(controller, { title: 'Saved' });
    admit(controller, { title: 'Described', description: { kind: 'text', text: 'More' } });
    admit(controller, { title: 'Action', action: command });
    controller.track(new Promise(() => {}), { pending: { title: 'Operation' }, success: { title: 'Done' }, error: { title: 'Failed' } });
    admit(controller, { title: 'Flagged in', center: true });
    admit(controller, { title: 'Flagged out', center: false, description: { kind: 'text', text: 'More' } });
    admit(controller, { title: 'Stacked', attention: 'stack', description: { kind: 'text', text: 'More' } });
    expect(titles(center)).toEqual(['Stacked', 'Flagged in', 'Operation', 'Action', 'Described']);
  });

  it('follows the live content: a description added or removed moves the toast in or out', () => {
    const { controller } = harness();
    const center = createNotificationCenter(controller);
    const handle = admit(controller, { title: 'Plain' });
    expect(titles(center)).toEqual([]);
    controller.update(handle, { description: { kind: 'text', text: 'Now described' } });
    expect(titles(center)).toEqual(['Plain']);
    controller.update(handle, { description: null });
    expect(titles(center)).toEqual([]);
  });

  it('gives each entry its wall-clock admission time, group and toast flag, newest first', () => {
    const { controller } = harness();
    const center = createNotificationCenter(controller);
    const first = admit(controller, { title: 'First', center: true, group: 'mail' });
    vi.setSystemTime(1_000_500);
    admit(controller, { title: 'Second', center: true });
    admit(controller, { title: 'Same time, later', center: true });
    const snapshot = center.getSnapshot();
    expect(snapshot.entries.map((entry) => [entry.content.title, entry.time])).toEqual([
      ['Same time, later', 1_000_500], ['Second', 1_000_500], ['First', 1_000_000]]);
    const entry = snapshot.entries[2]!;
    expect(entry).toMatchObject({ handle: first, kind: 'info', priority: 'normal', occurrences: 1, operation: null,
      action: { status: 'idle' }, group: 'mail', toast: true });
    expect(snapshot.entries[1]!.group).toBeNull();
    expect(snapshot.open).toBe(false);
    expect(Object.isFrozen(snapshot) && Object.isFrozen(snapshot.entries) && Object.isFrozen(entry)).toBe(true);
    // The time is when the controller admitted it, not when someone read it.
    vi.setSystemTime(2_000_000);
    controller.update(first, { title: 'First, renamed' });
    expect(center.getSnapshot().entries[2]).toMatchObject({ time: 1_000_000, content: { title: 'First, renamed' } });
  });

  it('counts the unseen entries since it connected and forgets closed ones', () => {
    const { controller } = harness();
    const before = admit(controller, { title: 'Before the center', center: true });
    const center = createNotificationCenter(controller);
    expect(center.getSnapshot()).toMatchObject({ entries: [], unseen: 0 });
    const one = admit(controller, { title: 'One', center: true });
    admit(controller, { title: 'Two', description: { kind: 'text', text: 'More' } });
    admit(controller, { title: 'Not for the center' });
    expect(center.getSnapshot().unseen).toBe(2);
    controller.dismiss(one);
    controller.dismiss(before);
    expect(center.getSnapshot()).toMatchObject({ unseen: 1, entries: [{ content: { title: 'Two' } }] });
  });

  it('returns the same snapshot until the center changes and notifies only then', () => {
    const { controller, clock } = harness();
    const center = createNotificationCenter(controller);
    const listener = vi.fn();
    center.subscribe(listener);
    const empty = center.getSnapshot();
    expect(center.getSnapshot()).toBe(empty);
    const plain = admit(controller, { title: 'Plain', duration: null });
    expect(center.getSnapshot()).toBe(empty);
    expect(listener).not.toHaveBeenCalled();
    const kept = admit(controller, { title: 'Kept', center: true, duration: null });
    const first = center.getSnapshot();
    expect(first).not.toBe(empty);
    expect(listener).toHaveBeenCalledTimes(1);
    controller.update(plain, { title: 'Plain, renamed' });
    clock.advanceBy(10_000);
    expect(center.getSnapshot()).toBe(first);
    expect(listener).toHaveBeenCalledTimes(1);
    controller.update(kept, { title: 'Kept, renamed' });
    expect(center.getSnapshot()).not.toBe(first);
    expect(center.getSnapshot().entries[0]!.handle).toBe(kept);
    expect(listener).toHaveBeenCalledTimes(2);
    expect(() => center.subscribe(null as never)).toThrow(TypeError);
  });

  it('is one center per controller, refuses a foreign controller and has an empty server snapshot', () => {
    const { controller } = harness();
    const center = createNotificationCenter(controller);
    expect(createNotificationCenter(controller)).toBe(center);
    expect(createNotificationCenter(harness().controller)).not.toBe(center);
    expect(() => createNotificationCenter({} as Core)).toThrow(TypeError);
    const server = center.getServerSnapshot();
    admit(controller, { title: 'Live', center: true });
    expect(center.getServerSnapshot()).toBe(server);
    expect(server).toEqual({ open: false, entries: [], unseen: 0 });
    expect(Object.isFrozen(server) && Object.isFrozen(server.entries)).toBe(true);
  });

  it('answers open, close, add and clear without changing anything yet, and empties on dispose', () => {
    const { controller } = harness();
    const center = createNotificationCenter(controller);
    admit(controller, { title: 'Live', center: true });
    const snapshot = center.getSnapshot();
    expect(center.open()).toEqual({ status: 'unchanged' });
    expect(center.close()).toEqual({ status: 'unchanged' });
    expect(center.add({ title: 'From the server' })).toMatchObject({ status: 'rejected' });
    expect(center.clear()).toEqual({ status: 'cleared', count: 0 });
    expect(center.getSnapshot()).toBe(snapshot);
    controller.dispose();
    expect(center.getSnapshot()).toMatchObject({ entries: [], unseen: 0 });
    expect(center.open()).toEqual({ status: 'rejected', reason: 'disposed' });
    expect(center.clear()).toEqual({ status: 'rejected', reason: 'disposed' });
  });
});

describe('a controller with a center', () => {
  // Identities differ between controllers; everything else must match.
  const normalize = (value: unknown) => JSON.parse(JSON.stringify(value).replace(/cloudlet-\d+/gu, 'cloudlet'));

  // Only notifications that stay out of the center: those that go to it leave the Toaster in time
  // (center-lifecycle.test.ts).
  async function run(withCenter: boolean) {
    const { controller, bridge, clock } = harness();
    if (withCenter) createNotificationCenter(controller);
    const events: SemanticEvent[] = [];
    const snapshots: unknown[] = [];
    controller.onEvent((event) => events.push(event));
    controller.subscribe(() => snapshots.push(bridge.getSnapshot()));
    const lease = attach(bridge);
    const described = admit(controller, { title: 'Described', center: false, description: { kind: 'text', text: 'More' } });
    acknowledge(bridge, lease, described);
    const plain = admit(controller, { title: 'Saved' });
    acknowledge(bridge, lease, plain);
    admit(controller, { title: 'With action', action: command, group: 'g', center: false });
    admit(controller, { title: 'Flagged', center: false, dedupeKey: 'flag' });
    controller.show({ title: 'Flagged again', center: false, dedupeKey: 'flag' });
    const operation = controller.track(Promise.resolve(3), { pending: { title: 'Working' }, success: { title: 'Worked' }, error: { title: 'Failed' }, center: false });
    await operation.result;
    await Promise.resolve();
    controller.update(plain, { title: 'Saved again' });
    clock.advanceBy(7_000);
    controller.dismiss(described);
    clock.advanceBy(60_000);
    controller.clear();
    controller.dispose();
    return normalize({ events, snapshots });
  }

  it('behaves exactly as one without for notifications that stay out of it: the same events and renderer snapshots', async () => {
    const [without, withCenter] = [await run(false), await run(true)];
    expect(withCenter).toEqual(without);
    expect((without as { events: unknown[] }).events.length).toBeGreaterThan(10);
  });
});
