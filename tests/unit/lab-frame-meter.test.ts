import { describe, expect, it } from 'vitest';
// The laboratory's frame meter: what "Frame meter", "Measure" and the machine bench count.
import { STILL_MS, createFrameMeter, frameStats, median, medianStats, motionIntervals } from '../../apps/lab/src/frame-meter.js';

/** A window whose frames run when the test says, `step` ms apart. */
function fakeWindow() {
  let now = 0;
  let next = 1;
  const callbacks = new Map<number, (time: number) => void>();
  const view = {
    performance: { now: () => now },
    requestAnimationFrame: (callback: (time: number) => void) => { callbacks.set(next, callback); return next++; },
    cancelAnimationFrame: (id: number) => { callbacks.delete(id); },
  } as unknown as Window;
  return {
    view,
    pending: () => callbacks.size,
    frame(step: number) {
      now += step;
      const due = [...callbacks.values()];
      callbacks.clear();
      for (const callback of due) callback(now);
    },
  };
}

describe('laboratory frame meter', () => {
  it('gives p95, the worst frame, the frames over 34 ms and the budget', () => {
    const smooth = Array.from({ length: 100 }, () => 16.7);
    expect(frameStats(smooth)).toEqual({ frames: 100, p95: 16.7, worst: 16.7, slow: 0, slowShare: 0, inBudget: true });
    // Every other frame missed: p95 over 20 ms although no frame is over 34 ms.
    const halved = Array.from({ length: 100 }, (_, index) => (index % 2 ? 33.4 : 16.7));
    expect(frameStats(halved)).toMatchObject({ p95: 33.4, worst: 33.4, slow: 0, inBudget: false });
    // One frame in a hundred over 34 ms is already over the budget (under 1 % is).
    const oneSlow = [...Array.from({ length: 99 }, () => 16.7), 50];
    expect(frameStats(oneSlow)).toMatchObject({ p95: 16.7, worst: 50, slow: 1, slowShare: 0.01, inBudget: false });
    expect(frameStats([16.7])).toBeNull();
  });

  it('takes the median of the runs, the budget on the medians', () => {
    expect(median([3, 1, 2])).toBe(2);
    const run = (p95: number) => frameStats(Array.from({ length: 40 }, () => p95));
    expect(medianStats([run(16.7), run(33.4), run(16.8)])).toMatchObject({ p95: 16.8, inBudget: true });
    expect(medianStats([null, null])).toBeNull();
  });

  it('keeps the intervals from the one leading to the first change to the one after the last', () => {
    const intervals = [0, 16, 17, 30, 18, 16, 16];
    const changed = [false, false, true, true, false, false, false];
    expect(motionIntervals(intervals, changed)).toEqual([17, 30, 18]);
    expect(motionIntervals(intervals, changed.map(() => false))).toEqual([]);
  });

  it('runs only while the page moves and stops on its own once it stood still', async () => {
    const page = fakeWindow();
    let position = 0;
    const meter = createFrameMeter(page.view, () => String(position));
    const seen: number[] = [];
    meter.subscribe(stats => seen.push(stats.frames));
    expect(page.pending()).toBe(0);

    const result = meter.measure(() => undefined);
    await Promise.resolve();
    page.frame(16);
    for (let index = 0; index < 10; index++) { position += 10; page.frame(16); }
    // Still: the meter keeps watching for STILL_MS, then stops and reports the motion alone.
    for (let time = 0; time <= STILL_MS + 16 && page.pending(); time += 16) page.frame(16);
    expect(page.pending()).toBe(0);
    const stats = await result;
    expect(stats).toMatchObject({ frames: 11, p95: 16, slow: 0 });
    expect(seen).toEqual([11]);

    // A poke with nothing moving reports nothing.
    meter.poke();
    for (let time = 0; time <= STILL_MS + 16 && page.pending(); time += 16) page.frame(16);
    expect(page.pending()).toBe(0);
    expect(seen).toEqual([11]);
    meter.dispose();
  });
});
