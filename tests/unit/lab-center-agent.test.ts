// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAgent, type AgentEntry } from '@cloudlet/agent';
import { createNotificationCenter } from '@cloudlet/toast/center';
import { toasterAgent } from '../../packages/toast/src/agent.js';
import { getCenterPort } from '../../packages/toast/src/core/center.js';
import { attach, harness } from '../support/controller-harness.js';
// The center page's "Agent" section: its scene and the presets it builds from the snapshot.
import { AGENT_FILL_VALUE, AGENT_SCENE, CENTER_PRESETS, centerPreset, describeEntry, placeAgentScene } from '../../apps/lab/src/center-agent.js';
import type { ScenePress } from '../../apps/lab/src/center-agent.js';

const START = Date.UTC(2026, 10, 30, 9, 0, 0);

function page() {
  const { controller, bridge } = harness();
  const center = createNotificationCenter(controller);
  attach(bridge);
  getCenterPort(center as never).mountPanel();
  const agent = createAgent();
  agent.connect(toasterAgent(controller, { center }));
  const presses: ScenePress[] = [];
  const scene = () => placeAgentScene(controller, center, name => { presses.push(name); }, START);
  const find = (component: string, label: string) => {
    const found = agent.snapshot().find(entry => entry.component === component && (entry as { label?: unknown }).label === label);
    if (!found) throw new Error(`Missing ${component} ${label}`);
    return found;
  };
  return { controller, center, agent, presses, scene, find };
}

/** The snapshot without what a new scene renumbers: refs and the refs in a group's list. */
const shape = (entries: readonly AgentEntry[]) => entries.map(({ ref: _ref, ...entry }) => {
  const rest = entry as Record<string, unknown>;
  return { ...rest, ...('entries' in rest ? { entries: (rest.entries as string[]).length } : {}), ...('group' in rest && rest.group ? { group: 'group' } : {}),
    ...(rest.center && typeof rest.center === 'object' ? { center: { ...(rest.center as object), group: null } } : {}) };
});
const step = (json: string) => (JSON.parse(json) as { steps: { ref: string; action: string; args?: unknown[] }[] }).steps[0]!;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(START);
});
afterEach(() => { vi.useRealTimers(); });

describe('laboratory center agent: the scene', () => {
  it('puts the same records in on every press: the group, three commands, a form, a plain one and a live toast', () => {
    const t = page();
    const results = t.scene();
    expect(results.map(result => result.status)).toEqual(Array(results.length).fill('created'));
    const snapshot = t.agent.snapshot();
    const center = snapshot.find(entry => entry.component === 'center') as AgentEntry & { open: boolean; count: number; mounted: boolean };
    expect(center).toMatchObject({ open: false, mounted: true, count: 9 });
    const group = t.find('center-group', AGENT_SCENE.group) as AgentEntry & { count: number; expanded: boolean };
    expect(group).toMatchObject({ count: 3, expanded: false });
    const listed = snapshot.filter(entry => entry.component === 'center-notification').map(entry => (entry as { label?: string }).label);
    expect([...listed].sort()).toEqual([...AGENT_SCENE.deploys, AGENT_SCENE.allow.title, AGENT_SCENE.unmarked.title, AGENT_SCENE.deny.title,
      AGENT_SCENE.form.title, AGENT_SCENE.plain.title].sort());
    const toast = t.find('notification', AGENT_SCENE.toast.title) as AgentEntry & { center: unknown; remainingMs: number | null };
    expect(toast.center).not.toBeNull();
    expect(toast.remainingMs).toBeNull();

    const marker = (title: string) => (t.find('center-notification', title) as AgentEntry & { action: { label: string; agent?: string } }).action;
    expect(marker(AGENT_SCENE.allow.title)).toMatchObject({ label: AGENT_SCENE.allow.label, agent: 'allow' });
    expect(marker(AGENT_SCENE.unmarked.title)).toMatchObject({ label: AGENT_SCENE.unmarked.label, agent: 'confirm' });
    expect(marker(AGENT_SCENE.deny.title)).toMatchObject({ label: AGENT_SCENE.deny.label, agent: 'deny' });
    expect(marker(AGENT_SCENE.form.title)).toMatchObject({ kind: 'form', label: AGENT_SCENE.form.label, agent: 'confirm' });
    expect(t.find('center-notification', AGENT_SCENE.deny.title).actions).not.toContain('press');

    const first = shape(snapshot);
    t.center.open();
    t.scene();
    expect(shape(t.agent.snapshot())).toEqual(first);
    expect(t.presses).toEqual([]);
  });

  it('counts a press by its name, and only the press that ran', async () => {
    const t = page();
    t.scene();
    const allowed = await t.agent.act({ steps: [{ ref: t.find('center-notification', AGENT_SCENE.allow.title).ref, action: 'press' }] });
    expect(allowed).toMatchObject({ ok: true });
    const unmarked = await t.agent.act({ steps: [{ ref: t.find('center-notification', AGENT_SCENE.unmarked.title).ref, action: 'press' }] });
    expect(unmarked).toMatchObject({ ok: false, error: { message: expect.stringContaining('Needs a person') } });
    expect(t.presses).toEqual([AGENT_SCENE.allow.press]);
  });
});

describe('laboratory center agent: presets', () => {
  it('take the ref from the snapshot: the center, a group, a notification that lists the verb', () => {
    const t = page();
    t.scene();
    const entries = t.agent.snapshot();
    const centerRef = entries.find(entry => entry.component === 'center')!.ref;
    const groupRef = t.find('center-group', AGENT_SCENE.group).ref;
    for (const key of ['open', 'close', 'clear-center']) expect(step(centerPreset(key, entries)).ref).toBe(centerRef);
    for (const key of ['expand', 'collapse', 'clear-group']) expect(step(centerPreset(key, entries)).ref).toBe(groupRef);
    expect(step(centerPreset('clear-group', entries)).action).toBe('clear');

    const press = step(centerPreset('press', entries));
    const pressed = entries.find(entry => entry.ref === press.ref)!;
    expect(pressed.actions).toContain('press');
    expect((pressed as { label?: string }).label).not.toBe(AGENT_SCENE.deny.title);
    expect(step(centerPreset('fill', entries))).toEqual({ ref: t.find('center-notification', AGENT_SCENE.form.title).ref, action: 'fill', args: [AGENT_SCENE.form.field, AGENT_FILL_VALUE] });
    expect(step(centerPreset('submit', entries)).ref).toBe(t.find('center-notification', AGENT_SCENE.form.title).ref);
    for (const preset of CENTER_PRESETS) expect(entries.some(entry => entry.ref === step(centerPreset(preset.key, entries)).ref)).toBe(true);
  });

  it('fall back to a ref of the right shape on an empty snapshot, and know every center verb', () => {
    expect(CENTER_PRESETS.map(preset => preset.verb).sort()).toEqual(
      ['cancel', 'clear', 'clear', 'close', 'collapse', 'dismiss', 'expand', 'fill', 'open', 'press', 'retry', 'show', 'submit']);
    expect(step(centerPreset('open', []))).toEqual({ ref: 'toaster:center', action: 'open' });
    expect(step(centerPreset('expand', []))).toEqual({ ref: 'toaster:group:1', action: 'expand' });
    expect(step(centerPreset('fill', []))).toEqual({ ref: 'toaster:1', action: 'fill', args: ['reply', AGENT_FILL_VALUE] });
    expect(() => centerPreset('nothing', [])).toThrow(TypeError);
  });

  it('the list shows who filled a field, never its value', async () => {
    const t = page();
    t.scene();
    const ref = t.find('center-notification', AGENT_SCENE.form.title).ref;
    expect(await t.agent.act({ steps: [{ ref, action: 'fill', args: [AGENT_SCENE.form.field, 'Secret words'] }] })).toMatchObject({ ok: true });
    const line = describeEntry(t.find('center-notification', AGENT_SCENE.form.title));
    expect(line).toContain('reply: filled by agent');
    expect(t.agent.snapshot().map(describeEntry).join('\n')).not.toContain('Secret words');
    expect(describeEntry(t.agent.snapshot().find(entry => entry.component === 'center')!)).toBe('Center · closed · panel mounted · 9 entries · 9 unseen · actions: open, clear');
  });
});
