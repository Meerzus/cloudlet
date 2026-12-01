import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { useState } from 'react';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OnboardingChecklist, type OnboardingChecklistFinish, type OnboardingChecklistProps } from '@/components/ui/onboarding/checklist';
import type { OnboardingStep } from '@/components/ui/onboarding/onboarding';

const STEPS: readonly OnboardingStep[] = [
  { id: 'create', target: '#create', title: 'Create a project', body: 'Start here.' },
  { id: 'search', target: '#search', title: 'Find anything', task: 'Search for a file' },
  { id: 'invite', title: 'Invite your team', task: 'Invite a teammate' },
];

const KEY = 'checklist-test';
const layer = () => document.querySelector<HTMLElement>('.onboarding-checklist');
const pill = () => document.querySelector<HTMLButtonElement>('.onboarding-checklist-pill')!;
const panel = () => document.querySelector<HTMLElement>('.onboarding-checklist-panel')!;
const live = () => document.querySelector<HTMLElement>('.onboarding-checklist-announcer')!;
const task = (name: string | RegExp) => screen.getByRole('button', { name });
const stored = () => JSON.parse(localStorage.getItem(KEY) ?? 'null') as Record<string, unknown> | null;

function Checklist(props: Partial<OnboardingChecklistProps>) {
  return <OnboardingChecklist steps={STEPS} {...props} />;
}

/** jsdom has no layout: the pill measures 150 × 36 and the panel 240 × 200. */
function sizes() {
  const size = (element: HTMLElement, side: 'width' | 'height') => {
    if (element.classList.contains('onboarding-checklist-pill')) return side === 'width' ? 150 : 36;
    if (element.classList.contains('onboarding-checklist-panel')) return side === 'width' ? 240 : 200;
    return 0;
  };
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (this: HTMLElement) {
    return size(this, 'width');
  });
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return size(this, 'height');
  });
}

beforeEach(() => localStorage.clear());
afterEach(() => {
  vi.useRealTimers();
  delete document.body.dataset.reducedMotion;
});

describe('OnboardingChecklist', () => {
  it('renders nothing on the server or while closed, and shows the pill with defaultOpen', () => {
    expect(renderToString(<Checklist defaultOpen />)).toBe('');
    const { rerender } = render(<Checklist />);
    expect(layer()).toBeNull();
    rerender(<Checklist key="open" defaultOpen />);
    expect(layer()?.parentElement).toBe(document.body);
    expect(layer()).toHaveAttribute('data-position', 'bottom-right');
    expect(pill()).toHaveAccessibleName('Get started, 0 of 3 done');
    expect(pill()).toHaveAttribute('aria-expanded', 'false');
    expect(pill()).toHaveAttribute('aria-controls', panel().id);
    expect(pill()).toHaveTextContent('Get started0/3');
    expect(panel()).toHaveAttribute('inert');
    expect(pill()).not.toHaveAttribute('inert');
    // The panel is a region named by its heading, with the tasks as buttons in order.
    expect(panel()).toHaveAccessibleName('Get started');
    expect(screen.getByRole('heading', { name: 'Get started' })).toBeInTheDocument();
    expect([...panel().querySelectorAll('.onboarding-checklist-task')].map((button) => button.textContent)).toEqual(['Create a project→', 'Search for a file→', 'Invite a teammate→']);
  });

  it('takes the corner and the class it is given', () => {
    render(<Checklist defaultOpen position="top-left" className="mine" />);
    expect(layer()).toHaveAttribute('data-position', 'top-left');
    expect(layer()).toHaveClass('onboarding-checklist', 'mine');
  });

  it('expands from the pill into the panel and folds back with Collapse and Esc, moving focus each way', async () => {
    const onExpandedChange = vi.fn<(expanded: boolean) => void>();
    render(<Checklist defaultOpen onExpandedChange={onExpandedChange} />);
    pill().focus();
    fireEvent.click(pill());
    expect(onExpandedChange).toHaveBeenLastCalledWith(true);
    expect(layer()).toHaveAttribute('data-expanded');
    expect(pill()).toHaveAttribute('aria-expanded', 'true');
    expect(pill()).toHaveAttribute('inert');
    expect(panel()).not.toHaveAttribute('inert');
    expect(panel()).toHaveFocus();

    fireEvent.click(task('Collapse'));
    expect(onExpandedChange).toHaveBeenLastCalledWith(false);
    expect(layer()).not.toHaveAttribute('data-expanded');
    expect(pill()).toHaveFocus();

    fireEvent.click(pill());
    task('Search for a file').focus();
    fireEvent.keyDown(task('Search for a file'), { key: 'Escape' });
    expect(onExpandedChange).toHaveBeenLastCalledWith(false);
    expect(panel()).toHaveAttribute('inert');
    expect(pill()).toHaveFocus();
    // Esc on the folded pill does nothing more.
    fireEvent.keyDown(pill(), { key: 'Escape' });
    expect(onExpandedChange).toHaveBeenCalledTimes(4);
  });

  it('follows a controlled expanded and only asks to change it', () => {
    const onExpandedChange = vi.fn<(expanded: boolean) => void>();
    const { rerender } = render(<Checklist open expanded={false} onExpandedChange={onExpandedChange} />);
    fireEvent.click(pill());
    expect(onExpandedChange).toHaveBeenCalledWith(true);
    expect(layer()).not.toHaveAttribute('data-expanded');
    rerender(<Checklist open expanded onExpandedChange={onExpandedChange} />);
    expect(layer()).toHaveAttribute('data-expanded');
    fireEvent.click(task('Collapse'));
    expect(onExpandedChange).toHaveBeenLastCalledWith(false);
    expect(layer()).toHaveAttribute('data-expanded');
  });

  it('starts expanded with defaultExpanded, without taking focus', () => {
    render(<Checklist defaultOpen defaultExpanded />);
    expect(layer()).toHaveAttribute('data-expanded');
    expect(document.body).toHaveFocus();
  });

  it('goes through the tasks, Collapse and Dismiss with Tab; a done task stays reachable and says so', async () => {
    const user = userEvent.setup();
    render(<Checklist defaultOpen defaultExpanded done={['search']} />);
    panel().focus();
    await user.tab();
    expect(task('Create a project')).toHaveFocus();
    await user.tab();
    const done = task('Search for a file, done');
    expect(done).toHaveFocus();
    expect(done).toHaveAttribute('aria-disabled', 'true');
    await user.tab();
    expect(task('Invite a teammate')).toHaveFocus();
    await user.tab();
    expect(task('Collapse')).toHaveFocus();
    await user.tab();
    expect(task('Dismiss')).toHaveFocus();
  });

  it('shows progress from a controlled done, counting only the tasks it has', () => {
    render(<Checklist open done={['create', 'gone']} />);
    expect(pill()).toHaveAccessibleName('Get started, 1 of 3 done');
    expect(pill()).toHaveTextContent('1/3');
    expect(panel()).toHaveTextContent('1 of 3');
    expect(task('Create a project, done')).toHaveAttribute('data-done');
    expect(task('Search for a file')).not.toHaveAttribute('aria-disabled');
    const fill = document.querySelector<SVGCircleElement>('.onboarding-checklist-ring-fill')!;
    expect(Number(fill.style.strokeDashoffset)).toBeCloseTo(2 / 3);
  });

  it('reads an uncontrolled done from the record after mount, over defaultDone', () => {
    localStorage.setItem(KEY, JSON.stringify({ version: 1, done: ['search', 'invite'] }));
    render(<Checklist defaultOpen storageKey={KEY} defaultDone={['create']} />);
    expect(pill()).toHaveAccessibleName('Get started, 2 of 3 done');
    expect(task('Create a project')).not.toHaveAttribute('aria-disabled');
    // Reading is not news: nothing is written back or spoken.
    expect(stored()).toEqual({ version: 1, done: ['search', 'invite'] });
    expect(live()).toBeEmptyDOMElement();
  });

  it('writes an uncontrolled done to the record; a controlled one is not written', () => {
    const { unmount } = render(<Checklist defaultOpen storageKey={KEY} defaultDone={['create']} />);
    expect(stored()).toEqual({ version: 1, done: ['create'] });
    unmount();
    localStorage.clear();
    render(<Checklist open storageKey={KEY} done={['create']} />);
    expect(stored()).toBeNull();
  });

  it('updates the count when a controlled done grows and speaks the task that got done', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const { rerender } = render(<Checklist open done={['create']} />);
    expect(live()).toBeEmptyDOMElement();
    rerender(<Checklist open done={['create', 'search']} />);
    expect(pill()).toHaveAccessibleName('Get started, 2 of 3 done');
    expect(panel()).toHaveTextContent('2 of 3');
    act(() => vi.advanceTimersByTime(200));
    expect(live()).toHaveTextContent('Search for a file: done. 2 of 3.');
    expect(live()).toHaveAttribute('aria-live', 'polite');
    // Several at once speak the progress.
    rerender(<Checklist open done={[]} />);
    rerender(<Checklist open done={['create', 'search']} />);
    act(() => vi.advanceTimersByTime(200));
    expect(live()).toHaveTextContent(/^2 of 3\.$/);
  });

  it('says All set when the last task is done, opens the panel, folds it and leaves as completed', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    vi.setSystemTime(1_000_000);
    const onFinish = vi.fn<(finish: OnboardingChecklistFinish) => void>();
    const onOpenChange = vi.fn<(open: boolean) => void>();
    const onExpandedChange = vi.fn<(expanded: boolean) => void>();
    const props = { storageKey: KEY, onFinish, onOpenChange, onExpandedChange, defaultOpen: true };
    const { rerender } = render(<Checklist {...props} done={['create', 'search']} />);
    rerender(<Checklist {...props} done={['create', 'search', 'invite']} />);
    expect(pill()).toHaveTextContent('All set3/3');
    expect(pill()).toHaveAccessibleName('All set, 3 of 3 done');
    // The outcome is kept at once; a controlled done is not written.
    expect(stored()).toEqual({ version: 1, done: [], outcome: 'completed', finishedAt: 1_000_000 });
    act(() => vi.advanceTimersByTime(200));
    expect(live()).toHaveTextContent('Invite a teammate: done. 3 of 3. All set');
    act(() => vi.advanceTimersByTime(250));
    expect(onExpandedChange).toHaveBeenLastCalledWith(true);
    expect(layer()).toHaveAttribute('data-expanded');
    expect(onFinish).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(1300));
    expect(onExpandedChange).toHaveBeenLastCalledWith(false);
    expect(layer()).not.toHaveAttribute('data-expanded');
    act(() => vi.advanceTimersByTime(1200));
    expect(onFinish).toHaveBeenCalledTimes(1);
    expect(onFinish).toHaveBeenCalledWith({ reason: 'completed' });
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(layer()).toHaveAttribute('data-state', 'leaving');
    expect(layer()).toHaveAttribute('inert');
    act(() => vi.advanceTimersByTime(1000));
    expect(layer()).toBeNull();
  });

  it('stops the All set beat when a task is undone during it and takes the outcome back', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    vi.setSystemTime(1_000_000);
    const onFinish = vi.fn<(finish: OnboardingChecklistFinish) => void>();
    const onOpenChange = vi.fn<(open: boolean) => void>();
    const props = { storageKey: KEY, onFinish, onOpenChange, defaultOpen: true };
    const { rerender } = render(<Checklist {...props} done={['create', 'search']} />);
    rerender(<Checklist {...props} done={['create', 'search', 'invite']} />);
    expect(stored()).toMatchObject({ outcome: 'completed' });
    act(() => vi.advanceTimersByTime(500));
    rerender(<Checklist {...props} done={['create', 'search']} />);
    expect(stored()).toEqual({ version: 1, done: [] });
    act(() => vi.advanceTimersByTime(5000));
    expect(onFinish).not.toHaveBeenCalled();
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(layer()).not.toHaveAttribute('data-state', 'leaving');
    expect(pill()).toHaveAccessibleName(/2 of 3 done/);
  });

  it('puts itself away with Dismiss, keeps the outcome and returns focus where it came from', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const onFinish = vi.fn<(finish: OnboardingChecklistFinish) => void>();
    const onOpenChange = vi.fn<(open: boolean) => void>();
    render(
      <>
        <button type="button" id="outside">Outside</button>
        <Checklist defaultOpen defaultDone={['create']} storageKey={KEY} onFinish={onFinish} onOpenChange={onOpenChange} reducedMotion />
      </>,
    );
    const outside = screen.getByRole('button', { name: 'Outside' });
    outside.focus();
    pill().focus();
    fireEvent.click(pill());
    expect(panel()).toHaveFocus();
    task('Dismiss').focus();
    fireEvent.click(task('Dismiss'));
    expect(onFinish).toHaveBeenCalledWith({ reason: 'dismissed' });
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(stored()).toMatchObject({ version: 1, done: ['create'], outcome: 'dismissed' });
    expect(outside).toHaveFocus();
    act(() => vi.advanceTimersByTime(100));
    expect(layer()).toBeNull();
  });

  it('stays closed with defaultOpen once finished; an explicit open shows it, progress and all', () => {
    localStorage.setItem(KEY, JSON.stringify({ version: 1, done: ['create'], outcome: 'dismissed', finishedAt: 5 }));
    const { unmount } = render(<Checklist defaultOpen storageKey={KEY} />);
    expect(layer()).toBeNull();
    unmount();
    render(<Checklist open storageKey={KEY} />);
    expect(pill()).toHaveAccessibleName('Get started, 1 of 3 done');
  });

  it('leaves without a word when the app closes it through open', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const onFinish = vi.fn();
    const onOpenChange = vi.fn();
    const { rerender } = render(<Checklist open onFinish={onFinish} onOpenChange={onOpenChange} />);
    rerender(<Checklist open={false} onFinish={onFinish} onOpenChange={onOpenChange} />);
    expect(layer()).toHaveAttribute('data-state', 'leaving');
    act(() => vi.advanceTimersByTime(1000));
    expect(layer()).toBeNull();
    expect(onFinish).not.toHaveBeenCalled();
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it('starts a show asked for during the leave over: the default panel and no task', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const { rerender } = render(<Checklist open />);
    fireEvent.click(pill());
    expect(pill()).toHaveAttribute('aria-expanded', 'true');
    rerender(<Checklist open={false} />);
    expect(layer()).toHaveAttribute('data-state', 'leaving');
    rerender(<Checklist open />);
    expect(layer()).toHaveAttribute('data-state', 'open');
    expect(pill()).toHaveAttribute('aria-expanded', 'false');
    act(() => vi.advanceTimersByTime(1000));
    expect(layer()).toHaveAttribute('data-state', 'open');
  });

  it('caps the panel at the viewport and scrolls a long list inside it', () => {
    const css = readFileSync(resolve(process.cwd(), 'apps/site/src/components/ui/onboarding/checklist.css'), 'utf8');
    // The panel's own rule, not one it shares with the pill.
    const rule = /\}\s*\.onboarding-checklist-panel \{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(rule).toMatch(/max-height: calc\(100dvh - 2 \* var\(--onboarding-checklist-offset\)/);
    expect(rule).toMatch(/overflow-y: auto;/);
  });

  it('reports a pressed task through onActiveChange; a done task does nothing', () => {
    const onActiveChange = vi.fn<(active: string | null) => void>();
    render(<Checklist open defaultExpanded done={['create']} onActiveChange={onActiveChange} />);
    fireEvent.click(task('Create a project, done'));
    expect(onActiveChange).not.toHaveBeenCalled();
    fireEvent.click(task('Search for a file'));
    expect(onActiveChange).toHaveBeenCalledWith('search');
    expect(task('Search for a file')).toHaveAttribute('data-active');
  });

  it('grows the shape on springs and picks a quick second press up where it is', () => {
    sizes();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame', 'performance'] });
    render(<Checklist defaultOpen />);
    // Placed at once on the first frame, at the pill's size.
    expect(layer()).toHaveStyle({ width: '150px', height: '36px' });
    expect(layer()).toHaveAttribute('data-motion', 'full');
    fireEvent.click(pill());
    expect(layer()).toHaveStyle({ width: '150px' });
    act(() => vi.advanceTimersByTime(48));
    const midway = parseFloat(layer()!.style.width);
    expect(midway).toBeGreaterThan(150);
    expect(midway).toBeLessThan(240);
    // Folded mid-flight: the next frame goes on from where it was, not from either end.
    fireEvent.click(task('Collapse'));
    act(() => vi.advanceTimersByTime(16));
    const next = parseFloat(layer()!.style.width);
    expect(Math.abs(next - midway)).toBeLessThan(20);
    act(() => vi.advanceTimersByTime(2000));
    expect(layer()).toHaveStyle({ width: '150px', height: '36px' });
  });

  it('moves without growth under reduced motion: the shape jumps and the beat is shorter', () => {
    sizes();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame'] });
    const onFinish = vi.fn();
    const { rerender } = render(<Checklist defaultOpen reducedMotion done={['create', 'search']} onFinish={onFinish} />);
    expect(layer()).toHaveAttribute('data-motion', 'reduced');
    fireEvent.click(pill());
    expect(layer()).toHaveStyle({ width: '240px', height: '200px' });
    fireEvent.click(task('Collapse'));
    rerender(<Checklist defaultOpen reducedMotion done={['create', 'search', 'invite']} onFinish={onFinish} />);
    act(() => vi.advanceTimersByTime(2300));
    expect(onFinish).toHaveBeenCalledWith({ reason: 'completed' });
  });

  it('follows data-reduced-motion on <body>', () => {
    document.body.dataset.reducedMotion = '';
    render(<Checklist defaultOpen />);
    expect(layer()).toHaveAttribute('data-motion', 'reduced');
  });

  it('renders nothing for an empty list', () => {
    render(<OnboardingChecklist steps={[]} defaultOpen />);
    expect(layer()).toBeNull();
  });
});

describe('OnboardingChecklist task shows', () => {
  /** The page the tasks point at, with the checklist over it. */
  function Page(props: Partial<OnboardingChecklistProps>) {
    return (
      <>
        <button id="create" type="button">New project</button>
        <button id="search" type="button">Search</button>
        <Checklist reducedMotion {...props} />
      </>
    );
  }

  const tourLayer = () => document.querySelector<HTMLElement>('.onboarding');
  const dialog = () => screen.getByRole('dialog');
  const showButton = (name: string) => within(dialog()).getByRole('button', { name });
  const settle = async (ms = 20) => {
    await act(async () => {});
    act(() => vi.advanceTimersByTime(ms));
  };
  /** Presses a task the way a browser does: focus on the row, then the click. */
  const pick = (name: string | RegExp) => {
    const row = task(name);
    row.focus();
    fireEvent.click(row);
  };

  beforeEach(() => {
    // The tour times its reduced fade on performance.now().
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame', 'performance'] });
  });

  it('folds the panel and shows the pressed task on its target, out of the pill, with Close alone', async () => {
    const onActiveChange = vi.fn<(active: string | null) => void>();
    const onExpandedChange = vi.fn<(expanded: boolean) => void>();
    render(<Page open defaultExpanded onActiveChange={onActiveChange} onExpandedChange={onExpandedChange} />);
    expect(tourLayer()).toBeNull();
    pick('Create a project');
    await settle();
    expect(onActiveChange.mock.calls).toEqual([['create']]);
    expect(onExpandedChange).toHaveBeenLastCalledWith(false);
    expect(layer()).not.toHaveAttribute('data-expanded');
    expect(task('Create a project')).toHaveAttribute('data-active');
    // The tour of the task's one step: its title and text, a ring (overlay none), no count, no Back, no Done.
    expect(dialog()).toHaveAccessibleName('Create a project');
    expect(dialog()).toHaveAccessibleDescription('Start here.');
    expect(tourLayer()).toHaveAttribute('data-overlay', 'none');
    expect(tourLayer()).toHaveClass('onboarding-checklist-show', 'onboarding-checklist-show-aimed');
    expect(within(dialog()).getAllByRole('button').map((button) => button.textContent)).toEqual(['Close']);
    expect(dialog()).toHaveFocus();
    // It opened from the list: Close folds it back and the list opens again on the next task, the task not done.
    fireEvent.click(showButton('Close'));
    expect(onActiveChange).toHaveBeenLastCalledWith(null);
    expect(onExpandedChange).toHaveBeenLastCalledWith(true);
    expect(layer()).toHaveAttribute('data-expanded');
    expect(task('Search for a file')).toHaveFocus();
    expect(task('Search for a file')).toHaveAttribute('data-next');
    expect(task('Create a project')).not.toHaveAttribute('data-next');
    expect(pill()).toHaveAccessibleName('Get started, 0 of 3 done');
    await settle(500);
    expect(tourLayer()).toBeNull();
    expect(task('Create a project')).not.toHaveAttribute('data-active');
  });

  it('stays folded after a show with afterTask="pill", focus on the pill', async () => {
    const onExpandedChange = vi.fn<(expanded: boolean) => void>();
    render(<Page open defaultExpanded afterTask="pill" onExpandedChange={onExpandedChange} />);
    pick('Create a project');
    await settle();
    fireEvent.click(document.querySelector('#create')!);
    act(() => vi.advanceTimersByTime(0));
    expect(onExpandedChange.mock.calls).toEqual([[false]]);
    expect(layer()).not.toHaveAttribute('data-expanded');
    expect(pill()).toHaveFocus();
    // The list marks the task to go on with when the person opens it.
    fireEvent.click(pill());
    expect(task('Search for a file')).toHaveAttribute('data-next');
  });

  it('keeps a panel folded on purpose folded after a show the app or the agent starts', async () => {
    const onExpandedChange = vi.fn<(expanded: boolean) => void>();
    const { rerender } = render(<Page open active={null} onExpandedChange={onExpandedChange} />);
    rerender(<Page open active="search" onExpandedChange={onExpandedChange} />);
    await settle();
    expect(dialog()).toHaveAccessibleName('Find anything');
    rerender(<Page open active={null} onExpandedChange={onExpandedChange} />);
    await settle(500);
    expect(onExpandedChange).not.toHaveBeenCalled();
    expect(layer()).not.toHaveAttribute('data-expanded');
  });

  it('remembers under storageKey whether the person left the panel open or folded', async () => {
    const { unmount } = render(<Page open storageKey={KEY} />);
    await settle();
    expect(layer()).not.toHaveAttribute('data-expanded');
    fireEvent.click(pill());
    expect(stored()).toEqual({ version: 1, done: [], expanded: true });
    unmount();
    const again = render(<Page open storageKey={KEY} />);
    await settle();
    expect(layer()).toHaveAttribute('data-expanded');
    // A task's show folds it for a moment without changing what is kept.
    pick('Create a project');
    await settle();
    expect(stored()).toMatchObject({ expanded: true });
    fireEvent.keyDown(dialog(), { key: 'Escape' });
    await settle(500);
    fireEvent.click(screen.getByRole('button', { name: 'Collapse' }));
    expect(stored()).toMatchObject({ expanded: false });
    again.unmount();
    // The person's choice wins over defaultExpanded.
    render(<Page open defaultExpanded storageKey={KEY} />);
    await settle();
    expect(layer()).not.toHaveAttribute('data-expanded');
  });

  it('marks the task done when its target is pressed: the show leaves, focus goes to the pill and the mark is spoken', async () => {
    const onDoneChange = vi.fn<(done: readonly string[]) => void>();
    const onActiveChange = vi.fn<(active: string | null) => void>();
    render(<Page open defaultExpanded onDoneChange={onDoneChange} onActiveChange={onActiveChange} />);
    pick('Create a project');
    await settle();
    fireEvent.click(document.querySelector('#create')!);
    // A press on the target moves on once the event has reached every listener.
    act(() => vi.advanceTimersByTime(0));
    expect(onDoneChange.mock.calls).toEqual([[['create']]]);
    expect(onActiveChange.mock.calls).toEqual([['create'], [null]]);
    expect(tourLayer()).toHaveAttribute('data-state', 'closing');
    // The list is back with the new check and focus on the next task.
    expect(layer()).toHaveAttribute('data-expanded');
    expect(task('Create a project, done')).toHaveAttribute('data-done');
    expect(task('Search for a file')).toHaveFocus();
    expect(pill()).toHaveAccessibleName('Get started, 1 of 3 done');
    expect(pill()).toHaveTextContent('1/3');
    expect(document.querySelector('.onboarding-checklist-ring-fill')).toHaveStyle({ strokeDashoffset: String(1 - 1 / 3) });
    act(() => vi.advanceTimersByTime(150));
    expect(live()).toHaveTextContent('Create a project: done. 1 of 3.');
    await settle(500);
    expect(tourLayer()).toBeNull();
    // A done task does not show again.
    fireEvent.click(pill());
    fireEvent.click(task('Create a project, done'));
    expect(onActiveChange).toHaveBeenCalledTimes(2);
  });

  it("marks a task on its step's own advanceOn event, not on a press", async () => {
    const steps: OnboardingStep[] = [
      { id: 'name', target: '#name', title: 'Name your project', advanceOn: { event: 'input', when: (event) => (event.target as HTMLInputElement).value.length > 2 } },
      { id: 'invite', title: 'Invite your team' },
    ];
    const onDoneChange = vi.fn<(done: readonly string[]) => void>();
    render(
      <>
        <input id="name" aria-label="Project name" />
        <OnboardingChecklist steps={steps} open defaultExpanded reducedMotion onDoneChange={onDoneChange} />
      </>,
    );
    pick('Name your project');
    await settle();
    const input = screen.getByRole('textbox', { name: 'Project name' });
    fireEvent.click(input);
    fireEvent.input(input, { target: { value: 'ab' } });
    act(() => vi.advanceTimersByTime(0));
    expect(onDoneChange).not.toHaveBeenCalled();
    expect(dialog()).toHaveAccessibleName('Name your project');
    fireEvent.input(input, { target: { value: 'abc' } });
    act(() => vi.advanceTimersByTime(0));
    expect(onDoneChange).toHaveBeenCalledWith(['name']);
  });

  it('gives the show of a task whose step says requireAction: false a Done that marks it, beside the press on its target', async () => {
    const steps: OnboardingStep[] = [
      { id: 'create', target: '#create', title: 'Create a project', requireAction: false },
      { id: 'search', target: '#search', title: 'Find anything', requireAction: false },
      { id: 'invite', title: 'Invite your team' },
    ];
    const onDoneChange = vi.fn<(done: readonly string[]) => void>();
    render(<Page steps={steps} open defaultExpanded onDoneChange={onDoneChange} />);
    pick('Create a project');
    await settle();
    expect(tourLayer()).not.toHaveClass('onboarding-checklist-show-lost');
    expect(within(dialog()).getAllByRole('button').map((button) => button.textContent)).toEqual(['Close', 'Done']);
    fireEvent.click(showButton('Done'));
    expect(onDoneChange).toHaveBeenLastCalledWith(['create']);
    await settle(500);
    // The press on the target still marks it as well.
    fireEvent.click(pill());
    pick('Find anything');
    await settle();
    fireEvent.click(document.querySelector('#search')!);
    act(() => vi.advanceTimersByTime(0));
    expect(onDoneChange).toHaveBeenLastCalledWith(['create', 'search']);
  });

  it('shows a task without a target in the centre, where Done marks it', async () => {
    const onDoneChange = vi.fn<(done: readonly string[]) => void>();
    render(<Page open defaultExpanded onDoneChange={onDoneChange} />);
    pick('Invite a teammate');
    await settle();
    expect(dialog()).toHaveAccessibleName('Invite your team');
    expect(tourLayer()).not.toHaveClass('onboarding-checklist-show-aimed');
    expect(within(dialog()).getAllByRole('button').map((button) => button.textContent)).toEqual(['Close', 'Done']);
    fireEvent.click(showButton('Done'));
    expect(onDoneChange).toHaveBeenCalledWith(['invite']);
    // The next task not done after the last one goes round to the first.
    expect(task('Create a project')).toHaveFocus();
  });

  it('does not mark a task whose target was not found: Close alone, and → only closes it', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const steps: OnboardingStep[] = [
      { id: 'gone', target: '#nowhere', title: 'Open the inspector', timeout: 200 },
      { id: 'now', target: '#nowhere-either', title: 'Open the sidebar', timeout: 0 },
      { id: 'invite', title: 'Invite your team' },
    ];
    const onDoneChange = vi.fn<(done: readonly string[]) => void>();
    const onActiveChange = vi.fn<(active: string | null) => void>();
    render(<OnboardingChecklist steps={steps} open defaultExpanded reducedMotion onDoneChange={onDoneChange} onActiveChange={onActiveChange} />);
    pick('Open the inspector');
    await settle();
    // While it waits for the target the pill has Close alone too.
    expect(tourLayer()).toHaveAttribute('data-pending');
    await settle(300);
    expect(tourLayer()).not.toHaveAttribute('data-pending');
    expect(dialog()).toHaveAccessibleName('Open the inspector');
    // The tour gives a step whose target was not found its Done back; the checklist's show hides it.
    expect(tourLayer()).toHaveClass('onboarding-checklist-show-aimed', 'onboarding-checklist-show-lost');
    expect(readFileSync(resolve('apps/site/src/components/ui/onboarding/checklist.css'), 'utf8')).toContain('.onboarding.onboarding-checklist-show-lost .onboarding-primary { display: none; }');
    fireEvent.keyDown(document, { key: 'ArrowRight' });
    expect(onActiveChange).toHaveBeenLastCalledWith(null);
    expect(onDoneChange).not.toHaveBeenCalled();
    await settle(500);

    // No time to wait: the step stands in the centre at once, and its show does not mark it either.
    fireEvent.click(pill());
    pick('Open the sidebar');
    await settle();
    expect(dialog()).toHaveAccessibleName('Open the sidebar');
    fireEvent.keyDown(document, { key: 'ArrowRight' });
    expect(onDoneChange).not.toHaveBeenCalled();
    expect(pill()).toHaveAccessibleName('Get started, 0 of 3 done');
    expect(warn).toHaveBeenCalled();
  });

  it('marks a task whose target shows after the timeout once the show finds it, by a press on the target and not on its areas', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const steps: OnboardingStep[] = [
      { id: 'late', target: '#late', areas: ['#zone'], title: 'Open the inspector', timeout: 200 },
      { id: 'invite', title: 'Invite your team' },
    ];
    const onDoneChange = vi.fn<(done: readonly string[]) => void>();
    const page = (late: boolean) => (
      <>
        {late ? <button id="late" type="button">Inspector</button> : null}
        <div id="zone">Zone</div>
        <OnboardingChecklist steps={steps} open defaultExpanded reducedMotion onDoneChange={onDoneChange} />
      </>
    );
    const { rerender } = render(page(false));
    pick('Open the inspector');
    await settle();
    await settle(300);
    expect(tourLayer()).toHaveClass('onboarding-checklist-show-lost');
    expect(warn).toHaveBeenCalled();
    rerender(page(true));
    // A key (a press, a transition) starts the measuring that finds it.
    fireEvent.keyDown(document.body, { key: 'Shift' });
    act(() => vi.advanceTimersByTime(32));
    expect(tourLayer()).not.toHaveClass('onboarding-checklist-show-lost');
    expect(within(dialog()).getAllByRole('button').map((button) => button.textContent)).toEqual(['Close']);
    // The areas are where things go, not what the task asks for.
    fireEvent.click(document.querySelector('#zone')!);
    act(() => vi.advanceTimersByTime(0));
    expect(onDoneChange).not.toHaveBeenCalled();
    fireEvent.click(document.querySelector('#late')!);
    act(() => vi.advanceTimersByTime(0));
    expect(onDoneChange).toHaveBeenCalledWith(['late']);
  });

  it('ends the show without a mark on Esc', async () => {
    const onDoneChange = vi.fn<(done: readonly string[]) => void>();
    const onActiveChange = vi.fn<(active: string | null) => void>();
    render(<Page open defaultExpanded onDoneChange={onDoneChange} onActiveChange={onActiveChange} />);
    pick('Search for a file');
    await settle();
    expect(dialog()).toHaveAccessibleName('Find anything');
    fireEvent.keyDown(dialog(), { key: 'Escape' });
    expect(onActiveChange.mock.calls).toEqual([['search'], [null]]);
    expect(onDoneChange).not.toHaveBeenCalled();
    // Esc ended the show, not the checklist: the list is back, on the task after the one closed.
    expect(layer()).toHaveAttribute('data-expanded');
    expect(task('Invite a teammate')).toHaveFocus();
    expect(task('Invite a teammate')).toHaveAttribute('data-next');
  });

  it('shows the task a controlled active names, as a press would, and closes the show when it goes', async () => {
    const onActiveChange = vi.fn<(active: string | null) => void>();
    const onDoneChange = vi.fn<(done: readonly string[]) => void>();
    const { rerender } = render(<Page open defaultExpanded active={null} onActiveChange={onActiveChange} onDoneChange={onDoneChange} />);
    // A press only asks.
    pick('Search for a file');
    await settle();
    expect(onActiveChange).toHaveBeenLastCalledWith('search');
    expect(tourLayer()).toBeNull();
    expect(layer()).toHaveAttribute('data-expanded');

    rerender(<Page open defaultExpanded active="search" onActiveChange={onActiveChange} onDoneChange={onDoneChange} />);
    await settle();
    expect(layer()).not.toHaveAttribute('data-expanded');
    expect(dialog()).toHaveAccessibleName('Find anything');
    // Another task straight away: the show moves to it.
    rerender(<Page open defaultExpanded active="create" onActiveChange={onActiveChange} onDoneChange={onDoneChange} />);
    await settle();
    expect(dialog()).toHaveAccessibleName('Create a project');
    // The app ends it: the show folds back, nothing is marked, nothing is reported back.
    onActiveChange.mockClear();
    rerender(<Page open defaultExpanded active={null} onActiveChange={onActiveChange} onDoneChange={onDoneChange} />);
    expect(tourLayer()).toHaveAttribute('data-state', 'closing');
    await settle(500);
    expect(tourLayer()).toBeNull();
    expect(onActiveChange).not.toHaveBeenCalled();
    expect(onDoneChange).not.toHaveBeenCalled();

    // A done task named by active does not show.
    rerender(<Page open done={['create']} active="create" onActiveChange={onActiveChange} />);
    await settle();
    expect(tourLayer()).toBeNull();
  });

  it('marks through the app: a controlled done only asks, and the task done elsewhere ends its show as done', async () => {
    const onDoneChange = vi.fn<(done: readonly string[]) => void>();
    const onActiveChange = vi.fn<(active: string | null) => void>();
    const { rerender } = render(<Page open defaultExpanded done={['search']} onDoneChange={onDoneChange} onActiveChange={onActiveChange} />);
    pick('Create a project');
    await settle();
    fireEvent.click(document.querySelector('#create')!);
    act(() => vi.advanceTimersByTime(0));
    expect(onDoneChange).toHaveBeenCalledWith(['search', 'create']);
    expect(pill()).toHaveAccessibleName('Get started, 1 of 3 done');
    rerender(<Page open done={['search', 'create']} onDoneChange={onDoneChange} onActiveChange={onActiveChange} />);
    expect(pill()).toHaveAccessibleName('Get started, 2 of 3 done');
    await settle(500);

    // The app marks the shown task itself (its own condition): the show leaves and active is let go.
    onActiveChange.mockClear();
    rerender(<Page open active="invite" done={['search', 'create']} onDoneChange={onDoneChange} onActiveChange={onActiveChange} />);
    await settle();
    expect(dialog()).toHaveAccessibleName('Invite your team');
    rerender(<Page open active="invite" done={['search', 'create', 'invite']} onDoneChange={onDoneChange} onActiveChange={onActiveChange} />);
    expect(tourLayer()).toHaveAttribute('data-state', 'closing');
    expect(onActiveChange).toHaveBeenCalledWith(null);
  });

  it('remembers a task marked in its show under storageKey', async () => {
    const { unmount } = render(<Page open defaultExpanded storageKey={KEY} />);
    await settle();
    pick('Create a project');
    await settle();
    fireEvent.click(document.querySelector('#create')!);
    act(() => vi.advanceTimersByTime(0));
    expect(stored()).toMatchObject({ version: 1, done: ['create'] });
    unmount();
    render(<Page open storageKey={KEY} />);
    await settle();
    expect(pill()).toHaveAccessibleName('Get started, 1 of 3 done');
  });

  it('goes into the All set beat when the show marks the last task', async () => {
    const onFinish = vi.fn<(finish: OnboardingChecklistFinish) => void>();
    render(<Page open defaultExpanded defaultDone={['create', 'search']} onFinish={onFinish} />);
    pick('Invite a teammate');
    await settle();
    fireEvent.click(showButton('Done'));
    expect(pill()).toHaveAccessibleName('All set, 3 of 3 done');
    act(() => vi.advanceTimersByTime(150));
    expect(live()).toHaveTextContent('Invite a teammate: done. 3 of 3. All set');
    act(() => vi.advanceTimersByTime(2300));
    expect(onFinish).toHaveBeenCalledWith({ reason: 'completed' });
  });

  it('ends the show when the pill is pressed during it, and passes overlay="dim" on', async () => {
    const onActiveChange = vi.fn<(active: string | null) => void>();
    render(<Page open defaultExpanded overlay="dim" onActiveChange={onActiveChange} />);
    pick('Search for a file');
    await settle();
    expect(tourLayer()).toHaveAttribute('data-overlay', 'dim');
    fireEvent.click(pill());
    expect(onActiveChange).toHaveBeenLastCalledWith(null);
    expect(layer()).toHaveAttribute('data-expanded');
    expect(tourLayer()).toHaveAttribute('data-state', 'closing');
  });

  it('unmounts during a show without errors', async () => {
    const error = vi.spyOn(console, 'error');
    const { unmount } = render(<Page open defaultExpanded />);
    pick('Create a project');
    await settle();
    expect(dialog()).toBeInTheDocument();
    unmount();
    act(() => vi.advanceTimersByTime(1000));
    expect(tourLayer()).toBeNull();
    expect(layer()).toBeNull();
    expect(error).not.toHaveBeenCalled();
  });

  it('goes to another page in before and marks the task there, with the checklist above the pages', async () => {
    function App() {
      const [page, setPage] = useState<'home' | 'reports'>('home');
      const steps: OnboardingStep[] = [
        { id: 'create', target: '#create', title: 'Create a project', before: () => setPage('home') },
        { id: 'export', target: '#export', title: 'Export a report', task: 'Export a report', before: () => setPage('reports') },
      ];
      return (
        <>
          <output data-page>{page}</output>
          {page === 'home'
            ? <main><button id="create" type="button">New project</button></main>
            : <main><p>Q3 report</p><button id="export" type="button">Export</button></main>}
          <OnboardingChecklist steps={steps} open defaultExpanded reducedMotion storageKey={KEY} />
        </>
      );
    }
    render(<App />);
    await settle();
    expect(document.querySelector('#export')).toBeNull();
    pick('Export a report');
    await settle();
    expect(document.querySelector('[data-page]')).toHaveTextContent('reports');
    expect(dialog()).toHaveAccessibleName('Export a report');
    expect(tourLayer()).not.toHaveAttribute('data-pending');
    fireEvent.click(document.querySelector('#export')!);
    act(() => vi.advanceTimersByTime(0));
    expect(pill()).toHaveAccessibleName('Get started, 1 of 2 done');
    expect(stored()).toMatchObject({ done: ['export'] });
    expect(task('Create a project')).toHaveFocus();
  });
});
