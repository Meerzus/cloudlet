import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import {
  CloudletProvider, Toaster, createCloudlet,
  type CloudletPart, type ReactCloudletController, type ToasterProps,
} from '../../packages/toast/src/index.js';
import { useIslandGuide, type IslandGuideContent, type UseIslandGuideResult } from '../../packages/toast/src/guide.js';
import { getControllerKernel } from '../../packages/toast/src/core/controller.js';

const controllers: ReactCloudletController[] = [];
function controller(options: Parameters<typeof createCloudlet>[0] = {}) {
  const instance = createCloudlet({ autoDismiss: false, ...options });
  controllers.push(instance);
  return instance;
}

/** The latest result of each probe, by name. */
const guides = new Map<string, UseIslandGuideResult>();
function Probe({ name, controller: explicit }: { name: string; controller?: ReactCloudletController | null }) {
  guides.set(name, useIslandGuide(explicit));
  return null;
}
const guide = (name = 'tour') => guides.get(name)!;
function tree(instance: ReactCloudletController, children: ReactNode, options: ToasterProps | null = {}) {
  return <CloudletProvider controller={instance}>{options && <Toaster {...options} />}{children}</CloudletProvider>;
}

const step = (overrides: Partial<IslandGuideContent> = {}): IslandGuideContent => ({
  title: 'Create a project', body: 'Projects keep your files together.', counter: '1/3', label: 'Product tour',
  actions: [{ id: 'skip', label: 'Skip', variant: 'quiet' }, { id: 'back', label: 'Back', disabled: true }, { id: 'next', label: 'Next', variant: 'primary' }],
  ...overrides,
});
const guideBox = () => document.querySelector<HTMLElement>('.cloudlet-guide');
const host = () => screen.getByRole('region', { name: 'Notifications' });

beforeEach(() => vi.spyOn(document, 'hasFocus').mockReturnValue(true));
afterEach(() => {
  cleanup();
  guides.clear();
  controllers.splice(0).forEach(instance => instance.dispose());
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('useIslandGuide', () => {
  it('shows the content in the Island in the layout of the tour step, and reports where it is', () => {
    const instance = controller();
    render(tree(instance, <Probe name="tour" />));
    expect(guide().active).toBe(false);
    expect(guide().frame).toBeNull();
    let result;
    act(() => { result = guide().show(step()); });
    expect(result).toEqual({ status: 'shown' });
    const box = guideBox()!;
    expect(box).not.toBeNull();
    expect(host()).toHaveAttribute('data-guide', '');
    expect(box).toHaveAccessibleName('Create a project');
    expect(within(box).getByText('1/3')).toHaveClass('cloudlet-guide-counter');
    expect(within(box).getByText('Projects keep your files together.')).toHaveClass('cloudlet-guide-body');
    expect(within(box).getAllByRole('button').map(button => button.textContent)).toEqual(['Skip', 'Back', 'Next']);
    expect(within(box).getByRole('button', { name: 'Next' })).toHaveAttribute('data-variant', 'primary');
    expect(within(box).getByRole('button', { name: 'Skip' })).toHaveAttribute('data-variant', 'quiet');
    expect(within(box).getByRole('button', { name: 'Back' })).toHaveAttribute('data-variant', 'default');
    expect(within(box).getByRole('button', { name: 'Back' })).toBeDisabled();
    // No close button and, with an empty stack, no badge.
    expect(within(box).queryByRole('button', { name: /close/i })).toBeNull();
    expect(box.querySelector('.cloudlet-badge')).toBeNull();
    expect(guide().active).toBe(true);
    // jsdom's measured box (tests/setup/react.ts).
    expect(guide().frame).toEqual({ x: 0, y: 0, width: 352, height: 56 });
    // The core names the guest by its label for agents; the public snapshot keeps the Island collapsed.
    expect(getControllerKernel(instance).guest?.view.ref).toBe('Product tour');
    expect(instance.getSnapshot().island.open).toBe(false);
  });

  it('replaces the content with the next show, without a commit of the controller', () => {
    const instance = controller();
    render(tree(instance, <Probe name="tour" />));
    act(() => { guide().show(step()); });
    const revision = instance.getSnapshot().revision;
    act(() => { guide().show(step({ title: 'Invite a teammate', body: undefined, counter: '2/3', pending: true,
      actions: [{ id: 'back', label: 'Back' }, { id: 'next', label: 'Next', variant: 'primary' }] })); });
    const box = guideBox()!;
    expect(box).toHaveAccessibleName('Invite a teammate');
    expect(within(box).getByText('2/3')).toBeInTheDocument();
    expect(box.querySelector('.cloudlet-guide-body')).toBeNull();
    expect(box).toHaveAttribute('data-pending', 'true');
    expect(within(box).getByRole('button', { name: 'Back' })).toBeEnabled();
    expect(instance.getSnapshot().revision).toBe(revision);
    // A new label renames the guest in the core.
    act(() => { guide().show(step({ label: 'Setup tour' })); });
    expect(getControllerKernel(instance).guest?.view.ref).toBe('Setup tour');
    expect(guideBox()).not.toHaveAttribute('data-pending');
  });

  it('calls onAction with the button id, never for a disabled one, and onDismiss on Escape', () => {
    const instance = controller();
    const onAction = vi.fn();
    const onDismiss = vi.fn();
    render(tree(instance, <Probe name="tour" />));
    act(() => { guide().show(step({ onAction, onDismiss })); });
    const box = guideBox()!;
    fireEvent.click(within(box).getByRole('button', { name: 'Next' }));
    fireEvent.click(within(box).getByRole('button', { name: 'Skip' }));
    fireEvent.click(within(box).getByRole('button', { name: 'Back' }));
    expect(onAction.mock.calls).toEqual([['next'], ['skip']]);
    fireEvent.keyDown(within(box).getByRole('button', { name: 'Next' }), { key: 'Escape' });
    expect(onDismiss).toHaveBeenCalledTimes(1);
    // The guide stays until the app hides it.
    expect(guideBox()).not.toBeNull();
  });

  it('reports a throwing callback as a diagnostic', () => {
    const onDiagnostic = vi.fn();
    const instance = controller({ onDiagnostic });
    render(tree(instance, <Probe name="tour" />));
    act(() => { guide().show(step({ onAction: () => { throw new Error('boom'); } })); });
    expect(() => fireEvent.click(screen.getByRole('button', { name: 'Next' }))).not.toThrow();
    expect(onDiagnostic).toHaveBeenCalledWith(expect.objectContaining({ code: 'callback-error', source: 'useIslandGuide.onAction' }));
  });

  it('gives the Island back on hide', () => {
    const instance = controller();
    render(tree(instance, <Probe name="tour" />));
    act(() => { guide().show(step()); });
    act(() => { guide().hide(); });
    expect(guideBox()).toBeNull();
    expect(host()).not.toHaveAttribute('data-guide');
    expect(guide().active).toBe(false);
    expect(guide().frame).toBeNull();
    expect(getControllerKernel(instance).guest).toBeNull();
    // Hiding again changes nothing.
    act(() => { guide().hide(); });
    expect(guide().active).toBe(false);
  });

  it('refuses a second hook while the first holds the Island', () => {
    const instance = controller();
    render(tree(instance, <><Probe name="tour" /><Probe name="other" /></>));
    act(() => { guide('tour').show(step()); });
    let result;
    act(() => { result = guide('other').show(step({ title: 'Another guide' })); });
    expect(result).toEqual({ status: 'rejected', reason: 'occupied' });
    expect(guide('other').active).toBe(false);
    expect(guide('other').frame).toBeNull();
    expect(guideBox()).toHaveAccessibleName('Create a project');
    // The second hook's hide takes nothing away.
    act(() => { guide('other').hide(); });
    expect(guide('tour').active).toBe(true);
    act(() => { guide('tour').hide(); });
    act(() => { result = guide('other').show(step({ title: 'Another guide' })); });
    expect(result).toEqual({ status: 'shown' });
    expect(guideBox()).toHaveAccessibleName('Another guide');
  });

  it('keeps notifications in the stack while it is there: none opens the Island, the badge counts them', () => {
    vi.useFakeTimers();
    const instance = controller();
    render(tree(instance, <Probe name="tour" />));
    act(() => { guide().show(step()); });
    act(() => { instance.show({ title: 'Deployed', attention: 'open' }); });
    act(() => { vi.advanceTimersByTime(2000); });
    expect(instance.getSnapshot().island.open).toBe(false);
    const shell = document.querySelector('.cloudlet-stack > .cloudlet-shell');
    expect(shell).toHaveAttribute('hidden');
    // The pill is in the hidden shell: out of reach.
    expect(screen.queryByRole('button', { name: 'Deployed' })).toBeNull();
    expect(guideBox()!.querySelector('.cloudlet-guide-badge')).toHaveTextContent('1');
    act(() => { instance.show({ title: 'Invoice paid', attention: 'open' }); });
    expect(guideBox()!.querySelector('.cloudlet-guide-badge')).toHaveTextContent('2');
    expect(document.querySelectorAll('.cloudlet-stack > [data-cloudlet-tail]')).toHaveLength(0);
    // After hide the attention queue opens the waiting notification as usual.
    act(() => { guide().hide(); });
    expect(shell).not.toHaveAttribute('hidden');
    act(() => { vi.advanceTimersByTime(600); });
    expect(instance.getSnapshot().island.open).toBe(true);
    expect(host()).toHaveAttribute('data-state', 'island');
  });

  it('gives the Island back when the hook unmounts', () => {
    const instance = controller();
    const { rerender } = render(tree(instance, <Probe name="tour" />));
    act(() => { guide().show(step()); });
    rerender(tree(instance, null));
    expect(guideBox()).toBeNull();
    expect(getControllerKernel(instance).guest).toBeNull();
  });

  it('draws nothing without a Toaster, says so, and appears once one mounts', () => {
    const instance = controller();
    const { rerender } = render(tree(instance, <Probe name="tour" />, null));
    let result;
    act(() => { result = guide().show(step()); });
    expect(result).toEqual({ status: 'waiting', reason: 'no-host' });
    expect(guideBox()).toBeNull();
    expect(guide().active).toBe(true);
    expect(guide().frame).toBeNull();
    rerender(tree(instance, <Probe name="tour" />));
    expect(guideBox()).toHaveAccessibleName('Create a project');
    expect(guide().frame).not.toBeNull();
    // The Toaster leaves: the guide still holds the Island, with nothing drawn.
    rerender(tree(instance, <Probe name="tour" />, null));
    expect(guide().active).toBe(true);
    expect(guide().frame).toBeNull();
  });

  it('refuses without a controller, after dispose and for invalid content', () => {
    render(<Probe name="lonely" />);
    expect(guide('lonely').show(step())).toEqual({ status: 'rejected', reason: 'no-controller' });
    guides.clear();
    const onDiagnostic = vi.fn();
    const instance = controller({ onDiagnostic });
    render(<Probe name="explicit" controller={instance} />);
    for (const content of [{ actions: [] }, step({ actions: [{ id: 'a', label: 'A' }, { id: 'a', label: 'B' }] }),
      step({ actions: [{ id: 'a', label: 'A', variant: 'loud' as 'quiet' }] }), step({ label: '' }), null]) {
      expect(guide('explicit').show(content as IslandGuideContent)).toEqual({ status: 'rejected', reason: 'invalid-input' });
    }
    expect(onDiagnostic).toHaveBeenCalledWith(expect.objectContaining({ code: 'invalid-input', source: 'useIslandGuide.show' }));
    expect(getControllerKernel(instance).guest).toBeNull();
    act(() => instance.dispose());
    expect(guide('explicit').show(step())).toEqual({ status: 'rejected', reason: 'disposed' });
  });

  it('adds classNames to the guide parts', () => {
    const instance = controller();
    instance.show({ title: 'Waiting', attention: 'stack' });
    const parts: CloudletPart[] = ['guide', 'guide-header', 'guide-title', 'guide-counter', 'guide-body', 'guide-actions', 'guide-action', 'badge'];
    const classNames = Object.fromEntries(parts.map(part => [part, `app-${part}`]));
    render(tree(instance, <Probe name="tour" />, { classNames }));
    act(() => { guide().show(step()); });
    for (const part of parts) {
      const element = guideBox()!.matches(`.app-${part}`) ? guideBox() : guideBox()!.querySelector(`.app-${part}`);
      expect(element, part).not.toBeNull();
    }
    expect(guideBox()!.querySelector('.app-badge')).toHaveClass('cloudlet-guide-badge');
  });
});
