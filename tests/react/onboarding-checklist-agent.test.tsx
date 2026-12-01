import { createAgent, type Agent, type AgentChange } from '@cloudlet/agent';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { StrictMode, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OnboardingChecklist, type OnboardingChecklistProps } from '@/components/ui/onboarding/checklist';
import { ONBOARDING_CHECKLIST_VERBS, useOnboardingChecklistAgent, type OnboardingChecklistAgentOptions, type OnboardingChecklistEntry } from '@/components/ui/onboarding/checklist-agent';
import { Onboarding, type OnboardingStep } from '@/components/ui/onboarding/onboarding';
import { useOnboardingAgent } from '@/components/ui/onboarding/onboarding-agent';
import { verbsOf } from '../../packages/agent/src/verbs.js';

const STEPS: readonly OnboardingStep[] = [
  { id: 'create', target: '#create', title: 'Create a project', body: 'Start here.' },
  { id: 'search', target: '#search', title: 'Find anything', task: 'Search for a file' },
  { id: 'invite', title: 'Invite your team', task: 'Invite a teammate' },
];
const KEY = 'checklist-agent-test';

function Page({ children }: { children: React.ReactNode }) {
  return (
    <>
      <button id="create" type="button">New project</button>
      <button id="search" type="button">Search</button>
      {children}
    </>
  );
}

/** An uncontrolled checklist through the hook. */
function Checklist({ agent, options, ...props }: Partial<OnboardingChecklistProps> & { agent: Agent | null; options?: OnboardingChecklistAgentOptions }) {
  return <Page><OnboardingChecklist {...useOnboardingChecklistAgent(agent, { steps: STEPS, reducedMotion: true, ...props }, options)} /></Page>;
}

/** An app that holds `open`, `expanded`, `active` and `done` itself. */
function Controlled({ agent, acceptExpanded = (next) => next }: { agent: Agent; acceptExpanded?: (next: boolean) => boolean | null }) {
  const [open, setOpen] = useState(true);
  const [expanded, setExpanded] = useState(false);
  const [active, setActive] = useState<string | null>(null);
  const [done, setDone] = useState<readonly string[]>([]);
  const checklist = useOnboardingChecklistAgent(agent, {
    steps: STEPS, reducedMotion: true, open, expanded, active, done,
    onOpenChange: setOpen, onActiveChange: setActive, onDoneChange: setDone,
    onExpandedChange: (next: boolean) => { const taken = acceptExpanded(next); if (taken !== null) setExpanded(taken); },
  });
  return (
    <Page>
      <OnboardingChecklist {...checklist} />
      <button type="button" onClick={() => setDone((now) => [...now, 'search'])}>App marks</button>
      <button type="button" onClick={() => setActive('invite')}>App shows</button>
      <button type="button" onClick={() => setOpen(false)}>App closes</button>
    </Page>
  );
}

const pill = () => document.querySelector<HTMLButtonElement>('.onboarding-checklist-pill')!;
const layer = () => document.querySelector<HTMLElement>('.onboarding-checklist');
const dialog = () => screen.getByRole('dialog');
const run = (agent: Agent, action: string, args: unknown[] = [], ref = 'checklist') => act(() => agent.act({ steps: [{ ref, action, args }] }));
const errorOf = async (agent: Agent, action: string, args: unknown[] = []) => {
  const result = await run(agent, action, args);
  return result.ok ? undefined : result.error.message;
};
const entry = (agent: Agent) => agent.snapshot()[0];
/** Lets a press on a target move on: it does so in a task of its own, once the event has reached every listener. */
const passed = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
const recorder = (agent: Agent) => {
  const changes: AgentChange[] = [];
  agent.subscribe((delivered) => { changes.push(...delivered); });
  return changes;
};
type Key = 'open' | 'expanded' | 'active' | 'done';
const change = (key: Key, value: boolean | string | number | null, previous: boolean | string | number | null, source: AgentChange['source'], reason?: string) => ({
  ref: 'checklist', component: 'onboarding-checklist', label: 'Checklist', key, value, previous, source, ...(reason ? { reason } : {}),
});
const keys = (changes: readonly AgentChange[]) => changes.map(({ key, value, source }) => [key, value, source]);

afterEach(() => {
  vi.useRealTimers();
  localStorage.clear();
});

describe('useOnboardingChecklistAgent', () => {
  it('puts the checklist in the snapshot with its tasks and progress', async () => {
    const agent = createAgent();
    render(<Checklist agent={agent} defaultOpen defaultDone={['search']} />);
    await waitFor(() => expect(layer()).not.toBeNull());
    expect(agent.snapshot()).toEqual([{
      ref: 'checklist', component: 'onboarding-checklist', actions: ['expand', 'show'], label: 'Checklist',
      open: true, expanded: false, active: null, done: 1, total: 3,
      tasks: [
        { id: 'create', task: 'Create a project', title: 'Create a project', body: 'Start here.', done: false },
        { id: 'search', task: 'Search for a file', title: 'Find anything', body: null, done: true },
        { id: 'invite', task: 'Invite a teammate', title: 'Invite your team', body: null, done: false },
      ],
    }]);
    expect(Object.isFrozen(entry(agent))).toBe(true);
    expect(Object.isFrozen((entry(agent) as OnboardingChecklistEntry | undefined)?.tasks)).toBe(true);
  });

  it('takes a name and a label, and reads a closed checklist with no actions', () => {
    const agent = createAgent();
    render(<Checklist agent={agent} options={{ name: 'get-started', label: 'Get started' }} />);
    expect(entry(agent)).toMatchObject({ ref: 'get-started', label: 'Get started', open: false, expanded: false, actions: [] });
  });

  it('describes its verbs, and none marks a task or dismisses the checklist', () => {
    const agent = createAgent();
    render(<Checklist agent={agent} />);
    expect(verbsOf(agent)).toEqual(ONBOARDING_CHECKLIST_VERBS);
    expect(Object.keys(ONBOARDING_CHECKLIST_VERBS['onboarding-checklist']!)).toEqual(['expand', 'collapse', 'show', 'hide']);
    expect(ONBOARDING_CHECKLIST_VERBS['onboarding-checklist']!.show).toContain('No step marks a task done or puts the checklist away');
  });

  it('expands and collapses the list', async () => {
    const agent = createAgent();
    const onExpandedChange = vi.fn();
    render(<Checklist agent={agent} defaultOpen onExpandedChange={onExpandedChange} />);
    await waitFor(() => expect(layer()).not.toBeNull());
    expect(await run(agent, 'expand')).toEqual({ ok: true, steps: [{ step: 0, ref: 'checklist', result: { expanded: true, active: null, done: 0 } }] });
    expect(layer()).toHaveAttribute('data-expanded');
    expect(pill()).toHaveAttribute('aria-expanded', 'true');
    expect(onExpandedChange).toHaveBeenLastCalledWith(true);
    expect(entry(agent)?.actions).toEqual(['collapse', 'show']);
    expect(await errorOf(agent, 'expand')).toBe('"Checklist" is already expanded.');
    expect(await run(agent, 'collapse')).toMatchObject({ ok: true, steps: [{ result: { expanded: false, active: null, done: 0 } }] });
    expect(layer()).not.toHaveAttribute('data-expanded');
    expect(await errorOf(agent, 'collapse')).toBe('"Checklist" is already folded into its pill.');
  });

  it('shows a task as a press would: the panel folds and the task shows; hide ends the show without marking it', async () => {
    const agent = createAgent();
    const onActiveChange = vi.fn();
    const onDoneChange = vi.fn();
    render(<Checklist agent={agent} defaultOpen defaultExpanded onActiveChange={onActiveChange} onDoneChange={onDoneChange} />);
    await waitFor(() => expect(layer()).toHaveAttribute('data-expanded'));
    expect(await run(agent, 'show', ['create'])).toMatchObject({ ok: true, steps: [{ result: { expanded: false, active: 'create', done: 0 } }] });
    expect(onActiveChange).toHaveBeenLastCalledWith('create');
    expect(layer()).not.toHaveAttribute('data-expanded');
    expect(await screen.findByRole('dialog', { name: 'Create a project' })).toBeInTheDocument();
    expect(entry(agent)).toMatchObject({ active: 'create', actions: ['expand', 'show', 'hide'] });
    // The same task again changes nothing; another one moves the show.
    expect(await run(agent, 'show', ['create'])).toMatchObject({ ok: true, steps: [{ result: { active: 'create' } }] });
    // The show started from the open list: ending it opens the list again, and that is the agent's change too.
    const changes = recorder(agent);
    expect(await run(agent, 'hide')).toMatchObject({ ok: true, steps: [{ result: { expanded: true, active: null, done: 0 } }] });
    expect(changes).toEqual([change('active', null, 'create', 'agent'), change('expanded', true, false, 'agent')]);
    expect(onActiveChange).toHaveBeenLastCalledWith(null);
    expect(onDoneChange).not.toHaveBeenCalled();
    expect(entry(agent)).toMatchObject({ active: null, done: 0, actions: ['collapse', 'show'] });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(await errorOf(agent, 'hide')).toBe('"Checklist" shows no task now.');
  });

  it('ends a show when it expands the list, as the person pressing the pill does', async () => {
    const agent = createAgent();
    render(<Checklist agent={agent} defaultOpen />);
    await waitFor(() => expect(layer()).not.toBeNull());
    await run(agent, 'show', ['invite']);
    expect(await screen.findByRole('dialog', { name: 'Invite your team' })).toBeInTheDocument();
    expect(await run(agent, 'expand')).toMatchObject({ ok: true, steps: [{ result: { expanded: true, active: null } }] });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('fails expand when the app opens the list but keeps its task shown', async () => {
    const agent = createAgent();
    function KeepsShow() {
      const [expanded, setExpanded] = useState(false);
      const checklist = useOnboardingChecklistAgent(agent, { steps: STEPS, reducedMotion: true, open: true, expanded, onExpandedChange: setExpanded, active: 'invite' });
      return <Page><OnboardingChecklist {...checklist} /></Page>;
    }
    render(<KeepsShow />);
    await waitFor(() => expect(entry(agent)).toMatchObject({ active: 'invite' }));
    expect(await errorOf(agent, 'expand')).toBe('The app did not end the show: "Checklist" still shows task "invite".');
  });

  it('marks nothing itself: the person acting on the target does, and the record follows', async () => {
    const agent = createAgent();
    const changes = recorder(agent);
    render(<Checklist agent={agent} defaultOpen storageKey={KEY} />);
    await waitFor(() => expect(layer()).not.toBeNull());
    await run(agent, 'show', ['create']);
    await screen.findByRole('dialog', { name: 'Create a project' });
    changes.length = 0;
    fireEvent.click(document.querySelector('#create')!);
    await passed();
    expect(entry(agent)).toMatchObject({ done: 1, active: null });
    expect((entry(agent) as OnboardingChecklistEntry | undefined)?.tasks[0]).toMatchObject({ id: 'create', done: true });
    expect(JSON.parse(localStorage.getItem(KEY)!)).toMatchObject({ version: 1, done: ['create'] });
    expect(changes).toEqual([change('active', null, 'create', 'user'), change('done', 1, 0, 'user')]);
    // A done task does not show.
    expect(await errorOf(agent, 'show', ['create'])).toBe('Task "create" of "Checklist" is already done.');
    expect(pill()).toHaveAccessibleName('Get started, 1 of 3 done');
  });

  it('refuses steps that do not fit, with words an agent can act on', async () => {
    const agent = createAgent();
    const { unmount } = render(<Checklist agent={agent} />);
    expect(await errorOf(agent, 'show', ['create'])).toBe('"Checklist" is closed. Only the app opens it.');
    expect(await errorOf(agent, 'expand')).toBe('"Checklist" is closed. Only the app opens it.');
    unmount();
    render(<Checklist agent={agent} defaultOpen />);
    await waitFor(() => expect(layer()).not.toBeNull());
    expect(await errorOf(agent, 'show', ['nowhere'])).toBe('There is no task "nowhere" in "Checklist". Its tasks: "create", "search", "invite".');
    expect(await errorOf(agent, 'show', [])).toBe('"show" on "checklist" takes the id of a task.');
    expect(await errorOf(agent, 'show', [1])).toBe('"show" on "checklist" takes the id of a task.');
    expect(await errorOf(agent, 'expand', ['x'])).toBe('"expand" on "checklist" takes nothing.');
    // No verb marks a task done or dismisses the checklist.
    for (const verb of ['done', 'mark', 'complete', 'dismiss', 'close', 'open']) {
      expect(await errorOf(agent, verb)).toContain('is not available');
    }
  });

  it('names who changed what: the person, the agent, the app', async () => {
    const agent = createAgent();
    const changes = recorder(agent);
    render(<Controlled agent={agent} />);
    await waitFor(() => expect(layer()).not.toBeNull());
    // The person opens the list.
    fireEvent.click(pill());
    expect(keys(changes)).toEqual([['expanded', true, 'user']]);
    // The agent shows a task: the fold it starts is the agent's too.
    changes.length = 0;
    await run(agent, 'show', ['create']);
    expect(changes).toEqual([change('active', 'create', null, 'agent'), change('expanded', false, true, 'agent')]);
    // The app marks a task and shows another.
    changes.length = 0;
    fireEvent.click(screen.getByRole('button', { name: 'App marks' }));
    expect(changes).toEqual([change('done', 1, 0, 'app')]);
    changes.length = 0;
    fireEvent.click(screen.getByRole('button', { name: 'App shows' }));
    expect(changes).toEqual([change('active', 'invite', 'create', 'app')]);
    // The person's Close ends the show.
    changes.length = 0;
    fireEvent.click(within(await screen.findByRole('dialog', { name: 'Invite your team' })).getByRole('button', { name: 'Close' }));
    // The list it was shown from opens again: the person's change as well.
    expect(changes).toEqual([change('active', null, 'invite', 'user'), change('expanded', true, false, 'user')]);
    // The app closes the checklist.
    changes.length = 0;
    fireEvent.click(screen.getByRole('button', { name: 'App closes' }));
    // A closed checklist is not expanded either.
    expect(changes).toEqual([change('open', false, true, 'app'), change('expanded', false, true, 'app')]);
    expect(entry(agent)).toMatchObject({ open: false, actions: [] });
  });

  it('names the person for a press on a task and its fold', async () => {
    const agent = createAgent();
    const changes = recorder(agent);
    render(<Checklist agent={agent} defaultOpen defaultExpanded />);
    await waitFor(() => expect(layer()).toHaveAttribute('data-expanded'));
    fireEvent.click(screen.getByRole('button', { name: 'Invite a teammate' }));
    await screen.findByRole('dialog', { name: 'Invite your team' });
    expect(changes).toEqual([change('active', 'invite', null, 'user'), change('expanded', false, true, 'user')]);
  });

  it('answers "The app did not…" when the app keeps its value', async () => {
    const agent = createAgent();
    render(<Controlled agent={agent} acceptExpanded={() => null} />);
    await waitFor(() => expect(layer()).not.toBeNull());
    expect(await errorOf(agent, 'expand')).toBe('The app did not expand "Checklist": it is still folded.');
  });

  it('names the person for Dismiss and the checklist itself for the "All set" beat', async () => {
    const agent = createAgent();
    const changes = recorder(agent);
    const { unmount } = render(<Checklist agent={agent} defaultOpen defaultExpanded />);
    await waitFor(() => expect(layer()).toHaveAttribute('data-expanded'));
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    // A closed checklist reads as folded too.
    expect(changes).toEqual([change('open', false, true, 'user', 'dismissed'), change('expanded', false, true, 'user')]);
    unmount();

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame', 'performance'] });
    const second = createAgent();
    const heard = recorder(second);
    render(<Checklist agent={second} defaultOpen defaultDone={['create', 'search']} />);
    await act(async () => {});
    fireEvent.click(pill());
    fireEvent.click(screen.getByRole('button', { name: 'Invite a teammate' }));
    await act(async () => {});
    act(() => vi.advanceTimersByTime(20));
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Done' }));
    act(() => vi.advanceTimersByTime(0));
    heard.length = 0;
    // The beat, one timer at a time (reduced motion: 200, 1400 and 2200 ms).
    for (const at of [200, 1200, 800]) act(() => vi.advanceTimersByTime(at));
    expect(keys(heard)).toEqual([['expanded', true, 'system'], ['expanded', false, 'system'], ['open', false, 'system']]);
    expect(heard.at(-1)).toMatchObject({ reason: 'completed' });
  });

  it('reads done tasks again whenever the record is written, in this tab or another', async () => {
    const agent = createAgent();
    const changes = recorder(agent);
    localStorage.setItem(KEY, JSON.stringify({ version: 1, done: ['create'] }));
    render(<Checklist agent={agent} defaultOpen storageKey={KEY} />);
    await waitFor(() => expect(layer()).not.toBeNull());
    expect(entry(agent)).toMatchObject({ done: 1 });
    act(() => {
      localStorage.setItem(KEY, JSON.stringify({ version: 1, done: ['create', 'invite'] }));
      window.dispatchEvent(new StorageEvent('storage', { key: KEY }));
    });
    expect(entry(agent)).toMatchObject({ done: 2 });
    expect(changes).toEqual([change('done', 2, 1, 'app')]);
    expect(pill()).toHaveAccessibleName('Get started, 2 of 3 done');
  });

  it('writes the done tasks it starts with to the record, as the checklist does', async () => {
    const { unmount } = render(<Checklist agent={createAgent()} defaultOpen storageKey={KEY} defaultDone={['create']} />);
    await waitFor(() => expect(layer()).not.toBeNull());
    expect(JSON.parse(localStorage.getItem(KEY) ?? 'null')).toMatchObject({ done: ['create'] });
    unmount();
    const agent = createAgent();
    render(<Checklist agent={agent} defaultOpen storageKey={KEY} />);
    expect(entry(agent)).toMatchObject({ done: 1 });
  });

  it('keeps a finished defaultOpen checklist closed, as the checklist does', () => {
    const agent = createAgent();
    localStorage.setItem(KEY, JSON.stringify({ version: 1, done: [], outcome: 'dismissed', finishedAt: 1 }));
    render(<Checklist agent={agent} defaultOpen storageKey={KEY} />);
    expect(entry(agent)).toMatchObject({ open: false, actions: [] });
    expect(layer()).toBeNull();
  });

  it('shares the record of who changed what with a tour on the same agent', async () => {
    const agent = createAgent();
    function Both() {
      const tour = useOnboardingAgent(agent, { steps: STEPS, reducedMotion: true });
      const checklist = useOnboardingChecklistAgent(agent, { steps: STEPS, reducedMotion: true, defaultOpen: true });
      return <Page><Onboarding {...tour} /><OnboardingChecklist {...checklist} /></Page>;
    }
    render(<Both />);
    await waitFor(() => expect(layer()).not.toBeNull());
    expect(agent.snapshot().map((item) => item.ref)).toEqual(['onboarding', 'checklist']);
    expect((await run(agent, 'expand')).ok).toBe(true);
  });

  it('works under StrictMode', async () => {
    const agent = createAgent();
    render(<StrictMode><Checklist agent={agent} defaultOpen /></StrictMode>);
    await waitFor(() => expect(layer()).not.toBeNull());
    expect((await run(agent, 'expand')).ok).toBe(true);
    expect(entry(agent)).toMatchObject({ expanded: true });
  });

  it('hands the props back unchanged without an agent', () => {
    let seen: OnboardingChecklistProps | undefined;
    const props: OnboardingChecklistProps = { steps: STEPS, defaultOpen: true };
    function Probe() {
      seen = useOnboardingChecklistAgent(null, props);
      return null;
    }
    render(<Probe />);
    expect(seen).toBe(props);
  });
});
