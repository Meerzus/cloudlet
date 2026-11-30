import { describe, expect, it } from 'vitest';
import { CENTER_MOTION, resolveCenterMotion } from '../../packages/toast/src/react/center-motion.js';
// The laboratory's copy of the center's motion values must match the package.
import { activePreset, benchTuning, centerBaseline, centerConstants, centerOverrides, centerPresets, centerSummary, closeSpring, parseTuning } from '../../apps/lab/src/center-motion.js';
import type { CenterTuning } from '../../apps/lab/src/center-motion.js';

const preset = (id: string) => centerPresets.find(item => item.id === id)!.tuning;

describe('laboratory center motion', () => {
  it('matches CENTER_MOTION of the package field by field (a tuning changes both)', () => {
    expect(centerBaseline).toEqual(CENTER_MOTION);
    expect(centerOverrides(benchTuning)).toEqual({});
    expect(resolveCenterMotion(centerOverrides(benchTuning))).toEqual(CENTER_MOTION);
    expect(activePreset(benchTuning)).toBe('bench');
  });

  it('gives every constant of the center a knob', () => {
    const constants = centerConstants(benchTuning);
    expect(Object.keys(constants).sort()).toEqual(Object.keys(CENTER_MOTION).sort());
    for (const [key, value] of Object.entries(CENTER_MOTION)) {
      if (typeof value === 'object') expect(Object.keys((constants as unknown as Record<string, object>)[key]!).sort()).toEqual(Object.keys(value).sort());
    }
  });

  it('turns the presets into the numbers of the brief, through the package resolver', () => {
    const island = resolveCenterMotion(centerOverrides(preset('island')));
    expect(island.open).toEqual({ stiffness: 900, damping: 60, mass: 2 });
    expect(island.close).toEqual({ stiffness: 900, damping: 45, mass: 1 });
    expect(island.lag).toBe(0.08);
    expect(island.reflow).toEqual(CENTER_MOTION.reflow);

    const soft = resolveCenterMotion(centerOverrides(preset('soft')));
    expect(soft.open).toEqual({ stiffness: 220, damping: 2 * Math.sqrt(220), mass: 1 });
    expect(soft.close.stiffness).toBeCloseTo(286, 9);
    // Linked closing keeps the damping ratio: critical stays critical.
    expect(soft.close.damping).toBeCloseTo(2 * Math.sqrt(286), 9);
    expect(soft.lag).toBe(0.18);
    expect(activePreset(preset('soft'))).toBe('soft');
    expect(activePreset(preset('island'))).toBe('island');
  });

  it('links closing to opening and keeps the ratio for an underdamped spring', () => {
    const tuning: CenterTuning = { ...benchTuning, open: { stiffness: 400, damping: 20, mass: 1, critical: false }, close: { ...benchTuning.close, linked: true, factor: 4 } };
    expect(closeSpring(tuning)).toEqual({ stiffness: 1600, damping: 40, mass: 1 });
    expect(activePreset(tuning)).toBeNull();
    expect(centerOverrides(tuning)).toEqual({ open: { stiffness: 400, damping: 20 }, close: { stiffness: 1600, damping: 40 } });
  });

  it('writes the numbers in force as text to read out', () => {
    const summary = centerSummary(preset('island'), 0.25);
    expect(summary).toContain('preset: Island · timeScale 0.25');
    expect(summary).toContain('open: 900 / 60 / mass 2');
    expect(summary).toContain('close: 900 / 45 / mass 1');
    expect(summary).toContain('trail: 8 % per card');
    expect(centerSummary(benchTuning, 1)).toContain('close: ×1.5 open → 480 / 43.82 (critical) / mass 1');
  });

  it('accepts a stored tuning only in the full shape and in range', () => {
    expect(parseTuning(JSON.stringify(preset('island')))).toEqual(preset('island'));
    expect(parseTuning(null)).toBeNull();
    expect(parseTuning('{')).toBeNull();
    expect(parseTuning(JSON.stringify({ ...benchTuning, lag: -1 }))).toBeNull();
    expect(parseTuning(JSON.stringify({ ...benchTuning, open: { ...benchTuning.open, mass: 0 } }))).toBeNull();
    expect(parseTuning(JSON.stringify({ ...benchTuning, close: { ...benchTuning.close, linked: 'yes' } }))).toBeNull();
  });
});
