import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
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
