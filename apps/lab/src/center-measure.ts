import type { BackdropQuery } from './center-backdrop.js';
import { BUDGET, SLOW_FRAME, medianStats } from './frame-meter.js';
import type { FrameMeter, FrameStats } from './frame-meter.js';

/** The looks "Measure" compares, as the Backdrop section's switches (the knobs stay as they are). */
export const measureVariants = [
  { id: 'progressive', label: 'Progressive', query: { backdrop: 'blur', layers: 'progressive', scrollTint: false } },
  { id: 'single', label: 'Single', query: { backdrop: 'blur', layers: 'single', scrollTint: false } },
  { id: 'progressive-scroll-tint', label: 'Progressive + scroll tint', query: { backdrop: 'blur', layers: 'progressive', scrollTint: true } },
  { id: 'single-scroll-tint', label: 'Single + scroll tint', query: { backdrop: 'blur', layers: 'single', scrollTint: true } },
  { id: 'tint', label: 'Tint', query: { backdrop: 'tint', layers: 'auto', scrollTint: false } },
  { id: 'none', label: 'None', query: { backdrop: 'none', layers: 'auto', scrollTint: false } },
] as const satisfies readonly { id: string; label: string; query: Pick<BackdropQuery, 'backdrop' | 'layers' | 'scrollTint'> }[];
export type MeasureVariant = typeof measureVariants[number];

export const measureScenarios = [
  { id: 'open', label: 'Open' },
  { id: 'close', label: 'Close' },
  { id: 'scroll', label: 'Page scroll' },
] as const;
export type MeasureScenario = typeof measureScenarios[number]['id'];

export const MEASURE_RUNS = 3;
/** The page scrolls under the open center for this long: down for half of it, back up for the other half. */
export const SCROLL_MS = 3000;
/** px per second of that scroll (1.5 s × 1500 px: well inside the busy page of six screens at 900 px). */
export const SCROLL_SPEED = 1500;

export interface MeasureRow {
  readonly variant: MeasureVariant['id'];
  readonly label: string;
  readonly scenario: MeasureScenario;
  /** What the open center said it drew: `data-backdrop` and `data-backdrop-layers`. */
  readonly drawn: string;
  readonly runs: readonly (FrameStats | null)[];
  readonly median: FrameStats | null;
}

export interface MeasureHooks {
  readonly view: Window;
  readonly meter: FrameMeter;
  readonly open: () => void;
  readonly close: () => void;
  /** "Fill 20", once before the variants. */
  readonly fill: () => void;
  /** Puts a variant's switches in force (and `page=busy`). */
  readonly setVariant: (query: MeasureVariant['query']) => void;
  /** Puts the switches back as they were before "Measure". */
  readonly restore: () => void;
  readonly onProgress: (done: number, total: number, step: string) => void;
  readonly signal: AbortSignal;
}

const frame = (view: Window) => new Promise<number>(resolve => view.requestAnimationFrame(resolve));
const wait = (view: Window, ms: number) => new Promise<void>(resolve => view.setTimeout(resolve, ms));

/** Scrolls the page every frame for `SCROLL_MS`: down at `SCROLL_SPEED`, then back up. */
export async function scrollPage(view: Window, signal?: AbortSignal) {
  const start = await frame(view);
  let last = start;
  for (;;) {
    const now = await frame(view);
    if (signal?.aborted || now - start >= SCROLL_MS) return;
    const direction = now - start < SCROLL_MS / 2 ? 1 : -1;
    view.scrollBy({ top: direction * SCROLL_SPEED * (now - last) / 1000, behavior: 'instant' });
    last = now;
  }
}

/** What the center draws right now, as its root says it. */
export function drawnBackdrop(doc: Document) {
  const root = doc.querySelector<HTMLElement>('[data-cloudlet-center]');
  if (!root) return 'closed';
  const layers = root.dataset.backdropLayers;
  return `${root.dataset.backdrop ?? '?'}${layers ? ` · ${layers} layer${layers === '1' ? '' : 's'}` : ''}`;
}

/**
 * "Measure": "Fill 20", then for every variant three runs of opening, scrolling the page under the
 * open center and closing, each timed by the meter from its start until the page stands still.
 * Returns the rows in variant order (open, close, scroll) or what was done when stopped.
 */
export async function runMeasure(hooks: MeasureHooks): Promise<MeasureRow[]> {
  const { view, meter, signal } = hooks;
  const doc = view.document;
  const total = measureVariants.length * MEASURE_RUNS;
  const rows: MeasureRow[] = [];
  const settle = async () => { await meter.measure(() => undefined); };
  hooks.close();
  hooks.fill();
  await wait(view, 300);
  await settle();
  let done = 0;
  for (const variant of measureVariants) {
    if (signal.aborted) break;
    hooks.setVariant(variant.query);
    // The switch reaches the center through a render: give it two frames.
    await wait(view, 100);
    await frame(view);
    await frame(view);
    const runs: Record<MeasureScenario, (FrameStats | null)[]> = { open: [], close: [], scroll: [] };
    let drawn = '';
    for (let run = 0; run < MEASURE_RUNS && !signal.aborted; run++) {
      hooks.onProgress(done, total, `${variant.label} · run ${run + 1} of ${MEASURE_RUNS}`);
      view.scrollTo({ top: 0, behavior: 'instant' });
      await settle();
      runs.open.push(await meter.measure(hooks.open));
      drawn = drawnBackdrop(doc);
      runs.scroll.push(await meter.measure(() => scrollPage(view, signal)));
      runs.close.push(await meter.measure(hooks.close));
      done += 1;
    }
    for (const scenario of measureScenarios) {
      const list = runs[scenario.id];
      if (list.length) rows.push({ variant: variant.id, label: variant.label, scenario: scenario.id, drawn, runs: list, median: medianStats(list) });
    }
  }
  hooks.close();
  hooks.restore();
  view.scrollTo({ top: 0, behavior: 'instant' });
  hooks.onProgress(done, total, signal.aborted ? 'Stopped' : 'Done');
  return rows;
}

/** The report to copy: every run and the conditions it was taken in. */
export function measureReport(rows: readonly MeasureRow[], view: Window, extra: Record<string, unknown>) {
  return {
    taken: new Date().toISOString(),
    budget: { p95: BUDGET.p95, slowShare: BUDGET.slowShare, slowFrame: SLOW_FRAME },
    window: { width: view.innerWidth, height: view.innerHeight },
    devicePixelRatio: view.devicePixelRatio,
    userAgent: view.navigator.userAgent,
    reducedMotion: view.matchMedia('(prefers-reduced-motion: reduce)').matches,
    runs: MEASURE_RUNS,
    scrollMs: SCROLL_MS,
    ...extra,
    results: rows.map(row => ({ variant: row.label, scenario: row.scenario, drawn: row.drawn, median: row.median, runs: row.runs })),
  };
}
