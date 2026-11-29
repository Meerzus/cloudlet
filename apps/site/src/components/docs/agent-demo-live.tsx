'use client';

import { createAgent } from '@cloudlet/agent';
import type { NotificationHandle, OperationHandle } from '@cloudlet/toast';
import { toasterAgent } from '@cloudlet/toast/agent';
import { useCallback, useEffect, useRef, useState } from 'react';
import { usePageNotifications } from '@/components/site/notifications';
import { ColorPalette } from '@/components/ui/color-palette/color-palette';
import { useColorPaletteAgent } from '@/components/ui/color-palette/color-palette-agent';
import { ColorPicker } from '@/components/ui/color-picker/color-picker';
import { useColorPickerAgent } from '@/components/ui/color-picker/color-picker-agent';
import { DEMO, DEMO_PAUSE, PERSON_NOTES, SAMPLE_LOG, type DemoLine, type PersonOutcome } from '@/lib/agent-demo';
import { runDemoScenario } from '@/lib/agent-demo-script';
import { DOCS_UI } from '@/lib/docs-ui-strings';
import { AgentDemoFrame, StageItem } from './agent-demo';

const STRINGS = DOCS_UI.agentDemo;

type Phase = 'idle' | 'running' | 'waiting' | 'done';

/** Resolves after `ms`, or at once when `signal` aborts (the caller checks it next). */
function delay(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(done, ms);
    signal.addEventListener('abort', done, { once: true });
    function done() {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    }
  });
}

/**
 * The live part of the demo, a chunk of its own: an agent of the page's own, the page Toaster
 * connected through `toasterAgent`, the picker and the palette through their hooks, and the script,
 * which reaches all three through `agent.callTool` only. The agent has no `allow`: a press that
 * needs a person goes to the person, and the run waits for them.
 */
export default function AgentDemoLive({ autoRun }: { autoRun: boolean }) {
  const cloudlet = usePageNotifications();
  const [agent] = useState(() => createAgent());
  useEffect(() => (cloudlet ? agent.connect(toasterAgent(cloudlet)) : undefined), [agent, cloudlet]);

  const [accent, setAccent] = useState<string>(DEMO.accentStart);
  const [colors, setColors] = useState<readonly string[]>(DEMO.paletteStart);
  const picker = useColorPickerAgent(agent, { color: accent, onChange: setAccent, labels: { open: DEMO.picker } }, { name: 'accent', label: DEMO.picker });
  const palette = useColorPaletteAgent(agent, { colors, onChange: setColors, max: 4, labels: { group: DEMO.palette } }, { name: 'brand', label: DEMO.palette });

  const [phase, setPhase] = useState<Phase>('idle');
  const [lines, setLines] = useState<readonly DemoLine[] | null>(null);
  const [status, setStatus] = useState<string>(STRINGS.idle);
  const run = useRef<{ readonly controller: AbortController; skip: (() => void) | null } | null>(null);
  /** The notifications this demo put on the page Toaster, closed when the page is left. */
  const shown = useRef<NotificationHandle[]>([]);
  /** Its upload, withdrawn when the page is left: it never finishes by itself. */
  const uploads = useRef<OperationHandle<never>[]>([]);
  const logRef = useRef<HTMLOListElement>(null);

  /** What an app would show: four notifications on the page's own Toaster, the colors back at the start. */
  const prepare = useCallback(() => {
    if (!cloudlet) return;
    cloudlet.clear();
    setAccent(DEMO.accentStart);
    setColors(DEMO.paletteStart);
    const keep = (result: { status: string; handle?: NotificationHandle }) => {
      if (result.handle) shown.current.push(result.handle);
    };
    keep(cloudlet.show({ title: DEMO.linkTitle, duration: null, attention: 'stack' }));
    const upload = cloudlet.track(
      // Never finishes by itself: the agent cancels it, through the operation's own signal.
      ({ signal }) => new Promise<never>((_, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      }),
      {
        pending: { title: DEMO.uploadTitle, attention: 'stack' },
        success: { title: 'Photos uploaded', attention: 'stack' },
        error: { title: 'Upload failed', attention: 'stack' },
        cancelled: { title: 'Upload cancelled', duration: null, attention: 'stack' },
      },
    );
    uploads.current.push(upload);
    const handle = upload.getSnapshot().notification;
    if (handle) shown.current.push(handle);
    keep(cloudlet.show({
      title: DEMO.invoiceTitle,
      duration: null,
      attention: 'stack',
      // No agent marker: pressing it needs a person.
      action: { kind: 'command', label: DEMO.invoiceLabel, run: () => new Promise<void>((resolve) => setTimeout(resolve, 600)) },
    }));
    keep(cloudlet.show({
      title: DEMO.undoTitle,
      duration: null,
      attention: 'stack',
      action: { kind: 'command', label: DEMO.undoLabel, agent: 'allow', run: () => {} },
    }));
  }, [cloudlet]);

  const start = useCallback(async () => {
    if (!cloudlet) return;
    run.current?.controller.abort();
    const controller = new AbortController();
    const current: { readonly controller: AbortController; skip: (() => void) | null } = { controller, skip: null };
    run.current = current;
    const { signal } = controller;
    setLines([]);
    setPhase('running');
    setStatus(STRINGS.running);
    prepare();
    // Let the notifications and the reset colors land before the agent reads the page.
    await delay(400, signal);

    const waitForPerson = (ref: string) => new Promise<PersonOutcome>((resolve) => {
      setPhase('waiting');
      setStatus(STRINGS.waiting(DEMO.invoiceLabel));
      const finish = (outcome: PersonOutcome) => {
        unsubscribe();
        signal.removeEventListener('abort', skip);
        current.skip = null;
        // Stop (or leaving the page) ends the wait too, but the agent does not go on: no note then.
        if (!signal.aborted) {
          setLines((list) => (list ? list.map((line, index) => (index === list.length - 1 ? { ...line, note: PERSON_NOTES[outcome] } : line)) : list));
          setPhase('running');
          setStatus(STRINGS.running);
        }
        resolve(outcome);
      };
      const skip = () => finish('skipped');
      // The person's own press (or close) of that notification, as the bridge hears it.
      const unsubscribe = agent.subscribe((changes) => {
        for (const change of changes) {
          if (change.ref !== ref || change.source !== 'user') continue;
          if (change.key === 'action' && change.value === 'pending') return finish('pressed');
          if (change.key === 'present' && change.value === false) return finish('closed');
        }
      });
      signal.addEventListener('abort', skip, { once: true });
      current.skip = skip;
    });

    const outcome = await runDemoScenario(agent.callTool, {
      signal,
      pause: () => delay(DEMO_PAUSE, signal),
      onLine: (line) => setLines((list) => [...(list ?? []), line]),
      waitForPerson,
    });
    if (run.current !== current) return;
    run.current = null;
    setPhase('done');
    setStatus(outcome.summary);
  }, [agent, cloudlet, prepare]);

  // Run pressed before the chunk arrived: start once the page Toaster exists.
  const started = useRef(false);
  useEffect(() => {
    if (!autoRun || started.current || !cloudlet) return;
    started.current = true;
    void start();
    // A remount in development stops that run; the next mount starts it again.
    return () => {
      started.current = false;
    };
  }, [autoRun, cloudlet, start]);

  // Leaving the page stops the run and closes what the demo showed on the page Toaster, which stays.
  useEffect(() => () => {
    run.current?.controller.abort();
    run.current = null;
    for (const upload of uploads.current) upload.cancel();
    for (const handle of shown.current) cloudlet?.dismiss(handle);
    uploads.current = [];
    shown.current = [];
  }, [cloudlet]);

  // New lines scroll the log, not the page.
  useEffect(() => {
    const log = logRef.current;
    if (log && lines?.length) log.scrollTop = log.scrollHeight;
  }, [lines]);

  const busy = phase === 'running' || phase === 'waiting';
  return (
    <AgentDemoFrame
      logRef={logRef}
      stage={
        <>
          <StageItem label={DEMO.picker}>
            <ColorPicker {...picker} />
          </StageItem>
          <StageItem label={DEMO.palette}>
            <ColorPalette {...palette} />
          </StageItem>
        </>
      }
      status={status}
      actions={
        <>
          {phase === 'waiting' ? (
            <button type="button" className="docs-demo-trigger" onClick={() => run.current?.skip?.()}>
              {STRINGS.skip}
            </button>
          ) : null}
          <button
            type="button"
            className="docs-demo-trigger agent-demo-run"
            disabled={!cloudlet}
            onClick={() => {
              if (busy) run.current?.controller.abort();
              else void start();
            }}
          >
            {busy ? STRINGS.stop : phase === 'done' ? STRINGS.runAgain : STRINGS.run}
          </button>
        </>
      }
      lines={lines ?? SAMPLE_LOG}
      sample={lines === null}
    />
  );
}
