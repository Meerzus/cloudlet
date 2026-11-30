import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { hydrateRoot, type Root } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { useEffect, useState, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createNotificationCenter, type NotificationCenterController } from '@cloudlet/toast/center';
import { createCloudlet, type ReactCloudletController } from '@cloudlet/toast';
import { NotificationCenter, NotificationCenterButton } from '@/components/ui/notification-center';

// The site's notification center wrapper: the panel adapter and the bell button that shadcn
// apps copy. The package's own tests cover the panel; these cover what the wrapper adds.

type Center = NotificationCenterController<ReactNode>;
const controllers: ReactCloudletController[] = [];
const roots: Root[] = [];
const containers: Element[] = [];

function connect() {
  const controller = createCloudlet();
  controllers.push(controller);
  return createNotificationCenter(controller) as Center;
}

const bell = () => screen.getByRole('button', { name: /^Notifications/u });
const badge = () => document.querySelector('.notification-center-button-badge');

let errors: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  errors = vi.spyOn(console, 'error');
});
afterEach(() => {
  act(() => roots.splice(0).forEach((root) => root.unmount()));
  cleanup();
  controllers.splice(0).forEach((instance) => instance.dispose());
  containers.splice(0).forEach((element) => element.remove());
  vi.restoreAllMocks();
});

/** An App Router owner: its effect creates the controller and the center, its cleanup disposes them. */
function Owner() {
  const [center, setCenter] = useState<Center | null>(null);
  useEffect(() => {
    const controller = createCloudlet();
    const created = createNotificationCenter(controller) as Center;
    setCenter(created);
    return () => controller.dispose();
  }, []);
  return (
    <main>
      <NotificationCenterButton center={center} />
      <NotificationCenter center={center} />
    </main>
  );
}

describe('NotificationCenterButton without a center', () => {
  it('is the same button, disabled, closed and without a count, and the panel renders nothing', () => {
    const { container } = render(<><NotificationCenterButton center={null} /><NotificationCenter center={null} /></>);
    const button = bell();
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute('type', 'button');
    expect(button).toHaveAttribute('aria-expanded', 'false');
    expect(button).toHaveAttribute('aria-haspopup', 'dialog');
    expect(button).not.toHaveAttribute('aria-controls');
    expect(button).toHaveAccessibleName('Notifications');
    expect(button).toHaveClass('notification-center-button');
    expect(button.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
    expect(badge()).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(container.children).toHaveLength(1);
  });

  it('server-renders and hydrates without a mismatch, then connects when the owner creates the center', async () => {
    const html = renderToString(<Owner />);
    expect(html).toContain('disabled=""');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('aria-haspopup="dialog"');
    expect(html).not.toContain('notification-center-button-badge');

    const container = document.createElement('div');
    containers.push(container);
    container.innerHTML = html;
    document.body.append(container);
    const recoverable = vi.fn();
    await act(async () => { roots.push(hydrateRoot(container, <Owner />, { onRecoverableError: recoverable })); });
    expect(recoverable).not.toHaveBeenCalled();
    expect(errors).not.toHaveBeenCalled();
    expect(bell()).toBeEnabled();
    expect(bell()).toHaveAttribute('aria-expanded', 'false');
  });
});

describe('NotificationCenterButton with a center', () => {
  it('opens and closes the center; aria-expanded and aria-controls follow it', async () => {
    const user = userEvent.setup();
    const center = connect();
    render(<><NotificationCenterButton center={center} /><NotificationCenter center={center} /></>);
    expect(bell()).toBeEnabled();
    expect(bell()).not.toHaveAttribute('aria-controls');

    await user.click(bell());
    expect(center.getSnapshot().open).toBe(true);
    const dialog = screen.getByRole('dialog', { name: 'Notifications' });
    expect(bell()).toHaveAttribute('aria-expanded', 'true');
    expect(bell()).toHaveAttribute('aria-controls', dialog.id);

    await user.click(bell());
    expect(center.getSnapshot().open).toBe(false);
    expect(bell()).toHaveAttribute('aria-expanded', 'false');
    expect(bell()).not.toHaveAttribute('aria-controls');
  });

  it('counts what arrives while the center is closed in a hidden badge and in its name, and clears both on opening', async () => {
    const user = userEvent.setup();
    const center = connect();
    render(<><NotificationCenterButton center={center} /><NotificationCenter center={center} /></>);
    expect(badge()).toBeNull();

    act(() => {
      center.add({ title: 'Deploy finished' });
      center.add({ title: 'Invoice paid' });
      center.add({ title: 'Mail from Ann' });
    });
    expect(bell()).toHaveAccessibleName('Notifications, 3 new');
    expect(badge()).toHaveTextContent('3');
    expect(badge()).toHaveAttribute('aria-hidden', 'true');

    await user.click(bell());
    expect(center.getSnapshot().unseen).toBe(0);
    expect(bell()).toHaveAccessibleName('Notifications');
    expect(badge()).toBeNull();

    // Arrivals in the open center are seen.
    act(() => { center.add({ title: 'Build started' }); });
    expect(badge()).toBeNull();
    await user.click(bell());
    act(() => { center.add({ title: 'Build failed', kind: 'error' }); });
    expect(bell()).toHaveAccessibleName('Notifications, 1 new');
    expect(badge()).toHaveTextContent('1');
  });

  it('shows 99+ above 99 while the name keeps the exact count', () => {
    const center = connect();
    render(<NotificationCenterButton center={center} />);
    act(() => { for (let index = 0; index < 99; index += 1) center.add({ title: `Notification ${index}` }); });
    expect(badge()).toHaveTextContent(/^99$/u);
    act(() => { center.add({ title: 'One more' }); });
    expect(badge()).toHaveTextContent(/^99\+$/u);
    expect(bell()).toHaveAccessibleName('Notifications, 100 new');
  });

  it('takes labels, a className and the button\'s own props, but keeps what the hook sets', async () => {
    const user = userEvent.setup();
    const center = connect();
    const labels = { name: 'Inbox', unseen: (count: number) => `Inbox, ${count} unread` };
    const { rerender } = render(<NotificationCenterButton center={null} labels={labels} className="ml-auto" id="bell" title="Open inbox" data-testid="bell" />);
    expect(screen.getByRole('button', { name: 'Inbox' })).toBeDisabled();
    rerender(<NotificationCenterButton center={center} labels={labels} className="ml-auto" id="bell" title="Open inbox" data-testid="bell" />);
    const button = screen.getByTestId('bell');
    expect(button).toHaveClass('notification-center-button', 'ml-auto');
    expect(button).toHaveAttribute('id', 'bell');
    expect(button).toHaveAttribute('title', 'Open inbox');
    expect(button).toHaveAttribute('data-slot', 'notification-center-button');
    expect(button).toHaveAccessibleName('Inbox');
    act(() => { center.add({ title: 'Mail from Ann' }); center.add({ title: 'Mail from Bob' }); });
    expect(button).toHaveAccessibleName('Inbox, 2 unread');

    // A partial labels object keeps the other default.
    rerender(<NotificationCenterButton center={center} labels={{ name: 'Alerts' }} data-testid="bell" />);
    expect(screen.getByTestId('bell')).toHaveAccessibleName('Notifications, 2 new');

    await user.click(screen.getByTestId('bell'));
    expect(center.getSnapshot().open).toBe(true);
    expect(screen.getByTestId('bell')).toHaveAccessibleName('Alerts');
  });

  it('a disabled prop disables the connected button too', () => {
    const center = connect();
    render(<NotificationCenterButton center={center} disabled />);
    expect(bell()).toBeDisabled();
  });
});

describe('NotificationCenter wrapper', () => {
  it('passes every prop to the package\'s panel', async () => {
    const user = userEvent.setup();
    const center = connect();
    render(<>
      <NotificationCenterButton center={center} />
      <NotificationCenter center={center} side="left" theme="dark" dir="rtl" backdrop="tint"
        labels={{ title: 'Inbox', close: 'Close inbox', empty: 'Nothing yet' }} classNames={{ center: 'my-center', empty: 'my-empty' }} />
    </>);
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

  it('renders nothing for a null center and the panel once the center arrives', async () => {
    const user = userEvent.setup();
    const center = connect();
    const { rerender } = render(<><NotificationCenterButton center={null} /><NotificationCenter center={null} /></>);
    act(() => { center.open(); });
    expect(screen.queryByRole('dialog')).toBeNull();
    rerender(<><NotificationCenterButton center={center} /><NotificationCenter center={center} /></>);
    expect(screen.getByRole('dialog', { name: 'Notifications' })).toBeInTheDocument();
    expect(bell()).toHaveAttribute('aria-expanded', 'true');
    await user.click(bell());
    expect(center.getSnapshot().open).toBe(false);
  });
});
