import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createNotificationCenter } from '@cloudlet/toast/center';
import type { NotificationCenterSpec } from '@cloudlet/toast/center';
import type { ChangeSource, SemanticEvent } from '../../packages/toast/src/contracts/events.js';
import type { NotificationHandle } from '../../packages/toast/src/contracts/identity.js';
import type { CloseNotice, NotificationSpec } from '../../packages/toast/src/contracts/notifications.js';
import { clearCenter } from '../../packages/toast/src/core/center.js';
import { getControllerKernel } from '../../packages/toast/src/core/controller.js';
import { acknowledge, admit, attach, harness, type Core } from '../support/controller-harness.js';

const described = { kind: 'text' as const, text: 'More' };
const NOW = 1_000_000;

/** A controller with a center and an attached host, recording events and who closed the Island. */
function connected() {
  const { controller, bridge, clock } = harness();
  const center = createNotificationCenter(controller);
  const lease = attach(bridge);
  const k = getControllerKernel<unknown>(controller as Core);
  const events: SemanticEvent[] = [];
  const closedBy: (ChangeSource | null)[] = [];
  controller.onEvent((event) => events.push(event));
  controller.subscribe(() => closedBy.push(k.announced?.closedBy ?? null));
  const show = (spec: NotificationSpec<unknown>) => {
    const handle = admit(controller, spec);
    if (bridge.getSnapshot().presentation?.handle === handle) acknowledge(bridge, lease, handle);
    return handle;
  };
  /** Adds to the center and returns the handle; fails the test on anything but `created`. */
  const add = (spec: NotificationCenterSpec<unknown>) => {
    const result = center.add(spec);
    if (result.status !== 'created') throw new Error(`add: ${JSON.stringify(result)}`);
    return result.handle;
  };
  const toaster = () => controller.getSnapshot().notifications.map((item) => item.handle);
  const entries = () => center.getSnapshot().entries.map((item) => [item.handle.id, item.time, item.toast]);
  const entry = (handle: NotificationHandle) => center.getSnapshot().entries.find((item) => item.handle === handle);
  const closed = () => events.filter((event) => event.type === 'closed').map((event) => [event.handle.id, event.reason, event.source]);
  const types = () => events.map((event) => event.type);
  /** Fills the center with `count` added records, the oldest first, a minute apart from `from`. */
  const fill = (count: number, from = 10_000) =>
    Array.from({ length: count }, (_, index) => add({ id: `old-${index}`, title: `Old ${index}`, time: from + index * 60_000 }));
  return { controller, bridge, clock, center, lease, k, events, closedBy, show, add, toaster, entries, entry, closed, types, fill };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
});
afterEach(() => { vi.useRealTimers(); });

describe('adding to the center', () => {
  it('admits a record straight into the center with its own time, without a toast', () => {
    const t = connected();
    const revision = t.controller.getSnapshot().revision;
    const result = t.center.add({ id: 'backend-1', title: 'Invoice paid', description: described, time: NOW - 3_600_000, group: 'billing' });
    expect(result).toMatchObject({ status: 'created', handle: { id: 'backend-1' } });
    const handle = result.status === 'created' ? result.handle : null!;
    expect(t.controller.getSnapshot().revision).toBe(revision + 1);
    expect(t.entry(handle)).toMatchObject({ toast: false, time: NOW - 3_600_000, group: 'billing', kind: 'info',
      content: { title: 'Invoice paid' }, occurrences: 1, operation: null, action: { status: 'idle' } });
    // Only `admitted`, from the app: no presentation, no attention, nothing for the Toaster.
    expect(t.events.map((event) => [event.type, event.source])).toEqual([['admitted', 'app']]);
    expect(t.toaster()).toEqual([]);
    expect(t.bridge.getSnapshot()).toMatchObject({ presentation: null, stack: [], island: { open: false } });
    t.clock.advanceBy(60_000);
    expect(t.controller.getSnapshot().island.open).toBe(false);
    expect(t.entry(handle)).toBeDefined();
  });

  it('takes the time it is added when the spec gives none, and goes to the center whatever its content', () => {
    const t = connected();
    const plain = t.add({ title: 'Saved' });
    expect(t.entry(plain)).toMatchObject({ time: NOW, toast: false });
  });

  it('checks the spec as show does, plus a finite time and no dedupe key or center flag', () => {
    const t = connected();
    const diagnostics: string[] = [];
    t.controller.onEvent((event) => { if (event.type === 'diagnostic') diagnostics.push(`${event.diagnostic.code}:${event.diagnostic.source}`); });
    const issues = (spec: unknown) => {
      const result = t.center.add(spec as NotificationCenterSpec<unknown>);
      expect(result).toMatchObject({ status: 'rejected', reason: 'invalid-input' });
      return result.status === 'rejected' ? result.issues?.map((item) => item.path) : undefined;
    };
    expect(issues({ title: 'x', time: Number.NaN })).toEqual(['time']);
    expect(issues({ title: 'x', time: Infinity })).toEqual(['time']);
    expect(issues({ title: 'x', time: '2026-11-30' })).toEqual(['time']);
    expect(issues({ title: 'x', time: undefined })).toEqual(['time']);
    expect(issues(Object.defineProperty({ title: 'x' }, 'time', { get: () => 1, enumerable: true }))).toEqual(['time']);
    expect(issues({ title: 'x', dedupeKey: 'k' })).toEqual(['dedupeKey']);
    expect(issues({ title: 'x', center: true })).toEqual(['center']);
    expect(issues({ title: '', time: 1 })).toEqual(['title']);
    expect(issues({ title: 'x', time: 1, unknown: 1 })).toEqual(['unknown']);
    expect(issues({ title: 'x', group: '' })).toEqual(['group']);
    expect(issues(null)).toEqual(['']);
    expect(issues('Saved')).toEqual(['']);
    expect(diagnostics.length).toBe(12);
    expect(diagnostics.every((item) => item === 'invalid-input:center.add')).toBe(true);
    expect(t.center.getSnapshot().entries).toEqual([]);
    expect(t.types().filter((type) => type !== 'diagnostic')).toEqual([]);
  });

  it('refuses a second load of the same ids: no duplicate, nothing changes', () => {
    const t = connected();
    const spec = { id: 'backend-1', title: 'Invoice paid', description: described, time: NOW - 60_000 };
    expect(t.center.add(spec).status).toBe('created');
    const snapshot = t.center.getSnapshot();
    const before = t.events.length;
    expect(t.center.add(spec)).toEqual({ status: 'rejected', reason: 'id-conflict' });
    expect(t.center.getSnapshot()).toBe(snapshot);
    expect(t.events.length).toBe(before);
    // A live toast holds its id too, and show cannot take an added id.
    t.show({ id: 'live', title: 'Live', description: described });
    expect(t.center.add({ id: 'live', title: 'Again' })).toEqual({ status: 'rejected', reason: 'id-conflict' });
    expect(t.controller.show({ id: 'backend-1', title: 'Again' })).toEqual({ status: 'rejected', reason: 'id-conflict' });
    expect(t.center.getSnapshot().entries.length).toBe(2);
  });

  it('answers disposed after dispose and closes added records on dispose', () => {
    const t = connected();
    const notices: CloseNotice[] = [];
    t.add({ id: 'a', title: 'Added', onClose: (notice) => notices.push(notice) });
    t.controller.dispose();
    expect(t.closed()).toEqual([['a', 'dispose', 'system']]);
    expect(notices).toMatchObject([{ reason: 'dispose', source: 'system' }]);
    expect(t.center.add({ title: 'Late' })).toEqual({ status: 'rejected', reason: 'disposed' });
    expect(t.center.add({ title: '' })).toEqual({ status: 'rejected', reason: 'disposed' });
  });

  it('orders added records with toasts: newest first by time, the later arrival first on a tie', () => {
    const t = connected();
    const toast = t.show({ id: 'toast', title: 'Toast', description: described });
    t.add({ id: 'past', title: 'Past', time: NOW - 60_000 });
    t.add({ id: 'future', title: 'Future', time: NOW + 60_000 });
    t.add({ id: 'tie', title: 'Tie', time: NOW });
    vi.setSystemTime(NOW + 1_000);
    const later = t.show({ id: 'later', title: 'Later', center: true });
    t.add({ id: 'oldest', title: 'Oldest', time: 0 });
    expect(t.entries()).toEqual([
      ['future', NOW + 60_000, false], ['later', NOW + 1_000, true], ['tie', NOW, false], ['toast', NOW, true],
      ['past', NOW - 60_000, false], ['oldest', 0, false]]);
    expect(t.toaster()).toEqual([toast, later]);
  });

  it('keeps its time to itself: a toast shown by a listener while the add commits takes the time it is shown', () => {
    const t = connected();
    const onClose = (notice: CloseNotice) => { if (notice.handle.id === 'first') t.show({ id: 'from-close', title: 'From close', description: described }); };
    t.controller.onEvent((event) => {
      if (event.type === 'admitted' && event.handle.id === 'backend') t.show({ id: 'from-event', title: 'From event', description: described });
    });
    t.add({ id: 'backend', title: 'Backend', time: 5 });
    expect(t.entries()).toEqual([['from-event', NOW, true], ['backend', 5, false]]);
    // An eviction's onClose runs inside the add's commit too.
    t.center.clear();
    t.add({ id: 'first', title: 'First', time: 10, onClose });
    t.fill(99, 20);
    t.add({ id: 'newest', title: 'Newest', time: 30_000_000 });
    expect(t.entry(t.controller.getHandle('from-close')!)).toMatchObject({ time: NOW, toast: true });
  });

  it('counts an added record as unseen while the center is closed, not while it is open', () => {
    const t = connected();
    t.add({ title: 'One' });
    t.add({ title: 'Two', time: 0 });
    expect(t.center.getSnapshot().unseen).toBe(2);
    t.center.open();
    expect(t.center.getSnapshot().unseen).toBe(0);
    const added = t.add({ title: 'While open' });
    expect(t.center.getSnapshot()).toMatchObject({ open: true, unseen: 0 });
    expect(t.entry(added)).toMatchObject({ toast: false });
    t.center.close();
    t.add({ title: 'After' });
    expect(t.center.getSnapshot().unseen).toBe(1);
  });

  it('is open to update, dismiss and getHandle like any record in the center', () => {
    const t = connected();
    const notices: CloseNotice[] = [];
    const handle = t.add({ id: 'backend-1', title: 'Invoice', time: 5, onClose: (notice) => notices.push(notice) });
    expect(t.controller.getHandle('backend-1')).toBe(handle);
    expect(t.controller.update(handle, { title: 'Invoice paid', description: described })).toEqual({ status: 'applied' });
    expect(t.entry(handle)).toMatchObject({ content: { title: 'Invoice paid' }, toast: false, time: 5 });
    expect(t.toaster()).toEqual([]);
    // Taking away what made it go to the center does not bring it to the Toaster.
    expect(t.controller.update(handle, { description: null })).toEqual({ status: 'applied' });
    expect(t.entry(handle)).toBeDefined();
    expect(t.controller.requestFocus({ kind: 'notification', handle })).toEqual({ status: 'rejected', reason: 'not-visible' });
    expect(t.controller.dismiss(handle)).toEqual({ status: 'applied' });
    expect(t.closed()).toEqual([['backend-1', 'programmatic', 'app']]);
    expect(notices.length).toBe(1);
    expect(t.controller.getHandle('backend-1')).toBeUndefined();
    expect(t.center.getSnapshot().entries).toEqual([]);
    expect(t.controller.dismiss(handle)).toEqual({ status: 'rejected', reason: 'stale-handle' });
  });
});

describe('the center capacity', () => {
  it('keeps 100 records: the 101st add closes the oldest by time with clear and system', () => {
    const t = connected();
    const notices: CloseNotice[] = [];
    t.add({ id: 'first', title: 'First', time: 0, onClose: (notice) => notices.push(notice) });
    t.fill(99);
    expect(t.center.getSnapshot().entries.length).toBe(100);
    const revision = t.controller.getSnapshot().revision;
    const newest = t.add({ id: 'new', title: 'New' });
    expect(t.controller.getSnapshot().revision).toBe(revision + 1);
    expect(t.center.getSnapshot().entries.length).toBe(100);
    expect(t.closed()).toEqual([['first', 'clear', 'system']]);
    expect(notices).toMatchObject([{ reason: 'clear', source: 'system' }]);
    expect(t.entry(newest)).toBeDefined();
    expect(t.controller.getSnapshot().overflow).toEqual({ count: 0, pending: false });
    expect(t.types().slice(-2)).toEqual(['admitted', 'closed']);
  });

  it('refuses an add older than every record of a full center, and nothing changes', () => {
    const t = connected();
    t.fill(100);
    const snapshot = t.center.getSnapshot();
    const before = t.events.length;
    expect(t.center.add({ title: 'Ancient', time: 0 })).toEqual({ status: 'rejected', reason: 'capacity' });
    expect(t.center.getSnapshot()).toBe(snapshot);
    expect(t.events.length).toBe(before);
    expect(t.controller.getSnapshot().overflow.count).toBe(0);
    // The same time as the oldest is newer: it came later.
    const tie = t.add({ title: 'Tie', time: 10_000 });
    expect(t.closed()).toEqual([['old-0', 'clear', 'system']]);
    expect(t.entry(tie)).toBeDefined();
  });

  it('does not count live toasts, and a toast whose time runs out closes the oldest', () => {
    const t = connected();
    t.fill(100);
    const toast = t.show({ id: 'toast', title: 'Toast', description: described });
    expect(t.center.getSnapshot().entries.length).toBe(101);
    expect(t.closed()).toEqual([]);
    t.clock.advanceBy(8_000);
    expect(t.toaster()).toEqual([]);
    expect(t.entry(toast)).toMatchObject({ toast: false });
    expect(t.closed()).toEqual([['old-0', 'clear', 'system']]);
    expect(t.k.centerRecords.size).toBe(100);
  });

  it('closes the toast that just left when it is itself the oldest', () => {
    const t = connected();
    t.fill(100, NOW + 60_000);
    const toast = t.show({ id: 'toast', title: 'Toast', description: described });
    t.clock.advanceBy(8_000);
    expect(t.closed()).toEqual([['toast', 'clear', 'system']]);
    expect(t.entry(toast)).toBeUndefined();
    expect(t.k.centerRecords.size).toBe(100);
  });

  it('closes the oldest when opening takes toasts past the capacity, in the same commit', () => {
    const t = connected();
    t.fill(99);
    t.show({ id: 'a', title: 'A', description: described });
    t.show({ id: 'b', title: 'B', description: described });
    t.show({ id: 'saved', title: 'Saved' });
    const revision = t.controller.getSnapshot().revision;
    expect(t.center.open()).toEqual({ status: 'applied' });
    expect(t.controller.getSnapshot().revision).toBe(revision + 1);
    expect(t.closed()).toEqual([['old-0', 'clear', 'system']]);
    expect(t.k.centerRecords.size).toBe(100);
    expect(t.toaster().map((handle) => handle.id)).toEqual(['saved']);
  });

  it('closes the oldest when a notification arrives straight into a full open center', () => {
    const t = connected();
    t.fill(100);
    t.center.open();
    const result = t.controller.show({ id: 'direct', title: 'Direct', description: described });
    expect(result).toMatchObject({ status: 'created' });
    expect(t.closed()).toEqual([['old-0', 'clear', 'system']]);
    expect(t.k.centerRecords.size).toBe(100);
  });
});

describe('clearing the center', () => {
  it('closes every record of the center and its live toasts in one commit; Saved stays', () => {
    const t = connected();
    const notices: CloseNotice[] = [];
    const onClose = (notice: CloseNotice) => notices.push(notice);
    const saved = t.show({ id: 'saved', title: 'Saved' });
    t.add({ id: 'added', title: 'Added', time: 5, onClose });
    t.show({ id: 'gone', title: 'Gone', description: described, onClose });
    t.clock.advanceBy(8_000);
    const live = t.show({ id: 'live', title: 'Live', description: described, onClose });
    expect(t.entry(live)).toMatchObject({ toast: true });
    const revision = t.controller.getSnapshot().revision;
    expect(t.center.clear()).toEqual({ status: 'cleared', count: 3 });
    expect(t.controller.getSnapshot().revision).toBe(revision + 1);
    expect(t.closed().map(([id, reason, source]) => [id, reason, source]).sort()).toEqual([
      ['added', 'clear', 'app'], ['gone', 'clear', 'app'], ['live', 'clear', 'app']]);
    expect(notices.length).toBe(3);
    expect(notices.every((notice) => notice.reason === 'clear' && notice.source === 'app')).toBe(true);
    expect(t.center.getSnapshot()).toMatchObject({ entries: [], unseen: 0 });
    expect(t.toaster()).toEqual([saved]);
    expect(t.bridge.getSnapshot().presentation?.handle).toBe(saved);
    expect(t.center.clear()).toEqual({ status: 'cleared', count: 0 });
    expect(t.controller.getSnapshot().revision).toBe(revision + 1);
  });

  it('moves an open Island off a cleared toast to the one that stays, or collapses it, by the app', () => {
    const t = connected();
    const saved = t.show({ id: 'saved', title: 'Saved' });
    const mail = t.show({ id: 'mail', title: 'Mail', description: described });
    expect(t.bridge.openIsland(t.lease, 'user', mail)).toMatchObject({ status: 'applied' });
    t.center.clear();
    expect(t.controller.getSnapshot().island).toMatchObject({ open: true, current: saved, source: 'app' });

    const u = connected();
    const only = u.show({ id: 'only', title: 'Only', description: described });
    u.bridge.openIsland(u.lease, 'user', only);
    u.center.clear();
    expect(u.controller.getSnapshot().island.open).toBe(false);
    expect(u.closedBy.at(-1)).toBe('app');
  });

  it('closes with a named reason and source for the center interface', () => {
    const t = connected();
    t.add({ id: 'a', title: 'A' });
    expect(clearCenter(t.center as never, 'clear-button', 'user')).toEqual({ status: 'cleared', count: 1 });
    expect(t.closed()).toEqual([['a', 'clear-button', 'user']]);
    expect(() => clearCenter({} as never, 'clear', 'app')).toThrow(TypeError);
  });

  it('answers disposed after dispose', () => {
    const t = connected();
    t.controller.dispose();
    expect(t.center.clear()).toEqual({ status: 'rejected', reason: 'disposed' });
  });

  it('is out of reach of controller.clear() and the Island clear all', () => {
    const t = connected();
    const added = t.add({ id: 'added', title: 'Added' });
    t.show({ id: 'gone', title: 'Gone', description: described });
    t.clock.advanceBy(8_000);
    t.show({ id: 'saved', title: 'Saved' });
    expect(t.controller.clear()).toEqual({ status: 'cleared', count: 1 });
    t.show({ id: 'other', title: 'Other' });
    t.bridge.openIsland(t.lease, 'user');
    expect(t.bridge.clearAll(t.lease)).toMatchObject({ status: 'cleared', count: 1 });
    expect(t.closed().map(([id]) => id)).toEqual(['saved', 'other']);
    expect(t.center.getSnapshot().entries.map((item) => item.handle.id)).toEqual(['gone', 'added']);
    expect(t.entry(added)).toBeDefined();
  });
});
