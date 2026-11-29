import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createNotificationCenter } from '@cloudlet/toast/center';
import type { ChangeSource, SemanticEvent } from '../../packages/toast/src/contracts/events.js';
import type { NotificationHandle } from '../../packages/toast/src/contracts/identity.js';
import type { NotificationSpec } from '../../packages/toast/src/contracts/notifications.js';
import { createToasterPort } from '../../packages/toast/src/core/agent-port.js';
import { setCenterOpen } from '../../packages/toast/src/core/center.js';
import { getControllerKernel } from '../../packages/toast/src/core/controller.js';
import { createDeferred } from '../support/deferred.js';
import { acknowledge, admit, attach, harness, type Core } from '../support/controller-harness.js';

const described = { kind: 'text' as const, text: 'More' };
const command = { kind: 'command' as const, label: 'Undo', run: () => {} };
const ticks = async () => { for (let index = 0; index < 4; index++) await Promise.resolve(); };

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
  /** Shows a notification and acknowledges its presentation when it is the presented one. */
  const show = (spec: NotificationSpec<unknown>) => {
    const handle = admit(controller, spec);
    if (bridge.getSnapshot().presentation?.handle === handle) acknowledge(bridge, lease, handle);
    return handle;
  };
  const toaster = () => controller.getSnapshot().notifications.map((item) => item.handle);
  const entry = (handle: NotificationHandle) => center.getSnapshot().entries.find((item) => item.handle === handle);
  const closed = () => events.filter((event) => event.type === 'closed').map((event) => [event.handle.id, event.reason, event.source]);
  return { controller, bridge, clock, center, lease, k, events, closedBy, show, toaster, entry, closed };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(1_000_000);
});
afterEach(() => { vi.useRealTimers(); });

describe('opening the center', () => {
  it('takes every live toast that goes to the center in one commit and leaves the rest in the Toaster', async () => {
    const t = connected();
    const saved = t.show({ title: 'Saved' });
    const mail = t.show({ title: 'New mail', description: described });
    const kept = t.show({ title: 'Kept', center: true, duration: null });
    const upload = createDeferred<string>();
    const operation = t.controller.track(upload.promise, { pending: { title: 'Uploading' }, success: { title: 'Uploaded' }, error: { title: 'Failed' } });
    const uploading = operation.admission.status === 'created' ? operation.admission.handle : null!;
    const archive = createDeferred<void>();
    const pressed = t.show({ title: 'Archive?', action: { kind: 'command', label: 'Archive', run: () => archive.promise } });
    expect(t.bridge.invokeAction(t.lease, pressed)).toEqual({ status: 'started' });
    const form = { kind: 'form' as const, label: 'Reply', fields: [{ name: 'reply', kind: 'text' as const, label: 'Reply' }], run: () => {} };
    const drafted = t.show({ title: 'Drafted', action: form });
    expect(t.bridge.setFormValue(t.lease, drafted, 'reply', 'On my way')).toEqual({ status: 'applied' });
    const revision = t.controller.getSnapshot().revision;
    const before = t.events.length;

    expect(t.center.open()).toEqual({ status: 'applied' });
    expect(t.controller.getSnapshot().revision).toBe(revision + 1);
    expect(t.events.length).toBe(before);
    expect(t.toaster()).toEqual([saved]);
    expect(t.center.getSnapshot()).toMatchObject({ open: true, unseen: 0 });
    expect(t.center.getSnapshot().entries.map((item) => [item.handle, item.toast])).toEqual([
      [drafted, false], [pressed, false], [uploading, false], [kept, false], [mail, false]]);
    expect(t.entry(pressed)).toMatchObject({ action: { status: 'pending' } });
    // The form's values travel with the record.
    expect(t.k.centerRecords.get(drafted.id)?.form?.values).toEqual({ reply: 'On my way' });
    expect(t.bridge.getSnapshot().forms.map((item) => item.handle)).toEqual([]);
    expect(t.center.open()).toEqual({ status: 'unchanged' });

    // The operation and the action started before go on in the center.
    upload.resolve('ok');
    archive.resolve();
    await operation.result;
    await ticks();
    expect(t.entry(uploading)).toMatchObject({ toast: false, kind: 'success', content: { title: 'Uploaded' } });
    expect(t.closed()).toEqual([[pressed.id, 'action-success', 'user']]);
    // "Saved" is presented again, keeps its own time and closes as before; the center keeps its records.
    acknowledge(t.bridge, t.lease, saved);
    t.clock.advanceBy(60_000);
    expect(t.closed()).toEqual([[pressed.id, 'action-success', 'user'], [saved.id, 'timeout', 'system']]);
    expect(t.toaster()).toEqual([]);
    expect(t.center.getSnapshot().entries).toHaveLength(4);
    expect(t.clock.pendingCount).toBe(0);
  });

  it('moves an open Island off a leaving record to one that stays, with the source of who opened the center', () => {
    const t = connected();
    const older = t.show({ title: 'Older', duration: null });
    const leaving = t.show({ title: 'Leaving', description: described });
    expect(t.bridge.openIsland(t.lease, 'user', leaving)).toEqual({ status: 'applied' });
    t.center.open();
    expect(t.controller.getSnapshot().island).toMatchObject({ open: true, reason: 'user', current: older, source: 'app' });
    expect(t.bridge.getSnapshot().presentation?.handle).toBe(older);
    expect(t.toaster()).toEqual([older]);
  });

  it('collapses an open Island when nothing stays, closed by whoever opened the center', () => {
    const t = connected();
    const first = t.show({ title: 'First', description: described });
    t.show({ title: 'Second', action: command });
    expect(t.bridge.openIsland(t.lease, 'user', first)).toEqual({ status: 'applied' });
    expect(setCenterOpen(t.center as never, true, 'user')).toEqual({ status: 'applied' });
    expect(t.controller.getSnapshot().island.open).toBe(false);
    expect(t.closedBy.at(-1)).toBe('user');
    expect(t.bridge.getSnapshot().presentation).toBeNull();
    expect(t.center.getSnapshot().entries.every((item) => !item.toast)).toBe(true);
    expect(() => setCenterOpen({} as never, true, 'user')).toThrow(TypeError);
  });

  it('leaves an Island on a record that stays as it was', () => {
    const t = connected();
    const saved = t.show({ title: 'Saved', duration: null });
    t.show({ title: 'Leaving', description: described });
    expect(t.bridge.openIsland(t.lease, 'user', saved)).toEqual({ status: 'applied' });
    t.center.open();
    expect(t.controller.getSnapshot().island).toMatchObject({ open: true, reason: 'user', current: saved, source: 'user' });
  });

  it('drops a pending auto-open on a leaving record', () => {
    const t = connected();
    t.show({ title: 'Undo?', action: command });
    t.center.open();
    t.clock.advanceBy(10_000);
    expect(t.controller.getSnapshot().island.open).toBe(false);
    expect(t.clock.pendingCount).toBe(0);
  });

  it("drops an agent's request for the person on a leaving record", () => {
    const t = connected();
    const older = t.show({ title: 'Older', duration: null });
    const leaving = t.show({ title: 'Look', description: described, attention: 'stack' });
    t.bridge.setPause(t.lease, { scope: 'host', reason: 'hover', active: true });
    expect(createToasterPort(t.controller).summon(leaving)).toEqual({ status: 'waiting' });
    t.center.open();
    t.bridge.setPause(t.lease, { scope: 'host', reason: 'hover', active: false });
    t.clock.advanceBy(10_000);
    expect(t.controller.getSnapshot().island.open).toBe(false);
    expect(t.toaster()).toEqual([older]);
  });

  it('releases focus and a focus request on a leaving record', () => {
    const t = connected();
    const leaving = t.show({ title: 'Focused', action: command });
    expect(t.bridge.openIsland(t.lease, 'user', leaving)).toEqual({ status: 'applied' });
    expect(t.bridge.setFocused(t.lease, leaving)).toEqual({ status: 'applied' });
    expect(t.controller.requestFocus({ kind: 'notification', handle: leaving, control: 'action' })).toEqual({ status: 'requested' });
    expect(t.k.focused).toBe(leaving);
    t.center.open();
    expect(t.k.focused).toBeNull();
    expect(t.bridge.getSnapshot().focusRequest).toBeNull();
    expect(t.controller.requestFocus({ kind: 'notification', handle: leaving })).toEqual({ status: 'rejected', reason: 'not-visible' });
  });

  it('is refused on a disposed controller, and dispose closes what it took', () => {
    const t = connected();
    const mail = t.show({ title: 'Mail', description: described });
    t.center.open();
    t.controller.dispose();
    expect(t.closed()).toEqual([[mail.id, 'dispose', 'system']]);
    expect(t.center.open()).toEqual({ status: 'rejected', reason: 'disposed' });
    expect(t.center.close()).toEqual({ status: 'rejected', reason: 'disposed' });
  });
});

describe('while the center is open', () => {
  it('admits a notification that goes to it straight into the center: no toast, no timer, no attention', () => {
    const t = connected();
    t.center.open();
    const before = t.events.length;
    const mail = admit(t.controller, { title: 'New mail', description: described, action: command });
    expect(t.events.slice(before).map((event) => [event.type, 'handle' in event ? event.handle : null, event.source])).toEqual([['admitted', mail, 'app']]);
    expect(t.toaster()).toEqual([]);
    expect(t.bridge.getSnapshot().presentation).toBeNull();
    expect(t.bridge.getSnapshot().announcements.notifications).toEqual([]);
    expect(t.entry(mail)).toMatchObject({ toast: false, content: { title: 'New mail' } });
    expect(t.controller.getHandle(mail.id)).toBe(mail);
    expect(t.clock.pendingCount).toBe(0);
    t.clock.advanceBy(60_000);
    expect(t.controller.getSnapshot().island.open).toBe(false);
    expect(t.events.length).toBe(before + 1);
    expect(t.controller.dismiss(mail)).toEqual({ status: 'applied' });
    expect(t.closed()).toEqual([[mail.id, 'programmatic', 'app']]);
  });

  it('shows a notification that does not go to the center as usual', () => {
    const t = connected();
    t.center.open();
    const saved = t.show({ title: 'Saved' });
    const out = t.show({ title: 'Flagged out', center: false, description: described });
    expect(t.toaster()).toEqual([saved, out]);
    expect(t.bridge.getSnapshot().presentation?.handle).toBe(out);
    expect(t.center.getSnapshot().entries).toEqual([]);
    expect(t.events.filter((event) => event.type === 'presented').map((event) => 'handle' in event && event.handle)).toEqual([saved, out]);
  });

  it('does not refuse a notification that goes to the center when the Toaster is full', () => {
    const t = connected();
    t.center.open();
    for (let index = 0; index < 100; index++) admit(t.controller, { title: `Saved ${index}`, duration: null });
    expect(t.controller.show({ title: 'One more' })).toEqual({ status: 'rejected', reason: 'capacity' });
    const mail = t.controller.show({ title: 'Mail', description: described });
    expect(mail).toMatchObject({ status: 'created' });
    expect(t.controller.getSnapshot().overflow.count).toBe(1);
    expect(t.center.getSnapshot().entries).toHaveLength(1);
  });

  it('tracks an operation in the center: admitted and started as usual, settled and retried there', async () => {
    const t = connected();
    t.center.open();
    const attempts: ReturnType<typeof createDeferred<string>>[] = [];
    const before = t.events.length;
    const operation = t.controller.track(() => {
      const attempt = createDeferred<string>();
      attempts.push(attempt);
      return attempt.promise;
    }, { pending: { title: 'Uploading' }, success: { title: 'Uploaded' }, error: { title: 'Upload failed' } });
    const handle = operation.admission.status === 'created' ? operation.admission.handle : null!;
    expect(t.events.slice(before).map((event) => event.type)).toEqual(['admitted', 'operation-started']);
    expect(t.entry(handle)).toMatchObject({ toast: false, kind: 'loading', operation: { status: 'pending' } });
    attempts[0]!.reject(new Error('offline'));
    await operation.result.catch(() => {});
    await ticks();
    expect(t.entry(handle)).toMatchObject({ toast: false, kind: 'error', operation: { status: 'rejected', canRetry: true } });
    expect(operation.retry()).toMatchObject({ status: 'started' });
    attempts[1]!.resolve('ok');
    await ticks();
    expect(t.entry(handle)).toMatchObject({ toast: false, kind: 'success', content: { title: 'Uploaded' } });
    t.clock.advanceBy(10_000);
    expect(t.toaster()).toEqual([]);
    expect(t.controller.getSnapshot().island.open).toBe(false);
    expect(t.closed()).toEqual([]);
  });
});

describe('closing the center', () => {
  it('changes only the state: nothing comes back, and new toasts go to the Toaster again', () => {
    const t = connected();
    const mail = t.show({ title: 'Mail', description: described });
    t.center.open();
    const listener = vi.fn();
    t.center.subscribe(listener);
    expect(t.center.close()).toEqual({ status: 'applied' });
    expect(listener).toHaveBeenCalledTimes(1);
    expect(t.center.getSnapshot()).toMatchObject({ open: false, entries: [{ handle: mail, toast: false }] });
    expect(t.toaster()).toEqual([]);
    expect(t.center.close()).toEqual({ status: 'unchanged' });
    const next = t.show({ title: 'Next', description: described });
    expect(t.toaster()).toEqual([next]);
    expect(t.entry(next)).toMatchObject({ toast: true });
    t.clock.advanceBy(8_000);
    expect(t.entry(next)).toMatchObject({ toast: false });
    expect(t.closed()).toEqual([]);
  });
});

describe('the unseen count', () => {
  it('grows while the center is closed, is zero after open, skips what arrives while open and counts again after close', () => {
    const t = connected();
    t.show({ title: 'One', description: described, duration: null });
    t.show({ title: 'Two', center: true });
    t.show({ title: 'Saved' });
    expect(t.center.getSnapshot().unseen).toBe(2);
    t.center.open();
    expect(t.center.getSnapshot().unseen).toBe(0);
    admit(t.controller, { title: 'While open', description: described });
    expect(t.center.getSnapshot()).toMatchObject({ unseen: 0, entries: { length: 3 } });
    t.center.close();
    expect(t.center.getSnapshot().unseen).toBe(0);
    const later = t.show({ title: 'Later', description: described });
    expect(t.center.getSnapshot().unseen).toBe(1);
    t.clock.advanceBy(8_000);
    expect(t.entry(later)).toMatchObject({ toast: false });
    expect(t.center.getSnapshot().unseen).toBe(1);
    t.controller.dismiss(later);
    expect(t.center.getSnapshot().unseen).toBe(0);
  });
});
