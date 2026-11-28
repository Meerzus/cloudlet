'use client';

import { Check, Hand, X } from 'lucide-react';
import { lazy, Suspense, useEffect, useRef, useState, type ReactNode, type Ref } from 'react';
import { DEMO, SAMPLE_LOG, type DemoLine } from '@/lib/agent-demo';
import { DOCS_UI } from '@/lib/docs-ui-strings';

const STRINGS = DOCS_UI.agentDemo;

/*
 * The live demo of the Agents page. This file is the card itself, rendered on the server: the
 * stage with stand-ins for the picker and the palette, the Run button and the log of a sample run,
 * which is also what a reader without JavaScript sees. The bridge, the adapters and the script are
 * a separate chunk (agent-demo-live.tsx), loaded when the card nears the screen or Run is pressed;
 * it renders the same frame, so nothing moves when it arrives.
 */

const loadLive = () => import('./agent-demo-live');
const AgentDemoLive = lazy(loadLive);

export function AgentDemo() {
  const root = useRef<HTMLDivElement>(null);
  const [load, setLoad] = useState(false);
  const [autoRun, setAutoRun] = useState(false);

  useEffect(() => {
    const element = root.current;
    if (!element || typeof IntersectionObserver === 'undefined') {
      setLoad(true);
      return;
    }
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        setLoad(true);
        observer.disconnect();
      }
    }, { rootMargin: '480px 0px' });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const placeholder = (
    <AgentDemoFrame
      stage={<StageStandIn />}
      status={autoRun ? STRINGS.loading : STRINGS.idle}
      actions={
        <button
          type="button"
          className="docs-demo-trigger agent-demo-run"
          onPointerEnter={() => void loadLive()}
          onFocus={() => void loadLive()}
          onClick={() => {
            setAutoRun(true);
            setLoad(true);
          }}
        >
          {STRINGS.run}
        </button>
      }
      lines={SAMPLE_LOG}
      sample
    />
  );

  return (
    <div ref={root} className="agent-demo-root">
      {load ? (
        <Suspense fallback={placeholder}>
          <AgentDemoLive autoRun={autoRun} />
        </Suspense>
      ) : (
        placeholder
      )}
    </div>
  );
}

/** The picker's swatch and the palette's row before the live chunk arrives: the same places, no controls. */
function StageStandIn() {
  return (
    <>
      <StageItem label={DEMO.picker}>
        <span className="agent-demo-standin" style={{ background: DEMO.accentStart }} />
      </StageItem>
      <StageItem label={DEMO.palette}>
        <span className="agent-demo-standin-row">
          {DEMO.paletteStart.map((color) => (
            <span key={color} className="agent-demo-standin" style={{ background: color }} />
          ))}
        </span>
      </StageItem>
    </>
  );
}

/** A component on the stage under its caption, which is also the label the agent reads in the snapshot. */
export function StageItem({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="agent-demo-item">
      <span className="agent-demo-caption" aria-hidden="true">
        {label}
      </span>
      {children}
    </div>
  );
}

/**
 * The card, the same for the stand-in and the live demo: the stage, a bar with the status and the
 * buttons, and the log. Only the status is a live region, so a screen reader hears that the agent
 * waits and how the run ended, not every call.
 */
export function AgentDemoFrame({
  stage,
  status,
  actions,
  lines,
  sample = false,
  logRef,
}: {
  stage: ReactNode;
  status: string;
  actions: ReactNode;
  lines: readonly DemoLine[];
  sample?: boolean;
  logRef?: Ref<HTMLOListElement>;
}) {
  return (
    <figure className="docs-demo docs-demo-open agent-demo" aria-label={STRINGS.title}>
      <div className="docs-demo-stage agent-demo-stage">{stage}</div>
      <div className="agent-demo-bar">
        <p className="agent-demo-status" role="status">
          {status}
        </p>
        <div className="agent-demo-actions">{actions}</div>
      </div>
      <figcaption className="docs-code-bar">
        <span className="docs-code-title">{STRINGS.log}</span>
        {sample ? <span className="agent-demo-sample">{STRINGS.sample}</span> : null}
      </figcaption>
      <ol ref={logRef} className="agent-demo-log" data-sample={sample || undefined} aria-label={sample ? `${STRINGS.log}: ${STRINGS.sample}` : STRINGS.log} tabIndex={0}>
        {lines.map((line, index) => (
          <LogLine key={index} line={line} />
        ))}
      </ol>
    </figure>
  );
}

const MARKS = { ok: Check, person: Hand, error: X } as const;

function LogLine({ line }: { line: DemoLine }) {
  const Mark = MARKS[line.status];
  return (
    <li className="agent-demo-line" data-status={line.status}>
      <Mark className="agent-demo-mark" aria-hidden="true" />
      <div className="agent-demo-text">
        <code className="agent-demo-tool">{line.tool}</code>
        <span className="agent-demo-phrase">
          {line.phrase}
          <span className="sr-only">{`, ${STRINGS.statuses[line.status]}`}</span>
        </span>
        {line.note ? <span className="agent-demo-note">{line.note}</span> : null}
        {line.input !== undefined ? (
          <details className="agent-demo-details">
            <summary>{STRINGS.details}</summary>
            <pre tabIndex={0}>{JSON.stringify({ input: line.input, result: line.output }, null, 2)}</pre>
          </details>
        ) : null}
      </div>
    </li>
  );
}
