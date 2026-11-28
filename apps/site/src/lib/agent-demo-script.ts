import type { AgentToolResult } from '@cloudlet/agent';
import { DEMO, type DemoLine, type DemoLineStatus, type DemoTool, type PersonOutcome } from './agent-demo';

/*
 * The scripted agent of the Agents page. It walks the bridge the way a model would, through its two
 * tools only: it reads `cloudlet_snapshot`, finds refs by the labels and actions in the JSON it got
 * back, and plans `cloudlet_act` calls. No DOM, no controller and no ref known in advance; the page
 * only puts the notifications on screen and waits for the person where the bridge says so.
 *
 * Loaded with the demo's live chunk only; types only from the bridge.
 */

/** The tools as the script calls them: `agent.callTool`. */
export type DemoCallTool = (name: string, input: unknown, options?: { readonly signal?: AbortSignal }) => Promise<AgentToolResult>;

export interface DemoOptions {
  /** Hears each call once its answer is in. */
  readonly onLine?: (line: DemoLine) => void;
  /** Awaited before every call after the first. */
  readonly pause?: () => Promise<void>;
  /** Passed to every call; an aborted run stops before its next call. */
  readonly signal?: AbortSignal;
  /** A step needs a person: wait until they pressed the action, closed it or skipped. */
  readonly waitForPerson?: (ref: string) => Promise<PersonOutcome>;
}

export interface DemoOutcome {
  readonly ok: boolean;
  /** One line: what the run did, or where and why it stopped. */
  readonly summary: string;
}

/** Only what the script reads from a record; anything else in the JSON is ignored. */
interface Entry {
  readonly ref: string;
  readonly component: string;
  readonly actions: readonly string[];
  readonly label?: string;
  readonly value?: string;
  readonly colors?: readonly string[];
  readonly action?: { readonly label?: string } | null;
}

interface Step {
  readonly ref: string;
  readonly action: string;
  readonly args?: readonly unknown[];
}

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;
const same = (a: string | undefined, b: string) => a?.toLowerCase() === b.toLowerCase();
const can = (entry: Entry | undefined, action: string) => entry?.actions.includes(action) === true;

/** A snapshot in words: how many records of which kind. */
export function describeSnapshot(entries: readonly Entry[]): string {
  const count = (component: string) => entries.filter((entry) => entry.component === component).length;
  const parts = [
    count('toaster') ? 'the Toaster' : null,
    plural(count('notification'), 'notification'),
    count('color-picker') ? 'a color picker' : null,
    count('color-palette') ? 'a palette' : null,
  ].filter((part): part is string => part !== null);
  const list = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts[0] ?? 'nothing';
  return `Read ${plural(entries.length, 'record')}: ${list}`;
}

/** One step in words, by the record it acts on. */
export function describeStep(step: Step, entry: Entry | undefined): string {
  const label = `“${entry?.label ?? step.ref}”`;
  const value = String(step.args?.[0] ?? '');
  switch (step.action) {
    case 'press': return `Pressed “${entry?.action?.label ?? 'the action'}” on ${label}`;
    case 'dismiss': return `Dismissed ${label}`;
    case 'cancel': return `Cancelled ${label}`;
    case 'set': return `Set ${label} to ${value}`;
    case 'add': return `Added ${value} to ${label}`;
    default: return `${step.action} on ${label}`;
  }
}

/** A `cloudlet_act` call in words: the steps it did, then the one it stopped at, if any. */
export function describeAct(steps: readonly Step[], output: AgentToolResult, find: (ref: string) => Entry | undefined): { phrase: string; status: DemoLineStatus } {
  if (!('steps' in output)) return { phrase: `Refused: ${'error' in output ? output.error.message : 'no answer'}`, status: 'error' };
  const done = output.steps.map(({ step }) => steps[step]).filter((step): step is Step => step !== undefined).map((step) => describeStep(step, find(step.ref)));
  const words = (list: readonly string[]) => list.map((phrase, index) => (index === 0 ? phrase : phrase[0]!.toLowerCase() + phrase.slice(1))).join('; ');
  if (output.ok) return { phrase: words(done), status: 'ok' };
  const failed = steps[output.error.step];
  const entry = failed && find(failed.ref);
  if (output.error.message.startsWith('Needs a person')) {
    return { phrase: words([...done, `Needs a person: “${entry?.action?.label ?? 'the action'}” on “${entry?.label ?? failed?.ref}”`]), status: 'person' };
  }
  return { phrase: words([...done, `Stopped at step ${output.error.step}: ${output.error.message}`]), status: 'error' };
}

class Cancelled extends Error {}

/**
 * The path of the demo: read; press "Undo" and dismiss "Link copied"; cancel the upload; press
 * "Send to client", which needs a person, and wait for them; set the picker and add to the palette;
 * read again.
 */
export async function runDemoScenario(callTool: DemoCallTool, options: DemoOptions = {}): Promise<DemoOutcome> {
  const { onLine, pause, signal, waitForPerson } = options;
  let calls = 0;
  let steps = 0;
  let waited = false;
  const known = new Map<string, Entry>();
  const find = (ref: string) => known.get(ref);
  const check = () => {
    if (signal?.aborted) throw new Cancelled();
  };
  const call = async (tool: DemoTool, input: unknown) => {
    if (calls > 0) await pause?.();
    check();
    calls += 1;
    const output = await callTool(tool, input, signal ? { signal } : undefined);
    check();
    return output;
  };
  const snapshot = async (): Promise<readonly Entry[] | string> => {
    const output = await call('cloudlet_snapshot', {});
    if (!('entries' in output)) {
      const message = 'error' in output ? output.error.message : 'no entries in the answer';
      onLine?.({ tool: 'cloudlet_snapshot', phrase: `Refused: ${message}`, status: 'error', input: {}, output });
      return message;
    }
    const entries = output.entries as readonly Entry[];
    for (const entry of entries) known.set(entry.ref, entry);
    onLine?.({ tool: 'cloudlet_snapshot', phrase: describeSnapshot(entries), status: 'ok', input: {}, output });
    return entries;
  };
  const act = async (group: readonly Step[]) => {
    const input = { steps: group };
    const output = await call('cloudlet_act', input);
    const line = describeAct(group, output, find);
    onLine?.({ ...line, tool: 'cloudlet_act', input, output });
    if ('steps' in output) steps += output.steps.length;
    return { output, status: line.status };
  };

  try {
    const entries = await snapshot();
    if (typeof entries === 'string') return { ok: false, summary: `cloudlet_snapshot failed: ${entries}` };
    const notifications = entries.filter((entry) => entry.component === 'notification');
    const byTitle = (title: string, verb: string) => notifications.find((entry) => entry.label === title && can(entry, verb));
    const undo = byTitle(DEMO.undoTitle, 'press');
    const link = byTitle(DEMO.linkTitle, 'dismiss');
    const upload = byTitle(DEMO.uploadTitle, 'cancel');
    const invoice = byTitle(DEMO.invoiceTitle, 'press');
    const picker = entries.find((entry) => entry.component === 'color-picker' && entry.label === DEMO.picker && can(entry, 'set'));
    const palette = entries.find((entry) => entry.component === 'color-palette' && entry.label === DEMO.palette && can(entry, 'add'));
    if (!undo || !link || !upload || !invoice || !picker || !palette) return { ok: false, summary: 'The page is not ready: something the agent looks for is not in the snapshot.' };

    for (const group of [
      [{ ref: undo.ref, action: 'press' }, { ref: link.ref, action: 'dismiss' }],
      [{ ref: upload.ref, action: 'cancel' }],
    ]) {
      const { status } = await act(group);
      if (status !== 'ok') return { ok: false, summary: 'The agent stopped: the log says why.' };
    }

    // The default path: the agent has no allow, so this press goes to the person.
    const { status } = await act([{ ref: invoice.ref, action: 'press' }]);
    if (status === 'person') {
      waited = true;
      await waitForPerson?.(invoice.ref);
      check();
    } else if (status === 'error') return { ok: false, summary: 'The agent stopped: the log says why.' };

    const colors = await act([
      { ref: picker.ref, action: 'set', args: [DEMO.accent] },
      { ref: palette.ref, action: 'add', args: [DEMO.added] },
    ]);
    if (colors.status !== 'ok') return { ok: false, summary: 'The agent stopped: the log says why.' };

    const after = await snapshot();
    if (typeof after === 'string') return { ok: false, summary: `cloudlet_snapshot failed: ${after}` };
    const shown = (ref: string) => after.find((entry) => entry.ref === ref);
    const right = same(shown(picker.ref)?.value, DEMO.accent) && shown(palette.ref)?.colors?.some((color) => same(color, DEMO.added)) === true;
    if (!right) return { ok: false, summary: 'The steps ran, but the page does not show the new colors.' };
    return { ok: true, summary: `Done: ${plural(calls, 'tool call')}, ${plural(steps, 'step')}${waited ? '; one step waited for you' : ''}.` };
  } catch (error) {
    if (error instanceof Cancelled) return { ok: false, summary: `Stopped after ${plural(calls, 'tool call')}.` };
    throw error;
  }
}
