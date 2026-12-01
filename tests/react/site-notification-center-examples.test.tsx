import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EXAMPLES } from '@/components/docs/examples';

/**
 * The live examples of the notification center's page: each keeps its own list, renders its own
 * bell and panel, and does what its heading says.
 */
beforeEach(() => {
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} }));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function Example({ name }: { name: string }) {
  const Component = EXAMPLES[`notification-center/${name}`]!;
  return <Component />;
}

const settle = () => act(async () => {});
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const bell = () => screen.getByRole('button', { name: /^Notifications/u });
const panel = () => screen.queryByRole('dialog', { name: 'Notifications' });
const titles = () => [...(panel()?.querySelectorAll('.cloudlet-center-list h3, .cloudlet-center-list h4') ?? [])].map((heading) => heading.textContent);
const open = async () => { fireEvent.click(bell()); await settle(); };

describe('notification center examples', () => {
  it('rest: loads the list from a simulated server, newest first, and clears a card from it', async () => {
    vi.useFakeTimers();
    render(<Example name="rest" />);
    expect(screen.getByRole('button', { name: 'Loading…' })).toBeDisabled();
    await act(async () => { vi.advanceTimersByTime(600); });
    expect(bell()).toHaveAccessibleName('Notifications, 1 unread');
    vi.useRealTimers();
    await open();
    expect(titles()).toEqual(['Rain on the way', 'Storm warning lifted', 'Weekly outlook']);
    expect(bell()).toHaveAccessibleName('Notifications');
    fireEvent.click(within(panel()!).getAllByRole('button', { name: 'Clear notification' })[0]!);
    await settle();
    expect(titles()).toEqual(['Storm warning lifted', 'Weekly outlook']);
  });

  it('socket: a connected socket adds a message every two seconds; disconnecting stops it', async () => {
    vi.useFakeTimers();
    render(<Example name="socket" />);
    press('Connect');
    await act(async () => { vi.advanceTimersByTime(4000); });
    expect(bell()).toHaveAccessibleName('Notifications, 2 unread');
    press('Disconnect');
    await act(async () => { vi.advanceTimersByTime(4000); });
    expect(bell()).toHaveAccessibleName('Notifications, 2 unread');
  });

  it('groups: two stacks and a card of its own; Clear all asks for every id', async () => {
    render(<Example name="groups" />);
    await open();
    expect(within(panel()!).getByRole('group', { name: 'Deploys, 3 notifications' })).toBeInTheDocument();
    expect(within(panel()!).getByRole('group', { name: 'Mail, 2 notifications' })).toBeInTheDocument();
    press('Add a deploy');
    await settle();
    expect(within(panel()!).getByRole('group', { name: 'Deploys, 4 notifications' })).toBeInTheDocument();
    press('Clear all');
    press('Clear 7');
    await settle();
    expect(within(panel()!).getByText('No notifications')).toBeInTheDocument();
  });

  it('render: draws its own cards from the parts, and an action closes the center', async () => {
    render(<Example name="render" />);
    await open();
    expect(titles()).toEqual(['Anna', 'Oleg']);
    expect(panel()!.querySelector('.cloudlet-card .rounded-full')).toHaveTextContent('A');
    press('Reply');
    await settle();
    expect(screen.getByText('Replying to Anna')).toBeInTheDocument();
    expect(bell()).toHaveAttribute('aria-expanded', 'false');
  });

  it('read: the badge counts the unread ones, and opening the center marks them read', async () => {
    render(<Example name="read" />);
    expect(screen.getByText('2 unread')).toBeInTheDocument();
    expect(bell()).toHaveAccessibleName('Notifications, 2 unread');
    await open();
    expect(screen.getByText('0 unread')).toBeInTheDocument();
    press('Mark unread again');
    await settle();
    expect(screen.getByText('2 unread')).toBeInTheDocument();
  });

  it('controlled: the example\'s state opens the center, and the action closes it', async () => {
    render(<Example name="controlled" />);
    expect(screen.getByText('Closed')).toBeInTheDocument();
    press('Show the alert');
    await settle();
    expect(panel()).not.toBeNull();
    expect(screen.getByText('Open')).toBeInTheDocument();
    press('Done');
    await settle();
    expect(screen.getByText('Closed')).toBeInTheDocument();
    expect(bell()).toHaveAttribute('aria-expanded', 'false');
  });
});
