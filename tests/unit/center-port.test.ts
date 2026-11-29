import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createNotificationCenter } from '@cloudlet/toast/center';
import type { ChangeSource, SemanticEvent } from '../../packages/toast/src/contracts/events.js';
import type { NotificationHandle, OperationAttemptToken } from '../../packages/toast/src/contracts/identity.js';
import type { FormAction, NotificationSpec } from '../../packages/toast/src/contracts/notifications.js';
import { getCenterPort } from '../../packages/toast/src/core/center.js';
import { getControllerKernel } from '../../packages/toast/src/core/controller.js';
import { createDeferred } from '../support/deferred.js';
import { acknowledge, admit, attach, harness, type Core } from '../support/controller-harness.js';

const described = { kind: 'text' as const, text: 'More' };
const flush = () => new Promise<void>((resolve) => setImmediate(resolve));
const reply = (extra: Partial<FormAction> = {}): FormAction => ({
  kind: 'form', label: 'Send', run: vi.fn(),
  fields: [{ name: 'reply', kind: 'text', label: 'Reply', required: true }],
  ...extra,
});

/** A controller with a center, its port and an attached host, recording events. */
function connected() {
  const { controller, bridge, clock } = harness();
  const center = createNotificationCenter(controller);
  const port = getCenterPort(center as never);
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
  const entry = (handle: NotificationHandle) => center.getSnapshot().entries.find((item) => item.handle === handle);
  const closed = () => events.filter((event) => event.type === 'closed').map((event) => [event.handle.id, event.reason, event.source]);
  const typed = (type: SemanticEvent['type']) => events.filter((event) => event.type === type).map((event) => event.source);
  return { controller, bridge, clock, center, port, lease, k, events, closedBy, show, entry, closed, typed };
}
type Connected = ReturnType<typeof connected>;

// Each card action is checked on a record that has left the Toaster for the center and on a live
// toast that goes to it: both are what the center lists.
const places: [string, (t: Connected, spec: NotificationSpec<unknown>) => NotificationHandle][] = [
  ['a record in the center', (t, spec) => { const handle = t.show(spec); t.center.open(); return handle; }],
  ['a live toast that goes to the center', (t, spec) => t.show(spec)],
];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(1_000_000);
});
afterEach(() => { vi.useRealTimers(); });

describe.each(places)('the center port on %s', (_label, place) => {
  it('runs a command as the person and closes the record with action-success after it succeeds', async () => {
    const t = connected();
    const done = createDeferred<void>();
    const onClose = vi.fn();
    const run = vi.fn(() => done.promise);
    const handle = place(t, { title: 'Archive?', description: described, onClose, action: { kind: 'command', label: 'Archive', run } });

    expect(t.port.invokeAction(handle)).toEqual({ status: 'started' });
    expect(run).toHaveBeenCalledWith(expect.objectContaining({ handle }));
    expect(t.entry(handle)).toMatchObject({ action: { status: 'pending' } });
    expect(t.typed('action-started')).toEqual(['user']);
    expect(t.port.invokeAction(handle)).toEqual({ status: 'rejected', reason: 'already-pending' });

    done.resolve();
    await flush();
    expect(t.closed()).toEqual([[handle.id, 'action-success', 'user']]);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledWith({ handle, reason: 'action-success', source: 'user' });
    expect(t.entry(handle)).toBeUndefined();
    expect(t.port.invokeAction(handle)).toEqual({ status: 'rejected', reason: 'stale-handle' });
  });

  it('keeps the record with the action error text when the action fails', async () => {
    const t = connected();
    const handle = place(t, { title: 'Archive?', description: described,
      action: { kind: 'command', label: 'Archive', run: () => Promise.reject(new Error('offline')), errorMessage: () => 'Could not archive' } });

    expect(t.port.invokeAction(handle)).toEqual({ status: 'started' });
    await flush();
    expect(t.entry(handle)).toMatchObject({ action: { status: 'failed', message: 'Could not archive' } });
    expect(t.typed('action-failed')).toEqual(['user']);
    expect(t.closed()).toEqual([]);
    // The person may press again.
    expect(t.port.invokeAction(handle)).toEqual({ status: 'started' });
  });

  it('writes a field, keeps the draft readable and submits a form that passes validate', async () => {
    const t = connected();
    const run = vi.fn();
    const validate = vi.fn((values: Readonly<Record<string, string>>) => values.reply === 'ok' || 'Type ok');
    const handle = place(t, { title: 'Anna: are you coming?', action: reply({ run, validate }) });

    // Empty and required: the field's own message, no validate, no run.
    const required = t.port.invokeAction(handle);
    expect(required).toMatchObject({ status: 'invalid', errors: { form: null, fields: { reply: 'This field is required' } } });
    expect(t.port.forms().find((form) => form.handle === handle)?.errors.fields).toEqual({ reply: 'This field is required' });

    expect(t.port.setFormValue(handle, 'reply', 'maybe')).toEqual({ status: 'applied' });
    expect(t.port.forms().find((form) => form.handle === handle)).toMatchObject({ values: { reply: 'maybe' }, authors: { reply: 'user' } });
    // The form's own validate answers, as in the Island: not `action-replaced`.
    expect(t.port.invokeAction(handle)).toMatchObject({ status: 'invalid', errors: { form: 'Type ok', fields: {}, authored: true } });
    expect(t.port.forms().find((form) => form.handle === handle)?.errors.form).toBe('Type ok');

    expect(t.port.setFormValue(handle, 'reply', 'ok')).toEqual({ status: 'applied' });
    expect(t.port.invokeAction(handle)).toEqual({ status: 'started' });
    expect(validate).toHaveBeenCalledTimes(2);
    expect(run).toHaveBeenCalledWith(expect.objectContaining({ handle, values: { reply: 'ok' } }));
    expect(t.port.setFormValue(handle, 'reply', 'late')).toEqual({ status: 'rejected', reason: 'already-pending' });
    await flush();
    expect(t.closed()).toEqual([[handle.id, 'action-success', 'user']]);
    expect(t.port.forms().find((form) => form.handle === handle)).toBeUndefined();
  });

  it('retries a failed operation and cancels a running one as the person', async () => {
    const t = connected();
    const attempts: ReturnType<typeof createDeferred<string>>[] = [];
    const operation = t.controller.track(() => {
      const attempt = createDeferred<string>();
      attempts.push(attempt);
      return attempt.promise;
    }, { pending: { title: 'Uploading' }, success: { title: 'Uploaded' }, error: { title: 'Failed' } });
    const handle = operation.admission.status === 'created' ? operation.admission.handle : null!;
    if (place === places[0]![1]) t.center.open();
    const first = operation.getSnapshot().token;

    attempts[0]!.reject(new Error('offline'));
    await flush();
    expect(t.entry(handle)).toMatchObject({ kind: 'error', operation: { status: 'rejected', canRetry: true } });
    expect(t.port.retryOperation(handle, 'stale' as OperationAttemptToken)).toEqual({ status: 'rejected', reason: 'stale-operation-token' });
    const retried = t.port.retryOperation(handle, first);
    expect(retried).toEqual({ status: 'started', token: operation.getSnapshot().token });
    expect(t.entry(handle)).toMatchObject({ kind: 'loading', content: { title: 'Uploading' }, operation: { status: 'pending', attempt: 2 } });

    const second = operation.getSnapshot().token;
    expect(t.port.cancelOperation(handle, second)).toEqual({ status: 'requested' });
    expect(t.port.cancelOperation(handle, second)).toEqual({ status: 'unchanged', reason: 'already-requested' });
    expect(t.entry(handle)).toMatchObject({ content: { title: 'Cancellation requested' }, operation: { cancelRequested: true } });
    expect(t.events.filter((event) => event.type === 'operation-started' || event.type === 'cancellation-requested')
      .map((event) => [event.type, event.source])).toEqual([['operation-started', 'app'], ['operation-started', 'user'], ['cancellation-requested', 'user']]);
    expect(t.closed()).toEqual([]);
  });

  it('clears one record with a close button or a swipe: one closed, as the person', () => {
    const t = connected();
    const onClose = vi.fn();
    const button = place(t, { title: 'Mail', description: described, onClose });
    const swiped = t.show({ title: 'Other mail', description: described });

    expect(t.port.dismiss(button, 'programmatic' as never)).toEqual({ status: 'rejected', reason: 'invalid-input' });
    expect(t.port.dismiss(button, 'close-button')).toEqual({ status: 'applied' });
    expect(t.port.dismiss(swiped, 'swipe')).toEqual({ status: 'applied' });
    expect(t.closed()).toEqual([[button.id, 'close-button', 'user'], [swiped.id, 'swipe', 'user']]);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(t.port.dismiss(button, 'close-button')).toEqual({ status: 'rejected', reason: 'stale-handle' });
    expect(t.closed()).toHaveLength(2);
    expect(t.center.getSnapshot().entries).toEqual([]);
  });
});

describe('what the center port reaches', () => {
  it('answers stale-handle for a toast that does not go to the center, and checks the handle first', () => {
    const t = connected();
    const saved = t.show({ title: 'Saved', duration: null, action: { kind: 'command', label: 'Undo', run: vi.fn() }, center: false });
    const form = t.show({ title: 'Survey', center: false, action: reply() });
    const stale = { reason: 'stale-handle', status: 'rejected' };
    expect(t.port.invokeAction(saved)).toEqual(stale);
    expect(t.port.setFormValue(form, 'reply', 'hi')).toEqual(stale);
    expect(t.port.dismiss(saved, 'close-button')).toEqual(stale);
    expect(t.port.retryOperation(saved, 'x' as OperationAttemptToken)).toEqual(stale);
    expect(t.port.cancelOperation(saved, 'x' as OperationAttemptToken)).toEqual(stale);
    expect(t.port.invokeAction({} as NotificationHandle)).toEqual({ status: 'rejected', reason: 'invalid-handle' });
    const other = harness().controller;
    const foreign = admit(other, { title: 'Elsewhere', description: described });
    expect(t.port.dismiss(foreign, 'close-button')).toEqual({ status: 'rejected', reason: 'foreign-controller' });
    expect(t.port.forms()).toEqual([]);
    expect(t.events.filter((event) => event.type === 'closed' || event.type === 'action-started')).toEqual([]);
    expect(t.controller.getSnapshot().notifications.map((item) => item.handle)).toEqual([saved, form]);
  });

  it('answers no-operation and no-command where the record has none', () => {
    const t = connected();
    const mail = t.show({ title: 'Mail', description: described });
    t.center.open();
    expect(t.port.retryOperation(mail, 'x' as OperationAttemptToken)).toEqual({ status: 'rejected', reason: 'no-operation' });
    expect(t.port.cancelOperation(mail, 'x' as OperationAttemptToken)).toEqual({ status: 'rejected', reason: 'no-operation' });
    expect(t.port.invokeAction(mail)).toEqual({ status: 'rejected', reason: 'no-command' });
    expect(t.port.setFormValue(mail, 'reply', 'x')).toEqual({ status: 'rejected', reason: 'no-form' });
  });

  it('refuses a submit whose validate replaced the action, in the center as in the Island', () => {
    const t = connected();
    const run = vi.fn();
    const handle = t.show({ title: 'Anna', action: reply({ run, validate: () => {
      t.controller.update(handle, { action: { kind: 'command', label: 'Other', run: vi.fn() } });
      return true;
    } }) });
    t.center.open();
    expect(t.port.setFormValue(handle, 'reply', 'ok')).toEqual({ status: 'applied' });
    expect(t.port.invokeAction(handle)).toEqual({ status: 'rejected', reason: 'action-replaced' });
    expect(run).not.toHaveBeenCalled();
  });

  it('lets a submit go on when validate sends the toast to the center', async () => {
    const t = connected();
    const run = vi.fn();
    const handle = t.show({ title: 'Anna', action: reply({ run, validate: () => { t.center.open(); return true; } }) });
    expect(t.bridge.setFormValue(t.lease, handle, 'reply', 'ok')).toEqual({ status: 'applied' });
    expect(t.bridge.invokeAction(t.lease, handle)).toEqual({ status: 'started' });
    expect(t.k.centerRecords.get(handle.id)).toBeDefined();
    await flush();
    expect(run).toHaveBeenCalledTimes(1);
    expect(t.closed()).toEqual([[handle.id, 'action-success', 'user']]);
  });

  it('answers disposed after the controller is disposed', () => {
    const t = connected();
    const handle = t.show({ title: 'Mail', description: described });
    t.controller.dispose();
    expect(t.port.invokeAction(handle)).toEqual({ status: 'rejected', reason: 'disposed' });
    expect(t.port.dismiss(handle, 'swipe')).toEqual({ status: 'rejected', reason: 'disposed' });
    expect(t.port.setOpen(true)).toEqual({ status: 'rejected', reason: 'disposed' });
    expect(t.port.reportDiagnostic({ code: 'slot-error', source: 'center', message: 'x' })).toEqual({ status: 'rejected', reason: 'disposed' });
  });

  it('is the same port for the same center and throws for a center this package did not create', () => {
    const t = connected();
    expect(getCenterPort(t.center as never)).toBe(t.port);
    expect(getCenterPort(createNotificationCenter(t.controller) as never)).toBe(t.port);
    expect(() => getCenterPort({} as never)).toThrow(TypeError);
    expect(t.port.renderError).toBe('Content unavailable');
    const custom = harness({ messages: { renderError: 'Gone' } }).controller;
    expect(getCenterPort(createNotificationCenter(custom) as never).renderError).toBe('Gone');
  });
});

describe('opening and closing through the center port', () => {
  it('opens as the person: the Island leaves the record with source user, and closing changes only the state', () => {
    const t = connected();
    const first = t.show({ title: 'First', description: described });
    t.show({ title: 'Second', description: described });
    expect(t.bridge.openIsland(t.lease, 'user', first)).toEqual({ status: 'applied' });
    const before = t.events.length;

    expect(t.port.setOpen(true)).toEqual({ status: 'applied' });
    expect(t.center.getSnapshot()).toMatchObject({ open: true, unseen: 0 });
    expect(t.controller.getSnapshot().island.open).toBe(false);
    expect(t.closedBy.at(-1)).toBe('user');
    expect(t.events.length).toBe(before);
    expect(t.port.setOpen(true)).toEqual({ status: 'unchanged' });

    expect(t.port.setOpen(false)).toEqual({ status: 'applied' });
    expect(t.center.getSnapshot().open).toBe(false);
    expect(t.center.getSnapshot().entries).toHaveLength(2);
    expect(t.port.setOpen('yes' as never)).toEqual({ status: 'rejected', reason: 'invalid-input' });
  });

  it('moves an open Island to a record that stays, with source user', () => {
    const t = connected();
    const older = t.show({ title: 'Older', duration: null });
    const leaving = t.show({ title: 'Leaving', description: described });
    expect(t.bridge.openIsland(t.lease, 'attention', leaving)).toEqual({ status: 'applied' });
    t.port.setOpen(true);
    expect(t.controller.getSnapshot().island).toMatchObject({ open: true, reason: 'attention', current: older, source: 'user' });
  });
});

describe('drafts and notifications of the center port', () => {
  it('lists the drafts of the listed records in the center order, the same array while none changes', () => {
    const t = connected();
    const outside = t.show({ title: 'Survey', center: false, action: reply() });
    const older = t.show({ title: 'Older', action: reply() });
    const newer = t.show({ title: 'Newer', action: reply() });
    const first = t.port.forms();
    expect(first.map((form) => form.handle)).toEqual([newer, older]);
    expect(first[0]).toMatchObject({ values: { reply: '' }, errors: { form: null, fields: {} }, authors: {} });

    // A commit that changes no draft keeps the array.
    t.show({ title: 'Saved' });
    expect(t.port.forms()).toBe(first);
    expect(t.bridge.setFormValue(t.lease, outside, 'reply', 'x')).toEqual({ status: 'applied' });
    expect(t.port.forms()).toBe(first);

    // Typing in one draft replaces that draft only.
    expect(t.port.setFormValue(older, 'reply', 'soon')).toEqual({ status: 'applied' });
    const typed = t.port.forms();
    expect(typed).not.toBe(first);
    expect(typed[0]).toBe(first[0]);
    expect(typed[1]).toMatchObject({ handle: older, values: { reply: 'soon' }, authors: { reply: 'user' } });

    // In the center the drafts stay readable, though the renderer no longer sees them.
    t.center.open();
    expect(t.bridge.getSnapshot().forms.map((form) => form.handle)).toEqual([outside]);
    expect(t.port.forms()).toBe(typed);
    expect(t.port.setFormValue(newer, 'reply', 'now')).toEqual({ status: 'applied' });
    expect(t.port.forms().map((form) => form.values.reply)).toEqual(['now', 'soon']);
  });

  it('notifies on a change of the center or of a draft, and not on a commit that changes neither', () => {
    const t = connected();
    const handle = t.show({ title: 'Anna', action: reply() });
    t.center.open();
    const listener = vi.fn();
    const stop = t.port.subscribe(listener);

    t.show({ title: 'Saved' });
    expect(listener).not.toHaveBeenCalled();
    t.port.setFormValue(handle, 'reply', 'hi');
    expect(listener).toHaveBeenCalledTimes(1);
    t.port.setFormValue(handle, 'reply', 'hi');
    expect(listener).toHaveBeenCalledTimes(1);
    t.show({ title: 'Mail', description: described });
    expect(listener).toHaveBeenCalledTimes(2);
    stop();
    t.port.setFormValue(handle, 'reply', 'bye');
    expect(listener).toHaveBeenCalledTimes(2);
    expect(() => t.port.subscribe('nope' as never)).toThrow(TypeError);
  });

  it('reports a diagnostic and refuses one that is not a diagnostic', () => {
    const t = connected();
    expect(t.port.reportDiagnostic({ code: 'slot-error', source: 'NotificationCenter', message: 'Slot failed' })).toEqual({ status: 'applied' });
    expect(t.events.filter((event) => event.type === 'diagnostic').map((event) => event.type === 'diagnostic' && event.diagnostic.code)).toEqual(['slot-error']);
    expect(t.port.reportDiagnostic({ code: 'made-up', source: 'x', message: 'x' } as never)).toEqual({ status: 'rejected', reason: 'invalid-input' });
    expect(t.port.reportDiagnostic(null as never)).toEqual({ status: 'rejected', reason: 'invalid-input' });
  });
});

describe('a controller without a center', () => {
  it('still refuses a submit whose validate closed the record, and runs actions as before', async () => {
    const { controller, bridge } = harness();
    const lease = attach(bridge);
    const run = vi.fn();
    const handle = admit(controller, { title: 'Anna', action: reply({ run, validate: () => { controller.dismiss(handle); return true; } }) });
    expect(bridge.setFormValue(lease, handle, 'reply', 'ok')).toEqual({ status: 'applied' });
    expect(bridge.invokeAction(lease, handle)).toEqual({ status: 'rejected', reason: 'action-replaced' });
    expect(run).not.toHaveBeenCalled();

    const done = vi.fn();
    const next = admit(controller, { title: 'Undo?', action: { kind: 'command', label: 'Undo', run: done } });
    expect(bridge.invokeAction(lease, next)).toEqual({ status: 'started' });
    await flush();
    expect(done).toHaveBeenCalledTimes(1);
    expect(controller.getSnapshot().notifications).toEqual([]);
  });
});
