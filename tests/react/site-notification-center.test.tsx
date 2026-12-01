import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { hydrateRoot, type Root } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  NotificationCenter,
  NotificationCenterButton,
  useNotificationCenter,
  type NotificationCenterProps,
  type NotificationItem,
} from '@/components/ui/notification-center';

// The site's notification center wrapper: the panel adapter and the bell button that shadcn
// apps copy. The package's own tests cover the panel; these cover what the wrapper adds.

const roots: Root[] = [];
const containers: Element[] = [];

const bell = () => screen.getByRole('button', { name: /^Notifications/u });
const badge = () => document.querySelector('.notification-center-button-badge');
const item = (id: string, read?: boolean): NotificationItem => ({ id, title: `Notification ${id}`, time: 1_000, ...(read === undefined ? {} : { read }) });

let errors: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  errors = vi.spyOn(console, 'error');
});
afterEach(() => {
  act(() => roots.splice(0).forEach((root) => root.unmount()));
  cleanup();
  containers.splice(0).forEach((element) => element.remove());
  vi.restoreAllMocks();
});

/** An app's component: its own list, the bell with the unread count, the panel. */
function Inbox({ initial = [], panel = {} }: { initial?: NotificationItem[]; panel?: Partial<NotificationCenterProps> }) {
  const center = useNotificationCenter();
  const [notifications, setNotifications] = useState(initial);
  return (
    <main>
      <NotificationCenterButton center={center} count={notifications.filter((entry) => entry.read === false).length} />
      <NotificationCenter
        center={center}
        notifications={notifications}
        onRead={(ids) => setNotifications((list) => list.map((entry) => (ids.includes(entry.id) ? { ...entry, read: true } : entry)))}
        {...panel}
      />
    </main>
  );
}

describe('NotificationCenterButton', () => {
  it('server-renders the closed button without a panel and hydrates without a mismatch', async () => {
    const html = renderToString(<Inbox initial={[item('a', false)]} />);
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('aria-haspopup="dialog"');
    expect(html).not.toContain('aria-controls');
    expect(html).not.toContain('role="dialog"');

    const container = document.createElement('div');
    containers.push(container);
    container.innerHTML = html;
    document.body.append(container);
    const recoverable = vi.fn();
    await act(async () => { roots.push(hydrateRoot(container, <Inbox initial={[item('a', false)]} />, { onRecoverableError: recoverable })); });
    expect(recoverable).not.toHaveBeenCalled();
    expect(errors).not.toHaveBeenCalled();
    expect(bell()).toBeEnabled();
    expect(bell()).toHaveAccessibleName('Notifications, 1 unread');
  });

  it('opens and closes the center; aria-expanded and aria-controls follow it', async () => {
    const user = userEvent.setup();
    render(<Inbox />);
    const button = bell();
    expect(button).toHaveAttribute('type', 'button');
    expect(button).toHaveClass('notification-center-button');
    expect(button.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
    expect(button).not.toHaveAttribute('aria-controls');

    await user.click(bell());
    const dialog = screen.getByRole('dialog', { name: 'Notifications' });
    expect(bell()).toHaveAttribute('aria-expanded', 'true');
    expect(bell()).toHaveAttribute('aria-controls', dialog.id);

    await user.click(bell());
    expect(bell()).toHaveAttribute('aria-expanded', 'false');
    expect(bell()).not.toHaveAttribute('aria-controls');
  });

  it('shows the app\'s count in a hidden badge and in its name; the count drops when the app marks them read', async () => {
    const user = userEvent.setup();
    render(<Inbox initial={[item('a', false), item('b', false), item('c', false), item('d')]} />);
    expect(bell()).toHaveAccessibleName('Notifications, 3 unread');
    expect(badge()).toHaveTextContent('3');
    expect(badge()).toHaveAttribute('aria-hidden', 'true');

    // The open panel reports what it shows through onRead; the app marks them read.
    await user.click(bell());
    expect(bell()).toHaveAccessibleName('Notifications');
    expect(badge()).toBeNull();
  });

  it('shows 99+ above 99 while the name keeps the exact count, and nothing for 0 or less', () => {
    function Count({ count }: { count: number }) {
      return <NotificationCenterButton center={useNotificationCenter()} count={count} />;
    }
    const { rerender } = render(<Count count={99} />);
    expect(badge()).toHaveTextContent(/^99$/u);
    rerender(<Count count={100} />);
    expect(badge()).toHaveTextContent(/^99\+$/u);
    expect(bell()).toHaveAccessibleName('Notifications, 100 unread');
    rerender(<Count count={-2} />);
    expect(badge()).toBeNull();
    expect(bell()).toHaveAccessibleName('Notifications');
  });

  it('takes labels, a className and the button\'s own props, but keeps what the hook sets', async () => {
    const user = userEvent.setup();
    function Labelled({ labels }: { labels: { name?: string; unread?: (count: number) => string } }) {
      const center = useNotificationCenter();
      return <><NotificationCenterButton center={center} count={2} labels={labels} className="ml-auto" id="bell" title="Open inbox" data-testid="bell" />
        <NotificationCenter center={center} notifications={[]} /></>;
    }
    const { rerender } = render(<Labelled labels={{ name: 'Inbox', unread: (count) => `Inbox, ${count} new` }} />);
    const button = screen.getByTestId('bell');
    expect(button).toHaveClass('notification-center-button', 'ml-auto');
    expect(button).toHaveAttribute('id', 'bell');
    expect(button).toHaveAttribute('title', 'Open inbox');
    expect(button).toHaveAttribute('data-slot', 'notification-center-button');
    expect(button).toHaveAccessibleName('Inbox, 2 new');

    // A partial labels object keeps the other default.
    rerender(<Labelled labels={{ name: 'Alerts' }} />);
    expect(screen.getByTestId('bell')).toHaveAccessibleName('Notifications, 2 unread');
    await user.click(screen.getByTestId('bell'));
    expect(screen.getByTestId('bell')).toHaveAttribute('aria-expanded', 'true');
  });

  it('a disabled prop disables the button', () => {
    render(<NotificationCenterButton center={{ open: false, setOpen: () => {}, triggerProps: { ref: () => undefined, 'aria-expanded': false, 'aria-controls': undefined, 'aria-haspopup': 'dialog', onClick: () => {} } }} disabled />);
    expect(bell()).toBeDisabled();
  });
});

describe('NotificationCenter wrapper', () => {
  it('passes every prop to the package\'s panel', async () => {
    const user = userEvent.setup();
    render(<Inbox panel={{ side: 'left', theme: 'dark', dir: 'rtl', backdrop: 'tint', labels: { title: 'Inbox', close: 'Close inbox', empty: 'Nothing yet' },
      classNames: { center: 'my-center', empty: 'my-empty' } }} />);
    await user.click(bell());
    const dialog = screen.getByRole('dialog', { name: 'Inbox' });
    expect(dialog).toHaveClass('cloudlet-host', 'cloudlet-center', 'my-center');
    expect(dialog).toHaveAttribute('data-side', 'left');
    expect(dialog).toHaveAttribute('data-theme', 'dark');
    expect(dialog).toHaveAttribute('dir', 'rtl');
    expect(dialog).toHaveAttribute('data-backdrop', 'tint');
    expect(screen.getByRole('button', { name: 'Close inbox' })).toBeInTheDocument();
    expect(screen.getByText('Nothing yet')).toHaveClass('my-empty');
  });

  it('lists the app\'s notifications newest first', async () => {
    const user = userEvent.setup();
    render(<Inbox initial={[{ id: 'old', title: 'Older', time: 1_000 }, { id: 'new', title: 'Newer', time: 2_000 }]} />);
    await user.click(bell());
    const titles = screen.getAllByRole('heading', { level: 3 }).map((heading) => heading.textContent);
    expect(titles).toEqual(['Newer', 'Older']);
  });
});
