import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { hydrateRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { StrictMode, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NotificationCenter, useNotificationCenter } from '@cloudlet/toast/center';
import type { NotificationCenterProps, NotificationItem } from '@cloudlet/toast/center';
import { bell, cards, createCenterHarness, panel, rules, titles, type HarnessProps } from '../support/center-harness.js';

const containers: Element[] = [];
const two = (): NotificationItem[] => [
  { id: 'a', title: 'First', description: 'One', time: Date.now() - 2 },
  { id: 'b', title: 'Second', description: 'Two', time: Date.now() - 1 },
];

beforeEach(() => vi.spyOn(document, 'hasFocus').mockReturnValue(true));
afterEach(() => {
  cleanup();
  containers.splice(0).forEach((element) => element.remove());
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('NotificationCenter and useNotificationCenter', () => {
  it('opens and closes with the hook button, which names the panel it controls while it is open', async () => {
    const user = userEvent.setup();
    const changes = vi.fn();
    const { App, isOpen } = createCenterHarness();
    render(<App options={{ onOpenChange: changes }} />);
    expect(bell()).toHaveAttribute('aria-expanded', 'false');
    expect(bell()).toHaveAttribute('aria-haspopup', 'dialog');
    expect(bell()).not.toHaveAttribute('aria-controls');
    expect(screen.queryByRole('dialog')).toBeNull();

    await user.click(bell());
    expect(isOpen()).toBe(true);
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
    expect(isOpen()).toBe(false);
    expect(screen.queryByRole('dialog')).toBeNull();
    await user.click(bell());
    await user.click(bell());
    expect(screen.queryByRole('dialog')).toBeNull();
    // Each change once: the press on the button is not a press outside too.
    expect(changes.mock.calls).toEqual([[true], [false], [true], [false]]);
  });

  it('lists the app\'s notifications newest first, each a heading with a hidden word for its kind', () => {
    const now = Date.now();
    const { App, open } = createCenterHarness([
      { id: 'older', title: 'Older', description: 'First', time: now - 1000 },
      { id: 'backend', title: 'From backend', description: 'An hour old', time: new Date(now - 60 * 60 * 1000) },
      { id: 'newer', title: 'Upload failed', kind: 'error', description: 'No connection', time: now },
    ]);
    render(<App />);
    open();
    expect(titles()).toEqual(['Upload failed', 'Older', 'From backend']);
    const [first] = cards();
    expect(first).toHaveAttribute('data-kind', 'error');
    expect(first!.querySelector('.cloudlet-live')).toHaveTextContent('Error');
    expect(first!.querySelector('.cloudlet-icon')).toHaveAttribute('data-kind', 'error');
    expect(within(first!).getByText('No connection')).toBeInTheDocument();
    expect(within(first!).getByRole('heading', { level: 3 })).toHaveClass('cloudlet-title');
    expect(cards()[2]!.querySelector('time')).toHaveTextContent('1h');
    // A card without a known kind or an icon has none, and says no kind.
    expect(cards()[1]!.querySelector('.cloudlet-icon')).toBeNull();
    expect(cards()[1]).toHaveAttribute('data-icon', 'none');
    expect(cards()[1]!.querySelector('.cloudlet-live')).toBeNull();
  });

  it('leaves out an item without a string id and the later of two with one id; keeps the array order for equal times', () => {
    const { App, open } = createCenterHarness([
      { id: 'x', title: 'X first', time: 5 },
      { id: 'y', title: 'Y', time: 5 },
      { id: 'x', title: 'X again', time: 9 },
      { title: 'No id', time: 9 } as unknown as NotificationItem,
    ]);
    render(<App />);
    open();
    expect(titles()).toEqual(['X first', 'Y']);
  });

  it('opens empty with the header and a muted line', () => {
    const { App, open } = createCenterHarness();
    render(<App />);
    open();
    expect(within(panel()).getByText('No notifications')).toHaveClass('cloudlet-center-empty');
    expect(within(panel()).queryByRole('list')).toBeNull();
  });

  it('sits at the right edge by default and at the left with side="left", with the theme and direction it is given', () => {
    const { App, open } = createCenterHarness(two());
    const { rerender } = render(<App />);
    open();
    expect(panel()).toHaveAttribute('data-side', 'right');
    expect(panel()).toHaveAttribute('data-theme', 'system');
    expect(panel()).toHaveClass('cloudlet-host', 'cloudlet-center');
    rerender(<App side="left" theme="dark" dir="rtl" classNames={{ center: 'app-center', card: 'app-card' }} />);
    expect(panel()).toHaveAttribute('data-side', 'left');
    expect(panel()).toHaveAttribute('data-theme', 'dark');
    expect(panel()).toHaveAttribute('data-resolved-theme', 'dark');
    expect(panel()).toHaveAttribute('dir', 'rtl');
    expect(panel()).toHaveClass('cloudlet-center', 'app-center');
    expect(cards()[0]).toHaveClass('cloudlet-card', 'app-card');
    expect(document.querySelectorAll('[style]')).toHaveLength(0);
  });

  it('calls onAction with the notification and the action; the card stays until the app removes it', async () => {
    const user = userEvent.setup();
    const { App, open, calls, remove } = createCenterHarness([
      { id: 'invite', title: 'Anna invites you', time: 1, actions: [{ id: 'accept', label: 'Accept' }, { id: 'decline', label: 'Decline' }] },
    ]);
    render(<App />);
    open();
    const accept = screen.getByRole('button', { name: 'Accept' });
    expect(accept).toHaveClass('cloudlet-action', 'cloudlet-primary');
    expect(screen.getByRole('button', { name: 'Decline' })).not.toHaveClass('cloudlet-primary');
    await user.click(accept);
    await user.click(screen.getByRole('button', { name: 'Decline' }));
    expect(calls.action).toEqual([['invite', 'accept'], ['invite', 'decline']]);
    expect(titles()).toEqual(['Anna invites you']);
    remove('invite');
    expect(titles()).toEqual([]);
  });

  it('marks unread notifications with a dot and a hidden word, and reports them read once per opening', () => {
    const now = Date.now();
    const { App, open, close, calls, add } = createCenterHarness([
      { id: 'a', title: 'Seen', time: now - 2, read: true },
      { id: 'b', title: 'Fresh', time: now - 1, read: false },
    ], true);
    render(<App />);
    expect(bell()).toHaveTextContent('Bell 1');
    expect(calls.read).toEqual([]);
    open();
    const fresh = cards()[0]!;
    expect(fresh).toHaveAttribute('data-read', 'false');
    expect(fresh.querySelector('.cloudlet-center-unread')).toHaveAttribute('aria-hidden', 'true');
    expect(within(fresh).getByText('Unread')).toHaveClass('cloudlet-live');
    expect(cards()[1]).not.toHaveAttribute('data-read');
    expect(calls.read).toEqual([['b']]);
    // The app kept it unread: not asked again while open, but an arrival is.
    add({ id: 'c', title: 'Arrived', read: false });
    expect(calls.read).toEqual([['b'], ['c']]);
    close();
    open();
    // Asked again at the next opening, newest first.
    expect(calls.read).toEqual([['b'], ['c'], ['c', 'b']]);
  });

  it('marks them read in the app\'s list, so the bell\'s count falls', () => {
    const { App, open } = createCenterHarness([{ id: 'b', title: 'Fresh', time: 1, read: false }]);
    render(<App />);
    expect(bell()).toHaveTextContent('Bell 1');
    open();
    expect(bell()).toHaveTextContent('Bell 0');
    expect(cards()[0]).not.toHaveAttribute('data-read');
  });

  it('clears one card with the button in place of its time through onDismiss', async () => {
    const user = userEvent.setup();
    const { App, open, calls } = createCenterHarness(two());
    render(<App />);
    open();
    const clear = within(cards()[0]!).getByRole('button', { name: 'Clear notification' });
    expect(clear).toHaveAccessibleDescription('Second');
    expect(within(cards()[0]!).getByText('now').tagName).toBe('TIME');
    await user.click(clear);
    expect(calls.dismiss).toEqual(['b']);
    expect(titles()).toEqual(['First']);
    // The second click of a double click lands on the card that moved into place and does not clear it.
    fireEvent.click(within(cards()[0]!).getByRole('button', { name: 'Clear notification' }), { detail: 2 });
    expect(titles()).toEqual(['First']);
    await user.click(within(cards()[0]!).getByRole('button', { name: 'Clear notification' }));
    expect(titles()).toEqual([]);
    expect(calls.dismiss).toEqual(['b', 'a']);
  });

  it('asks onClear for one id without onDismiss, and has no clear buttons without either', () => {
    const onClear = vi.fn();
    const { App, open } = createCenterHarness(two(), true);
    const { rerender } = render(<App onDismiss={undefined} onClear={onClear} />);
    open();
    fireEvent.click(within(cards()[0]!).getByRole('button', { name: 'Clear notification' }));
    expect(onClear).toHaveBeenCalledWith(['b']);
    rerender(<App onDismiss={undefined} onClear={undefined} />);
    expect(within(panel()).queryByRole('button', { name: /^Clear/u })).toBeNull();
  });

  it('puts a notification that arrives while the center is open at the top of the list', () => {
    const { App, open, add } = createCenterHarness([{ id: 'old', title: 'Old', time: Date.now() - 1 }]);
    render(<App />);
    open();
    add({ id: 'new', title: 'New invoice', description: 'Paid' });
    expect(titles()).toEqual(['New invoice', 'Old']);
  });

  it('draws a card through renderNotification from the default parts, keeping its frame', () => {
    const render$ = vi.fn((item: NotificationItem, parts: Parameters<NonNullable<NotificationCenterProps['renderNotification']>>[1]) =>
      <div className="app-card">{parts.title}<span>{String((item.data as { from: string }).from)}</span>{parts.time}{parts.actions}
        <button type="button" onClick={parts.dismiss}>Archive</button><button type="button" onClick={() => parts.action('open')}>Go</button></div>);
    const { App, open, calls } = createCenterHarness([
      { id: 'mail', title: 'Mail', description: 'Hi', kind: 'info', time: 1, data: { from: 'Ann' }, actions: [{ id: 'reply', label: 'Reply' }] },
    ]);
    render(<App renderNotification={render$} />);
    open();
    const card = cards()[0]!;
    expect(card).toHaveClass('cloudlet-card');
    expect(card.querySelector('.app-card')).not.toBeNull();
    expect(within(card).getByRole('heading', { level: 3, name: 'Mail' })).toBeInTheDocument();
    expect(within(card).getByText('Ann')).toBeInTheDocument();
    // The description was left out by the app; the parts it placed work.
    expect(within(card).queryByText('Hi')).toBeNull();
    const parts = render$.mock.calls[0]![1];
    expect(parts.titleId).toBe(within(card).getByRole('heading', { level: 3 }).id);
    expect(parts.icon).not.toBeNull();
    fireEvent.click(within(card).getByRole('button', { name: 'Reply' }));
    fireEvent.click(within(card).getByRole('button', { name: 'Go' }));
    expect(calls.action).toEqual([['mail', 'reply'], ['mail', 'open']]);
    fireEvent.click(within(card).getByRole('button', { name: 'Archive' }));
    expect(calls.dismiss).toEqual(['mail']);
  });

  it('formats times: now, minutes, hours, days, then a date; a custom formatter wins and a broken one falls back', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-30T12:00:00Z'));
    const now = Date.now();
    const { App, open } = createCenterHarness((
      [['m', 2 * 60_000], ['h', 3 * 3_600_000], ['d', 2 * 86_400_000], ['date', 9 * 86_400_000]] as const
    ).map(([id, age]) => ({ id, title: id, time: now - age })));
    document.documentElement.lang = 'en-US';
    const { rerender } = render(<App />);
    open();
    const times = () => [...panel().querySelectorAll('time')].map((element) => element.textContent);
    expect(times()).toEqual(['2m', '3h', '2d', 'Nov 21']);
    expect(panel().querySelector('time')).toHaveAttribute('datetime', new Date(now - 2 * 60_000).toISOString());
    rerender(<App labels={{ time: (time, at) => `${Math.round((at - time) / 60_000)} min` }} />);
    expect(times()[0]).toBe('2 min');
    const broken = () => { throw new Error('broken'); };
    rerender(<App labels={{ time: broken }} />);
    expect(times()).toEqual(['2m', '3h', '2d', 'Nov 21']);
    document.documentElement.lang = '';
  });

  it('renders nothing of the panel on the server, even open, and hydrates without a mismatch', async () => {
    const { App } = createCenterHarness([{ id: 'mail', title: 'Mail', description: 'From Ann', time: 1 }]);
    const html = renderToString(<App options={{ defaultOpen: true }} />);
    expect(html).not.toContain('role="dialog"');
    expect(html).not.toContain('cloudlet-host');
    // The button already says the center is open and names the panel the client will draw.
    expect(html).toMatch(/aria-expanded="true" aria-controls="cloudlet-center-[\w-]+"/u);

    const errors = vi.spyOn(console, 'error');
    const container = document.createElement('div');
    containers.push(container);
    container.innerHTML = html;
    document.body.append(container);
    const recoverable = vi.fn();
    const root = await act(async () => hydrateRoot(container, <App options={{ defaultOpen: true }} />, { onRecoverableError: recoverable }));
    expect(recoverable).not.toHaveBeenCalled();
    expect(errors).not.toHaveBeenCalled();
    expect(panel()).toBeInTheDocument();
    expect(titles()).toEqual(['Mail']);
    expect(bell()).toHaveAttribute('aria-controls', panel().id);
    act(() => root.unmount());
  });
});

describe('controlled open', () => {
  it('follows the hook\'s open prop and asks onOpenChange; it stays as the app says', async () => {
    const user = userEvent.setup();
    const changes = vi.fn();
    const { App } = createCenterHarness(two());
    const { rerender } = render(<App options={{ open: false, onOpenChange: changes }} />);
    await user.click(bell());
    expect(changes).toHaveBeenCalledWith(true);
    // The app said no: still closed.
    expect(screen.queryByRole('dialog')).toBeNull();
    rerender(<App options={{ open: true, onOpenChange: changes }} />);
    expect(panel()).toBeInTheDocument();
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(changes).toHaveBeenLastCalledWith(false);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('runs on its own open, defaultOpen and onOpenChange without a center', () => {
    function Page() {
      const [open, setOpen] = useState(false);
      return <>
        <button type="button" onClick={() => setOpen(true)}>Show</button>
        <NotificationCenter notifications={two()} open={open} onOpenChange={setOpen} />
      </>;
    }
    render(<Page />);
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Show' }));
    expect(panel()).toBeInTheDocument();
    fireEvent.click(within(panel()).getByRole('button', { name: 'Close notifications' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    cleanup();
    render(<NotificationCenter notifications={two()} defaultOpen />);
    expect(panel()).toBeInTheDocument();
  });

  it('gives each hook its own state and setOpen, the same function every render', () => {
    const seen: unknown[] = [];
    function Probe() {
      const center = useNotificationCenter();
      seen.push(center.setOpen);
      return <button type="button" onClick={() => center.setOpen(!center.open)}>Toggle {String(center.open)}</button>;
    }
    render(<Probe />);
    fireEvent.click(screen.getByRole('button'));
    expect(screen.getByRole('button')).toHaveTextContent('Toggle true');
    expect(new Set(seen).size).toBe(1);
  });
});

describe('controlled open the app refuses', () => {
  it('asks again after the app said no to closing: each way of closing asks once, and the button closes in one click', async () => {
    const user = userEvent.setup();
    const asked: boolean[] = [];
    let dirty = true;
    function Page() {
      const [open, setOpen] = useState(false);
      const center = useNotificationCenter({ open, onOpenChange: next => { asked.push(next); if (!next && dirty) return; setOpen(next); } });
      return <>
        <button type="button" {...center.triggerProps}>Bell</button>
        <p>Page</p>
        <NotificationCenter center={center} notifications={two()} />
      </>;
    }
    render(<Page />);
    await user.click(bell());
    expect(asked).toEqual([true]);
    // The app keeps it open (a form in it is dirty): the close button, Escape, a press outside and
    // the bell each ask once, and none of them is swallowed by the request the app refused.
    await user.click(within(panel()).getByRole('button', { name: 'Close notifications' }));
    await user.keyboard('{Escape}');
    await user.click(screen.getByText('Page'));
    await user.click(bell());
    expect(asked).toEqual([true, false, false, false, false]);
    expect(panel()).toBeInTheDocument();
    expect(bell()).toHaveAttribute('aria-expanded', 'true');
    dirty = false;
    // One click closes it.
    await user.click(bell());
    expect(asked).toEqual([true, false, false, false, false, false]);
    expect(screen.queryByRole('dialog')).toBeNull();
    await user.click(bell());
    expect(asked.at(-1)).toBe(true);
    expect(panel()).toBeInTheDocument();
  });

  it('takes a notifications value that is no array as an empty list, at every commit', async () => {
    function Page({ items }: { items: unknown }) {
      return <NotificationCenter defaultOpen notifications={items as NotificationItem[]} />;
    }
    const { rerender } = render(<Page items={undefined} />);
    expect(panel()).toHaveTextContent('No notifications');
    rerender(<Page items={two()} />);
    expect(titles()).toEqual(['Second', 'First']);
    rerender(<Page items={null} />);
    rerender(<Page items={{ items: two() }} />);
    expect(panel()).toHaveTextContent('No notifications');
  });
});

describe('NotificationCenter under StrictMode', () => {
  it('reports what was read once per opening', () => {
    const { App, open, close, calls } = createCenterHarness([
      { id: 'a', title: 'First', read: false, time: 1 },
      { id: 'b', title: 'Second', read: false, time: 2 },
    ], true);
    render(<StrictMode><App /></StrictMode>);
    open();
    expect(calls.read).toEqual([['b', 'a']]);
    // The app keeps them unread: the next opening reports them again, once.
    close();
    open();
    expect(calls.read).toEqual([['b', 'a'], ['b', 'a']]);
  });

  it('moves no focus when placed open on its first client render, and focuses the heading at the next opening', async () => {
    const user = userEvent.setup();
    const focused = vi.fn();
    function Page() {
      const center = useNotificationCenter({ defaultOpen: true });
      return <>
        <button type="button" {...center.triggerProps} onFocus={focused}>Bell</button>
        <NotificationCenter center={center} notifications={two()} />
      </>;
    }
    render(<StrictMode><Page /></StrictMode>);
    expect(panel()).toBeInTheDocument();
    expect(focused).not.toHaveBeenCalled();
    expect(document.body).toHaveFocus();
    await act(async () => {});
    expect(focused).not.toHaveBeenCalled();
    await user.click(bell());
    expect(screen.queryByRole('dialog')).toBeNull();
    await user.click(bell());
    expect(within(panel()).getByRole('heading', { level: 2, name: 'Notifications' })).toHaveFocus();
  });

  it('gives focus back to what had it before an opening by the app', async () => {
    const user = userEvent.setup();
    const { App, open } = createCenterHarness(two());
    render(<StrictMode><App><input aria-label="Search" /></App></StrictMode>);
    const field = screen.getByRole('textbox', { name: 'Search' });
    const focused = vi.fn();
    field.addEventListener('focus', focused);
    act(() => field.focus());
    open();
    expect(within(panel()).getByRole('heading', { level: 2, name: 'Notifications' })).toHaveFocus();
    // StrictMode's second run of the effects neither gives focus back nor takes it again.
    expect(focused).toHaveBeenCalledTimes(1);
    await user.keyboard('{Escape}');
    expect(field).toHaveFocus();
  });
});

describe('NotificationCenter closing, focus and announcements', () => {
  const heading = () => within(panel()).getByRole('heading', { level: 2, name: 'Notifications' });

  it('moves focus to its heading when it opens and back to the hook button when Escape or its close button closes it', async () => {
    const user = userEvent.setup();
    const { App, isOpen } = createCenterHarness();
    render(<App />);
    await user.click(bell());
    expect(heading()).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(isOpen()).toBe(false);
    expect(bell()).toHaveFocus();

    await user.click(bell());
    await user.tab();
    expect(within(panel()).getByRole('button', { name: 'Close notifications' })).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(bell()).toHaveFocus();
  });

  it('closes on Escape from the hook button and from the body, and the page behind does not hear it', () => {
    const { App, open, isOpen } = createCenterHarness();
    const page = vi.fn();
    window.addEventListener('keydown', page);
    try {
      render(<App />);
      open();
      act(() => bell().focus());
      fireEvent.keyDown(bell(), { key: 'Escape' });
      expect(isOpen()).toBe(false);
      expect(bell()).toHaveFocus();

      open();
      act(() => heading().blur());
      expect(document.activeElement).toBe(document.body);
      fireEvent.keyDown(document.body, { key: 'Escape' });
      expect(isOpen()).toBe(false);
      // Focus was on the body, so it goes to the hook button.
      expect(bell()).toHaveFocus();
      expect(page).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener('keydown', page);
    }
  });

  it('leaves Escape alone in a field of the page, during an IME composition and while closed', () => {
    const { App, open, close, isOpen } = createCenterHarness();
    const page = vi.fn();
    render(<App><input aria-label="Search" onKeyDown={(event) => page(event.key)} /></App>);
    open();
    fireEvent.keyDown(heading(), { key: 'Escape', isComposing: true });
    fireEvent.keyDown(heading(), { key: 'Escape', keyCode: 229 });
    expect(isOpen()).toBe(true);
    const search = screen.getByRole('textbox', { name: 'Search' });
    act(() => search.focus());
    fireEvent.keyDown(search, { key: 'Escape' });
    expect(isOpen()).toBe(true);
    expect(page).toHaveBeenCalledWith('Escape');
    // Closed by the app while focus is in the page: focus stays where the person put it.
    close();
    expect(search).toHaveFocus();
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(isOpen()).toBe(false);
  });

  it('closes on a primary press outside the panel and the hook button, and the click still reaches the page', async () => {
    const user = userEvent.setup();
    const { App, isOpen } = createCenterHarness([{ id: 'a', title: 'First', description: 'One', time: 1 }]);
    const clicked = vi.fn();
    render(<App><button type="button" onClick={clicked}>Page action</button><p>Page text</p></App>);
    await user.click(bell());
    // Presses inside the panel, the gaps of the column included, keep it open.
    await user.click(heading());
    await user.click(cards()[0]!);
    await user.click(panel().querySelector('.cloudlet-center-column')!);
    expect(isOpen()).toBe(true);
    // A secondary press outside does not close it.
    await user.pointer({ keys: '[MouseRight]', target: screen.getByText('Page text') });
    expect(isOpen()).toBe(true);

    await user.click(screen.getByRole('button', { name: 'Page action' }));
    expect(isOpen()).toBe(false);
    expect(clicked).toHaveBeenCalledTimes(1);
  });

  it('without a hook button gives focus back to what had it before the panel opened, if a person can reach it', () => {
    const control: { set?: (open: boolean) => void } = {};
    function Page({ hidden = false }: { hidden?: boolean }) {
      const [open, setOpen] = useState(false);
      control.set = setOpen;
      return <><button type="button" hidden={hidden}>Before</button><NotificationCenter notifications={[]} open={open} onOpenChange={setOpen} /></>;
    }
    const { rerender } = render(<Page />);
    const before = screen.getByRole('button', { name: 'Before' });
    act(() => before.focus());
    act(() => control.set!(true));
    expect(heading()).toHaveFocus();
    fireEvent.keyDown(heading(), { key: 'Escape' });
    expect(before).toHaveFocus();

    rerender(<Page hidden />);
    act(() => control.set!(true));
    fireEvent.keyDown(heading(), { key: 'Escape' });
    expect(before).not.toHaveFocus();
  });

  it('hands focus from a removed card to the card that followed it, and to the heading after the last one', async () => {
    const user = userEvent.setup();
    const now = Date.now();
    const { App, open, add } = createCenterHarness([
      { id: 'a', title: 'First', time: now - 3 },
      { id: 'b', title: 'Second', time: now - 2 },
      { id: 'c', title: 'Third', time: now - 1 },
    ]);
    render(<App />);
    open();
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
    add({ id: 'd', title: 'Fourth' });
    expect(clearOf(1)).toHaveFocus();
  });

  it('speaks a notification that arrives while it is open, politely and after the card is shown; a closed center is silent', async () => {
    vi.useFakeTimers();
    const { App, open, close, add } = createCenterHarness([{ id: 'old', title: 'Old', description: 'Kept', time: 1 }]);
    render(<App />);
    const region = () => document.querySelector('[data-cloudlet-center-announcer]');
    expect(region()).toBeNull();
    open();
    expect(region()).toHaveAttribute('aria-live', 'polite');
    expect(region()).toHaveAttribute('aria-atomic', 'true');
    // Inserted with the panel and again on the next frame, as the Toaster's regions.
    expect(region()!.previousElementSibling).toBe(panel());
    await act(async () => { await vi.advanceTimersByTimeAsync(400); });
    // What was listed when it opened is not spoken.
    expect(region()).toHaveTextContent('');

    add({ id: 'new', title: 'New invoice', description: 'Paid' });
    expect(region()).toHaveTextContent('');
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    expect(region()).toHaveTextContent('New invoice. Paid');

    add({ id: 'next', title: 'Second invoice' }, { id: 'third', title: <em>Third invoice</em> });
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    // Together, in the list's order: the newest first.
    expect(region()!.textContent).toBe('Third invoice. Second invoice');

    close();
    expect(region()).toBeNull();
    add({ id: 'later', title: 'Later' });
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
    const { App, open } = createCenterHarness(two());
    render(<App nonce="abc" />);
    open();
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
    const { App, open, isOpen } = createCenterHarness([{ id: 'a', title: 'First', time: 1 }]);
    render(<App />);
    open();
    await step(1000);
    fireEvent.click(bell());
    expect(isOpen()).toBe(false);
    // Closing: still in the document, inert and hidden from assistive technology, listening to nothing.
    expect(root()).toHaveAttribute('inert');
    expect(root()).toHaveAttribute('aria-hidden', 'true');
    expect(screen.queryByRole('dialog')).toBeNull();
    await step(48);
    const midway = offset();
    expect(midway).toBeGreaterThan(0);
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(isOpen()).toBe(false);
    fireEvent.click(bell());
    expect(isOpen()).toBe(true);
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
    const { App } = createCenterHarness(two());
    render(<App options={{ defaultOpen: true }} />);
    expect(panel()).toBeInTheDocument();
    expect(lead()).toBe('');
    expect(rules()['> .cloudlet-center-backdrop > *'] ?? '').toBe('');
    // Placed, not opened by the person: focus stays where it was.
    expect(document.activeElement).toBe(document.body);
  });

  it('animates the difference between two arrays: an arrival grows in at the top, a removal leaves as an inert copy while the others move up', async () => {
    const { App, open, add, set, items } = createCenterHarness(two());
    render(<App />);
    open();
    await step(1000);
    add({ id: 'c', title: 'Third', description: 'Three' });
    const key = cards()[0]!.getAttribute('data-cloudlet-motion-key');
    const arriving = rules()[`[data-cloudlet-motion-key="${key}"]`];
    expect(arriving).toContain('scale(0.25)');
    expect(arriving).toContain('opacity: 0');
    await step(1000);
    expect(rules()[`[data-cloudlet-motion-key="${key}"]`]).toBe('');

    // The app sends a new array without "Second" (a server's answer, say): it leaves, "First" moves up.
    set(items().filter((item) => item.id !== 'b'));
    expect(titles()).toEqual(['Third', 'First']);
    const exits = root()!.querySelector('.cloudlet-center-exits')!;
    expect(exits).toHaveAttribute('aria-hidden', 'true');
    const copy = exits.firstElementChild!;
    expect(copy).toHaveAttribute('inert');
    expect(copy).toHaveTextContent('Second');
    expect(copy.querySelectorAll('[id], [role], [tabindex], [aria-describedby], [aria-label]')).toHaveLength(0);
    await step(1000);
    expect(exits.children).toHaveLength(0);

    // A new array with the same ids in new objects changes nothing that moves.
    set(items().map((item) => ({ ...item })));
    expect(exits.children).toHaveLength(0);
    expect(Object.values(rules()).filter((rule) => /scale\(0\.25\)/u.test(rule))).toEqual([]);
  });

  it.each([
    ['the prop', () => ({ reducedMotion: true }), () => {}],
    ['an ancestor\'s data-reduced-motion', () => { document.body.setAttribute('data-reduced-motion', ''); return {}; }, () => document.body.removeAttribute('data-reduced-motion')],
    ['the system', () => { stubbed = stubReducedMotion(true); return {}; }, () => stubbed?.restore()],
  ] as const)('under reduced motion from %s opens and closes without moving, fading the panel, with the same list', async (_name, arrange, restore) => {
    const props = arrange();
    try {
      const writes = spatialWrites();
      const { App, open, add } = createCenterHarness(two());
      render(<App {...props} />);
      open();
      expect(root()).toHaveAttribute('data-reduced-motion', 'true');
      // The column fades, never the root (whose opacity would cut a blur behind it off from the page).
      expect(rules()['> .cloudlet-center-column']).toContain('opacity: 0');
      expect(rules()[':root']).not.toContain('opacity');
      expect(titles()).toEqual(['Second', 'First']);
      await step(100);
      expect(rules()['> .cloudlet-center-column']).not.toContain('opacity');
      add({ id: 'c', title: 'Third', description: 'Three' });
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
    const { App, open, close } = createCenterHarness([{ id: 'a', title: 'First', time: 1 }]);
    render(<App reducedMotion />);
    open();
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
    close();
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
      const { App, open } = createCenterHarness([{ id: 'a', title: 'First', time: 1 }]);
      render(<App />);
      open();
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
  function opened(props: HarnessProps = {}, keep = false) {
    const harness = createCenterHarness(two(), keep);
    render(<harness.App {...props} />);
    harness.open();
    return harness;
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
    const { isOpen } = opened();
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
    expect(isOpen()).toBe(true);

    // Past 40 % of the column (352 px, so 141 px) the drawer closes, while the fingers still move.
    stream(heading(), -3, 46);
    expect(isOpen()).toBe(true);
    wheel(heading(), -3);
    expect(isOpen()).toBe(false);
    expect(root()).toHaveAttribute('inert');
    // The momentum that follows is swallowed, now over the page under the inert panel too, and opens nothing.
    expect([wheel(heading(), -3), wheel(document.body, -2), wheel(document.body, -1)].every((event) => event.defaultPrevented)).toBe(true);
    await step(48);
    expect(offset()).toBeGreaterThan(141);
    await step(1000);
    expect(root()).toBeNull();
    expect(isOpen()).toBe(false);
    // Once that stream is over, the page's own wheel events are its own again.
    expect(wheel(document.body, -30).defaultPrevented).toBe(false);
  });

  it('springs back from a short swipe whose events came in a burst without flying past where a swipe would close', async () => {
    const { isOpen } = opened();
    await step(1000);
    // Four events a hundredth of a millisecond apart (a stream delivered at once, as after a stall
    // or over a remote connection): 20 px at a speed no finger has, short of the 60 px a flick needs.
    for (let index = 0; index < 4; index++) wheel(heading(), -5, 0, 0.01);
    expect(offset()).toBe(20);
    const card = cards()[0]!;
    const key = keyOf(card);
    let furthest = 0;
    for (let frame = 0; frame < 75; frame++) {
      await step(16);
      furthest = Math.max(furthest, offset());
    }
    expect(isOpen()).toBe(true);
    expect(offset()).toBe(0);
    // The return keeps well short of the 40 % threshold (141 px).
    expect(furthest).toBeLessThan(141);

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
    expect(farthest).toBeLessThan(0.4 * 352);
  });

  it('asks the app to dismiss a card swiped away from the edge: it follows and fades, then flies on once the app removes it', async () => {
    const { isOpen, calls } = opened();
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
    expect(calls.dismiss).toEqual([]);

    // Past 40 % of the card's width (141 px) the app is asked to dismiss it.
    stream(body, 3, 47);
    expect(calls.dismiss).toEqual(['b']);
    expect(titles()).toEqual(['First']);
    expect(isOpen()).toBe(true);
    const copy = root()!.querySelector('.cloudlet-center-exits')!.firstElementChild!;
    expect(copy).toHaveTextContent('Second');
    const copyKey = keyOf(copy);
    const release = cardX(copyKey);
    expect(release).toBe(-141);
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

  it('springs a swiped card back when the app keeps it, and swipes no card without a dismiss callback', async () => {
    const { calls } = opened({}, true);
    await step(1000);
    const key = keyOf(cards()[0]!);
    stream(within(cards()[0]!).getByText('Two'), 3, 47);
    expect(calls.dismiss).toEqual(['b']);
    await step(1000);
    expect(titles()).toEqual(['Second', 'First']);
    expect(cardX(key)).toBe(0);
    expect(root()!.querySelector('.cloudlet-center-exits')!.children).toHaveLength(0);
    cleanup();

    opened({ onDismiss: undefined, onClear: undefined });
    await step(1000);
    const still = keyOf(cards()[0]!);
    stream(within(cards()[0]!).getByText('Two'), 3, 20);
    expect(cardX(still)).toBe(0);
  });

  it('moves nothing away from the edge outside a card, yet keeps sideways streams from the browser; vertical scrolling stays native', async () => {
    const { isOpen } = opened();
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
    expect(isOpen()).toBe(true);
  });

  it('follows a finger: the drawer towards the edge, a card away from it; buttons start nothing and the click after a drag is suppressed', async () => {
    const { isOpen, calls } = opened();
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
    expect(isOpen()).toBe(true);

    // The clear button (any control) starts no swipe.
    const clear = within(cards()[0]!).getByRole('button', { name: 'Clear notification' });
    pointer('pointerdown', clear, 300);
    pointer('pointermove', clear, 200);
    pointer('pointerup', clear, 200);
    expect(cards().map((card) => cardX(keyOf(card)))).toEqual([0, 0]);
    expect(titles()).toEqual(['Second', 'First']);

    // A card dragged slowly away from the edge past 40 % of its width is dismissed.
    const body = within(cards()[0]!).getByText('Two');
    pointer('pointerdown', body, 300);
    pointer('pointermove', body, 280, stamp += 200);
    pointer('pointermove', body, 150, stamp += 200);
    expect(cardX(keyOf(cards()[0]!))).toBe(-150);
    pointer('pointerup', body, 150, stamp += 200);
    expect(calls.dismiss).toEqual(['b']);
    expect(titles()).toEqual(['First']);

    // A flick towards the edge closes the drawer, which goes on with the finger's speed.
    pointer('pointerdown', heading(), 100);
    pointer('pointermove', heading(), 130);
    pointer('pointermove', heading(), 180);
    pointer('pointerup', heading(), 180);
    expect(isOpen()).toBe(false);
    await step(16);
    expect(offset()).toBeGreaterThan(80);
  });

  it('lets go of nothing when the center closes under a finger', async () => {
    const { isOpen } = opened();
    await step(1000);
    pointer('pointerdown', heading(), 100);
    pointer('pointermove', heading(), 140, stamp += 300);
    expect(offset()).toBe(40);
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(isOpen()).toBe(false);
    expect(captures.size).toBe(0);
    pointer('pointermove', heading(), 100, stamp += 300);
    pointer('pointerup', heading(), 100, stamp += 300);
    await step(1000);
    expect(isOpen()).toBe(false);
    expect(root()).toBeNull();
  });

  it('counts directions from the physical edge: side="left" in RTL closes leftwards and clears rightwards', async () => {
    const { isOpen, calls } = opened({ side: 'left', dir: 'rtl' });
    await step(1000);
    // Away from the left edge (fingers moving right) on a card: the card follows and is dismissed.
    const body = within(cards()[0]!).getByText('Two');
    const key = keyOf(cards()[0]!);
    stream(body, -3, 12);
    expect(cardX(key)).toBe(36);
    stream(body, -3, 35);
    expect(calls.dismiss).toEqual(['b']);
    expect(titles()).toEqual(['First']);
    await step(1000);
    // Towards the left edge (fingers moving left) anywhere: the drawer follows and closes.
    stream(heading(), 3, 12);
    expect(offset()).toBe(-36);
    expect(isOpen()).toBe(true);
    stream(heading(), 3, 35);
    expect(isOpen()).toBe(false);
  });

  it('turns the swipes off under reduced motion; the buttons stay', async () => {
    const { isOpen } = opened({ reducedMotion: true });
    await step(200);
    expect(stream(heading(), -3, 60).every((event) => event.defaultPrevented)).toBe(true);
    expect(isOpen()).toBe(true);
    await step(200);
    const body = within(cards()[0]!).getByText('Two');
    stream(body, 3, 60);
    pointer('pointerdown', body, 300);
    pointer('pointermove', body, 100);
    pointer('pointerup', body, 100);
    expect(titles()).toEqual(['Second', 'First']);
    expect(Object.values(rules()).filter((rule) => /translate/u.test(rule))).toEqual([]);
    fireEvent.click(within(cards()[0]!).getByRole('button', { name: 'Clear notification' }));
    expect(titles()).toEqual(['First']);
    fireEvent.click(within(panel()).getByRole('button', { name: 'Close notifications' }));
    expect(isOpen()).toBe(false);
  });

  it('flies a swiped card the app takes out within 600 ms on from where its spring back has taken it; later it only fades', async () => {
    const harness = opened({}, true);
    await step(1000);
    const exits = () => root()!.querySelector('.cloudlet-center-exits')!;
    const key = keyOf(cards()[0]!);
    stream(within(cards()[0]!).getByText('Two'), 3, 47);
    expect(harness.calls.dismiss).toEqual(['b']);
    // The card springs back to its place while the app (its server) decides.
    await step(560);
    expect(cardX(key)).toBe(0);
    harness.remove('b');
    const copy = exits().firstElementChild!;
    const from = cardX(keyOf(copy));
    await step(64);
    expect(cardX(keyOf(copy))).toBeLessThan(from - 60);
    await step(1000);
    expect(exits().children).toHaveLength(0);

    // Taken out after the window, the card that sprang back fades where it stands.
    const other = keyOf(cards()[0]!);
    stream(within(cards()[0]!).getByText('One'), 3, 47);
    expect(harness.calls.dismiss).toEqual(['b', 'a']);
    await step(700);
    expect(cardX(other)).toBe(0);
    harness.remove('a');
    const faded = exits().firstElementChild!;
    await step(64);
    expect(Math.abs(cardX(keyOf(faded)))).toBeLessThan(1);
  });

  it('listens for wheel events on the window only while a stream that started over the panel lasts', async () => {
    const added = vi.spyOn(window, 'addEventListener');
    const removed = vi.spyOn(window, 'removeEventListener');
    const wheels = (spy: typeof added) => spy.mock.calls.filter(([type]) => type === 'wheel').length;
    const { isOpen } = opened();
    await step(1000);
    // The page scrolls with no listener that could cancel it.
    expect(wheels(added)).toBe(0);
    expect(wheel(document.body, 0, 40).defaultPrevented).toBe(false);
    expect(wheels(added)).toBe(0);
    // A stream over the panel holds the window for as long as it lasts, also once it leaves the panel.
    stream(heading(), -3, 2);
    expect(wheels(added)).toBe(1);
    expect(wheel(document.body, -3).defaultPrevented).toBe(true);
    expect(wheels(added)).toBe(1);
    await step(200);
    expect(wheels(removed)).toBe(1);
    expect(wheel(document.body, -3).defaultPrevented).toBe(false);
    expect(isOpen()).toBe(true);
  });

  it('measures a finger that rests before it flicks over the flick, and a drag delivered after a stall by its own moves', async () => {
    const { calls } = opened();
    await step(1000);
    // Pressed on a card and held still for 200 ms, then 100 px away from the edge in 80 ms: a flick.
    const down = stamp += 16;
    const first = within(cards()[0]!).getByText('Two');
    pointer('pointerdown', first, 300, down);
    for (let index = 1; index <= 5; index++) pointer('pointermove', first, 300 - index * 20, down + 200 + index * 16);
    pointer('pointerup', first, 200, down + 280);
    expect(calls.dismiss).toEqual(['b']);
    await step(1000);
    expect(titles()).toEqual(['First']);

    // A steady drag at 0.2 px/ms whose moves of 300 ms arrive in one event after a stall is no flick.
    const start = stamp = down + 2000;
    const second = within(cards()[0]!).getByText('One');
    pointer('pointerdown', second, 300, start);
    for (let at = 16; at <= 192; at += 16) pointer('pointermove', second, 300 - at * 0.2, start + at);
    const moves = Array.from({ length: 19 }, (_, index) => 208 + index * 16).concat(500)
      .map(at => ({ timeStamp: start + at, clientX: 300 - at * 0.2, clientY: 0 }));
    const late = new MouseEvent('pointermove', { bubbles: true, cancelable: true, clientX: 200, clientY: 0, button: 0, detail: 1 });
    Object.defineProperties(late, {
      pointerId: { value: 1 }, isPrimary: { value: true }, timeStamp: { value: start + 500 }, getCoalescedEvents: { value: () => moves },
    });
    act(() => { second.dispatchEvent(late); });
    pointer('pointerup', second, 200, stamp = start + 500);
    expect(calls.dismiss).toEqual(['b']);
    await step(1000);
    expect(titles()).toEqual(['First']);
  });
});
