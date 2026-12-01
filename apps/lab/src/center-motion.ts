import type { NotificationCenterMotionConstants, NotificationCenterMotionOverrides } from '@cloudlet/toast/center';

const critical = (stiffness: number, mass = 1) => 2 * Math.sqrt(stiffness * mass);

/**
 * The notification center's motion as the "Center motion" panel's baseline. The package keeps the
 * same numbers in `react/center-motion.ts` (`CENTER_MOTION`); tests/unit/lab-center-motion.test.ts
 * fails when the two drift apart. Change both together.
 */
export const centerBaseline: NotificationCenterMotionConstants = {
  open: { stiffness: 320, damping: critical(320), mass: 1 },
  close: { stiffness: 480, damping: critical(480), mass: 1 },
  travel: 56,
  lag: 0.12,
  enter: { duration: 200, bounce: 0.25, scale: 0.25, fade: 160 },
  exit: { duration: 300, bounce: 0 },
  reflow: { stiffness: 448, damping: critical(448), mass: 1 },
  swap: 180, swapBlur: 4,
  reduced: 80,
  stack: {
    expand: { stiffness: 900, damping: 60, mass: 2 },
    collapse: { stiffness: 900, damping: 45, mass: 1 },
    step: 10, shrink: 0.06, reveal: 160, blur: 4, cascade: 0,
  },
};

/** A spring as the panel edits it: "critical" derives the damping from stiffness and mass. */
export interface SpringKnob { readonly stiffness: number; readonly damping: number; readonly mass: number; readonly critical: boolean }

/**
 * What the panel edits. Closing either follows opening ("× open": stiffness × factor, the same mass
 * and the same damping ratio, so a critical opening closes critically) or is a spring of its own.
 */
export interface CenterTuning {
  readonly open: SpringKnob;
  readonly close: SpringKnob & { readonly linked: boolean; readonly factor: number };
  readonly reflow: SpringKnob;
  readonly travel: number;
  /** A share: 0.12 is 12 %. */
  readonly lag: number;
  readonly enter: NotificationCenterMotionConstants['enter'];
  readonly exit: NotificationCenterMotionConstants['exit'];
  readonly swap: number;
  readonly swapBlur: number;
  readonly reduced: number;
  /** The groups' stack: tuned and preset apart from the drawer. */
  readonly stack: StackTuning;
}

/** What the "Stack" knobs edit: `CENTER_MOTION.stack` with its springs as knobs. */
export interface StackTuning {
  readonly expand: SpringKnob;
  readonly collapse: SpringKnob;
  readonly step: number;
  /** A share: 0.06 is 6 % narrower per edge. */
  readonly shrink: number;
  readonly reveal: number;
  readonly blur: number;
  /** A share of the way per card: 0.06 is 6 %. */
  readonly cascade: number;
}

const knob = (stiffness: number, damping: number, mass: number, isCritical: boolean): SpringKnob =>
  ({ stiffness, damping: isCritical ? critical(stiffness, mass) : damping, mass, critical: isCritical });

/** The package's stack: the Island's shape springs over a deck of 10 px steps, 6 % narrower per edge. */
const stackIsland: StackTuning = {
  expand: knob(900, 60, 2, false), collapse: knob(900, 45, 1, false),
  step: centerBaseline.stack.step, shrink: centerBaseline.stack.shrink, reveal: centerBaseline.stack.reveal,
  blur: centerBaseline.stack.blur, cascade: centerBaseline.stack.cascade,
};

/** The bench's stack: the reflow's spring, critically damped, over a shallower deck. */
const stackBench: StackTuning = { ...stackIsland, expand: knob(448, 0, 1, true), collapse: knob(448, 0, 1, true), step: 8, shrink: 0.05 };

/** The package's numbers as the panel edits them: the bench's drawer and the Island's stack. */
const baseline: CenterTuning = {
  open: knob(320, 0, 1, true),
  close: { ...knob(480, 0, 1, true), linked: true, factor: 1.5 },
  reflow: knob(448, 0, 1, true),
  travel: centerBaseline.travel, lag: centerBaseline.lag,
  enter: centerBaseline.enter, exit: centerBaseline.exit,
  swap: centerBaseline.swap, swapBlur: centerBaseline.swapBlur, reduced: centerBaseline.reduced,
  stack: stackIsland,
};

/**
 * Three variants of the drawer side by side: the bench's numbers (the package's baseline), the
 * Island's shape springs and a softer drawer. Everything they do not name stays at the baseline.
 */
export const centerPresets = [
  { id: 'bench', label: 'Bench', note: 'The package: 320 critical, closing ×1.5, trail 12 %', tuning: baseline },
  { id: 'island', label: 'Island', note: 'open 900/60/2, close 900/45/1, trail 8 %', tuning: {
    ...baseline, open: knob(900, 60, 2, false), close: { ...knob(900, 45, 1, false), linked: false, factor: 1.5 }, lag: 0.08,
  } },
  { id: 'soft', label: 'Soft', note: '220 critical, closing ×1.3, trail 18 %', tuning: {
    ...baseline, open: knob(220, 0, 1, true), close: { ...knob(286, 0, 1, true), linked: true, factor: 1.3 }, lag: 0.18,
  } },
] as const satisfies readonly { id: string; label: string; note: string; tuning: CenterTuning }[];
export type CenterPresetId = typeof centerPresets[number]['id'];

/**
 * The stack's three variants, apart from the drawer's: the bench's deck on the reflow's spring, the
 * Island's shape springs with a deeper deck (the package's baseline) and a soft FAQ-like spring
 * with a cascade.
 */
export const stackPresets = [
  { id: 'bench', label: 'Bench', note: '448 critical, step 8, narrower 5 %, cascade 0', stack: stackBench },
  { id: 'island', label: 'Island', note: 'The package: expand 900/60/2, collapse 900/45/1, step 10, narrower 6 %', stack: stackIsland },
  { id: 'soft', label: 'Soft', note: '300/35/1, step 6, narrower 4 %, cascade 6 %', stack: {
    ...stackIsland, expand: knob(300, 35, 1, false), collapse: knob(300, 35, 1, false), step: 6, shrink: 0.04, cascade: 0.06,
  } },
] as const satisfies readonly { id: string; label: string; note: string; stack: StackTuning }[];
export type StackPresetId = typeof stackPresets[number]['id'];

const springOf = (value: SpringKnob) =>
  ({ stiffness: value.stiffness, damping: value.critical ? critical(value.stiffness, value.mass) : value.damping, mass: value.mass });

/** Closing as it runs: derived from opening while linked. */
export function closeSpring(tuning: CenterTuning) {
  if (!tuning.close.linked) return springOf(tuning.close);
  const open = springOf(tuning.open);
  const factor = tuning.close.factor;
  return { stiffness: open.stiffness * factor, damping: open.damping * Math.sqrt(factor), mass: open.mass };
}

/** The complete constants the panel's tuning gives. */
export function centerConstants(tuning: CenterTuning): NotificationCenterMotionConstants {
  return {
    open: springOf(tuning.open), close: closeSpring(tuning), reflow: springOf(tuning.reflow),
    travel: tuning.travel, lag: tuning.lag, enter: { ...tuning.enter }, exit: { ...tuning.exit },
    swap: tuning.swap, swapBlur: tuning.swapBlur, reduced: tuning.reduced,
    stack: {
      expand: springOf(tuning.stack.expand), collapse: springOf(tuning.stack.collapse),
      step: tuning.stack.step, shrink: tuning.stack.shrink, reveal: tuning.stack.reveal,
      blur: tuning.stack.blur, cascade: tuning.stack.cascade,
    },
  };
}

/** Two values differ when a person would see it; a derived critical damping is not a change. */
const same = (a: number, b: number) => Math.abs(a - b) < 1e-9;

/** Only what differs from the baseline, in the shape of `motion.overrides`. */
export function centerOverrides(tuning: CenterTuning): NotificationCenterMotionOverrides {
  // Nested to any depth: the stack's springs sit inside `stack`.
  type Tree = { readonly [key: string]: number | Tree };
  const diff = (values: Tree, base: Tree): Record<string, unknown> => {
    const result: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(values)) {
      const reference = base[key]!;
      if (typeof value === 'number') { if (!same(value, reference as number)) result[key] = value; continue; }
      const changed = diff(value, reference as Tree);
      if (Object.keys(changed).length) result[key] = changed;
    }
    return result;
  };
  return diff(centerConstants(tuning) as unknown as Tree, centerBaseline as unknown as Tree) as NotificationCenterMotionOverrides;
}

/** The drawer's constants alone: its presets leave the stack as it is. */
const drawerOf = (tuning: CenterTuning) => JSON.stringify(round({ ...centerConstants(tuning), stack: null }));
const stackOf = (tuning: CenterTuning) => JSON.stringify(round(centerConstants(tuning).stack));

/** The drawer preset whose constants the tuning gives, or null for numbers of one's own. */
export function activePreset(tuning: CenterTuning): CenterPresetId | null {
  const values = drawerOf(tuning);
  return centerPresets.find(preset => drawerOf(preset.tuning) === values)?.id ?? null;
}

/** The stack preset whose numbers the tuning's stack gives, or null. */
export function activeStackPreset(tuning: CenterTuning): StackPresetId | null {
  const values = stackOf(tuning);
  return stackPresets.find(preset => stackOf({ ...tuning, stack: preset.stack }) === values)?.id ?? null;
}
function round(value: unknown): unknown {
  if (typeof value === 'number') return Math.round(value * 1e6) / 1e6;
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, round(entry)]));
  return value;
}

const fixed = (value: number) => String(Math.round(value * 100) / 100);
const spring = (value: { stiffness: number; damping: number; mass: number }, isCritical: boolean) =>
  `${fixed(value.stiffness)} / ${fixed(value.damping)}${isCritical ? ' (critical)' : ''} / mass ${fixed(value.mass)}`;

/** The numbers as lines to read out: what the drawer runs on right now. */
export function centerSummary(tuning: CenterTuning, timeScale: number): string {
  const values = centerConstants(tuning);
  const preset = activePreset(tuning);
  const closeCritical = tuning.close.linked ? tuning.open.critical : tuning.close.critical;
  const stackPreset = activeStackPreset(tuning);
  const { stack } = values;
  return [
    `preset: ${preset ? centerPresets.find(item => item.id === preset)!.label : 'own numbers'} · timeScale ${timeScale}`,
    `open: ${spring(values.open, tuning.open.critical)}`,
    `close: ${tuning.close.linked ? `×${fixed(tuning.close.factor)} open → ` : ''}${spring(values.close, closeCritical)}`,
    `trail: ${fixed(values.lag * 100)} % per card · travel ${fixed(values.travel)} px`,
    `reflow: ${spring(values.reflow, tuning.reflow.critical)}`,
    `enter: ${fixed(values.enter.duration)} ms · bounce ${fixed(values.enter.bounce)} · scale ${fixed(values.enter.scale)} · fade ${fixed(values.enter.fade)} ms`,
    `exit: ${fixed(values.exit.duration)} ms · bounce ${fixed(values.exit.bounce)}`,
    `time ↔ clear: ${fixed(values.swap)} ms · blur ${fixed(values.swapBlur)} px · reduced fade ${fixed(values.reduced)} ms`,
    `stack preset: ${stackPreset ? stackPresets.find(item => item.id === stackPreset)!.label : 'own numbers'}`,
    `stack expand: ${spring(stack.expand, tuning.stack.expand.critical)}`,
    `stack collapse: ${spring(stack.collapse, tuning.stack.collapse.critical)}`,
    `stack deck: step ${fixed(stack.step)} px · narrower ${fixed(stack.shrink * 100)} % per edge`,
    `stack reveal: ${fixed(stack.reveal)} ms · blur ${fixed(stack.blur)} px · cascade ${fixed(stack.cascade * 100)} % per card`,
  ].join('\n');
}

/** The package's numbers, where the panel starts and what its fields compare with. */
export const baselineTuning = baseline;

/**
 * A stored tuning back from sessionStorage: every field of the baseline's shape must be there with
 * the same type, finite and not negative (stiffness and mass above zero), or the package's numbers
 * come back. A tuning stored before the stack had knobs keeps its drawer and gets the package's stack.
 */
export function parseTuning(text: string | null): CenterTuning | null {
  if (!text) return null;
  let value: unknown;
  try { value = JSON.parse(text); } catch { return null; }
  const valid = (shape: unknown, candidate: unknown, key = ''): boolean => {
    if (typeof shape === 'boolean') return typeof candidate === 'boolean';
    if (typeof shape === 'number') {
      return typeof candidate === 'number' && Number.isFinite(candidate) && (key === 'stiffness' || key === 'mass' || key === 'factor' ? candidate > 0 : candidate >= 0);
    }
    if (!shape || typeof shape !== 'object' || !candidate || typeof candidate !== 'object') return false;
    return Object.entries(shape).every(([field, entry]) => valid(entry, (candidate as Record<string, unknown>)[field], field));
  };
  if (value && typeof value === 'object' && !('stack' in value)) value = { ...value, stack: stackIsland };
  return valid(baseline, value) ? value as CenterTuning : null;
}
