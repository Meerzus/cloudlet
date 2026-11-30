import type { NotificationCenterBackdropConstants } from '@cloudlet/toast/center';

type Option<T extends readonly (readonly [string, string])[]> = T[number][0];

/** The center's `backdrop` prop. */
export const backdrops = [['blur', 'Blur'], ['tint', 'Tint'], ['none', 'None']] as const;
/**
 * The blur's layers: `auto` leaves them to the center (five, one in an Apple engine); `progressive`
 * sets `motion.overrides.backdrop.layers` to the "layers" knob (five unless tuned), `single` to one,
 * also in an Apple engine.
 */
export const layerChoices = [['auto', 'Auto'], ['progressive', 'Progressive'], ['single', 'Single']] as const;
/** What lies under the center: the page as it is, or a long busy one to judge the blur and the contrast on. */
export const pages = [['plain', 'Plain'], ['busy', 'Busy']] as const;

/** The backdrop's switches, kept in the address (`backdrop`, `layers`, `scrollTint=1`, `transparency=1`, `page=busy`, `meter=1`). */
export interface BackdropQuery {
  readonly backdrop: Option<typeof backdrops>;
  readonly layers: Option<typeof layerChoices>;
  /** `motion.overrides.backdrop.scrollTint`. */
  readonly scrollTint: boolean;
  /** `data-reduced-transparency` on `<html>`. */
  readonly transparency: boolean;
  readonly page: Option<typeof pages>;
  /** "Frame meter": the corner readout of the last motion's frames (`meter=1`). */
  readonly meter: boolean;
}
export const backdropQueryDefaults: BackdropQuery = { backdrop: 'blur', layers: 'auto', scrollTint: false, transparency: false, page: 'plain', meter: false };

const values = <T extends readonly (readonly [string, string])[]>(options: T) => options.map(([value]) => value) as Option<T>[];
const pick = <T extends string>(value: string | null, options: readonly T[], fallback: T): T =>
  options.includes(value as T) ? value as T : fallback;

/** Anything unknown is the default: an old or hand-typed link still opens the page. */
export function readBackdropQuery(params: URLSearchParams): BackdropQuery {
  return {
    backdrop: pick(params.get('backdrop'), values(backdrops), backdropQueryDefaults.backdrop),
    layers: pick(params.get('layers'), values(layerChoices), backdropQueryDefaults.layers),
    scrollTint: params.get('scrollTint') === '1',
    transparency: params.get('transparency') === '1',
    page: pick(params.get('page'), values(pages), backdropQueryDefaults.page),
    meter: params.get('meter') === '1',
  };
}

/** Writes only what differs from the defaults, so the default page keeps a bare address. */
export function writeBackdropQuery(params: URLSearchParams, query: BackdropQuery) {
  for (const key of ['backdrop', 'layers', 'page'] as const) {
    if (query[key] === backdropQueryDefaults[key]) params.delete(key); else params.set(key, query[key]);
  }
  for (const key of ['scrollTint', 'transparency', 'meter'] as const) {
    if (query[key]) params.set(key, '1'); else params.delete(key);
  }
}

/**
 * What the "Backdrop" knobs edit: the four tokens (radius and reach in px, tones in %) and how many
 * layers "Progressive" has.
 */
export interface BackdropTuning {
  /** `--cloudlet-center-blur`, px. */
  readonly blur: number;
  /** `--cloudlet-center-backdrop-reach`, px. */
  readonly reach: number;
  /** `--cloudlet-center-blur-tint`, %. */
  readonly blurTint: number;
  /** `--cloudlet-center-tint`, %. */
  readonly tint: number;
  /** `motion.overrides.backdrop.layers` under "Progressive", 2–8. */
  readonly layers: number;
}

/**
 * The package's numbers: the tokens in styles.css and `CENTER_BACKDROP.layers`;
 * tests/unit/lab-center-backdrop.test.ts fails when they drift apart. Change both together.
 */
export const backdropBaseline: BackdropTuning = { blur: 24, reach: 220, blurTint: 65, tint: 70, layers: 5 };

/** Each knob: its token (none for the layer count), unit, range and step, as on the bench. */
export const backdropKnobs = [
  { key: 'blur', label: 'Blur radius', token: '--cloudlet-center-blur', unit: 'px', min: 0, max: 48, step: 1 },
  { key: 'reach', label: 'Reach', token: '--cloudlet-center-backdrop-reach', unit: 'px', min: 0, max: 480, step: 10 },
  { key: 'blurTint', label: 'Tone over the blur', token: '--cloudlet-center-blur-tint', unit: '%', min: 0, max: 100, step: 1 },
  { key: 'tint', label: 'Tone of Tint', token: '--cloudlet-center-tint', unit: '%', min: 0, max: 100, step: 1 },
  { key: 'layers', label: 'Layers (Progressive)', token: null, unit: '', min: 2, max: 8, step: 1 },
] as const satisfies readonly { key: keyof BackdropTuning; label: string; token: string | null; unit: string; min: number; max: number; step: number }[];

/** The bench's tones: 30 % over the blur, its Tint never under 45 %. */
const benchTones = { blurTint: 30, tint: 45 };

/**
 * Four looks side by side: the package as it ships, and the bench's three with its tones, under
 * which the center's text drops below 4.5:1 over a busy page. A preset sets the knobs and the
 * Layers switch.
 */
export const backdropPresets = [
  { id: 'default', label: 'Default', note: 'The package: 5 layers (1 in Safari), 24 px, reach 220, tones 65 % / 70 %', layers: 'auto',
    tuning: backdropBaseline },
  { id: 'bench', label: 'Bench', note: '5 layers, 24 px, reach 220, tones 30 % / 45 % · the bench’s look, text below 4.5:1', layers: 'progressive',
    tuning: { ...backdropBaseline, ...benchTones } },
  { id: 'lean', label: 'Lean', note: '4 layers, 16 px, reach 160, tones 30 % / 45 % · text below 4.5:1', layers: 'progressive',
    tuning: { ...backdropBaseline, ...benchTones, blur: 16, reach: 160, layers: 4 } },
  { id: 'single', label: 'Single', note: '1 layer, 24 px (×0.7 = 17), reach 220, tones 30 % / 45 % · text below 4.5:1', layers: 'single',
    tuning: { ...backdropBaseline, ...benchTones } },
] as const satisfies readonly { id: string; label: string; note: string; layers: Option<typeof layerChoices>; tuning: BackdropTuning }[];
export type BackdropPresetId = typeof backdropPresets[number]['id'];

const tokenKeys = ['blur', 'reach', 'blurTint', 'tint'] as const;

/**
 * The preset the knobs and the Layers switch give, or null for numbers of one's own. The layer knob
 * counts only under "Progressive", the only switch it acts on.
 */
export function activeBackdropPreset(tuning: BackdropTuning, layers: BackdropQuery['layers']): BackdropPresetId | null {
  return backdropPresets.find(preset => preset.layers === layers
    && tokenKeys.every(key => tuning[key] === preset.tuning[key])
    && (layers !== 'progressive' || tuning.layers === preset.tuning.layers))?.id ?? null;
}

/** `motion.overrides.backdrop` for the switches and the knobs; empty when the center decides alone. */
export function backdropOverrides(tuning: BackdropTuning, query: Pick<BackdropQuery, 'layers' | 'scrollTint'>): Partial<NotificationCenterBackdropConstants> {
  const layers = query.layers === 'progressive' ? tuning.layers : query.layers === 'single' ? 1 : undefined;
  return { ...layers === undefined ? {} : { layers }, ...query.scrollTint ? { scrollTint: true } : {} };
}

/** The tokens that differ from the package, as CSS declarations; none for the package's numbers. */
export function backdropTokens(tuning: BackdropTuning): readonly (readonly [string, string])[] {
  return backdropKnobs.flatMap(knob => knob.token && tuning[knob.key] !== backdropBaseline[knob.key]
    ? [[knob.token, `${tuning[knob.key]}${knob.unit}`] as const] : []);
}

/** The numbers in force to copy: every token as CSS and the motion channel as JSON. */
export function backdropSummary(tuning: BackdropTuning, query: BackdropQuery): string {
  const preset = activeBackdropPreset(tuning, query.layers);
  const tokens = backdropKnobs.flatMap(knob => knob.token ? [`  ${knob.token}: ${tuning[knob.key]}${knob.unit};`] : []);
  return [
    `/* backdrop="${query.backdrop}" · preset: ${preset ? backdropPresets.find(item => item.id === preset)!.label : 'own numbers'} */`,
    '.cloudlet-host {', ...tokens, '}',
    JSON.stringify({ backdrop: backdropOverrides(tuning, query) }, null, 2),
  ].join('\n');
}

/**
 * A stored tuning back from sessionStorage: every knob a finite number in its range (the layer count
 * an integer), or null and the package's numbers come back.
 */
export function parseBackdropTuning(text: string | null): BackdropTuning | null {
  if (!text) return null;
  let value: unknown;
  try { value = JSON.parse(text); } catch { return null; }
  if (!value || typeof value !== 'object') return null;
  const source = value as Record<string, unknown>;
  const valid = backdropKnobs.every(knob => {
    const entry = source[knob.key];
    return typeof entry === 'number' && Number.isFinite(entry) && entry >= knob.min && entry <= knob.max
      && (knob.key !== 'layers' || Number.isInteger(entry));
  });
  return valid ? Object.fromEntries(backdropKnobs.map(knob => [knob.key, source[knob.key]])) as unknown as BackdropTuning : null;
}
