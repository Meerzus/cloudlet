import { describe, expect, it } from 'vitest';
import { CENTER_MOTION, resolveCenterMotion } from '../../packages/toast/src/react/center-motion.js';
// The laboratory's copy of the center's motion values must match the package.
import { activePreset, activeStackPreset, baselineTuning, centerBaseline, centerConstants, centerOverrides, centerPresets, centerSummary, closeSpring, parseTuning, stackPresets } from '../../apps/lab/src/center-motion.js';
import type { CenterTuning } from '../../apps/lab/src/center-motion.js';

const preset = (id: string) => centerPresets.find(item => item.id === id)!.tuning;
const stack = (id: string) => ({ ...baselineTuning, stack: stackPresets.find(item => item.id === id)!.stack });

describe('laboratory center motion', () => {
  it('matches CENTER_MOTION of the package field by field (a tuning changes both)', () => {
    expect(centerBaseline).toEqual(CENTER_MOTION);
    expect(centerOverrides(baselineTuning)).toEqual({});
    expect(resolveCenterMotion(centerOverrides(baselineTuning))).toEqual(CENTER_MOTION);
    // The package's drawer is the bench's, its stack the Island's.
    expect(activePreset(baselineTuning)).toBe('bench');
    expect(activeStackPreset(baselineTuning)).toBe('island');
    expect(centerPresets.find(item => item.id === 'bench')!.note).toMatch(/^The package: /);
    expect(stackPresets.filter(item => item.note.startsWith('The package: ')).map(item => item.id)).toEqual(['island']);
  });

  it('gives every constant of the center a knob', () => {
    const constants = centerConstants(baselineTuning);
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
    const tuning: CenterTuning = { ...baselineTuning, open: { stiffness: 400, damping: 20, mass: 1, critical: false }, close: { ...baselineTuning.close, linked: true, factor: 4 } };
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
    expect(centerSummary(baselineTuning, 1)).toContain('close: ×1.5 open → 480 / 43.82 (critical) / mass 1');
  });

  it('accepts a stored tuning only in the full shape and in range', () => {
    expect(parseTuning(JSON.stringify(preset('island')))).toEqual(preset('island'));
    expect(parseTuning(null)).toBeNull();
    expect(parseTuning('{')).toBeNull();
    expect(parseTuning(JSON.stringify({ ...baselineTuning, lag: -1 }))).toBeNull();
    expect(parseTuning(JSON.stringify({ ...baselineTuning, open: { ...baselineTuning.open, mass: 0 } }))).toBeNull();
    expect(parseTuning(JSON.stringify({ ...baselineTuning, close: { ...baselineTuning.close, linked: 'yes' } }))).toBeNull();
  });

  it('gives the stack presets through the package resolver, apart from the drawer: the Island\'s is the package\'s own', () => {
    expect(centerOverrides(stack('island'))).toEqual({});
    const island = resolveCenterMotion(centerOverrides(stack('island')));
    expect(island.stack).toEqual({ expand: { stiffness: 900, damping: 60, mass: 2 }, collapse: { stiffness: 900, damping: 45, mass: 1 }, step: 10, shrink: 0.06, reveal: 160, blur: 4, cascade: 0 });
    expect(island.open).toEqual(CENTER_MOTION.open);
    const bench = resolveCenterMotion(centerOverrides(stack('bench')));
    expect(bench.stack).toEqual({ ...CENTER_MOTION.stack, expand: { stiffness: 448, damping: 2 * Math.sqrt(448), mass: 1 }, collapse: { stiffness: 448, damping: 2 * Math.sqrt(448), mass: 1 }, step: 8, shrink: 0.05 });
    expect(activeStackPreset(stack('bench'))).toBe('bench');
    expect(centerSummary(stack('bench'), 1)).toContain('stack expand: 448 / 42.33 (critical) / mass 1');
    const soft = resolveCenterMotion(centerOverrides(stack('soft')));
    expect(soft.stack).toEqual({ ...CENTER_MOTION.stack, expand: { stiffness: 300, damping: 35, mass: 1 }, collapse: { stiffness: 300, damping: 35, mass: 1 }, step: 6, shrink: 0.04, cascade: 0.06 });
    // Only what differs, nested in the shape of motion.overrides.
    expect(centerOverrides({ ...baselineTuning, stack: { ...baselineTuning.stack, expand: { ...baselineTuning.stack.expand, stiffness: 600 } } }))
      .toEqual({ stack: { expand: { stiffness: 600 } } });
    // "Critical" derives the damping from the stiffness and the mass.
    expect(centerOverrides({ ...baselineTuning, stack: { ...baselineTuning.stack, expand: { ...baselineTuning.stack.expand, stiffness: 600, critical: true } } }))
      .toEqual({ stack: { expand: { stiffness: 600, damping: 2 * Math.sqrt(600 * 2) } } });
    // A stack preset leaves the drawer's preset in force, and a drawer preset the stack's.
    expect(activePreset(stack('soft'))).toBe('bench');
    expect(activeStackPreset(stack('soft'))).toBe('soft');
    expect(activeStackPreset({ ...preset('island'), stack: stack('island').stack })).toBe('island');
    expect(activePreset({ ...preset('island'), stack: stack('island').stack })).toBe('island');
    const summary = centerSummary(stack('island'), 1);
    expect(summary).toContain('stack preset: Island');
    expect(summary).toContain('stack expand: 900 / 60 / mass 2');
    expect(summary).toContain('stack deck: step 10 px · narrower 6 % per edge');
    expect(summary).toContain('cascade 0 % per card');
  });

  it('keeps a drawer tuning stored before the stack had knobs and gives it the package\'s stack', () => {
    const { stack: _stack, ...old } = preset('soft');
    expect(parseTuning(JSON.stringify(old))).toEqual(preset('soft'));
    expect(parseTuning(JSON.stringify({ ...baselineTuning, stack: { ...baselineTuning.stack, step: -1 } }))).toBeNull();
  });
});
