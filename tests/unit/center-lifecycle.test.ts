import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createNotificationCenter } from '@cloudlet/toast/center';
import type { SemanticEvent } from '../../packages/toast/src/contracts/events.js';
import type { NotificationHandle } from '../../packages/toast/src/contracts/identity.js';
import type { HostLease } from '../../packages/toast/src/contracts/internal.js';
import type { CloseNotice, NotificationSpec } from '../../packages/toast/src/contracts/notifications.js';
import type { OperationHandle } from '../../packages/toast/src/contracts/operations.js';
import { createToasterPort } from '../../packages/toast/src/core/agent-port.js';
import { getControllerKernel } from '../../packages/toast/src/core/controller.js';
import { createDeferred, type Deferred } from '../support/deferred.js';
import { acknowledge, admit, attach, harness, type Core } from '../support/controller-harness.js';

/** Xorshift32: sequence generation is reproducible and independent of wall time. */
function randomFrom(seed: number) {
  let state = seed >>> 0;
  return (exclusiveMax: number): number => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) % exclusiveMax;
  };
}

const ticks = async () => { for (let index = 0; index < 6; index++) await Promise.resolve(); };

/**
 * Generated sequences of toasts, actions, operations, Island moves, pauses and time. With a center
 * it checks that every handle is admitted, then closed exactly once, and lives in exactly one place
 * (the Toaster or the center) until then. It returns the trace of events and Toaster snapshots.
 */
async function sequence(seed: number, withCenter: boolean) {
  const random = randomFrom(seed);
  const { controller, bridge, clock } = harness();
  const center = withCenter ? createNotificationCenter(controller) : null;
  let lease: HostLease | undefined = attach(bridge);
  const closes = new Map<NotificationHandle, number>();
  const handles: NotificationHandle[] = [];
  const parked = new Set<NotificationHandle>();
  // Opens of the center that took effect, and notifications admitted while it was open.
  const opened = { opens: 0, admitted: 0 };
  const pending: Deferred<unknown>[] = [];
  const operations: OperationHandle<unknown>[] = [];
  const errors: string[] = [];
  const trace: unknown[] = [];
  controller.onEvent((event) => {
    if (event.type === 'admitted') {
      if (closes.has(event.handle)) errors.push(`Admitted twice: ${event.handle.id}`);
      closes.set(event.handle, 0);
      handles.push(event.handle);
      if (center?.getSnapshot().open) opened.admitted++;
    }
    if (event.type === 'closed') {
      const count = closes.get(event.handle);
      if (count === undefined) errors.push(`Closed before admission: ${event.handle.id}`);
      else if (count > 0) errors.push(`Closed twice: ${event.handle.id}`);
      closes.set(event.handle, (count ?? 0) + 1);
    }
    trace.push([event.type, 'handle' in event ? event.handle?.id ?? null : null, 'reason' in event ? event.reason : null, event.source, event.at]);
  });
  const presented = () => bridge.getSnapshot().presentation;
  const pick = () => handles[random(Math.max(handles.length, 1))];
  const show = () => {
    const durations = [undefined, null, 500 + random(9_000), 500 + random(9_000)] as const;
    const duration = durations[random(4)];
    const flag = random(6);
    const spec: NotificationSpec<unknown> = {
      id: `n-${random(40)}`, title: `Title ${trace.length}`,
      ...(random(3) === 0 ? { description: { kind: 'text' as const, text: 'More' } } : {}),
      ...(random(5) === 0 ? { action: { kind: 'command' as const, label: 'Go', run: () => {
        const deferred = createDeferred<unknown>();
        pending.push(deferred);
        return deferred.promise;
      } } } : {}),
      ...(flag === 0 ? { center: true } : flag === 1 ? { center: false } : {}),
      ...(duration === undefined ? {} : { duration }),
      ...(random(4) === 0 ? { dedupeKey: `k-${random(5)}` } : {}),
      ...(random(6) === 0 ? { attention: 'stack' as const } : {}),
    };
    trace.push(['show', controller.show(spec).status]);
  };

  for (let step = 0; step < 800; step++) {
    const target = pick();
    switch (random(17)) {
      case 0: case 1: case 2:
        show();
        break;
      case 3: {
        const deferred = createDeferred<unknown>();
        pending.push(deferred);
        operations.push(controller.track(() => deferred.promise, { pending: { title: 'Working' },
          success: { title: 'Worked', description: { kind: 'text', text: 'Done' } }, error: { title: 'Failed' } }));
        break;
      }
      case 4:
        if (target) trace.push(['dismiss', controller.dismiss(target).status]);
        break;
      case 5:
        if (target) trace.push(['update', controller.update(target, random(3) === 0 ? { duration: 1_000 } : { title: `Revision ${step}` }).status]);
        break;
      case 6:
        if (lease && target && random(2) === 0) trace.push(['open', bridge.openIsland(lease, 'user', target).status]);
        break;
      case 7:
        if (lease) trace.push(['move', (random(3) !== 0 || !target ? bridge.collapseIsland(lease) : bridge.navigate(lease, target)).status]);
        break;
      case 8:
        if (lease) bridge.setPause(lease, { scope: 'host', reason: random(2) === 0 ? 'hover' : 'focus', active: random(3) === 0 });
        break;
      case 9: {
        const current = presented();
        if (lease && current?.token) bridge.acknowledgePresentation(lease, current.handle, current.token);
        break;
      }
      case 10:
        clock.advanceBy(random(20_000));
        break;
      case 11: {
        const current = presented();
        if (lease && current) trace.push(['press', bridge.invokeAction(lease, current.handle).status]);
        break;
      }
      case 12: {
        const deferred = pending.splice(random(Math.max(pending.length, 1)), 1)[0];
        if (random(2) === 0) deferred?.resolve('ok'); else deferred?.reject(new Error('no'));
        await ticks();
        break;
      }
      case 13: {
        const current = presented();
        const choice = random(3);
        if (choice === 0 && lease) trace.push(['clear all', bridge.clearAll(lease).status]);
        else if (choice === 1 && lease && current) trace.push(['close', bridge.dismiss(lease, current.handle, 'close-button').status]);
        else if (choice === 2 && random(8) === 0) trace.push(['clear', controller.clear().status]);
        break;
      }
      case 14:
        if (target) trace.push(['focus', controller.requestFocus({ kind: 'notification', handle: target }).status, controller.getHandle(target.id)?.generation ?? null]);
        break;
      case 15: {
        const operation = operations[random(Math.max(operations.length, 1))];
        if (operation) trace.push(['retry', operation.retry().status]);
        await ticks();
        break;
      }
      case 16:
        // A detached host comes back on the next such step; time is spent only with one.
        if (!lease) lease = attach(bridge);
        else if (random(4) === 0) { bridge.detach(lease); lease = undefined; } else clock.advanceBy(random(10_000));
        break;
    }
    // With a center, it is opened and closed now and then; the stream of choices without one stays
    // as it was recorded.
    // Records are added to it, with times before and after now, and it is cleared now and then.
    if (center && random(12) === 0) {
      const choice = random(4);
      if (choice === 0) {
        trace.push(['add', center.add({ id: `n-${random(40)}`, title: `Loaded ${step}`, time: Date.now() + random(200_000) - 100_000 }).status]);
      } else if (choice === 1 && random(3) === 0) trace.push(['center clear', center.clear().status]);
      else if (center.getSnapshot().open) center.close();
      else if (center.open().status === 'applied') opened.opens++;
    }
    // The renderer usually shows what it is given: acknowledge most presentations.
    const shown = presented();
    if (lease && shown?.token && random(3) !== 0) bridge.acknowledgePresentation(lease, shown.handle, shown.token);
    const snapshot = controller.getSnapshot();
    trace.push([step, snapshot.revision, snapshot.notifications.map((item) => [item.handle.id, item.remainingMs, item.location, item.pauseReasons]),
      snapshot.island.open ? [snapshot.island.reason, snapshot.island.current?.id, snapshot.island.source] : null, snapshot.overflow.count]);
    if (!center) continue;
    // One record, one place: a live handle is in the Toaster or it has left for the center.
    const live = [...closes].filter(([, count]) => count === 0).map(([handle]) => handle);
    const toaster = snapshot.notifications.map((item) => item.handle);
    const entries = center.getSnapshot().entries;
    const left = entries.filter((entry) => !entry.toast).map((entry) => entry.handle);
    for (const handle of left) parked.add(handle);
    if (toaster.some((handle) => left.includes(handle) || parked.has(handle))) errors.push(`Back in the Toaster at step ${step}`);
    if (entries.some((entry) => entry.toast && !toaster.includes(entry.handle))) errors.push(`A toast entry without a toast at step ${step}`);
    // An open center leaves no toast of its own in the Toaster (no update here gives a toast a
    // description).
    if (center.getSnapshot().open && entries.some((entry) => entry.toast)) errors.push(`A toast for the open center at step ${step}`);
    if (new Set([...toaster, ...left]).size !== live.length || live.some((handle) => !toaster.includes(handle) && !left.includes(handle))) {
      errors.push(`Live handles and places differ at step ${step}`);
    }
    if (live.some((handle) => controller.getHandle(handle.id) !== handle)) errors.push(`getHandle lost a live record at step ${step}`);
  }
  await ticks();
  controller.dispose();
  for (const deferred of pending) deferred.resolve('late');
  await ticks();
  expect(errors).toEqual([]);
  expect([...closes.values()].every((count) => count === 1)).toBe(true);
  expect(clock.pendingCount).toBe(0);
  if (center) expect(center.getSnapshot().entries).toEqual([]);
  return { trace, parked: parked.size, opened };
}

const SEEDS = [0x3a72f10b, 0x1984babe, 0x71c053ed] as const;
// Traces of these sequences on a controller without a center, recorded before the center could
// take a toast: a controller without one must keep producing exactly these.
const WITHOUT_CENTER: Record<number, string> = {
  [0x3a72f10b]: '3c04d9bdaca4ea4485f1ab745793f6b34ec7ae7309d7991184cf8de4c38e4c6c',
  [0x1984babe]: '5950da793cceb78f0ae4c7b1aa682ef73f86faedcc504f6cd242cb70c83abbd4',
  [0x71c053ed]: '02312a7eef14db8814b6b4035c7fd659fc735387ab74fb5a37ef8cb23f4f860d',
};

describe('generated sequences', () => {
  it.each(SEEDS)('without a center give the same events and snapshots as before (seed %i)', async (seed) => {
    const { trace } = await sequence(seed, false);
    expect(createHash('sha256').update(JSON.stringify(trace)).digest('hex')).toBe(WITHOUT_CENTER[seed]);
  });
});

describe('generated sequences with a center', () => {
  it.each(SEEDS)('admit, then close each handle exactly once, and keep it in one place until then (seed %i)', async (seed) => {
    const { parked, opened } = await sequence(seed, true);
    expect(parked).toBeGreaterThan(0);
    expect(opened.opens).toBeGreaterThan(0);
    expect(opened.admitted).toBeGreaterThan(0);
  });
});

const described = { kind: 'text' as const, text: 'More' };
const command = { kind: 'command' as const, label: 'Undo', run: () => {} };

/** A controller with a center and an attached host, recording events and close notices. */
function connected(options?: Parameters<typeof harness>[0]) {
  const { controller, bridge, clock } = harness(options);
  const center = createNotificationCenter(controller);
  const lease = attach(bridge);
  const events: SemanticEvent[] = [];
  const notices: CloseNotice[] = [];
  controller.onEvent((event) => events.push(event));
  const onClose = (notice: CloseNotice) => { notices.push(notice); };
  /** Shows a notification and acknowledges its presentation when it is the presented one. */
  const show = (spec: NotificationSpec<unknown>) => {
    const handle = admit(controller, { onClose, ...spec });
    if (bridge.getSnapshot().presentation?.handle === handle) acknowledge(bridge, lease, handle);
    return handle;
  };
  const ack = () => {
    const presented = bridge.getSnapshot().presentation;
    if (presented?.token && !presented.readable) bridge.acknowledgePresentation(lease, presented.handle, presented.token);
  };
  const toaster = () => controller.getSnapshot().notifications.map((item) => item.handle);
  const entry = (handle: NotificationHandle) => center.getSnapshot().entries.find((item) => item.handle === handle);
  const closed = () => events.filter((event) => event.type === 'closed').map((event) => [event.handle.id, event.reason, event.source]);
  return { controller, bridge, clock, center, lease, events, notices, show, ack, toaster, entry, closed };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(1_000_000);
});
afterEach(() => { vi.useRealTimers(); });

describe('a toast that goes to the center', () => {
  it('stays 8 s by default and leaves for the center as the same record, without a close', () => {
    const t = connected();
    const handle = t.show({ id: 'mail', title: 'New mail', description: described });
    expect(t.controller.getSnapshot().notifications[0]!.remainingMs).toBe(8_000);
    t.clock.advanceBy(7_999);
    expect(t.toaster()).toEqual([handle]);
    expect(t.entry(handle)).toMatchObject({ toast: true });
    const revision = t.controller.getSnapshot().revision;
    const listener = vi.fn();
    t.controller.subscribe(listener);
    t.clock.advanceBy(1);
    expect(t.toaster()).toEqual([]);
    expect(t.entry(handle)).toMatchObject({ handle, toast: false, time: 1_000_000, content: { title: 'New mail' } });
    expect(t.closed()).toEqual([]);
    expect(t.notices).toEqual([]);
    expect(t.events.map((event) => event.type)).not.toContain('updated');
    expect(listener).toHaveBeenCalledTimes(1);
    expect(t.controller.getSnapshot().revision).toBeGreaterThan(revision);
    expect(t.controller.getHandle('mail')).toBe(handle);
    expect(t.bridge.getSnapshot()).toMatchObject({ notifications: [], stack: [], presentation: null, forms: [],
      announcements: { notifications: [] } });
    expect(t.clock.pendingCount).toBe(0);
    // It never comes back, however long the Toaster runs.
    t.clock.advanceBy(60_000);
    expect(t.entry(handle)).toMatchObject({ toast: false });
  });

  it('keeps the time of a short "Saved" and closes it with timeout', () => {
    const t = connected();
    const saved = t.show({ title: 'Saved' });
    expect(t.controller.getSnapshot().notifications[0]!.remainingMs).toBe(6_000);
    t.clock.advanceBy(6_000);
    expect(t.toaster()).toEqual([]);
    expect(t.center.getSnapshot().entries).toEqual([]);
    expect(t.closed()).toEqual([[saved.id, 'timeout', 'system']]);
    expect(t.notices).toHaveLength(1);
  });

  it('takes the duration it is given: a number leaves then, null never leaves', () => {
    const t = connected();
    const timed = t.show({ title: 'Timed', center: true, duration: 3_000 });
    t.clock.advanceBy(3_000);
    expect(t.entry(timed)).toMatchObject({ toast: false });
    const kept = t.show({ title: 'Kept', description: described, duration: null });
    expect(t.controller.getSnapshot().notifications[0]!.remainingMs).toBeNull();
    t.clock.advanceBy(3_600_000);
    expect(t.toaster()).toEqual([kept]);
    expect(t.closed()).toEqual([]);
  });

  it('leaves in turn from a stack of three, each after its own 8 s on screen', () => {
    const t = connected();
    const [first, second, third] = ['First', 'Second', 'Third'].map((title) => t.show({ title, center: true }));
    t.clock.advanceBy(8_000);
    expect(t.toaster()).toEqual([first, second]);
    t.ack();
    t.clock.advanceBy(7_999);
    expect(t.toaster()).toEqual([first, second]);
    t.clock.advanceBy(1);
    t.ack();
    expect(t.toaster()).toEqual([first]);
    t.clock.advanceBy(8_000);
    expect(t.toaster()).toEqual([]);
    expect(t.center.getSnapshot().entries.map((entry) => [entry.handle, entry.toast])).toEqual([[third, false], [second, false], [first, false]]);
  });

  it('is held by hover, focus, a draft and an action in progress', async () => {
    const t = connected();
    const hovered = t.show({ title: 'Hovered', description: described });
    t.bridge.setPause(t.lease, { scope: 'host', reason: 'hover', active: true });
    t.clock.advanceBy(20_000);
    expect(t.toaster()).toEqual([hovered]);
    t.bridge.setPause(t.lease, { scope: 'host', reason: 'hover', active: false });
    t.bridge.setPause(t.lease, { scope: 'host', reason: 'focus', active: true });
    t.clock.advanceBy(20_000);
    expect(t.toaster()).toEqual([hovered]);
    t.bridge.setPause(t.lease, { scope: 'host', reason: 'focus', active: false });
    t.clock.advanceBy(8_000);
    expect(t.toaster()).toEqual([]);

    const form = { kind: 'form' as const, label: 'Reply', fields: [{ name: 'reply', kind: 'text' as const, label: 'Reply' }], run: () => {} };
    const drafted = t.show({ title: 'Drafted', action: form });
    expect(t.bridge.setFormValue(t.lease, drafted, 'reply', 'On my way')).toEqual({ status: 'applied' });
    t.clock.advanceBy(20_000);
    expect(t.toaster()).toEqual([drafted]);
    expect(t.controller.getSnapshot().notifications[0]!.pauseReasons).toContain('draft');

    const a = connected();
    const pending = createDeferred<void>();
    const pressed = a.show({ title: 'Pressed', action: { kind: 'command', label: 'Send', run: () => pending.promise } });
    expect(a.bridge.invokeAction(a.lease, pressed)).toEqual({ status: 'started' });
    a.clock.advanceBy(20_000);
    expect(a.toaster()).toEqual([pressed]);
    expect(a.controller.getSnapshot().notifications[0]!.pauseReasons).toContain('action-pending');
    pending.reject(new Error('offline'));
    await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
    expect(a.entry(pressed)).toMatchObject({ toast: true, action: { status: 'failed' } });
    a.ack();
    a.clock.advanceBy(8_000);
    expect(a.entry(pressed)).toMatchObject({ toast: false, action: { status: 'failed' } });
  });

  it('is not held by an Island that opened by itself for its button, only by one the person opened', () => {
    const t = connected();
    const button = t.show({ title: 'Undo?', action: command });
    t.clock.advanceBy(600);
    expect(t.controller.getSnapshot().island).toMatchObject({ open: true, reason: 'attention', current: button });
    expect(t.controller.getSnapshot().notifications[0]!.pauseReasons).toEqual([]);
    t.clock.advanceBy(7_400);
    expect(t.toaster()).toEqual([]);
    expect(t.entry(button)).toMatchObject({ toast: false });
    expect(t.controller.getSnapshot().island).toMatchObject({ open: false, source: null });

    const opened = t.show({ title: 'Opened', action: command });
    expect(t.bridge.openIsland(t.lease, 'user', opened)).toEqual({ status: 'applied' });
    t.ack();
    expect(t.controller.getSnapshot().notifications[0]!.pauseReasons).toEqual(['island']);
    t.clock.advanceBy(60_000);
    expect(t.toaster()).toEqual([opened]);
  });

  it('never leaves with autoDismiss off, on the controller or on the Toaster', () => {
    const off = connected({ autoDismiss: false });
    off.show({ title: 'Kept', description: described });
    off.clock.advanceBy(3_600_000);
    expect(off.toaster()).toHaveLength(1);
    expect(off.clock.pendingCount).toBe(0);

    const host = connected();
    host.bridge.setAutoDismiss(host.lease, false);
    host.show({ title: 'Kept', description: described });
    host.clock.advanceBy(3_600_000);
    expect(host.toaster()).toHaveLength(1);
    host.bridge.setAutoDismiss(host.lease, undefined);
    host.clock.advanceBy(8_000);
    expect(host.toaster()).toHaveLength(0);
    expect(host.center.getSnapshot().entries).toHaveLength(1);
  });
});

describe('the Toaster after a toast leaves', () => {
  it('moves the Island to the next slide, or collapses it, as when the record closes', () => {
    const t = connected();
    const older = t.show({ title: 'Older', duration: null });
    const leaving = t.show({ title: 'Leaving', action: command });
    t.clock.advanceBy(600);
    expect(t.controller.getSnapshot().island).toMatchObject({ open: true, current: leaving });
    t.clock.advanceBy(7_400);
    expect(t.controller.getSnapshot().island).toMatchObject({ open: true, current: older, source: 'system' });
    expect(t.bridge.getSnapshot().presentation?.handle).toBe(older);
    expect(t.toaster()).toEqual([older]);
  });

  it('drops a pending auto-open and releases a focus request on the leaving record', () => {
    const t = connected();
    const quick = t.show({ title: 'Quick', action: command, duration: 300 });
    expect(t.controller.requestFocus({ kind: 'notification', handle: quick })).toEqual({ status: 'requested' });
    expect(t.bridge.getSnapshot().focusRequest).not.toBeNull();
    t.clock.advanceBy(300);
    expect(t.entry(quick)).toMatchObject({ toast: false });
    expect(t.bridge.getSnapshot().focusRequest).toBeNull();
    t.clock.advanceBy(10_000);
    expect(t.controller.getSnapshot().island.open).toBe(false);
    expect(t.clock.pendingCount).toBe(0);
  });

  it('starts a new record for a show with the dedupe key or refuses the id of a record in the center', () => {
    const t = connected();
    const first = t.show({ id: 'sync', title: 'Synced', center: true, dedupeKey: 'sync' });
    t.clock.advanceBy(8_000);
    expect(t.controller.show({ id: 'sync', title: 'Again' })).toEqual({ status: 'rejected', reason: 'id-conflict' });
    const again = t.controller.show({ title: 'Synced again', center: true, dedupeKey: 'sync' });
    expect(again).toMatchObject({ status: 'created' });
    expect(t.center.getSnapshot().entries.map((entry) => [entry.content.title, entry.occurrences])).toEqual([['Synced again', 1], ['Synced', 1]]);
    expect(t.controller.getHandle('sync')).toBe(first);
  });

  it('keeps a record in the center away from clear(), Clear all, the renderer and the agent port', () => {
    const t = connected();
    const parked = t.show({ title: 'Parked', description: described });
    t.clock.advanceBy(8_000);
    const live = t.show({ title: 'Live', duration: null });
    expect(t.bridge.openIsland(t.lease, 'user')).toEqual({ status: 'applied' });
    expect(t.bridge.clearAll(t.lease)).toEqual({ status: 'cleared', count: 1 });
    expect(t.controller.clear()).toEqual({ status: 'cleared', count: 0 });
    expect(t.closed()).toEqual([[live.id, 'clear-button', 'user']]);
    expect(t.entry(parked)).toMatchObject({ toast: false });
    const stale = { status: 'rejected', reason: 'stale-handle' };
    expect(t.bridge.dismiss(t.lease, parked, 'close-button')).toEqual(stale);
    expect(t.bridge.openIsland(t.lease, 'user', parked)).toEqual(stale);
    expect(t.bridge.invokeAction(t.lease, parked)).toEqual(stale);
    const port = createToasterPort(t.controller);
    expect(port.read().controller.notifications).toEqual([]);
    expect(port.dismiss(parked)).toEqual(stale);
    expect(port.show(parked)).toEqual(stale);
    expect(t.closed()).toHaveLength(1);
  });
});

describe('a record in the center', () => {
  function parked(spec: NotificationSpec<unknown> = { title: 'Parked', description: described }) {
    const t = connected();
    const handle = t.show(spec);
    t.clock.advanceBy(8_000);
    expect(t.entry(handle)).toMatchObject({ toast: false });
    return { ...t, handle };
  }

  it('takes updates and stays in the center', () => {
    const t = parked();
    expect(t.controller.update(t.handle, { title: 'Renamed', description: null, duration: 1_000 })).toEqual({ status: 'applied' });
    expect(t.events.at(-1)).toMatchObject({ type: 'updated', handle: t.handle, source: 'app' });
    expect(t.entry(t.handle)).toMatchObject({ toast: false, content: { title: 'Renamed' } });
    t.clock.advanceBy(60_000);
    expect(t.toaster()).toEqual([]);
    expect(t.closed()).toEqual([]);
    expect(t.controller.update(t.handle, { title: 'Renamed' })).toEqual({ status: 'unchanged' });
  });

  it('closes once on dismiss, with programmatic and the app as source', () => {
    const t = parked();
    expect(t.controller.dismiss(t.handle)).toEqual({ status: 'applied' });
    expect(t.closed()).toEqual([[t.handle.id, 'programmatic', 'app']]);
    expect(t.notices).toEqual([{ handle: t.handle, reason: 'programmatic', source: 'app' }]);
    expect(t.center.getSnapshot().entries).toEqual([]);
    expect(t.controller.getHandle(t.handle.id)).toBeUndefined();
    expect(t.controller.dismiss(t.handle)).toEqual({ status: 'rejected', reason: 'stale-handle' });
    expect(t.controller.update(t.handle, { title: 'Late' })).toEqual({ status: 'rejected', reason: 'stale-handle' });
  });

  it('is never visible to requestFocus', () => {
    const t = parked();
    expect(t.controller.requestFocus({ kind: 'notification', handle: t.handle })).toEqual({ status: 'rejected', reason: 'not-visible' });
    expect(t.controller.requestFocus({ kind: 'notification', handle: t.handle, control: 'close' })).toEqual({ status: 'rejected', reason: 'not-visible' });
  });

  it('closes with dispose', () => {
    const t = parked();
    t.controller.dispose();
    expect(t.closed()).toEqual([[t.handle.id, 'dispose', 'system']]);
    expect(t.notices).toHaveLength(1);
    expect(t.center.getSnapshot().entries).toEqual([]);
  });

  it('lets its operation settle there, and retry there, without coming back or asking for attention', async () => {
    const t = connected();
    const attempts: Deferred<string>[] = [];
    const operation = t.controller.track(() => {
      const attempt = createDeferred<string>();
      attempts.push(attempt);
      return attempt.promise;
    }, { pending: { title: 'Uploading' }, success: { title: 'Uploaded' }, error: { title: 'Upload failed' } });
    const handle = operation.admission.status === 'created' ? operation.admission.handle : null!;
    t.ack();
    attempts[0]!.reject(new Error('offline'));
    await operation.result.catch(() => {});
    await Promise.resolve();
    t.ack();
    // The failed upload offers a retry: the Island opens for it by itself and does not hold it.
    t.clock.advanceBy(600);
    expect(t.controller.getSnapshot().island).toMatchObject({ open: true, reason: 'attention', current: handle });
    t.clock.advanceBy(7_400);
    expect(t.entry(handle)).toMatchObject({ toast: false, kind: 'error', content: { title: 'Upload failed' }, operation: { status: 'rejected' } });
    expect(t.controller.getSnapshot().island.open).toBe(false);
    expect(operation.retry()).toMatchObject({ status: 'started' });
    expect(t.entry(handle)).toMatchObject({ toast: false, kind: 'loading', content: { title: 'Uploading' } });
    attempts[1]!.resolve('ok');
    await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
    expect(t.entry(handle)).toMatchObject({ toast: false, kind: 'success', content: { title: 'Uploaded' }, operation: { status: 'fulfilled' } });
    expect(t.events.at(-1)).toMatchObject({ type: 'operation-settled', uiApplied: true });
    t.clock.advanceBy(10_000);
    expect(t.controller.getSnapshot().island.open).toBe(false);
    expect(t.toaster()).toEqual([]);
    expect(t.closed()).toEqual([]);
    t.controller.dismiss(handle);
    expect(operation.getSnapshot().notification).toBeNull();
  });

  it('keeps a pending operation toast in the Toaster until it settles, then gives it 8 s', async () => {
    const t = connected();
    const attempt = createDeferred<string>();
    const operation = t.controller.track(attempt.promise, { pending: { title: 'Working' }, success: { title: 'Done' }, error: { title: 'Failed' } });
    t.ack();
    t.clock.advanceBy(60_000);
    expect(t.toaster()).toHaveLength(1);
    attempt.resolve('ok');
    await operation.result;
    await Promise.resolve();
    t.ack();
    expect(t.controller.getSnapshot().notifications[0]).toMatchObject({ kind: 'success', remainingMs: 8_000 });
    t.clock.advanceBy(8_000);
    expect(t.center.getSnapshot().entries).toMatchObject([{ toast: false, content: { title: 'Done' } }]);
  });

  it('finishes an action started in the Toaster: success closes it, an error leaves it failed in the center', async () => {
    const run = async (outcome: 'success' | 'error') => {
      const t = connected();
      const pending = createDeferred<void>();
      const handle = t.show({ title: 'Archive?', action: { kind: 'command', label: 'Archive', run: () => pending.promise } });
      expect(t.bridge.invokeAction(t.lease, handle)).toEqual({ status: 'started' });
      // An action in progress holds the toast's time; the center's entry point takes it anyway, as
      // opening the center does.
      const k = getControllerKernel<unknown>(t.controller as Core);
      k.mutate((deliveries) => k.toCenter(k.records.get(handle.id)!, 'app', deliveries));
      expect(t.entry(handle)).toMatchObject({ toast: false, action: { status: 'pending' } });
      if (outcome === 'success') pending.resolve(); else pending.reject(new Error('offline'));
      await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
      return { ...t, handle };
    };
    const succeeded = await run('success');
    expect(succeeded.closed()).toEqual([[succeeded.handle.id, 'action-success', 'user']]);
    expect(succeeded.notices).toHaveLength(1);
    expect(succeeded.center.getSnapshot().entries).toEqual([]);
    const failed = await run('error');
    expect(failed.closed()).toEqual([]);
    expect(failed.entry(failed.handle)).toMatchObject({ toast: false, action: { status: 'failed', message: 'Action failed' } });
    expect(failed.events.at(-1)).toMatchObject({ type: 'action-failed', source: 'user' });
    expect(failed.toaster()).toEqual([]);
  });

  it('leaves the center when the person closes its toast before it left', () => {
    for (const close of ['close-button', 'swipe'] as const) {
      const t = connected();
      const handle = t.show({ title: 'Read me', description: described });
      expect(t.bridge.dismiss(t.lease, handle, close)).toEqual({ status: 'applied' });
      expect(t.closed()).toEqual([[handle.id, close, 'user']]);
      expect(t.center.getSnapshot().entries).toEqual([]);
    }
  });
});
