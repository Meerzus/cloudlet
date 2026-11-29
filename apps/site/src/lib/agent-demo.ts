/*
 * What the demo of the Agents page shows and logs: the labels the scripted agent looks for, the
 * log's lines and the sample run. The card's first render, the page without JavaScript and the
 * page's Markdown read this module; the script itself is agent-demo-script.ts, which only the live
 * chunk loads, so the other docs pages do not carry it.
 */

/** What the demo puts on screen and the script looks for, by label. */
export const DEMO = {
  /** A command the app lets an agent press without a person (`agent: 'allow'`). */
  undoTitle: 'Email archived',
  undoLabel: 'Undo',
  /** A command with no marker: pressing it needs a person. */
  invoiceTitle: 'Invoice ready',
  invoiceLabel: 'Send to client',
  /** A tracked operation that can be cancelled. */
  uploadTitle: 'Uploading photos',
  /** A plain notification to close. */
  linkTitle: 'Link copied',
  picker: 'Accent color',
  palette: 'Brand palette',
  /**
   * The colors the demo starts from and the ones the agent sets and adds: `harmoniesOf` of a pastel
   * sky blue (hsl 200 50% 72%) — the accent and the palette start at it, the palette holds its
   * Analogous colors once the agent adds the third, and the agent's accent is its Complement.
   */
  accentStart: '#94c3db',
  paletteStart: ['#94c3db', '#a5bce3'],
  accent: '#dcb199',
  added: '#8dc7cb',
} as const;

/** Milliseconds between two calls, so a person can watch the page change. */
export const DEMO_PAUSE = 900;

export type DemoTool = 'cloudlet_snapshot' | 'cloudlet_act';
/** `person`: the call stopped because a step needs a person, the path the demo shows on purpose. */
export type DemoLineStatus = 'ok' | 'person' | 'error';

/** One line of the log: a tool call in words, and its JSON. */
export interface DemoLine {
  readonly tool: DemoTool;
  readonly phrase: string;
  readonly status: DemoLineStatus;
  readonly input?: unknown;
  readonly output?: unknown;
  /** What happened after the call, written by the page (the person pressed the action). */
  readonly note?: string;
}

/** What the person did about a step that needed them. */
export type PersonOutcome = 'pressed' | 'closed' | 'skipped';

export const PERSON_NOTES: Readonly<Record<PersonOutcome, string>> = {
  pressed: 'You pressed it, so the agent goes on.',
  closed: 'You closed it instead, so the agent goes on.',
  skipped: 'Skipped; the agent goes on without it.',
};

/** The log of a sample run: the card's first render, the page without JavaScript and its Markdown. */
export const SAMPLE_LOG: readonly DemoLine[] = [
  { tool: 'cloudlet_snapshot', phrase: 'Read 7 records: the Toaster, 4 notifications, a color picker and a palette', status: 'ok' },
  { tool: 'cloudlet_act', phrase: `Pressed “${DEMO.undoLabel}” on “${DEMO.undoTitle}”; dismissed “${DEMO.linkTitle}”`, status: 'ok' },
  { tool: 'cloudlet_act', phrase: `Cancelled “${DEMO.uploadTitle}”`, status: 'ok' },
  { tool: 'cloudlet_act', phrase: `Needs a person: “${DEMO.invoiceLabel}” on “${DEMO.invoiceTitle}”`, status: 'person', note: PERSON_NOTES.pressed },
  { tool: 'cloudlet_act', phrase: `Set “${DEMO.picker}” to ${DEMO.accent}; added ${DEMO.added} to “${DEMO.palette}”`, status: 'ok' },
  { tool: 'cloudlet_snapshot', phrase: 'Read 4 records: the Toaster, 1 notification, a color picker and a palette', status: 'ok' },
];

export const SAMPLE_SUMMARY = 'Done: 6 tool calls, 5 steps; one step waited for you.';

/** The demo in Markdown, for the page's `.md` and `llms-full.txt`: what it does and a sample log. */
export function agentDemoMarkdown(url: string): string {
  const lines = SAMPLE_LOG.map((line) => `- \`${line.tool}\` ${line.status === 'ok' ? '✓' : line.status === 'person' ? '⏸' : '✗'} ${line.phrase}${line.note ? ` — ${line.note}` : ''}`);
  return [
    `Live demo at ${url}: a scripted agent, no model, walks the bridge through its two tools on the page's own Toaster and a color picker and palette. It puts four notifications on screen ("${DEMO.undoTitle}" with "${DEMO.undoLabel}" marked \`agent: 'allow'\`, "${DEMO.invoiceTitle}" with an unmarked "${DEMO.invoiceLabel}", a cancellable "${DEMO.uploadTitle}" and "${DEMO.linkTitle}"), reads the snapshot, acts, and stops where a step needs a person: the Island opens on "${DEMO.invoiceTitle}" and the run waits until the visitor presses "${DEMO.invoiceLabel}" there (or skips). A sample log:`,
    lines.join('\n'),
    SAMPLE_SUMMARY,
  ].join('\n\n');
}
