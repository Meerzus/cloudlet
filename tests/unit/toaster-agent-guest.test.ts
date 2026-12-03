import { describe, expect, it } from 'vitest';
import { createAgent, type ActResult, type AgentChange } from '@cloudlet/agent';
import { getControllerKernel } from '../../packages/toast/src/core/controller.js';
import { toasterAgent, type NotificationEntry, type ToasterEntry } from '../../packages/toast/src/agent.js';
import { admit, attach, harness } from '../support/controller-harness.js';

const quiet = (id: string) => ({ id, title: id, duration: null, attention: 'stack' as const });

function setup() {
  const { controller, bridge, clock } = harness();
  const lease = attach(bridge);
  const agent = createAgent();
  agent.connect(toasterAgent(controller));
  const kernel = getControllerKernel<unknown>(controller);
  const toaster = () => agent.snapshot().find((entry) => entry.ref === 'toaster') as ToasterEntry;
  const entry = (label: string) => agent.snapshot().find((item) => item.label === label) as NotificationEntry;
  const act = (ref: string, action: string) => agent.act({ steps: [{ ref, action }] });
  return { controller, bridge, clock, lease, agent, kernel, toaster, entry, act };
}

const error = (result: ActResult) => {
  if (result.ok) throw new Error(`Expected an error, received ${JSON.stringify(result)}`);
  return result.error.message;
};

describe('Toaster agent with a guest in the Island', () => {
  it('reports the guest on the Toaster record, with its ref when it gave one', () => {
    const t = setup();
    expect(t.toaster().guest).toBeNull();
    const owner = {};
    t.kernel.occupy(owner, 'onboarding', 'app');
    expect(t.toaster().guest).toEqual({ ref: 'onboarding' });
    expect(t.toaster().island).toEqual({ open: false, current: null });
    t.kernel.occupy(owner, null, 'app');
    expect(t.toaster().guest).toEqual({ ref: null });
    t.kernel.release(owner);
    expect(t.toaster().guest).toBeNull();
  });

  it('refuses open and show with "tour in progress", and allows them again after the guest leaves', async () => {
    const t = setup();
    admit(t.controller, quiet('a'));
    const owner = {};
    t.kernel.occupy(owner, 'onboarding', 'app');
    expect(t.toaster().actions).toContain('open');
    expect(error(await t.act('toaster', 'open'))).toBe('A tour is in progress in the Island: "onboarding". Try again after it ends.');
    expect(error(await t.act(t.entry('a').ref, 'show'))).toBe('A tour is in progress in the Island: "onboarding". Try again after it ends.');
    t.kernel.occupy(owner, null, 'app');
    expect(error(await t.act('toaster', 'open'))).toBe('A tour is in progress in the Island. Try again after it ends.');
    expect(t.controller.getSnapshot().island.open).toBe(false);
    t.kernel.release(owner);
    expect(await t.act('toaster', 'open')).toMatchObject({ ok: true });
    expect(t.controller.getSnapshot().island.open).toBe(true);
  });

  it('refuses a step checked before the guest arrived, with the same words', async () => {
    const t = setup();
    admit(t.controller, quiet('a'));
    const agent = createAgent({ allow: () => { t.kernel.occupy({}, 'onboarding', 'app'); return true; } });
    agent.connect(toasterAgent(t.controller, { name: 'second' }));
    const result = await agent.act({ steps: [{ ref: 'second', action: 'open' }] });
    expect(error(result)).toBe('A tour is in progress in the Island: "onboarding". Try again after it ends.');
    expect(t.controller.getSnapshot().island.open).toBe(false);
  });

  it('records the Island the guest closed, in the name of whoever placed it', () => {
    const t = setup();
    const a = admit(t.controller, quiet('a'));
    t.bridge.openIsland(t.lease, 'user', a);
    const seen: AgentChange[] = [];
    t.agent.subscribe((changes) => { seen.push(...(changes ?? [])); });
    t.kernel.occupy({}, 'onboarding', 'app');
    expect(seen).toEqual([{ ref: 'toaster', component: 'toaster', key: 'island', value: null, previous: t.entry('a').ref, source: 'app' }]);
  });

  it('lists no record after dispose, guest or not', () => {
    const t = setup();
    t.kernel.occupy({}, 'onboarding', 'app');
    t.controller.dispose();
    expect(t.agent.snapshot()).toEqual([]);
  });
});
