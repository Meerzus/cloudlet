import { describe, expect, it, vi } from 'vitest';
import { CENTER_MOTION, cascadeDelay, createCenterMotion, resolveCenterMotion, restClip, stackLook, stackVisual } from '../../packages/toast/src/react/center-motion.js';
import type { StackBox } from '../../packages/toast/src/react/center-motion.js';
import { MOTION } from '../../packages/toast/src/react/motion.js';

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
  it('fades the backdrop\'s blur channel out and back over the given time, at once under reduced motion, idle at rest', () => {
    const { motion, step, settle, writes, pending } = harness();
    expect(motion.value('blur')).toBe(1);
    motion.setBlur(false, 120);
    step(64);
    expect(motion.value('blur')).toBeGreaterThan(0);
    expect(motion.value('blur')).toBeLessThan(1);
    expect(writes.at(-1)).toEqual(['blur']);
    expect(settle()).toBeLessThanOrEqual(64);
    expect(motion.value('blur')).toBe(0);
    expect(pending.size).toBe(0);
    motion.setBlur(true, 120);
    step(64);
    expect(motion.value('blur')).toBeGreaterThan(0);
    // Reduced motion mid-way: it lands where it was going, at once.
    motion.setReducedMotion(true);
    expect(motion.value('blur')).toBe(1);
    motion.setBlur(false, 120);
    expect(motion.value('blur')).toBe(0);
    // The frame already asked for runs once and asks for no other.
    step(16);
    expect(pending.size).toBe(0);
  });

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

describe('the notification center stack motion', () => {
  const geometry = CENTER_MOTION.stack;
  // A collapsed stack of a 60 px top card with 80 px cards under it, and the same group expanded
  // under a 42 px heading row (cards 10 px apart).
  const plain = (top: number, height = 80): StackBox => ({ kind: 'plain', top, height, list: 42, first: 60, level: 0 });
  const edge = (level: number, height = 80): StackBox => ({ kind: level > 2 ? 'hidden' : 'edge', top: 0, height, list: 0, first: 60, level: Math.min(level, 2) });
  const look = (motion: ReturnType<typeof harness>['motion'], key: string) => ({
    y: motion.value(`y:${key}`), s: motion.value(`s:${key}`), c: motion.value(`c:${key}`), vy: 0, vs: 0, clipping: motion.moving(`c:${key}`),
  });

  it('maps a look between places both ways: an edge is lower, narrower and clipped to the top card', () => {
    const rest = { y: 0, s: 1, c: 0, vy: 0, vs: 0, clipping: false };
    // The first edge: its bottom 10 px under the top card's, 94 % wide, 60 px of it showing.
    const visual = stackVisual(edge(1), rest, geometry);
    expect(visual.bottom).toBe(70);
    expect(visual.scale).toBeCloseTo(0.94, 9);
    expect(visual.bottom - visual.top).toBeCloseTo(60 * 0.94, 9);
    expect(restClip(edge(1))).toBe(20);
    expect(restClip(edge(1, 40))).toBe(0);
    // The same look in a card of the expanded list, and back.
    const target = plain(132);
    const there = stackLook(target, visual, geometry);
    expect(there.s).toBeCloseTo(0.94, 9);
    expect(there.c).toBeCloseTo(20, 9);
    const again = stackVisual(target, { ...there, clipping: true }, geometry);
    expect(again.top).toBeCloseTo(visual.top, 9);
    expect(again.bottom).toBeCloseTo(visual.bottom, 9);
    expect(again.scale).toBeCloseTo(visual.scale, 9);
    expect(stackLook(edge(1), again, geometry)).toMatchObject({ y: expect.closeTo(0, 9), s: expect.closeTo(1, 9), c: expect.closeTo(20, 9) });
  });

  it('spreads a card out of the stack on the expand spring and turns it back mid-way from where it is, with its speed', () => {
    const { motion, step, settle } = harness();
    const from = edge(2);
    const to = plain(222);
    motion.fold('a', current => stackLook(to, stackVisual(from, current, geometry), geometry), { spring: geometry.expand, clip: restClip(to) });
    // The first frame still shows the second edge.
    const start = stackVisual(to, look(motion, 'a'), geometry);
    expect(start.bottom).toBeCloseTo(80, 6);
    expect(start.scale).toBeCloseTo(0.88, 6);
    step(48);
    const before = stackVisual(to, look(motion, 'a'), geometry);
    step(16);
    const moving = stackVisual(to, look(motion, 'a'), geometry);
    const speed = moving.bottom - before.bottom;
    expect(speed).toBeGreaterThan(0);
    // "Show less": the card is an edge again, and gathers back from where it looks, still moving down for a moment.
    motion.fold('a', current => stackLook(from, stackVisual(to, current, geometry), geometry), { spring: geometry.collapse, clip: restClip(from) });
    const turned = stackVisual(from, look(motion, 'a'), geometry);
    expect(turned.bottom).toBeCloseTo(moving.bottom, 6);
    expect(turned.scale).toBeCloseTo(moving.scale, 6);
    step(4);
    expect(stackVisual(from, look(motion, 'a'), geometry).bottom).toBeGreaterThan(moving.bottom);
    settle();
    expect(look(motion, 'a')).toMatchObject({ y: 0, s: 1, clipping: false });
    expect(motion.value('c:a')).toBe(restClip(from));
    expect(motion.running).toBe(false);
  });

  it('fades a hidden card in and out, back at full opacity behind the edges once it is out', () => {
    const { motion, step, settle } = harness();
    const done = (to: StackBox, from: StackBox, fade: 'in' | 'out') =>
      motion.fold('h', current => stackLook(to, stackVisual(from, current, geometry), geometry), { spring: geometry.expand, clip: restClip(to), fade });
    done(plain(312), edge(3), 'in');
    expect(motion.value('o:h')).toBe(0);
    step(80);
    expect(motion.value('o:h')).toBeGreaterThan(0);
    settle();
    expect(motion.value('o:h')).toBe(1);
    done(edge(3), plain(312), 'out');
    step(80);
    const fading = motion.value('o:h');
    expect(fading).toBeLessThan(1);
    // Turned back mid-way: it fades in again from there.
    done(plain(312), edge(3), 'in');
    expect(motion.value('o:h')).toBe(fading);
    settle();
    expect(motion.value('o:h')).toBe(1);
    done(edge(3), plain(312), 'out');
    settle();
    expect(motion.value('o:h')).toBe(1);
  });

  it('holds a still card for its cascade delay: the share of the first card\'s way', () => {
    expect(cascadeDelay(geometry.expand, 0)).toBe(0);
    const delay = cascadeDelay(geometry.expand, 0.06);
    expect(delay).toBeGreaterThan(0);
    expect(cascadeDelay(geometry.expand, 0.12)).toBeGreaterThan(delay);
    const { motion, step } = harness();
    motion.fold('b', current => ({ ...current, y: -40 }), { spring: geometry.expand, clip: 0, delay });
    step(Math.max(1, delay - 2));
    expect(motion.value('y:b')).toBe(-40);
    step(32);
    expect(motion.value('y:b')).toBeGreaterThan(-40);
  });

  it('puts a card in its place at once under reduced motion, and fades a hidden one for `reduced` ms', () => {
    const { motion, step, settle } = harness({ reducedMotion: true });
    motion.fold('r', current => stackLook(plain(132), stackVisual(edge(3), current, geometry), geometry), { spring: geometry.expand, clip: 0, fade: 'in', delay: 50 });
    expect(look(motion, 'r')).toMatchObject({ y: 0, s: 1, clipping: false });
    expect(motion.value('o:r')).toBe(0);
    step(40);
    expect(motion.value('o:r')).toBeGreaterThan(0);
    expect(settle()).toBeLessThanOrEqual(CENTER_MOTION.reduced);
    expect(motion.value('o:r')).toBe(1);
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

  it('takes the stack\'s fields and springs partially, by the same contract', () => {
    const resolved = resolveCenterMotion({ stack: { expand: { stiffness: 448, mass: 1 }, collapse: { damping: -1 }, step: 8, shrink: Number.NaN, cascade: 0.06, reveal: -5 } });
    expect(resolved.stack).toEqual({
      ...CENTER_MOTION.stack, expand: { stiffness: 448, damping: CENTER_MOTION.stack.expand.damping, mass: 1 }, step: 8, cascade: 0.06,
    });
    expect(resolveCenterMotion({ stack: { expand: { stiffness: 0 } } }).stack.expand).toEqual(CENTER_MOTION.stack.expand);
  });

  it('starts the stack from the Island\'s shape springs, 900/60 with mass 2 out and 900/45 with mass 1 back: 10 px and 6 % per edge, 160 ms reveal from 4 px, no cascade', () => {
    expect(CENTER_MOTION.stack).toEqual({
      expand: { stiffness: 900, damping: 60, mass: 2 }, collapse: { stiffness: 900, damping: 45, mass: 1 },
      step: 10, shrink: 0.06, reveal: 160, blur: 4, cascade: 0,
    });
    expect(CENTER_MOTION.stack.expand).toEqual(MOTION.shapeOpen);
    expect(CENTER_MOTION.stack.collapse).toEqual(MOTION.shapeClose);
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
