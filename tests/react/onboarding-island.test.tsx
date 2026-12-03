import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CloudletProvider, Toaster, createCloudlet, type ReactCloudletController } from '../../packages/toast/src/index.js';
import { getControllerKernel } from '../../packages/toast/src/core/controller.js';
import { OnboardingIsland, type OnboardingFinish, type OnboardingIslandProps, type OnboardingStep } from '@/components/ui/onboarding-island/onboarding-island';
import { inflate, roundedRectPath, type Rect } from '@/components/ui/onboarding/geometry';

const STEPS: readonly OnboardingStep[] = [
  { id: 'create', target: '#create', title: 'Create a project', body: 'Start here.' },
  { id: 'search', target: '#search', title: 'Find anything', body: 'Search across projects.' },
  { id: 'end', title: 'That is all' },
];

/** Where each element of the page stands; everything else measures as tests/setup/react.ts says (352 × 56 at the corner, the Island's frame too). */
const boxes = new Map<string, Rect>([
  ['create', { x: 100, y: 400, width: 120, height: 40 }],
  ['search', { x: 500, y: 600, width: 80, height: 30 }],
]);

function Page({ children }: { children?: ReactNode }) {
  return (
    <>
      <button id="create" type="button">New project</button>
      <button id="search" type="button">Search</button>
      {children}
    </>
  );
}

const controllers: ReactCloudletController[] = [];
function controller() {
  const instance = createCloudlet({ autoDismiss: false });
  controllers.push(instance);
  return instance;
}

function Tour({ instance, toaster = true, ...props }: Partial<OnboardingIslandProps> & { instance: ReactCloudletController | null; toaster?: boolean }) {
  return (
    <CloudletProvider controller={instance}>
      {toaster ? <Toaster /> : null}
      <Page>
        <OnboardingIsland steps={STEPS} reducedMotion {...props} />
      </Page>
    </CloudletProvider>
  );
}

const guideBox = () => document.querySelector<HTMLElement>('.cloudlet-guide:not([data-leaving])');
const title = () => guideBox()?.querySelector('.cloudlet-guide-title')?.textContent;
const counter = () => guideBox()?.querySelector('.cloudlet-guide-counter')?.textContent;
const button = (name: string) => within(guideBox()!).getByRole('button', { name });
const layer = () => document.querySelector<HTMLElement>('.onboarding-island');
const ringPath = () => document.querySelector('.onboarding-island-ring')?.getAttribute('d') ?? '';
const threadPath = () => document.querySelector('.onboarding-island-thread')?.getAttribute('d') ?? '';
const ringOn = (box: Rect) => roundedRectPath(inflate(box, 6), 6);
const marksShown = () => {
  const element = layer();
  return element?.dataset.state === 'open' && element.hasAttribute('data-lit') && !element.hasAttribute('data-away');
};

beforeEach(() => {
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const box = boxes.get(this.id) ?? { x: 0, y: 0, width: 352, height: 56 };
    return { ...box, top: box.y, left: box.x, right: box.x + box.width, bottom: box.y + box.height, toJSON() {} } as DOMRect;
  });
});
afterEach(() => {
  cleanup();
  controllers.splice(0).forEach((instance) => instance.dispose());
  boxes.delete('later');
  boxes.delete('bar');
  boxes.set('create', { x: 100, y: 400, width: 120, height: 40 });
  boxes.set('search', { x: 500, y: 600, width: 80, height: 30 });
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('OnboardingIsland', () => {
  it('shows the steps in the Island: title, text, count, Skip · Back · Next, named by the tour', async () => {
    const instance = controller();
    render(<Tour instance={instance} defaultOpen />);
    await waitFor(() => expect(title()).toBe('Create a project'));
    const box = guideBox()!;
    expect(box).toHaveAccessibleName('Product tour');
    expect(box.querySelector('.cloudlet-guide-body')).toHaveTextContent('Start here.');
    expect(counter()).toBe('1/3');
    expect(within(box).getAllByRole('button').map((item) => item.textContent)).toEqual(['Skip', 'Back', 'Next']);
    expect(button('Back')).toBeDisabled();
    expect(button('Next')).toHaveAttribute('data-variant', 'primary');
    expect(getControllerKernel(instance).guest?.view.ref).toBe('Product tour');
    // The page stays as it was: nothing dims it, and the Island holds the tour, not a notification.
    expect(document.querySelector('.onboarding')).toBeNull();
    expect(instance.getSnapshot().island.open).toBe(false);

    fireEvent.click(button('Next'));
    expect(title()).toBe('Find anything');
    expect(counter()).toBe('2/3');
    expect(button('Back')).toBeEnabled();
    fireEvent.click(button('Back'));
    expect(title()).toBe('Create a project');
    fireEvent.click(button('Next'));
    fireEvent.click(button('Next'));
    expect(title()).toBe('That is all');
    expect(button('Done')).toBeInTheDocument();
  });

  it('says "You\'re all set" after Done and gives the Island back a moment later', async () => {
    const onFinish = vi.fn<(finish: OnboardingFinish) => void>();
    const instance = controller();
    render(<Tour instance={instance} defaultOpen defaultStep="end" onFinish={onFinish} />);
    await waitFor(() => expect(title()).toBe('That is all'));
    vi.useFakeTimers();
    fireEvent.click(button('Done'));
    expect(onFinish).toHaveBeenCalledWith({ reason: 'completed', step: 'end' });
    expect(title()).toBe("You're all set");
    expect(within(guideBox()!).queryAllByRole('button')).toHaveLength(0);
    // Under reduced motion it stays 0.6 s.
    act(() => { vi.advanceTimersByTime(500); });
    expect(getControllerKernel(instance).guest).not.toBeNull();
    act(() => { vi.advanceTimersByTime(200); });
    expect(getControllerKernel(instance).guest).toBeNull();
    expect(layer()).toBeNull();
  });

  it('skips with Skip and with Esc in the Island, and the Island goes at once', async () => {
    const onFinish = vi.fn<(finish: OnboardingFinish) => void>();
    const instance = controller();
    const { unmount } = render(<Tour instance={instance} defaultOpen onFinish={onFinish} />);
    await waitFor(() => expect(title()).toBe('Create a project'));
    fireEvent.keyDown(button('Next'), { key: 'Escape' });
    expect(onFinish).toHaveBeenLastCalledWith({ reason: 'skipped', step: 'create' });
    expect(getControllerKernel(instance).guest).toBeNull();
    unmount();

    const second = controller();
    render(<Tour instance={second} defaultOpen onFinish={onFinish} />);
    await waitFor(() => expect(title()).toBe('Create a project'));
    fireEvent.click(button('Skip'));
    expect(onFinish).toHaveBeenLastCalledWith({ reason: 'skipped', step: 'create' });
    expect(getControllerKernel(second).guest).toBeNull();
  });

  it('rings the target and runs the thread from the Island to it; both follow the step and leave a step without a target', async () => {
    const instance = controller();
    render(<Tour instance={instance} defaultOpen />);
    await waitFor(() => expect(marksShown()).toBe(true));
    expect(ringPath()).toBe(ringOn(boxes.get('create')!));
    // From the Island (0, 0, 352 × 56) straight down to the ring's top edge, without a bend under reduced motion.
    expect(threadPath()).toBe('M176 56Q176 225 176 394');
    // The marks never take a press from the page.
    expect(layer()).toHaveAttribute('aria-hidden', 'true');

    fireEvent.click(button('Next'));
    expect(ringPath()).toBe(ringOn(boxes.get('search')!));
    expect(threadPath()).toBe('M352 56Q423 325 494 594');

    // The target moves (a scroll): the ring and the thread go with it.
    boxes.set('search', { x: 500, y: 500, width: 80, height: 30 });
    act(() => { document.dispatchEvent(new Event('scroll')); });
    expect(ringPath()).toBe(ringOn(boxes.get('search')!));

    fireEvent.click(button('Next'));
    expect(title()).toBe('That is all');
    expect(marksShown()).toBe(false);
  });

  it('keeps the ring on a pinned target under the Island and reaches its visible edge, without scrolling it', async () => {
    boxes.set('create', { x: 40, y: 20, width: 300, height: 120 });
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    const instance = controller();
    render(
      <CloudletProvider controller={instance}>
        <Toaster />
        <header style={{ position: 'fixed' }}><button id="create" type="button">New project</button></header>
        <button id="search" type="button">Search</button>
        <OnboardingIsland steps={STEPS} reducedMotion defaultOpen />
      </CloudletProvider>,
    );
    await waitFor(() => expect(marksShown()).toBe(true));
    expect(ringPath()).toBe(ringOn(boxes.get('create')!));
    // The ring (34, 14, 312 × 132) lies partly under the Island (0, 0, 352 × 56): the thread runs to the middle of what is in sight below it.
    expect(threadPath()).toBe('M190 56Q190 78.5 190 101');
    expect(scroll).not.toHaveBeenCalled();
    // @ts-expect-error jsdom has no scrollIntoView of its own.
    delete Element.prototype.scrollIntoView;
  });

  it('scrolls a target under the Island clear of it, by the height of the Island', async () => {
    boxes.set('create', { x: 100, y: 30, width: 120, height: 40 });
    let margin = '';
    const scroll = vi.fn(function (this: HTMLElement) {
      margin = this.style.scrollMarginTop;
    });
    Element.prototype.scrollIntoView = scroll;
    const instance = controller();
    render(<Tour instance={instance} defaultOpen />);
    await waitFor(() => expect(scroll).toHaveBeenCalled());
    expect(scroll).toHaveBeenCalledWith({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
    // The Island rests at the top, 56 px tall: the target lands 12 px below it; the margin was for this call only.
    expect(margin).toBe('68px');
    expect(document.getElementById('create')!.style.scrollMarginTop).toBe('');
    // @ts-expect-error jsdom has no scrollIntoView of its own.
    delete Element.prototype.scrollIntoView;
  });

  it('pulses the count in the Island while a step waits for its target, with Next off, and goes on once it appears', async () => {
    const steps: OnboardingStep[] = [
      { id: 'later', target: '#later', title: 'Open the report', timeout: Number.POSITIVE_INFINITY },
      { id: 'end', title: 'Done' },
    ];
    function Late() {
      const [shown, setShown] = useState(false);
      return (
        <>
          <button type="button" onClick={() => setShown(true)}>Load</button>
          {shown ? <div id="later">Report</div> : null}
        </>
      );
    }
    boxes.set('later', { x: 200, y: 300, width: 100, height: 40 });
    const instance = controller();
    render(
      <CloudletProvider controller={instance}>
        <Toaster />
        <Late />
        <OnboardingIsland steps={steps} reducedMotion defaultOpen />
      </CloudletProvider>,
    );
    await waitFor(() => expect(guideBox()).toHaveAttribute('data-pending', 'true'));
    expect(button('Next')).toBeDisabled();
    expect(marksShown()).toBe(false);
    fireEvent.click(screen.getAllByRole('button', { name: 'Load' })[0]!);
    await waitFor(() => expect(guideBox()).not.toHaveAttribute('data-pending', 'true'));
    expect(button('Next')).toBeEnabled();
    await waitFor(() => expect(ringPath()).toBe(ringOn(boxes.get('later')!)));
  });

  it('keeps the tour when a notification arrives mid-tour: it waits with a badge and opens after Skip', async () => {
    const instance = controller();
    render(<Tour instance={instance} defaultOpen />);
    await waitFor(() => expect(title()).toBe('Create a project'));
    vi.useFakeTimers();
    act(() => { instance.show({ title: 'Deployed', attention: 'open' }); });
    act(() => { vi.advanceTimersByTime(2000); });
    expect(title()).toBe('Create a project');
    expect(instance.getSnapshot().island.open).toBe(false);
    expect(guideBox()!.querySelector('.cloudlet-guide-badge')).toHaveTextContent('1');
    fireEvent.click(button('Next'));
    expect(title()).toBe('Find anything');
    fireEvent.click(button('Skip'));
    act(() => { vi.advanceTimersByTime(600); });
    expect(instance.getSnapshot().island.open).toBe(true);
  });

  it('moves focus into the Island only when the app opens it right after a press', async () => {
    const instance = controller();
    function Started() {
      const [open, setOpen] = useState(false);
      return (
        <CloudletProvider controller={instance}>
          <Toaster />
          <Page>
            <button type="button" onClick={() => setOpen(true)}>Start tour</button>
            <OnboardingIsland steps={STEPS} reducedMotion open={open} onOpenChange={setOpen} />
          </Page>
        </CloudletProvider>
      );
    }
    render(<Started />);
    const start = screen.getByRole('button', { name: 'Start tour' });
    start.focus();
    fireEvent.pointerDown(start);
    fireEvent.click(start);
    await waitFor(() => expect(title()).toBe('Create a project'));
    await waitFor(() => expect(button('Next')).toHaveFocus());
    // Skip gives focus back to where it was before the Island took it.
    fireEvent.click(button('Skip'));
    expect(start).toHaveFocus();
  });

  it('leaves focus where it is for a tour that opens on its own, or one the app opens without a press', async () => {
    const instance = controller();
    render(<Tour instance={instance} defaultOpen />);
    const create = screen.getByRole('button', { name: 'New project' });
    create.focus();
    await waitFor(() => expect(title()).toBe('Create a project'));
    expect(create).toHaveFocus();
    cleanup();

    const second = controller();
    const { rerender } = render(<Tour instance={second} open={false} />);
    const search = screen.getByRole('button', { name: 'Search' });
    search.focus();
    rerender(<Tour instance={second} open />);
    await waitFor(() => expect(title()).toBe('Create a project'));
    expect(search).toHaveFocus();
  });

  it('moves without flight under reduced motion: the ring lands on its target at once', async () => {
    const instance = controller();
    render(<Tour instance={instance} defaultOpen />);
    await waitFor(() => expect(marksShown()).toBe(true));
    expect(layer()).toHaveAttribute('data-motion', 'reduced');
    fireEvent.click(button('Next'));
    // No frame passes: the ring is already on the next target.
    expect(ringPath()).toBe(ringOn(boxes.get('search')!));
    // The pointer does not bend the thread.
    fireEvent.pointerMove(document, { clientX: 520, clientY: 300 });
    expect(threadPath()).toBe('M352 56Q423 325 494 594');
  });

  it('flies the ring under full motion: it grows out of the Island and lands on its target', async () => {
    const instance = controller();
    render(<Tour instance={instance} defaultOpen reducedMotion={false} />);
    await waitFor(() => expect(marksShown()).toBe(true));
    expect(layer()).toHaveAttribute('data-motion', 'full');
    expect(ringPath()).not.toBe(ringOn(boxes.get('create')!));
    await waitFor(() => expect(ringPath()).toBe(ringOn(boxes.get('create')!)), { timeout: 3000 });
  });

  it('shows nothing without a Toaster or a controller, and says so in development', async () => {
    vi.useFakeTimers();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const instance = controller();
    const { unmount } = render(<Tour instance={instance} toaster={false} defaultOpen />);
    act(() => { vi.advanceTimersByTime(600); });
    expect(guideBox()).toBeNull();
    expect(marksShown()).toBe(false);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('no Toaster of this controller is mounted'));
    unmount();

    render(<Tour instance={null} toaster={false} defaultOpen />);
    act(() => { vi.advanceTimersByTime(600); });
    expect(guideBox()).toBeNull();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('OnboardingIsland: no controller'));
  });

  it('shows the tour once the provider gets its controller', async () => {
    const instance = controller();
    const { rerender } = render(<Tour instance={null} defaultOpen />);
    await act(async () => {});
    expect(guideBox()).toBeNull();
    rerender(<Tour instance={instance} defaultOpen />);
    await waitFor(() => expect(title()).toBe('Create a project'));
  });

  it('gives the target back its own scroll margin, !important included', async () => {
    boxes.set('create', { x: 100, y: 30, width: 120, height: 40 });
    let margin = '';
    Element.prototype.scrollIntoView = vi.fn(function (this: HTMLElement) {
      margin = this.style.scrollMarginTop;
    });
    const instance = controller();
    render(<Tour instance={instance} defaultOpen />);
    const create = document.getElementById('create')!;
    create.style.setProperty('scroll-margin-top', '24px', 'important');
    await waitFor(() => expect(margin).toBe('68px'));
    expect(create.style.getPropertyValue('scroll-margin-top')).toBe('24px');
    expect(create.style.getPropertyPriority('scroll-margin-top')).toBe('important');
    // @ts-expect-error jsdom has no scrollIntoView of its own.
    delete Element.prototype.scrollIntoView;
  });

  it('scrolls to a target in a sticky section that is out of view: it is not pinned yet', async () => {
    boxes.set('bar', { x: 0, y: 2000, width: 800, height: 60 });
    boxes.set('create', { x: 100, y: 2010, width: 120, height: 40 });
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    const instance = controller();
    render(
      <CloudletProvider controller={instance}>
        <Toaster />
        <section id="bar" style={{ position: 'sticky' }}><button id="create" type="button">New project</button></section>
        <button id="search" type="button">Search</button>
        <OnboardingIsland steps={STEPS} reducedMotion defaultOpen />
      </CloudletProvider>,
    );
    await waitFor(() => expect(scroll).toHaveBeenCalledWith({ block: 'center', inline: 'nearest', behavior: 'instant' }));
    // @ts-expect-error jsdom has no scrollIntoView of its own.
    delete Element.prototype.scrollIntoView;
  });

  it('keeps "You\'re all set" when the app resets a controlled step while it shows', async () => {
    const instance = controller();
    let reset: () => void = () => {};
    function Controlled() {
      const [open, setOpen] = useState(true);
      const [step, setStep] = useState('end');
      reset = () => setStep('create');
      return <Tour instance={instance} open={open} onOpenChange={setOpen} step={step} onStepChange={setStep} />;
    }
    render(<Controlled />);
    await waitFor(() => expect(title()).toBe('That is all'));
    vi.useFakeTimers();
    fireEvent.click(button('Done'));
    expect(title()).toBe("You're all set");
    act(() => { reset(); });
    act(() => { vi.advanceTimersByTime(300); });
    expect(title()).toBe("You're all set");
    act(() => { vi.advanceTimersByTime(400); });
    expect(getControllerKernel(instance).guest).toBeNull();
    expect(layer()).toBeNull();
  });

  it('takes a target that appears after its wait ran out: the ring lights and a required action drops Next', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const steps: OnboardingStep[] = [
      { id: 'later', target: '#later', title: 'Open the report', requireAction: true, timeout: 30 },
      { id: 'end', title: 'Done' },
    ];
    function Late() {
      const [shown, setShown] = useState(false);
      return (
        <>
          <button type="button" onClick={() => setShown(true)}>Load</button>
          {shown ? <button id="later" type="button">Report</button> : null}
        </>
      );
    }
    boxes.set('later', { x: 200, y: 300, width: 100, height: 40 });
    const instance = controller();
    render(
      <CloudletProvider controller={instance}>
        <Toaster />
        <Late />
        <OnboardingIsland steps={steps} reducedMotion defaultOpen />
      </CloudletProvider>,
    );
    // The wait runs out: the step shows without its target and keeps Next.
    await waitFor(() => expect(button('Next')).toBeEnabled());
    expect(marksShown()).toBe(false);
    const load = screen.getAllByRole('button', { name: 'Load' })[0]!;
    fireEvent.pointerDown(load);
    fireEvent.click(load);
    fireEvent.pointerUp(load);
    await waitFor(() => expect(ringPath()).toBe(ringOn(boxes.get('later')!)));
    await waitFor(() => expect(within(guideBox()!).queryByRole('button', { name: 'Next' })).toBeNull());
  });

  it('scrolls a target that appears after its wait ran out clear of the Island', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const steps: OnboardingStep[] = [
      { id: 'later', target: '#later', title: 'Open the report', requireAction: true, timeout: 30 },
      { id: 'end', title: 'Done' },
    ];
    function Late() {
      const [shown, setShown] = useState(false);
      return (
        <>
          <button type="button" onClick={() => setShown(true)}>Load</button>
          {shown ? <button id="later" type="button">Report</button> : null}
        </>
      );
    }
    // Under the Island (0, 0, 352 × 56).
    boxes.set('later', { x: 100, y: 30, width: 120, height: 40 });
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    const instance = controller();
    render(
      <CloudletProvider controller={instance}>
        <Toaster />
        <Late />
        <OnboardingIsland steps={steps} reducedMotion defaultOpen />
      </CloudletProvider>,
    );
    await waitFor(() => expect(button('Next')).toBeEnabled());
    expect(scroll).not.toHaveBeenCalled();
    const load = screen.getAllByRole('button', { name: 'Load' })[0]!;
    fireEvent.pointerDown(load);
    fireEvent.click(load);
    fireEvent.pointerUp(load);
    await waitFor(() => expect(scroll).toHaveBeenCalledWith({ block: 'nearest', inline: 'nearest', behavior: 'instant' }));
    expect((scroll.mock.contexts[0] as HTMLElement).id).toBe('later');
    // @ts-expect-error jsdom has no scrollIntoView of its own.
    delete Element.prototype.scrollIntoView;
  });
});
