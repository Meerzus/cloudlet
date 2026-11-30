import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { hydrateRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NotificationCenter, createNotificationCenter, useNotificationCenter } from '@cloudlet/toast/center';
import type { NotificationCenterController, NotificationCenterProps } from '@cloudlet/toast/center';
import type { ReactNode } from 'react';
import { CloudletProvider, Toaster, createCloudlet, type Diagnostic, type ReactCloudletController, type SemanticEvent } from '../../packages/toast/src/index.js';
import { createDeferred } from '../support/deferred.js';

type Center = NotificationCenterController<ReactNode>;
const controllers: ReactCloudletController[] = [];
const containers: Element[] = [];

function setup(onDiagnostic?: (diagnostic: Diagnostic) => void) {
  const controller = createCloudlet(onDiagnostic ? { onDiagnostic } : {});
  controllers.push(controller);
  const center = createNotificationCenter(controller);
  const events: SemanticEvent[] = [];
  controller.onEvent((event) => events.push(event));
  return { controller, center, events };
}
function Bell({ center }: { center: Center }) {
  const { open, unseen, triggerProps } = useNotificationCenter(center);
  return <button type="button" {...triggerProps} data-open={open}>Bell {unseen}</button>;
}
function App({ center, ...props }: Omit<NotificationCenterProps, 'center'> & { center: Center }) {
  return <><Bell center={center} /><NotificationCenter center={center} {...props} /></>;
}
const bell = () => screen.getByRole('button', { name: /^Bell/u });
const panel = () => screen.getByRole('dialog', { name: 'Notifications' });
const cards = () => within(panel()).queryAllByRole('listitem');
const titles = () => cards().map((card) => within(card).getByRole('heading', { level: 3 }).textContent);
const text = (value: string) => ({ kind: 'text' as const, text: value });

beforeEach(() => vi.spyOn(document, 'hasFocus').mockReturnValue(true));
afterEach(() => {
  cleanup();
  controllers.splice(0).forEach((instance) => instance.dispose());
  containers.splice(0).forEach((element) => element.remove());
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('NotificationCenter and useNotificationCenter', () => {
  it('opens and closes with the hook button, which names the panel it controls while it is open', async () => {
    const user = userEvent.setup();
    const { center, events } = setup();
    render(<App center={center} />);
    expect(bell()).toHaveAttribute('aria-expanded', 'false');
    expect(bell()).toHaveAttribute('aria-haspopup', 'dialog');
    expect(bell()).not.toHaveAttribute('aria-controls');
    expect(screen.queryByRole('dialog')).toBeNull();

    await user.click(bell());
    expect(center.getSnapshot().open).toBe(true);
    const dialog = panel();
    expect(bell()).toHaveAttribute('aria-expanded', 'true');
    expect(bell()).toHaveAttribute('aria-controls', dialog.id);
    expect(bell()).toHaveAttribute('data-open', 'true');
    // A non-modal dialog portalled to the body, named by its visible heading.
    expect(dialog).not.toHaveAttribute('aria-modal');
    expect(dialog.parentElement).toBe(document.body);
    expect(within(dialog).getByRole('heading', { level: 2, name: 'Notifications' })).toHaveAttribute('tabindex', '-1');

    await user.click(within(dialog).getByRole('button', { name: 'Close notifications' }));
    expect(center.getSnapshot().open).toBe(false);
    expect(screen.queryByRole('dialog')).toBeNull();
    await user.click(bell());
    await user.click(bell());
    expect(screen.queryByRole('dialog')).toBeNull();
    // The center's own interface acts as the person; nothing here is an event of the controller.
    expect(events).toEqual([]);
  });

  it('lists the cards newest first, each a heading under the panel with a hidden word for its kind', () => {
    const { controller, center } = setup();
    act(() => {
      controller.show({ id: 'older', title: 'Older', description: text('First') });
      controller.show({ id: 'newer', title: 'Upload failed', kind: 'error', description: text('No connection') });
      center.add({ id: 'backend', title: 'From backend', description: text('An hour old'), time: Date.now() - 60 * 60 * 1000 });
    });
    render(<App center={center} />);
    expect(bell()).toHaveTextContent('Bell 3');
    act(() => { center.open(); });
    expect(bell()).toHaveTextContent('Bell 0');
    expect(titles()).toEqual(['Upload failed', 'Older', 'From backend']);
    const [first] = cards();
    expect(first).toHaveAttribute('data-kind', 'error');
    expect(first!.querySelector('.cloudlet-live')).toHaveTextContent('Error');
    expect(within(first!).getByText('No connection')).toBeInTheDocument();
    expect(within(first!).getByRole('heading', { level: 3 })).toHaveClass('cloudlet-title');
    expect(cards()[2]!.querySelector('time')).toHaveTextContent('1h');
  });

  it('opens empty with the header and a muted line', () => {
    const { center } = setup();
    render(<App center={center} />);
    act(() => { center.open(); });
    expect(within(panel()).getByText('No notifications')).toHaveClass('cloudlet-center-empty');
    expect(within(panel()).queryByRole('list')).toBeNull();
  });

  it('sits at the right edge by default and at the left with side="left", with the theme and direction it is given', () => {
    const { center } = setup();
    const { rerender } = render(<App center={center} />);
    act(() => { center.open(); });
    expect(panel()).toHaveAttribute('data-side', 'right');
    expect(panel()).toHaveAttribute('data-theme', 'system');
    expect(panel()).toHaveClass('cloudlet-host', 'cloudlet-center');
    rerender(<App center={center} side="left" theme="dark" dir="rtl" classNames={{ center: 'app-center', card: 'app-card' }} />);
    expect(panel()).toHaveAttribute('data-side', 'left');
    expect(panel()).toHaveAttribute('data-theme', 'dark');
    expect(panel()).toHaveAttribute('data-resolved-theme', 'dark');
    expect(panel()).toHaveAttribute('dir', 'rtl');
    expect(panel()).toHaveClass('cloudlet-center', 'app-center');
    expect(document.querySelectorAll('[style]')).toHaveLength(0);
  });

  it('runs a card action as the person and removes the record on success; a failure stays in the card', async () => {
    const user = userEvent.setup();
    const { controller, center, events } = setup();
    const done = vi.fn(() => Promise.resolve());
    const failing = vi.fn(() => Promise.reject(new Error('offline')));
    act(() => {
      controller.show({ id: 'archived', title: 'Archived', action: { kind: 'command', label: 'Undo', run: done } });
      controller.show({ id: 'sync', title: 'Sync paused', action: { kind: 'command', label: 'Resume', run: failing } });
    });
    render(<App center={center} />);
    act(() => { center.open(); });
    await user.click(screen.getByRole('button', { name: 'Undo' }));
    expect(done).toHaveBeenCalledTimes(1);
    expect(titles()).toEqual(['Sync paused']);
    expect(events).toContainEqual(expect.objectContaining({ type: 'closed', reason: 'action-success', source: 'user' }));

    await user.click(screen.getByRole('button', { name: 'Resume' }));
    const resume = screen.getByRole('button', { name: 'Resume' });
    expect(within(cards()[0]!).getByText('Action failed')).toHaveClass('cloudlet-action-error');
    expect(resume).toHaveAccessibleDescription('Action failed');
    expect(titles()).toEqual(['Sync paused']);
  });

  it('submits a card form: an empty required field shows its message under the field, a filled one sends', async () => {
    const user = userEvent.setup();
    const { controller, center } = setup();
    const run = vi.fn();
    act(() => {
      controller.show({ id: 'anna', title: 'Anna asks', description: text('Coming tonight?'),
        action: { kind: 'form', label: 'Send', fields: [{ name: 'reply', kind: 'text', label: 'Reply', required: true }], run } });
    });
    render(<App center={center} />);
    act(() => { center.open(); });
    await user.click(screen.getByRole('button', { name: 'Send' }));
    const field = screen.getByRole('textbox', { name: 'Reply' });
    expect(field).toHaveAttribute('aria-invalid', 'true');
    expect(field).toHaveAccessibleDescription('This field is required');
    expect(field).toHaveFocus();
    expect(run).not.toHaveBeenCalled();

    await user.type(field, 'Yes');
    expect(field).not.toHaveAttribute('aria-invalid');
    await user.click(screen.getByRole('button', { name: 'Send' }));
    expect(run).toHaveBeenCalledWith(expect.objectContaining({ values: { reply: 'Yes' } }));
    expect(titles()).toEqual([]);
  });

  it('retries a failed operation and requests cancellation of a running one from its card', async () => {
    const user = userEvent.setup();
    const { controller, center } = setup();
    let attempt = 0;
    const deferreds = [createDeferred<void>(), createDeferred<void>()];
    const upload = controller.track(() => deferreds[attempt++]!.promise, {
      id: 'upload', pending: { title: 'Uploading', description: text('report.pdf') },
      success: { title: 'Uploaded' }, error: { title: 'Upload failed', description: text('Offline') },
    });
    void upload.result.catch(() => undefined);
    render(<App center={center} />);
    act(() => { center.open(); });
    // A running operation draws its ring as a live progressbar and offers cancellation.
    expect(within(cards()[0]!).getByRole('button', { name: 'Request cancellation' })).toBeInTheDocument();
    await act(async () => { deferreds[0]!.reject(new Error('offline')); });
    expect(titles()).toEqual(['Upload failed']);
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(attempt).toBe(2);
    expect(titles()).toEqual(['Uploading']);
    await user.click(screen.getByRole('button', { name: 'Request cancellation' }));
    expect(upload.getSnapshot().cancelRequested).toBe(true);
    expect(within(cards()[0]!).getAllByText('Cancellation requested').length).toBeGreaterThan(0);
  });

  it('draws a determinate ring at its value at once, as a live progressbar', () => {
    const { controller, center } = setup();
    act(() => { controller.show({ id: 'copy', title: 'Copying', kind: 'loading', description: text('42 files'), progress: { kind: 'determinate', value: 0.42 } }); });
    render(<App center={center} />);
    act(() => { center.open(); });
    const ring = within(cards()[0]!).getByRole('progressbar');
    expect(ring).toHaveAttribute('aria-valuenow', '42');
    expect(ring.querySelector('.cloudlet-progress-fill')).toHaveAttribute('stroke-dasharray', '42 100');
  });

  it('clears one card with the button in place of its time, as the person', async () => {
    const user = userEvent.setup();
    const { controller, center, events } = setup();
    act(() => {
      controller.show({ id: 'a', title: 'First', description: text('One') });
      controller.show({ id: 'b', title: 'Second', description: text('Two') });
    });
    render(<App center={center} />);
    act(() => { center.open(); });
    const clear = within(cards()[0]!).getByRole('button', { name: 'Clear notification' });
    expect(clear).toHaveAccessibleDescription('Second');
    expect(within(cards()[0]!).getByText('now').tagName).toBe('TIME');
    await user.click(clear);
    expect(titles()).toEqual(['First']);
    expect(events).toContainEqual(expect.objectContaining({ type: 'closed', handle: controller.getHandle('b') ?? expect.anything(), reason: 'close-button', source: 'user' }));
    // The second click of a double click lands on the card that moved into place and does not clear it.
    fireEvent.click(within(cards()[0]!).getByRole('button', { name: 'Clear notification' }), { detail: 2 });
    expect(titles()).toEqual(['First']);
    await user.click(within(cards()[0]!).getByRole('button', { name: 'Clear notification' }));
    expect(titles()).toEqual([]);
    expect(events.filter((event) => event.type === 'closed')).toHaveLength(2);
  });

  it('puts a notification that arrives while the center is open at the top of the list, never in the Toaster', () => {
    const { controller, center } = setup();
    act(() => { controller.show({ id: 'old', title: 'Old', description: text('Kept') }); });
    render(<CloudletProvider controller={controller}><Toaster /><App center={center} /></CloudletProvider>);
    act(() => { center.open(); });
    act(() => { controller.show({ id: 'new', title: 'New invoice', description: text('Paid') }); });
    expect(titles()).toEqual(['New invoice', 'Old']);
    expect(controller.getSnapshot().notifications).toEqual([]);
    expect(document.querySelector('[data-cloudlet-pill]')).toBeNull();
  });

  it('formats times: now, minutes, hours, days, then a date; a custom formatter wins and a broken one falls back once', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-30T12:00:00Z'));
    const diagnostics: Diagnostic[] = [];
    const { center } = setup((diagnostic) => diagnostics.push(diagnostic));
    const now = Date.now();
    act(() => {
      for (const [id, age] of [['m', 2 * 60_000], ['h', 3 * 3_600_000], ['d', 2 * 86_400_000], ['date', 9 * 86_400_000]] as const) {
        center.add({ id, title: id, description: text(id), time: now - age });
      }
    });
    document.documentElement.lang = 'en-US';
    const { rerender } = render(<App center={center} />);
    act(() => { center.open(); });
    const times = () => [...panel().querySelectorAll('time')].map((element) => element.textContent);
    expect(times()).toEqual(['2m', '3h', '2d', 'Nov 21']);
    expect(panel().querySelector('time')).toHaveAttribute('datetime', new Date(now - 2 * 60_000).toISOString());
    rerender(<App center={center} labels={{ time: (time, at) => `${Math.round((at - time) / 60_000)} min` }} />);
    expect(times()[0]).toBe('2 min');
    const broken = () => { throw new Error('broken'); };
    rerender(<App center={center} labels={{ time: broken, kind: () => 'Kind' }} />);
    rerender(<App center={center} labels={{ time: broken, kind: () => 'Kind' }} />);
    expect(times()).toEqual(['2m', '3h', '2d', 'Nov 21']);
    expect(diagnostics).toEqual([expect.objectContaining({ code: 'formatter-error', source: 'NotificationCenter.labels' })]);
    document.documentElement.lang = '';
  });

  it('renders nothing on the server, even open, and hydrates without a mismatch', async () => {
    const { controller, center } = setup();
    act(() => { controller.show({ id: 'mail', title: 'Mail', description: text('From Ann') }); });
    center.open();
    const html = renderToString(<App center={center} />);
    expect(html).not.toContain('role="dialog"');
    expect(html).not.toContain('cloudlet');
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain('aria-controls');

    const errors = vi.spyOn(console, 'error');
    const container = document.createElement('div');
    containers.push(container);
    container.innerHTML = html;
    document.body.append(container);
    const recoverable = vi.fn();
    const root = await act(async () => hydrateRoot(container, <App center={center} />, { onRecoverableError: recoverable }));
    expect(recoverable).not.toHaveBeenCalled();
    expect(errors).not.toHaveBeenCalled();
    expect(panel()).toBeInTheDocument();
    expect(titles()).toEqual(['Mail']);
    expect(bell()).toHaveAttribute('aria-expanded', 'true');
    act(() => root.unmount());
  });

  it('refuses a center this package instance did not create', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(() => render(<NotificationCenter center={{} as Center} />)).toThrow(TypeError);
  });
});
