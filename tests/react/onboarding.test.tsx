import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { StrictMode, useState } from 'react';
import { createPortal } from 'react-dom';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Onboarding, type OnboardingDuration, type OnboardingFinish, type OnboardingProps, type OnboardingStep, type OnboardingTarget, type OnboardingWait } from '@/components/ui/onboarding/onboarding';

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
/** A step with `advanceOn` moves on in a task of its own, once the event has reached every listener. */
const passed = () => act(async () => {
  if (vi.isFakeTimers()) vi.advanceTimersByTime(0);
  else await new Promise((resolve) => setTimeout(resolve, 0));
});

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

  it('leaves as exit says when the app closes it: collapsed by default, past the screen with complete', async () => {
    const closingPath = async (props: Partial<React.ComponentProps<typeof Onboarding>>, close: (rerender: (ui: React.ReactElement) => void) => void) => {
      const { rerender, unmount } = render(<Page><Onboarding steps={STEPS} defaultStep="done" reducedMotion {...props} /></Page>);
      await screen.findByRole('dialog');
      close(rerender);
      expect(layer()?.dataset.state).toBe('closing');
      const path = dimPath();
      unmount();
      return path;
    };
    const done = await closingPath({ defaultOpen: true }, () => fireEvent.click(button('Done')));
    const complete = await closingPath({ open: true, exit: 'complete' }, (rerender) => rerender(<Page><Onboarding steps={STEPS} open={false} defaultStep="done" reducedMotion exit="complete" /></Page>));
    const collapse = await closingPath({ open: true }, (rerender) => rerender(<Page><Onboarding steps={STEPS} open={false} defaultStep="done" reducedMotion /></Page>));
    expect(complete).toBe(done);
    // Past every edge: the cutout overhangs the viewport by its 48 px corner.
    expect(complete).toContain(`M0 -48H${window.innerWidth}A48 48`);
    expect(collapse).not.toBe(done);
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

  it('scrolls a target the page covers (a sticky header) into the middle, but not one in plain view', async () => {
    const header = document.createElement('header');
    document.body.append(header);
    const saved = { scrollIntoView: Element.prototype.scrollIntoView, elementsFromPoint: document.elementsFromPoint };
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    // Whatever lies at a point, topmost first: the tour's own layer, then the header or the target's label.
    const top = { element: header as Element };
    document.elementsFromPoint = () => [...(layer() ? [layer()!] : []), top.element];
    try {
      render(<Page><Onboarding steps={STEPS} defaultOpen reducedMotion /></Page>);
      await screen.findByRole('dialog');
      expect(scrollIntoView).toHaveBeenCalledTimes(1);
      expect(scrollIntoView.mock.contexts[0]).toBe(document.querySelector('#create'));
      expect(scrollIntoView).toHaveBeenCalledWith({ block: 'center', inline: 'nearest', behavior: 'instant' });
      top.element = document.querySelector('#search')!.appendChild(document.createElement('span'));
      fireEvent.click(button('Next'));
      expect(scrollIntoView).toHaveBeenCalledTimes(1);
    } finally {
      Element.prototype.scrollIntoView = saved.scrollIntoView;
      document.elementsFromPoint = saved.elementsFromPoint;
      header.remove();
    }
  });

  it('scrolls a target whose cutout edge lies under a sticky header or in the scroll padding, but not a pinned target', async () => {
    const header = document.createElement('header');
    header.style.position = 'sticky';
    document.body.append(header);
    const saved = { scrollIntoView: Element.prototype.scrollIntoView, elementsFromPoint: document.elementsFromPoint };
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    // The target's centre is open; only above its top edge (setup puts every element at y 0) lies the header.
    const edge = { element: header as Element };
    const target = { selector: '#create' };
    document.elementsFromPoint = (_x: number, y: number) => [...(layer() ? [layer()!] : []), y < 0 ? edge.element : document.querySelector(target.selector)!];
    try {
      const { unmount } = render(<Page><Onboarding steps={STEPS} defaultOpen reducedMotion /></Page>);
      await screen.findByRole('dialog');
      expect(scrollIntoView).toHaveBeenCalledTimes(1);
      expect(scrollIntoView.mock.contexts[0]).toBe(document.querySelector('#create'));
      unmount();

      // Something static above the edge (the target's neighbour) is no reason to scroll.
      edge.element = document.body.appendChild(document.createElement('p'));
      scrollIntoView.mockClear();
      const plain = render(<Page><Onboarding steps={STEPS} defaultOpen reducedMotion /></Page>);
      await screen.findByRole('dialog');
      expect(scrollIntoView).not.toHaveBeenCalled();
      plain.unmount();

      // The page's scroll-padding-top marks the band a fixed header covers.
      document.documentElement.style.scrollPaddingTop = '64px';
      const padded = render(<Page><Onboarding steps={STEPS} defaultOpen reducedMotion /></Page>);
      await screen.findByRole('dialog');
      expect(scrollIntoView).toHaveBeenCalledTimes(1);
      padded.unmount();

      // A target inside the sticky header itself scrolls nowhere.
      scrollIntoView.mockClear();
      target.selector = '#pinned';
      render(
        <>
          {createPortal(<button id="pinned" type="button">Menu</button>, header)}
          <Onboarding steps={[{ id: 'menu', target: '#pinned', title: 'Menu' }]} defaultOpen reducedMotion />
        </>,
      );
      await screen.findByRole('dialog');
      expect(scrollIntoView).not.toHaveBeenCalled();
    } finally {
      Element.prototype.scrollIntoView = saved.scrollIntoView;
      document.elementsFromPoint = saved.elementsFromPoint;
      document.documentElement.style.scrollPaddingTop = '';
      header.remove();
    }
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
    // timeout: 0 does not wait for the target (waiting is covered below).
    const steps: OnboardingStep[] = [{ id: 'ghost', target: '#nowhere', title: 'Ghost', timeout: 0 }, { id: 'two', target: '#create', title: 'Two' }];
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

const key = (k: string, init: KeyboardEventInit = {}) => fireEvent.keyDown(document.activeElement ?? document.body, { key: k, ...init });
const announcer = () => document.querySelector('.onboarding-announcer');

/** A page with a launcher that opens the tour through a controlled `open`. */
function Launcher({ steps = STEPS, storageKey, onFinish }: { steps?: readonly OnboardingStep[]; storageKey?: string; onFinish?: (finish: OnboardingFinish) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <Page>
      <button type="button" onClick={() => setOpen(true)}>Start tour</button>
      <Onboarding steps={steps} open={open} onOpenChange={setOpen} {...(onFinish ? { onFinish } : {})} {...(storageKey ? { storageKey } : {})} reducedMotion />
    </Page>
  );
}

async function launch() {
  const start = screen.getByRole('button', { name: 'Start tour' });
  start.focus();
  fireEvent.click(start);
  await screen.findByRole('dialog');
  return start;
}

describe('Onboarding from the keyboard', () => {
  it('goes on with →, back with ←, and → on the last step completes', async () => {
    const onFinish = vi.fn();
    render(<Page><Onboarding steps={STEPS} defaultOpen reducedMotion onFinish={onFinish} /></Page>);
    await screen.findByRole('dialog', { name: 'Create a project' });
    key('ArrowRight');
    expect(dialog()).toHaveAccessibleName('Find anything');
    key('ArrowLeft');
    expect(dialog()).toHaveAccessibleName('Create a project');
    key('ArrowLeft');
    expect(dialog()).toHaveAccessibleName('Create a project');
    key('ArrowRight');
    key('ArrowRight');
    expect(dialog()).toHaveAccessibleName('You are all set');
    key('ArrowRight');
    expect(onFinish).toHaveBeenCalledWith({ reason: 'completed', step: 'done' });
  });

  it('skips with Esc and returns focus to the element that opened it', async () => {
    const onFinish = vi.fn();
    render(<Launcher onFinish={onFinish} />);
    const start = await launch();
    key('ArrowRight');
    key('Escape');
    expect(onFinish).toHaveBeenCalledWith({ reason: 'skipped', step: 'search' });
    expect(start).toHaveFocus();
    await waitFor(() => expect(layer()).toBeNull());
  });

  it('leaves keys with modifiers alone', async () => {
    render(<Page><Onboarding steps={STEPS} defaultOpen reducedMotion /></Page>);
    await screen.findByRole('dialog');
    for (const modifier of ['shiftKey', 'altKey', 'ctrlKey', 'metaKey'] as const) {
      expect(key('ArrowRight', { [modifier]: true })).toBe(true);
      expect(dialog()).toHaveAccessibleName('Create a project');
    }
    expect(key('ArrowRight')).toBe(false);
    expect(dialog()).toHaveAccessibleName('Find anything');
  });

  it('leaves keys alone in a field, an editable region and a widget that takes arrows', async () => {
    const onFinish = vi.fn();
    render(
      <>
        <input id="name" aria-label="Name" />
        <div id="notes" contentEditable suppressContentEditableWarning tabIndex={0}>Notes</div>
        <div id="volume" role="slider" aria-label="Volume" aria-valuenow={5} tabIndex={0} />
        <input id="agree" type="checkbox" aria-label="Agree" />
        <Onboarding
          steps={[
            { id: 'name', target: '#name', title: 'Name it' },
            { id: 'notes', target: '#notes', title: 'Notes' },
          ]}
          defaultOpen
          reducedMotion
          onFinish={onFinish}
        />
      </>,
    );
    await screen.findByRole('dialog', { name: 'Name it' });
    for (const id of ['name', 'notes', 'volume']) {
      document.getElementById(id)?.focus();
      expect(key('ArrowRight')).toBe(true);
      expect(key('Escape')).toBe(true);
      expect(dialog()).toHaveAccessibleName('Name it');
    }
    expect(onFinish).not.toHaveBeenCalled();
    // A checkbox neither types nor takes arrows: the tour's keys work there.
    document.getElementById('agree')?.focus();
    key('ArrowRight');
    expect(dialog()).toHaveAccessibleName('Notes');
  });

  it('leaves a key the page has already handled', async () => {
    render(
      <>
        <button id="own" type="button" onKeyDown={(event) => event.preventDefault()}>Own keys</button>
        <Onboarding steps={STEPS} defaultOpen reducedMotion />
      </>,
    );
    await screen.findByRole('dialog');
    document.getElementById('own')?.focus();
    key('ArrowRight');
    expect(dialog()).toHaveAccessibleName('Create a project');
  });
});

describe('Onboarding steps that wait for the target', () => {
  const WAITING: readonly OnboardingStep[] = [
    { id: 'create', target: '#create', title: 'Press New project', advanceOn: 'click', requireAction: true },
    { id: 'search', target: '#search', title: 'Now search', advanceOn: 'click', requireAction: true },
  ];

  it('keeps Next and → on a step with advanceOn alone, and a press on the target goes on as well', async () => {
    const onCreate = vi.fn();
    const steps: OnboardingStep[] = [
      { id: 'create', target: '#create', title: 'Press New project', advanceOn: 'click' },
      { id: 'search', target: '#search', title: 'Now search', advanceOn: 'click' },
      { id: 'done', title: 'Done' },
    ];
    render(
      <>
        <button id="create" type="button" onClick={onCreate}>New project</button>
        <button id="search" type="button">Search</button>
        <Onboarding steps={steps} defaultOpen reducedMotion />
      </>,
    );
    await screen.findByRole('dialog', { name: 'Press New project' });
    // The press goes on, and the target's own handler runs.
    fireEvent.click(screen.getByRole('button', { name: 'New project' }));
    await passed();
    expect(onCreate).toHaveBeenCalledTimes(1);
    expect(dialog()).toHaveAccessibleName('Now search');
    // Next goes on too.
    expect(button('Next')).toBeEnabled();
    fireEvent.click(button('Next'));
    expect(dialog()).toHaveAccessibleName('Done');
    fireEvent.click(button('Back'));
    // And →.
    dialog().focus();
    key('ArrowRight');
    expect(dialog()).toHaveAccessibleName('Done');
  });

  it('goes on by a press on the target of a step with requireAction and no advanceOn', async () => {
    render(<Page><Onboarding steps={[{ id: 'create', target: '#create', title: 'Press it', requireAction: true }, { id: 'after', title: 'After' }]} defaultOpen reducedMotion /></Page>);
    await screen.findByRole('dialog', { name: 'Press it' });
    expect(within(dialog()).queryByRole('button', { name: 'Next' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'New project' }));
    await passed();
    expect(dialog()).toHaveAccessibleName('After');
  });

  it('has no Next, goes on when the target is pressed and still runs the target', async () => {
    const onCreate = vi.fn();
    const onFinish = vi.fn();
    render(
      <>
        <button id="create" type="button" onClick={onCreate}>New project</button>
        <button id="search" type="button">Search</button>
        <Onboarding steps={WAITING} defaultOpen reducedMotion onFinish={onFinish} />
      </>,
    );
    await screen.findByRole('dialog', { name: 'Press New project' });
    expect(within(dialog()).queryByRole('button', { name: 'Next' })).toBeNull();
    expect(button('Skip')).toBeInTheDocument();
    expect(button('Back')).toBeInTheDocument();
    // → does not step over a step that waits for the person.
    key('ArrowRight');
    expect(dialog()).toHaveAccessibleName('Press New project');
    fireEvent.click(screen.getByRole('button', { name: 'New project' }));
    expect(onCreate).toHaveBeenCalledTimes(1);
    // Not while the press is still reaching the page's own listeners.
    await act(async () => {});
    expect(dialog()).toHaveAccessibleName('Press New project');
    await passed();
    expect(dialog()).toHaveAccessibleName('Now search');
    // The previous target no longer moves the tour.
    fireEvent.click(screen.getByRole('button', { name: 'New project' }));
    await passed();
    expect(dialog()).toHaveAccessibleName('Now search');
    // A press inside the target counts too; on the last step it completes.
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    await passed();
    expect(onFinish).toHaveBeenCalledWith({ reason: 'completed', step: 'search' });
  });

  it('counts a press on an element inside the target', async () => {
    render(
      <>
        <div id="card"><button type="button">Open card</button></div>
        <Onboarding steps={[{ id: 'card', target: '#card', title: 'Open the card', advanceOn: 'click' }, { id: 'after', title: 'After' }]} defaultOpen reducedMotion />
      </>,
    );
    await screen.findByRole('dialog', { name: 'Open the card' });
    fireEvent.click(screen.getByRole('button', { name: 'Open card' }));
    await passed();
    expect(dialog()).toHaveAccessibleName('After');
  });

  it('asks again on a later event when the app keeps a controlled step where it is', async () => {
    const onStepChange = vi.fn();
    const steps: OnboardingStep[] = [{ id: 'card', target: '#card', title: 'Open the card', advanceOn: 'click' }, { id: 'after', title: 'After' }];
    render(
      <>
        <div id="card"><button type="button">Open card</button></div>
        <Onboarding steps={steps} open step="card" onStepChange={onStepChange} reducedMotion />
      </>,
    );
    await screen.findByRole('dialog', { name: 'Open the card' });
    fireEvent.click(screen.getByRole('button', { name: 'Open card' }));
    await passed();
    expect(onStepChange).toHaveBeenCalledTimes(1);
    expect(onStepChange).toHaveBeenLastCalledWith('after');
    fireEvent.click(screen.getByRole('button', { name: 'Open card' }));
    await passed();
    expect(onStepChange).toHaveBeenCalledTimes(2);
  });

  it('keeps Next when the target is not found', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    render(<Page><Onboarding steps={[{ id: 'ghost', target: '#nowhere', title: 'Ghost', advanceOn: 'click', timeout: 0 }, { id: 'two', title: 'Two' }]} defaultOpen reducedMotion /></Page>);
    await screen.findByRole('dialog', { name: 'Ghost' });
    expect(button('Next')).toBeInTheDocument();
    key('ArrowRight');
    expect(dialog()).toHaveAccessibleName('Two');
  });

  it('goes on by an event on the target only when its when says so, and is not paged over with →', async () => {
    const onFinish = vi.fn();
    const when = vi.fn((event: Event) => (event.target as HTMLInputElement).value === 'Acme');
    render(
      <>
        <input id="name" aria-label="Project name" />
        <Onboarding steps={[{ id: 'name', target: '#name', title: 'Name it', advanceOn: { event: 'input', when }, requireAction: true }, { id: 'after', title: 'After' }]} defaultOpen reducedMotion onFinish={onFinish} />
      </>,
    );
    await screen.findByRole('dialog', { name: 'Name it' });
    expect(within(dialog()).queryByRole('button', { name: 'Next' })).toBeNull();
    key('ArrowRight');
    expect(dialog()).toHaveAccessibleName('Name it');
    const field = screen.getByRole('textbox', { name: 'Project name' });
    // A press is not the step's event.
    fireEvent.click(field);
    await passed();
    expect(dialog()).toHaveAccessibleName('Name it');
    fireEvent.input(field, { target: { value: 'Ac' } });
    expect(when).toHaveBeenCalledTimes(1);
    await passed();
    expect(dialog()).toHaveAccessibleName('Name it');
    fireEvent.input(field, { target: { value: 'Acme' } });
    await passed();
    expect(dialog()).toHaveAccessibleName('After');
    // The field no longer moves the tour once the step has gone.
    fireEvent.input(field, { target: { value: 'Acme 2' } });
    await passed();
    expect(when).toHaveBeenCalledTimes(2);
    expect(onFinish).not.toHaveBeenCalled();
  });

  it('counts an event that bubbles up from inside the target, and goes on by any such event without when', async () => {
    render(
      <>
        <fieldset id="plan">
          <label><input type="radio" name="plan" value="free" />Free</label>
          <label><input type="radio" name="plan" value="pro" />Pro</label>
        </fieldset>
        <Onboarding steps={[{ id: 'plan', target: '#plan', title: 'Pick a plan', advanceOn: { event: 'change' } }, { id: 'after', title: 'After' }]} defaultOpen reducedMotion />
      </>,
    );
    await screen.findByRole('dialog', { name: 'Pick a plan' });
    fireEvent.click(screen.getByRole('radio', { name: 'Pro' }));
    await passed();
    expect(dialog()).toHaveAccessibleName('After');
  });

  it("goes on by the app's own event dispatched on the target, and completes on the last step", async () => {
    const onFinish = vi.fn();
    render(
      <>
        <section id="projects">Projects</section>
        <Onboarding steps={[{ id: 'create', target: '#projects', title: 'Create one', advanceOn: { event: 'project-created', when: (event) => (event as CustomEvent<{ id: string }>).detail.id !== '' } }]} defaultOpen reducedMotion onFinish={onFinish} />
      </>,
    );
    await screen.findByRole('dialog', { name: 'Create one' });
    const projects = document.getElementById('projects')!;
    act(() => { projects.dispatchEvent(new CustomEvent('project-created', { detail: { id: '' } })); });
    await passed();
    expect(onFinish).not.toHaveBeenCalled();
    act(() => { projects.dispatchEvent(new CustomEvent('project-created', { detail: { id: 'p1' } })); });
    await passed();
    expect(onFinish).toHaveBeenCalledWith({ reason: 'completed', step: 'create' });
  });

  it('warns and stays when when throws, and goes on by a later event it lets through', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const when = (event: Event) => {
      const value = (event.target as HTMLInputElement).value;
      if (value === 'boom') throw new Error('broken check');
      return value === 'ok';
    };
    render(
      <>
        <input id="name" aria-label="Project name" />
        <Onboarding steps={[{ id: 'name', target: '#name', title: 'Name it', advanceOn: { event: 'input', when } }, { id: 'after', title: 'After' }]} defaultOpen reducedMotion />
      </>,
    );
    await screen.findByRole('dialog', { name: 'Name it' });
    const field = screen.getByRole('textbox', { name: 'Project name' });
    fireEvent.input(field, { target: { value: 'boom' } });
    await passed();
    expect(dialog()).toHaveAccessibleName('Name it');
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('advanceOn "when" of step "name" threw'), expect.any(Error));
    fireEvent.input(field, { target: { value: 'ok' } });
    await passed();
    expect(dialog()).toHaveAccessibleName('After');
  });

  it('keeps one listener across renders that pass a new when, and goes on by the latest when', async () => {
    const add = vi.spyOn(HTMLElement.prototype, 'addEventListener');
    function Tour() {
      const [count, setCount] = useState(0);
      return (
        <>
          <input id="name" aria-label="Project name" />
          <button type="button" onClick={() => setCount(count + 1)}>Render {count}</button>
          <Onboarding defaultOpen steps={[{ id: 'name', target: '#name', title: 'Name it', advanceOn: { event: 'input', when: () => count > 0 } }, { id: 'after', title: 'After' }]} reducedMotion />
        </>
      );
    }
    render(<Tour />);
    await screen.findByRole('dialog', { name: 'Name it' });
    const field = screen.getByRole('textbox', { name: 'Project name' });
    const inputs = () => add.mock.calls.filter(([type], at) => type === 'input' && add.mock.contexts[at] === field).length;
    expect(inputs()).toBe(1);
    fireEvent.input(field, { target: { value: 'a' } });
    await passed();
    expect(dialog()).toHaveAccessibleName('Name it');
    fireEvent.click(screen.getByRole('button', { name: 'Render 0' }));
    expect(inputs()).toBe(1);
    // The latest when is read when the event comes.
    fireEvent.input(field, { target: { value: 'b' } });
    await passed();
    expect(dialog()).toHaveAccessibleName('After');
    add.mockRestore();
  });

  it('drops the listener when the tour closes', async () => {
    const remove = vi.spyOn(HTMLElement.prototype, 'removeEventListener');
    function Tour() {
      const [open, setOpen] = useState(true);
      return (
        <>
          <input id="name" aria-label="Project name" />
          <Onboarding open={open} onOpenChange={setOpen} steps={[{ id: 'name', target: '#name', title: 'Name it', advanceOn: { event: 'input' } }, { id: 'after', title: 'After' }]} reducedMotion />
          <button type="button" onClick={() => setOpen(false)}>Close tour</button>
        </>
      );
    }
    render(<Tour />);
    await screen.findByRole('dialog', { name: 'Name it' });
    const field = screen.getByRole('textbox', { name: 'Project name' });
    const removed = () => remove.mock.calls.filter(([type], at) => type === 'input' && remove.mock.contexts[at] === field).length;
    expect(removed()).toBe(0);
    fireEvent.click(screen.getByRole('button', { name: 'Close tour' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(removed()).toBe(1);
    remove.mockRestore();
  });

  it('moves the listener to a target the app replaced along with the step\'s placement', async () => {
    function Tour() {
      const [version, setVersion] = useState(0);
      return (
        <>
          <input key={version} id="name" aria-label="Project name" />
          <button type="button" onClick={() => setVersion(1)}>Replace</button>
          <Onboarding defaultOpen steps={[{ id: 'name', target: '#name', title: 'Name it', placement: version === 0 ? 'bottom' : 'top', advanceOn: { event: 'input' } }, { id: 'after', title: 'After' }]} reducedMotion />
        </>
      );
    }
    render(<Tour />);
    await screen.findByRole('dialog', { name: 'Name it' });
    fireEvent.click(screen.getByRole('button', { name: 'Replace' }));
    fireEvent.input(screen.getByRole('textbox', { name: 'Project name' }), { target: { value: 'a' } });
    await passed();
    expect(dialog()).toHaveAccessibleName('After');
  });

  it('keeps Next on a step with advanceOn but no target, which has nothing to act on', async () => {
    render(<Onboarding steps={[{ id: 'intro', title: 'Intro', advanceOn: { event: 'input' } }, { id: 'after', title: 'After' }]} defaultOpen reducedMotion />);
    await screen.findByRole('dialog', { name: 'Intro' });
    fireEvent.click(button('Next'));
    expect(dialog()).toHaveAccessibleName('After');
  });
});

describe('Onboarding target forms', () => {
  /** The step found its target when a press on it moves the tour on (the listener sits on the element found). */
  const pressMovesOn = async (name: string) => {
    fireEvent.click(screen.getByRole('button', { name }));
    await passed();
    expect(dialog()).toHaveAccessibleName('After');
  };
  const one = (target: OnboardingTarget): OnboardingStep[] => [{ id: 'press', target, title: 'Press it', advanceOn: 'click', timeout: 0 }, { id: 'after', title: 'After' }];

  it('finds { id }, even one a selector would need escaping for', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    render(<><button id="1st:new" type="button">New</button><Onboarding steps={one({ id: '1st:new' })} defaultOpen reducedMotion /></>);
    await screen.findByRole('dialog', { name: 'Press it' });
    expect(warn).not.toHaveBeenCalled();
    await pressMovesOn('New');
  });

  it('finds { testId } by data-testid, escaping the value', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    render(<><button data-testid='say "new"' type="button">New</button><Onboarding steps={one({ testId: 'say "new"' })} defaultOpen reducedMotion /></>);
    await screen.findByRole('dialog', { name: 'Press it' });
    expect(warn).not.toHaveBeenCalled();
    await pressMovesOn('New');
  });

  it('finds { testId } by the attribute testIdAttribute names, and not by data-testid then', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    render(
      <>
        <button data-testid="new" type="button">Wrong</button>
        <button data-cy="new" type="button">New</button>
        <Onboarding steps={one({ testId: 'new' })} testIdAttribute="data-cy" defaultOpen reducedMotion />
      </>,
    );
    await screen.findByRole('dialog', { name: 'Press it' });
    fireEvent.click(screen.getByRole('button', { name: 'Wrong' }));
    await passed();
    expect(dialog()).toHaveAccessibleName('Press it');
    await pressMovesOn('New');
    expect(warn).not.toHaveBeenCalled();
  });

  it('takes an element itself', async () => {
    const element = document.createElement('button');
    element.type = 'button';
    element.textContent = 'New';
    document.body.append(element);
    try {
      render(<Onboarding steps={one(element)} defaultOpen reducedMotion />);
      await screen.findByRole('dialog', { name: 'Press it' });
      await pressMovesOn('New');
    } finally {
      element.remove();
    }
  });

  it('warns in development about targets that can never point at anything, once each', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const steps = [
      { id: 'empty', target: { id: '' }, title: 'Empty id' },
      { id: 'broken', target: '##', title: 'Broken' },
      { id: 'odd', target: 42, title: 'Odd' },
    ] as unknown as OnboardingStep[];
    const { rerender } = render(<Onboarding steps={steps} testIdAttribute="not an attribute" />);
    rerender(<Onboarding steps={[...steps]} testIdAttribute="not an attribute" />);
    const messages = warn.mock.calls.map(([message]) => String(message));
    expect(messages).toEqual([
      'Onboarding: testIdAttribute "not an attribute" is not an attribute name; { testId } targets find nothing.',
      'Onboarding: the target of step "empty" is an { id } without a value; the step can never point at it.',
      'Onboarding: the target of step "broken" is selector "##", which does not parse; the step can never point at it.',
      'Onboarding: the target of step "odd" is number, which is not a selector, { id }, { testId }, an element, a ref or a function; the step can never point at it.',
    ]);
  });
});

describe('Onboarding steps that wait for their target to appear', () => {
  const LATE: readonly OnboardingStep[] = [
    { id: 'create', target: '#create', title: 'Create a project' },
    { id: 'settings', target: '#settings', title: 'Settings live here' },
    { id: 'done', title: 'All set' },
  ];
  /** Where each element stands (jsdom lays nothing out): the pill's corner tells which cutout it stands beside. */
  const BOXES: Record<string, { x: number; y: number; width: number; height: number }> = {
    create: { x: 100, y: 200, width: 120, height: 40 },
    settings: { x: 400, y: 300, width: 100, height: 30 },
  };
  // The pill measures 0 × 0 in jsdom; under a cutout (inflated by 6 px) it stands centred, 12 px below.
  const BESIDE_CREATE = 'translate3d(160px, 258px, 0)';
  const BESIDE_SETTINGS = 'translate3d(450px, 348px, 0)';
  /** The cutout around #create closed into a point at its middle (160, 220), the pill 12 px below. */
  const AT_CREATE_POINT = 'translate3d(160px, 232px, 0)';

  function Late({ create = true, settings = false, ...props }: { create?: boolean; settings?: boolean } & Partial<OnboardingProps>) {
    return (
      <>
        {create ? <button id="create" type="button">New project</button> : null}
        {settings ? <button id="settings" type="button">Settings</button> : null}
        <Onboarding steps={LATE} defaultOpen reducedMotion {...props} />
      </>
    );
  }

  /** Lets the page's mutations reach the tour's watch (a microtask), then runs the frame it schedules. */
  const settle = async (ms = 20) => {
    await act(async () => {});
    act(() => vi.advanceTimersByTime(ms));
  };

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame'] });
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const box = BOXES[this.id] ?? { x: 0, y: 0, width: 352, height: 56 };
      return { ...box, top: box.y, left: box.x, right: box.x + box.width, bottom: box.y + box.height, toJSON() {} } as DOMRect;
    });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('takes a target that shows after the timeout as found: its press goes on, Next goes away and Tab reaches it', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const steps: OnboardingStep[] = [{ id: 'settings', target: '#settings', title: 'Settings live here', requireAction: true, timeout: 100 }, { id: 'done', title: 'All set' }];
    const page = (settings: boolean) => <>{settings ? <button id="settings" type="button">Settings</button> : null}<Onboarding steps={steps} defaultOpen reducedMotion /></>;
    const { rerender } = render(page(false));
    act(() => vi.advanceTimersByTime(100));
    // Not found in time: the step stands in the centre with Next back.
    expect(warn).toHaveBeenCalledTimes(1);
    expect(button('Next')).toBeEnabled();
    rerender(page(true));
    // A key (or a press, or a transition) starts the measuring that finds it after all.
    fireEvent.keyDown(document.body, { key: 'Shift' });
    act(() => vi.advanceTimersByTime(32));
    expect(dialog().style.transform).toBe(BESIDE_SETTINGS);
    expect(within(dialog()).queryByRole('button', { name: 'Next' })).toBeNull();
    dialog().focus();
    key('Tab');
    key('Tab');
    expect(document.querySelector('#settings')).toHaveFocus();
    fireEvent.click(document.querySelector('#settings')!);
    await passed();
    expect(dialog()).toHaveAccessibleName('All set');
  });

  it('shows a target that is already there at once: no data-pending, no onWaitChange', () => {
    const onWaitChange = vi.fn();
    render(<Late settings onWaitChange={onWaitChange} />);
    fireEvent.click(button('Next'));
    expect(dialog()).toHaveAccessibleName('Settings live here');
    expect(layer()).not.toHaveAttribute('data-pending');
    expect(button('Next')).toBeEnabled();
    expect(dialog().style.transform).toBe(BESIDE_SETTINGS);
    act(() => vi.advanceTimersByTime(6000));
    expect(onWaitChange).not.toHaveBeenCalled();
  });

  it('waits for a target that appears a second later: the pill shows the step, Next is off, the cutout holds, then it lands on the target', async () => {
    const onWaitChange = vi.fn<(wait: OnboardingWait | null) => void>();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { rerender } = render(<Late onWaitChange={onWaitChange} />);
    button('Next').focus();
    fireEvent.click(button('Next'));
    await act(async () => {});
    expect(dialog()).toHaveAccessibleName('Settings live here');
    expect(within(dialog()).getByText('2/3')).toBeInTheDocument();
    expect(layer()).toHaveAttribute('data-pending');
    expect(button('Next')).toBeDisabled();
    // Next turned off under focus: focus moves into the pill.
    expect(dialog()).toHaveFocus();
    expect(onWaitChange.mock.calls).toEqual([[{ step: 'settings', for: 'target' }]]);
    // The previous target is still on the page: the cutout stays on it.
    expect(dimPath().match(/Z/g)).toHaveLength(2);
    expect(dialog().style.transform).toBe(BESIDE_CREATE);
    // → does not step over a waiting step; Next does nothing either.
    key('ArrowRight');
    fireEvent.click(button('Next'));
    expect(dialog()).toHaveAccessibleName('Settings live here');

    await settle(1000);
    expect(layer()).toHaveAttribute('data-pending');
    await act(async () => {
      rerender(<Late settings onWaitChange={onWaitChange} />);
    });
    await settle();
    expect(layer()).not.toHaveAttribute('data-pending');
    expect(button('Next')).toBeEnabled();
    expect(dialog().style.transform).toBe(BESIDE_SETTINGS);
    expect(dimPath().match(/Z/g)).toHaveLength(2);
    expect(onWaitChange.mock.calls).toEqual([[{ step: 'settings', for: 'target' }], [null]]);
    act(() => vi.advanceTimersByTime(6000));
    expect(warn).not.toHaveBeenCalled();
    expect(onWaitChange).toHaveBeenCalledTimes(2);
  });

  it('closes the cutout where it is when the previous target leaves the page, not in a corner', async () => {
    const { rerender } = render(<Late />);
    fireEvent.click(button('Next'));
    await act(async () => {});
    expect(dialog().style.transform).toBe(BESIDE_CREATE);
    await act(async () => {
      rerender(<Late create={false} />);
    });
    await settle();
    expect(dimPath().match(/Z/g)).toHaveLength(1);
    expect(dialog().style.transform).toBe(AT_CREATE_POINT);
    expect(layer()).toHaveAttribute('data-pending');
    await act(async () => {
      rerender(<Late create={false} settings />);
    });
    await settle();
    expect(dialog().style.transform).toBe(BESIDE_SETTINGS);
  });

  it('opens on a waiting step out of the focused element and lands on the target when it appears', async () => {
    const steps: OnboardingStep[] = [{ id: 'settings', target: '#settings', title: 'Settings live here' }];
    function Opener({ open, settings }: { open: boolean; settings: boolean }) {
      return (
        <>
          <button id="create" type="button">New project</button>
          {settings ? <button id="settings" type="button">Settings</button> : null}
          <Onboarding steps={steps} open={open} reducedMotion />
        </>
      );
    }
    const { rerender } = render(<Opener open={false} settings={false} />);
    screen.getByRole('button', { name: 'New project' }).focus();
    rerender(<Opener open settings={false} />);
    await act(async () => {});
    expect(layer()).toHaveAttribute('data-pending');
    // Grown out of the focused button (inflated by 2 px) and closed into its middle, the pill beside it.
    expect(dialog().style.transform).toBe(AT_CREATE_POINT);
    await act(async () => {
      rerender(<Opener open settings />);
    });
    await settle();
    expect(layer()).not.toHaveAttribute('data-pending');
    expect(dialog().style.transform).toBe(BESIDE_SETTINGS);
  });

  it('shows the step in the centre when the target does not appear in time, warns, and stops waiting', async () => {
    const onWaitChange = vi.fn<(wait: OnboardingWait | null) => void>();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { rerender } = render(<Late onWaitChange={onWaitChange} />);
    fireEvent.click(button('Next'));
    await settle(4990);
    expect(layer()).toHaveAttribute('data-pending');
    expect(warn).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(10));
    expect(layer()).not.toHaveAttribute('data-pending');
    expect(button('Next')).toBeEnabled();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]?.[0]).toContain('"settings"');
    expect(warn.mock.calls[0]?.[0]).toContain('#settings');
    expect(warn.mock.calls[0]?.[0]).toContain('within 5000 ms');
    expect(dimPath().match(/Z/g)).toHaveLength(1);
    expect(dialog().style.transform).toBe(`translate3d(${window.innerWidth / 2}px, ${window.innerHeight / 2}px, 0)`);
    expect(onWaitChange.mock.calls).toEqual([[{ step: 'settings', for: 'target' }], [null]]);
    // A target that turns up afterwards is no longer waited for.
    await act(async () => {
      rerender(<Late settings onWaitChange={onWaitChange} />);
    });
    await settle();
    expect(dimPath().match(/Z/g)).toHaveLength(1);
    expect(onWaitChange).toHaveBeenCalledTimes(2);
    fireEvent.click(button('Next'));
    expect(dialog()).toHaveAccessibleName('All set');
  });

  it('marks the pill busy and speaks the waiting step as loading, then the whole step once it shows', async () => {
    const { rerender } = render(<Late />);
    expect(dialog()).not.toHaveAttribute('aria-busy');
    fireEvent.click(button('Next'));
    await act(async () => {});
    expect(dialog()).toHaveAttribute('aria-busy', 'true');
    expect(announcer()).toHaveTextContent(/^$/);
    act(() => vi.advanceTimersByTime(300));
    expect(announcer()).toHaveTextContent(/^Step 2 of 3\. Settings live here\. Loading…$/);
    await settle(1000);
    expect(announcer()).toHaveTextContent(/^Step 2 of 3\. Settings live here\. Loading…$/);
    await act(async () => {
      rerender(<Late settings />);
    });
    await settle();
    expect(dialog()).not.toHaveAttribute('aria-busy');
    expect(announcer()).toHaveTextContent(/^Step 2 of 3\. Settings live here$/);
  });

  it('speaks a step that shows before the delay whole, with no loading words first', async () => {
    const { rerender } = render(<Late />);
    fireEvent.click(button('Next'));
    await settle(100);
    await act(async () => {
      rerender(<Late settings />);
    });
    await settle();
    expect(dialog()).not.toHaveAttribute('aria-busy');
    expect(announcer()).toHaveTextContent(/^$/);
    act(() => vi.advanceTimersByTime(300));
    expect(announcer()).toHaveTextContent(/^Step 2 of 3\. Settings live here$/);
  });

  it('takes the loading words from labels.waiting', async () => {
    render(<Late labels={{ waiting: 'Wird geladen…', position: 'Schritt {n} von {total}' }} />);
    fireEvent.click(button('Next'));
    await settle(300);
    expect(announcer()).toHaveTextContent(/^Schritt 2 von 3\. Settings live here\. Wird geladen…$/);
  });

  it('speaks the whole step and drops aria-busy when the wait times out', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const steps: OnboardingStep[] = [{ id: 'ghost', target: '#nowhere', title: 'Ghost', body: 'It never came.', timeout: 1000 }];
    render(<Onboarding steps={steps} defaultOpen reducedMotion />);
    await settle(300);
    expect(dialog()).toHaveAttribute('aria-busy', 'true');
    expect(announcer()).toHaveTextContent(/^Ghost\. Loading…$/);
    await settle(700);
    expect(dialog()).not.toHaveAttribute('aria-busy');
    expect(announcer()).toHaveTextContent(/^Ghost\. It never came\.$/);
  });

  it('gives a step with advanceOn its Next back after the timeout, and takes its own timeout', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const steps: OnboardingStep[] = [{ id: 'press', target: '#settings', title: 'Press Settings', advanceOn: 'click', requireAction: true, timeout: 1500 }, { id: 'after', title: 'After' }];
    render(<Page><Onboarding steps={steps} defaultOpen reducedMotion /></Page>);
    expect(layer()).toHaveAttribute('data-pending');
    expect(within(dialog()).queryByRole('button', { name: 'Next' })).toBeNull();
    await settle(1500);
    expect(layer()).not.toHaveAttribute('data-pending');
    fireEvent.click(button('Next'));
    expect(dialog()).toHaveAccessibleName('After');
  });

  it('waits for a step with advanceOn and listens on the target once it appears', async () => {
    const steps: OnboardingStep[] = [{ id: 'press', target: '#settings', title: 'Press Settings', advanceOn: 'click' }, { id: 'after', title: 'After' }];
    function Shell({ settings }: { settings: boolean }) {
      return (
        <>
          {settings ? <button id="settings" type="button">Settings</button> : null}
          <Onboarding steps={steps} defaultOpen reducedMotion />
        </>
      );
    }
    const { rerender } = render(<Shell settings={false} />);
    expect(layer()).toHaveAttribute('data-pending');
    await act(async () => {
      rerender(<Shell settings />);
    });
    await settle();
    expect(layer()).not.toHaveAttribute('data-pending');
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    await passed();
    expect(dialog()).toHaveAccessibleName('After');
  });

  it('does not wait with timeout: 0, as a step whose target is missing', () => {
    const onWaitChange = vi.fn();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    render(<Onboarding steps={[{ id: 'ghost', target: '#nowhere', title: 'Ghost', timeout: 0 }]} defaultOpen reducedMotion onWaitChange={onWaitChange} />);
    expect(layer()).not.toHaveAttribute('data-pending');
    expect(button('Done')).toBeEnabled();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]?.[0]).toContain('is not on the page');
    expect(dimPath().match(/Z/g)).toHaveLength(1);
    expect(onWaitChange).not.toHaveBeenCalled();
  });

  it('goes back with Back and ←, and closes with Esc and Skip while waiting, reporting null once', async () => {
    const onWaitChange = vi.fn<(wait: OnboardingWait | null) => void>();
    const onFinish = vi.fn();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    render(<Late onWaitChange={onWaitChange} onFinish={onFinish} />);
    fireEvent.click(button('Next'));
    await act(async () => {});
    fireEvent.click(button('Back'));
    await act(async () => {});
    expect(dialog()).toHaveAccessibleName('Create a project');
    expect(layer()).not.toHaveAttribute('data-pending');
    expect(onWaitChange.mock.calls).toEqual([[{ step: 'settings', for: 'target' }], [null]]);
    fireEvent.click(button('Next'));
    await act(async () => {});
    key('ArrowLeft');
    await act(async () => {});
    expect(dialog()).toHaveAccessibleName('Create a project');
    expect(onWaitChange).toHaveBeenCalledTimes(4);
    fireEvent.click(button('Next'));
    await act(async () => {});
    key('Escape');
    await act(async () => {});
    expect(onFinish).toHaveBeenCalledWith({ reason: 'skipped', step: 'settings' });
    expect(onWaitChange).toHaveBeenCalledTimes(6);
    expect(onWaitChange).toHaveBeenLastCalledWith(null);
    // The watch and its timer went with the step: no timeout warning later.
    act(() => vi.advanceTimersByTime(6000));
    expect(warn).not.toHaveBeenCalled();
    expect(onWaitChange).toHaveBeenCalledTimes(6);
  });

  it('unmounts while waiting without errors or a late timeout', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const error = vi.spyOn(console, 'error');
    const onWaitChange = vi.fn();
    const { unmount } = render(<Late onWaitChange={onWaitChange} />);
    fireEvent.click(button('Next'));
    await act(async () => {});
    unmount();
    act(() => vi.advanceTimersByTime(6000));
    expect(warn).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
    expect(onWaitChange).toHaveBeenCalledTimes(1);
  });

  it('scrolls a target inside a scrolling panel into view and follows the panel as it scrolls', () => {
    const saved = Element.prototype.scrollIntoView;
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    // Below the viewport (768 px high in jsdom) inside the panel, until the panel scrolls.
    BOXES.deep = { x: 100, y: 900, width: 120, height: 40 };
    try {
      render(
        <div className="panel" style={{ overflow: 'auto', height: 200 }}>
          <button id="deep" type="button">Deep</button>
          <Onboarding steps={[{ id: 'deep', target: '#deep', title: 'Deep inside' }]} defaultOpen reducedMotion />
        </div>,
      );
      expect(scrollIntoView).toHaveBeenCalledTimes(1);
      expect(scrollIntoView.mock.contexts[0]).toBe(document.querySelector('#deep'));
      // Out of view, the pill is held at the viewport's bottom margin.
      expect(dialog().style.transform).toBe('translate3d(160px, 756px, 0)');
      BOXES.deep = { x: 100, y: 300, width: 120, height: 40 };
      fireEvent.scroll(document.querySelector('.panel')!);
      // The cutout moved with the target, and the pill with it: 12 px under the cutout.
      expect(dialog().style.transform).toBe('translate3d(160px, 358px, 0)');
    } finally {
      Element.prototype.scrollIntoView = saved;
      delete BOXES.deep;
    }
  });

  it('lets the last of several quick waiting steps win', async () => {
    const onWaitChange = vi.fn<(wait: OnboardingWait | null) => void>();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const steps: OnboardingStep[] = ['one', 'two', 'three'].map((id) => ({ id, target: `#${id}`, title: `Step ${id}` }));
    function Quick({ step, shown = [] }: { step: string; shown?: string[] }) {
      return (
        <>
          {shown.map((id) => <button key={id} id={id} type="button">{id}</button>)}
          <Onboarding steps={steps} defaultOpen step={step} reducedMotion onWaitChange={onWaitChange} />
        </>
      );
    }
    const { rerender } = render(<Quick step="one" />);
    await settle(2000);
    rerender(<Quick step="two" />);
    await settle(2000);
    rerender(<Quick step="three" />);
    await act(async () => {});
    expect(onWaitChange.mock.calls).toEqual([[{ step: 'one', for: 'target' }], [{ step: 'two', for: 'target' }], [{ step: 'three', for: 'target' }]]);
    // The earlier steps' targets turning up and their timeouts passing change nothing.
    await act(async () => {
      rerender(<Quick step="three" shown={['one', 'two']} />);
    });
    await settle(2000);
    expect(layer()).toHaveAttribute('data-pending');
    expect(warn).not.toHaveBeenCalled();
    await act(async () => {
      rerender(<Quick step="three" shown={['one', 'two', 'three']} />);
    });
    await settle();
    expect(layer()).not.toHaveAttribute('data-pending');
    expect(onWaitChange).toHaveBeenLastCalledWith(null);
    expect(onWaitChange).toHaveBeenCalledTimes(4);
  });
});

describe('Onboarding steps the person drags in', () => {
  /** Where each element stands; tests move them as a drag would (a transform included: the box is what counts). */
  let boxes: Record<string, { x: number; y: number; width: number; height: number }>;
  const FRAME = 'M0 0H1024V768H0Z';
  const ringPath = () => document.querySelector('.onboarding-ring')?.getAttribute('d') ?? '';
  const areaRingPath = () => document.querySelector('.onboarding-area-ring')?.getAttribute('d') ?? '';
  const pillTransform = () => document.querySelector<HTMLElement>('.onboarding-pill')?.style.transform;
  const clips = () => [...document.querySelectorAll<SVGClipPathElement>('.onboarding-area-clip')];
  /** Runs a few frames of the tour's measuring loop. */
  const frames = (count = 2) => act(() => vi.advanceTimersByTime(16 * count));

  function Board({ column = true, cardKey = 'a', ...props }: { column?: boolean; cardKey?: string } & Partial<OnboardingProps>) {
    return (
      <>
        <div id="card" key={cardKey} tabIndex={0} aria-roledescription="draggable" role="button">Card</div>
        {column ? <div id="column" data-testid="done-column">Done</div> : null}
        <Onboarding
          steps={[{ id: 'drag', target: '#card', areas: [{ testId: 'done-column' }], title: 'Drag the card to Done', advanceOn: { event: 'card-dropped' } }, { id: 'after', title: 'After' }]}
          defaultOpen
          reducedMotion
          {...props}
        />
      </>
    );
  }

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame'] });
    boxes = { card: { x: 100, y: 200, width: 120, height: 40 }, column: { x: 600, y: 100, width: 200, height: 400 } };
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const box = boxes[this.id] ?? { x: 0, y: 0, width: 352, height: 56 };
      return { ...box, top: box.y, left: box.x, right: box.x + box.width, bottom: box.y + box.height, toJSON() {} } as DOMRect;
    });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('cuts its areas out of the dimming, each clip chained to the next, and outlines them', () => {
    render(<Board />);
    expect(clips()).toHaveLength(1);
    expect(document.querySelector('.onboarding-dim')).toHaveAttribute('clip-path', `url(#${clips()[0]!.id})`);
    // The viewport less the column's cutout (6 px around it, its corners rounded by 6 px).
    expect(clips()[0]!.querySelector('path')?.getAttribute('d')).toBe(`${FRAME}M600 94H800A6 6 0 0 1 806 100V500A6 6 0 0 1 800 506H600A6 6 0 0 1 594 500V100A6 6 0 0 1 600 94Z`);
    expect(clips()[0]!.querySelector('path')).toHaveAttribute('clip-rule', 'evenodd');
    expect(areaRingPath()).toBe('M600 94H800A6 6 0 0 1 806 100V500A6 6 0 0 1 800 506H600A6 6 0 0 1 594 500V100A6 6 0 0 1 600 94Z');
    // The next step has no areas: no clips, nothing outlined.
    fireEvent.click(button('Next'));
    expect(clips()).toHaveLength(0);
    expect(document.querySelector('.onboarding-dim')).not.toHaveAttribute('clip-path');
    expect(areaRingPath()).toBe('');
  });

  it('chains the clips of several areas, and an area not on the page clips nothing until it shows', () => {
    const steps: OnboardingStep[] = [{ id: 'drag', target: '#card', areas: ['#column', '#later'], title: 'Drag it' }];
    const { rerender } = render(<><div id="card">Card</div><div id="column">Done</div><Onboarding steps={steps} defaultOpen reducedMotion /></>);
    expect(clips()).toHaveLength(2);
    expect(clips()[0]).toHaveAttribute('clip-path', `url(#${clips()[1]!.id})`);
    expect(clips()[1]).not.toHaveAttribute('clip-path');
    expect(clips()[1]!.querySelector('path')?.getAttribute('d')).toBe(FRAME);
    boxes.later = { x: 300, y: 600, width: 100, height: 50 };
    rerender(<><div id="card">Card</div><div id="column">Done</div><div id="later">Later</div><Onboarding steps={steps} defaultOpen reducedMotion /></>);
    // A drop zone that appears as a drag starts is picked up by the measuring the drag starts.
    fireEvent.pointerDown(document.querySelector('#card')!, { clientX: 160, clientY: 220 });
    frames();
    expect(clips()[1]!.querySelector('path')?.getAttribute('d')).toMatch(/^M0 0H1024V768H0ZM300 594H400/);
    fireEvent.pointerUp(document);
  });

  it('follows a target dragged by a transform each frame, holds the pill, and keeps the tour, its focus and its step through Esc', () => {
    const onFinish = vi.fn();
    const onOpenChange = vi.fn();
    render(<Board onFinish={onFinish} onOpenChange={onOpenChange} />);
    const card = document.querySelector<HTMLElement>('#card')!;
    expect(ringPath()).toMatch(/^M100 194H220/);
    const beside = pillTransform();
    expect(beside).toBe('translate3d(160px, 258px, 0)');
    card.focus();
    fireEvent.pointerDown(card, { clientX: 160, clientY: 220 });
    // A press alone is no drag yet.
    expect(layer()).not.toHaveAttribute('data-dragging');
    fireEvent.pointerMove(document, { clientX: 200, clientY: 240, buttons: 1 });
    expect(layer()).toHaveAttribute('data-dragging');
    for (const [x, y] of [[180, 230], [320, 300], [480, 260]] as const) {
      boxes.card = { x, y, width: 132, height: 44 };
      frames(1);
      expect(ringPath()).toMatch(new RegExp(`^M${x} ${y - 6}H${x + 132}`));
      expect(pillTransform()).toBe(beside);
    }
    // Esc and the arrows belong to the drag; focus stays on the card.
    key('Escape');
    key('ArrowRight');
    expect(onFinish).not.toHaveBeenCalled();
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(dialog()).toHaveAccessibleName('Drag the card to Done');
    expect(card).toHaveFocus();
    // The drop: the pill springs (here, under reduced motion, jumps) to its place beside where the card landed.
    fireEvent.pointerUp(document);
    expect(layer()).not.toHaveAttribute('data-dragging');
    expect(pillTransform()).toBe('translate3d(546px, 322px, 0)');
    // The calm frames after it still follow a card that settles into place.
    boxes.card = { x: 610, y: 120, width: 120, height: 40 };
    frames(3);
    expect(ringPath()).toMatch(/^M610 114H730/);
    expect(pillTransform()).toBe('translate3d(670px, 178px, 0)');
  });

  it('goes on by the app\'s event on the target or a drop on an area, and Next still works', async () => {
    const { unmount } = render(<Board />);
    document.querySelector('#card')!.dispatchEvent(new CustomEvent('card-dropped', { bubbles: true }));
    await passed();
    expect(dialog()).toHaveAccessibleName('After');
    unmount();

    render(<Board />);
    fireEvent.click(button('Next'));
    expect(dialog()).toHaveAccessibleName('After');
    cleanup();

    const steps: OnboardingStep[] = [{ id: 'drag', target: '#card', areas: ['#column'], title: 'Drop it on Done', advanceOn: { event: 'drop' } }, { id: 'after', title: 'After' }];
    render(<><div id="card" draggable>Card</div><div id="column">Done</div><Onboarding steps={steps} defaultOpen reducedMotion /></>);
    fireEvent.dragStart(document.querySelector('#card')!);
    expect(layer()).toHaveAttribute('data-dragging');
    fireEvent.drop(document.querySelector('#column')!);
    expect(layer()).not.toHaveAttribute('data-dragging');
    await passed();
    expect(dialog()).toHaveAccessibleName('After');
  });

  it('does not scroll the page to a target while the person drags', () => {
    const scrollIntoView = vi.fn();
    const saved = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = scrollIntoView;
    boxes.far = { x: 100, y: 2000, width: 120, height: 40 };
    const steps: OnboardingStep[] = [{ id: 'drag', target: '#card', title: 'Drag it' }, { id: 'far', target: '#far', title: 'Far away' }];
    const page = (step: string) => <><div id="card">Card</div><div id="far">Far</div><Onboarding steps={steps} open step={step} reducedMotion /></>;
    try {
      const { rerender } = render(page('drag'));
      fireEvent.pointerDown(document.querySelector('#card')!, { clientX: 160, clientY: 220 });
      fireEvent.pointerMove(document, { clientX: 220, clientY: 260, buttons: 1 });
      rerender(page('far'));
      expect(scrollIntoView).not.toHaveBeenCalled();
      // Once the drag is over, the step shown during it scrolls its target into view.
      fireEvent.pointerUp(document);
      expect(scrollIntoView).toHaveBeenCalledTimes(1);
      rerender(page('drag'));
      rerender(page('far'));
      expect(scrollIntoView).toHaveBeenCalledTimes(2);
    } finally {
      Element.prototype.scrollIntoView = saved;
    }
  });

  it('follows a target the page replaced (a card re-rendered into its column) and listens on the new one', async () => {
    const steps: OnboardingStep[] = [{ id: 'drag', target: '#card', title: 'Press the card', advanceOn: 'click' }, { id: 'after', title: 'After' }];
    const page = (key: string) => <><div id="card" key={key}>Card</div><Onboarding steps={steps} defaultOpen reducedMotion /></>;
    const { rerender } = render(page('a'));
    boxes.card = { x: 500, y: 300, width: 120, height: 40 };
    rerender(page('b'));
    // A key (or a drag, or a transition) starts the measuring that finds it again.
    fireEvent.keyDown(document.body, { key: 'Shift' });
    frames();
    expect(ringPath()).toMatch(/^M500 294H620/);
    fireEvent.click(document.querySelector('#card')!);
    await passed();
    expect(dialog()).toHaveAccessibleName('After');
  });

  it('leaves the arrows and Esc to a focused draggable even outside a drag', () => {
    const onFinish = vi.fn();
    render(<Board onFinish={onFinish} />);
    document.querySelector<HTMLElement>('#card')!.focus();
    key('ArrowRight');
    key('Escape');
    expect(dialog()).toHaveAccessibleName('Drag the card to Done');
    expect(onFinish).not.toHaveBeenCalled();
    dialog().focus();
    key('Escape');
    expect(onFinish).toHaveBeenCalledWith({ reason: 'skipped', step: 'drag' });
  });

  it('goes round the pill, the target and the areas with Tab', () => {
    render(
      <>
        <div id="card"><button type="button">Grab</button></div>
        <div id="column"><button type="button">Drop here</button></div>
        <Onboarding steps={[{ id: 'drag', target: '#card', areas: ['#column'], title: 'Drag it' }, { id: 'after', title: 'After' }]} defaultOpen reducedMotion />
      </>,
    );
    const order: string[] = [];
    for (let at = 0; at < 5; at += 1) {
      key('Tab');
      order.push(document.activeElement?.textContent ?? '');
    }
    expect(order).toEqual(['Skip', 'Next', 'Grab', 'Drop here', 'Skip']);
  });

  it('warns in development about an area that can never point at anything', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    render(<Onboarding steps={[{ id: 'drag', target: '#card', areas: ['', { testId: '' }], title: 'Drag it' }]} />);
    expect(warn.mock.calls.map(([message]) => message)).toEqual([
      'Onboarding: area 1 of step "drag" is an empty selector; it is left out.',
      'Onboarding: area 2 of step "drag" is a { testId } without a value; it is left out.',
    ]);
  });

  it('takes no HTML drag the page cancelled: Next, Esc and the scroll to the next target stay the tour\'s', () => {
    const scrollIntoView = vi.fn();
    const saved = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = scrollIntoView;
    boxes.far = { x: 100, y: 2000, width: 120, height: 40 };
    const onFinish = vi.fn();
    const steps: OnboardingStep[] = [{ id: 'drag', target: '#card', title: 'Swipe it' }, { id: 'far', target: '#far', title: 'Far away' }, { id: 'end', title: 'End' }];
    try {
      render(<><div id="card" draggable><img id="picture" alt="" /></div><div id="far">Far</div><Onboarding steps={steps} defaultOpen reducedMotion onFinish={onFinish} /></>);
      // A swipe that owns its pointer cancels the drag of a link or an image inside (the toast's gestures do).
      const picture = document.querySelector('#picture')!;
      picture.addEventListener('dragstart', (event) => event.preventDefault());
      fireEvent.dragStart(picture);
      frames();
      expect(layer()).not.toHaveAttribute('data-dragging');
      // One cancelled further along, after the tour's capturing listener, and with its propagation stopped: decided a task later.
      const card = document.querySelector('#card')!;
      const stop = (event: Event) => {
        event.preventDefault();
        event.stopPropagation();
      };
      card.addEventListener('dragstart', stop);
      fireEvent.dragStart(card);
      act(() => vi.advanceTimersByTime(0));
      expect(layer()).not.toHaveAttribute('data-dragging');
      card.removeEventListener('dragstart', stop);
      fireEvent.click(button('Next'));
      expect(dialog()).toHaveAccessibleName('Far away');
      expect(scrollIntoView).toHaveBeenCalledTimes(1);
      dialog().focus();
      key('Escape');
      expect(onFinish).toHaveBeenCalledWith({ reason: 'skipped', step: 'far' });
    } finally {
      Element.prototype.scrollIntoView = saved;
    }
  });

  it('ends an HTML drag that never sent its dragend at the next pointer event, but not at the pointercancel that starts it', () => {
    render(<><div id="card" draggable>Card</div><Onboarding steps={[{ id: 'drag', target: '#card', title: 'Drag it' }, { id: 'after', title: 'After' }]} defaultOpen reducedMotion /></>);
    const card = document.querySelector('#card')!;
    // A drag whose propagation the page stopped but did not cancel is a drag.
    const stop = (event: Event) => event.stopPropagation();
    card.addEventListener('dragstart', stop);
    fireEvent.dragStart(card);
    act(() => vi.advanceTimersByTime(0));
    expect(layer()).toHaveAttribute('data-dragging');
    card.removeEventListener('dragstart', stop);
    fireEvent.pointerCancel(document);
    expect(layer()).toHaveAttribute('data-dragging');
    // No dragend came: the pointer moving with no button down ends it.
    fireEvent.pointerMove(document, { clientX: 300, clientY: 300, buttons: 0 });
    expect(layer()).not.toHaveAttribute('data-dragging');
    // And so does a pointer going down or up.
    fireEvent.dragStart(card);
    expect(layer()).toHaveAttribute('data-dragging');
    fireEvent.pointerDown(document.body, { clientX: 10, clientY: 10 });
    expect(layer()).not.toHaveAttribute('data-dragging');
    fireEvent.pointerUp(document);
    fireEvent.dragStart(card);
    expect(layer()).toHaveAttribute('data-dragging');
    fireEvent.pointerUp(document);
    expect(layer()).not.toHaveAttribute('data-dragging');
    // The measuring loop stops once things are calm again.
    frames(20);
    expect(vi.getTimerCount()).toBe(0);
    fireEvent.click(button('Next'));
    expect(dialog()).toHaveAccessibleName('After');
  });

  it('ends a press whose pointerup got lost (a Ctrl+click\'s context menu) when the pointer moves with no button down', () => {
    render(<Board />);
    const card = document.querySelector<HTMLElement>('#card')!;
    fireEvent.pointerDown(card, { clientX: 160, clientY: 220 });
    fireEvent.pointerMove(document, { clientX: 200, clientY: 240, buttons: 1 });
    expect(layer()).toHaveAttribute('data-dragging');
    // The menu took the pointerup; the mouse moves on with no button down.
    fireEvent.pointerMove(document, { clientX: 260, clientY: 300, buttons: 0 });
    expect(layer()).not.toHaveAttribute('data-dragging');
    // A press that never moved and lost its pointerup: a later move with no button is no drag.
    fireEvent.pointerDown(card, { clientX: 160, clientY: 220 });
    fireEvent.pointerMove(document, { clientX: 400, clientY: 400, buttons: 0 });
    expect(layer()).not.toHaveAttribute('data-dragging');
    fireEvent.pointerMove(document, { clientX: 500, clientY: 500, buttons: 1 });
    expect(layer()).not.toHaveAttribute('data-dragging');
    // A touch in contact reports its button: it drags as before.
    fireEvent.pointerDown(card, { clientX: 160, clientY: 220, pointerType: 'touch' });
    fireEvent.pointerMove(document, { clientX: 200, clientY: 240, buttons: 1, pointerType: 'touch' });
    expect(layer()).toHaveAttribute('data-dragging');
    fireEvent.pointerUp(document, { pointerType: 'touch' });
    expect(layer()).not.toHaveAttribute('data-dragging');
  });

  it('goes on by a press on the target alone for requireAction without advanceOn, and on the areas too with advanceOn', async () => {
    const page = (step: OnboardingStep) => <><div id="card">Card</div><div id="column">Done</div><Onboarding steps={[step, { id: 'after', title: 'After' }]} defaultOpen reducedMotion /></>;
    const { unmount } = render(page({ id: 'drag', target: '#card', areas: ['#column'], title: 'Press the card', requireAction: true }));
    fireEvent.click(document.querySelector('#column')!);
    await passed();
    expect(dialog()).toHaveAccessibleName('Press the card');
    fireEvent.click(document.querySelector('#card')!);
    await passed();
    expect(dialog()).toHaveAccessibleName('After');
    unmount();

    render(page({ id: 'drag', target: '#card', areas: ['#column'], title: 'Press the card', advanceOn: 'click', requireAction: true }));
    fireEvent.click(document.querySelector('#column')!);
    await passed();
    expect(dialog()).toHaveAccessibleName('After');
  });

  it('scrolls to the target and moves focus into the pill once the press that changed the step ends', async () => {
    const scrollIntoView = vi.fn();
    const saved = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = scrollIntoView;
    boxes.slider = { x: 100, y: 200, width: 200, height: 20 };
    boxes.far = { x: 100, y: 2000, width: 120, height: 40 };
    const steps: OnboardingStep[] = [
      { id: 'slide', target: '#slider', title: 'Slide it', advanceOn: { event: 'input', when: (event) => Number((event.target as HTMLInputElement).value) >= 50 } },
      { id: 'far', target: '#far', title: 'Far away' },
    ];
    try {
      render(<><input id="slider" type="range" defaultValue="0" /><div id="far">Far</div><Onboarding steps={steps} defaultOpen reducedMotion /></>);
      const slider = document.querySelector<HTMLInputElement>('#slider')!;
      slider.focus();
      // The person holds the thumb and slides past the mark: the step changes under the pressed pointer.
      fireEvent.pointerDown(slider, { clientX: 120, clientY: 210 });
      fireEvent.input(slider, { target: { value: '60' } });
      await passed();
      expect(dialog()).toHaveAccessibleName('Far away');
      expect(scrollIntoView).not.toHaveBeenCalled();
      expect(slider).toHaveFocus();
      fireEvent.pointerUp(document);
      expect(scrollIntoView).toHaveBeenCalledTimes(1);
      expect(dialog()).toHaveFocus();
    } finally {
      Element.prototype.scrollIntoView = saved;
    }
  });

  it('keeps the cutout on the dragged element when the page takes it out mid-drag, and finds the target again once the drag ends', () => {
    boxes.a = { x: 100, y: 200, width: 120, height: 40 };
    boxes.b = { x: 400, y: 500, width: 120, height: 40 };
    const page = (source: boolean) => <>{source ? <div id="a" className="card">A</div> : null}<div id="b" className="card">B</div><Onboarding steps={[{ id: 'drag', target: '.card', title: 'Drag a card' }]} defaultOpen reducedMotion /></>;
    const { rerender } = render(page(true));
    expect(ringPath()).toMatch(/^M100 194H220/);
    fireEvent.pointerDown(document.querySelector('#a')!, { clientX: 160, clientY: 220 });
    fireEvent.pointerMove(document, { clientX: 200, clientY: 240, buttons: 1 });
    // A drag library takes the source out while its overlay moves: `.card` now finds the other card.
    rerender(page(false));
    frames(3);
    expect(ringPath()).toMatch(/^M100 194H220/);
    fireEvent.pointerUp(document);
    frames(3);
    expect(ringPath()).toMatch(/^M400 494H520/);
  });
});

describe('Onboarding steps that get ready with before', () => {
  /** A promise the test settles by hand. */
  function deferred() {
    let resolve!: () => void;
    let reject!: (error: unknown) => void;
    const promise = new Promise<void>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { promise, resolve, reject };
  }
  type Before = NonNullable<OnboardingStep['before']>;
  const BOXES: Record<string, { x: number; y: number; width: number; height: number }> = {
    create: { x: 100, y: 200, width: 120, height: 40 },
    item: { x: 400, y: 300, width: 100, height: 30 },
  };
  const BESIDE_CREATE = 'translate3d(160px, 258px, 0)';
  const BESIDE_ITEM = 'translate3d(450px, 348px, 0)';
  const CENTRE = () => `translate3d(${window.innerWidth / 2}px, ${window.innerHeight / 2}px, 0)`;

  /** #create is always there; #item (a menu entry) only while `menu` is set. */
  function Menu({ before, menu = false, timeout, ...props }: { before: Before; menu?: boolean; timeout?: number } & Partial<OnboardingProps>) {
    const steps: OnboardingStep[] = [
      { id: 'create', target: '#create', title: 'Create a project' },
      { id: 'item', target: '#item', title: 'Pick an item', before, ...(timeout === undefined ? {} : { timeout }) },
      { id: 'done', title: 'All set' },
    ];
    return (
      <>
        <button id="create" type="button">New project</button>
        {menu ? <button id="item" type="button">Item</button> : null}
        <Onboarding steps={steps} defaultOpen reducedMotion {...props} />
      </>
    );
  }

  const settle = async (ms = 20) => {
    await act(async () => {});
    act(() => vi.advanceTimersByTime(ms));
  };

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame'] });
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const box = BOXES[this.id] ?? { x: 0, y: 0, width: 352, height: 56 };
      return { ...box, top: box.y, left: box.x, right: box.x + box.width, bottom: box.y + box.height, toJSON() {} } as DOMRect;
    });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('waits for the promise before returns, then for the target, then shows the step on it', async () => {
    const onWaitChange = vi.fn<(wait: OnboardingWait | null) => void>();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const ready = deferred();
    const before = vi.fn<Before>(() => ready.promise);
    const { rerender } = render(<Menu before={before} onWaitChange={onWaitChange} />);
    expect(before).not.toHaveBeenCalled();
    fireEvent.click(button('Next'));
    await act(async () => {});
    expect(before).toHaveBeenCalledTimes(1);
    const { signal } = before.mock.calls[0]![0];
    expect(signal.aborted).toBe(false);
    expect(dialog()).toHaveAccessibleName('Pick an item');
    expect(layer()).toHaveAttribute('data-pending');
    expect(button('Next')).toBeDisabled();
    expect(dialog().style.transform).toBe(BESIDE_CREATE);
    expect(onWaitChange.mock.calls).toEqual([[{ step: 'item', for: 'before' }]]);
    // The menu entry turning up while before runs is not picked up yet: the step waits for before first.
    await act(async () => {
      rerender(<Menu before={before} onWaitChange={onWaitChange} menu />);
    });
    await settle();
    expect(layer()).toHaveAttribute('data-pending');
    expect(dialog().style.transform).toBe(BESIDE_CREATE);
    await act(async () => {
      rerender(<Menu before={before} onWaitChange={onWaitChange} />);
    });
    // before settles with the entry not there yet: the step waits for its target.
    await act(async () => ready.resolve());
    expect(layer()).toHaveAttribute('data-pending');
    expect(onWaitChange.mock.calls).toEqual([[{ step: 'item', for: 'before' }], [{ step: 'item', for: 'target' }]]);
    await act(async () => {
      rerender(<Menu before={before} onWaitChange={onWaitChange} menu />);
    });
    await settle();
    expect(layer()).not.toHaveAttribute('data-pending');
    expect(button('Next')).toBeEnabled();
    expect(dialog().style.transform).toBe(BESIDE_ITEM);
    expect(onWaitChange.mock.calls).toEqual([[{ step: 'item', for: 'before' }], [{ step: 'item', for: 'target' }], [null]]);
    // The step is still current: its signal is live until it goes.
    expect(signal.aborted).toBe(false);
    fireEvent.click(button('Next'));
    expect(signal.aborted).toBe(true);
    act(() => vi.advanceTimersByTime(6000));
    expect(warn).not.toHaveBeenCalled();
    expect(before).toHaveBeenCalledTimes(1);
  });

  it('shows the step on its target as soon as before settles when the target is there by then', async () => {
    const onWaitChange = vi.fn<(wait: OnboardingWait | null) => void>();
    const ready = deferred();
    const { rerender } = render(<Menu before={() => ready.promise} onWaitChange={onWaitChange} />);
    fireEvent.click(button('Next'));
    await act(async () => {});
    await act(async () => {
      rerender(<Menu before={() => ready.promise} onWaitChange={onWaitChange} menu />);
    });
    await act(async () => ready.resolve());
    expect(layer()).not.toHaveAttribute('data-pending');
    expect(dialog().style.transform).toBe(BESIDE_ITEM);
    expect(onWaitChange.mock.calls).toEqual([[{ step: 'item', for: 'before' }], [null]]);
  });

  it('does not wait for a before that returns nothing when the target is there: no data-pending, no onWaitChange', () => {
    const onWaitChange = vi.fn();
    const before = vi.fn<Before>(() => {});
    render(<Menu before={before} onWaitChange={onWaitChange} menu />);
    fireEvent.click(button('Next'));
    expect(before).toHaveBeenCalledTimes(1);
    expect(layer()).not.toHaveAttribute('data-pending');
    expect(button('Next')).toBeEnabled();
    expect(dialog().style.transform).toBe(BESIDE_ITEM);
    // Its signal still goes with the step.
    fireEvent.click(button('Back'));
    expect(before.mock.calls[0]![0].signal.aborted).toBe(true);
    expect(onWaitChange).not.toHaveBeenCalled();
  });

  it('calls before for the step the tour opens on, and once under StrictMode', async () => {
    const before = vi.fn<Before>(() => {});
    const steps: OnboardingStep[] = [{ id: 'first', title: 'First', before }];
    const { unmount } = render(<StrictMode><Onboarding steps={steps} defaultOpen reducedMotion /></StrictMode>);
    await act(async () => {});
    expect(dialog()).toHaveAccessibleName('First');
    expect(before).toHaveBeenCalledTimes(1);
    expect(before.mock.calls[0]![0].signal.aborted).toBe(false);
    unmount();
    expect(before.mock.calls[0]![0].signal.aborted).toBe(true);
  });

  it('keeps Next off while before runs; Back aborts the signal, shows the previous step, and a late result changes nothing', async () => {
    const onWaitChange = vi.fn<(wait: OnboardingWait | null) => void>();
    const ready = deferred();
    const before = vi.fn<Before>(() => ready.promise);
    const { rerender } = render(<Menu before={before} onWaitChange={onWaitChange} />);
    fireEvent.click(button('Next'));
    await act(async () => {});
    fireEvent.click(button('Next'));
    key('ArrowRight');
    expect(dialog()).toHaveAccessibleName('Pick an item');
    fireEvent.click(button('Back'));
    await act(async () => {});
    expect(before.mock.calls[0]![0].signal.aborted).toBe(true);
    expect(dialog()).toHaveAccessibleName('Create a project');
    expect(layer()).not.toHaveAttribute('data-pending');
    expect(dialog().style.transform).toBe(BESIDE_CREATE);
    await act(async () => {
      rerender(<Menu before={before} onWaitChange={onWaitChange} menu />);
    });
    await act(async () => ready.resolve());
    await settle();
    expect(dialog()).toHaveAccessibleName('Create a project');
    expect(dialog().style.transform).toBe(BESIDE_CREATE);
    expect(onWaitChange.mock.calls).toEqual([[{ step: 'item', for: 'before' }], [null]]);
    // Coming back to the step calls its before again, with a fresh signal.
    fireEvent.click(button('Next'));
    expect(before).toHaveBeenCalledTimes(2);
    expect(before.mock.calls[1]![0].signal.aborted).toBe(false);
  });

  it('aborts the signal on Skip and on Esc while before runs, and finishes as usual', async () => {
    const onFinish = vi.fn<(finish: OnboardingFinish) => void>();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const opened = vi.fn();
    // An app that honours the signal: the menu opens after 300 ms unless the step went first.
    const before = vi.fn<Before>(({ signal }) => new Promise<void>((resolve) => {
      setTimeout(() => {
        if (!signal.aborted) opened();
        resolve();
      }, 300);
    }));
    for (const close of [() => fireEvent.click(button('Skip')), () => key('Escape')]) {
      onFinish.mockClear();
      const { unmount } = render(<Menu before={before} onFinish={onFinish} />);
      fireEvent.click(button('Next'));
      await act(async () => {});
      close();
      await act(async () => {});
      expect(before.mock.lastCall![0].signal.aborted).toBe(true);
      expect(onFinish).toHaveBeenCalledWith({ reason: 'skipped', step: 'item' });
      await settle(400);
      expect(opened).not.toHaveBeenCalled();
      unmount();
    }
    act(() => vi.advanceTimersByTime(6000));
    expect(warn).not.toHaveBeenCalled();
  });

  it('aborts the signal when the app closes the tour through open, and calls before again when it reopens', async () => {
    const before = vi.fn<Before>(() => new Promise<void>(() => {}));
    const steps: OnboardingStep[] = [{ id: 'only', title: 'Only', before }];
    const { rerender } = render(<Onboarding steps={steps} open reducedMotion />);
    await act(async () => {});
    expect(before).toHaveBeenCalledTimes(1);
    rerender(<Onboarding steps={steps} open={false} reducedMotion />);
    await act(async () => {});
    expect(before.mock.calls[0]![0].signal.aborted).toBe(true);
    rerender(<Onboarding steps={steps} open reducedMotion />);
    await act(async () => {});
    expect(before).toHaveBeenCalledTimes(2);
    expect(before.mock.calls[1]![0].signal.aborted).toBe(false);
  });

  it('aborts the signal on unmount without React warnings, and a late result changes nothing', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const error = vi.spyOn(console, 'error');
    const onWaitChange = vi.fn();
    const ready = deferred();
    const before = vi.fn<Before>(() => ready.promise);
    const { unmount } = render(<Menu before={before} onWaitChange={onWaitChange} />);
    fireEvent.click(button('Next'));
    await act(async () => {});
    unmount();
    expect(before.mock.calls[0]![0].signal.aborted).toBe(true);
    await act(async () => ready.resolve());
    act(() => vi.advanceTimersByTime(6000));
    expect(warn).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
    expect(onWaitChange).toHaveBeenCalledTimes(1);
  });

  it('warns with the step id when before throws or rejects, and goes on to wait for the target', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const onWaitChange = vi.fn<(wait: OnboardingWait | null) => void>();
    const ready = deferred();
    const { rerender, unmount } = render(<Menu before={() => ready.promise} onWaitChange={onWaitChange} />);
    fireEvent.click(button('Next'));
    await act(async () => {});
    const failure = new Error('menu failed');
    await act(async () => ready.reject(failure));
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]?.[0]).toContain('"item"');
    expect(warn.mock.calls[0]?.[1]).toBe(failure);
    expect(layer()).toHaveAttribute('data-pending');
    expect(onWaitChange).toHaveBeenLastCalledWith({ step: 'item', for: 'target' });
    await act(async () => {
      rerender(<Menu before={() => ready.promise} onWaitChange={onWaitChange} menu />);
    });
    await settle();
    expect(layer()).not.toHaveAttribute('data-pending');
    expect(dialog().style.transform).toBe(BESIDE_ITEM);
    unmount();

    warn.mockClear();
    render(<Menu before={() => {
      throw new Error('no menu');
    }} />);
    fireEvent.click(button('Next'));
    await act(async () => {});
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]?.[0]).toContain('"item"');
    expect(dialog()).toHaveAccessibleName('Pick an item');
    expect(layer()).toHaveAttribute('data-pending');
  });

  it('does not warn about an AbortError the aborted signal caused', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    // Rejects the way fetch does when its signal aborts.
    const before: Before = ({ signal }) => new Promise<void>((_, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason));
    });
    render(<Menu before={before} />);
    fireEvent.click(button('Next'));
    await act(async () => {});
    fireEvent.click(button('Back'));
    await act(async () => {});
    act(() => vi.advanceTimersByTime(6000));
    expect(warn).not.toHaveBeenCalled();
  });

  it('shows the step in the centre when its timeout runs out in the middle of before, and aborts the signal', async () => {
    const onWaitChange = vi.fn<(wait: OnboardingWait | null) => void>();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const ready = deferred();
    const before = vi.fn<Before>(() => ready.promise);
    const { rerender } = render(<Menu before={before} timeout={1000} onWaitChange={onWaitChange} />);
    fireEvent.click(button('Next'));
    await settle(990);
    expect(layer()).toHaveAttribute('data-pending');
    expect(before.mock.calls[0]![0].signal.aborted).toBe(false);
    act(() => vi.advanceTimersByTime(10));
    expect(before.mock.calls[0]![0].signal.aborted).toBe(true);
    expect(layer()).not.toHaveAttribute('data-pending');
    expect(button('Next')).toBeEnabled();
    expect(dialog().style.transform).toBe(CENTRE());
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]?.[0]).toContain('"item"');
    expect(warn.mock.calls[0]?.[0]).toContain('within 1000 ms');
    expect(onWaitChange.mock.calls).toEqual([[{ step: 'item', for: 'before' }], [null]]);
    // The late result and a target turning up afterwards change nothing.
    await act(async () => {
      rerender(<Menu before={before} timeout={1000} onWaitChange={onWaitChange} menu />);
    });
    await act(async () => ready.resolve());
    await settle();
    expect(dialog().style.transform).toBe(CENTRE());
    expect(onWaitChange).toHaveBeenCalledTimes(2);
  });

  it('counts the timeout from the start of the step across before and the target', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const ready = deferred();
    render(<Menu before={() => ready.promise} timeout={1000} />);
    fireEvent.click(button('Next'));
    await settle(600);
    await act(async () => ready.resolve());
    expect(layer()).toHaveAttribute('data-pending');
    act(() => vi.advanceTimersByTime(390));
    expect(layer()).toHaveAttribute('data-pending');
    act(() => vi.advanceTimersByTime(10));
    expect(layer()).not.toHaveAttribute('data-pending');
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]?.[0]).toContain('#item');
  });

  it('does not wait for before with timeout: 0, and still aborts its signal when the step goes', async () => {
    const onWaitChange = vi.fn();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const before = vi.fn<Before>(() => new Promise<void>(() => {}));
    render(<Menu before={before} timeout={0} onWaitChange={onWaitChange} />);
    fireEvent.click(button('Next'));
    await act(async () => {});
    expect(before).toHaveBeenCalledTimes(1);
    expect(layer()).not.toHaveAttribute('data-pending');
    expect(dialog().style.transform).toBe(CENTRE());
    expect(before.mock.calls[0]![0].signal.aborted).toBe(false);
    fireEvent.click(button('Next'));
    expect(before.mock.calls[0]![0].signal.aborted).toBe(true);
    expect(onWaitChange).not.toHaveBeenCalled();
  });

  it('runs before when a controlled step moves to it, not again when only the placement or the overlay changes', async () => {
    const before = vi.fn<Before>(() => {});
    function Controlled({ step, overlay = 'dim' }: { step: string; overlay?: 'dim' | 'none' }) {
      const steps: OnboardingStep[] = [{ id: 'one', title: 'One' }, { id: 'two', title: 'Two', before }];
      return <Onboarding steps={steps} defaultOpen step={step} overlay={overlay} reducedMotion />;
    }
    const { rerender } = render(<Controlled step="one" />);
    await act(async () => {});
    expect(before).not.toHaveBeenCalled();
    rerender(<Controlled step="two" />);
    await act(async () => {});
    expect(before).toHaveBeenCalledTimes(1);
    rerender(<Controlled step="two" overlay="none" />);
    await act(async () => {});
    expect(before).toHaveBeenCalledTimes(1);
    expect(before.mock.calls[0]![0].signal.aborted).toBe(false);
  });

  it('lets the last of several quick steps with before run, the earlier ones aborted', async () => {
    const onWaitChange = vi.fn<(wait: OnboardingWait | null) => void>();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const pending = { one: deferred(), two: deferred(), three: deferred() };
    const calls: Record<string, AbortSignal> = {};
    const steps: OnboardingStep[] = (['one', 'two', 'three'] as const).map((id) => ({
      id,
      title: `Step ${id}`,
      before: ({ signal }) => {
        calls[id] = signal;
        return pending[id].promise;
      },
    }));
    function Quick({ step }: { step: string }) {
      return <Onboarding steps={steps} defaultOpen step={step} reducedMotion onWaitChange={onWaitChange} />;
    }
    const { rerender } = render(<Quick step="one" />);
    await act(async () => {});
    rerender(<Quick step="two" />);
    await act(async () => {});
    rerender(<Quick step="three" />);
    await act(async () => {});
    expect(calls.one?.aborted).toBe(true);
    expect(calls.two?.aborted).toBe(true);
    expect(calls.three?.aborted).toBe(false);
    await act(async () => {
      pending.one.resolve();
      pending.two.resolve();
    });
    expect(layer()).toHaveAttribute('data-pending');
    expect(dialog()).toHaveAccessibleName('Step three');
    await act(async () => pending.three.resolve());
    expect(layer()).not.toHaveAttribute('data-pending');
    expect(onWaitChange.mock.calls).toEqual([[{ step: 'one', for: 'before' }], [{ step: 'two', for: 'before' }], [{ step: 'three', for: 'before' }], [null]]);
    act(() => vi.advanceTimersByTime(6000));
    expect(warn).not.toHaveBeenCalled();
  });
});

describe('Onboarding across pages of a plain React app', () => {
  const BOXES: Record<string, { x: number; y: number; width: number; height: number }> = {
    home: { x: 100, y: 200, width: 120, height: 40 },
    report: { x: 400, y: 300, width: 100, height: 30 },
    export: { x: 600, y: 100, width: 80, height: 40 },
  };
  const BESIDE_HOME = 'translate3d(160px, 258px, 0)';
  const BESIDE_REPORT = 'translate3d(450px, 348px, 0)';

  /**
   * An app with no router: its page lives in its own state, the tour is mounted above the pages, and the
   * steps switch the page in before. Each page renders only its own targets.
   */
  function App({ onWaitChange }: { onWaitChange: (wait: OnboardingWait | null) => void }) {
    const [page, setPage] = useState<'home' | 'reports'>('home');
    const steps: OnboardingStep[] = [
      { id: 'home', target: '#home', title: 'Your home', before: () => setPage('home') },
      { id: 'report', target: '#report', title: 'Your reports', before: () => setPage('reports') },
      { id: 'export', target: '#export', title: 'Export a report' },
    ];
    return (
      <>
        <output data-page>{page}</output>
        {page === 'home'
          ? <main><button id="home" type="button">Reports</button></main>
          : <main><p id="report">Q3 report</p><button id="export" type="button">Export</button></main>}
        <Onboarding steps={steps} defaultOpen reducedMotion onWaitChange={onWaitChange} />
      </>
    );
  }

  const settle = async (ms = 20) => {
    await act(async () => {});
    act(() => vi.advanceTimersByTime(ms));
  };
  const page = () => document.querySelector('[data-page]')?.textContent;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame'] });
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const box = BOXES[this.id] ?? { x: 0, y: 0, width: 352, height: 56 };
      return { ...box, top: box.y, left: box.x, right: box.x + box.width, bottom: box.y + box.height, toJSON() {} } as DOMRect;
    });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('switches the page in before, goes on there with the next step, and Back brings the first page back', async () => {
    const onWaitChange = vi.fn<(wait: OnboardingWait | null) => void>();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    render(<App onWaitChange={onWaitChange} />);
    await settle();
    expect(dialog()).toHaveAccessibleName('Your home');
    expect(dialog().style.transform).toBe(BESIDE_HOME);
    expect(page()).toBe('home');

    // Next: before switches the page; the step shows on the report, which only the second page has.
    fireEvent.click(button('Next'));
    await settle();
    expect(page()).toBe('reports');
    expect(document.querySelector('#home')).toBeNull();
    expect(dialog()).toHaveAccessibleName('Your reports');
    expect(within(dialog()).getByText('2/3')).toBeInTheDocument();
    expect(layer()).not.toHaveAttribute('data-pending');
    expect(button('Next')).toBeEnabled();
    expect(dialog().style.transform).toBe(BESIDE_REPORT);

    // The tour goes on on the same page.
    fireEvent.click(button('Next'));
    await settle();
    expect(dialog()).toHaveAccessibleName('Export a report');
    expect(page()).toBe('reports');

    // Back twice: the first step's before switches the page back, and the step shows on its target there.
    fireEvent.click(button('Back'));
    await settle();
    fireEvent.click(button('Back'));
    await settle();
    expect(page()).toBe('home');
    expect(dialog()).toHaveAccessibleName('Your home');
    expect(layer()).not.toHaveAttribute('data-pending');
    expect(dialog().style.transform).toBe(BESIDE_HOME);

    // Every wait ended with the step shown on its target, never by the timeout.
    expect(onWaitChange.mock.calls.at(-1)).toEqual([null]);
    act(() => vi.advanceTimersByTime(6000));
    expect(dialog()).toHaveAccessibleName('Your home');
    expect(dialog().style.transform).toBe(BESIDE_HOME);
    expect(warn).not.toHaveBeenCalled();
  });
});

describe('Onboarding focus and announcements', () => {
  it('moves focus into the pill when it opens', async () => {
    render(<Launcher />);
    await launch();
    expect(dialog()).toHaveFocus();
  });

  it('keeps focus on the pressed button and moves it into the pill when that button turns off or goes', async () => {
    const steps: readonly OnboardingStep[] = [
      { id: 'create', target: '#create', title: 'Create a project' },
      { id: 'search', target: '#search', title: 'Find anything' },
      { id: 'wait', target: '#create', title: 'Press it', advanceOn: 'click', requireAction: true },
    ];
    render(<Page><Onboarding steps={steps} defaultOpen reducedMotion /></Page>);
    await screen.findByRole('dialog');
    button('Next').focus();
    fireEvent.click(button('Next'));
    expect(button('Next')).toHaveFocus();
    button('Back').focus();
    fireEvent.click(button('Back'));
    // Back is off on the first step.
    expect(dialog()).toHaveFocus();
    fireEvent.click(button('Next'));
    button('Next').focus();
    fireEvent.click(button('Next'));
    // The step waits for the target: Next is gone.
    expect(dialog()).toHaveAccessibleName('Press it');
    expect(dialog()).toHaveFocus();
  });

  it('moves focus off a target the tour has left', async () => {
    render(<Page><Onboarding steps={[{ id: 'create', target: '#create', title: 'Press it', advanceOn: 'click' }, { id: 'search', target: '#search', title: 'Search' }]} defaultOpen reducedMotion /></Page>);
    await screen.findByRole('dialog');
    const create = screen.getByRole('button', { name: 'New project' });
    create.focus();
    fireEvent.click(create);
    await passed();
    expect(dialog()).toHaveAccessibleName('Search');
    expect(dialog()).toHaveFocus();
  });

  it('goes round the pill and the target with Tab and Shift+Tab', async () => {
    render(<Page><Onboarding steps={STEPS} defaultOpen defaultStep="search" reducedMotion /></Page>);
    await screen.findByRole('dialog', { name: 'Find anything' });
    expect(dialog()).toHaveFocus();
    const search = screen.getByRole('button', { name: 'Search' });
    const order = [button('Skip'), button('Back'), button('Next'), search, button('Skip')];
    for (const element of order) {
      expect(key('Tab')).toBe(false);
      expect(element).toHaveFocus();
    }
    key('Tab', { shiftKey: true });
    expect(search).toHaveFocus();
    key('Tab', { shiftKey: true });
    expect(button('Next')).toHaveFocus();
  });

  it('skips the off Back and reaches the first and last control inside a target', async () => {
    render(
      <>
        <div id="panel">
          <span>Filters</span>
          <button type="button">Colour</button>
          <button type="button" disabled>Size</button>
          <button type="button">Price</button>
        </div>
        <Onboarding steps={[{ id: 'panel', target: '#panel', title: 'Filters' }, { id: 'end', title: 'End' }]} defaultOpen reducedMotion />
      </>,
    );
    await screen.findByRole('dialog');
    key('Tab', { shiftKey: true });
    expect(screen.getByRole('button', { name: 'Price' })).toHaveFocus();
    key('Tab');
    expect(button('Skip')).toHaveFocus();
    key('Tab');
    // Back is off on the first step.
    expect(button('Next')).toHaveFocus();
    key('Tab');
    expect(screen.getByRole('button', { name: 'Colour' })).toHaveFocus();
    key('Tab');
    expect(screen.getByRole('button', { name: 'Price' })).toHaveFocus();
  });

  it('goes round the pill alone on a step without a target', async () => {
    render(<Page><Onboarding steps={STEPS} defaultOpen defaultStep="done" reducedMotion /></Page>);
    await screen.findByRole('dialog', { name: 'You are all set' });
    for (const name of ['Skip', 'Back', 'Done', 'Skip']) {
      key('Tab');
      expect(button(name)).toHaveFocus();
    }
  });

  it('shows a tour of one step with no count and no Back, in the live row and its hidden copy, and Tab goes round the rest', async () => {
    render(<Page><Onboarding steps={[STEPS[0]!]} defaultOpen reducedMotion /></Page>);
    await screen.findByRole('dialog', { name: 'Create a project' });
    expect(document.querySelector('.onboarding-count')).toBeNull();
    expect(within(dialog()).queryByRole('button', { name: 'Back' })).toBeNull();
    const rows = [...document.querySelectorAll<HTMLElement>('.onboarding-actions')];
    expect(rows).toHaveLength(2);
    for (const row of rows) expect([...row.querySelectorAll('button')].map((element) => element.textContent)).toEqual(['Skip', 'Done']);
    const create = screen.getByRole('button', { name: 'New project' });
    for (const element of [button('Skip'), button('Done'), create, button('Skip')]) {
      key('Tab');
      expect(element).toHaveFocus();
    }
  });

  it('speaks a tour of one step without its place, and keeps the count and Back of a tour of two', async () => {
    const { unmount } = render(<Page><Onboarding steps={[STEPS[0]!]} defaultOpen reducedMotion /></Page>);
    await screen.findByRole('dialog');
    await waitFor(() => expect(announcer()).toHaveTextContent(/^Create a project\. Start here\.$/));
    unmount();

    render(<Page><Onboarding steps={STEPS.slice(0, 2)} defaultOpen reducedMotion /></Page>);
    await screen.findByRole('dialog');
    expect(within(dialog()).getByText('1/2')).toBeInTheDocument();
    expect(button('Back')).toBeDisabled();
    await waitFor(() => expect(announcer()).toHaveTextContent('Step 1 of 2. Create a project. Start here.'));
  });

  it('leaves a tour of one step alone on ←, and completes it with → or Done', async () => {
    const onFinish = vi.fn<(finish: OnboardingFinish) => void>();
    const { unmount } = render(<Page><Onboarding steps={[STEPS[2]!]} defaultOpen reducedMotion onFinish={onFinish} /></Page>);
    await screen.findByRole('dialog', { name: 'You are all set' });
    key('ArrowLeft');
    expect(onFinish).not.toHaveBeenCalled();
    expect(dialog()).toHaveAccessibleName('You are all set');
    key('ArrowRight');
    expect(onFinish).toHaveBeenCalledWith({ reason: 'completed', step: 'done' });
    await waitFor(() => expect(layer()).toBeNull());
    unmount();

    onFinish.mockClear();
    render(<Page><Onboarding steps={[STEPS[2]!]} defaultOpen reducedMotion onFinish={onFinish} /></Page>);
    await screen.findByRole('dialog');
    fireEvent.click(button('Done'));
    expect(onFinish).toHaveBeenCalledWith({ reason: 'completed', step: 'done' });
  });

  it('gives a one-step tour that waits for a press on its target only Skip', async () => {
    render(<Page><Onboarding steps={[{ ...STEPS[0]!, requireAction: true }]} defaultOpen reducedMotion /></Page>);
    await screen.findByRole('dialog');
    expect(within(dialog()).getAllByRole('button').map((element) => element.textContent)).toEqual(['Skip']);
    expect(document.querySelector('.onboarding-count')).toBeNull();
  });

  it('leaves Tab alone while focus is elsewhere on the page', async () => {
    render(
      <>
        <button type="button">Elsewhere</button>
        <Page><Onboarding steps={STEPS} defaultOpen overlay="none" reducedMotion /></Page>
      </>,
    );
    await screen.findByRole('dialog');
    screen.getByRole('button', { name: 'Elsewhere' }).focus();
    expect(key('Tab')).toBe(true);
  });

  it('speaks the step through a live region a moment after it shows', async () => {
    render(<Page><Onboarding steps={STEPS} defaultOpen reducedMotion /></Page>);
    await screen.findByRole('dialog');
    expect(announcer()).toHaveAttribute('aria-live', 'polite');
    expect(announcer()).toHaveTextContent('');
    await waitFor(() => expect(announcer()).toHaveTextContent('Step 1 of 3. Create a project. Start here.'));
    fireEvent.click(button('Next'));
    fireEvent.click(button('Next'));
    expect(announcer()).toHaveTextContent('');
    await waitFor(() => expect(announcer()).toHaveTextContent(/^Step 3 of 3\. You are all set$/));
  });

  it('takes the count and the spoken position from labels', async () => {
    render(<Page><Onboarding steps={STEPS} defaultOpen reducedMotion labels={{ counter: '{n} von {total}', position: 'Schritt {n} von {total}' }} /></Page>);
    await screen.findByRole('dialog');
    expect(within(dialog()).getByText('1 von 3')).toBeInTheDocument();
    await waitFor(() => expect(announcer()).toHaveTextContent('Schritt 1 von 3. Create a project. Start here.'));
  });

  it('returns focus when the app closes the tour, unless the opener is gone', async () => {
    function Owner({ keep }: { keep: boolean }) {
      const [open, setOpen] = useState(false);
      return (
        <Page>
          {keep ? <button type="button" onClick={() => setOpen(true)}>Start tour</button> : null}
          <button type="button" onClick={() => setOpen(false)}>Close from the app</button>
          <Onboarding steps={STEPS} open={open} reducedMotion />
        </Page>
      );
    }
    const { rerender } = render(<Owner keep />);
    const start = await launch();
    fireEvent.click(screen.getByRole('button', { name: 'Close from the app' }));
    expect(start).toHaveFocus();
    await waitFor(() => expect(layer()).toBeNull());

    await launch();
    rerender(<Owner keep={false} />);
    // The opener has left the document; focus is not forced anywhere.
    fireEvent.click(screen.getByRole('button', { name: 'Close from the app' }));
    expect(screen.queryByRole('button', { name: 'Start tour' })).toBeNull();
    await waitFor(() => expect(layer()).toBeNull());
  });

  it('returns focus to the button pressed to open it when the browser did not focus it (Safari)', async () => {
    render(<Launcher />);
    const start = screen.getByRole('button', { name: 'Start tour' });
    // Safari focuses nothing on a mouse press of a button: the page keeps focus.
    fireEvent.pointerDown(start);
    fireEvent.click(start);
    await screen.findByRole('dialog');
    expect(dialog()).toHaveFocus();
    fireEvent.click(button('Skip'));
    expect(start).toHaveFocus();
    await waitFor(() => expect(layer()).toBeNull());

    // A press long before the opening does not count.
    const clock = vi.spyOn(performance, 'now');
    clock.mockReturnValue(0);
    fireEvent.pointerDown(start);
    (document.activeElement as HTMLElement | null)?.blur();
    clock.mockReturnValue(5000);
    fireEvent.click(start);
    await screen.findByRole('dialog');
    fireEvent.click(button('Skip'));
    expect(start).not.toHaveFocus();
  });

  it('returns focus when the app unmounts the open tour', async () => {
    function Owner({ tour }: { tour: boolean }) {
      const [open, setOpen] = useState(false);
      return (
        <Page>
          <button type="button" onClick={() => setOpen(true)}>Start tour</button>
          {tour ? <Onboarding steps={STEPS} open={open} reducedMotion /> : null}
        </Page>
      );
    }
    const { rerender } = render(<Owner tour />);
    const start = await launch();
    expect(dialog()).toHaveFocus();
    rerender(<Owner tour={false} />);
    expect(layer()).toBeNull();
    expect(start).toHaveFocus();
  });

  it('goes round a target in the browser’s Tab order: positive tabindex first, one radio of a group', async () => {
    render(
      <>
        <div id="form">
          <button type="button">Plain</button>
          <label>Small <input type="radio" name="size" value="s" /></label>
          <label>Medium <input type="radio" name="size" value="m" defaultChecked /></label>
          <label>Large <input type="radio" name="size" value="l" /></label>
          <label>Red <input type="radio" name="colour" value="r" /></label>
          <label>Blue <input type="radio" name="colour" value="b" /></label>
          <button type="button" tabIndex={2}>Second</button>
          <button type="button" tabIndex={1}>First</button>
        </div>
        <Onboarding steps={[{ id: 'form', target: '#form', title: 'Order' }, { id: 'end', title: 'End' }]} defaultOpen reducedMotion />
      </>,
    );
    await screen.findByRole('dialog');
    const names: string[] = [];
    for (let i = 0; i < 7; i += 1) {
      key('Tab');
      const active = document.activeElement as HTMLElement;
      names.push(active.textContent || active.closest('label')?.textContent?.trim() || '');
    }
    expect(names).toEqual(['Skip', 'Next', 'First', 'Second', 'Plain', 'Medium', 'Red']);
  });

  it('does nothing on a press beside the target under the dimming', async () => {
    const onFinish = vi.fn();
    render(<Page><Onboarding steps={STEPS} defaultOpen reducedMotion onFinish={onFinish} /></Page>);
    await screen.findByRole('dialog');
    const scrim = document.querySelector('.onboarding-dim');
    if (!scrim) throw new Error('no dimming');
    // The press is cancelled so focus stays where it is, and nothing changes.
    expect(fireEvent.pointerDown(scrim)).toBe(false);
    expect(fireEvent.mouseDown(scrim)).toBe(false);
    fireEvent.click(scrim);
    expect(dialog()).toHaveAccessibleName('Create a project');
    expect(dialog()).toHaveFocus();
    expect(onFinish).not.toHaveBeenCalled();
  });

  it('makes the closing layer inert', async () => {
    render(<Page><Onboarding steps={STEPS} defaultOpen reducedMotion /></Page>);
    await screen.findByRole('dialog');
    expect(layer()).not.toHaveAttribute('inert');
    fireEvent.click(button('Skip'));
    expect(layer()).toHaveAttribute('inert');
  });
});

describe('Onboarding with storageKey', () => {
  afterEach(() => localStorage.clear());
  const stored = () => JSON.parse(localStorage.getItem('tour') ?? 'null') as Record<string, unknown> | null;

  it('records the first show, then the outcome', async () => {
    const { unmount } = render(<Page><Onboarding steps={STEPS} defaultOpen reducedMotion storageKey="tour" /></Page>);
    await screen.findByRole('dialog');
    await waitFor(() => expect(stored()).toEqual({ version: 1, firstShownAt: expect.any(Number), lastShownAt: expect.any(Number) }));
    const firstShownAt = stored()?.firstShownAt;
    expect(stored()?.lastShownAt).toBe(firstShownAt);
    fireEvent.click(button('Skip'));
    expect(stored()).toEqual({ version: 1, firstShownAt, lastShownAt: firstShownAt, outcome: 'skipped', finishedAt: expect.any(Number) });
    unmount();
  });

  it('does not open on its own once completed or skipped; an explicit open still shows it', async () => {
    for (const outcome of ['completed', 'skipped']) {
      localStorage.setItem('tour', JSON.stringify({ version: 1, firstShownAt: 1, outcome, finishedAt: 2 }));
      const { unmount } = render(<Page><Onboarding steps={STEPS} defaultOpen reducedMotion storageKey="tour" /></Page>);
      await act(async () => {});
      expect(layer()).toBeNull();
      unmount();
    }
    render(<Page><Onboarding steps={STEPS} open reducedMotion storageKey="tour" /></Page>);
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    // The record keeps its first show and moves the last one.
    expect(stored()?.firstShownAt).toBe(1);
    await waitFor(() => expect(stored()?.lastShownAt).toBeGreaterThan(1));
  });

  it('opens again after a reload when the tour was only shown', async () => {
    localStorage.setItem('tour', JSON.stringify({ version: 1, firstShownAt: 1 }));
    render(<Page><Onboarding steps={STEPS} defaultOpen reducedMotion storageKey="tour" /></Page>);
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
  });

  it('remembers a tour completed through an explicit open, so the next defaultOpen stays closed', async () => {
    const { unmount } = render(<Launcher steps={[{ id: 'only', title: 'Only step' }]} storageKey="tour" />);
    await launch();
    fireEvent.click(button('Done'));
    expect(stored()).toMatchObject({ outcome: 'completed' });
    unmount();
    render(<Page><Onboarding steps={STEPS} defaultOpen reducedMotion storageKey="tour" /></Page>);
    await act(async () => {});
    expect(layer()).toBeNull();
  });

  it('reads a broken record as none and overwrites it', async () => {
    localStorage.setItem('tour', '{"version":1,"outcome":');
    render(<Page><Onboarding steps={STEPS} defaultOpen reducedMotion storageKey="tour" /></Page>);
    await screen.findByRole('dialog');
    await waitFor(() => expect(stored()).toEqual({ version: 1, firstShownAt: expect.any(Number), lastShownAt: expect.any(Number) }));
    key('Escape');
    expect(stored()).toMatchObject({ version: 1, outcome: 'skipped' });
  });

  it('works without memory when localStorage throws', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('SecurityError');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError');
    });
    const onFinish = vi.fn();
    render(<Page><Onboarding steps={STEPS} defaultOpen reducedMotion storageKey="tour" onFinish={onFinish} /></Page>);
    await screen.findByRole('dialog');
    fireEvent.click(button('Skip'));
    expect(onFinish).toHaveBeenCalledWith({ reason: 'skipped', step: 'create' });
  });

  it('renders nothing on the server, even with a finished record', () => {
    localStorage.setItem('tour', JSON.stringify({ version: 1, firstShownAt: 1, outcome: 'completed', finishedAt: 2 }));
    expect(renderToString(<Onboarding steps={STEPS} defaultOpen storageKey="tour" />)).toBe('');
    expect(renderToString(<Onboarding steps={STEPS} defaultOpen />)).toBe('');
  });
});

describe('Onboarding with remind', () => {
  const HOUR = 3_600_000;
  const DAY = 24 * HOUR;
  const T0 = Date.UTC(2026, 10, 29, 9);
  const REMIND = { every: '6h', for: '7d' } as const;
  let visibility: DocumentVisibilityState = 'visible';
  const stored = () => JSON.parse(localStorage.getItem('tour') ?? 'null') as Record<string, unknown> | null;
  const seed = (record: Record<string, unknown>) => localStorage.setItem('tour', JSON.stringify({ version: 1, ...record }));
  /** The person leaves the tab and comes back at `at`. */
  const comeBack = (at: number) => {
    act(() => {
      visibility = 'hidden';
      document.dispatchEvent(new Event('visibilitychange'));
    });
    vi.setSystemTime(at);
    act(() => {
      visibility = 'visible';
      document.dispatchEvent(new Event('visibilitychange'));
    });
  };
  const settled = () => act(async () => {});
  const closed = () => waitFor(() => expect(layer()).toBeNull());

  beforeEach(() => {
    // Only the clock is faked: the tour's own timers (the close fade) and Testing Library's waits run as usual.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(T0);
    visibility = 'visible';
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });
  });
  afterEach(() => {
    vi.useRealTimers();
    Reflect.deleteProperty(document, 'visibilityState');
    localStorage.clear();
  });

  it('opens at mount the first time and records the show, without onOpenChange', async () => {
    const onOpenChange = vi.fn<(open: boolean) => void>();
    render(<Page><Onboarding steps={STEPS} defaultOpen reducedMotion storageKey="tour" remind={REMIND} onOpenChange={onOpenChange} /></Page>);
    expect(await screen.findByRole('dialog', { name: 'Create a project' })).toBeInTheDocument();
    await waitFor(() => expect(stored()).toEqual({ version: 1, firstShownAt: T0, lastShownAt: T0 }));
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it('puts Skip off until every has passed: a mount before it stays closed, one after it opens', async () => {
    const first = render(<Page><Onboarding steps={STEPS} defaultOpen reducedMotion storageKey="tour" remind={REMIND} /></Page>);
    await screen.findByRole('dialog');
    fireEvent.click(button('Skip'));
    first.unmount();
    vi.setSystemTime(T0 + 5 * HOUR);
    const early = render(<Page><Onboarding steps={STEPS} defaultOpen reducedMotion storageKey="tour" remind={REMIND} /></Page>);
    await settled();
    expect(layer()).toBeNull();
    early.unmount();
    vi.setSystemTime(T0 + 6 * HOUR);
    render(<Page><Onboarding steps={STEPS} defaultOpen reducedMotion storageKey="tour" remind={REMIND} /></Page>);
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    await waitFor(() => expect(stored()).toMatchObject({ firstShownAt: T0, lastShownAt: T0 + 6 * HOUR, outcome: 'skipped' }));
  });

  it('opens again on a return to the tab once every has passed, from the first step, with onOpenChange(true)', async () => {
    const onOpenChange = vi.fn<(open: boolean) => void>();
    render(<Page><Onboarding steps={STEPS} defaultOpen reducedMotion storageKey="tour" remind={REMIND} onOpenChange={onOpenChange} /></Page>);
    await screen.findByRole('dialog');
    fireEvent.click(button('Next'));
    fireEvent.click(button('Skip'));
    expect(onOpenChange).toHaveBeenLastCalledWith(false);
    await closed();
    comeBack(T0 + 2 * HOUR);
    await settled();
    expect(layer()).toBeNull();
    comeBack(T0 + 6 * HOUR);
    expect(await screen.findByRole('dialog', { name: 'Create a project' })).toBeInTheDocument();
    expect(onOpenChange).toHaveBeenCalledTimes(2);
    expect(onOpenChange).toHaveBeenLastCalledWith(true);
    await waitFor(() => expect(stored()?.lastShownAt).toBe(T0 + 6 * HOUR));
    // The next show is every after this one.
    fireEvent.click(button('Skip'));
    await closed();
    comeBack(T0 + 11 * HOUR);
    await settled();
    expect(layer()).toBeNull();
    comeBack(T0 + 12 * HOUR);
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    await waitFor(() => expect(stored()?.lastShownAt).toBe(T0 + 12 * HOUR));
  });

  it('listens for the return to the tab only while closed and mounted', async () => {
    const added = vi.spyOn(document, 'addEventListener');
    const removed = vi.spyOn(document, 'removeEventListener');
    const listening = () => added.mock.calls.filter(([type]) => type === 'visibilitychange').length - removed.mock.calls.filter(([type]) => type === 'visibilitychange').length;
    const { unmount } = render(<Page><Onboarding steps={STEPS} defaultOpen reducedMotion storageKey="tour" remind={REMIND} /></Page>);
    await screen.findByRole('dialog');
    expect(listening()).toBe(0);
    fireEvent.click(button('Skip'));
    await settled();
    expect(listening()).toBe(1);
    unmount();
    expect(listening()).toBe(0);
  });

  it('waits at mount while focus is in a field and opens once it leaves', async () => {
    seed({ firstShownAt: T0, lastShownAt: T0, outcome: 'skipped', finishedAt: T0 });
    vi.setSystemTime(T0 + 7 * HOUR);
    const onOpenChange = vi.fn<(open: boolean) => void>();
    render(
      <Page>
        <input aria-label="Name" autoFocus />
        <Onboarding steps={STEPS} defaultOpen reducedMotion storageKey="tour" remind={REMIND} onOpenChange={onOpenChange} />
      </Page>,
    );
    await settled();
    expect(screen.getByRole('textbox', { name: 'Name' })).toHaveFocus();
    expect(layer()).toBeNull();
    act(() => screen.getByRole('textbox', { name: 'Name' }).blur());
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    // Opened after mount, so the app hears of it.
    expect(onOpenChange).toHaveBeenCalledWith(true);
  });

  it('waits on a return to the tab while focus is in a field, not on a checkbox', async () => {
    seed({ firstShownAt: T0, lastShownAt: T0 });
    vi.setSystemTime(T0 + HOUR);
    render(
      <Page>
        <textarea aria-label="Notes" />
        <input type="checkbox" aria-label="Agree" />
        <Onboarding steps={STEPS} defaultOpen reducedMotion storageKey="tour" remind={REMIND} />
      </Page>,
    );
    await settled();
    expect(layer()).toBeNull();
    act(() => screen.getByRole('textbox', { name: 'Notes' }).focus());
    comeBack(T0 + 7 * HOUR);
    await settled();
    expect(layer()).toBeNull();
    // Focus moves from the field to a checkbox: the wait is over.
    act(() => screen.getByRole('checkbox', { name: 'Agree' }).focus());
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
  });

  it('waits while a modal dialog is open and opens once it closes', async () => {
    // jsdom has no showModal, so `:modal` matches nothing there; the page's query answers with the dialog instead.
    const modal = document.createElement('dialog');
    document.body.append(modal);
    let isModal = true;
    const query = document.querySelector.bind(document);
    vi.spyOn(document, 'querySelector').mockImplementation(((selector: string) => (selector === ':modal' ? (isModal ? modal : null) : query(selector))) as typeof document.querySelector);
    render(<Page><Onboarding steps={STEPS} defaultOpen reducedMotion storageKey="tour" remind={REMIND} /></Page>);
    await settled();
    expect(layer()).toBeNull();
    isModal = false;
    act(() => {
      modal.dispatchEvent(new Event('close'));
    });
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    modal.remove();
  });

  it('waits while a library\'s modal dialog (aria-modal) is open, not for a hidden one', async () => {
    const modal = document.createElement('div');
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    document.body.append(modal);
    const view = render(<Page><Onboarding steps={STEPS} defaultOpen reducedMotion storageKey="tour" remind={REMIND} /></Page>);
    await settled();
    expect(layer()).toBeNull();
    modal.remove();
    comeBack(T0 + HOUR);
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    view.unmount();
    localStorage.clear();
    // A closed dialog a library keeps in the page, hidden, is not open.
    const kept = document.createElement('div');
    kept.setAttribute('aria-modal', 'true');
    Object.defineProperty(kept, 'checkVisibility', { value: () => false });
    document.body.append(kept);
    render(<Page><Onboarding steps={STEPS} defaultOpen reducedMotion storageKey="tour" remind={REMIND} /></Page>);
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    kept.remove();
  });

  it("opens once a library's modal dialog leaves the page without a close event or a focus change", async () => {
    const modal = document.createElement('div');
    modal.setAttribute('aria-modal', 'true');
    document.body.append(modal);
    render(<Page><Onboarding steps={STEPS} defaultOpen reducedMotion storageKey="tour" remind={REMIND} /></Page>);
    await settled();
    expect(layer()).toBeNull();
    act(() => modal.remove());
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
  });

  it('does not open once for has passed or after the person declined', async () => {
    seed({ firstShownAt: T0, lastShownAt: T0 + 6 * DAY + 20 * HOUR });
    vi.setSystemTime(T0 + 7 * DAY);
    const ended = render(<Page><Onboarding steps={STEPS} defaultOpen reducedMotion storageKey="tour" remind={REMIND} /></Page>);
    await settled();
    expect(layer()).toBeNull();
    comeBack(T0 + 8 * DAY);
    await settled();
    expect(layer()).toBeNull();
    ended.unmount();
    vi.setSystemTime(T0);
    seed({ firstShownAt: T0 - DAY, lastShownAt: T0 - DAY, dismissedAt: T0 - DAY });
    render(<Page><Onboarding steps={STEPS} defaultOpen reducedMotion storageKey="tour" remind={REMIND} /></Page>);
    await settled();
    expect(layer()).toBeNull();
  });

  it('leaves a controlled open alone', async () => {
    const onOpenChange = vi.fn<(open: boolean) => void>();
    render(<Page><Onboarding steps={STEPS} open={false} defaultOpen reducedMotion storageKey="tour" remind={REMIND} onOpenChange={onOpenChange} /></Page>);
    await settled();
    comeBack(T0 + DAY);
    await settled();
    expect(layer()).toBeNull();
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(stored()).toBeNull();
  });

  it('warns in development without storageKey or with a duration it cannot read, and falls back', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const keyless = render(<Page><Onboarding steps={STEPS} defaultOpen reducedMotion remind={REMIND} /></Page>);
    // Without memory the tour opens at every mount, as it does without remind.
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('remind needs storageKey'));
    keyless.unmount();
    warn.mockClear();
    render(<Page><Onboarding steps={STEPS} defaultOpen reducedMotion storageKey="tour" remind={{ every: 'soon' as OnboardingDuration, for: -1 }} /></Page>);
    await screen.findByRole('dialog');
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('remind.every ("soon")'));
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('remind.for (-1)'));
    fireEvent.click(button('Skip'));
    await closed();
    // The defaults stand in: every 6 h.
    comeBack(T0 + 5 * HOUR);
    await settled();
    expect(layer()).toBeNull();
    comeBack(T0 + 6 * HOUR);
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
  });
});

describe("Onboarding's Don't show again", () => {
  const HOUR = 3_600_000;
  const T0 = Date.UTC(2026, 10, 29, 9);
  const REMIND = { every: '6h', for: '7d' } as const;
  const stored = () => JSON.parse(localStorage.getItem('tour') ?? 'null') as Record<string, unknown> | null;
  const seed = (record: Record<string, unknown>) => localStorage.setItem('tour', JSON.stringify({ version: 1, ...record }));
  const optOut = () => within(dialog()).queryByRole('checkbox', { name: "Don't show again" });
  const settled = () => act(async () => {});
  const closed = () => waitFor(() => expect(layer()).toBeNull());
  /** A record of a tour completed once, six hours ago and more: the next show is due. */
  const completedBefore = () => seed({ firstShownAt: T0 - 7 * HOUR, lastShownAt: T0 - 7 * HOUR, outcome: 'completed', finishedAt: T0 - 7 * HOUR, completedAt: T0 - 7 * HOUR });

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(T0);
  });
  afterEach(() => {
    vi.useRealTimers();
    localStorage.clear();
  });

  it('is not there on the first show, and a completion in this show does not add it', async () => {
    render(<Page><Onboarding steps={STEPS} defaultOpen reducedMotion storageKey="tour" remind={REMIND} /></Page>);
    await screen.findByRole('dialog');
    expect(optOut()).toBeNull();
    fireEvent.click(button('Next'));
    fireEvent.click(button('Next'));
    expect(optOut()).toBeNull();
    fireEvent.click(button('Done'));
    expect(stored()?.completedAt).toBe(T0);
    expect(document.querySelector('.onboarding-optout')).toBeNull();
  });

  it('is not there without remind, even after a completion', async () => {
    completedBefore();
    render(<Page><Onboarding steps={STEPS} open reducedMotion storageKey="tour" /></Page>);
    await screen.findByRole('dialog');
    expect(optOut()).toBeNull();
    expect(document.querySelector('.onboarding-optout')).toBeNull();
  });

  it('shows on every step of a show after the tour was completed, also a feature-01 record and a controlled tour', async () => {
    completedBefore();
    const first = render(<Page><Onboarding steps={STEPS} defaultOpen reducedMotion storageKey="tour" remind={REMIND} /></Page>);
    await screen.findByRole('dialog');
    for (const name of ['Create a project', 'Find anything', 'You are all set']) {
      expect(dialog()).toHaveAccessibleName(name);
      expect(optOut()).not.toBeChecked();
      if (name !== 'You are all set') fireEvent.click(button('Next'));
    }
    first.unmount();
    localStorage.clear();
    // A record written before completedAt existed: the completion's finishedAt counts.
    seed({ firstShownAt: T0 - HOUR, outcome: 'completed', finishedAt: T0 - HOUR });
    render(<Page><Onboarding steps={STEPS} open reducedMotion storageKey="tour" remind={REMIND} /></Page>);
    await screen.findByRole('dialog');
    expect(optOut()).toBeInTheDocument();
  });

  it('writes dismissedAt when checked and takes it away when unchecked, leaving onFinish alone', async () => {
    completedBefore();
    const onFinish = vi.fn<(finish: OnboardingFinish) => void>();
    render(<Page><Onboarding steps={STEPS} defaultOpen reducedMotion storageKey="tour" remind={REMIND} onFinish={onFinish} /></Page>);
    await screen.findByRole('dialog');
    vi.setSystemTime(T0 + 1000);
    fireEvent.click(optOut()!);
    expect(optOut()).toBeChecked();
    expect(stored()?.dismissedAt).toBe(T0 + 1000);
    // The press does not move the step.
    expect(dialog()).toHaveAccessibleName('Create a project');
    fireEvent.click(optOut()!);
    expect(optOut()).not.toBeChecked();
    expect(stored()).not.toHaveProperty('dismissedAt');
    fireEvent.click(optOut()!);
    fireEvent.click(button('Skip'));
    expect(onFinish).toHaveBeenCalledWith({ reason: 'skipped', step: 'create' });
    expect(stored()).toMatchObject({ outcome: 'skipped', dismissedAt: T0 + 1000, completedAt: T0 - 7 * HOUR });
  });

  it('stops the reminders: after checking it and Skip, a mount every later stays closed', async () => {
    completedBefore();
    const first = render(<Page><Onboarding steps={STEPS} defaultOpen reducedMotion storageKey="tour" remind={REMIND} /></Page>);
    await screen.findByRole('dialog');
    fireEvent.click(optOut()!);
    fireEvent.click(button('Skip'));
    await closed();
    first.unmount();
    vi.setSystemTime(T0 + 7 * HOUR);
    render(<Page><Onboarding steps={STEPS} defaultOpen reducedMotion storageKey="tour" remind={REMIND} /></Page>);
    await settled();
    expect(layer()).toBeNull();
  });

  it('comes checked when the person already asked and the tour is opened on purpose', async () => {
    completedBefore();
    seed({ ...stored(), dismissedAt: T0 - HOUR });
    render(<Page><Onboarding steps={STEPS} open reducedMotion storageKey="tour" remind={REMIND} /></Page>);
    await screen.findByRole('dialog');
    expect(optOut()).toBeChecked();
  });

  it('comes first in the Tab round, toggles with Space, steps with the arrows and closes with Esc', async () => {
    completedBefore();
    const onFinish = vi.fn<(finish: OnboardingFinish) => void>();
    render(<Page><Onboarding steps={STEPS} defaultOpen defaultStep="search" reducedMotion storageKey="tour" remind={REMIND} onFinish={onFinish} /></Page>);
    await screen.findByRole('dialog', { name: 'Find anything' });
    const box = optOut()!;
    const search = screen.getByRole('button', { name: 'Search' });
    for (const element of [box, button('Skip'), button('Back'), button('Next'), search, box]) {
      expect(key('Tab')).toBe(false);
      expect(element).toHaveFocus();
    }
    // Space is the checkbox's own: the tour leaves it (jsdom does not turn the key into a click, browsers do).
    expect(key(' ')).toBe(true);
    fireEvent.click(box);
    expect(box).toBeChecked();
    expect(box).toHaveFocus();
    expect(key('ArrowLeft')).toBe(false);
    expect(dialog()).toHaveAccessibleName('Create a project');
    expect(key('ArrowRight')).toBe(false);
    expect(dialog()).toHaveAccessibleName('Find anything');
    expect(optOut()).toBeChecked();
    expect(optOut()).toHaveFocus();
    key('Escape');
    expect(onFinish).toHaveBeenCalledWith({ reason: 'skipped', step: 'search' });
  });

  it('takes its name from labels', async () => {
    completedBefore();
    render(<Page><Onboarding steps={STEPS} open reducedMotion storageKey="tour" remind={REMIND} labels={{ dontShowAgain: 'Nicht mehr zeigen' }} /></Page>);
    await screen.findByRole('dialog');
    expect(within(dialog()).getByRole('checkbox', { name: 'Nicht mehr zeigen' })).toBeInTheDocument();
    expect(within(dialog()).getAllByRole('checkbox')).toHaveLength(1);
  });
});

describe('Onboarding without its surface', () => {
  it('closes a tour whose steps go away while a before runs: the signal aborts and the wait ends', async () => {
    const before = vi.fn((_: { signal: AbortSignal }) => new Promise<void>(() => {}));
    const onWaitChange = vi.fn<(wait: OnboardingWait | null) => void>();
    const steps: OnboardingStep[] = [{ id: 'slow', title: 'Slow', before }];
    const { rerender } = render(<Onboarding steps={steps} defaultOpen onWaitChange={onWaitChange} />);
    await waitFor(() => expect(before).toHaveBeenCalledTimes(1));
    const { signal } = before.mock.calls[0]![0];
    await waitFor(() => expect(onWaitChange).toHaveBeenLastCalledWith({ step: 'slow', for: 'before' }));
    rerender(<Onboarding steps={[]} defaultOpen onWaitChange={onWaitChange} />);
    await act(async () => {});
    expect(signal.aborted).toBe(true);
    expect(onWaitChange).toHaveBeenLastCalledWith(null);
  });
});
