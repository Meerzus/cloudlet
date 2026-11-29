import { createAgent, type AgentComponent, type AgentEntry } from '@cloudlet/agent';
import { createCloudlet } from '../../packages/toast/src/index';
import { describe, expect, it } from 'vitest';
import { toasterAgent } from '../../packages/toast/src/agent';
import { agentDemoMarkdown, DEMO, SAMPLE_LOG, SAMPLE_SUMMARY, type DemoLine } from '../../apps/site/src/lib/agent-demo';
import { describeSnapshot, runDemoScenario } from '../../apps/site/src/lib/agent-demo-script';
import { harmoniesOf } from '../../apps/site/src/lib/harmonies';

/**
 * The scripted agent of the Agents page against the real bridge and the real Toaster adapter: it
 * finds its refs in what the tools answer, takes the path of the sample log, and stops where a
 * press needs a person until the page says the person acted.
 */

/** A color component by hand, with the verb the demo uses: what the picker's and the palette's hooks hand the bridge. */
function colorComponent(name: string, entry: () => AgentEntry, apply: (action: string, value: string) => void): AgentComponent {
  const listeners = new Set<() => void>();
  return {
    protocol: 1,
    name,
    snapshot: () => [entry()],
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    check: (step) => (entry().actions.includes(step.action) ? { available: true, permission: 'allow' } : { available: false }),
    run: (step) => {
      apply(step.action, String(step.args[0]));
      for (const listener of listeners) listener();
      return { status: 'done' };
    },
  };
}

/** The demo's page: the notifications of `prepare`, a picker and a palette. */
function page() {
  const cloudlet = createCloudlet();
  const agent = createAgent();
  agent.connect(toasterAgent(cloudlet));
  let accent: string = DEMO.accentStart;
  let colors: string[] = [...DEMO.paletteStart];
  agent.connect(colorComponent('accent', () => ({ ref: 'accent', component: 'color-picker', actions: ['set'], label: DEMO.picker, value: accent }), (_, value) => { accent = value; }));
  agent.connect(colorComponent('brand', () => ({ ref: 'brand', component: 'color-palette', actions: ['set', 'add', 'remove'], label: DEMO.palette, colors }), (_, value) => { colors = [...colors, value]; }));
  cloudlet.show({ title: DEMO.linkTitle, duration: null });
  cloudlet.track(({ signal }) => new Promise<never>((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true })), {
    pending: { title: DEMO.uploadTitle }, success: { title: 'Photos uploaded' }, error: { title: 'Upload failed' }, cancelled: { title: 'Upload cancelled', duration: null },
  });
  cloudlet.show({ title: DEMO.invoiceTitle, duration: null, action: { kind: 'command', label: DEMO.invoiceLabel, run: () => {} } });
  cloudlet.show({ title: DEMO.undoTitle, duration: null, action: { kind: 'command', label: DEMO.undoLabel, agent: 'allow', run: () => {} } });
  return { cloudlet, agent };
}

describe('the Agents page demo', () => {
  it('walks the path of the sample log through the tools and waits for the person on the unmarked press', async () => {
    const { cloudlet, agent } = page();
    const lines: DemoLine[] = [];
    const waited: string[] = [];
    const outcome = await runDemoScenario(agent.callTool, {
      onLine: (line) => lines.push(line),
      // Stands in for the person: their press closes the invoice, as a successful command does.
      waitForPerson: async (ref) => {
        waited.push(ref);
        const handle = cloudlet.getSnapshot().notifications.find((notification) => notification.content.title === DEMO.invoiceTitle)?.handle;
        if (handle) cloudlet.dismiss(handle);
        return 'pressed';
      },
    });
    expect(outcome).toEqual({ ok: true, summary: SAMPLE_SUMMARY });
    expect(lines.map(({ tool, phrase, status }) => ({ tool, phrase, status }))).toEqual(SAMPLE_LOG.map(({ tool, phrase, status }) => ({ tool, phrase, status })));
    // The ref came from the snapshot: the invoice's, which the bridge did not press.
    expect(waited).toEqual([expect.stringMatching(/^toaster:\d+$/u)]);
    expect(lines[3]?.input).toEqual({ steps: [{ ref: waited[0], action: 'press' }] });
    expect(lines[3]?.output).toMatchObject({ ok: false, error: { message: expect.stringMatching(/^Needs a person/u) } });
    cloudlet.dispose();
  });

  it('stops before its next call once cancelled', async () => {
    const { cloudlet, agent } = page();
    const controller = new AbortController();
    const outcome = await runDemoScenario(agent.callTool, {
      signal: controller.signal,
      onLine: () => controller.abort(),
    });
    expect(outcome.ok).toBe(false);
    expect(outcome.summary).toBe('Stopped after 1 tool call.');
    cloudlet.dispose();
  });

  it('says the page is not ready when what it looks for is missing', async () => {
    const agent = createAgent();
    const outcome = await runDemoScenario(agent.callTool);
    expect(outcome).toEqual({ ok: false, summary: 'The page is not ready: something the agent looks for is not in the snapshot.' });
  });

  it('describes a snapshot by kinds and writes the demo as Markdown', () => {
    expect(describeSnapshot([{ ref: 't', component: 'toaster', actions: [] }, { ref: 't:1', component: 'notification', actions: [] }])).toBe('Read 2 records: the Toaster and 1 notification');
    const markdown = agentDemoMarkdown('https://cloudlet.dev/docs/agents#demo');
    expect(markdown).toContain('https://cloudlet.dev/docs/agents#demo');
    for (const line of SAMPLE_LOG) expect(markdown).toContain(line.phrase);
    expect(markdown).toContain(SAMPLE_SUMMARY);
    expect(markdown).toContain(DEMO.accent);
    expect(markdown).toContain(DEMO.added);
  });

  it('takes its colors from the harmonies of its start color: Analogous in the palette, the Complement for the accent', () => {
    const harmony = (id: string) => harmoniesOf(DEMO.accentStart).find((entry) => entry.id === id)?.colors;
    const [base, below, above] = harmony('analogous') ?? [];
    expect(DEMO.paletteStart).toEqual([base, above]);
    expect(DEMO.added).toBe(below);
    expect(DEMO.accent).toBe(harmony('complement')?.[1]);
    expect(DEMO.accentStart).toBe(base);
  });
});
