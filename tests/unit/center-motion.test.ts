import { describe, expect, it, vi } from 'vitest';
import { CENTER_MOTION, createCenterMotion, resolveCenterMotion } from '../../packages/toast/src/react/center-motion.js';

function harness(options: { reducedMotion?: boolean; timeScale?: number; constants?: ReturnType<typeof resolveCenterMotion> } = {}) {
  let time = 0;
  let id = 0;
  const pending = new Map<number, (time: number) => void>();
  const writes: string[][] = [];
  const motion = createCenterMotion({
    now: () => time,
    requestFrame: callback => { pending.set(++id, callback); return id; },
    cancelFrame: frame => { pending.delete(frame); },
    write: changed => writes.push([...changed]),
    ...options,
  });
  const step = (delta: number) => {
    time += delta;
    const callbacks = [...pending.values()];
    pending.clear();
    for (const callback of callbacks) callback(time);
  };
  /** Advances in 16 ms frames until nothing is scheduled; returns the time it took. */
  const settle = (limit = 5000) => {
    let spent = 0;
    for (; pending.size && spent < limit; spent += 16) step(16);
    return spent;
  };
  return { motion, writes, pending, step, settle };
}

describe('the notification center drawer spring', () => {
  it('opens from closed on the position spring, settles exactly at open and stops its frame loop', () => {
    const { motion, step, settle, pending } = harness();
    expect(motion.value('p')).toBe(0);
    motion.setOpen(true);
    const values: number[] = [];
    for (let frame = 0; frame < 12; frame++) { step(16); values.push(motion.value('p')); }
    // Critically damped: it only ever moves towards open.
    for (let index = 1; index < values.length; index++) expect(values[index]).toBeGreaterThanOrEqual(values[index - 1]!);
    expect(values[0]).toBeGreaterThan(0);
    expect(values.at(-1)).toBeLessThan(1);
    settle();
    expect(motion.value('p')).toBe(1);
    expect(pending.size).toBe(0);
    expect(motion.running).toBe(false);
  });

  it('turns back from where it is with the speed it has: opening in the middle of closing has no jerk', () => {
    const { motion, step, settle } = harness();
    motion.place(true);
    const closed = vi.fn();
    motion.setOpen(false, closed);
    step(48);
    const midway = motion.value('p');
    expect(midway).toBeLessThan(1);
    expect(midway).toBeGreaterThan(0);
    motion.setOpen(true);
    // The same place at the moment of the turn…
    expect(motion.value('p')).toBe(midway);
    // …and still moving towards closed for a moment, carried by the closing speed.
    step(4);
    expect(motion.value('p')).toBeLessThan(midway);
    settle();
    expect(motion.value('p')).toBe(1);
    // The closing request was replaced: its completion never runs.
    expect(closed).not.toHaveBeenCalled();
  });

  it('reports a finished closing once, from a frame, when the drawer has left', () => {
    const { motion, step, settle } = harness();
    motion.place(true);
    const closed = vi.fn();
    motion.setOpen(false, closed);
    expect(closed).not.toHaveBeenCalled();
    step(16);
    expect(closed).not.toHaveBeenCalled();
    settle();
    expect(closed).toHaveBeenCalledTimes(1);
    expect(motion.value('p')).toBe(0);
  });

  it('closes on the stiffer spring', () => {
    const opening = harness();
    opening.motion.setOpen(true);
    const openTime = opening.settle();
    const closing = harness();
    closing.motion.place(true);
    closing.motion.setOpen(false);
    const closeTime = closing.settle();
    expect(closeTime).toBeLessThan(openTime);
  });

  it('lets a finger take the position, and gives it back to the spring with the release speed', () => {
    const { motion, step, settle, pending } = harness();
    motion.setOpen(true);
    step(48);
    motion.grab();
    const held = motion.value('p');
    step(48);
    expect(motion.value('p')).toBe(held);
    motion.drag(0.6);
    expect(motion.value('p')).toBe(0.6);
    expect(pending.size).toBe(0);
    // Released while moving towards closed (−3 p/s): it goes on a little, then returns to open.
    motion.release(-3);
    step(8);
    expect(motion.value('p')).toBeLessThan(0.6);
    settle();
    expect(motion.value('p')).toBe(1);
    // A fling sets the speed the next closing starts with.
    motion.fling(-4);
    motion.setOpen(false);
    const flung = harness();
    flung.motion.place(true);
    flung.motion.setOpen(false);
    step(16);
    flung.step(16);
    expect(motion.value('p')).toBeLessThan(flung.motion.value('p'));
  });

  it('stretches time with timeScale for every channel at once', () => {
    const normal = harness();
    normal.motion.setOpen(true);
    normal.step(100);
    const slow = harness({ timeScale: 0.5 });
    slow.motion.setOpen(true);
    slow.step(200);
    expect(slow.motion.value('p')).toBeCloseTo(normal.motion.value('p'), 9);
    // Changing it mid-way keeps the curve continuous.
    const before = slow.motion.value('p');
    slow.motion.setTimeScale(1);
    expect(slow.motion.value('p')).toBe(before);
    slow.step(16);
    expect(slow.motion.value('p')).toBeGreaterThan(before);
  });

  it('applies new constants to the transitions started after them', () => {
    const stiff = harness({ constants: resolveCenterMotion({ open: { stiffness: 1200, damping: 2 * Math.sqrt(1200) } }) });
    stiff.motion.setOpen(true);
    stiff.step(100);
    const base = harness();
    base.motion.setOpen(true);
    base.step(100);
    expect(stiff.motion.value('p')).toBeGreaterThan(base.motion.value('p'));
  });

  it('under reduced motion keeps the drawer in place and fades the panel in and out for `reduced` ms', () => {
    const { motion, step, settle } = harness({ reducedMotion: true });
    motion.setOpen(true);
    expect(motion.value('p')).toBe(1);
    expect(motion.value('fade')).toBe(0);
    step(40);
    expect(motion.value('fade')).toBeGreaterThan(0);
    expect(motion.value('fade')).toBeLessThan(1);
    step(48);
    expect(motion.value('fade')).toBe(1);
    const closed = vi.fn();
    motion.setOpen(false, closed);
    step(40);
    expect(motion.value('p')).toBe(1);
    expect(motion.value('fade')).toBeLessThan(1);
    settle();
    expect(motion.value('fade')).toBe(0);
    expect(closed).toHaveBeenCalledTimes(1);
  });

  it('turns running motion calm on the fly: the position jumps to its target', () => {
    const { motion, step } = harness();
    motion.setOpen(true);
    step(48);
    expect(motion.value('p')).toBeLessThan(1);
    motion.setReducedMotion(true);
    expect(motion.value('p')).toBe(1);
  });
});

describe('the notification center list motion', () => {
  it('grows an arriving card from the top: scale on the enter spring, opacity over its fade', () => {
    const { motion, step, settle } = harness();
    motion.enter('a');
    expect(motion.value('s:a')).toBe(CENTER_MOTION.enter.scale);
    expect(motion.value('o:a')).toBe(0);
    step(80);
    expect(motion.value('s:a')).toBeGreaterThan(CENTER_MOTION.enter.scale);
    expect(motion.value('o:a')).toBeGreaterThan(0);
    settle();
    expect(motion.value('s:a')).toBe(1);
    expect(motion.value('o:a')).toBe(1);
  });

  it('moves a card from its old place to the new one, adding up shifts in flight', () => {
    const { motion, step, settle } = harness();
    motion.shift('b', 60);
    expect(motion.value('y:b')).toBe(60);
    step(32);
    const midway = motion.value('y:b');
    expect(midway).toBeLessThan(60);
    motion.shift('b', -100);
    expect(motion.value('y:b')).toBe(midway - 100);
    settle();
    expect(motion.value('y:b')).toBe(0);
  });

  it('lets a cleared card leave from its current look and reports when it is gone; calm only fades it', () => {
    const { motion, step, settle } = harness();
    const gone = vi.fn();
    motion.exit('x1', { y: 0, scale: 1, opacity: 1 }, gone);
    step(100);
    expect(motion.value('s:x1')).toBeLessThan(1);
    expect(motion.value('o:x1')).toBeLessThan(1);
    settle();
    expect(gone).toHaveBeenCalledTimes(1);
    expect(motion.value('o:x1')).toBe(0);

    const calm = harness({ reducedMotion: true });
    const calmGone = vi.fn();
    calm.motion.exit('x2', { y: 0, scale: 1, opacity: 1 }, calmGone);
    calm.step(40);
    expect(calm.motion.value('s:x2')).toBe(1);
    expect(calm.motion.value('o:x2')).toBeLessThan(1);
    calm.settle();
    expect(calmGone).toHaveBeenCalledTimes(1);
  });

  it('lets a finger move a card sideways and gives it back on the reflow spring with the release speed', () => {
    const { motion, step, settle } = harness();
    motion.dragCard('a', -60);
    expect(motion.value('x:a')).toBe(-60);
    // Released while still moving away: the speed carries it a little further before it comes back.
    motion.releaseCard('a', -800);
    step(16);
    expect(motion.value('x:a')).toBeLessThan(-60);
    settle();
    expect(motion.value('x:a')).toBe(0);
    motion.dragCard('a', Number.NaN);
    expect(motion.value('x:a')).toBe(0);
  });

  it('flies a swiped card on from where it was let go with its speed, fading, and reports when it is gone', () => {
    const { motion, step, settle } = harness();
    const gone = vi.fn();
    motion.exit('x1', { x: -120, y: 0, scale: 1, opacity: 1 }, gone, { to: -408, velocity: -1500 });
    expect(motion.value('x:x1')).toBe(-120);
    const path = [-120];
    for (let frame = 0; frame < 6; frame++) { step(16); path.push(motion.value('x:x1')); }
    // Always away from the edge, without a stop at the start, and it does not shrink.
    for (let index = 1; index < path.length; index++) expect(path[index]).toBeLessThan(path[index - 1]!);
    expect(path[1]! - path[0]!).toBeLessThan(-15);
    expect(motion.value('s:x1')).toBe(1);
    expect(motion.value('o:x1')).toBeLessThan(1);
    settle();
    expect(gone).toHaveBeenCalledTimes(1);
    expect(motion.value('x:x1')).toBe(-408);
    expect(motion.value('o:x1')).toBe(0);
  });

  it('jumps the list into place under reduced motion and fades arrivals', () => {
    const { motion, step } = harness({ reducedMotion: true });
    motion.shift('c', 80);
    expect(motion.value('y:c')).toBe(0);
    motion.enter('d');
    expect(motion.value('s:d')).toBe(1);
    expect(motion.value('o:d')).toBe(0);
    step(88);
    expect(motion.value('o:d')).toBe(1);
  });
});

describe('resolveCenterMotion', () => {
  it('keeps the defaults for invalid fields and takes valid ones, nested springs partially', () => {
    expect(resolveCenterMotion(undefined)).toBe(CENTER_MOTION);
    const resolved = resolveCenterMotion({
      open: { stiffness: 900, damping: -1 }, close: { mass: 0 }, lag: Number.NaN, travel: -4, swap: 300, reduced: 0,
      // @ts-expect-error unknown keys are ignored
      unknown: 5,
    });
    expect(resolved.open).toEqual({ stiffness: 900, damping: CENTER_MOTION.open.damping, mass: 1 });
    expect(resolved.close).toEqual(CENTER_MOTION.close);
    expect(resolved.lag).toBe(CENTER_MOTION.lag);
    expect(resolved.travel).toBe(CENTER_MOTION.travel);
    expect(resolved.swap).toBe(300);
    expect(resolved.reduced).toBe(0);
    expect('unknown' in resolved).toBe(false);
  });

  it('starts from the bench: 320 critically damped, closing 1.5 times stiffer, 12 % trail, reflow 448', () => {
    expect(CENTER_MOTION.open.stiffness).toBe(320);
    expect(CENTER_MOTION.open.damping).toBeCloseTo(2 * Math.sqrt(320), 9);
    expect(CENTER_MOTION.close.stiffness).toBe(480);
    expect(CENTER_MOTION.close.damping).toBeCloseTo(2 * Math.sqrt(480), 9);
    expect(CENTER_MOTION.lag).toBe(0.12);
    expect(CENTER_MOTION.reflow.stiffness).toBe(448);
    expect(CENTER_MOTION.reflow.damping).toBeCloseTo(2 * Math.sqrt(448), 9);
  });
});
