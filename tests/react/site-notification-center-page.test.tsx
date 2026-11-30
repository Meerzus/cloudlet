import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { StrictMode, type ReactNode } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactCloudletController } from '@cloudlet/toast';
import { NotificationCenterPreviewStage } from '@/components/docs/notification-center-preview-stage';
import { Notifications, usePageNotificationCenter, usePageNotifications } from '@/components/site/notifications';
import type { CodeTable } from '@/lib/code-table';
import { codeTable } from '@/lib/code-tokens';
import { DEMO_GROUP, DOCS_CENTER_KEY, type PageCenter } from '@/lib/notification-center-demo';
import { notificationCenterCodes } from '@/lib/notification-center-settings';
import { NOTIFICATION_CENTER_DOCS_PATH, TOASTER_DOCS_PATH } from '@/lib/site';

// jsdom has no ResizeObserver: the segmented control's sliding highlight re-measures on it.
globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };

/**
 * The docs' page controller on the notification center's page: a controller of its own with a
 * center and its storage, only on that page, created and disposed with it; and the Preview there,
 * whose buttons send to that center and whose controls move the page's panel and the code.
 */
const route = vi.hoisted(() => ({ path: '/docs' as string | null }));
vi.mock('next/navigation', () => ({ usePathname: () => route.path }));

let codes: CodeTable;
beforeAll(async () => {
  codes = await codeTable(notificationCenterCodes());
});

beforeEach(() => {
  route.path = NOTIFICATION_CENTER_DOCS_PATH;
  localStorage.clear();
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} }));
});
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** What the page's components see: the page controller and its center. */
const seen: { controller: ReactCloudletController | null; center: PageCenter | null } = { controller: null, center: null };
function Probe() {
  seen.controller = usePageNotifications();
  seen.center = usePageNotificationCenter();
  return null;
}

function Docs({ children, centerPath = NOTIFICATION_CENTER_DOCS_PATH }: { children?: ReactNode; centerPath?: string }) {
  return (
    <Notifications centerPath={centerPath}>
      <Probe />
      {children}
    </Notifications>
  );
}

/** Microtasks: the center reads its storage and writes it in one. */
const settle = () => act(async () => {});
const bell = () => screen.getByRole('button', { name: /^Notifications/u });
const send = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const pick = (group: string, option: string) => fireEvent.click(within(screen.getByRole('group', { name: group })).getByRole('radio', { name: option }));
const code = () => document.querySelector('.docs-preview pre')?.textContent;
const stored = () => JSON.parse(localStorage.getItem(DOCS_CENTER_KEY) ?? 'null') as { entries: { title: string }[] } | null;

describe('docs page controller', () => {
  it('connects a center to the controller on the notification center page only', async () => {
    const view = render(<Docs />);
    await settle();
    const first = seen.controller;
    const center = seen.center;
    expect(first).not.toBeNull();
    expect(center).not.toBeNull();
    expect(center?.add({ title: 'Mist over the bay' })).toMatchObject({ status: 'created' });

    // Leaving for the Toaster's page: the page's controller and its center are gone, a new controller has none.
    route.path = TOASTER_DOCS_PATH;
    view.rerender(<Docs />);
    await settle();
    expect(seen.center).toBeNull();
    expect(seen.controller).not.toBeNull();
    expect(seen.controller).not.toBe(first);
    expect(center?.add({ title: 'Mist over the bay' })).toMatchObject({ status: 'rejected', reason: 'disposed' });

    // Coming back: a new controller with a new center.
    route.path = `${NOTIFICATION_CENTER_DOCS_PATH}/`;
    view.rerender(<Docs />);
    await settle();
    expect(seen.center).not.toBeNull();
    expect(seen.center).not.toBe(center);
  });

  it('never connects a center where the layout names no page for it', async () => {
    render(<Notifications><Probe /></Notifications>);
    await settle();
    expect(seen.controller).not.toBeNull();
    expect(seen.center).toBeNull();
  });

  it('keeps exactly one live center under Strict Mode', async () => {
    render(
      <StrictMode>
        <Docs />
      </StrictMode>,
    );
    await settle();
    expect(seen.center?.add({ title: 'Cirrus at dawn' })).toMatchObject({ status: 'created' });
    await settle();
    expect(seen.center?.getSnapshot().entries).toHaveLength(1);
    expect(stored()?.entries.map((entry) => entry.title)).toEqual(['Cirrus at dawn']);
  });

  it('keeps the page center in storage across a reload, with the demo button given back', async () => {
    const first = render(<Docs><NotificationCenterPreviewStage codes={codes} /></Docs>);
    await settle();
    send('Send a notification');
    // The live toast goes to the center when its time is up; open the center to take it now.
    act(() => void seen.center?.open());
    await settle();
    expect(stored()?.entries.map((entry) => entry.title)).toEqual(['Rain on the way']);
    first.unmount();
    // Disposing the page's controller leaves the storage as it was.
    expect(stored()?.entries).toHaveLength(1);

    render(<Docs />);
    await settle();
    const [entry] = seen.center?.getSnapshot().entries ?? [];
    expect(entry?.content.title).toBe('Rain on the way');
    expect(entry?.content.action).toMatchObject({ kind: 'command', label: 'Remind me' });
  });
});

describe('docs notification center preview', () => {
  it('sends a toast that goes to the center, a group of three and a notification from the backend', async () => {
    render(<Docs><NotificationCenterPreviewStage codes={codes} /></Docs>);
    await settle();
    expect(bell()).toBeEnabled();
    expect(bell()).toHaveAccessibleName('Notifications');

    send('Send a notification');
    const one = seen.center?.getSnapshot().entries ?? [];
    expect(one).toHaveLength(1);
    expect(one[0]).toMatchObject({ toast: true, group: null });

    send('Send a group');
    const grouped = (seen.center?.getSnapshot().entries ?? []).filter((entry) => entry.group === DEMO_GROUP);
    expect(grouped).toHaveLength(3);

    send('From your backend');
    const backend = seen.center?.getSnapshot().entries.find((entry) => entry.content.title === 'Storm warning lifted');
    expect(backend).toMatchObject({ toast: false });
    expect(backend!.time).toBeLessThan(Date.now() - 10 * 60_000);
    expect(bell()).toHaveAccessibleName(`Notifications, ${seen.center?.getSnapshot().unseen} new`);
    expect(seen.center?.getSnapshot().unseen).toBeGreaterThan(0);
  });

  it('opens the page panel with the bell, moves it with the controls, and the code follows', async () => {
    render(<Docs><NotificationCenterPreviewStage codes={codes} /></Docs>);
    await settle();
    expect(code()).toBe('<NotificationCenter center={center} />');
    expect(screen.getByRole('group', { name: 'Notification center settings' })).toBeInTheDocument();

    act(() => bell().click());
    const panel = () => document.querySelector<HTMLElement>('[data-cloudlet-center]');
    expect(bell()).toHaveAttribute('aria-expanded', 'true');
    expect(panel()).toHaveAttribute('data-side', 'right');
    expect(panel()).toHaveAttribute('data-backdrop', 'blur');

    pick('Side', 'Left');
    pick('Backdrop', 'Tint');
    expect(panel()).toHaveAttribute('data-side', 'left');
    expect(panel()).toHaveAttribute('data-backdrop', 'tint');
    expect(code()).toBe('<NotificationCenter center={center} side="left" backdrop="tint" />');
    pick('Backdrop', 'None');
    expect(panel()).toHaveAttribute('data-backdrop', 'none');
    expect(code()).toBe('<NotificationCenter center={center} side="left" backdrop="none" />');
  });

  it('gives the panel back its defaults when the Preview leaves', async () => {
    const view = render(<Docs><NotificationCenterPreviewStage codes={codes} /></Docs>);
    await settle();
    pick('Side', 'Left');
    view.rerender(<Docs />);
    act(() => void seen.center?.open());
    expect(document.querySelector('[data-cloudlet-center]')).toHaveAttribute('data-side', 'right');
  });

  it('waits, disabled, until the page center exists', () => {
    route.path = TOASTER_DOCS_PATH;
    render(<Docs><NotificationCenterPreviewStage codes={codes} /></Docs>);
    for (const name of ['Send a notification', 'Send a group', 'From your backend']) expect(screen.getByRole('button', { name })).toBeDisabled();
    expect(bell()).toBeDisabled();
  });
});
