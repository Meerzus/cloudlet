import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NotificationCenter, useNotificationCenter } from '@cloudlet/toast/center';
import type { NotificationCenterTriggerProps, UseNotificationCenterResult } from '@cloudlet/toast/center';

// A center takes as many buttons as the app spreads the hook's props on: a bell in the header and
// another in a menu. Each of them opens and closes it, a press on any of them is not a press
// outside the panel, and focus goes back to the one that opened it.

/**
 * A button with the hook's props. `merged`: the app's own ref callback passes the element on and
 * returns nothing, a new function at every render, so the hook's ref hears `null` and the element
 * again each time. `connected={false}`: the same button without the hook's props.
 */
function Bell({ trigger, name, merged = false, connected = true, hidden = false }: {
  trigger: NotificationCenterTriggerProps; name: string; merged?: boolean; connected?: boolean; hidden?: boolean;
}) {
  const props = merged ? { ...trigger, ref: (element: HTMLButtonElement | null) => { trigger.ref(element); } } : trigger;
  return <button type="button" {...(connected ? props : {})} hidden={hidden}>{name}</button>;
}
/** The app's latest hook result, for opening and closing as the app and reading the state. */
let state: UseNotificationCenterResult;
const open = () => act(() => state.setOpen(true));
const isOpen = () => state.open;
const button = (name: string) => screen.getByRole('button', { name });
const panel = () => screen.getByRole('dialog', { name: 'Notifications' });
const heading = () => within(panel()).getByRole('heading', { level: 2, name: 'Notifications' });
const search = () => screen.getByRole('textbox', { name: 'Search' });

beforeEach(() => vi.spyOn(document, 'hasFocus').mockReturnValue(true));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe.each([
  ['the hook\'s ref on the button', false],
  ['the hook\'s ref called from the app\'s own ref', true],
])('several buttons of one notification center, %s', (_, merged) => {
  function App({ menu = true, menuConnected = true, hidden, onOpenChange }: {
    menu?: boolean; menuConnected?: boolean; hidden?: 'Header bell' | 'Menu bell'; onOpenChange?: (open: boolean) => void;
  }) {
    const center = useNotificationCenter(onOpenChange ? { onOpenChange } : undefined);
    state = center;
    return <>
      <input aria-label="Search" />
      <Bell trigger={center.triggerProps} name="Header bell" merged={merged} hidden={hidden === 'Header bell'} />
      {menu && <Bell trigger={center.triggerProps} name="Menu bell" merged={merged} connected={menuConnected} hidden={hidden === 'Menu bell'} />}
      <NotificationCenter center={center} notifications={[]} />
    </>;
  }

  it('opens and closes from each of them, once per click: a press on any of them is not a press outside', async () => {
    const user = userEvent.setup();
    const changes = vi.fn();
    render(<App onOpenChange={changes} />);
    for (const [opens, closes] of [['Header bell', 'Menu bell'], ['Menu bell', 'Header bell'], ['Header bell', 'Header bell'], ['Menu bell', 'Menu bell']] as const) {
      changes.mockClear();
      await user.click(button(opens));
      expect(isOpen()).toBe(true);
      // Every button says the center is open and names the panel.
      for (const name of ['Header bell', 'Menu bell']) {
        expect(button(name)).toHaveAttribute('aria-expanded', 'true');
        expect(button(name)).toHaveAttribute('aria-controls', panel().id);
        expect(button(name)).toHaveAttribute('aria-haspopup', 'dialog');
      }
      // The whole press: pointerdown, mousedown, pointerup, mouseup, click.
      await user.click(button(closes));
      expect(isOpen()).toBe(false);
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(changes.mock.calls).toEqual([[true], [false]]);
      for (const name of ['Header bell', 'Menu bell']) {
        expect(button(name)).toHaveAttribute('aria-expanded', 'false');
        expect(button(name)).not.toHaveAttribute('aria-controls');
      }
    }
  });

  it('closes on Escape from any of them', () => {
    render(<App />);
    for (const name of ['Header bell', 'Menu bell']) {
      open();
      act(() => button(name).focus());
      fireEvent.keyDown(button(name), { key: 'Escape' });
      expect(isOpen()).toBe(false);
      expect(button(name)).toHaveFocus();
    }
  });

  it('gives focus back to the button that opened it, after Escape and after its close button', async () => {
    const user = userEvent.setup();
    render(<App />);
    for (const name of ['Header bell', 'Menu bell', 'Header bell']) {
      await user.click(button(name));
      expect(heading()).toHaveFocus();
      await user.keyboard('{Escape}');
      expect(isOpen()).toBe(false);
      expect(button(name)).toHaveFocus();

      await user.click(button(name));
      await user.click(within(panel()).getByRole('button', { name: 'Close notifications' }));
      expect(button(name)).toHaveFocus();
    }
  });

  it('gives focus back to the button that opened it even when focus was elsewhere before', () => {
    render(<App />);
    for (const name of ['Header bell', 'Menu bell']) {
      act(() => search().focus());
      // A click that leaves focus where it was, as on a button in Safari.
      fireEvent.click(button(name));
      expect(heading()).toHaveFocus();
      fireEvent.keyDown(heading(), { key: 'Escape' });
      expect(button(name)).toHaveFocus();
    }
  });

  it('opened by the app, gives focus back to what had it, not to a button', () => {
    render(<App />);
    act(() => search().focus());
    open();
    expect(heading()).toHaveFocus();
    fireEvent.keyDown(heading(), { key: 'Escape' });
    expect(isOpen()).toBe(false);
    expect(search()).toHaveFocus();
  });

  it('does not remember who opened it the time before', async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.click(button('Menu bell'));
    await user.keyboard('{Escape}');
    expect(button('Menu bell')).toHaveFocus();
    act(() => search().focus());
    open();
    fireEvent.keyDown(heading(), { key: 'Escape' });
    expect(search()).toHaveFocus();
  });

  it('with nobody to give focus back to, gives it to the first button a person can reach', () => {
    const { rerender } = render(<App />);
    expect(document.activeElement).toBe(document.body);
    open();
    fireEvent.keyDown(heading(), { key: 'Escape' });
    expect(button('Header bell')).toHaveFocus();

    for (const [hidden, reachable] of [['Menu bell', 'Header bell'], ['Header bell', 'Menu bell']] as const) {
      act(() => (document.activeElement as HTMLElement).blur());
      rerender(<App hidden={hidden} />);
      open();
      fireEvent.keyDown(heading(), { key: 'Escape' });
      expect(screen.getByText(reachable)).toHaveFocus();
    }
  });

  it('forgets a button that left while the center is open: focus goes to what had it before, else to a button that stayed', async () => {
    const user = userEvent.setup();
    const { rerender } = render(<App />);
    act(() => search().focus());
    fireEvent.click(button('Menu bell'));
    rerender(<App menu={false} />);
    expect(isOpen()).toBe(true);
    fireEvent.keyDown(heading(), { key: 'Escape' });
    expect(search()).toHaveFocus();

    // The press itself moved focus to the button that then left: nothing had focus before but it.
    rerender(<App />);
    await user.click(button('Menu bell'));
    rerender(<App menu={false} />);
    await user.keyboard('{Escape}');
    expect(isOpen()).toBe(false);
    expect(button('Header bell')).toHaveFocus();
  });

  it('forgets a button whose ref let it go: a press on it is a press outside again', async () => {
    const user = userEvent.setup();
    const { rerender } = render(<App />);
    await user.click(button('Header bell'));
    rerender(<App menuConnected={false} />);
    // A ref's `null` is settled when the commit is over: the button may come back within it.
    await act(async () => {});
    expect(isOpen()).toBe(true);
    // Escape on it is the page's own, too.
    act(() => button('Menu bell').focus());
    fireEvent.keyDown(button('Menu bell'), { key: 'Escape' });
    expect(isOpen()).toBe(true);
    await user.click(button('Menu bell'));
    expect(isOpen()).toBe(false);

    // Connected again, it toggles again.
    rerender(<App />);
    await user.click(button('Header bell'));
    await user.click(button('Menu bell'));
    expect(isOpen()).toBe(false);
    await user.click(button('Menu bell'));
    expect(isOpen()).toBe(true);
  });

  it('keeps a button to its own center when it is given another hook\'s props', async () => {
    const user = userEvent.setup();
    const centers: UseNotificationCenterResult[] = [];
    function Two({ which }: { which: 0 | 1 }) {
      const first = useNotificationCenter();
      const second = useNotificationCenter();
      centers[0] = first;
      centers[1] = second;
      return <>
        <Bell trigger={(which ? second : first).triggerProps} name="Bell" merged={merged} />
        <NotificationCenter center={first} notifications={[]} labels={{ title: 'First' }} />
        <NotificationCenter center={second} notifications={[]} labels={{ title: 'Second' }} />
      </>;
    }
    const { rerender } = render(<Two which={0} />);
    rerender(<Two which={1} />);
    await act(async () => {});
    act(() => centers[0]!.setOpen(true));
    // The bell is the second center's now: for the first one this press is outside.
    await user.click(button('Bell'));
    expect(centers[0]!.open).toBe(false);
    expect(centers[1]!.open).toBe(true);
    await user.click(button('Bell'));
    expect(centers[1]!.open).toBe(false);
  });

  it('works the same under StrictMode', async () => {
    const user = userEvent.setup();
    render(<StrictMode><App /></StrictMode>);
    await user.click(button('Header bell'));
    await user.click(button('Menu bell'));
    expect(isOpen()).toBe(false);
    await user.click(button('Header bell'));
    await user.keyboard('{Escape}');
    expect(button('Header bell')).toHaveFocus();
  });
});
