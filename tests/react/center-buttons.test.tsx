import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode } from 'react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAgent } from '@cloudlet/agent';
import { NotificationCenter, createNotificationCenter, useNotificationCenter } from '@cloudlet/toast/center';
import type { NotificationCenterController } from '@cloudlet/toast/center';
import { toasterAgent } from '../../packages/toast/src/agent.js';
import { createCloudlet, type ReactCloudletController } from '../../packages/toast/src/index.js';

// A center takes as many buttons as the app spreads the hook's props on: a bell in the header and
// another in a menu. Each of them opens and closes it, a press on any of them is not a press
// outside the panel, and focus goes back to the one that opened it.

type Center = NotificationCenterController<ReactNode>;
const controllers: ReactCloudletController[] = [];

function setup() {
  const controller = createCloudlet();
  controllers.push(controller);
  return { controller, center: createNotificationCenter(controller) };
}
/**
 * A button on the center's hook. `merged`: the app's own ref callback passes the element on and
 * returns nothing, a new function at every render, so the hook's ref hears `null` and the element
 * again each time. `connected={false}`: the same button without the hook's props.
 */
function Bell({ center, name, merged = false, connected = true, hidden = false }: { center: Center; name: string; merged?: boolean; connected?: boolean; hidden?: boolean }) {
  const { triggerProps } = useNotificationCenter(center);
  const props = merged ? { ...triggerProps, ref: (element: HTMLButtonElement | null) => { triggerProps.ref(element); } } : triggerProps;
  return <button type="button" {...(connected ? props : {})} hidden={hidden}>{name}</button>;
}
/** One hook, its props spread on two buttons. */
function Pair({ center, second = true }: { center: Center; second?: boolean }) {
  const { triggerProps } = useNotificationCenter(center);
  return <><button type="button" {...triggerProps}>Desktop bell</button>{second && <button type="button" {...triggerProps}>Mobile bell</button>}</>;
}
const button = (name: string) => screen.getByRole('button', { name });
const panel = () => screen.getByRole('dialog', { name: 'Notifications' });
const heading = () => within(panel()).getByRole('heading', { level: 2, name: 'Notifications' });
const search = () => screen.getByRole('textbox', { name: 'Search' });

beforeEach(() => vi.spyOn(document, 'hasFocus').mockReturnValue(true));
afterEach(() => {
  cleanup();
  controllers.splice(0).forEach((instance) => instance.dispose());
  vi.restoreAllMocks();
});

describe.each([
  ['the hook\'s ref on the button', false],
  ['the hook\'s ref called from the app\'s own ref', true],
])('several buttons of one notification center, %s', (_, merged) => {
  function App({ center, menu = true, menuConnected = true, hidden }: { center: Center; menu?: boolean; menuConnected?: boolean; hidden?: 'Header bell' | 'Menu bell' }) {
    return <>
      <input aria-label="Search" />
      <Bell center={center} name="Header bell" merged={merged} hidden={hidden === 'Header bell'} />
      {menu && <Bell center={center} name="Menu bell" merged={merged} connected={menuConnected} hidden={hidden === 'Menu bell'} />}
      <NotificationCenter center={center} />
    </>;
  }

  it('opens and closes from each of them, once per click: a press on any of them is not a press outside', async () => {
    const user = userEvent.setup();
    const { center } = setup();
    const changes = vi.fn();
    center.subscribe(changes);
    render(<App center={center} />);
    for (const [opens, closes] of [['Header bell', 'Menu bell'], ['Menu bell', 'Header bell'], ['Header bell', 'Header bell'], ['Menu bell', 'Menu bell']] as const) {
      changes.mockClear();
      await user.click(button(opens));
      expect(center.getSnapshot().open).toBe(true);
      // Every button says the center is open and names the panel.
      for (const name of ['Header bell', 'Menu bell']) {
        expect(button(name)).toHaveAttribute('aria-expanded', 'true');
        expect(button(name)).toHaveAttribute('aria-controls', panel().id);
        expect(button(name)).toHaveAttribute('aria-haspopup', 'dialog');
      }
      // The whole press: pointerdown, mousedown, pointerup, mouseup, click.
      await user.click(button(closes));
      expect(center.getSnapshot().open).toBe(false);
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(changes).toHaveBeenCalledTimes(2);
      for (const name of ['Header bell', 'Menu bell']) {
        expect(button(name)).toHaveAttribute('aria-expanded', 'false');
        expect(button(name)).not.toHaveAttribute('aria-controls');
      }
    }
  });

  it('closes on Escape from any of them', () => {
    const { center } = setup();
    render(<App center={center} />);
    for (const name of ['Header bell', 'Menu bell']) {
      act(() => { center.open(); });
      act(() => button(name).focus());
      fireEvent.keyDown(button(name), { key: 'Escape' });
      expect(center.getSnapshot().open).toBe(false);
      expect(button(name)).toHaveFocus();
    }
  });

  it('gives focus back to the button that opened it, after Escape and after its close button', async () => {
    const user = userEvent.setup();
    const { center } = setup();
    render(<App center={center} />);
    for (const name of ['Header bell', 'Menu bell', 'Header bell']) {
      await user.click(button(name));
      expect(heading()).toHaveFocus();
      await user.keyboard('{Escape}');
      expect(center.getSnapshot().open).toBe(false);
      expect(button(name)).toHaveFocus();

      await user.click(button(name));
      await user.click(within(panel()).getByRole('button', { name: 'Close notifications' }));
      expect(button(name)).toHaveFocus();
    }
  });

  it('gives focus back to the button that opened it even when focus was elsewhere before', () => {
    const { center } = setup();
    render(<App center={center} />);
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
    const { center } = setup();
    render(<App center={center} />);
    act(() => search().focus());
    act(() => { center.open(); });
    expect(heading()).toHaveFocus();
    fireEvent.keyDown(heading(), { key: 'Escape' });
    expect(center.getSnapshot().open).toBe(false);
    expect(search()).toHaveFocus();
  });

  it('does not remember who opened it the time before', async () => {
    const user = userEvent.setup();
    const { center } = setup();
    render(<App center={center} />);
    await user.click(button('Menu bell'));
    await user.keyboard('{Escape}');
    expect(button('Menu bell')).toHaveFocus();
    act(() => search().focus());
    act(() => { center.open(); });
    fireEvent.keyDown(heading(), { key: 'Escape' });
    expect(search()).toHaveFocus();
  });

  it('with nobody to give focus back to, gives it to the first button a person can reach', () => {
    const { center } = setup();
    const { rerender } = render(<App center={center} />);
    expect(document.activeElement).toBe(document.body);
    act(() => { center.open(); });
    fireEvent.keyDown(heading(), { key: 'Escape' });
    expect(button('Header bell')).toHaveFocus();

    for (const [hidden, reachable] of [['Menu bell', 'Header bell'], ['Header bell', 'Menu bell']] as const) {
      act(() => (document.activeElement as HTMLElement).blur());
      rerender(<App center={center} hidden={hidden} />);
      act(() => { center.open(); });
      fireEvent.keyDown(heading(), { key: 'Escape' });
      expect(screen.getByText(reachable)).toHaveFocus();
    }
  });

  it('forgets a button that left while the center is open: focus goes to what had it before, else to a button that stayed', async () => {
    const user = userEvent.setup();
    const { center } = setup();
    const { rerender } = render(<App center={center} />);
    act(() => search().focus());
    fireEvent.click(button('Menu bell'));
    rerender(<App center={center} menu={false} />);
    expect(center.getSnapshot().open).toBe(true);
    fireEvent.keyDown(heading(), { key: 'Escape' });
    expect(search()).toHaveFocus();

    // The press itself moved focus to the button that then left: nothing had focus before but it.
    rerender(<App center={center} />);
    await user.click(button('Menu bell'));
    rerender(<App center={center} menu={false} />);
    await user.keyboard('{Escape}');
    expect(center.getSnapshot().open).toBe(false);
    expect(button('Header bell')).toHaveFocus();
  });

  it('forgets a button whose ref let it go: a press on it is a press outside again', async () => {
    const user = userEvent.setup();
    const { center } = setup();
    const { rerender } = render(<App center={center} />);
    await user.click(button('Header bell'));
    rerender(<App center={center} menuConnected={false} />);
    // A ref's `null` is settled when the commit is over: the button may come back within it.
    await act(async () => {});
    expect(center.getSnapshot().open).toBe(true);
    // Escape on it is the page's own, too.
    act(() => button('Menu bell').focus());
    fireEvent.keyDown(button('Menu bell'), { key: 'Escape' });
    expect(center.getSnapshot().open).toBe(true);
    await user.click(button('Menu bell'));
    expect(center.getSnapshot().open).toBe(false);

    // Connected again, it toggles again.
    rerender(<App center={center} />);
    await user.click(button('Header bell'));
    await user.click(button('Menu bell'));
    expect(center.getSnapshot().open).toBe(false);
    await user.click(button('Menu bell'));
    expect(center.getSnapshot().open).toBe(true);
  });

  it('keeps a button to its own center when the hook is given another one', async () => {
    const user = userEvent.setup();
    const first = setup().center;
    const second = setup().center;
    function Two({ center }: { center: Center }) {
      return <><Bell center={center} name="Bell" merged={merged} /><NotificationCenter center={first} /><NotificationCenter center={second} /></>;
    }
    const { rerender } = render(<Two center={first} />);
    rerender(<Two center={second} />);
    act(() => { first.open(); });
    // The bell is the second center's now: for the first one this press is outside.
    await user.click(button('Bell'));
    expect(first.getSnapshot().open).toBe(false);
    expect(second.getSnapshot().open).toBe(true);
    await user.click(button('Bell'));
    expect(second.getSnapshot().open).toBe(false);
  });

  it('works the same under StrictMode', async () => {
    const user = userEvent.setup();
    const { center } = setup();
    render(<StrictMode><App center={center} /></StrictMode>);
    await user.click(button('Header bell'));
    await user.click(button('Menu bell'));
    expect(center.getSnapshot().open).toBe(false);
    await user.click(button('Header bell'));
    await user.keyboard('{Escape}');
    expect(button('Header bell')).toHaveFocus();
  });
});

describe('one hook\'s props on several buttons', () => {
  it('makes each of them a button of the center: each toggles it and takes focus back when it opened it', async () => {
    const user = userEvent.setup();
    const { center } = setup();
    render(<><Pair center={center} /><NotificationCenter center={center} /></>);
    for (const [opens, closes] of [['Desktop bell', 'Mobile bell'], ['Mobile bell', 'Desktop bell']] as const) {
      await user.click(button(opens));
      expect(center.getSnapshot().open).toBe(true);
      await user.click(button(closes));
      expect(center.getSnapshot().open).toBe(false);

      await user.click(button(opens));
      await user.keyboard('{Escape}');
      expect(button(opens)).toHaveFocus();
    }
  });

  it('keeps the one that stays when the other leaves', async () => {
    const user = userEvent.setup();
    const { center } = setup();
    const { rerender } = render(<><Pair center={center} /><NotificationCenter center={center} /></>);
    await user.click(button('Mobile bell'));
    rerender(<><Pair center={center} second={false} /><NotificationCenter center={center} /></>);
    await user.keyboard('{Escape}');
    expect(button('Desktop bell')).toHaveFocus();
    await user.click(button('Desktop bell'));
    await user.click(button('Desktop bell'));
    expect(center.getSnapshot().open).toBe(false);
    rerender(<><Pair center={center} /><NotificationCenter center={center} /></>);
    await user.click(button('Desktop bell'));
    await user.click(button('Mobile bell'));
    expect(center.getSnapshot().open).toBe(false);
  });
});

describe('several buttons and an agent', () => {
  it('leaves focus where the person has it when an agent opens the center, and gives it to no button when the agent closes it', async () => {
    const { controller, center } = setup();
    const agent = createAgent();
    agent.connect(toasterAgent(controller, { center }));
    render(<><input aria-label="Search" /><Bell center={center} name="Header bell" /><Bell center={center} name="Menu bell" /><NotificationCenter center={center} /></>);
    act(() => search().focus());
    await act(async () => { await agent.act({ steps: [{ ref: 'toaster:center', action: 'open' }] }); });
    expect(panel()).toBeInTheDocument();
    expect(search()).toHaveFocus();
    for (const name of ['Header bell', 'Menu bell']) expect(button(name)).toHaveAttribute('aria-expanded', 'true');
    await act(async () => { await agent.act({ steps: [{ ref: 'toaster:center', action: 'close' }] }); });
    expect(center.getSnapshot().open).toBe(false);
    expect(search()).toHaveFocus();
  });
});
