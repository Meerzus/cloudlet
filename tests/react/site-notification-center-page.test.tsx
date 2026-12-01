import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { NotificationCenterPreviewStage } from '@/components/docs/notification-center-preview-stage';
import { Notifications } from '@/components/site/notifications';
import type { CodeTable } from '@/lib/code-table';
import { codeTable } from '@/lib/code-tokens';
import { DEMO_GROUP, SERVER_DELAY_MS } from '@/lib/notification-center-demo';
import { notificationCenterCodes } from '@/lib/notification-center-settings';

// jsdom has no ResizeObserver: the segmented control's sliding highlight re-measures on it.
globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };

/**
 * The Preview of the notification center's page: it keeps a list of its own, as an app does; its
 * buttons add to it, the panel's callbacks take from it, and the controls move the panel and the code.
 */

let codes: CodeTable;
beforeAll(async () => {
  codes = await codeTable(notificationCenterCodes());
});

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

const settle = () => act(async () => {});
const bell = () => screen.getByRole('button', { name: /^Notifications/u });
const send = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const pick = (group: string, option: string) => fireEvent.click(within(screen.getByRole('group', { name: group })).getByRole('radio', { name: option }));
const code = () => document.querySelector('.docs-preview pre')?.textContent;
const panel = () => screen.queryByRole('dialog', { name: 'Notifications' });
const titles = () => [...(panel()?.querySelectorAll('.cloudlet-center-list h3, .cloudlet-center-list h4') ?? [])].map((heading) => heading.textContent);

function Preview() {
  return <Notifications><NotificationCenterPreviewStage codes={codes} /></Notifications>;
}

describe('notification center Preview', () => {
  it('adds to its own list: the bell counts the unread ones, and opening marks them read', async () => {
    render(<Preview />);
    await settle();
    expect(bell()).toHaveAccessibleName('Notifications');
    send('Send a notification');
    send('Send a group');
    expect(bell()).toHaveAccessibleName('Notifications, 4 unread');

    fireEvent.click(bell());
    await settle();
    expect(panel()).not.toBeNull();
    // The group stands as a stack under the single notification's card.
    expect(within(panel()!).getByRole('group', { name: `${DEMO_GROUP}, 3 notifications` })).toBeInTheDocument();
    expect(titles()).toContain('Rain on the way');
    // The open panel showed them: onRead marked them read and the badge is gone.
    expect(bell()).toHaveAccessibleName('Notifications');
  });

  it('loads a page from the simulated server a moment later', async () => {
    vi.useFakeTimers();
    render(<Preview />);
    await settle();
    send('Load from the server');
    expect(screen.getByRole('button', { name: 'Loading…' })).toBeDisabled();
    await act(async () => { vi.advanceTimersByTime(SERVER_DELAY_MS); });
    expect(screen.getByRole('button', { name: 'Load from the server' })).toBeEnabled();
    vi.useRealTimers();
    fireEvent.click(bell());
    await settle();
    expect(titles()).toEqual(['Storm warning lifted', 'Weekly outlook']);
  });

  it('takes a card out of its list when the panel asks to dismiss it', async () => {
    render(<Preview />);
    await settle();
    send('Send a notification');
    fireEvent.click(bell());
    await settle();
    fireEvent.click(within(panel()!).getByRole('button', { name: 'Clear notification' }));
    await settle();
    expect(titles()).toEqual([]);
    expect(within(panel()!).getByText('No notifications')).toBeInTheDocument();
  });

  it('moves the panel and the code with its controls', async () => {
    render(<Preview />);
    await settle();
    expect(code()).toContain('notifications={notifications}');
    expect(code()).not.toContain('side=');
    pick('Side', 'Left');
    pick('Backdrop', 'Tint');
    expect(code()).toContain('side="left"');
    expect(code()).toContain('backdrop="tint"');
    fireEvent.click(bell());
    await settle();
    expect(panel()).toHaveAttribute('data-side', 'left');
    expect(panel()).toHaveAttribute('data-backdrop', 'tint');
  });
});
