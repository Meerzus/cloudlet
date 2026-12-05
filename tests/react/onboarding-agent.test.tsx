import { createAgent, type Agent, type AgentChange } from '@cloudlet/agent';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { StrictMode, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Onboarding, type OnboardingFinish, type OnboardingProps, type OnboardingStep } from '@/components/ui/onboarding/onboarding';
import { ONBOARDING_VERBS, useOnboardingAgent, type OnboardingAgentOptions, type OnboardingEntryRemind, type OnboardingEntryWaiting } from '@/components/ui/onboarding/onboarding-agent';
import { verbsOf } from '../../packages/agent/src/verbs.js';

const STEPS: readonly OnboardingStep[] = [
  { id: 'create', target: '#create', title: 'Create a project', body: 'Start here.' },
  { id: 'search', target: '#search', title: 'Find anything', body: 'Search across projects.' },
  { id: 'invite', target: '#invite', title: 'Invite your team', advanceOn: 'click', requireAction: true },
  { id: 'done', title: 'You are all set' },
];

function Page({ children }: { children: React.ReactNode }) {
  return (
    <>
      <button id="create" type="button">New project</button>
      <button id="search" type="button">Search</button>
      <button id="invite" type="button">Invite</button>
      {children}
    </>
  );
}

/** An uncontrolled tour through the hook. */
function Tour({ agent, options, ...props }: Partial<OnboardingProps> & { agent: Agent | null; options?: OnboardingAgentOptions }) {
  return <Page><Onboarding {...useOnboardingAgent(agent, { steps: STEPS, reducedMotion: true, ...props }, options)} /></Page>;
}

/** A controlled owner: `acceptOpen` and `acceptStep` decide what the app does with what the tour hands it. */
function Controlled({ agent, acceptOpen = (open) => open, acceptStep = (id) => id, onFinish }: {
  agent: Agent;
  acceptOpen?: (open: boolean) => boolean | null;
  acceptStep?: (id: string) => string | null;
  onFinish?: (finish: OnboardingFinish) => void;
}) {
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState('create');
  const tour = useOnboardingAgent(agent, {
    steps: STEPS, reducedMotion: true, open, step, ...(onFinish ? { onFinish } : {}),
    onOpenChange: (next: boolean) => { const taken = acceptOpen(next); if (taken !== null) setOpen(taken); },
    onStepChange: (id: string) => { const taken = acceptStep(id); if (taken !== null) setStep(taken); },
  });
  return (
    <Page>
      <Onboarding {...tour} />
      <output data-testid="state">{`${open} ${step}`}</output>
      <button type="button" onClick={() => setOpen(true)}>App opens</button>
      <button type="button" onClick={() => setStep('search')}>App moves</button>
      <button type="button" onClick={() => setOpen(false)}>App closes</button>
    </Page>
  );
}

const dialog = () => screen.getByRole('dialog');
const pillButton = (name: string) => within(dialog()).getByRole('button', { name });
const run = (agent: Agent, action: string, args: unknown[] = [], ref = 'onboarding') => act(() => agent.act({ steps: [{ ref, action, args }] }));
const errorOf = async (agent: Agent, action: string, args: unknown[] = []) => {
  const result = await run(agent, action, args);
  return result.ok ? undefined : result.error.message;
};
const entry = (agent: Agent) => agent.snapshot()[0];
/** A step with `advanceOn` moves on in a task of its own, once the event has reached every listener. */
const passed = () => act(async () => {
  if (vi.isFakeTimers()) vi.advanceTimersByTime(0);
  else await new Promise((resolve) => setTimeout(resolve, 0));
});
const recorder = (agent: Agent) => {
  const changes: AgentChange[] = [];
  agent.subscribe((delivered) => { changes.push(...delivered); });
  return changes;
};
const change = (key: 'open' | 'step', value: boolean | string | null, previous: boolean | string | null, source: AgentChange['source'], reason?: string) => ({
  ref: 'onboarding', component: 'onboarding', label: 'Tour', key, value, previous, source, ...(reason ? { reason } : {}),
});

afterEach(() => { localStorage.clear(); });

describe('useOnboardingAgent', () => {
  it('puts the tour in the snapshot with every step as a map of the app', () => {
    const agent = createAgent();
    render(<Tour agent={agent} />);
    expect(agent.snapshot()).toEqual([{
      ref: 'onboarding', component: 'onboarding', actions: ['start'], label: 'Tour', open: false, step: null,
      steps: [
        { id: 'create', title: 'Create a project', body: 'Start here.', waitsForPerson: false },
        { id: 'search', title: 'Find anything', body: 'Search across projects.', waitsForPerson: false },
        { id: 'invite', title: 'Invite your team', body: null, waitsForPerson: true },
        { id: 'done', title: 'You are all set', body: null, waitsForPerson: false },
      ],
      remind: null,
      waiting: null,
    }]);
    expect(Object.isFrozen(entry(agent))).toBe(true);
    expect(Object.isFrozen(entry(agent)?.steps)).toBe(true);
  });

  it('takes a name and a label', () => {
    const agent = createAgent();
    render(<Tour agent={agent} options={{ name: 'welcome', label: 'Welcome tour' }} />);
    expect(entry(agent)).toMatchObject({ ref: 'welcome', label: 'Welcome tour' });
  });

  it('starts the tour, goes next, back and to a step, and closes it as skipped', async () => {
    const agent = createAgent();
    const onFinish = vi.fn();
    render(<Tour agent={agent} onFinish={onFinish} />);
    expect(await run(agent, 'start')).toEqual({ ok: true, steps: [{ step: 0, ref: 'onboarding', result: { open: true, step: 'create' } }] });
    expect(await screen.findByRole('dialog', { name: 'Create a project' })).toBeInTheDocument();
    expect(entry(agent)).toMatchObject({ open: true, step: 'create', actions: ['next', 'go', 'close'] });

    expect((await run(agent, 'next')).ok).toBe(true);
    expect(dialog()).toHaveAccessibleName('Find anything');
    expect(entry(agent)).toMatchObject({ step: 'search', actions: ['next', 'back', 'go', 'close'] });
    expect((await run(agent, 'back')).ok).toBe(true);
    expect(dialog()).toHaveAccessibleName('Create a project');
    expect(await run(agent, 'go', ['invite'])).toMatchObject({ ok: true, steps: [{ result: { open: true, step: 'invite' } }] });
    expect(dialog()).toHaveAccessibleName('Invite your team');
    // Waiting for the person: no next.
    expect(entry(agent)?.actions).toEqual(['back', 'go', 'close']);

    expect(await run(agent, 'close')).toMatchObject({ ok: true, steps: [{ result: { open: false, step: null } }] });
    expect(onFinish).toHaveBeenCalledExactlyOnceWith({ reason: 'skipped', step: 'invite' });
    expect(entry(agent)).toMatchObject({ open: false, step: null, actions: ['start'] });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('starts at a given step and finishes the last step as completed', async () => {
    const agent = createAgent();
    const onFinish = vi.fn();
    const onOpenChange = vi.fn();
    render(<Tour agent={agent} steps={STEPS.filter((item) => !item.requireAction)} onFinish={onFinish} onOpenChange={onOpenChange} storageKey="tour" />);
    expect((await run(agent, 'start', ['done'])).ok).toBe(true);
    expect(onOpenChange).toHaveBeenCalledWith(true);
    expect(await screen.findByRole('dialog', { name: 'You are all set' })).toBeInTheDocument();
    expect(await run(agent, 'next')).toMatchObject({ ok: true, steps: [{ result: { open: false, step: null } }] });
    expect(onFinish).toHaveBeenCalledExactlyOnceWith({ reason: 'completed', step: 'done' });
    expect(onOpenChange).toHaveBeenLastCalledWith(false);
    // The tour's memory heard it, as it hears Done.
    expect(JSON.parse(localStorage.getItem('tour') ?? 'null')).toMatchObject({ version: 1, outcome: 'completed' });
  });

  it('leaves the way Done and Skip do: a completed tour opens past the screen, a closed one folds', async () => {
    const steps = STEPS.filter((item) => !item.requireAction);
    const dim = () => document.querySelector('.onboarding-dim')?.getAttribute('d') ?? '';
    const closing = () => document.querySelector<HTMLElement>('.onboarding')?.dataset.state;
    // The person's Done, for comparison.
    const person = render(<Page><Onboarding steps={steps} defaultOpen defaultStep="done" reducedMotion /></Page>);
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Done' }));
    const done = dim();
    person.unmount();

    const agent = createAgent();
    render(<Tour agent={agent} steps={steps} />);
    expect((await run(agent, 'start', ['done'])).ok).toBe(true);
    await screen.findByRole('dialog');
    expect((await run(agent, 'next')).ok).toBe(true);
    expect(closing()).toBe('closing');
    expect(dim()).toBe(done);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    // Opened again, a close by the agent folds the tour like Skip.
    expect((await run(agent, 'start', ['done'])).ok).toBe(true);
    await screen.findByRole('dialog');
    expect((await run(agent, 'close')).ok).toBe(true);
    expect(closing()).toBe('closing');
    expect(dim()).not.toBe(done);
  });

  it('does not step past a step that waits for the person', async () => {
    const agent = createAgent();
    render(<Tour agent={agent} />);
    expect(await errorOf(agent, 'start', ['done'])).toBe(
      '"start" to step "done" would move past step "invite" of "Tour", which waits for the person to act on what it points at. Show "invite" and let them do it.',
    );
    expect(entry(agent)?.open).toBe(false);
    expect((await run(agent, 'start', ['invite'])).ok).toBe(true);
    expect(await errorOf(agent, 'next')).toBe(
      'Step "invite" of "Tour" waits for the person to act on what it points at; the tour goes on when they do. Wait for them, go back, or close the tour.',
    );
    expect(await errorOf(agent, 'go', ['done'])).toMatch(/^"go" to step "done" would move past step "invite"/);
    expect(entry(agent)?.step).toBe('invite');
    // Going back over it is fine, and so is going forward up to it.
    expect((await run(agent, 'go', ['create'])).ok).toBe(true);
    expect(await errorOf(agent, 'go', ['done'])).toMatch(/would move past step "invite"/);
    expect((await run(agent, 'go', ['invite'])).ok).toBe(true);

    // The person presses the target: the tour goes on, and the agent may continue.
    fireEvent.click(screen.getByRole('button', { name: 'Invite' }));
    await passed();
    expect(entry(agent)?.step).toBe('done');
    expect((await run(agent, 'next')).ok).toBe(true);
  });

  it('lets an agent past a step with advanceOn alone, which also goes on by Next', async () => {
    const agent = createAgent();
    const steps: OnboardingStep[] = [STEPS[0]!, { id: 'press', target: '#search', title: 'Press Search', advanceOn: 'click' }, STEPS[3]!];
    render(<Tour agent={agent} steps={steps} />);
    expect((entry(agent)?.steps as unknown[] | undefined)?.[1]).toMatchObject({ id: 'press', waitsForPerson: false });
    expect((await run(agent, 'start', ['done'])).ok).toBe(true);
    expect((await run(agent, 'go', ['press'])).ok).toBe(true);
    expect(entry(agent)?.actions).toContain('next');
    expect((await run(agent, 'next')).ok).toBe(true);
    expect(entry(agent)?.step).toBe('done');
  });

  it('counts a step that requires the action, by a press without advanceOn, as waiting for the person', async () => {
    const agent = createAgent();
    const steps: OnboardingStep[] = [STEPS[0]!, { id: 'press', target: '#search', title: 'Press Search', requireAction: true }, STEPS[3]!];
    render(<Tour agent={agent} steps={steps} />);
    expect((entry(agent)?.steps as unknown[] | undefined)?.[1]).toMatchObject({ id: 'press', waitsForPerson: true });
    expect((await run(agent, 'start', ['press'])).ok).toBe(true);
    expect(await errorOf(agent, 'next')).toMatch(/waits for the person/);
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    await passed();
    expect(entry(agent)?.step).toBe('done');
  });

  it('counts a step that goes on by an event on its target as waiting for the person', async () => {
    const agent = createAgent();
    const steps: OnboardingStep[] = [STEPS[0]!, { id: 'typed', target: '#search', title: 'Type a query', advanceOn: { event: 'input', when: () => true }, requireAction: true }, STEPS[3]!];
    render(<Tour agent={agent} steps={steps} />);
    expect((entry(agent)?.steps as unknown[] | undefined)?.[1]).toMatchObject({ id: 'typed', waitsForPerson: true });
    expect((await run(agent, 'start', ['typed'])).ok).toBe(true);
    expect(await errorOf(agent, 'next')).toMatch(/waits for the person/);
    expect(entry(agent)?.step).toBe('typed');
  });

  it('names the steps there are when the id is unknown', async () => {
    const agent = createAgent();
    render(<Tour agent={agent} />);
    expect(await errorOf(agent, 'start', ['settings'])).toBe('There is no step "settings" in "Tour". Its steps: "create", "search", "invite", "done".');
    await run(agent, 'start');
    expect(await errorOf(agent, 'go', ['settings'])).toBe('There is no step "settings" in "Tour". Its steps: "create", "search", "invite", "done".');
    expect(await errorOf(agent, 'go', [])).toBe('"go" on "onboarding" takes the id of a step.');
    expect(await errorOf(agent, 'go', [2])).toBe('"go" on "onboarding" takes the id of a step.');
    expect(await errorOf(agent, 'next', ['search'])).toBe('"next" on "onboarding" takes nothing.');
  });

  it('refuses steps that do not fit the state: closed, already open, no step before the first', async () => {
    const agent = createAgent();
    render(<Tour agent={agent} />);
    for (const action of ['next', 'back', 'close']) expect(await errorOf(agent, action)).toBe('"Tour" is closed. Open it with "start" first.');
    expect(await errorOf(agent, 'go', ['search'])).toBe('"Tour" is closed. Open it with "start" first.');
    await run(agent, 'start');
    expect(await errorOf(agent, 'start')).toBe('"Tour" is already open at step "create". Use "go" to show another step.');
    expect(await errorOf(agent, 'back')).toBe('"Tour" is at its first step, "create": there is no step before it.');
    expect(await errorOf(agent, 'jump')).toBe('"jump" is not available on "onboarding" now. Available: next, go, close.');
  });

  it('answers go to the current step as done without a change', async () => {
    const agent = createAgent();
    const onStepChange = vi.fn();
    render(<Tour agent={agent} onStepChange={onStepChange} />);
    await run(agent, 'start');
    const changes = recorder(agent);
    expect(await run(agent, 'go', ['create'])).toMatchObject({ ok: true, steps: [{ result: { open: true, step: 'create' } }] });
    expect(onStepChange).not.toHaveBeenCalled();
    expect(changes).toEqual([]);
  });

  it('refuses a tour without steps', async () => {
    const agent = createAgent();
    render(<Tour agent={agent} steps={[]} />);
    expect(await errorOf(agent, 'start')).toBe('"Tour" has no steps.');
  });

  it('reports who changed the tour: a person, an agent, the app', async () => {
    const agent = createAgent();
    render(<Controlled agent={agent} />);
    const changes = recorder(agent);

    fireEvent.click(screen.getByRole('button', { name: 'App opens' }));
    expect(changes.splice(0)).toEqual([change('open', true, false, 'app'), change('step', 'create', null, 'app')]);
    await screen.findByRole('dialog');

    fireEvent.click(pillButton('Next'));
    expect(changes.splice(0)).toEqual([change('step', 'search', 'create', 'user')]);

    await run(agent, 'next');
    expect(changes.splice(0)).toEqual([change('step', 'invite', 'search', 'agent')]);

    fireEvent.click(screen.getByRole('button', { name: 'App moves' }));
    expect(changes.splice(0)).toEqual([change('step', 'search', 'invite', 'app')]);

    fireEvent.click(pillButton('Skip'));
    expect(changes.splice(0)).toEqual([change('open', false, true, 'user', 'skipped'), change('step', null, 'search', 'user')]);

    await run(agent, 'start', ['create']);
    expect(changes.splice(0)).toEqual([change('open', true, false, 'agent'), change('step', 'create', null, 'agent')]);
    await run(agent, 'close');
    expect(changes.splice(0)).toEqual([change('open', false, true, 'agent', 'skipped'), change('step', null, 'create', 'agent')]);

    // The app closing the tour itself carries no reason.
    fireEvent.click(screen.getByRole('button', { name: 'App opens' }));
    changes.length = 0;
    fireEvent.click(screen.getByRole('button', { name: 'App closes' }));
    expect(changes.splice(0)).toEqual([change('open', false, true, 'app'), change('step', null, 'create', 'app')]);
  });

  it('reports a person finishing the last step as completed', async () => {
    const agent = createAgent();
    render(<Tour agent={agent} defaultOpen defaultStep="done" />);
    await screen.findByRole('dialog');
    const changes = recorder(agent);
    fireEvent.click(pillButton('Done'));
    expect(changes).toEqual([change('open', false, true, 'user', 'completed'), change('step', null, 'done', 'user')]);
  });

  it('reports an app that did not take a step, and what the app showed instead', async () => {
    const agent = createAgent();
    const onFinish = vi.fn();
    const { unmount } = render(<Controlled agent={agent} acceptOpen={() => null} acceptStep={() => null} onFinish={onFinish} />);
    expect(await errorOf(agent, 'start')).toBe('The app did not open "Tour": it is still closed.');
    unmount();

    render(<Controlled agent={agent} acceptOpen={(open) => (open ? true : null)} acceptStep={(id) => (id === 'invite' ? 'done' : null)} onFinish={onFinish} />);
    await run(agent, 'start');
    expect(await errorOf(agent, 'next')).toBe('The app did not show step "search" of "Tour": it still shows step "create".');
    // Another step than asked: done, with where the tour stands.
    expect(await run(agent, 'go', ['invite'])).toMatchObject({ ok: true, steps: [{ result: { open: true, step: 'done' } }] });
    expect(await errorOf(agent, 'close')).toBe('The app did not close "Tour": it still shows step "done".');
    // As with the person's Skip, the app heard the finish before it kept the tour open.
    expect(onFinish).toHaveBeenCalledWith({ reason: 'skipped', step: 'done' });
  });

  it('holds an uncontrolled tour: starts over when it opens again and keeps the step it closed on while it closes', async () => {
    const agent = createAgent();
    render(<Tour agent={agent} defaultStep="search" />);
    await run(agent, 'start');
    expect(entry(agent)?.step).toBe('search');
    await run(agent, 'go', ['invite']);
    await run(agent, 'close');
    // The closing pill keeps its text.
    expect(screen.getByRole('dialog', { hidden: true })).toHaveAccessibleName('Invite your team');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(await run(agent, 'start')).toMatchObject({ ok: true, steps: [{ result: { open: true, step: 'search' } }] });
    expect(await screen.findByRole('dialog', { name: 'Find anything' })).toBeInTheDocument();
    await run(agent, 'close');
    expect((await run(agent, 'start', ['create'])).ok).toBe(true);
    expect(entry(agent)?.step).toBe('create');
  });

  it('keeps the storageKey rule of an uncontrolled defaultOpen tour; start still opens it', async () => {
    localStorage.setItem('tour', JSON.stringify({ version: 1, firstShownAt: 1, outcome: 'skipped', finishedAt: 2 }));
    const agent = createAgent();
    render(<Tour agent={agent} defaultOpen storageKey="tour" />);
    expect(entry(agent)?.open).toBe(false);
    await act(async () => {});
    expect(screen.queryByRole('dialog')).toBeNull();
    expect((await run(agent, 'start')).ok).toBe(true);
    expect(await screen.findByRole('dialog', { name: 'Create a project' })).toBeInTheDocument();
  });

  it('returns the props as they are without an agent', () => {
    const props: OnboardingProps = { steps: STEPS, defaultOpen: true, onOpenChange: () => {} };
    let returned: OnboardingProps | undefined;
    function Probe() {
      returned = useOnboardingAgent(null, props);
      return null;
    }
    render(<Probe />);
    expect(returned).toBe(props);
  });

  it('answers done and gone when the app unmounts the tour in answer to a step', async () => {
    const agent = createAgent();
    function Owner() {
      const [shown, setShown] = useState(true);
      return shown ? <Tour agent={agent} onOpenChange={(open) => { if (open) setShown(false); }} /> : null;
    }
    render(<Owner />);
    expect(await run(agent, 'start')).toEqual({ ok: true, steps: [{ step: 0, ref: 'onboarding', gone: true }] });
    expect(agent.snapshot()).toEqual([]);
  });

  it('connects once under StrictMode, steps and reports as usual, and leaves on unmount', async () => {
    const agent = createAgent();
    const { unmount } = render(<StrictMode><Tour agent={agent} /></StrictMode>);
    expect(agent.snapshot()).toHaveLength(1);
    const changes = recorder(agent);
    expect((await run(agent, 'start')).ok).toBe(true);
    expect(await screen.findByRole('dialog', { name: 'Create a project' })).toBeInTheDocument();
    fireEvent.click(pillButton('Next'));
    expect(changes).toEqual([change('open', true, false, 'agent'), change('step', 'create', null, 'agent'), change('step', 'search', 'create', 'user')]);
    unmount();
    expect(agent.snapshot()).toEqual([]);
    expect(verbsOf(agent)).toEqual({});
  });

  it('describes all five verbs and every verb the snapshot lists', async () => {
    expect(Object.keys(ONBOARDING_VERBS)).toEqual(['onboarding']);
    const verbs = ONBOARDING_VERBS.onboarding!;
    expect(Object.keys(verbs)).toEqual(['start', 'next', 'back', 'go', 'close']);
    expect(verbs.start).toMatch(/^args \[\] or \[id\]/);
    expect(verbs.go).toMatch(/^args \[id\]/);
    expect(Object.isFrozen(verbs)).toBe(true);

    const agent = createAgent();
    render(<Tour agent={agent} />);
    expect(verbsOf(agent)).toEqual(ONBOARDING_VERBS);
    const described = verbsOf(agent);
    const expectDescribed = () => {
      for (const record of agent.snapshot()) for (const verb of record.actions) expect(described[record.component]?.[verb]).toEqual(expect.any(String));
    };
    expectDescribed();
    await run(agent, 'start', ['search']);
    expectDescribed();
  });
});

describe('useOnboardingAgent with remind', () => {
  const HOUR = 3_600_000;
  const DAY = 24 * HOUR;
  const T0 = Date.UTC(2026, 10, 29, 9);
  const REMIND = { every: '6h', for: '7d' } as const;
  const at = (time: number) => new Date(time).toISOString();
  const remindOf = (agent: Agent) => entry(agent)?.remind as OnboardingEntryRemind | null | undefined;
  let visibility: DocumentVisibilityState = 'visible';
  const stored = () => JSON.parse(localStorage.getItem('tour') ?? 'null') as Record<string, unknown> | null;
  const seed = (record: Record<string, unknown>) => localStorage.setItem('tour', JSON.stringify({ version: 1, ...record }));
  /** The person leaves the tab and comes back at `time`. */
  const comeBack = (time: number) => {
    act(() => {
      visibility = 'hidden';
      document.dispatchEvent(new Event('visibilitychange'));
    });
    vi.setSystemTime(time);
    act(() => {
      visibility = 'visible';
      document.dispatchEvent(new Event('visibilitychange'));
    });
  };
  const settled = () => act(async () => {});
  const closed = () => waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  const optOut = () => within(dialog()).queryByRole('checkbox', { name: "Don't show again" });
  const RemindTour = ({ agent, ...props }: Partial<OnboardingProps> & { agent: Agent }) => <Tour agent={agent} defaultOpen storageKey="tour" remind={REMIND} {...props} />;

  beforeEach(() => {
    // Only the clock is faked: the tour's own timers and Testing Library's waits run as usual.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(T0);
    visibility = 'visible';
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });
  });
  afterEach(() => {
    vi.useRealTimers();
    Reflect.deleteProperty(document, 'visibilityState');
  });

  it('has no remind without remind or without storageKey', () => {
    const agent = createAgent();
    const { unmount } = render(<Tour agent={agent} defaultOpen storageKey="tour" />);
    expect(entry(agent)?.remind).toBeNull();
    unmount();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    render(<Tour agent={agent} remind={REMIND} />);
    expect(entry(agent)?.remind).toBeNull();
    warn.mockRestore();
  });

  it('opens at mount when a reminder is due, from system, and says when it shows next', async () => {
    const agent = createAgent();
    const onOpenChange = vi.fn<(open: boolean) => void>();
    const changes: AgentChange[] = [];
    const unsubscribe = agent.subscribe((delivered) => { changes.push(...delivered); });
    render(<RemindTour agent={agent} onOpenChange={onOpenChange} />);
    expect(await screen.findByRole('dialog', { name: 'Create a project' })).toBeInTheDocument();
    expect(changes).toEqual([change('open', true, false, 'system'), change('step', 'create', null, 'system')]);
    expect(onOpenChange).not.toHaveBeenCalled();
    await waitFor(() => expect(stored()).toEqual({ version: 1, firstShownAt: T0, lastShownAt: T0 }));
    expect(entry(agent)?.remind).toEqual({ nextAt: at(T0 + 6 * HOUR), endsAt: at(T0 + 7 * DAY), dismissed: false });
    expect(Object.isFrozen(entry(agent)?.remind)).toBe(true);
    // Read again only when the record changes.
    expect(agent.snapshot()[0]).toBe(entry(agent));
    unsubscribe();
  });

  it('says the next show before the tour has ever shown, and keeps that time while nothing changes', async () => {
    const agent = createAgent();
    render(<RemindTour agent={agent} defaultOpen={false} />);
    expect(entry(agent)?.remind).toEqual({ nextAt: at(T0), endsAt: null, dismissed: false });
    vi.setSystemTime(T0 + HOUR);
    expect(remindOf(agent)?.nextAt).toBe(at(T0));
    await settled();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('puts an agent\'s close off until every has passed: a return before it stays closed, after it opens from system', async () => {
    const agent = createAgent();
    const onOpenChange = vi.fn<(open: boolean) => void>();
    render(<RemindTour agent={agent} onOpenChange={onOpenChange} />);
    await screen.findByRole('dialog');
    await run(agent, 'next');
    await run(agent, 'close');
    await closed();
    expect(stored()).toMatchObject({ outcome: 'skipped', lastShownAt: T0 });
    expect(stored()?.dismissedAt).toBeUndefined();
    expect(entry(agent)?.remind).toEqual({ nextAt: at(T0 + 6 * HOUR), endsAt: at(T0 + 7 * DAY), dismissed: false });
    const changes = recorder(agent);
    comeBack(T0 + 2 * HOUR);
    await settled();
    expect(screen.queryByRole('dialog')).toBeNull();
    comeBack(T0 + 6 * HOUR);
    expect(await screen.findByRole('dialog', { name: 'Create a project' })).toBeInTheDocument();
    expect(changes).toEqual([change('open', true, false, 'system'), change('step', 'create', null, 'system')]);
    expect(onOpenChange).toHaveBeenLastCalledWith(true);
    await waitFor(() => expect(stored()?.lastShownAt).toBe(T0 + 6 * HOUR));
    expect(remindOf(agent)?.nextAt).toBe(at(T0 + 12 * HOUR));
  });

  it('marks a completion by the agent\'s next on the last step, so the next show offers Don\'t show again', async () => {
    const agent = createAgent();
    render(<RemindTour agent={agent} steps={STEPS.filter((item) => !item.requireAction)} />);
    await screen.findByRole('dialog');
    expect(optOut()).toBeNull();
    expect((await run(agent, 'go', ['done'])).ok).toBe(true);
    expect(await run(agent, 'next')).toMatchObject({ ok: true, steps: [{ result: { open: false, step: null } }] });
    await closed();
    expect(stored()).toMatchObject({ outcome: 'completed', completedAt: T0 });
    comeBack(T0 + 6 * HOUR);
    await screen.findByRole('dialog', { name: 'Create a project' });
    expect(optOut()).not.toBeNull();
  });

  it('shows the person\'s Don\'t show again in the next snapshot; no reminder after it', async () => {
    seed({ firstShownAt: T0 - 7 * HOUR, lastShownAt: T0 - 7 * HOUR, outcome: 'completed', finishedAt: T0 - 7 * HOUR, completedAt: T0 - 7 * HOUR });
    const agent = createAgent();
    render(<RemindTour agent={agent} />);
    await screen.findByRole('dialog');
    await waitFor(() => expect(entry(agent)?.remind).toEqual({ nextAt: at(T0 + 6 * HOUR), endsAt: at(T0 - 7 * HOUR + 7 * DAY), dismissed: false }));
    fireEvent.click(optOut()!);
    expect(entry(agent)?.remind).toEqual({ nextAt: null, endsAt: at(T0 - 7 * HOUR + 7 * DAY), dismissed: true });
    await run(agent, 'close');
    await closed();
    comeBack(T0 + 7 * HOUR);
    await settled();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(remindOf(agent)?.dismissed).toBe(true);
  });

  it('has no next show once the reminders have ended', async () => {
    seed({ firstShownAt: T0 - 7 * DAY, lastShownAt: T0 - DAY, outcome: 'skipped', finishedAt: T0 - DAY });
    const agent = createAgent();
    render(<RemindTour agent={agent} />);
    await settled();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(entry(agent)?.remind).toEqual({ nextAt: null, endsAt: at(T0), dismissed: false });
    // start still opens it, as after Skip without remind.
    expect((await run(agent, 'start')).ok).toBe(true);
  });

  it('drops the next show when the reminders end while the person is away, read on their return', async () => {
    seed({ firstShownAt: T0 - 6 * DAY, lastShownAt: T0 - HOUR, outcome: 'skipped', finishedAt: T0 - HOUR });
    const agent = createAgent();
    render(<RemindTour agent={agent} />);
    await settled();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(remindOf(agent)?.nextAt).toBe(at(T0 + 5 * HOUR));
    comeBack(T0 + 2 * DAY);
    await settled();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(entry(agent)?.remind).toEqual({ nextAt: null, endsAt: at(T0 + DAY), dismissed: false });
  });

  it('reads reminders that end past the latest date a Date holds as that date, without throwing', async () => {
    seed({ firstShownAt: T0, lastShownAt: T0, outcome: 'skipped', finishedAt: T0 });
    const agent = createAgent();
    render(<RemindTour agent={agent} remind={{ every: '6h', for: 1e16 }} />);
    await settled();
    expect(remindOf(agent)).toEqual({ nextAt: at(T0 + 6 * HOUR), endsAt: '+275760-09-13T00:00:00.000Z', dismissed: false });
  });

  it('leaves the reminders to the tour without an agent: onOpenChange(true) comes once', async () => {
    const onOpenChange = vi.fn<(open: boolean) => void>();
    render(<Tour agent={null} defaultOpen storageKey="tour" remind={REMIND} onOpenChange={onOpenChange} />);
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Skip' }));
    await closed();
    comeBack(T0 + 6 * HOUR);
    expect(await screen.findByRole('dialog', { name: 'Create a project' })).toBeInTheDocument();
    expect(onOpenChange.mock.calls).toEqual([[false], [true]]);
  });

  it('leaves a controlled tour to the app: no reminder opens it', async () => {
    const agent = createAgent();
    function App() {
      const [open, setOpen] = useState(false);
      return <Page><Onboarding {...useOnboardingAgent(agent, { steps: STEPS, reducedMotion: true, open, onOpenChange: setOpen, defaultOpen: true, storageKey: 'tour', remind: REMIND })} /></Page>;
    }
    render(<App />);
    await settled();
    comeBack(T0 + 6 * HOUR);
    await settled();
    expect(screen.queryByRole('dialog')).toBeNull();
    // Never shown: the time it was first read stands.
    expect(entry(agent)?.remind).toEqual({ nextAt: at(T0), endsAt: null, dismissed: false });
  });
});

describe('useOnboardingAgent with steps that wait', () => {
  /** A page whose `#later` button the test puts in place when it likes. */
  function LaterPage({ agent, later = false, ...props }: Partial<OnboardingProps> & { agent: Agent; later?: boolean }) {
    return (
      <>
        <button id="create" type="button">New project</button>
        {later ? <button id="later" type="button">Later</button> : null}
        <Onboarding {...useOnboardingAgent(agent, { steps: STEPS, reducedMotion: true, ...props })} />
      </>
    );
  }
  const settle = async (ms = 20) => {
    await act(async () => {});
    act(() => vi.advanceTimersByTime(ms));
  };
  const waitingOf = (agent: Agent) => entry(agent)?.waiting as OnboardingEntryWaiting | null | undefined;
  const stepsOf = (agent: Agent) => entry(agent)?.steps as { id: string; waitsForPerson: boolean }[] | undefined;
  let warn: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame'] });
    warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => {
    warn.mockRestore();
    vi.useRealTimers();
  });

  it('names an { id } or { testId } target it waits for, with the tour\'s testIdAttribute', async () => {
    const agent = createAgent();
    const steps: OnboardingStep[] = [STEPS[0]!, { id: 'by-id', target: { id: 'later' }, title: 'By id' }, { id: 'by-test-id', target: { testId: 'later' }, title: 'By test id' }];
    render(<LaterPage agent={agent} steps={steps} testIdAttribute="data-cy" />);
    expect((await run(agent, 'start', ['by-id'])).ok).toBe(true);
    await settle();
    expect(waitingOf(agent)).toEqual({ step: 'by-id', for: 'target', target: 'id "later"' });
    expect((await run(agent, 'go', ['by-test-id'])).ok).toBe(true);
    await settle();
    expect(waitingOf(agent)).toEqual({ step: 'by-test-id', for: 'target', target: 'test id "later" ([data-cy])' });
  });

  it('says the current step is waiting for its target until it appears, and refuses next meanwhile', async () => {
    const agent = createAgent();
    const changes = recorder(agent);
    const onWaitChange = vi.fn();
    const steps: OnboardingStep[] = [STEPS[0]!, { id: 'later', target: '#later', title: 'Later' }, STEPS[3]!];
    const { rerender } = render(<LaterPage agent={agent} steps={steps} onWaitChange={onWaitChange} />);
    expect(waitingOf(agent)).toBeNull();
    expect((await run(agent, 'start', ['later'])).ok).toBe(true);
    await settle();
    expect(waitingOf(agent)).toEqual({ step: 'later', for: 'target', target: 'selector "#later"' });
    expect(Object.isFrozen(waitingOf(agent))).toBe(true);
    expect(entry(agent)?.actions).toEqual(['back', 'go', 'close']);
    expect(await errorOf(agent, 'next')).toBe(
      'Step "later" of "Tour" is waiting for its target, selector "#later"; it shows when that appears. Wait, go back, or close the tour.',
    );
    // The app's own onWaitChange still hears the tour.
    expect(onWaitChange).toHaveBeenLastCalledWith({ step: 'later', for: 'target' });

    rerender(<LaterPage agent={agent} steps={steps} onWaitChange={onWaitChange} later />);
    await settle();
    expect(waitingOf(agent)).toBeNull();
    expect(entry(agent)?.actions).toEqual(['next', 'back', 'go', 'close']);
    expect(onWaitChange).toHaveBeenLastCalledWith(null);
    expect((await run(agent, 'next')).ok).toBe(true);
    // Waiting is no change of its own: the agent heard only open and step.
    expect(changes.map(({ key }) => key)).toEqual(['open', 'step', 'step']);
  });

  it('says the step is getting ready while its before runs, and back still works', async () => {
    const agent = createAgent();
    let finish!: () => void;
    const before = vi.fn(() => new Promise<void>((resolve) => { finish = resolve; }));
    const steps: OnboardingStep[] = [STEPS[0]!, { id: 'ready', target: '#create', title: 'Ready', before }, STEPS[3]!];
    render(<LaterPage agent={agent} steps={steps} />);
    expect((await run(agent, 'start')).ok).toBe(true);
    await settle();
    // go to a step with before runs it: the agent takes the person there.
    expect((await run(agent, 'go', ['ready'])).ok).toBe(true);
    await settle();
    expect(before).toHaveBeenCalledTimes(1);
    expect(entry(agent)?.step).toBe('ready');
    expect(waitingOf(agent)).toEqual({ step: 'ready', for: 'before', target: 'selector "#create"' });
    expect(await errorOf(agent, 'next')).toBe(
      'Step "ready" of "Tour" is getting ready: its before has not finished; it shows when that is done. Wait, go back, or close the tour.',
    );
    await act(async () => finish());
    await settle();
    expect(waitingOf(agent)).toBeNull();
    expect((await run(agent, 'back')).ok).toBe(true);
    expect((await run(agent, 'go', ['ready'])).ok).toBe(true);
    await settle();
    expect(before).toHaveBeenCalledTimes(2);
    expect(waitingOf(agent)?.for).toBe('before');
    expect((await run(agent, 'back')).ok).toBe(true);
    await settle();
    expect(waitingOf(agent)).toBeNull();
    expect(entry(agent)?.step).toBe('create');
  });

  it('runs the before of the step start opens on', async () => {
    const agent = createAgent();
    const before = vi.fn(() => new Promise<void>(() => {}));
    const steps: OnboardingStep[] = [STEPS[0]!, { id: 'ready', title: 'Ready', before }];
    render(<LaterPage agent={agent} steps={steps} />);
    expect((await run(agent, 'start', ['ready'])).ok).toBe(true);
    await settle();
    expect(before).toHaveBeenCalledTimes(1);
    expect(waitingOf(agent)).toEqual({ step: 'ready', for: 'before', target: null });
    expect(await errorOf(agent, 'next')).toMatch(/is getting ready/);
    expect((await run(agent, 'close')).ok).toBe(true);
    await settle();
    expect(waitingOf(agent)).toBeNull();
  });

  it('does not step past a step that waits for the person on another page; after its timeout it has next', async () => {
    const agent = createAgent();
    const steps: OnboardingStep[] = [STEPS[0]!, { id: 'gone', target: '#nowhere', title: 'Gone', advanceOn: 'click', requireAction: true, timeout: 1000 }, STEPS[3]!];
    render(<LaterPage agent={agent} steps={steps} />);
    expect(stepsOf(agent)?.[1]).toMatchObject({ id: 'gone', waitsForPerson: true });
    expect(await errorOf(agent, 'start', ['done'])).toMatch(/would move past step "gone"/);
    expect((await run(agent, 'start')).ok).toBe(true);
    expect(await errorOf(agent, 'go', ['done'])).toMatch(/^"go" to step "done" would move past step "gone"/);
    expect((await run(agent, 'go', ['gone'])).ok).toBe(true);
    await settle();
    expect(stepsOf(agent)?.[1]?.waitsForPerson).toBe(true);
    expect(waitingOf(agent)).toMatchObject({ step: 'gone', for: 'target' });
    expect(await errorOf(agent, 'next')).toMatch(/is waiting for its target/);
    expect(await errorOf(agent, 'go', ['done'])).toMatch(/would move past step "gone"/);

    // The timeout runs out: the tour shows the step in the centre with Next, and the agent may go on.
    await settle(1000);
    expect(waitingOf(agent)).toBeNull();
    expect(stepsOf(agent)?.[1]?.waitsForPerson).toBe(false);
    expect(entry(agent)?.actions).toContain('next');
    expect((await run(agent, 'next')).ok).toBe(true);
    expect(entry(agent)?.step).toBe('done');
    // Away from it, and back on it, the step waits for the person again.
    expect(stepsOf(agent)?.[1]?.waitsForPerson).toBe(true);
    expect((await run(agent, 'back')).ok).toBe(true);
    expect(entry(agent)?.step).toBe('gone');
    expect(stepsOf(agent)?.[1]?.waitsForPerson).toBe(true);
    expect(entry(agent)?.actions).not.toContain('next');
  });

  it('forgets a missed target once the step is left: back on it with the target there, it waits for the person', async () => {
    const agent = createAgent();
    const steps: OnboardingStep[] = [STEPS[0]!, { id: 'late', target: '#later', title: 'Late', advanceOn: 'click', requireAction: true, timeout: 1000 }, STEPS[3]!];
    const { rerender } = render(<LaterPage agent={agent} steps={steps} />);
    expect((await run(agent, 'start', ['late'])).ok).toBe(true);
    await settle(1000);
    expect(stepsOf(agent)?.[1]?.waitsForPerson).toBe(false);
    expect((await run(agent, 'next')).ok).toBe(true);
    rerender(<LaterPage agent={agent} steps={steps} later />);
    expect((await run(agent, 'back')).ok).toBe(true);
    await settle();
    expect(waitingOf(agent)).toBeNull();
    expect(stepsOf(agent)?.[1]?.waitsForPerson).toBe(true);
    expect(await errorOf(agent, 'next')).toMatch(/waits for the person to act on what it points at/);
    fireEvent.click(screen.getByRole('button', { name: 'Later' }));
    await passed();
    expect(entry(agent)?.step).toBe('done');
  });

  it('blocks forward agent actions when the current step finds its required target after timeout', async () => {
    const agent = createAgent();
    const onWaitChange = vi.fn();
    const steps: OnboardingStep[] = [
      { id: 'late', target: '#later', title: 'Find the report', requireAction: true, timeout: 100 },
      STEPS[3]!,
    ];
    const { rerender } = render(<LaterPage agent={agent} steps={steps} onWaitChange={onWaitChange} defaultOpen />);
    await settle(100);
    expect(stepsOf(agent)?.[0]?.waitsForPerson).toBe(false);
    expect(entry(agent)?.actions).toContain('next');
    expect(screen.getByRole('button', { name: 'Next' })).toBeEnabled();
    expect(onWaitChange.mock.calls).toEqual([[{ step: 'late', for: 'target' }], [null]]);

    rerender(<LaterPage agent={agent} steps={steps} onWaitChange={onWaitChange} defaultOpen later />);
    fireEvent.keyDown(document.body, { key: 'Shift' });
    await settle(32);
    expect(screen.queryByRole('button', { name: 'Next' })).toBeNull();
    expect(stepsOf(agent)?.[0]?.waitsForPerson).toBe(true);
    expect(entry(agent)?.actions).not.toContain('next');
    expect(await errorOf(agent, 'next')).toMatch(/waits for the person/);
    expect(await errorOf(agent, 'go', ['done'])).toMatch(/would move past step "late"/);
    expect(entry(agent)?.step).toBe('late');
    expect(onWaitChange.mock.calls).toEqual([[{ step: 'late', for: 'target' }], [null]]);

    fireEvent.click(screen.getByRole('button', { name: 'Later' }));
    await settle();
    expect(entry(agent)?.step).toBe('done');
    expect((await run(agent, 'next')).ok).toBe(true);
  });

  it('lets an agent past the current step with requireAction whose target is missing and timeout 0, as the tour keeps Next', async () => {
    const agent = createAgent();
    const steps: OnboardingStep[] = [STEPS[0]!, { id: 'gone', target: '#nowhere', title: 'Gone', advanceOn: 'click', requireAction: true, timeout: 0 }, STEPS[3]!];
    render(<LaterPage agent={agent} steps={steps} />);
    expect(stepsOf(agent)?.[1]?.waitsForPerson).toBe(true);
    expect((await run(agent, 'start', ['gone'])).ok).toBe(true);
    await settle();
    expect(waitingOf(agent)).toBeNull();
    expect(stepsOf(agent)?.[1]?.waitsForPerson).toBe(false);
    expect((await run(agent, 'next')).ok).toBe(true);
    expect(entry(agent)?.step).toBe('done');
  });

  it('keeps remind beside waiting', async () => {
    const agent = createAgent();
    render(<LaterPage agent={agent} storageKey="tour" remind={{ every: '6h', for: '7d' }} />);
    expect(entry(agent)).toMatchObject({ waiting: null, remind: { dismissed: false } });
  });
});
