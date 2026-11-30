import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EXAMPLES } from '@/components/docs/examples';
import { Notifications, usePageNotificationCenter } from '@/components/site/notifications';
import { DOCS_CENTER_KEY, type PageCenter } from '@/lib/notification-center-demo';
import { NOTIFICATION_CENTER_DOCS_PATH, TOASTER_DOCS_PATH } from '@/lib/site';

/**
 * The live examples of the notification center's page: each runs on the page's own controller and
 * center, which the docs pass it, and does what its heading says; the inbox of its own owns a
 * controller and a center of its own.
 */
const route = vi.hoisted(() => ({ path: '/docs' as string | null }));
vi.mock('next/navigation', () => ({ usePathname: () => route.path }));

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

const page: { center: PageCenter | null } = { center: null };
function Probe() {
  page.center = usePageNotificationCenter();
  return null;
}

function Example({ name }: { name: string }) {
  const Component = EXAMPLES[`notification-center/${name}`]!;
  return <Component />;
}

function Docs({ children }: { children?: ReactNode }) {
  return (
    <Notifications centerPath={NOTIFICATION_CENTER_DOCS_PATH}>
      <Probe />
      {children}
    </Notifications>
  );
}

const settle = () => act(async () => {});
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const entries = () => page.center?.getSnapshot().entries ?? [];
const panel = () => document.querySelector<HTMLElement>('[data-cloudlet-center]');

describe('notification center examples', () => {
  it('render nothing until the page center exists, and nothing off the page', async () => {
    route.path = TOASTER_DOCS_PATH;
    render(<Docs><Example name="connect" /></Docs>);
    await settle();
    expect(screen.queryByRole('button', { name: 'Upload a photo' })).toBeNull();
  });

  it('connect: a toast with a description goes to the page center, and the button opens it', async () => {
    render(<Docs><Example name="connect" /></Docs>);
    await settle();
    press('Upload a photo');
    expect(entries()).toMatchObject([{ toast: true, content: { title: 'sunset.jpg is in the cloud' } }]);
    press('Open the center');
    expect(page.center?.getSnapshot().open).toBe(true);
    expect(panel()).not.toBeNull();
    expect(entries()[0]).toMatchObject({ toast: false });
  });

  it('groups: three notifications of one group', async () => {
    render(<Docs><Example name="groups" /></Docs>);
    await settle();
    press('Spot three clouds');
    expect(entries().map((entry) => entry.group)).toEqual(['Sky journal', 'Sky journal', 'Sky journal']);
  });

  it('backend: center.add with ids and times, no toast; the same ids again are a conflict', async () => {
    render(<Docs><Example name="backend" /></Docs>);
    await settle();
    press('Load from the server');
    expect(entries().map((entry) => entry.content.title)).toEqual(['Wind picked up', 'Fog lifted over the harbour']);
    expect(entries().every((entry) => !entry.toast && entry.time < Date.now() - 30 * 60_000)).toBe(true);
    expect(screen.getByRole('status')).toHaveTextContent('Added 2, no toast');
    press('Load from the server');
    expect(entries()).toHaveLength(2);
    expect(screen.getByRole('status')).toHaveTextContent('Already in the center: id-conflict');
  });

  it('keep: the entry and its Track button come back after a reload through the revive of the example file', async () => {
    const first = render(<Docs><Example name="keep" /></Docs>);
    await settle();
    press('Order a cloud');
    press('Open the center');
    await settle();
    const saved = JSON.parse(localStorage.getItem(DOCS_CENTER_KEY) ?? 'null') as { entries: { title: string; data: unknown }[] };
    expect(saved.entries).toMatchObject([{ title: 'A cloud is on its way', data: 'cloud-delivery' }]);
    first.unmount();

    render(<Docs />);
    await settle();
    const [entry] = entries();
    expect(entry?.content.title).toBe('A cloud is on its way');
    expect(entry?.content.action).toMatchObject({ kind: 'command', label: 'Track' });
  });

  it('form: a question with a form goes to the center, and the answer joins it', async () => {
    render(<Docs><Example name="form" /></Docs>);
    await settle();
    press('Ask a cloud');
    expect(entries()[0]?.content.action).toMatchObject({ kind: 'form', label: 'Send' });
    press('Open the center');
    const field = await screen.findByRole('textbox', { name: /Where to/u });
    fireEvent.change(field, { target: { value: 'the coast' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await settle();
    expect(entries().some((entry) => entry.content.title === 'Drifting to the coast' && !entry.toast)).toBe(true);
  });

  it('a button of your own: its own center, the count in its name, and it opens and closes its panel', async () => {
    render(<Docs><Example name="button" /></Docs>);
    await settle();
    const inbox = () => screen.getByRole('button', { name: /^Inbox/u });
    expect(inbox()).toBeEnabled();
    expect(inbox()).toHaveAccessibleName('Inbox');
    press('Send to the inbox');
    press('Send to the inbox');
    expect(inbox()).toHaveAccessibleName('Inbox, 2 new');
    // Not the page center: it stays empty.
    expect(entries()).toHaveLength(0);
    act(() => inbox().click());
    expect(inbox()).toHaveAttribute('aria-expanded', 'true');
    expect(inbox()).toHaveAccessibleName('Inbox');
    act(() => inbox().click());
    expect(inbox()).toHaveAttribute('aria-expanded', 'false');
  });
});
