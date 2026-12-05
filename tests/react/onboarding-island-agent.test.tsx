import { createAgent, type ActResult, type Agent, type AgentChange } from '@cloudlet/agent';
import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CloudletProvider, Toaster, createCloudlet, type ReactCloudletController } from '../../packages/toast/src/index.js';
import { toasterAgent, type ToasterEntry } from '../../packages/toast/src/agent.js';
import { getControllerKernel } from '../../packages/toast/src/core/controller.js';
import { OnboardingIsland, type OnboardingStep } from '@/components/ui/onboarding-island/onboarding-island';
import { useOnboardingIslandAgent } from '@/components/ui/onboarding-island/onboarding-island-agent';
import type { OnboardingAgentOptions, OnboardingEntry } from '@/components/ui/onboarding/onboarding-agent';

const STEPS: readonly OnboardingStep[] = [
  { id: 'create', target: '#create', title: 'Create a project', body: 'Start here.' },
  { id: 'search', target: '#search', title: 'Find anything', body: 'Search across projects.' },
  { id: 'end', title: 'That is all' },
];

const controllers: ReactCloudletController[] = [];

/** An app with a Toaster and a controlled Island tour, both on one agent. */
function App({ agent, instance, options }: { agent: Agent | null; instance: ReactCloudletController; options?: OnboardingAgentOptions | undefined }) {
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState('create');
  const tour = useOnboardingIslandAgent(agent, { steps: STEPS, open, onOpenChange: setOpen, step, onStepChange: setStep, reducedMotion: true }, options);
  return (
    <CloudletProvider controller={instance}>
      <Toaster />
      <button id="create" type="button">New project</button>
      <button id="search" type="button">Search</button>
      <OnboardingIsland {...tour} />
    </CloudletProvider>
  );
}

function setup(options?: OnboardingAgentOptions) {
  const instance = createCloudlet({ autoDismiss: false });
  controllers.push(instance);
  const agent = createAgent();
  const disconnect = agent.connect(toasterAgent(instance));
  const seen: AgentChange[] = [];
  agent.subscribe((changes) => { seen.push(...(changes ?? [])); });
  render(<App agent={agent} instance={instance} options={options} />);
  const toaster = () => agent.snapshot().find((entry) => entry.component === 'toaster') as ToasterEntry;
  const tour = () => agent.snapshot().find((entry) => entry.component === 'onboarding') as OnboardingEntry;
  const run = (ref: string, action: string, args: unknown[] = []) => act(() => agent.act({ steps: [{ ref, action, args }] }));
  return { instance, agent, disconnect, seen, toaster, tour, run };
}

const guideBox = () => document.querySelector<HTMLElement>('.cloudlet-guide:not([data-leaving])');
const title = () => guideBox()?.querySelector('.cloudlet-guide-title')?.textContent;
const error = (result: ActResult) => {
  if (result.ok) throw new Error(`Expected an error, received ${JSON.stringify(result)}`);
  return result.error.message;
};
/** How many times `text` occurs in the agent's snapshot as it would reach a model. */
const occurrences = (agent: Agent, text: string) => JSON.stringify(agent.snapshot()).split(text).length - 1;

beforeEach(() => {
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
});
afterEach(() => {
  cleanup();
  controllers.splice(0).forEach((instance) => instance.dispose());
  vi.restoreAllMocks();
});

describe('useOnboardingIslandAgent with the Toaster on one agent', () => {
  it('shows the step once: on the tour record, while the Toaster says only that the tour holds the Island', async () => {
    const t = setup();
    expect(t.tour()).toMatchObject({ ref: 'onboarding', label: 'Product tour', open: false, step: null, actions: ['start'] });
    expect(t.toaster().guest).toBeNull();

    expect(await t.run('onboarding', 'start')).toMatchObject({ ok: true });
    await waitFor(() => expect(title()).toBe('Create a project'));
    expect(t.tour()).toMatchObject({ open: true, step: 'create', actions: ['next', 'go', 'close'] });
    expect(t.toaster().guest).toEqual({ ref: t.tour().ref });
    // The guest's ref is the record's; screen readers still name the Island by labels.tour.
    expect(guideBox()).toHaveAccessibleName('Product tour');
    expect(t.toaster().island).toEqual({ open: false, current: null });
    // The step's words reach the agent once, through the tour's map of steps; the Toaster's record
    // has no title, text or counter of its own for the guest.
    expect(occurrences(t.agent, 'Create a project')).toBe(1);
    expect(occurrences(t.agent, 'Start here.')).toBe(1);
    expect(Object.keys(t.toaster().guest!)).toEqual(['ref']);
  });

  it('refuses the Toaster\'s open while the tour holds the Island, naming the tour', async () => {
    const t = setup();
    act(() => { t.instance.show({ title: 'Deployed', attention: 'stack', duration: null }); });
    await t.run('onboarding', 'start');
    await waitFor(() => expect(title()).toBe('Create a project'));
    const notification = t.agent.snapshot().find((entry) => entry.component === 'notification')!;
    expect(error(await t.run('toaster', 'open'))).toBe('A tour is in progress in the Island: "onboarding". Try again after it ends.');
    expect(error(await t.run(notification.ref, 'show'))).toBe('A tour is in progress in the Island: "onboarding". Try again after it ends.');
    expect(t.instance.getSnapshot().island.open).toBe(false);
    expect(title()).toBe('Create a project');
  });

  it('moves the tour with next and back: the Island and the record change, the changes come from the agent', async () => {
    const t = setup();
    await t.run('onboarding', 'start');
    await waitFor(() => expect(title()).toBe('Create a project'));
    t.seen.length = 0;

    expect(await t.run('onboarding', 'next')).toEqual({ ok: true, steps: [{ step: 0, ref: 'onboarding', result: { open: true, step: 'search' } }] });
    expect(title()).toBe('Find anything');
    expect(t.tour().step).toBe('search');
    expect(occurrences(t.agent, 'Find anything')).toBe(1);
    expect(await t.run('onboarding', 'back')).toMatchObject({ ok: true });
    expect(title()).toBe('Create a project');
    expect(await t.run('onboarding', 'go', ['end'])).toMatchObject({ ok: true });
    expect(title()).toBe('That is all');

    const label = 'Product tour';
    expect(t.seen.filter((change) => change.ref === 'onboarding')).toEqual([
      { ref: 'onboarding', component: 'onboarding', label, key: 'step', value: 'search', previous: 'create', source: 'agent' },
      { ref: 'onboarding', component: 'onboarding', label, key: 'step', value: 'create', previous: 'search', source: 'agent' },
      { ref: 'onboarding', component: 'onboarding', label, key: 'step', value: 'end', previous: 'create', source: 'agent' },
    ]);
  });

  it('a person\'s Next in the Island reaches the agent from the user', async () => {
    const t = setup();
    await t.run('onboarding', 'start');
    await waitFor(() => expect(title()).toBe('Create a project'));
    t.seen.length = 0;
    act(() => { within(guideBox()!).getByRole('button', { name: 'Next' }).click(); });
    expect(title()).toBe('Find anything');
    expect(t.seen).toEqual([{ ref: 'onboarding', component: 'onboarding', label: 'Product tour', key: 'step', value: 'search', previous: 'create', source: 'user' }]);
  });

  it('blocks forward agent actions when the Island finds its required target after timeout', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const instance = createCloudlet({ autoDismiss: false });
    controllers.push(instance);
    const agent = createAgent();
    const steps: OnboardingStep[] = [
      { id: 'late', target: '#report', title: 'Open the report', requireAction: true, timeout: 30 },
      STEPS[2]!,
    ];
    const tour = () => agent.snapshot().find((entry) => entry.ref === 'onboarding') as OnboardingEntry;
    const run = (action: string, args: string[] = []) => act(() => agent.act({ steps: [{ ref: 'onboarding', action, args }] }));
    function Island() {
      return <OnboardingIsland {...useOnboardingIslandAgent(agent, { steps, defaultOpen: true, reducedMotion: true })} />;
    }
    const { rerender } = render(
      <CloudletProvider controller={instance}><Toaster /><Island /></CloudletProvider>,
    );
    await waitFor(() => expect(within(guideBox()!).getByRole('button', { name: 'Next' })).toBeEnabled());
    expect(tour().steps[0]?.waitsForPerson).toBe(false);
    expect(tour().actions).toContain('next');

    rerender(
      <CloudletProvider controller={instance}><Toaster /><Island /><button id="report" type="button">Report</button></CloudletProvider>,
    );
    fireEvent.keyDown(document.body, { key: 'Shift' });
    await waitFor(() => expect(within(guideBox()!).queryByRole('button', { name: 'Next' })).toBeNull());
    expect(tour().steps[0]?.waitsForPerson).toBe(true);
    expect(tour().actions).not.toContain('next');
    expect(error(await run('next'))).toMatch(/waits for the person/);
    expect(error(await run('go', ['end']))).toMatch(/would move past step "late"/);
    expect(tour().step).toBe('late');

    fireEvent.click(document.getElementById('report')!);
    await waitFor(() => expect(tour().step).toBe('end'));
    expect(await run('next')).toMatchObject({ ok: true });
  });

  it('gives the Island back when the agent closes the tour, and the Toaster opens again', async () => {
    const t = setup();
    act(() => { t.instance.show({ title: 'Deployed', attention: 'stack', duration: null }); });
    await t.run('onboarding', 'start');
    await waitFor(() => expect(t.toaster().guest).not.toBeNull());
    t.seen.length = 0;
    expect(await t.run('onboarding', 'close')).toMatchObject({ ok: true, steps: [{ result: { open: false, step: null } }] });
    expect(t.seen).toContainEqual({ ref: 'onboarding', component: 'onboarding', label: 'Product tour', key: 'open', value: false, previous: true, reason: 'skipped', source: 'agent' });
    await waitFor(() => expect(t.toaster().guest).toBeNull());
    expect(await t.run('toaster', 'open')).toMatchObject({ ok: true });
    expect(t.instance.getSnapshot().island.open).toBe(true);
  });

  it('names the guest after the record\'s ref, the record after labels.tour or the options, and the Island after labels.tour', async () => {
    const t = setup({ name: 'billing-tour', label: 'Billing tour' });
    act(() => { t.instance.show({ title: 'Deployed', attention: 'stack', duration: null }); });
    expect(t.tour()).toMatchObject({ ref: 'billing-tour', label: 'Billing tour' });
    await t.run('billing-tour', 'start');
    await waitFor(() => expect(t.toaster().guest).toEqual({ ref: 'billing-tour' }));
    expect(guideBox()).toHaveAccessibleName('Product tour');
    expect(error(await t.run('toaster', 'open'))).toBe('A tour is in progress in the Island: "billing-tour". Try again after it ends.');
  });

  it('takes the record\'s label from labels.tour', () => {
    const instance = createCloudlet({ autoDismiss: false });
    controllers.push(instance);
    const agent = createAgent();
    function Named() {
      const tour = useOnboardingIslandAgent(agent, { steps: STEPS, labels: { tour: 'Welcome tour' } });
      return <CloudletProvider controller={instance}><Toaster /><OnboardingIsland {...tour} /></CloudletProvider>;
    }
    render(<Named />);
    expect(agent.snapshot()).toMatchObject([{ ref: 'onboarding', label: 'Welcome tour' }]);
  });

  it('hands the props back as they are without an agent', () => {
    const props = { steps: STEPS, labels: { tour: 'Welcome tour' } };
    let seen: unknown;
    function Bare() {
      seen = useOnboardingIslandAgent(null, props);
      return null;
    }
    render(<Bare />);
    expect(seen).toBe(props);
  });

  it('leaves the Island named by labels.tour without an agent', async () => {
    const instance = createCloudlet({ autoDismiss: false });
    controllers.push(instance);
    function Plain() {
      const tour = useOnboardingIslandAgent(null, { steps: STEPS, defaultOpen: true, reducedMotion: true });
      return <CloudletProvider controller={instance}><Toaster /><OnboardingIsland {...tour} /></CloudletProvider>;
    }
    render(<Plain />);
    await waitFor(() => expect(guideBox()).toHaveAccessibleName('Product tour'));
  });

  it('treats an empty guestRef as omitted: the tour still shows, its guest named by labels.tour', async () => {
    const instance = createCloudlet({ autoDismiss: false });
    controllers.push(instance);
    render(<CloudletProvider controller={instance}><Toaster /><OnboardingIsland steps={STEPS} defaultOpen reducedMotion guestRef="" /></CloudletProvider>);
    await waitFor(() => expect(guideBox()).toHaveAccessibleName('Product tour'));
    expect(getControllerKernel(instance).guest?.view.ref).toBe('Product tour');
  });
});
