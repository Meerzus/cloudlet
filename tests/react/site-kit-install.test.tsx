import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { InstallSection } from '../../apps/site/src/components/kit/install-section';
import { StarSection } from '../../apps/site/src/components/kit/star-section';
import { GITHUB_URL, registryCommand, registryUrlCommand } from '../../apps/site/src/lib/site';

const page = vi.hoisted(() => ({ show: vi.fn() }));
vi.mock('../../apps/site/src/components/site/notifications', async (original) => ({
  ...(await original<typeof import('../../apps/site/src/components/site/notifications')>()),
  usePageNotifications: () => page,
}));

let reduced = false;
beforeEach(() => {
  page.show.mockReset();
  reduced = false;
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('reduce') ? reduced : false,
    media: query,
    addEventListener() {},
    removeEventListener() {},
  }));
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
});
afterEach(() => {
  // Unmount first: the theme's listener lets go of matchMedia on its way out.
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const section = () => {
  const view = render(<InstallSection />);
  const byLabel = (label: string | RegExp) =>
    [...view.container.querySelectorAll<HTMLElement>('button, input')].find((element) => {
      const name = element.getAttribute('aria-label') ?? element.textContent ?? '';
      return typeof label === 'string' ? name === label : label.test(name);
    })!;
  return { ...view, byLabel, active: () => view.container.querySelector<HTMLElement>('.ki-snippet[data-active]')! };
};

describe('the install section on the kit landing', () => {
  it('runs nothing by itself', () => {
    section();
    expect(page.show).not.toHaveBeenCalled();
  });

  it('Run and Enter in the title send the notification the code shows (no flight under reduced motion)', () => {
    reduced = true;
    const view = section();
    const title = view.byLabel(/Notification title/) as HTMLInputElement;
    fireEvent.change(title, { target: { value: 'Deployed' } });
    act(() => view.byLabel('Kind: success. Change').click());
    // The title is an input in the code; the kind a button that cycles.
    expect(title.value).toBe('Deployed');
    expect(view.active().textContent).toContain('controller.show({ title: "", kind: "info" });');
    act(() => view.byLabel('Run').click());
    expect(page.show).toHaveBeenLastCalledWith({ title: 'Deployed', kind: 'info' });
    fireEvent.keyDown(title, { key: 'Enter' });
    expect(page.show).toHaveBeenCalledTimes(2);
  });

  it('an empty title runs, shows and copies the starting one: the field shows it as its placeholder', async () => {
    reduced = true;
    const writeText = vi.fn(() => Promise.resolve());
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    const view = section();
    const title = view.byLabel(/Notification title/) as HTMLInputElement;
    fireEvent.change(title, { target: { value: '   ' } });
    fireEvent.change(title, { target: { value: '' } });
    expect(title.placeholder).toBe('Saved');
    act(() => view.byLabel('Run').click());
    expect(page.show).toHaveBeenLastCalledWith({ title: 'Saved', kind: 'success' });
    await act(async () => view.byLabel('Copy the Toaster code').click());
    expect(writeText).toHaveBeenLastCalledWith(expect.stringContaining('controller.show({ title: "Saved", kind: "success" });'));
  });

  it('a title or note of only spaces gives way to its placeholder on Enter and on blur, and sizes the field by it', async () => {
    reduced = true;
    const user = userEvent.setup();
    const view = section();
    const title = view.byLabel(/Notification title/) as HTMLInputElement;
    fireEvent.change(title, { target: { value: '   ' } });
    expect(title.size).toBe('Saved'.length);
    fireEvent.keyDown(title, { key: 'Enter' });
    expect(title.value).toBe('');
    expect(page.show).toHaveBeenLastCalledWith({ title: 'Saved', kind: 'success' });
    fireEvent.change(title, { target: { value: '  ' } });
    fireEvent.blur(title);
    expect(title.value).toBe('');
    await user.click(view.byLabel('Notification center'));
    const note = view.byLabel(/notification for the center/) as HTMLInputElement;
    fireEvent.change(note, { target: { value: '   ' } });
    expect(note.size).toBe(note.placeholder.length);
    fireEvent.keyDown(note, { key: 'Enter' });
    expect(note.value).toBe('');
    fireEvent.change(note, { target: { value: ' ' } });
    fireEvent.blur(note);
    expect(note.value).toBe('');
    // Text with spaces around it is left as typed.
    fireEvent.change(note, { target: { value: ' Backup ' } });
    fireEvent.blur(note);
    expect(note.value).toBe(' Backup ');
  });

  it("blurs the item's name in only after a switch, not on the first render", () => {
    const view = section();
    expect(view.container.querySelector('.ki-adds')).not.toHaveClass('kit-swap');
    act(() => view.byLabel('Color palette').click());
    expect(view.container.querySelector('.ki-adds')).toHaveClass('kit-swap');
  });

  it('follows the switch: the command, the address and the code of the chosen component', () => {
    const view = section();
    const text = () => view.container.textContent ?? '';
    expect(view.byLabel(`Copy command: ${registryCommand('toaster')}`)).toBeDefined();
    expect(view.byLabel(`Copy command: ${registryUrlCommand('toaster')}`)).toBeDefined();
    expect(text()).toContain('@cloudlet/toast from npm');
    act(() => view.byLabel('Color palette').click());
    expect(view.byLabel(`Copy command: ${registryUrlCommand('color-palette')}`)).toBeDefined();
    expect(view.active().textContent).toContain('<ColorPalette colors={colors} onChange={setColors} />');
    expect(view.active().querySelector('.color-palette')).not.toBeNull();
    // The others stay in place for the height, out of reach.
    const hidden = [...view.container.querySelectorAll<HTMLElement>('.ki-snippet:not([data-active])')];
    expect(hidden).toHaveLength(4);
    for (const snippet of hidden) expect(snippet.hasAttribute('inert')).toBe(true);
    act(() => view.byLabel('Color picker').click());
    expect(view.active().querySelector('.color-picker')).not.toBeNull();
    act(() => view.byLabel('Onboarding').click());
    expect(view.byLabel(`Copy command: ${registryUrlCommand('onboarding')}`)).toBeDefined();
    expect(view.active().textContent).toContain('<Onboarding steps={steps} open={open} onOpenChange={setOpen} />');
    expect(view.active().textContent).toContain('Start tour');
    act(() => view.byLabel('Notification center').click());
    expect(view.byLabel(`Copy command: ${registryUrlCommand('notification-center')}`)).toBeDefined();
    expect(view.active().textContent).toContain('const center = useNotificationCenter();');
    expect(view.active().textContent).toContain('<NotificationCenterButton center={center} count={unread} />');
    expect(view.active().textContent).toContain('<NotificationCenter center={center} notifications={items}');
  });

  it("adds the line's notification to the snippet's own list on Run and Enter, the bell counts it unread and opens the center, and the page's Toaster is never asked", async () => {
    const user = userEvent.setup();
    vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    const view = section();
    const bell = () => view.active().querySelector<HTMLButtonElement>('.notification-center-button');
    const status = () => view.container.querySelector('[role="status"]')!;
    await user.click(view.byLabel('Notification center'));
    expect(bell()).toBeEnabled();
    expect(bell()).toHaveAccessibleName('Notifications');
    const run = [...view.active().querySelectorAll('button')].find((button) => button.textContent === 'Run')!;
    expect(run).toBeEnabled();
    const title = view.byLabel(/notification for the center/) as HTMLInputElement;
    fireEvent.change(title, { target: { value: 'Backup done' } });
    expect(view.active().textContent).toContain('setItems((list) => [{ id: crypto.randomUUID(), title: "", time: Date.now(), read: false }, ...list]);');
    await user.click(run);
    expect(bell()).toHaveAccessibleName('Notifications, 1 unread');
    expect(status()).toHaveTextContent('Added to the notification center, 1 unread');
    fireEvent.keyDown(title, { key: 'Enter' });
    expect(bell()).toHaveAccessibleName('Notifications, 2 unread');
    // No toast: the line adds to the snippet's own list, which the page's controller never sees.
    expect(page.show).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).toBeNull();
    await user.click(bell()!);
    const dialog = screen.getByRole('dialog', { name: 'Notifications' });
    expect(within(dialog).getAllByText('Backup done')).toHaveLength(2);
    expect(bell()).toHaveAttribute('aria-expanded', 'true');
    // Seen in the open center: onRead marks them read and the count goes.
    expect(bell()).toHaveAccessibleName('Notifications');
    // Leaving the segment closes its center.
    await user.click(view.byLabel('Toaster'));
    expect(view.container.querySelector('.notification-center-button')).toHaveAttribute('aria-expanded', 'false');
    // The section's end takes its center with it.
    view.unmount();
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('the Star section', () => {
  it('links to the repository, with the count only from 100 stars, and gives the command once more', () => {
    const few = renderToStaticMarkup(<StarSection stars={42} />);
    expect(few).toContain(`href="${GITHUB_URL}"`);
    expect(few).toContain('aria-label="Star on GitHub"');
    expect(few).not.toContain('ks-star-number');
    expect(few).toContain(`Copy command: ${registryCommand('toaster')}`);
    const many = renderToStaticMarkup(<StarSection stars={1234} />);
    expect(many).toContain('aria-label="Star on GitHub, 1.2k stars"');
    expect(many).toContain('>1.2k<');
  });
});
