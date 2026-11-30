import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NotificationCenter, createNotificationCenter, useNotificationCenter } from '@cloudlet/toast/center';
import type { NotificationCenterController, NotificationCenterProps } from '@cloudlet/toast/center';
import type { ReactNode } from 'react';
import { createCloudlet, type Diagnostic, type ReactCloudletController, type SemanticEvent } from '../../packages/toast/src/index.js';

type Center = NotificationCenterController<ReactNode>;
const controllers: ReactCloudletController[] = [];
const text = (value: string) => ({ kind: 'text' as const, text: value });
const MINUTE = 60_000;

function setup(onDiagnostic?: (diagnostic: Diagnostic) => void) {
  const controller = createCloudlet(onDiagnostic ? { onDiagnostic } : {});
  controllers.push(controller);
  const center = createNotificationCenter(controller);
  const events: SemanticEvent[] = [];
  controller.onEvent((event) => events.push(event));
  return { controller, center, events };
}
/** Three deploys (the newest on top), a mail of its own key and a note without one, older than the deploys. */
function seed(center: Center, deploys = 3) {
  const now = Date.now();
  act(() => {
    center.add({ id: 'note', title: 'Note', description: text('No group'), time: now - 30 * MINUTE });
    center.add({ id: 'mail', title: 'Mail', description: text('One of its kind'), group: 'mail', time: now - 20 * MINUTE });
    for (let index = 1; index <= deploys; index++) {
      center.add({ id: `deploy-${index}`, title: `Deploy ${index}`, description: text(`Build ${index}`), group: 'Deploys', time: now - (10 - index) * MINUTE,
        ...(index === deploys ? { action: { kind: 'command' as const, label: 'Retry deploy', run: () => Promise.resolve() } } : {}) });
    }
  });
}
function Bell({ center }: { center: Center }) {
  const { triggerProps } = useNotificationCenter(center);
  return <button type="button" {...triggerProps}>Bell</button>;
}
function App({ center, ...props }: Omit<NotificationCenterProps, 'center'> & { center: Center }) {
  return <><Bell center={center} /><NotificationCenter center={center} {...props} /></>;
}
function opened(props: Omit<NotificationCenterProps, 'center'> = {}, deploys = 3) {
  const context = setup();
  seed(context.center, deploys);
  render(<App center={context.center} {...props} />);
  act(() => { context.center.open(); });
  return context;
}
const panel = () => screen.getByRole('dialog', { name: 'Notifications' });
const list = () => panel().querySelector<HTMLElement>('.cloudlet-center-list')!;
/** The list's own items: cards and groups. */
const items = () => [...list().children] as HTMLElement[];
const stack = (name = 'Deploys, 3 notifications') => within(panel()).getByRole('group', { name });
const more = () => within(panel()).getByRole('button', { name: /more$/u });
const nameButton = () => within(stack()).getByRole('button', { expanded: true, name: /^Deploys/u });
const showLess = () => within(stack()).getByRole('button', { name: 'Show less' });
const expanded = (center: Center) => center.getSnapshot().groups.find((group) => group.key === 'Deploys')?.expanded;

beforeEach(() => vi.spyOn(document, 'hasFocus').mockReturnValue(true));
afterEach(() => {
  cleanup();
  controllers.splice(0).forEach((instance) => instance.dispose());
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('NotificationCenter groups', () => {
  it('draws a group of three as a collapsed stack: the top card, two edges and the button that names the rest', () => {
    const { center } = opened();
    // The stack stands where its newest notification does, the single cards after it.
    expect(items()).toHaveLength(3);
    const [group, mail, note] = items();
    expect(group).toHaveClass('cloudlet-center-group');
    expect(group).toHaveAttribute('data-expanded', 'false');
    expect(within(group!).getByRole('group')).toBe(stack());
    // A keyed notification alone and one without a key are plain cards with their clear button.
    for (const [card, title] of [[mail, 'Mail'], [note, 'Note']] as const) {
      expect(card).toHaveClass('cloudlet-card');
      expect(within(card!).getByRole('heading', { level: 3, name: title })).toBeInTheDocument();
      expect(within(card!).getByRole('button', { name: 'Clear notification' })).toBeInTheDocument();
      expect(card!.querySelector('[role="group"]')).toBeNull();
    }

    const cards = [...stack().querySelectorAll<HTMLElement>('.cloudlet-center-group-list > li')];
    expect(cards).toHaveLength(3);
    const [top, first, second] = cards;
    expect(top).toHaveAttribute('data-cloudlet-place', 'top');
    expect(within(top!).getByRole('heading', { level: 3, name: 'Deploy 3' })).toBeInTheDocument();
    expect(within(top!).getByText('Build 3')).toBeInTheDocument();
    // The edges have nothing to read, take no focus and no pointer.
    for (const edge of [first, second]) {
      expect(edge).toHaveAttribute('data-cloudlet-place', 'edge');
      expect(edge).toHaveClass('cloudlet-card', 'cloudlet-center-edge');
      expect(edge).toHaveAttribute('aria-hidden', 'true');
      expect(edge).toHaveAttribute('inert');
    }
    expect(within(stack()).getAllByRole('listitem')).toEqual([top]);
    expect(more()).toHaveTextContent('Deploys · 2 more');
    expect(more()).toHaveAttribute('aria-expanded', 'false');
    expect(within(stack()).queryByRole('button', { name: 'Show less' })).toBeNull();
    expect(expanded(center)).toBe(false);
  });

  it('shows at most two edges: a stack of two has one, a stack of five two and the rest in its count', () => {
    opened({}, 2);
    expect(stack('Deploys, 2 notifications').querySelectorAll('[data-cloudlet-place="edge"]')).toHaveLength(1);
    expect(stack('Deploys, 2 notifications').closest('li')).toHaveAttribute('data-peeks', '1');
    expect(more()).toHaveTextContent('Deploys · 1 more');
    cleanup();
    opened({}, 5);
    expect(stack('Deploys, 5 notifications').querySelectorAll('.cloudlet-center-group-list > li')).toHaveLength(3);
    expect(stack('Deploys, 5 notifications').closest('li')).toHaveAttribute('data-peeks', '2');
    expect(more()).toHaveTextContent('Deploys · 4 more');
  });

  it('keeps the top card readable and its actions inert, out of Tab: the stack is one stop, its button', async () => {
    const user = userEvent.setup();
    opened();
    const top = stack().querySelector<HTMLElement>('[data-cloudlet-place="top"]')!;
    const action = top.querySelector<HTMLElement>('[data-cloudlet-control="action"]')!;
    expect(action).toHaveTextContent('Retry deploy');
    expect(action.closest('.cloudlet-actions')).toHaveAttribute('inert');
    expect(top).not.toHaveAttribute('inert');
    // No clear button on the top card: the time stays (the stack's own clear comes later).
    expect(top.querySelector('[data-cloudlet-control="clear"]')).toBeNull();
    expect(top.querySelector('time')).toBeInTheDocument();

    // Every control of the top card is under an inert part (user-event's Tab does not know inert;
    // the browsers' Tab order is the end-to-end tests' to hold).
    const controls = [...top.querySelectorAll('button, a[href], input, textarea')];
    expect(controls).not.toHaveLength(0);
    expect(controls.every((control) => control.closest('[inert]'))).toBe(true);
    const focusable = [...stack().querySelectorAll('button')].filter((control) => !control.closest('[inert]'));
    expect(focusable).toEqual([more()]);
    act(() => { more().focus(); });
    await user.tab();
    expect(within(items()[1]!).getByRole('button', { name: 'Clear notification' })).toHaveFocus();
  });

  it('expands on a click on the top card, an edge or the button, and collapses with Show less and the name', async () => {
    const user = userEvent.setup();
    const { center, events } = opened();
    const before = events.length;
    await user.click(within(stack()).getByText('Build 3'));
    expect(expanded(center)).toBe(true);
    const group = items()[0]!;
    expect(group).toHaveAttribute('data-expanded', 'true');
    expect(group).not.toHaveAttribute('data-peeks');
    // A heading row over every card of the group, each a level deeper than a single card.
    expect(within(stack()).getByRole('heading', { level: 3 })).toHaveTextContent('Deploys 3');
    expect(nameButton().querySelector('.cloudlet-center-group-count')).toHaveTextContent('3');
    expect(within(stack()).getAllByRole('heading', { level: 4 }).map((heading) => heading.textContent)).toEqual(['Deploy 3', 'Deploy 2', 'Deploy 1']);
    const cards = within(stack()).getAllByRole('listitem');
    expect(cards).toHaveLength(3);
    for (const card of cards) {
      expect(card).not.toHaveAttribute('data-cloudlet-place');
      expect(card).not.toHaveAttribute('inert');
      expect(card).not.toHaveAttribute('aria-hidden');
      expect(within(card).getByRole('button', { name: 'Clear notification' })).toBeInTheDocument();
    }
    expect(cards[0]!.querySelector('.cloudlet-actions')).not.toHaveAttribute('inert');
    expect(within(stack()).queryByRole('button', { name: /more$/u })).toBeNull();

    await user.click(showLess());
    expect(expanded(center)).toBe(false);
    expect(within(stack()).queryByRole('heading', { level: 4 })).toBeNull();
    // An edge takes no pointer in a browser; a click that reaches it expands too.
    fireEvent.click(stack().querySelector('[data-cloudlet-place="edge"]')!);
    expect(expanded(center)).toBe(true);
    await user.click(nameButton());
    expect(expanded(center)).toBe(false);
    await user.click(more());
    expect(expanded(center)).toBe(true);
    // A double click on the name collapses once: its second click, on the stack now, expands nothing.
    await user.dblClick(nameButton());
    expect(expanded(center)).toBe(false);
    fireEvent.click(stack().querySelector('[data-cloudlet-place="top"]')!, { detail: 2 });
    expect(expanded(center)).toBe(false);
    // Expanding and collapsing are the person's own, without events of the controller.
    expect(events.slice(before)).toEqual([]);
  });

  it('moves focus from the button to the name when it expands and back to the button when it collapses, from the keyboard', async () => {
    const user = userEvent.setup();
    opened();
    act(() => { more().focus(); });
    await user.keyboard('{Enter}');
    expect(nameButton()).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(more()).toHaveFocus();
    await user.keyboard(' ');
    expect(nameButton()).toHaveFocus();
    // Tab goes on to Show less and then to the cards of the group.
    await user.tab();
    expect(showLess()).toHaveFocus();
    await user.tab();
    expect(within(within(stack()).getAllByRole('listitem')[0]!).getByRole('button', { name: 'Clear notification' })).toHaveFocus();
    await user.tab({ shift: true });
    await user.keyboard('{Enter}');
    expect(more()).toHaveFocus();
  });

  it('leaves focus where it is when the pressed spot stays: a click on the stack with focus elsewhere', async () => {
    const user = userEvent.setup();
    const { center } = opened();
    const heading = within(panel()).getByRole('heading', { level: 2, name: 'Notifications' });
    expect(heading).toHaveFocus();
    // The pointer presses the stack's surface, not one of its controls: focus stays on the heading.
    fireEvent.click(stack().querySelector('.cloudlet-center-group-list')!);
    expect(expanded(center)).toBe(true);
    expect(heading).toHaveFocus();
    await user.click(showLess());
    expect(more()).toHaveFocus();
  });

  it('turns a keyed card into a stack when a second one arrives, and back into a card when one is cleared', async () => {
    const user = userEvent.setup();
    const { center } = setup();
    act(() => { center.add({ id: 'one', title: 'One', description: text('First'), group: 'Deploys', time: Date.now() - MINUTE }); });
    render(<App center={center} />);
    act(() => { center.open(); });
    expect(within(panel()).queryByRole('group')).toBeNull();
    const clear = within(items()[0]!).getByRole('button', { name: 'Clear notification' });
    act(() => { clear.focus(); });
    act(() => { center.add({ id: 'two', title: 'Two', description: text('Second'), group: 'Deploys' }); });
    expect(stack('Deploys, 2 notifications')).toBeInTheDocument();
    expect(items()).toHaveLength(1);
    // The card that had focus went behind the stack: focus goes to the stack's button.
    expect(more()).toHaveFocus();

    await user.click(more());
    const [, older] = within(stack('Deploys, 2 notifications')).getAllByRole('listitem');
    await user.click(within(older!).getByRole('button', { name: 'Clear notification' }));
    // The group shrank to one: a plain card again, no group, no copy leaving for the one that stayed.
    // Nothing followed the cleared card, so focus goes to the heading, as after the last card.
    expect(within(panel()).queryByRole('group')).toBeNull();
    expect(items()).toHaveLength(1);
    expect(within(items()[0]!).getByRole('heading', { level: 3, name: 'Two' })).toBeInTheDocument();
    expect(within(panel()).getByRole('heading', { level: 2, name: 'Notifications' })).toHaveFocus();
    expect(panel().querySelector('.cloudlet-center-exits')!.children).toHaveLength(1);
    expect(panel().querySelector('.cloudlet-center-exits')!.firstElementChild).toHaveTextContent('One');
  });

  it('hands focus from a cleared card of an expanded group to the next card, and from the last one to what follows the group', async () => {
    const user = userEvent.setup();
    const { center } = opened();
    await user.click(more());
    const clearOf = (title: string) => within(within(panel()).getByRole('heading', { level: 4, name: title }).closest('li')!).getByRole('button', { name: 'Clear notification' });
    await user.click(clearOf('Deploy 2'));
    expect(clearOf('Deploy 1')).toHaveFocus();
    await user.click(clearOf('Deploy 1'));
    // The group of one left is a card again; focus goes on to the next item of the list.
    expect(within(items()[1]!).getByRole('button', { name: 'Clear notification' })).toHaveFocus();
    expect(within(items()[1]!).getByRole('heading', { level: 3, name: 'Mail' })).toBeInTheDocument();
    expect(center.getSnapshot().entries.map((entry) => entry.handle.id)).toEqual(['deploy-3', 'mail', 'note']);
  });

  it('collapses every group when the center opens again', async () => {
    const user = userEvent.setup();
    const { center } = opened();
    await user.click(more());
    expect(expanded(center)).toBe(true);
    act(() => { center.close(); });
    act(() => { center.open(); });
    expect(items()[0]).toHaveAttribute('data-expanded', 'false');
    expect(more()).toBeInTheDocument();
  });

  it('takes its own labels and parts; a broken formatter falls back once with a diagnostic', () => {
    const diagnostics: Diagnostic[] = [];
    const { center } = setup((diagnostic) => diagnostics.push(diagnostic));
    seed(center);
    const broken = () => { throw new Error('broken'); };
    const classNames = { group: 'app-group', 'group-list': 'app-list', edge: 'app-edge', more: 'app-more', 'group-header': 'app-header', 'group-title': 'app-title', 'show-less': 'app-less' };
    const { rerender } = render(<App center={center} classNames={classNames}
      labels={{ group: (key) => key.toUpperCase(), more: (label, count) => `${count} more in ${label}`, stack: broken, showLess: 'Fewer' }} />);
    act(() => { center.open(); });
    expect(stack('DEPLOYS, 3 notifications').closest('li')).toHaveClass('cloudlet-center-group', 'app-group');
    expect(stack('DEPLOYS, 3 notifications').querySelector('.cloudlet-center-group-list')).toHaveClass('app-list');
    expect(stack('DEPLOYS, 3 notifications').querySelectorAll('.app-edge')).toHaveLength(2);
    const button = within(panel()).getByRole('button', { name: '2 more in DEPLOYS' });
    expect(button).toHaveClass('cloudlet-center-more', 'app-more');
    fireEvent.click(button);
    expect(stack('DEPLOYS, 3 notifications').querySelector('.cloudlet-center-group-header')).toHaveClass('app-header');
    expect(within(stack('DEPLOYS, 3 notifications')).getByRole('button', { name: 'DEPLOYS 3' })).toHaveClass('app-title');
    expect(within(stack('DEPLOYS, 3 notifications')).getByRole('button', { name: 'Fewer' })).toHaveClass('cloudlet-center-show-less', 'app-less');
    rerender(<App center={center} labels={{ stack: broken }} />);
    expect(diagnostics.filter((item) => item.code === 'formatter-error')).toHaveLength(1);
  });
});

describe('NotificationCenter groups: places and swipes', () => {
  function rules(): Record<string, string> {
    const sheet = document.querySelector<HTMLStyleElement>('style[data-cloudlet-center-motion]')?.sheet;
    const result: Record<string, string> = {};
    for (const rule of sheet?.cssRules ?? []) {
      const style = rule as CSSStyleRule;
      result[style.selectorText.replace(/^#cloudlet-center-\d+\s*/u, '') || ':root'] = style.style.cssText;
    }
    return result;
  }
  const step = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  let stamp = 0;
  function wheel(target: Element, deltaX: number) {
    const event = new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaX, deltaY: 0 });
    Object.defineProperty(event, 'timeStamp', { value: stamp += 16 });
    act(() => { target.dispatchEvent(event); });
    return event;
  }
  const stream = (target: Element, deltaX: number, count: number) => Array.from({ length: count }, () => wheel(target, deltaX));

  beforeEach(() => { vi.useFakeTimers({ toFake: ['performance', 'requestAnimationFrame', 'cancelAnimationFrame', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] }); });

  it('writes the stack geometry from the motion constants, overrides included, as CSSOM rules', async () => {
    const { center } = setup();
    seed(center);
    const { rerender } = render(<App center={center} />);
    act(() => { center.open(); });
    await step(1000);
    expect(rules()[':root']).toContain('--cloudlet-center-stack-step: 8px');
    expect(rules()[':root']).toContain('--cloudlet-center-stack-shrink: 0.05');
    rerender(<App center={center} motion={{ overrides: { stack: { step: 10, shrink: -1 } } }} />);
    expect(rules()[':root']).toContain('--cloudlet-center-stack-step: 10px');
    // Out of range keeps the default.
    expect(rules()[':root']).toContain('--cloudlet-center-stack-shrink: 0.05');
    expect(document.querySelectorAll('[style]')).toHaveLength(0);
  });

  it('clears nothing with a swipe away from the edge over a collapsed stack; a card of an expanded group swipes as one', async () => {
    const { center, events } = opened();
    const before = events.length;
    await step(1000);
    const top = stack().querySelector('[data-cloudlet-place="top"]')!;
    const key = top.getAttribute('data-cloudlet-motion-key')!;
    expect(stream(within(top as HTMLElement).getByText('Build 3'), 3, 40).every((event) => event.defaultPrevented)).toBe(true);
    expect(rules()[`[data-cloudlet-motion-key="${key}"]`] ?? '').toBe('');
    await step(1000);
    expect(center.getSnapshot().entries).toHaveLength(5);
    expect(events.slice(before)).toEqual([]);

    act(() => { (more() as HTMLButtonElement).click(); });
    await step(1000);
    const card = within(stack()).getByRole('heading', { level: 4, name: 'Deploy 2' }).closest('li')!;
    stream(within(card).getByText('Build 2'), 3, 40);
    expect(center.getSnapshot().entries.map((entry) => entry.handle.id)).not.toContain('deploy-2');
    expect(events).toContainEqual(expect.objectContaining({ type: 'closed', reason: 'swipe', source: 'user' }));
    // Its copy leaves from where the card stood in the group, not from the top of the list.
    const copy = panel().querySelector<HTMLElement>('.cloudlet-center-exits > .cloudlet-card')!;
    expect(copy).toHaveTextContent('Deploy 2');
    expect(copy).not.toHaveAttribute('data-cloudlet-place');
    await step(1000);
    expect(panel().querySelector('.cloudlet-center-exits')!.children).toHaveLength(0);
  });

  it('expands and collapses at once: nothing in the list moves and no card grows in', async () => {
    const { center } = opened();
    await step(1000);
    act(() => { (more() as HTMLButtonElement).click(); });
    expect(Object.entries(rules()).filter(([selector, declarations]) => selector.includes('motion-key') && declarations !== '')).toEqual([]);
    await step(1000);
    act(() => { (showLess() as HTMLButtonElement).click(); });
    expect(Object.entries(rules()).filter(([selector, declarations]) => selector.includes('motion-key') && declarations !== '')).toEqual([]);
    expect(expanded(center)).toBe(false);
    // An arrival into the open center still grows in at the top.
    act(() => { center.add({ id: 'late', title: 'Late', description: text('New') }); });
    const late = within(items()[0]!).getByRole('heading', { level: 3, name: 'Late' }).closest('li')!;
    expect(rules()[`[data-cloudlet-motion-key="${late.getAttribute('data-cloudlet-motion-key')}"]`]).toMatch(/scale/u);
  });
});
