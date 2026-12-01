import { describe, expect, it } from 'vitest';
import { createVelocity, decideRelease, rubberBand } from '../../packages/toast/src/react/gestures.js';
import { createShellMotion, MOTION } from '../../packages/toast/src/react/motion.js';
import type { ShellFrame } from '../../packages/toast/src/react/motion.js';

const both = { negative: true, positive: true };

describe('swipe release decision', () => {
  it('commits past 40% of the swiped dimension in either direction', () => {
    expect(MOTION.swipe.distance).toBe(0.4);
    expect(decideRelease(161, 0, 400, both)).toBe(1);
    expect(decideRelease(-161, 0, 400, both)).toBe(-1);
    expect(decideRelease(160, 0, 400, both)).toBe(0);
    expect(decideRelease(-159, 0, 400, both)).toBe(0);
  });

  it('commits a flick of at least 60 px released at 0.6 px/ms or faster towards the travel', () => {
    expect(MOTION.swipe.flick).toBe(60);
    expect(MOTION.swipe.velocity).toBe(0.6);
    expect(decideRelease(60, 0.6, 400, both)).toBe(1);
    expect(decideRelease(-60, -0.6, 400, both)).toBe(-1);
    // A couple of pixels, however fast, is no flick.
    expect(decideRelease(4, 3, 400, both)).toBe(0);
    expect(decideRelease(59.9, 3, 400, both)).toBe(0);
    expect(decideRelease(80, 0.59, 400, both)).toBe(0);
    // Velocity away from the travel is never a flick towards it.
    expect(decideRelease(80, -3, 400, both)).toBe(0);
  });

  it('cancels a long swipe flicked back and never commits without a destination', () => {
    expect(decideRelease(300, -0.6, 400, both)).toBe(0);
    expect(decideRelease(300, -0.4, 400, both)).toBe(1);
    expect(decideRelease(-300, 0, 400, { negative: false, positive: true })).toBe(0);
    expect(decideRelease(300, 2, 400, { negative: true, positive: false })).toBe(0);
    expect(decideRelease(0, 5, 400, both)).toBe(0);
  });

  it('treats invalid velocity and dimension conservatively', () => {
    expect(decideRelease(100, Number.NaN, 400, both)).toBe(0);
    expect(decideRelease(70, Number.POSITIVE_INFINITY, 0, both)).toBe(0);
    expect(decideRelease(70, 1, 0, both)).toBe(1);
  });
});

describe('release velocity', () => {
  it('is the travel over the last 100 ms, anchored on the sample just before the window', () => {
    expect(MOTION.swipe.window).toBe(100);
    const velocity = createVelocity();
    velocity.reset(0, 0);
    for (let time = 16; time <= 160; time += 16) velocity.add(time, time);
    // 1 px/ms throughout: the window measures it whatever the sampling.
    expect(velocity.get()).toBeCloseTo(1, 6);
    // A pause before letting go: the window holds no travel, so no speed.
    velocity.add(300, 160);
    expect(velocity.get()).toBe(0);
  });

  it('caps the speed of a burst and counts a burst after a stall over the stall', () => {
    const burst = createVelocity();
    burst.reset(0, 0);
    // Two batched events 0.1 ms apart: the span counts as one frame and the speed is capped.
    burst.add(0.1, 200);
    expect(burst.get()).toBe(MOTION.swipe.maxVelocity);
    const stalled = createVelocity();
    stalled.reset(0, 0);
    stalled.add(16, 4);
    // Nothing for 300 ms, then 12 px at once: anchored on the last sample before the burst.
    stalled.add(316, 16);
    expect(stalled.get()).toBeCloseTo(12 / 300, 6);
  });

  it('of a pointer counts a rest before the flick as stillness; of a wheel stream it counts the quiet time', () => {
    // Held still for 200 ms (no move), then 100 px in 80 ms.
    const samples = [[216, 20], [232, 40], [248, 60], [264, 80], [280, 100]] as const;
    const pointer = createVelocity('pointer');
    const wheel = createVelocity('wheel');
    for (const velocity of [pointer, wheel]) {
      velocity.reset(0, 0);
      for (const [time, position] of samples) velocity.add(time, position);
    }
    // The pointer's anchor stands at the window's start: 100 px over 100 ms, a flick.
    expect(pointer.get()).toBeCloseTo(1, 6);
    expect(pointer.get()).toBeGreaterThanOrEqual(MOTION.swipe.velocity);
    // A wheel burst after a pause keeps the pause: no flick.
    expect(wheel.get()).toBeCloseTo(100 / 280, 6);
    expect(wheel.get()).toBeLessThan(MOTION.swipe.velocity);
    // The default is the wheel's rule.
    const plain = createVelocity();
    plain.reset(0, 0);
    plain.add(16, 4);
    plain.add(316, 16);
    expect(plain.get()).toBeCloseTo(12 / 300, 6);
    // A pointer that moved within the window keeps its own anchor, and a pause before letting go is no flick.
    const steady = createVelocity('pointer');
    steady.reset(0, 0);
    for (let time = 16; time <= 160; time += 16) steady.add(time, time);
    expect(steady.get()).toBeCloseTo(1, 6);
    steady.add(300, 160);
    expect(steady.get()).toBe(0);
  });

  it('reads 0 without travel and never returns a non-finite speed', () => {
    const velocity = createVelocity();
    expect(velocity.get()).toBe(0);
    velocity.reset(10, 5);
    expect(velocity.get()).toBe(0);
    velocity.add(20, Number.NaN);
    expect(velocity.get()).toBe(0);
  });
});

describe('rubber band', () => {
  it('keeps the sign, resists progressively and never reaches the dimension', () => {
    expect(rubberBand(0, 400)).toBe(0);
    const small = rubberBand(40, 400);
    const large = rubberBand(400, 400);
    expect(small).toBeGreaterThan(0);
    expect(small).toBeLessThan(40);
    expect(rubberBand(-40, 400)).toBeCloseTo(-small, 10);
    expect(large / 400).toBeLessThan(small / 40);
    expect(rubberBand(1e9, 400)).toBeLessThan(400);
    // iOS coefficient: 100 px of travel on 400 px moves (1 - 1 / 1.1375) × 400.
    expect(rubberBand(100, 400)).toBeCloseTo((1 - 1 / 1.1375) * 400, 6);
  });

  it('returns zero for invalid input', () => {
    expect(rubberBand(Number.NaN, 400)).toBe(0);
    expect(rubberBand(50, 0)).toBe(0);
    expect(rubberBand(50, -1)).toBe(0);
  });
});

function harness() {
  let time = 0;
  const frames: ShellFrame[] = [];
  const callbacks: ((time: number) => void)[] = [];
  const motion = createShellMotion({
    now: () => time,
    requestFrame: callback => callbacks.push(callback),
    cancelFrame: () => {},
    write: frame => frames.push(frame),
  });
  motion.setShape({ width: 320, height: 44, radius: 22 }, 'instant');
  const step = (ms: number) => {
    time += ms;
    for (const callback of callbacks.splice(0)) callback(time);
  };
  const run = (ms: number) => { for (let elapsed = 0; elapsed < ms; elapsed += 16) step(16); };
  return { motion, frames, step, run, last: () => frames.at(-1)! };
}

describe('drag channels', () => {
  it('follows the finger without a spring and springs home with the release velocity', () => {
    const { motion, step, run, last } = harness();
    motion.drag('dragX', 80);
    expect(last().dragX).toBe(80);
    expect(motion.running).toBe(false);
    let done = 0;
    motion.release('dragX', 0, () => { done += 1; });
    step(16);
    const still = last().dragX;
    const flicked = harness();
    flicked.motion.drag('dragX', 80);
    flicked.motion.release('dragX', 2000);
    flicked.step(16);
    // Release velocity carries on: a flick outwards keeps moving before returning.
    expect(flicked.last().dragX).toBeGreaterThan(still);
    run(2000);
    expect(last().dragX).toBe(0);
    expect(done).toBe(1);
    expect(motion.running).toBe(false);
  });

  it('continues a committed navigation slide from the finger offset and velocity', () => {
    const { motion, step, run, last } = harness();
    motion.drag('slide', -150);
    motion.fling('slide', -1500);
    motion.slide(1, 400);
    // The live slide takes the neighbour's place: one width further along the strip.
    expect(last().slide).toBe(250);
    step(16);
    const fast = 250 - last().slide;
    const calm = harness();
    calm.motion.drag('slide', -150);
    calm.motion.slide(1, 400);
    calm.step(16);
    expect(fast).toBeGreaterThan(250 - calm.last().slide);
    run(2000);
    expect(last().slide).toBe(0);
  });

  it('flings the dismissed pill sideways from the finger and returns the live shell to the centre', () => {
    const { motion, run, last, frames } = harness();
    motion.drag('dragX', -90);
    let done = 0;
    motion.exit(-1, () => { done += 1; }, { direction: -1, distance: 320, velocity: -1200 });
    expect(last().exitX).toBe(-90);
    expect(last().dragX).toBe(0);
    run(2000);
    expect(last().exitX).toBe(-320);
    expect(last().exitOpacity).toBe(0);
    expect(last().exitY).toBe(0);
    expect(Math.min(...frames.map(frame => frame.exitX))).toBeLessThanOrEqual(-320);
    expect(done).toBe(1);
  });

  it('falls back to the edge for an ordinary exit and ignores drag under reduced motion', () => {
    const { motion, run, last } = harness();
    motion.exit(-1);
    run(2000);
    expect(last().exitX).toBe(0);
    expect(last().exitY).toBe(-MOTION.enter.offset);
    motion.setReducedMotion(true);
    motion.drag('dragY', 30);
    motion.release('dragY', 900);
    expect(last().dragY).toBe(0);
  });
});
