import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import type { ReactNode } from 'react';
import type { Agent, AgentEntry } from '@cloudlet/agent';
import type { ReactCloudletController } from '@cloudlet/toast';
import { toasterAgent } from '@cloudlet/toast/agent';
import type { NotificationCenterController } from '@cloudlet/toast/center';
import type { AllowGate } from './agent-allow.js';
import { AgentSteps, CHANGE_LIMIT, useAgentChanges } from './agent-panel.js';
import type { PresetRow } from './agent-panel.js';
import { AGENT_SCENE, CENTER_PRESETS, SCENE_PRESSES, centerPreset, describeEntry, isCenter, placeAgentScene } from './center-agent.js';
import type { ScenePress } from './center-agent.js';

const PRESETS: readonly PresetRow[] = [
  { label: 'Center step presets', items: CENTER_PRESETS.map(preset => ({ key: preset.key, label: preset.label, make: (entries: readonly AgentEntry[]) => centerPreset(preset.key, entries) })) },
];
const initial = (entries: readonly AgentEntry[]) => centerPreset('open', entries);
const PRESS_LABELS: Record<ScenePress, string> = { undo: AGENT_SCENE.allow.label, restore: AGENT_SCENE.unmarked.label, delete: AGENT_SCENE.deny.label, send: AGENT_SCENE.form.label };
const NO_PRESSES: Record<ScenePress, number> = { undo: 0, restore: 0, delete: 0, send: 0 };

/**
 * `?fixture=center&agent=1`: the page's own agent reads this controller and its center through
 * `toasterAgent(controller, { center })`, connected while the section is mounted (a new controller
 * and center from "Group by" or "Persist" mount a new section, so the adapter follows them).
 */
export function CenterAgentSection({ agent, gate, controller, center }: {
  agent: Agent; gate: AllowGate; controller: ReactCloudletController; center: NotificationCenterController<ReactNode>;
}) {
  const component = useMemo(() => toasterAgent(controller, { center }), [controller, center]);
  useEffect(() => agent.connect(component), [agent, component]);
  const entries = useSyncExternalStore(agent.subscribe, agent.snapshot, agent.snapshot);
  const changes = useAgentChanges(agent);
  const [presses, setPresses] = useState(NO_PRESSES);
  const press = (name: ScenePress) => setPresses(current => ({ ...current, [name]: current[name] + 1 }));
  const scene = () => {
    setPresses(NO_PRESSES);
    placeAgentScene(controller, center, press);
  };
  const record = entries.find(isCenter);

  return <section aria-labelledby="center-agent-title" data-lab-keep-island="" className="center-agent" data-testid="center-agent">
    <h2 id="center-agent-title">Agent</h2>
    <p className="note">The page&apos;s own <code>createAgent()</code> reads this controller and its center through <code>toasterAgent(controller, {'{ center }'})</code>: the Toaster, its toasts, the center, its groups and the notifications that left for it, one ref each for life. Form values never reach it; a field says only whether it is filled and by whom. <code>window.__cloudletLab.callTool</code> is the same agent&apos;s tools.</p>
    <p className="note">Agent scene clears the Toaster and the center and puts in, with no timers: the group &ldquo;{AGENT_SCENE.group}&rdquo; ({AGENT_SCENE.deploys.join(', ')}), &ldquo;{AGENT_SCENE.allow.title}&rdquo; with &ldquo;{AGENT_SCENE.allow.label}&rdquo; marked <code>agent: &apos;allow&apos;</code>, &ldquo;{AGENT_SCENE.unmarked.title}&rdquo; with &ldquo;{AGENT_SCENE.unmarked.label}&rdquo; and no marker, &ldquo;{AGENT_SCENE.deny.title}&rdquo; with &ldquo;{AGENT_SCENE.deny.label}&rdquo; marked <code>deny</code>, the form &ldquo;{AGENT_SCENE.form.title}&rdquo; (&ldquo;{AGENT_SCENE.form.label}&rdquo;), &ldquo;{AGENT_SCENE.plain.title}&rdquo;, and the live toast &ldquo;{AGENT_SCENE.toast.title}&rdquo;, which stays until the center opens. Pressed below counts every run of those buttons, by anyone.</p>
    <div className="controls">
      <button type="button" data-testid="center-agent-scene" onClick={scene}>Agent scene</button>
    </div>
    <output data-testid="center-agent-presses" {...Object.fromEntries(SCENE_PRESSES.map(name => [`data-${name}`, presses[name]]))}>
      Pressed: {SCENE_PRESSES.map(name => `${PRESS_LABELS[name]} ${presses[name]}`).join(' · ')}
    </output>
    <output data-testid="center-agent-summary" data-entries={entries.length} data-open={record?.open ?? false} data-mounted={record?.mounted ?? false}
      data-count={record?.count ?? 0} data-unseen={record?.unseen ?? 0}>
      {entries.length} records · center {record ? `${record.open ? 'open' : 'closed'} · ${record.count} entries · ${record.unseen} unseen` : 'not connected'}
    </output>
    <h3>Snapshot</h3>
    <ol className="center-agent-entries" data-testid="center-agent-entries" tabIndex={0} aria-label="Agent snapshot records">
      {entries.length === 0 ? <li className="note">No records.</li> : entries.map(entry =>
        <li key={entry.ref} data-ref={entry.ref} data-component={entry.component} data-label={'label' in entry && typeof entry.label === 'string' ? entry.label : undefined}>
          <code>{entry.ref}</code> {describeEntry(entry)}
        </li>)}
    </ol>
    <details className="center-agent-json">
      <summary>Snapshot as JSON</summary>
      <pre data-testid="center-agent-snapshot" tabIndex={0}>{JSON.stringify(entries, null, 2)}</pre>
    </details>
    <h3>Steps</h3>
    <p className="note">Presets put one step into the call with a ref from the current snapshot. Pressing or submitting follows the action&apos;s <code>agent</code> marker; clearing a group or the whole center needs the app&apos;s approval (the allow switch), and without it the result says &ldquo;Needs a person&rdquo; and the center opens for them. <code>deny</code> never runs.</p>
    <AgentSteps agent={agent} gate={gate} entries={entries} presets={PRESETS} initial={initial} testId="center-agent-steps" />
    <details open className="center-agent-changes">
      <summary>Changes · newest first · last {CHANGE_LIMIT}</summary>
      <p className="note">What <code>agent.subscribe</code> receives: the ref, the key, the value before and after, the reason and who changed it.</p>
      <ol className="fixture-log" data-testid="center-agent-changes" tabIndex={0} aria-label="Agent change records">
        {changes.length === 0 ? <li>No changes yet.</li> : changes.map(({ id, change }) =>
          <li key={id} data-ref={change.ref} data-key={change.key} data-source={change.source}>
            {change.ref}{change.label ? ` "${change.label}"` : ''} · {change.key}: {JSON.stringify(change.previous)} → {JSON.stringify(change.value)}{change.reason ? ` · ${change.reason}` : ''} · {change.source}
          </li>)}
      </ol>
    </details>
  </section>;
}
