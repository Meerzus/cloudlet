import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CLEAR_CONFIRM, createTwoStep } from '../../packages/toast/src/react/two-step.js';

describe('two-step clear', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  function setup() {
    const changes: (string | null)[] = [];
    const twoStep = createTwoStep({ onChange: armed => changes.push(armed) });
    return { twoStep, changes, clear: vi.fn() };
  }

  it('arms on the first press and clears on a second press within three seconds', () => {
    const { twoStep, changes, clear } = setup();
    expect(CLEAR_CONFIRM).toBe(3000);
    twoStep.press('all', clear);
    expect(twoStep.armed()).toBe('all');
    vi.advanceTimersByTime(CLEAR_CONFIRM - 1);
    twoStep.press('all', clear);
    expect(clear).toHaveBeenCalledOnce();
    expect(twoStep.armed()).toBeNull();
    expect(changes).toEqual(['all', null]);
    // Cleared, the next press arms again.
    twoStep.press('all', clear);
    expect(twoStep.armed()).toBe('all');
  });

  it('disarms when its time runs out', () => {
    const { twoStep, changes, clear } = setup();
    twoStep.press('all', clear);
    vi.advanceTimersByTime(CLEAR_CONFIRM);
    expect(twoStep.armed()).toBeNull();
    expect(changes).toEqual(['all', null]);
    twoStep.press('all', clear);
    expect(clear).not.toHaveBeenCalled();
  });

  it('ignores the second click of a double click: it arms and no more', () => {
    const { twoStep, clear } = setup();
    twoStep.press('all', clear, 1);
    twoStep.press('all', clear, 2);
    expect(clear).not.toHaveBeenCalled();
    expect(twoStep.armed()).toBe('all');
    // A later single click (or a key, detail 0) confirms.
    twoStep.press('all', clear, 0);
    expect(clear).toHaveBeenCalledOnce();
  });

  it('disarms on blur of the armed button only', () => {
    const { twoStep, changes, clear } = setup();
    twoStep.press('group:a', clear);
    twoStep.disarm('group:b');
    expect(twoStep.armed()).toBe('group:a');
    twoStep.disarm('group:a');
    expect(twoStep.armed()).toBeNull();
    twoStep.press('group:a', clear);
    twoStep.disarm();
    expect(twoStep.armed()).toBeNull();
    // The cancelled timers fire nothing later.
    vi.advanceTimersByTime(CLEAR_CONFIRM);
    expect(changes).toEqual(['group:a', null, 'group:a', null]);
  });

  it('keeps one button armed: arming another disarms the first and restarts the time', () => {
    const { twoStep, changes, clear } = setup();
    twoStep.press('group:a', clear);
    vi.advanceTimersByTime(2000);
    twoStep.press('all', clear);
    expect(twoStep.armed()).toBe('all');
    vi.advanceTimersByTime(2000);
    expect(twoStep.armed()).toBe('all');
    twoStep.press('group:a', clear);
    expect(clear).not.toHaveBeenCalled();
    expect(changes).toEqual(['group:a', 'all', 'group:a']);
  });

  it('disarms when the armed button leaves the surface or the surface closes', () => {
    const { twoStep, changes, clear } = setup();
    twoStep.press('stack:a', clear);
    twoStep.retain(id => id === 'stack:a');
    expect(twoStep.armed()).toBe('stack:a');
    twoStep.retain(() => false);
    expect(twoStep.armed()).toBeNull();
    // Nothing armed: no notice.
    twoStep.retain(() => false);
    expect(changes).toEqual(['stack:a', null]);
  });

  it('stops quietly on dispose', () => {
    const { twoStep, changes, clear } = setup();
    twoStep.press('all', clear);
    twoStep.dispose();
    vi.advanceTimersByTime(CLEAR_CONFIRM);
    expect(twoStep.armed()).toBeNull();
    expect(changes).toEqual(['all']);
  });

  it('runs on the timers it is given (the surface window)', () => {
    const timers = { setTimeout: vi.fn(() => 7), clearTimeout: vi.fn() };
    const twoStep = createTwoStep({ onChange: () => {}, timers });
    twoStep.press('clear', () => {});
    expect(timers.setTimeout).toHaveBeenCalledWith(expect.any(Function), CLEAR_CONFIRM);
    twoStep.disarm();
    expect(timers.clearTimeout).toHaveBeenCalledWith(7);
  });
});
