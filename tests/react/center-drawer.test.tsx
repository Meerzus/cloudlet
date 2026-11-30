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
    // The list's scroller is no Tab stop of its own (Firefox would make it one).
    expect(dialog.querySelector('.cloudlet-center-scroll')).toHaveAttribute('tabindex', '-1');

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

describe('NotificationCenter closing, focus and announcements', () => {
  const heading = () => within(panel()).getByRole('heading', { level: 2, name: 'Notifications' });

  it('moves focus to its heading when it opens and back to the hook button when Escape or its close button closes it', async () => {
    const user = userEvent.setup();
    const { center } = setup();
    render(<App center={center} />);
    await user.click(bell());
    expect(heading()).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(center.getSnapshot().open).toBe(false);
    expect(bell()).toHaveFocus();

    await user.click(bell());
    await user.tab();
    expect(within(panel()).getByRole('button', { name: 'Close notifications' })).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(bell()).toHaveFocus();
  });

  it('closes on Escape from a form field in a card and keeps the draft in the record', async () => {
    const user = userEvent.setup();
    const { controller, center } = setup();
    act(() => {
      controller.show({ id: 'anna', title: 'Anna asks', description: text('Coming tonight?'),
        action: { kind: 'form', label: 'Send', fields: [{ name: 'reply', kind: 'text', label: 'Reply' }], run: vi.fn() } });
    });
    render(<App center={center} />);
    await user.click(bell());
    await user.type(screen.getByRole('textbox', { name: 'Reply' }), 'Ye');
    await user.keyboard('{Escape}');
    expect(center.getSnapshot().open).toBe(false);
    expect(bell()).toHaveFocus();
    await user.click(bell());
    expect(screen.getByRole('textbox', { name: 'Reply' })).toHaveValue('Ye');
  });

  it('closes on Escape from the hook button and from the body, and the page behind does not hear it', () => {
    const { center } = setup();
    const page = vi.fn();
    window.addEventListener('keydown', page);
    try {
      render(<App center={center} />);
      act(() => { center.open(); });
      act(() => bell().focus());
      fireEvent.keyDown(bell(), { key: 'Escape' });
      expect(center.getSnapshot().open).toBe(false);
      expect(bell()).toHaveFocus();

      act(() => { center.open(); });
      act(() => heading().blur());
      expect(document.activeElement).toBe(document.body);
      fireEvent.keyDown(document.body, { key: 'Escape' });
      expect(center.getSnapshot().open).toBe(false);
      // Focus was on the body, so it goes to the hook button.
      expect(bell()).toHaveFocus();
      expect(page).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener('keydown', page);
    }
  });

  it('leaves Escape alone in a field of the page, during an IME composition and while closed', () => {
    const { center } = setup();
    const page = vi.fn();
    render(<><App center={center} /><input aria-label="Search" onKeyDown={(event) => page(event.key)} /></>);
    act(() => { center.open(); });
    fireEvent.keyDown(heading(), { key: 'Escape', isComposing: true });
    fireEvent.keyDown(heading(), { key: 'Escape', keyCode: 229 });
    expect(center.getSnapshot().open).toBe(true);
    const search = screen.getByRole('textbox', { name: 'Search' });
    act(() => search.focus());
    fireEvent.keyDown(search, { key: 'Escape' });
    expect(center.getSnapshot().open).toBe(true);
    expect(page).toHaveBeenCalledWith('Escape');
    // Closed by the app while focus is in the page: focus stays where the person put it.
    act(() => { center.close(); });
    expect(search).toHaveFocus();
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(center.getSnapshot().open).toBe(false);
  });

  it('closes on a primary press outside the panel and the hook button, and the click still reaches the page', async () => {
    const user = userEvent.setup();
    const { controller, center } = setup();
    act(() => { controller.show({ id: 'a', title: 'First', description: text('One') }); });
    const clicked = vi.fn();
    render(<><App center={center} /><button type="button" onClick={clicked}>Page action</button><p>Page text</p></>);
    await user.click(bell());
    // Presses inside the panel, the gaps of the column included, keep it open.
    await user.click(heading());
    await user.click(cards()[0]!);
    await user.click(panel().querySelector('.cloudlet-center-column')!);
    expect(center.getSnapshot().open).toBe(true);
    // A secondary press outside does not close it.
    await user.pointer({ keys: '[MouseRight]', target: screen.getByText('Page text') });
    expect(center.getSnapshot().open).toBe(true);

    await user.click(screen.getByRole('button', { name: 'Page action' }));
    expect(center.getSnapshot().open).toBe(false);
    expect(clicked).toHaveBeenCalledTimes(1);
  });

  it('toggles from the hook button exactly once per click: the press on the button is not a press outside', async () => {
    const user = userEvent.setup();
    const { center } = setup();
    const changes = vi.fn();
    center.subscribe(changes);
    render(<App center={center} />);
    await user.click(bell());
    expect(center.getSnapshot().open).toBe(true);
    await user.click(bell());
    expect(center.getSnapshot().open).toBe(false);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(changes).toHaveBeenCalledTimes(2);
  });

  it('without a hook button gives focus back to what had it before the panel opened, if a person can reach it', () => {
    const { center } = setup();
    const { rerender } = render(<><button type="button">Before</button><NotificationCenter center={center} /></>);
    const before = screen.getByRole('button', { name: 'Before' });
    act(() => before.focus());
    act(() => { center.open(); });
    expect(heading()).toHaveFocus();
    fireEvent.keyDown(heading(), { key: 'Escape' });
    expect(before).toHaveFocus();

    act(() => { center.open(); });
    rerender(<><button type="button" hidden>Before</button><NotificationCenter center={center} /></>);
    act(() => { center.open(); });
    fireEvent.keyDown(heading(), { key: 'Escape' });
    expect(before).not.toHaveFocus();
  });

  it('hands focus from a cleared card to the card that followed it, and to the heading after the last one', async () => {
    const user = userEvent.setup();
    const { controller, center } = setup();
    act(() => {
      controller.show({ id: 'a', title: 'First', description: text('One') });
      controller.show({ id: 'b', title: 'Second', description: text('Two') });
      controller.show({ id: 'c', title: 'Third', description: text('Three') });
    });
    render(<App center={center} />);
    act(() => { center.open(); });
    const clearOf = (index: number) => within(cards()[index]!).getByRole('button', { name: 'Clear notification' });
    act(() => clearOf(1).focus());
    await user.keyboard('{Enter}');
    expect(titles()).toEqual(['Third', 'First']);
    expect(clearOf(1)).toHaveFocus();
    expect(clearOf(1)).toHaveAccessibleDescription('First');
    await user.keyboard('{Enter}');
    expect(titles()).toEqual(['Third']);
    expect(heading()).toHaveFocus();
    // An arrival above leaves focus where it is.
    act(() => clearOf(0).focus());
    act(() => { controller.show({ id: 'd', title: 'Fourth', description: text('Four') }); });
    expect(clearOf(1)).toHaveFocus();
  });

  it('speaks a notification that arrives while it is open, politely and after the card is shown; a closed center is silent', async () => {
    vi.useFakeTimers();
    const { controller, center } = setup();
    act(() => { controller.show({ id: 'old', title: 'Old', description: text('Kept') }); });
    render(<App center={center} />);
    const region = () => document.querySelector('[data-cloudlet-center-announcer]');
    expect(region()).toBeNull();
    act(() => { center.open(); });
    expect(region()).toHaveAttribute('aria-live', 'polite');
    expect(region()).toHaveAttribute('aria-atomic', 'true');
    // Inserted with the panel and again on the next frame, as the Toaster's regions.
    expect(region()!.previousElementSibling).toBe(panel());
    await act(async () => { await vi.advanceTimersByTimeAsync(400); });
    // What was listed when it opened is not spoken.
    expect(region()).toHaveTextContent('');

    act(() => { controller.show({ id: 'new', title: 'New invoice', description: text('Paid') }); });
    expect(region()).toHaveTextContent('');
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    expect(region()).toHaveTextContent('New invoice. Paid');

    act(() => {
      center.add({ id: 'quiet', title: 'Quiet', announcementPriority: 'off' });
      controller.show({ id: 'next', title: 'Second invoice', center: true });
    });
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    expect(region()!.textContent).toBe('Second invoice');

    act(() => { center.close(); });
    expect(region()).toBeNull();
    act(() => { controller.show({ id: 'later', title: 'Later', center: true }); });
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    expect(document.querySelector('[aria-live]')).toBeNull();
    // The closing drawer leaves the document once its spring has settled.
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(document.querySelector('[data-cloudlet-center]')).toBeNull();
    expect(document.body).not.toHaveTextContent('Later');
  });
});

describe('NotificationCenter motion', () => {
  const root = () => document.querySelector<HTMLElement>('[data-cloudlet-center]');
  /** The panel's own CSSOM rules as `selector → declarations`, scope stripped. */
  function rules(): Record<string, string> {
    const sheet = document.querySelector<HTMLStyleElement>('style[data-cloudlet-center-motion]')?.sheet;
    const result: Record<string, string> = {};
    for (const rule of sheet?.cssRules ?? []) {
      const style = rule as CSSStyleRule;
      result[style.selectorText.replace(/^#cloudlet-center-\d+\s*/u, '') || ':root'] = style.style.cssText;
    }
    return result;
  }
  const lead = () => rules()['[data-cloudlet-lag="0"]'] ?? '';
  const offset = () => Number(/translate: (-?[\d.]+)px/u.exec(lead())?.[1] ?? 0);
  const step = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  /** Every spatial write (translate, transform) the panel makes, as `property: value`. */
  function spatialWrites() {
    const writes: string[] = [];
    const setProperty = CSSStyleDeclaration.prototype.setProperty;
    vi.spyOn(CSSStyleDeclaration.prototype, 'setProperty').mockImplementation(function (this: CSSStyleDeclaration, property: string, value: string | null, priority?: string) {
      if (property === 'translate' || property === 'transform') writes.push(`${property}: ${value}`);
      return setProperty.call(this, property, value, priority);
    });
    return writes;
  }
  function stubReducedMotion(matches: boolean) {
    const listeners = new Set<() => void>();
    const view = document.defaultView!;
    const query = (media: string) => ({
      media, get matches() { return media.includes('prefers-reduced-motion') ? state.matches : false; },
      addEventListener: (_type: string, listener: () => void) => listeners.add(listener),
      removeEventListener: (_type: string, listener: () => void) => listeners.delete(listener),
    });
    const state = { matches };
    Object.defineProperty(view, 'matchMedia', { configurable: true, writable: true, value: query });
    return { set(next: boolean) { state.matches = next; listeners.forEach((listener) => listener()); }, restore() { delete (view as { matchMedia?: unknown }).matchMedia; } };
  }

  beforeEach(() => { vi.useFakeTimers({ toFake: ['performance', 'requestAnimationFrame', 'cancelAnimationFrame', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] }); });

  it('slides the drawer in from its edge on the position spring, the cards trailing, and writes only CSSOM rules', async () => {
    const { controller, center } = setup();
    act(() => {
      controller.show({ id: 'a', title: 'First', description: text('One') });
      controller.show({ id: 'b', title: 'Second', description: text('Two') });
    });
    render(<App center={center} nonce="abc" />);
    act(() => { center.open(); });
    expect(document.querySelector('style[data-cloudlet-center-motion]')).toHaveAttribute('nonce', 'abc');
    // Closed on the first frame: 352 px of column (the stubbed box) plus the travel, at the right.
    expect(offset()).toBe(408);
    await step(48);
    const first = offset();
    expect(first).toBeGreaterThan(0);
    expect(first).toBeLessThan(408);
    // The second card trails the first by 12 % of the way.
    expect(Number(/translate: (-?[\d.]+)px/u.exec(rules()['[data-cloudlet-lag="1"]']!)?.[1])).toBeCloseTo(first * 1.12, 1);
    expect(cards().map((card) => card.getAttribute('data-cloudlet-lag'))).toEqual(['0', '1']);
    await step(1000);
    expect(lead()).toBe('');
    expect(root()!.querySelectorAll('[style]')).toHaveLength(0);
    expect(root()).not.toHaveAttribute('style');
  });

  it('turns back without a jerk when the button is pressed again mid-way, and leaves the document only once closed', async () => {
    const { controller, center } = setup();
    act(() => { controller.show({ id: 'a', title: 'First', description: text('One') }); });
    render(<App center={center} />);
    act(() => { center.open(); });
    await step(1000);
    fireEvent.click(bell());
    expect(center.getSnapshot().open).toBe(false);
    // Closing: still in the document, inert and hidden from assistive technology, listening to nothing.
    expect(root()).toHaveAttribute('inert');
    expect(root()).toHaveAttribute('aria-hidden', 'true');
    expect(screen.queryByRole('dialog')).toBeNull();
    await step(48);
    const midway = offset();
    expect(midway).toBeGreaterThan(0);
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(center.getSnapshot().open).toBe(false);
    fireEvent.click(bell());
    expect(center.getSnapshot().open).toBe(true);
    expect(root()).not.toHaveAttribute('inert');
    // From where it is: the turn samples the same curve, no jump back to open or to closed.
    const path = [midway, offset()];
    for (let frame = 0; frame < 30; frame++) { await step(16); path.push(offset()); }
    // The closing speed carries it a little further out before it turns, then it comes in for good.
    const turn = path.indexOf(Math.max(...path));
    expect(turn).toBeGreaterThan(0);
    for (let index = 1; index < path.length; index++) {
      if (index <= turn) expect(path[index]).toBeGreaterThanOrEqual(path[index - 1]!);
      else expect(path[index]).toBeLessThanOrEqual(path[index - 1]!);
      expect(Math.abs(path[index]! - path[index - 1]!)).toBeLessThan(40);
    }
    await step(1000);
    expect(offset()).toBe(0);
    fireEvent.click(bell());
    await step(1000);
    expect(root()).toBeNull();
  });

  it('places a center already open at the first client render without motion', () => {
    const { center } = setup();
    act(() => { center.open(); });
    render(<App center={center} />);
    expect(lead()).toBe('');
    expect(rules()['> .cloudlet-center-backdrop > *'] ?? '').toBe('');
  });

  it('grows an arriving card in at the top and lets a cleared one leave as an inert copy while the others move up', async () => {
    const { controller, center } = setup();
    act(() => {
      controller.show({ id: 'a', title: 'First', description: text('One') });
      controller.show({ id: 'b', title: 'Second', description: text('Two') });
    });
    render(<App center={center} />);
    act(() => { center.open(); });
    await step(1000);
    act(() => { controller.show({ id: 'c', title: 'Third', description: text('Three') }); });
    const key = cards()[0]!.getAttribute('data-cloudlet-motion-key');
    const arriving = rules()[`[data-cloudlet-motion-key="${key}"]`];
    expect(arriving).toContain('scale(0.25)');
    expect(arriving).toContain('opacity: 0');
    await step(1000);
    expect(rules()[`[data-cloudlet-motion-key="${key}"]`]).toBe('');

    fireEvent.click(within(cards()[1]!).getByRole('button', { name: 'Clear notification' }));
    expect(titles()).toEqual(['Third', 'First']);
    const exits = root()!.querySelector('.cloudlet-center-exits')!;
    expect(exits).toHaveAttribute('aria-hidden', 'true');
    const copy = exits.firstElementChild!;
    expect(copy).toHaveAttribute('inert');
    expect(copy).toHaveTextContent('Second');
    expect(copy.querySelectorAll('[id], [role], [tabindex], [aria-describedby], [aria-label]')).toHaveLength(0);
    await step(1000);
    expect(exits.children).toHaveLength(0);
  });

  it.each([
    ['the prop', () => ({ reducedMotion: true }), () => {}],
    ['an ancestor\'s data-reduced-motion', () => { document.body.setAttribute('data-reduced-motion', ''); return {}; }, () => document.body.removeAttribute('data-reduced-motion')],
    ['the system', () => { stubbed = stubReducedMotion(true); return {}; }, () => stubbed?.restore()],
  ] as const)('under reduced motion from %s opens and closes without moving, fading the panel, with the same list', async (_name, arrange, restore) => {
    const props = arrange();
    try {
      const writes = spatialWrites();
      const { controller, center } = setup();
      act(() => {
        controller.show({ id: 'a', title: 'First', description: text('One') });
        controller.show({ id: 'b', title: 'Second', description: text('Two') });
      });
      render(<App center={center} {...props} />);
      act(() => { center.open(); });
      expect(root()).toHaveAttribute('data-reduced-motion', 'true');
      // The column fades, never the root (whose opacity would cut a blur behind it off from the page).
      expect(rules()['> .cloudlet-center-column']).toContain('opacity: 0');
      expect(rules()[':root']).not.toContain('opacity');
      expect(titles()).toEqual(['Second', 'First']);
      await step(100);
      expect(rules()['> .cloudlet-center-column']).not.toContain('opacity');
      act(() => { controller.show({ id: 'c', title: 'Third', description: text('Three') }); });
      await step(100);
      fireEvent.click(within(cards()[1]!).getByRole('button', { name: 'Clear notification' }));
      await step(100);
      expect(titles()).toEqual(['Third', 'First']);
      fireEvent.click(bell());
      await step(40);
      expect(root()).not.toBeNull();
      expect(rules()['> .cloudlet-center-column']).toMatch(/opacity: 0\.\d/u);
      expect(rules()[':root']).not.toContain('opacity');
      await step(100);
      expect(root()).toBeNull();
      expect(writes.filter((write) => !/: (none)?$/u.test(write))).toEqual([]);
    } finally {
      restore();
    }
  });

  it('under reduced motion fades the column and each layer of the backdrop together, never the root', async () => {
    const opacities: [CSSStyleDeclaration, string][] = [];
    const setProperty = CSSStyleDeclaration.prototype.setProperty;
    vi.spyOn(CSSStyleDeclaration.prototype, 'setProperty').mockImplementation(function (this: CSSStyleDeclaration, property: string, value: string | null, priority?: string) {
      if (property === 'opacity') opacities.push([this, String(value)]);
      return setProperty.call(this, property, value, priority);
    });
    const { controller, center } = setup();
    act(() => { controller.show({ id: 'a', title: 'First', description: text('One') }); });
    render(<App center={center} reducedMotion />);
    act(() => { center.open(); });
    const column = () => rules()['> .cloudlet-center-column'] ?? '';
    const layers = () => rules()['> .cloudlet-center-backdrop > *'] ?? '';
    const value = (rule: string) => Number(/opacity: ([\d.]+)/u.exec(rule)?.[1] ?? 1);
    expect(value(column())).toBe(0);
    expect(value(layers())).toBe(0);
    expect(layers()).toContain('visibility: hidden');
    await step(32);
    expect(value(column())).toBeGreaterThan(0);
    expect(value(column())).toBeLessThan(1);
    expect(value(layers())).toBe(value(column()));
    expect(layers()).not.toContain('visibility');
    await step(100);
    expect(column()).toBe('');
    expect(layers()).toBe('');
    act(() => { center.close(); });
    await step(32);
    expect(value(column())).toBeGreaterThan(0);
    expect(value(column())).toBeLessThan(1);
    expect(value(layers())).toBe(value(column()));
    await step(100);
    expect(root()).toBeNull();
    // Not once on the root (its own rule) nor on any element's inline style.
    expect(opacities.filter(([style]) => /^#[\w-]+$/u.test((style.parentRule as CSSStyleRule | null)?.selectorText.trim() ?? ''))).toEqual([]);
    expect(opacities.filter(([style]) => !style.parentRule)).toEqual([]);
  });

  it('turns calm on the fly when the system preference changes', async () => {
    const system = stubReducedMotion(false);
    try {
      const { controller, center } = setup();
      act(() => { controller.show({ id: 'a', title: 'First', description: text('One') }); });
      render(<App center={center} />);
      act(() => { center.open(); });
      await step(48);
      expect(offset()).toBeGreaterThan(0);
      expect(root()).toHaveAttribute('data-reduced-motion', 'false');
      act(() => system.set(true));
      expect(root()).toHaveAttribute('data-reduced-motion', 'true');
      expect(offset()).toBe(0);
    } finally {
      system.restore();
    }
  });
});
let stubbed: { restore(): void } | undefined;

describe('NotificationCenter gestures', () => {
  const root = () => document.querySelector<HTMLElement>('[data-cloudlet-center]');
  const heading = () => root()!.querySelector<HTMLElement>('.cloudlet-center-heading')!;
  function rules(): Record<string, string> {
    const sheet = document.querySelector<HTMLStyleElement>('style[data-cloudlet-center-motion]')?.sheet;
    const result: Record<string, string> = {};
    for (const rule of sheet?.cssRules ?? []) {
      const style = rule as CSSStyleRule;
      result[style.selectorText.replace(/^#cloudlet-center-\d+\s*/u, '') || ':root'] = style.style.cssText;
    }
    return result;
  }
  /** The drawer's lead card offset (px, signed: + towards the right). */
  const offset = () => Number(/translate: (-?[\d.]+)px/u.exec(rules()['[data-cloudlet-lag="0"]'] ?? '')?.[1] ?? 0);
  const keyOf = (card: Element) => card.getAttribute('data-cloudlet-motion-key')!;
  const cardRule = (key: string) => rules()[`[data-cloudlet-motion-key="${key}"]`] ?? '';
  /** The sideways offset a card's rule writes (0 without one). */
  const cardX = (key: string) => Number(/translate\((-?[\d.]+)px/u.exec(cardRule(key))?.[1] ?? 0);
  const step = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  let stamp = 0;
  /** One trackpad wheel event, `gap` ms (16) after the previous one. Fingers moving right send negative deltaX. */
  function wheel(target: Element, deltaX: number, deltaY = 0, gap = 16) {
    const event = new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaX, deltaY });
    Object.defineProperty(event, 'timeStamp', { value: stamp += gap });
    act(() => { target.dispatchEvent(event); });
    return event;
  }
  const stream = (target: Element, deltaX: number, count: number) => Array.from({ length: count }, () => wheel(target, deltaX));
  /** Pointer events as jsdom lacks PointerEvent: pointerId, isPrimary and timeStamp on a MouseEvent. */
  function pointer(type: string, target: EventTarget, x: number, at = (stamp += 16)) {
    const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: 0, button: 0, detail: 1 });
    Object.defineProperties(event, { pointerId: { value: 1 }, isPrimary: { value: true }, timeStamp: { value: at } });
    act(() => { target.dispatchEvent(event); });
    return event;
  }
  const captures = new Set<number>();
  function opened(props: Omit<NotificationCenterProps, 'center'> = {}) {
    const { controller, center, events } = setup();
    act(() => {
      controller.show({ id: 'a', title: 'First', description: text('One') });
      controller.show({ id: 'b', title: 'Second', description: text('Two') });
    });
    render(<App center={center} {...props} />);
    act(() => { center.open(); });
    return { controller, center, events };
  }

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['performance', 'requestAnimationFrame', 'cancelAnimationFrame', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
    captures.clear();
    // jsdom has no pointer capture.
    HTMLElement.prototype.setPointerCapture = (id: number) => { captures.add(id); };
    HTMLElement.prototype.hasPointerCapture = (id: number) => captures.has(id);
    HTMLElement.prototype.releasePointerCapture = (id: number) => { captures.delete(id); };
  });
  afterEach(() => {
    const prototype = HTMLElement.prototype as Partial<HTMLElement>;
    delete prototype.setPointerCapture;
    delete prototype.hasPointerCapture;
    delete prototype.releasePointerCapture;
  });

  it('drags the drawer towards its edge with two fingers: short of the threshold it springs back, past it it closes', async () => {
    const { center } = opened();
    await step(1000);
    // Slow travel (3 px per frame): the first 8 px decide the axis, then the drawer follows the fingers.
    const slow = stream(heading(), -3, 12);
    expect(slow.every((event) => event.defaultPrevented)).toBe(true);
    expect(offset()).toBe(36);
    expect(root()).toHaveAttribute('data-dragging', 'x');
    // The backdrop pales under the fingers by the same position (408 px is the whole way).
    const layers = () => rules()['> .cloudlet-center-backdrop > *'] ?? '';
    expect(Number(/opacity: ([\d.]+)/u.exec(layers())?.[1])).toBeCloseTo(1 - 36 / 408, 2);
    // Let go (the stream goes idle): back open on the position spring, the backdrop with it.
    await step(160);
    expect(root()).not.toHaveAttribute('data-dragging');
    await step(32);
    expect(Number(/opacity: ([\d.]+)/u.exec(layers())?.[1] ?? 1)).toBeGreaterThan(1 - 36 / 408);
    await step(1000);
    expect(offset()).toBe(0);
    expect(layers()).toBe('');
    expect(center.getSnapshot().open).toBe(true);

    // Past 30 % of the column (352 px) the drawer closes as the person, while the fingers still move.
    stream(heading(), -3, 35);
    expect(center.getSnapshot().open).toBe(true);
    wheel(heading(), -3);
    expect(center.getSnapshot().open).toBe(false);
    expect(root()).toHaveAttribute('inert');
    // The momentum that follows is swallowed, now over the page under the inert panel too, and opens nothing.
    expect([wheel(heading(), -3), wheel(document.body, -2), wheel(document.body, -1)].every((event) => event.defaultPrevented)).toBe(true);
    await step(48);
    expect(offset()).toBeGreaterThan(108);
    await step(1000);
    expect(root()).toBeNull();
    expect(center.getSnapshot().open).toBe(false);
    // Once that stream is over, the page's own wheel events are its own again.
    expect(wheel(document.body, -30).defaultPrevented).toBe(false);
  });

  it('springs back from a short swipe whose events came in a burst without flying past where a swipe would close', async () => {
    const { center } = opened();
    await step(1000);
    // Four events a hundredth of a millisecond apart (a stream delivered at once, as after a stall
    // or over a remote connection): 20 px, short of the 24 px a flick needs, at a speed no finger has.
    for (let index = 0; index < 4; index++) wheel(heading(), -5, 0, 0.01);
    expect(offset()).toBe(20);
    const card = cards()[0]!;
    const key = keyOf(card);
    let furthest = 0;
    for (let frame = 0; frame < 75; frame++) {
      await step(16);
      furthest = Math.max(furthest, offset());
    }
    expect(center.getSnapshot().open).toBe(true);
    expect(offset()).toBe(0);
    // The return keeps well short of the 30 % threshold (122 px of the 408 px way).
    expect(furthest).toBeLessThan(122);

    // A card's short burst away from the edge springs back the same way.
    for (let index = 0; index < 4; index++) wheel(within(card).getByText('Two'), 5, 0, 0.01);
    expect(cardX(key)).toBe(-20);
    let farthest = 0;
    for (let frame = 0; frame < 75; frame++) {
      await step(16);
      farthest = Math.max(farthest, Math.abs(cardX(key)));
    }
    expect(titles()).toEqual(['Second', 'First']);
    expect(cardX(key)).toBe(0);
    expect(farthest).toBeLessThan(0.3 * 392);
  });

  it('clears a card swiped away from the edge: it follows and fades, then flies on while the others move up', async () => {
    const { center, events } = opened();
    await step(1000);
    const [second, first] = cards();
    const key = keyOf(second!);
    const body = within(second!).getByText('Two');
    stream(body, 3, 12);
    expect(cardX(key)).toBe(-36);
    expect(cardRule(key)).toMatch(/opacity: 0\.8\d/u);
    expect(offset()).toBe(0);
    await step(160);
    await step(1000);
    expect(cardRule(key)).toBe('');
    expect(titles()).toEqual(['Second', 'First']);

    // Past 30 % of the card's width it is cleared as the person, with reason swipe.
    stream(body, 3, 36);
    expect(titles()).toEqual(['First']);
    expect(events).toContainEqual(expect.objectContaining({ type: 'closed', reason: 'swipe', source: 'user' }));
    expect(center.getSnapshot().open).toBe(true);
    const copy = root()!.querySelector('.cloudlet-center-exits')!.firstElementChild!;
    expect(copy).toHaveTextContent('Second');
    const copyKey = keyOf(copy);
    const release = cardX(copyKey);
    expect(release).toBe(-108);
    expect(cardX(keyOf(first!))).toBe(0);
    await step(48);
    // The copy keeps flying away from the edge from where it was let go.
    expect(cardX(copyKey)).toBeLessThan(release);
    // The rest of the stream is swallowed: the card that moved under the fingers stays.
    expect(stream(within(cards()[0]!).getByText('One'), 3, 10).every((event) => event.defaultPrevented)).toBe(true);
    expect(titles()).toEqual(['First']);
    expect(cardX(keyOf(cards()[0]!))).toBe(0);
    await step(1000);
    expect(root()!.querySelector('.cloudlet-center-exits')!.children).toHaveLength(0);
  });

  it('moves nothing away from the edge outside a card, yet keeps sideways streams from the browser; vertical scrolling stays native', async () => {
    const { center } = opened();
    await step(1000);
    expect(stream(heading(), 3, 12).every((event) => event.defaultPrevented)).toBe(true);
    expect(offset()).toBe(0);
    expect(cards().map((card) => cardRule(keyOf(card)))).toEqual(['', '']);
    await step(200);
    // A vertical stream over the list scrolls it; its events go on to the browser.
    const body = within(cards()[0]!).getByText('Two');
    expect([wheel(body, 0, 40), wheel(body, 0, 40), wheel(body, 1, 40)].map((event) => event.defaultPrevented)).toEqual([false, false, false]);
    expect(offset()).toBe(0);
    await step(200);
    // The page outside the panel is not the center's.
    expect([wheel(document.body, -40), wheel(document.body, -40)].map((event) => event.defaultPrevented)).toEqual([false, false]);
    expect(center.getSnapshot().open).toBe(true);
  });

  it('follows a finger: the drawer towards the edge, a card away from it; buttons start nothing and the click after a drag is suppressed', async () => {
    const { center, events } = opened();
    await step(1000);
    pointer('pointerdown', heading(), 100);
    expect(pointer('pointermove', heading(), 106).defaultPrevented).toBe(false);
    expect(pointer('pointermove', heading(), 160, stamp += 300).defaultPrevented).toBe(true);
    expect(captures.has(1)).toBe(true);
    expect(offset()).toBe(60);
    pointer('pointerup', heading(), 160, stamp += 200);
    expect(captures.size).toBe(0);
    const click = new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 });
    act(() => { heading().dispatchEvent(click); });
    expect(click.defaultPrevented).toBe(true);
    await step(1000);
    expect(offset()).toBe(0);
    expect(center.getSnapshot().open).toBe(true);

    // The clear button (any control) starts no swipe.
    const clear = within(cards()[0]!).getByRole('button', { name: 'Clear notification' });
    pointer('pointerdown', clear, 300);
    pointer('pointermove', clear, 200);
    pointer('pointerup', clear, 200);
    expect(cards().map((card) => cardX(keyOf(card)))).toEqual([0, 0]);
    expect(titles()).toEqual(['Second', 'First']);

    // A card dragged away from the edge past the threshold is cleared.
    const body = within(cards()[0]!).getByText('Two');
    pointer('pointerdown', body, 300);
    pointer('pointermove', body, 280, stamp += 200);
    pointer('pointermove', body, 180, stamp += 200);
    expect(cardX(keyOf(cards()[0]!))).toBe(-120);
    pointer('pointerup', body, 180, stamp += 200);
    expect(titles()).toEqual(['First']);
    expect(events).toContainEqual(expect.objectContaining({ type: 'closed', reason: 'swipe', source: 'user' }));

    // A flick towards the edge closes the drawer, which goes on with the finger's speed.
    pointer('pointerdown', heading(), 100);
    pointer('pointermove', heading(), 130);
    pointer('pointermove', heading(), 180);
    pointer('pointerup', heading(), 180);
    expect(center.getSnapshot().open).toBe(false);
    await step(16);
    expect(offset()).toBeGreaterThan(80);
  });

  it('lets go of nothing when the center closes under a finger', async () => {
    const { center } = opened();
    await step(1000);
    pointer('pointerdown', heading(), 100);
    pointer('pointermove', heading(), 140, stamp += 300);
    expect(offset()).toBe(40);
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(center.getSnapshot().open).toBe(false);
    expect(captures.size).toBe(0);
    pointer('pointermove', heading(), 100, stamp += 300);
    pointer('pointerup', heading(), 100, stamp += 300);
    await step(1000);
    expect(center.getSnapshot().open).toBe(false);
    expect(root()).toBeNull();
  });

  it('counts directions from the physical edge: side="left" in RTL closes leftwards and clears rightwards', async () => {
    const { center, events } = opened({ side: 'left', dir: 'rtl' });
    await step(1000);
    // Away from the left edge (fingers moving right) on a card: the card follows and is cleared.
    const body = within(cards()[0]!).getByText('Two');
    const key = keyOf(cards()[0]!);
    stream(body, -3, 12);
    expect(cardX(key)).toBe(36);
    stream(body, -3, 24);
    expect(titles()).toEqual(['First']);
    expect(events).toContainEqual(expect.objectContaining({ type: 'closed', reason: 'swipe', source: 'user' }));
    await step(1000);
    // Towards the left edge (fingers moving left) anywhere: the drawer follows and closes.
    stream(heading(), 3, 12);
    expect(offset()).toBe(-36);
    expect(center.getSnapshot().open).toBe(true);
    stream(heading(), 3, 24);
    expect(center.getSnapshot().open).toBe(false);
  });

  it('turns the swipes off under reduced motion; the buttons stay', async () => {
    const { center } = opened({ reducedMotion: true });
    await step(200);
    expect(stream(heading(), -3, 40).every((event) => event.defaultPrevented)).toBe(true);
    expect(center.getSnapshot().open).toBe(true);
    await step(200);
    const body = within(cards()[0]!).getByText('Two');
    stream(body, 3, 40);
    pointer('pointerdown', body, 300);
    pointer('pointermove', body, 100);
    pointer('pointerup', body, 100);
    expect(titles()).toEqual(['Second', 'First']);
    expect(Object.values(rules()).filter((rule) => /translate/u.test(rule))).toEqual([]);
    fireEvent.click(within(cards()[0]!).getByRole('button', { name: 'Clear notification' }));
    expect(titles()).toEqual(['First']);
    fireEvent.click(within(panel()).getByRole('button', { name: 'Close notifications' }));
    expect(center.getSnapshot().open).toBe(false);
  });
});
