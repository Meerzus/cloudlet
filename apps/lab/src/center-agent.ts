import type { ReactNode } from 'react';
import type { AgentEntry } from '@cloudlet/agent';
import type { CloudletController, CommandAction, FormAction } from '@cloudlet/toast';
import type { CenterEntry, CenterGroupEntry, CenterNotificationEntry, NotificationEntry, ToasterCenterAgentEntry, ToasterEntry } from '@cloudlet/toast/agent';
import type { NotificationCenterController } from '@cloudlet/toast/center';

/**
 * The center page's "Agent" section: step presets for the center's verbs and the "Agent scene".
 * Nothing here renders, so the unit tests read it without a browser.
 */

type Entry = ToasterCenterAgentEntry;
const is = <C extends Entry['component']>(component: C) =>
  (entry: AgentEntry): entry is AgentEntry & Extract<Entry, { component: C }> => entry.component === component;
export const isCenter = is('center') as (entry: AgentEntry) => entry is AgentEntry & CenterEntry;
export const isCenterGroup = is('center-group') as (entry: AgentEntry) => entry is AgentEntry & CenterGroupEntry;
export const isCenterNotification = is('center-notification') as (entry: AgentEntry) => entry is AgentEntry & CenterNotificationEntry;

/** The value the `fill` preset writes. */
export const AGENT_FILL_VALUE = 'Hello from the agent';

type Target = 'center' | 'center-group' | 'center-notification';
/** One preset button: `key` names it, `verb` is the step's action, `target` the kind of record it goes to. */
export interface CenterPreset { readonly key: string; readonly label: string; readonly verb: string; readonly target: Target }
export const CENTER_PRESETS: readonly CenterPreset[] = [
  { key: 'open', label: 'open', verb: 'open', target: 'center' },
  { key: 'close', label: 'close', verb: 'close', target: 'center' },
  { key: 'clear-center', label: 'clear · center', verb: 'clear', target: 'center' },
  { key: 'expand', label: 'expand', verb: 'expand', target: 'center-group' },
  { key: 'collapse', label: 'collapse', verb: 'collapse', target: 'center-group' },
  { key: 'clear-group', label: 'clear · group', verb: 'clear', target: 'center-group' },
  ...['show', 'dismiss', 'fill', 'press', 'submit', 'cancel', 'retry'].map(verb => ({ key: verb, label: verb, verb, target: 'center-notification' as const })),
];

/** The ref a preset falls back to while no record of its kind is in the snapshot. */
const FALLBACK: Record<Target, string> = { 'center': 'toaster:center', 'center-group': 'toaster:group:1', 'center-notification': 'toaster:1' };

/**
 * One step for a preset, as the JSON of an `act` call: the first record of the preset's kind that
 * lists the verb now (else the first of that kind at all), and for `fill` the first field of its
 * form that nobody has filled yet.
 */
export function centerPreset(key: string, entries: readonly AgentEntry[]): string {
  const preset = CENTER_PRESETS.find(item => item.key === key);
  if (!preset) throw new TypeError(`No preset "${key}"`);
  const candidates = entries.filter(entry => entry.component === preset.target);
  const target = candidates.find(entry => entry.actions.includes(preset.verb)) ?? candidates[0];
  const step: { ref: string; action: string; args?: unknown[] } = { ref: target?.ref ?? FALLBACK[preset.target], action: preset.verb };
  if (preset.verb === 'fill') {
    const fields = target && isCenterNotification(target) ? target.action?.fields ?? [] : [];
    step.args = [(fields.find(field => !field.filled) ?? fields[0])?.name ?? 'reply', AGENT_FILL_VALUE];
  }
  return JSON.stringify({ steps: [step] }, null, 2);
}

/**
 * One line of the entries list. A form shows only whether each field is filled and by whom: its
 * values never reach the snapshot, so the list cannot show them either.
 */
export function describeEntry(entry: AgentEntry): string {
  const actions = `actions: ${entry.actions.join(', ') || 'none'}`;
  const record = entry as AgentEntry & Entry;
  switch (record.component) {
    case 'toaster': {
      const toaster = record as ToasterEntry;
      return [`Toaster`, toaster.island.open ? `Island open on ${toaster.island.current ?? '—'}` : 'Island closed', count(toaster.count, 'toast', 'toasts'), toaster.mounted ? 'mounted' : 'not mounted', actions].join(' · ');
    }
    case 'center': {
      const center = record as CenterEntry;
      return ['Center', center.open ? 'open' : 'closed', center.mounted ? 'panel mounted' : 'no panel', count(center.count, 'entry', 'entries'), `${center.unseen} unseen`, actions].join(' · ');
    }
    case 'center-group': {
      const group = record as CenterGroupEntry;
      return [`Group "${group.label}"`, count(group.count, 'entry', 'entries'), `${group.unseen} unseen`, group.expanded ? 'expanded' : 'collapsed', `entries: ${group.entries.join(', ')}`, actions].join(' · ');
    }
    case 'notification': {
      const toast = record as NotificationEntry & { readonly center?: { readonly group: string | null; readonly unseen: boolean } | null };
      const place = toast.center === undefined ? [] : toast.center === null ? ['stays out of the center'] : [`goes to the center${toast.center.group ? ` in ${toast.center.group}` : ''}`];
      return ['Toast', toast.kind, `"${toast.label}"`, toast.text ?? 'no description', ...place, ...describeAction(toast.action), actions].join(' · ');
    }
    case 'center-notification': {
      const item = record as CenterNotificationEntry;
      return ['In the center', item.kind, `"${item.label}"`, item.text ?? 'no description', item.time, item.unseen ? 'unseen' : 'seen', item.group ? `group ${item.group}` : 'alone',
        ...(item.operation ? [`operation ${item.operation.status}`] : []), ...describeAction(item.action), actions].join(' · ');
    }
    default: return [entry.component, entry.ref, actions].join(' · ');
  }
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function describeAction(action: NotificationEntry['action']): string[] {
  if (!action) return [];
  const marker = action.kind === 'link' ? '' : ` (agent: ${action.agent ?? 'confirm'})`;
  const head = `${action.kind} "${action.label}"${marker}${action.status === 'idle' ? '' : ` ${action.status}`}`;
  const fields = (action.fields ?? []).map(field => `${field.name}: ${field.filled ? `filled by ${field.filledBy ?? 'nobody'}` : 'empty'}`);
  return [head, ...fields];
}

/** What the scene's buttons count when they run, by whoever pressed them. */
export const SCENE_PRESSES = ['undo', 'restore', 'delete', 'send'] as const;
export type ScenePress = typeof SCENE_PRESSES[number];

/**
 * The "Agent scene", titles fixed so tests and a model's run find them: a group "Deploys" of three,
 * a command an agent may press, one without a marker (a person must approve), one marked `deny`, a
 * reply form, a plain notification, and one live toast that goes to the center when it opens.
 */
export const AGENT_SCENE = {
  group: 'Deploys',
  deploys: ['Deploy started', 'Health checks passed', 'Deploy finished'],
  allow: { title: 'Message archived', label: 'Undo', press: 'undo' },
  unmarked: { title: 'File moved to trash', label: 'Restore', press: 'restore' },
  deny: { title: 'Workspace deletion requested', label: 'Delete now', press: 'delete' },
  form: { title: 'Anna asks', label: 'Send', field: 'reply', press: 'send' },
  plain: { title: 'Storage almost full' },
  toast: { title: 'Upload finished' },
} as const;

const MINUTE = 60 * 1000;
type SceneController = Pick<CloudletController<ReactNode>, 'show' | 'clear'>;
type SceneCenter = Pick<NotificationCenterController<ReactNode>, 'add' | 'clear' | 'close'>;
const text = (value: string) => ({ kind: 'text' as const, text: value });

/**
 * Clears the Toaster and the center, closes the center and puts the scene in, without timers: the
 * center's records go straight in with `add` (times a few minutes back, in a fixed order), the
 * toast stays in the Toaster (`duration: null`) until the center opens. Each button calls `press`
 * with its name when it runs.
 */
export function placeAgentScene(controller: SceneController, center: SceneCenter, press: (name: ScenePress) => void, now = Date.now()) {
  controller.clear();
  center.clear();
  center.close();
  const command = (label: string, name: ScenePress, agent?: CommandAction['agent']): CommandAction =>
    ({ kind: 'command', label, run: () => { press(name); }, ...(agent ? { agent } : {}) });
  const form: FormAction = { kind: 'form', label: AGENT_SCENE.form.label, fields: [{ name: AGENT_SCENE.form.field, kind: 'text', label: 'Reply', required: true }], run: () => { press('send'); } };
  const descriptions = ['production · build 483', 'production · 12 of 12 instances', 'production · build 483 is live'] as const;
  const kinds = ['info', 'success', 'success'] as const;
  const results = [
    ...AGENT_SCENE.deploys.map((title, index) => center.add({ id: `scene-deploy-${index + 1}`, title, description: text(descriptions[index]!), kind: kinds[index]!, group: AGENT_SCENE.group, time: now - (32 - index) * MINUTE })),
    center.add({ id: 'scene-plain', title: AGENT_SCENE.plain.title, description: text('92 % of 50 GB used.'), kind: 'warning', time: now - 10 * MINUTE }),
    center.add({ id: 'scene-deny', title: AGENT_SCENE.deny.title, description: text('Only a person may confirm it.'), time: now - 7 * MINUTE, action: command(AGENT_SCENE.deny.label, 'delete', 'deny') }),
    center.add({ id: 'scene-unmarked', title: AGENT_SCENE.unmarked.title, description: text('report.pdf'), time: now - 6 * MINUTE, action: command(AGENT_SCENE.unmarked.label, 'restore') }),
    center.add({ id: 'scene-allow', title: AGENT_SCENE.allow.title, description: text('The thread moved to the archive.'), time: now - 5 * MINUTE, action: command(AGENT_SCENE.allow.label, 'undo', 'allow') }),
    center.add({ id: 'scene-form', title: AGENT_SCENE.form.title, description: text('Are you coming tonight?'), time: now - 4 * MINUTE, action: form }),
    controller.show({ id: 'scene-toast', title: AGENT_SCENE.toast.title, description: text('report.pdf is ready.'), kind: 'success', duration: null, attention: 'stack' }),
  ];
  return results;
}
