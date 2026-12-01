import { act, cleanup, fireEvent, render, within } from '@testing-library/react';
import { StrictMode } from 'react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NotificationItem } from '@cloudlet/toast/center';
import { createCenterHarness, panel, rules, type CenterHarness, type HarnessProps } from '../support/center-harness.js';

const MINUTE = 60_000;

/** Three deploys (the newest on top), a mail of its own key and a note without one, older than the deploys. */
function seed(deploys = 3): NotificationItem[] {
  const now = Date.now();
  const items: NotificationItem[] = [
    { id: 'note', title: 'Note', description: 'No group', time: now - 30 * MINUTE },
    { id: 'mail', title: 'Mail', description: 'One of its kind', group: 'mail', time: now - 20 * MINUTE },
  ];
  for (let index = 1; index <= deploys; index++) {
    items.push({ id: `deploy-${index}`, title: `Deploy ${index}`, description: `Build ${index}`, group: 'Deploys', time: now - (10 - index) * MINUTE,
      ...(index === deploys ? { actions: [{ id: 'retry', label: 'Retry deploy' }] } : {}) });
  }
  return items;
}
function opened(props: HarnessProps = {}, deploys = 3, items = seed(deploys)): CenterHarness {
  const harness = createCenterHarness(items);
  render(<harness.App {...props} />);
  harness.open();
  return harness;
}
/** The app's list, newest first. */
const ids = (harness: CenterHarness) => [...harness.items()].sort((a, b) => Number(b.time) - Number(a.time)).map((item) => item.id);
const list = () => panel().querySelector<HTMLElement>('.cloudlet-center-list')!;
/** The list's own items: cards and groups. */
const items = () => [...list().children] as HTMLElement[];
const stack = (name = 'Deploys, 3 notifications') => within(panel()).getByRole('group', { name });
const more = () => within(panel()).getByRole('button', { name: /more$/u });
const nameButton = () => within(stack()).getByRole('button', { expanded: true, name: /^Deploys/u });
const showLess = () => within(stack()).getByRole('button', { name: 'Show less' });
const expanded = () => panel().querySelector('.cloudlet-center-group')?.getAttribute('data-expanded') === 'true';

beforeEach(() => vi.spyOn(document, 'hasFocus').mockReturnValue(true));
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('NotificationCenter groups', () => {
  it('draws a group of three as a collapsed stack: the top card, two edges and the button that names the rest', () => {
    opened();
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
    expect(expanded()).toBe(false);
  });

  it('shows at most two edges: a stack of two has one, a stack of five two and the rest hidden behind them and in its count', () => {
    opened({}, 2);
    expect(stack('Deploys, 2 notifications').querySelectorAll('[data-cloudlet-place="edge"]')).toHaveLength(1);
    expect(stack('Deploys, 2 notifications').closest('li')).toHaveAttribute('data-peeks', '1');
    expect(more()).toHaveTextContent('Deploys · 1 more');
    cleanup();
    opened({}, 5);
    const cards = [...stack('Deploys, 5 notifications').querySelectorAll<HTMLElement>('.cloudlet-center-group-list > li')];
    expect(cards.map((card) => card.getAttribute('data-cloudlet-place'))).toEqual(['top', 'edge', 'edge', 'hidden', 'hidden']);
    // The cards behind the edges are there to spread out of the stack, but nothing to read or reach.
    for (const card of cards.slice(3)) {
      expect(card).toHaveAttribute('aria-hidden', 'true');
      expect(card).toHaveAttribute('inert');
      expect(card).not.toHaveClass('cloudlet-center-edge');
    }
    expect(within(stack('Deploys, 5 notifications')).getAllByRole('listitem')).toEqual([cards[0]]);
    expect(stack('Deploys, 5 notifications').closest('li')).toHaveAttribute('data-peeks', '2');
    expect(more()).toHaveTextContent('Deploys · 4 more');
  });

  it('keeps the top card readable and its actions inert, out of Tab: the stack is two stops, its clear button and its button', async () => {
    const user = userEvent.setup();
    opened();
    const top = stack().querySelector<HTMLElement>('[data-cloudlet-place="top"]')!;
    const action = top.querySelector<HTMLElement>('[data-cloudlet-control="action"]')!;
    expect(action).toHaveTextContent('Retry deploy');
    expect(action.closest('.cloudlet-actions')).toHaveAttribute('inert');
    expect(top).not.toHaveAttribute('inert');
    // No clear button of its own on the top card: the stack's clear button shares the time's place.
    expect(top.querySelector('[data-cloudlet-control="clear"]')).toBeNull();
    expect(top.querySelector('.cloudlet-when time')).toBeInTheDocument();
    expect(top.querySelector('.cloudlet-when [data-cloudlet-control="stack-clear"]')).toHaveAccessibleName('Clear Deploys');

    // Every control of the top card is under an inert part (user-event's Tab does not know inert;
    // the browsers' Tab order is the end-to-end tests' to hold).
    const controls = [...top.querySelectorAll('button:not([data-cloudlet-control="stack-clear"]), a[href], input, textarea')];
    expect(controls).not.toHaveLength(0);
    expect(controls.every((control) => control.closest('[inert]'))).toBe(true);
    const focusable = [...stack().querySelectorAll('button')].filter((control) => !control.closest('[inert]'));
    expect(focusable).toEqual([within(stack()).getByRole('button', { name: 'Clear Deploys' }), more()]);
    act(() => { more().focus(); });
    await user.tab();
    expect(within(items()[1]!).getByRole('button', { name: 'Clear notification' })).toHaveFocus();
  });

  it('expands on a click on the top card, an edge or the button, and collapses with Show less and the name', async () => {
    const user = userEvent.setup();
    const { calls } = opened();
    await user.click(within(stack()).getByText('Build 3'));
    expect(expanded()).toBe(true);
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
    expect(expanded()).toBe(false);
    expect(within(stack()).queryByRole('heading', { level: 4 })).toBeNull();
    // An edge takes no pointer in a browser; a click that reaches it expands too.
    fireEvent.click(stack().querySelector('[data-cloudlet-place="edge"]')!);
    expect(expanded()).toBe(true);
    await user.click(nameButton());
    expect(expanded()).toBe(false);
    await user.click(more());
    expect(expanded()).toBe(true);
    // A double click on the name collapses once: its second click, on the stack now, expands nothing.
    await user.dblClick(nameButton());
    expect(expanded()).toBe(false);
    fireEvent.click(stack().querySelector('[data-cloudlet-place="top"]')!, { detail: 2 });
    expect(expanded()).toBe(false);
    // Expanding and collapsing are the panel's own: the app hears nothing of them.
    expect(calls).toEqual({ dismiss: [], clear: [], action: [], read: [] });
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
    // Tab goes on to Show less, Clear and then to the cards of the group.
    await user.tab();
    expect(showLess()).toHaveFocus();
    await user.tab();
    expect(within(stack()).getByRole('button', { name: 'Clear' })).toHaveFocus();
    await user.tab();
    expect(within(within(stack()).getAllByRole('listitem')[0]!).getByRole('button', { name: 'Clear notification' })).toHaveFocus();
    await user.tab({ shift: true });
    await user.tab({ shift: true });
    await user.keyboard('{Enter}');
    expect(more()).toHaveFocus();
  });

  it('leaves focus where it is when the pressed spot stays: a click on the stack with focus elsewhere', async () => {
    const user = userEvent.setup();
    opened();
    const heading = within(panel()).getByRole('heading', { level: 2, name: 'Notifications' });
    expect(heading).toHaveFocus();
    // The pointer presses the stack's surface, not one of its controls: focus stays on the heading.
    fireEvent.click(stack().querySelector('.cloudlet-center-group-list')!);
    expect(expanded()).toBe(true);
    expect(heading).toHaveFocus();
    await user.click(showLess());
    expect(more()).toHaveFocus();
  });

  it('turns a keyed card into a stack when a second one arrives, and back into a card when one is cleared', async () => {
    const user = userEvent.setup();
    const { add } = opened({}, 0, [{ id: 'one', title: 'One', description: 'First', group: 'Deploys', time: Date.now() - MINUTE }]);
    expect(within(panel()).queryByRole('group')).toBeNull();
    const clear = within(items()[0]!).getByRole('button', { name: 'Clear notification' });
    act(() => { clear.focus(); });
    add({ id: 'two', title: 'Two', description: 'Second', group: 'Deploys' });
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
    const copies = panel().querySelectorAll('.cloudlet-center-exits > .cloudlet-card');
    expect(copies).toHaveLength(1);
    expect(copies[0]).toHaveTextContent('One');
  });

  it('hands focus from a cleared card of an expanded group to the next card, and from the last one to what follows the group', async () => {
    const user = userEvent.setup();
    const harness = opened();
    await user.click(more());
    const clearOf = (title: string) => within(within(panel()).getByRole('heading', { level: 4, name: title }).closest('li')!).getByRole('button', { name: 'Clear notification' });
    await user.click(clearOf('Deploy 2'));
    expect(clearOf('Deploy 1')).toHaveFocus();
    await user.click(clearOf('Deploy 1'));
    // The group of one left is a card again; focus goes on to the next item of the list.
    expect(within(items()[1]!).getByRole('button', { name: 'Clear notification' })).toHaveFocus();
    expect(within(items()[1]!).getByRole('heading', { level: 3, name: 'Mail' })).toBeInTheDocument();
    expect(ids(harness)).toEqual(['deploy-3', 'mail', 'note']);
    expect(harness.calls.dismiss).toEqual(['deploy-2', 'deploy-1']);
  });

  it('collapses every group when the center opens again', async () => {
    const user = userEvent.setup();
    const { open, close } = opened();
    await user.click(more());
    expect(expanded()).toBe(true);
    close();
    open();
    expect(items()[0]).toHaveAttribute('data-expanded', 'false');
    expect(more()).toBeInTheDocument();
  });

  it('takes its own labels and parts; a broken formatter falls back', () => {
    const harness = createCenterHarness(seed());
    const broken = () => { throw new Error('broken'); };
    const classNames = { group: 'app-group', 'group-list': 'app-list', edge: 'app-edge', more: 'app-more', 'group-header': 'app-header', 'group-title': 'app-title', 'show-less': 'app-less' };
    render(<harness.App classNames={classNames}
      labels={{ group: (key) => key.toUpperCase(), more: (label, count) => `${count} more in ${label}`, stack: broken, showLess: 'Fewer' }} />);
    harness.open();
    expect(stack('DEPLOYS, 3 notifications').closest('li')).toHaveClass('cloudlet-center-group', 'app-group');
    expect(stack('DEPLOYS, 3 notifications').querySelector('.cloudlet-center-group-list')).toHaveClass('app-list');
    expect(stack('DEPLOYS, 3 notifications').querySelectorAll('.app-edge')).toHaveLength(2);
    const button = within(panel()).getByRole('button', { name: '2 more in DEPLOYS' });
    expect(button).toHaveClass('cloudlet-center-more', 'app-more');
    fireEvent.click(button);
    expect(stack('DEPLOYS, 3 notifications').querySelector('.cloudlet-center-group-header')).toHaveClass('app-header');
    expect(within(stack('DEPLOYS, 3 notifications')).getByRole('button', { name: 'DEPLOYS 3' })).toHaveClass('app-title');
    expect(within(stack('DEPLOYS, 3 notifications')).getByRole('button', { name: 'Fewer' })).toHaveClass('cloudlet-center-show-less', 'app-less');
  });
});

describe('NotificationCenter groups: places and swipes', () => {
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
    const harness = createCenterHarness(seed());
    const { rerender } = render(<harness.App />);
    harness.open();
    await step(1000);
    expect(rules()[':root']).toContain('--cloudlet-center-stack-step: 10px');
    expect(rules()[':root']).toContain('--cloudlet-center-stack-shrink: 0.06');
    rerender(<harness.App motion={{ overrides: { stack: { step: 12, shrink: -1 } } }} />);
    expect(rules()[':root']).toContain('--cloudlet-center-stack-step: 12px');
    // Out of range keeps the default.
    expect(rules()[':root']).toContain('--cloudlet-center-stack-shrink: 0.06');
    expect(document.querySelectorAll('[style]')).toHaveLength(0);
  });

  it('clears nothing with a swipe away from the edge over a collapsed stack; a card of an expanded group swipes as one', async () => {
    const harness = opened();
    await step(1000);
    const top = stack().querySelector('[data-cloudlet-place="top"]')!;
    const key = top.getAttribute('data-cloudlet-motion-key')!;
    expect(stream(within(top as HTMLElement).getByText('Build 3'), 3, 40).every((event) => event.defaultPrevented)).toBe(true);
    expect(rules()[`[data-cloudlet-motion-key="${key}"]`] ?? '').toBe('');
    await step(1000);
    expect(harness.items()).toHaveLength(5);
    expect(harness.calls.dismiss).toEqual([]);

    act(() => { (more() as HTMLButtonElement).click(); });
    await step(1000);
    const card = within(stack()).getByRole('heading', { level: 4, name: 'Deploy 2' }).closest('li')!;
    stream(within(card).getByText('Build 2'), 3, 50);
    expect(harness.calls.dismiss).toEqual(['deploy-2']);
    expect(ids(harness)).not.toContain('deploy-2');
    // Its copy leaves from where the card stood in the group, not from the top of the list.
    const copy = panel().querySelector<HTMLElement>('.cloudlet-center-exits > .cloudlet-card')!;
    expect(copy).toHaveTextContent('Deploy 2');
    expect(copy).not.toHaveAttribute('data-cloudlet-place');
    await step(1000);
    expect(panel().querySelector('.cloudlet-center-exits')!.children).toHaveLength(0);
  });

  /** A card's written transform as numbers (no rule: at rest). */
  function transform(card: Element) {
    const declarations = rules()[`[data-cloudlet-motion-key="${card.getAttribute('data-cloudlet-motion-key')}"]`] ?? '';
    const match = /translateY\((-?[\d.]+)px\) scale\(([\d.]+)\)/u.exec(declarations);
    return match ? { y: Number(match[1]), s: Number(match[2]) } : { y: 0, s: 1 };
  }
  const deployCards = (name?: string) => [...stack(name).querySelectorAll<HTMLElement>('.cloudlet-center-group-list > li')];

  it('spreads the cards out of the stack on its spring and gathers them back, turning mid-way without a jerk', async () => {
    // The test DOM has no layout: every box is 0 px tall at 0, so an edge's place differs from the
    // list's by its own step and narrowing only.
    const { add } = opened();
    await step(1000);
    const [top, first, second] = deployCards();
    act(() => { (more() as HTMLButtonElement).click(); });
    // The first frame still shows the stack: each edge where it lay, then they move to the list.
    expect(transform(top!)).toEqual({ y: 0, s: 1 });
    expect(transform(first!)).toEqual({ y: 10, s: 0.94 });
    expect(transform(second!)).toEqual({ y: 20, s: 0.88 });
    // To a frame's own time (the clock stood 8 ms past one), so the click below reads the spring where this frame did.
    await step(72);
    const midway = transform(second!);
    expect(midway.y).toBeGreaterThan(0);
    expect(midway.y).toBeLessThan(20);
    // "Show less" mid-way: the second card is an edge again, its CSS lowers it 20 px and narrows it
    // to 88 % from its bottom, and its channels pick it up where it looks.
    act(() => { (showLess() as HTMLButtonElement).click(); });
    expect(expanded()).toBe(false);
    // (Within the rounding of the written values.)
    const turned = transform(second!);
    expect(Math.abs(20 + 0.88 * turned.y - midway.y)).toBeLessThan(0.05);
    expect(Math.abs(0.88 * turned.s - midway.s)).toBeLessThan(0.001);
    await step(1000);
    for (const card of deployCards()) expect(rules()[`[data-cloudlet-motion-key="${card.getAttribute('data-cloudlet-motion-key')}"]`] ?? '').toBe('');
    // An arrival into the open center still grows in at the top.
    add({ id: 'late', title: 'Late', description: 'New' });
    const late = within(items()[0]!).getByRole('heading', { level: 3, name: 'Late' }).closest('li')!;
    expect(rules()[`[data-cloudlet-motion-key="${late.getAttribute('data-cloudlet-motion-key')}"]`]).toMatch(/scale/u);
  });

  it('turns the cards back with a click on them while they still spread out, not once they stand or on a control', async () => {
    opened();
    await step(1000);
    act(() => { (more() as HTMLButtonElement).click(); });
    await step(48);
    fireEvent.click(within(stack()).getByText('Build 2'));
    expect(expanded()).toBe(false);
    act(() => { (more() as HTMLButtonElement).click(); });
    await step(48);
    // A control acts on its own.
    fireEvent.click(within(stack()).getByRole('button', { name: 'Show less' }));
    expect(expanded()).toBe(false);
    act(() => { (more() as HTMLButtonElement).click(); });
    await step(1000);
    fireEvent.click(within(stack()).getByText('Build 2'));
    expect(expanded()).toBe(true);
  });

  it('fades the cards behind the edges in as they spread out and out as they gather, hidden again at full opacity', async () => {
    opened({}, 5);
    await step(1000);
    const hidden = deployCards('Deploys, 5 notifications')[4]!;
    const rule = () => rules()[`[data-cloudlet-motion-key="${hidden.getAttribute('data-cloudlet-motion-key')}"]`] ?? '';
    act(() => { (more() as HTMLButtonElement).click(); });
    expect(hidden).not.toHaveAttribute('data-cloudlet-place');
    expect(rule()).toContain('opacity: 0;');
    await step(1000);
    expect(rule()).toBe('');
    act(() => { (within(stack('Deploys, 5 notifications')).getByRole('button', { name: 'Show less' }) as HTMLButtonElement).click(); });
    expect(hidden).toHaveAttribute('data-cloudlet-place', 'hidden');
    await step(64);
    // Still showing while it fades into the stack, then left to its place's own hiding.
    expect(rule()).toContain('visibility: visible');
    expect(rule()).toMatch(/opacity: 0\.\d+/u);
    await step(1000);
    expect(rule()).toBe('');
  });

  it('puts the cards in their places at once under reduced motion, with the same result', async () => {
    opened({ reducedMotion: true }, 5);
    await step(1000);
    const writes: string[] = [];
    const setProperty = CSSStyleDeclaration.prototype.setProperty;
    vi.spyOn(CSSStyleDeclaration.prototype, 'setProperty').mockImplementation(function (this: CSSStyleDeclaration, property: string, value: string | null, priority?: string) {
      if (property === 'transform' || property === 'translate' || property === 'clip-path') writes.push(`${property}: ${value}`);
      return setProperty.call(this, property, value, priority);
    });
    act(() => { (more() as HTMLButtonElement).click(); });
    await step(16);
    act(() => { (within(stack('Deploys, 5 notifications')).getByRole('button', { name: 'Show less' }) as HTMLButtonElement).click(); });
    await step(1000);
    act(() => { (more() as HTMLButtonElement).click(); });
    await step(1000);
    expect(writes).toEqual([]);
    expect(expanded()).toBe(true);
    expect(within(stack('Deploys, 5 notifications')).getAllByRole('heading', { level: 4 })).toHaveLength(5);
    expect(Object.entries(rules()).filter(([selector, declarations]) => selector.includes('motion-key') && declarations !== '')).toEqual([]);
  });

  it('lets a cleared group leave as copies, edges included, under keys of their own', async () => {
    opened();
    await step(1000);
    const live = () => new Set([...panel().querySelectorAll('.cloudlet-center-list [data-cloudlet-motion-key]')].map((element) => element.getAttribute('data-cloudlet-motion-key')));
    const before = live();
    const stackClear = stack().querySelector<HTMLElement>('[data-cloudlet-control="stack-clear"]')!;
    act(() => { stackClear.click(); });
    act(() => { stackClear.click(); });
    const exits = panel().querySelector('.cloudlet-center-exits')!;
    const copies = [...exits.children];
    // The top card and both edges (one with the edge's look), and the button under the stack.
    expect(copies.filter((copy) => copy.classList.contains('cloudlet-card'))).toHaveLength(3);
    expect(copies.filter((copy) => copy.hasAttribute('data-cloudlet-edge'))).toHaveLength(2);
    expect(copies.some((copy) => copy.matches('.cloudlet-center-more[data-cloudlet-unreveal]'))).toBe(true);
    const keys = copies.map((copy) => copy.getAttribute('data-cloudlet-motion-key'));
    for (const key of keys) {
      expect(before.has(key)).toBe(false);
      expect(live().has(key)).toBe(false);
    }
    await step(1000);
    expect(exits.children).toHaveLength(0);
  });
});

describe('NotificationCenter groups: two-step clears', () => {
  const header = () => panel().querySelector<HTMLElement>('.cloudlet-center-header')!;
  const clearAll = () => within(header()).getByRole('button', { name: /^Clear/u });
  const deploys = () => within(panel()).getByRole('group', { name: /^Deploys, \d+ notifications$/u });
  const groupClear = () => within(deploys()).getByRole('button', { name: /^Clear( \d+)?$/u });
  const stackClear = () => deploys().querySelector<HTMLElement>('[data-cloudlet-control="stack-clear"]')!;
  const collapse = () => within(deploys()).getByRole('button', { name: 'Show less' });
  const status = () => within(panel()).getByRole('status');
  const heading = () => within(panel()).getByRole('heading', { level: 2, name: 'Notifications' });

  it('clears an expanded group from its heading row on the second press through onClear, and hands focus to the next item', async () => {
    const user = userEvent.setup();
    const harness = opened({}, 4);
    await user.click(more());
    const button = groupClear();
    expect(button).toHaveClass('cloudlet-clear', 'cloudlet-center-group-clear');
    expect(button).toHaveAttribute('data-armed', 'false');
    expect(status()).toHaveTextContent('');
    // The heading row: the name, Show less, then Clear.
    expect([...deploys().querySelector('.cloudlet-center-group-header')!.querySelectorAll('button')].map((item) => item.textContent))
      .toEqual(['Deploys 4', 'Show less', 'ClearClear 4']);

    await user.click(button);
    expect(button).toHaveAttribute('data-armed', 'true');
    expect(button).toHaveAccessibleName('Clear 4');
    expect(status()).toHaveTextContent('Clear 4');
    expect(harness.calls.clear).toEqual([]);

    await user.click(button);
    // The group's ids, newest first, in one call.
    expect(harness.calls.clear).toEqual([['deploy-4', 'deploy-3', 'deploy-2', 'deploy-1']]);
    expect(ids(harness)).toEqual(['mail', 'note']);
    expect(within(items()[0]!).getByRole('button', { name: 'Clear notification' })).toHaveFocus();
    expect(status()).toHaveTextContent('');
  });

  it('clears a collapsed stack with its clear button in two presses, without expanding it', async () => {
    const user = userEvent.setup();
    const harness = opened();
    const button = stackClear();
    expect(button.closest('.cloudlet-when')).toBe(stack().querySelector('[data-cloudlet-place="top"] .cloudlet-when'));
    expect(button).toHaveAccessibleName('Clear Deploys');
    await user.click(button);
    expect(expanded()).toBe(false);
    expect(button).toHaveAttribute('data-armed', 'true');
    expect(button).toHaveAccessibleName('Clear 3');
    expect(button).toHaveTextContent('Clear 3');
    expect(status()).toHaveTextContent('Clear 3');
    await user.click(button);
    expect(harness.calls.clear).toEqual([['deploy-3', 'deploy-2', 'deploy-1']]);
    expect(ids(harness)).toEqual(['mail', 'note']);
    expect(within(items()[0]!).getByRole('button', { name: 'Clear notification' })).toHaveFocus();
  });

  it('hands focus to the heading when the cleared group was the last item, and to a stack\'s clear button when one follows', async () => {
    const user = userEvent.setup();
    const now = Date.now();
    const context = opened({}, 0, ([['a-1', 'Alpha', 4], ['a-2', 'Alpha', 3], ['b-1', 'Beta', 9], ['b-2', 'Beta', 8]] as const)
      .map(([id, group, age]) => ({ id, title: id, group, time: now - age * MINUTE })));
    act(() => { stack('Alpha, 2 notifications').querySelector<HTMLElement>('[data-cloudlet-control="stack-clear"]')!.focus(); });
    await user.keyboard('{Enter}');
    await user.keyboard('{Enter}');
    expect(ids(context)).toEqual(['b-2', 'b-1']);
    const beta = stack('Beta, 2 notifications').querySelector<HTMLElement>('[data-cloudlet-control="stack-clear"]')!;
    expect(beta).toHaveFocus();
    expect(beta).toHaveAttribute('data-armed', 'false');
    await user.keyboard('{Enter}');
    await user.keyboard('{Enter}');
    expect(ids(context)).toEqual([]);
    expect(heading()).toHaveFocus();
    expect(within(panel()).getByText('No notifications')).toBeInTheDocument();
  });

  it('clears the whole center from the header on the second press: the empty line shows and focus waits on the heading', async () => {
    const user = userEvent.setup();
    const harness = opened();
    const button = clearAll();
    expect(button).toHaveClass('cloudlet-clear', 'cloudlet-center-clear-all');
    // In the header between the heading and the close button.
    expect([...header().children].map((item) => item.tagName.toLowerCase() === 'h2' ? 'h2' : item.getAttribute('data-cloudlet-control') ?? item.getAttribute('role')))
      .toEqual(['h2', 'clear-all', 'status', 'dismiss']);
    expect(button).toHaveAccessibleName('Clear all');
    await user.click(button);
    expect(button).toHaveAccessibleName('Clear 5');
    expect(status()).toHaveTextContent('Clear 5');
    await user.click(button);
    expect(harness.calls.clear).toEqual([['deploy-3', 'deploy-2', 'deploy-1', 'mail', 'note']]);
    expect(ids(harness)).toEqual([]);
    expect(within(panel()).getByText('No notifications')).toBeInTheDocument();
    expect(within(header()).queryByRole('button', { name: /^Clear/u })).toBeNull();
    expect(heading()).toHaveFocus();
    expect(harness.isOpen()).toBe(true);
  });

  it('shows Clear all from two notifications only, and disarms it when the center falls to one', async () => {
    const user = userEvent.setup();
    const context = opened({}, 0, [{ id: 'one', title: 'One', time: 1 }]);
    expect(within(header()).queryByRole('button', { name: /^Clear/u })).toBeNull();
    context.add({ id: 'two', title: 'Two' });
    await user.click(clearAll());
    expect(clearAll()).toHaveAttribute('data-armed', 'true');
    context.remove('two');
    expect(within(header()).queryByRole('button', { name: /^Clear/u })).toBeNull();
    context.add({ id: 'three', title: 'Three' });
    expect(clearAll()).toHaveAttribute('data-armed', 'false');
    expect(status()).toHaveTextContent('');
  });

  it('disarms after three seconds: the next press arms again and clears nothing', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const harness = opened();
    fireEvent.click(stackClear());
    act(() => { vi.advanceTimersByTime(2_999); });
    expect(stackClear()).toHaveAttribute('data-armed', 'true');
    act(() => { vi.advanceTimersByTime(1); });
    expect(stackClear()).toHaveAttribute('data-armed', 'false');
    expect(stackClear()).toHaveAccessibleName('Clear Deploys');
    fireEvent.click(stackClear());
    expect(ids(harness)).toHaveLength(5);
    expect(stackClear()).toHaveAttribute('data-armed', 'true');
    // A press again restarts nothing: it clears.
    fireEvent.click(stackClear());
    expect(ids(harness)).toEqual(['mail', 'note']);
  });

  it('disarms when focus leaves the button', async () => {
    const user = userEvent.setup();
    const harness = opened();
    await user.click(more());
    act(() => { groupClear().focus(); });
    await user.keyboard('{Enter}');
    expect(groupClear()).toHaveAttribute('data-armed', 'true');
    await user.tab();
    expect(groupClear()).toHaveAttribute('data-armed', 'false');
    await user.tab({ shift: true });
    await user.keyboard('{Enter}');
    expect(ids(harness)).toHaveLength(5);
  });

  it('disarms when the group collapses or expands, and when it shrinks to one card', async () => {
    const user = userEvent.setup();
    const harness = opened({}, 2);
    await user.click(stackClear());
    expect(stackClear()).toHaveAttribute('data-armed', 'true');
    // A click on the stack's button expands it: the stack's clear button left with it.
    await user.click(more());
    expect(groupClear()).toHaveAttribute('data-armed', 'false');
    await user.click(groupClear());
    await user.click(collapse());
    expect(stackClear()).toHaveAttribute('data-armed', 'false');
    await user.click(more());
    expect(groupClear()).toHaveAttribute('data-armed', 'false');
    await user.click(groupClear());
    harness.remove('deploy-2');
    expect(within(panel()).queryByRole('group', { name: /^Deploys/u })).toBeNull();
    harness.add({ id: 'deploy-9', title: 'Deploy 9', group: 'Deploys' });
    expect(within(deploys()).getByRole('button', { name: /^Clear/u })).toHaveAttribute('data-armed', 'false');
    expect(status()).toHaveTextContent('');
  });

  it('arms one button at a time, follows the group\'s count while armed and clears what the group holds then', async () => {
    const user = userEvent.setup();
    const harness = opened();
    await user.click(clearAll());
    expect(clearAll()).toHaveAttribute('data-armed', 'true');
    await user.click(stackClear());
    expect(clearAll()).toHaveAttribute('data-armed', 'false');
    expect(stackClear()).toHaveAttribute('data-armed', 'true');
    harness.add({ id: 'deploy-4', title: 'Deploy 4', group: 'Deploys' });
    expect(stackClear()).toHaveAccessibleName('Clear 4');
    expect(status()).toHaveTextContent('Clear 4');
    await user.click(stackClear());
    expect(ids(harness)).toEqual(['mail', 'note']);
  });

  it('disarms when the center closes, and a double click only arms', async () => {
    const user = userEvent.setup();
    const harness = opened();
    await user.click(clearAll());
    harness.close();
    harness.open();
    expect(clearAll()).toHaveAttribute('data-armed', 'false');
    await user.dblClick(clearAll());
    expect(clearAll()).toHaveAttribute('data-armed', 'true');
    expect(ids(harness)).toHaveLength(5);
  });

  it('takes its own labels and parts', async () => {
    const user = userEvent.setup();
    const harness = createCenterHarness(seed());
    render(<harness.App classNames={{ 'clear-all': 'app-all', 'group-clear': 'app-group-clear', 'stack-clear': 'app-stack-clear' }}
      labels={{ clearAll: 'Remove all', clearAllConfirm: (count) => `Remove ${count}?`, clearGroup: 'Remove', clearGroupConfirm: (count) => `Remove ${count}?`,
        clearStack: (label) => `Remove ${label}` }} />);
    harness.open();
    expect(within(header()).getByRole('button', { name: 'Remove all' })).toHaveClass('app-all');
    const crest = within(stack()).getByRole('button', { name: 'Remove Deploys' });
    expect(crest).toHaveClass('cloudlet-center-stack-clear', 'app-stack-clear');
    await user.click(crest);
    expect(crest).toHaveAccessibleName('Remove 3?');
    await user.click(more());
    expect(within(stack()).getByRole('button', { name: 'Remove' })).toHaveClass('app-group-clear');
  });

  it('has no two-step buttons without onClear and onDismiss; with onDismiss alone they dismiss each id', async () => {
    const user = userEvent.setup();
    const harness = createCenterHarness(seed());
    const onDismiss = vi.fn();
    const { rerender } = render(<harness.App onDismiss={undefined} onClear={undefined} />);
    harness.open();
    expect(within(header()).queryByRole('button', { name: /^Clear/u })).toBeNull();
    expect(deploys().querySelector('[data-cloudlet-control="stack-clear"]')).toBeNull();
    // The top card keeps its time in place of the stack's clear button.
    expect(deploys().querySelector('[data-cloudlet-place="top"] .cloudlet-when time')).toBeInTheDocument();
    await user.click(more());
    expect(within(deploys()).queryByRole('button', { name: /^Clear/u })).toBeNull();
    rerender(<harness.App onDismiss={onDismiss} onClear={undefined} />);
    await user.click(groupClear());
    await user.click(groupClear());
    expect(onDismiss.mock.calls).toEqual([['deploy-3'], ['deploy-2'], ['deploy-1']]);
  });
});

describe('NotificationCenter groups: shrinking to one card under StrictMode', () => {
  const step = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  beforeEach(() => { vi.useFakeTimers({ toFake: ['performance', 'requestAnimationFrame', 'cancelAnimationFrame', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] }); });

  /** Three deploys of one group and nothing else, in StrictMode, as a Next.js page in development renders them. */
  async function strict(): Promise<CenterHarness> {
    const now = Date.now();
    const harness = createCenterHarness([1, 2, 3].map((index) => ({ id: `deploy-${index}`, title: `Deploy ${index}`, description: `Build ${index}`, group: 'Deploys', time: now - (10 - index) * MINUTE })));
    render(<StrictMode><harness.App /></StrictMode>);
    harness.open();
    await step(1000);
    return harness;
  }
  const exits = () => panel().querySelector('.cloudlet-center-exits')!;
  const clearOf = (title: string) => within(within(panel()).getByRole('heading', { name: title }).closest('li')!).getByRole('button', { name: 'Clear notification' });
  /** The lone card stands in the list as a card of its own: no place in a stack, nothing written on it. */
  function expectLone(title: string) {
    expect(within(panel()).queryByRole('group')).toBeNull();
    expect(items()).toHaveLength(1);
    const [card] = items();
    expect(card).toHaveClass('cloudlet-card');
    expect(card).not.toHaveAttribute('data-cloudlet-place');
    expect(within(card!).getByRole('heading', { level: 3, name: title })).toBeInTheDocument();
    expect(rules()[`[data-cloudlet-motion-key="${card!.getAttribute('data-cloudlet-motion-key')}"]`] ?? '').toBe('');
  }
  /** The last card is cleared: one copy leaves, and once it has gone the empty line stays. */
  async function expectGoneForGood(title: string) {
    act(() => { (clearOf(title) as HTMLButtonElement).click(); });
    expect(exits().querySelectorAll('.cloudlet-card')).toHaveLength(1);
    expect(new Set([...exits().children].map((copy) => copy.getAttribute('data-cloudlet-motion-key'))).size).toBe(exits().children.length);
    await step(1000);
    expect(exits().children).toHaveLength(0);
    expect(within(panel()).getByText('No notifications')).toBeInTheDocument();
    expect(panel().querySelector('.cloudlet-center-list')).toBeNull();
    await step(1000);
    expect(exits().children).toHaveLength(0);
  }

  it('dismisses the cards of an expanded group one by one down to empty, each leaving once and for good', async () => {
    const harness = await strict();
    act(() => { (more() as HTMLButtonElement).click(); });
    await step(1000);
    for (const title of ['Deploy 3', 'Deploy 2']) {
      act(() => { (clearOf(title) as HTMLButtonElement).click(); });
      expect(exits().querySelectorAll('.cloudlet-card')).toHaveLength(1);
      await step(1000);
      expect(exits().children).toHaveLength(0);
    }
    expectLone('Deploy 1');
    await expectGoneForGood('Deploy 1');
    expect(harness.calls.dismiss).toEqual(['deploy-3', 'deploy-2', 'deploy-1']);
    expect(harness.items()).toEqual([]);
  });

  it('keeps the card an app\'s clear leaves of an expanded group a plain card that clears for good', async () => {
    const harness = await strict();
    act(() => { (more() as HTMLButtonElement).click(); });
    await step(1000);
    // The app clears two of the three at once (its own Clear, a server's answer).
    harness.remove('deploy-3', 'deploy-2');
    await step(1000);
    expect(exits().children).toHaveLength(0);
    expectLone('Deploy 1');
    await expectGoneForGood('Deploy 1');
  });

  it('turns a collapsed stack that shrinks to one into a plain card that clears for good', async () => {
    const harness = await strict();
    harness.remove('deploy-1');
    await step(1000);
    expect(within(panel()).getByRole('group', { name: 'Deploys, 2 notifications' })).toBeInTheDocument();
    harness.remove('deploy-3');
    await step(1000);
    expect(exits().children).toHaveLength(0);
    expectLone('Deploy 2');
    await expectGoneForGood('Deploy 2');
  });
});
