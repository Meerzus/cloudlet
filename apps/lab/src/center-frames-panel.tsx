import { useEffect, useId, useRef, useState } from 'react';
import { SCROLL_MS, measureReport, measureScenarios, runMeasure } from './center-measure.js';
import type { MeasureHooks, MeasureRow } from './center-measure.js';
import { BUDGET, SLOW_FRAME, centerSignature, createFrameMeter, wakeOnInput } from './frame-meter.js';
import type { FrameMeter, FrameStats } from './frame-meter.js';

/** One meter for the page: it spins only while something moves (see frame-meter.ts). */
export function useFrameMeter() {
  const [meter] = useState(() => createFrameMeter(window, () => centerSignature(document)));
  useEffect(() => () => meter.dispose(), [meter]);
  return meter;
}

/**
 * With "Frame meter" on, a scroll, a wheel or trackpad stream, a press, a drag, a key or the center
 * opening or closing (or its list changing: `subscribe`) wakes the meter; off, nothing listens.
 */
export function useFrameMeterWake(meter: FrameMeter, on: boolean, subscribe: (listener: () => void) => () => void) {
  useEffect(() => {
    if (!on) return;
    const stopInput = wakeOnInput(document, meter);
    const stopCenter = subscribe(() => meter.poke());
    return () => { stopInput(); stopCenter(); };
  }, [meter, on, subscribe]);
}

const ms = (value: number) => `${value.toFixed(1)} ms`;
const percent = (share: number) => `${(share * 100).toFixed(1)} %`;

/**
 * The corner readout of "Frame meter": the last motion's p95, its worst frame and its frames over
 * 34 ms. `data-run` counts the motions and `data-stats` holds the last one's numbers as JSON, for
 * the machine bench (scripts/center-bench.mjs). Not a live region: a screen reader would hear every
 * scroll.
 */
export function FrameMeterReadout({ meter, side }: { meter: FrameMeter; side: 'left' | 'right' }) {
  const [last, setLast] = useState<{ run: number; stats: FrameStats } | null>(null);
  useEffect(() => meter.subscribe(stats => setLast(current => ({ run: (current?.run ?? 0) + 1, stats }))), [meter]);
  const stats = last?.stats;
  return <div className="center-frame-meter" data-side={side} data-testid="center-frame-meter" data-run={last?.run ?? 0}
    data-stats={stats ? JSON.stringify(stats) : undefined} data-state={stats ? stats.inBudget ? 'ok' : 'slow' : undefined}>
    <span>Frames of the last motion</span>
    {stats
      ? <strong>p95 {ms(stats.p95)} · worst {stats.worst.toFixed(0)} ms · &gt; {SLOW_FRAME} ms: {stats.slow} of {stats.frames}</strong>
      : <strong>— move something</strong>}
  </div>;
}

/**
 * "Measure": the six looks × open, close and page scroll, three runs each, as a table of medians
 * with the budget mark, and the whole report as JSON to copy.
 */
export function MeasureSection({ hooks, extra }: {
  hooks: () => Omit<MeasureHooks, 'onProgress' | 'signal'>;
  extra: () => Record<string, unknown>;
}) {
  const id = useId();
  const [rows, setRows] = useState<readonly MeasureRow[]>([]);
  const [progress, setProgress] = useState('');
  const [report, setReport] = useState('');
  const [status, setStatus] = useState('');
  const abort = useRef<AbortController | null>(null);
  const [running, setRunning] = useState(false);
  const output = useRef<HTMLPreElement>(null);
  useEffect(() => () => abort.current?.abort(), []);

  const start = async () => {
    const controller = new AbortController();
    abort.current = controller;
    setRunning(true);
    setRows([]);
    setReport('');
    setStatus('');
    try {
      const result = await runMeasure({ ...hooks(), signal: controller.signal,
        onProgress: (done, total, step) => setProgress(`${done} of ${total} runs · ${step}`) });
      setRows(result);
      setReport(JSON.stringify(measureReport(result, window, extra()), null, 2));
    } finally {
      abort.current = null;
      setRunning(false);
    }
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(report);
      setStatus('Copied the report as JSON.');
    } catch {
      const selection = getSelection();
      if (output.current && selection) selection.selectAllChildren(output.current);
      setStatus('The clipboard is unavailable: the JSON is selected below, copy it by hand.');
    }
  };

  return <div className="center-measure" data-testid="center-measure">
    <h3 id={`${id}-title`}>Measure</h3>
    <p className="note">Fills 20, then opens the center, scrolls the page under it (every frame, {SCROLL_MS / 1000} s, down and back up) and closes it — for Progressive, Single, both with the scroll tint, Tint and None, three times each (about two minutes; do not touch the page). The table shows the median of the three runs; the budget is p95 ≤ {BUDGET.p95} ms and under {BUDGET.slowShare * 100} % of the frames over {SLOW_FRAME} ms. Swipes and trackpad scrolls: by hand, with Frame meter on.</p>
    <div className="controls">
      {running
        ? <button type="button" onClick={() => abort.current?.abort()}>Stop</button>
        : <button type="button" onClick={() => void start()}>Measure</button>}
      <button type="button" disabled={!report || running} onClick={() => void copy()}>Copy JSON</button>
      <p className="note" role="status">{running ? progress : status}</p>
    </div>
    {rows.length > 0 && <table aria-labelledby={`${id}-title`} data-testid="center-measure-table">
      <thead><tr><th scope="col">Look</th><th scope="col">Scenario</th><th scope="col">p95</th><th scope="col">Worst</th><th scope="col">&gt; {SLOW_FRAME} ms</th><th scope="col">Budget</th></tr></thead>
      <tbody>{rows.map(row => <tr key={`${row.variant}-${row.scenario}`} data-variant={row.variant} data-scenario={row.scenario}>
        <th scope="row">{row.label}<small>{row.drawn}</small></th>
        <td>{measureScenarios.find(item => item.id === row.scenario)!.label}</td>
        {row.median
          ? <><td>{ms(row.median.p95)}</td><td>{row.median.worst.toFixed(0)} ms</td><td>{percent(row.median.slowShare)}</td>
            <td data-budget={row.median.inBudget ? 'ok' : 'slow'}>{row.median.inBudget ? 'within' : 'over'}</td></>
          : <td colSpan={4}>nothing moved</td>}
      </tr>)}</tbody>
    </table>}
    {report && <pre ref={output} className="center-motion-summary center-measure-json" data-testid="center-measure-json">{report}</pre>}
  </div>;
}
