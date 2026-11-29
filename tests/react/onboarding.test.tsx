import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { Onboarding, type OnboardingFinish, type OnboardingStep } from '@/components/ui/onboarding/onboarding';

const STEPS: readonly OnboardingStep[] = [
  { id: 'create', target: '#create', title: 'Create a project', body: 'Start here.' },
  { id: 'search', target: '#search', title: 'Find anything', body: 'Search across projects.' },
  { id: 'done', title: 'You are all set' },
];

function Page({ children }: { children: React.ReactNode }) {
  return (
    <>
      <button id="create" type="button">New project</button>
      <button id="search" type="button">Search</button>
      {children}
    </>
  );
}

const dialog = () => screen.getByRole('dialog');
const layer = () => document.querySelector<HTMLElement>('.onboarding');
const button = (name: string) => within(dialog()).getByRole('button', { name });
const dimPath = () => document.querySelector('.onboarding-dim')?.getAttribute('d') ?? '';

describe('Onboarding', () => {
  it('renders nothing while closed and opens on its own with defaultOpen', async () => {
    const { rerender } = render(<Page><Onboarding steps={STEPS} /></Page>);
    expect(layer()).toBeNull();
    rerender(<Page><Onboarding key="open" steps={STEPS} defaultOpen /></Page>);
    expect(await screen.findByRole('dialog', { name: 'Create a project' })).toHaveAccessibleDescription('Start here.');
    expect(within(dialog()).getByText('1/3')).toBeInTheDocument();
    expect(layer()?.parentElement).toBe(document.body);
    expect(dialog()).toHaveAttribute('aria-modal', 'false');
  });

  it('goes through the steps with Next and Back; Back is off on the first step and Done ends it', async () => {
    render(<Page><Onboarding steps={STEPS} defaultOpen /></Page>);
    await screen.findByRole('dialog', { name: 'Create a project' });
    expect(button('Back')).toBeDisabled();
    fireEvent.click(button('Next'));
    expect(dialog()).toHaveAccessibleName('Find anything');
    expect(within(dialog()).getByText('2/3')).toBeInTheDocument();
    expect(button('Back')).toBeEnabled();
    fireEvent.click(button('Back'));
    expect(dialog()).toHaveAccessibleName('Create a project');
    fireEvent.click(button('Next'));
    fireEvent.click(button('Next'));
    expect(dialog()).toHaveAccessibleName('You are all set');
    expect(within(dialog()).queryByRole('button', { name: 'Next' })).toBeNull();
    expect(button('Done')).toBeInTheDocument();
  });

  it('reports Done as completed and Skip as skipped, closes and leaves the page', async () => {
    const onFinish = vi.fn<(finish: OnboardingFinish) => void>();
    const onOpenChange = vi.fn<(open: boolean) => void>();
    const { unmount } = render(<Page><Onboarding steps={STEPS} defaultOpen defaultStep="done" reducedMotion onFinish={onFinish} onOpenChange={onOpenChange} /></Page>);
    await screen.findByRole('dialog');
    fireEvent.click(button('Done'));
    // A second press while it fades out does not finish twice.
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(onFinish).toHaveBeenCalledTimes(1);
    expect(onFinish).toHaveBeenCalledWith({ reason: 'completed', step: 'done' });
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(layer()?.dataset.state).toBe('closing');
    await waitFor(() => expect(layer()).toBeNull());
    unmount();

    onFinish.mockClear();
    render(<Page><Onboarding steps={STEPS} defaultOpen reducedMotion onFinish={onFinish} /></Page>);
    await screen.findByRole('dialog');
    fireEvent.click(button('Next'));
    fireEvent.click(button('Skip'));
    expect(onFinish).toHaveBeenCalledWith({ reason: 'skipped', step: 'search' });
    await waitFor(() => expect(layer()).toBeNull());
  });

  it('follows a controlled open; closing it from the app reports nothing', async () => {
    const onFinish = vi.fn();
    const onOpenChange = vi.fn();
    const { rerender } = render(<Page><Onboarding steps={STEPS} open={false} reducedMotion onFinish={onFinish} onOpenChange={onOpenChange} /></Page>);
    expect(layer()).toBeNull();
    rerender(<Page><Onboarding steps={STEPS} open reducedMotion onFinish={onFinish} onOpenChange={onOpenChange} /></Page>);
    await screen.findByRole('dialog', { name: 'Create a project' });
    rerender(<Page><Onboarding steps={STEPS} open={false} reducedMotion onFinish={onFinish} onOpenChange={onOpenChange} /></Page>);
    await waitFor(() => expect(layer()).toBeNull());
    expect(onFinish).not.toHaveBeenCalled();
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it('asks a controlled owner to close on Skip and stays until it does', async () => {
    const onOpenChange = vi.fn();
    render(<Page><Onboarding steps={STEPS} open reducedMotion onOpenChange={onOpenChange} /></Page>);
    await screen.findByRole('dialog');
    fireEvent.click(button('Skip'));
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(dialog()).toHaveAccessibleName('Create a project');
  });

  it('follows a controlled step and asks for the next one', async () => {
    const onStepChange = vi.fn();
    const { rerender } = render(<Page><Onboarding steps={STEPS} open step="search" onStepChange={onStepChange} reducedMotion /></Page>);
    expect(await screen.findByRole('dialog', { name: 'Find anything' })).toBeInTheDocument();
    fireEvent.click(button('Next'));
    expect(onStepChange).toHaveBeenCalledWith('done');
    expect(dialog()).toHaveAccessibleName('Find anything');
    rerender(<Page><Onboarding steps={STEPS} open step="done" onStepChange={onStepChange} reducedMotion /></Page>);
    expect(dialog()).toHaveAccessibleName('You are all set');
  });

  it('starts an uncontrolled tour over when it opens again', async () => {
    function Owner() {
      const [open, setOpen] = useState(true);
      return (
        <Page>
          <button type="button" onClick={() => setOpen((value) => !value)}>Toggle</button>
          <Onboarding steps={STEPS} open={open} onOpenChange={setOpen} reducedMotion />
        </Page>
      );
    }
    render(<Owner />);
    await screen.findByRole('dialog');
    fireEvent.click(button('Next'));
    expect(dialog()).toHaveAccessibleName('Find anything');
    fireEvent.click(screen.getByRole('button', { name: 'Toggle' }));
    await waitFor(() => expect(layer()).toBeNull());
    fireEvent.click(screen.getByRole('button', { name: 'Toggle' }));
    expect(await screen.findByRole('dialog', { name: 'Create a project' })).toBeInTheDocument();
  });

  it('cuts the dimming around the target and closes it for a step without a target', async () => {
    render(<Page><Onboarding steps={STEPS} defaultOpen reducedMotion /></Page>);
    await screen.findByRole('dialog');
    // Two closed subpaths: the viewport and the cutout around #create (setup measures every element 352 × 56 at 0, 0).
    expect(dimPath().match(/Z/g)).toHaveLength(2);
    expect(dimPath()).toContain('H352A');
    fireEvent.click(button('Next'));
    fireEvent.click(button('Next'));
    expect(dimPath().match(/Z/g)).toHaveLength(1);
  });

  it('stands a step without a target in the centre', async () => {
    render(<Page><Onboarding steps={STEPS} defaultOpen defaultStep="done" reducedMotion /></Page>);
    await screen.findByRole('dialog', { name: 'You are all set' });
    const { innerWidth, innerHeight } = window;
    // jsdom lays nothing out: the pill measures 0 × 0, so its corner is the viewport's centre.
    expect(dialog().style.transform).toBe(`translate3d(${innerWidth / 2}px, ${innerHeight / 2}px, 0)`);
    expect(dimPath()).toBe(`M0 0H${innerWidth}V${innerHeight}H0Z`);
  });

  it('shows a step whose target is missing in the centre, warns in development and keeps the count', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const steps: OnboardingStep[] = [{ id: 'ghost', target: '#nowhere', title: 'Ghost' }, { id: 'two', target: '#create', title: 'Two' }];
    render(<Page><Onboarding steps={steps} defaultOpen reducedMotion /></Page>);
    await screen.findByRole('dialog', { name: 'Ghost' });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]?.[0]).toContain('"ghost"');
    expect(warn.mock.calls[0]?.[0]).toContain('#nowhere');
    expect(within(dialog()).getByText('1/2')).toBeInTheDocument();
    expect(dimPath().match(/Z/g)).toHaveLength(1);
  });

  it('takes a ref or a function as the target', async () => {
    function WithRef() {
      const [node, setNode] = useState<HTMLButtonElement | null>(null);
      return (
        <>
          <button ref={setNode} type="button">Settings</button>
          {node ? <Onboarding steps={[{ id: 'ref', target: { current: node }, title: 'By ref' }, { id: 'fn', target: () => node, title: 'By function' }]} defaultOpen reducedMotion /> : null}
        </>
      );
    }
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    render(<WithRef />);
    await screen.findByRole('dialog', { name: 'By ref' });
    expect(dimPath().match(/Z/g)).toHaveLength(2);
    fireEvent.click(button('Next'));
    expect(dimPath().match(/Z/g)).toHaveLength(2);
    expect(warn).not.toHaveBeenCalled();
  });

  it('marks the overlay mode, reduced motion and the class on the layer', async () => {
    render(<Page><Onboarding steps={STEPS} defaultOpen overlay="none" reducedMotion className="tour" /></Page>);
    await screen.findByRole('dialog');
    expect(layer()).toHaveAttribute('data-overlay', 'none');
    expect(layer()).toHaveAttribute('data-motion', 'reduced');
    expect(layer()).toHaveClass('onboarding', 'tour');
    expect(layer()?.dataset.state).toBe('open');
  });

  it('reads reduced motion from a data-reduced-motion attribute on <html>, live', async () => {
    render(<Page><Onboarding steps={STEPS} defaultOpen /></Page>);
    await screen.findByRole('dialog');
    expect(layer()).toHaveAttribute('data-motion', 'full');
    await act(async () => {
      document.documentElement.setAttribute('data-reduced-motion', '');
      await Promise.resolve();
    });
    expect(layer()).toHaveAttribute('data-motion', 'reduced');
    document.documentElement.removeAttribute('data-reduced-motion');
  });

  it('uses custom button labels', async () => {
    render(<Page><Onboarding steps={STEPS} defaultOpen labels={{ next: 'Weiter', back: 'Zurück', skip: 'Überspringen' }} /></Page>);
    await screen.findByRole('dialog');
    expect(button('Weiter')).toBeInTheDocument();
    expect(button('Zurück')).toBeInTheDocument();
    expect(button('Überspringen')).toBeInTheDocument();
  });

  it('keeps presses inside the tour from reaching the app around it', async () => {
    const onClick = vi.fn();
    render(
      <div onClick={onClick}>
        <Page><Onboarding steps={STEPS} defaultOpen /></Page>
      </div>,
    );
    await screen.findByRole('dialog');
    fireEvent.click(button('Next'));
    expect(onClick).not.toHaveBeenCalled();
  });
});
