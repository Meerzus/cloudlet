import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CENTER_BACKDROP, resolveCenterBackdrop } from '../../packages/toast/src/react/center-backdrop.js';
// The laboratory's "Backdrop" section: its baseline must be the package's numbers.
import {
  activeBackdropPreset, backdropBaseline, backdropKnobs, backdropOverrides, backdropPresets, backdropQueryDefaults, backdropSummary,
  backdropTokens, parseBackdropTuning, readBackdropQuery, writeBackdropQuery,
} from '../../apps/lab/src/center-backdrop.js';

const styles = readFileSync(new URL('../../packages/toast/src/styles.css', import.meta.url), 'utf8');
const token = (name: string) => styles.match(new RegExp(`${name}:\\s*([^;]+);`))?.[1];
const preset = (id: string) => backdropPresets.find(item => item.id === id)!;
const query = (text: string) => readBackdropQuery(new URLSearchParams(text));

describe('laboratory center backdrop', () => {
  it('starts from the package: the tokens of styles.css and CENTER_BACKDROP.layers', () => {
    for (const knob of backdropKnobs) {
      if (knob.token) expect(token(knob.token), knob.token).toBe(`${backdropBaseline[knob.key]}${knob.unit}`);
    }
    expect(backdropBaseline.layers).toBe(CENTER_BACKDROP.layers);
    expect(backdropTokens(backdropBaseline)).toEqual([]);
    expect(activeBackdropPreset(backdropBaseline, 'auto')).toBe('default');
  });

  it('reads the switches from the address, anything unknown as the default', () => {
    expect(query('')).toEqual(backdropQueryDefaults);
    expect(query('backdrop=tint&layers=single&scrollTint=1&transparency=1&page=busy&meter=1'))
      .toEqual({ backdrop: 'tint', layers: 'single', scrollTint: true, transparency: true, page: 'busy', meter: true });
    expect(query('backdrop=none&layers=progressive')).toMatchObject({ backdrop: 'none', layers: 'progressive' });
    expect(query('backdrop=frosted&layers=7&scrollTint=true&transparency=yes&page=loud&meter=on')).toEqual(backdropQueryDefaults);
  });

  it('writes only what differs from the defaults and keeps the other parameters', () => {
    const params = new URLSearchParams('fixture=center&side=left&page=busy&scrollTint=1');
    writeBackdropQuery(params, backdropQueryDefaults);
    expect(params.toString()).toBe('fixture=center&side=left');
    const all = { backdrop: 'none', layers: 'progressive', scrollTint: true, transparency: true, page: 'busy', meter: true } as const;
    writeBackdropQuery(params, all);
    expect(readBackdropQuery(params)).toEqual(all);
  });

  it('gives the package preset and the three bench presets with the bench tones', () => {
    expect(preset('default')).toMatchObject({ layers: 'auto', tuning: { blur: 24, reach: 220, blurTint: 65, tint: 70, layers: 5 } });
    expect(preset('bench')).toMatchObject({ layers: 'progressive', tuning: { blur: 24, reach: 220, blurTint: 30, tint: 45, layers: 5 } });
    expect(preset('lean')).toMatchObject({ layers: 'progressive', tuning: { blur: 16, reach: 160, blurTint: 30, tint: 45, layers: 4 } });
    expect(preset('single')).toMatchObject({ layers: 'single', tuning: { blur: 24, reach: 220, blurTint: 30, tint: 45 } });
    for (const item of backdropPresets) expect(activeBackdropPreset(item.tuning, item.layers)).toBe(item.id);
    // The layer knob counts under Progressive only.
    expect(activeBackdropPreset({ ...preset('single').tuning, layers: 7 }, 'single')).toBe('single');
    expect(activeBackdropPreset({ ...preset('bench').tuning, layers: 6 }, 'progressive')).toBeNull();
    expect(activeBackdropPreset(preset('bench').tuning, 'auto')).toBeNull();
  });

  it('turns the switches and the knobs into motion.overrides.backdrop, through the package resolver', () => {
    expect(backdropOverrides(backdropBaseline, { layers: 'auto', scrollTint: false })).toEqual({});
    expect(backdropOverrides(preset('lean').tuning, { layers: 'progressive', scrollTint: false })).toEqual({ layers: 4 });
    expect(backdropOverrides(preset('lean').tuning, { layers: 'single', scrollTint: true })).toEqual({ layers: 1, scrollTint: true });
    // Progressive and Single act in an Apple engine too; Auto leaves it one layer.
    expect(resolveCenterBackdrop(backdropOverrides(backdropBaseline, { layers: 'progressive', scrollTint: false }), true).layers).toBe(5);
    expect(resolveCenterBackdrop(backdropOverrides(backdropBaseline, { layers: 'single', scrollTint: false }), false).layers).toBe(1);
    expect(resolveCenterBackdrop(backdropOverrides(backdropBaseline, { layers: 'auto', scrollTint: false }), true).layers).toBe(1);
    for (let layers = 2; layers <= 8; layers += 1) {
      expect(resolveCenterBackdrop(backdropOverrides({ ...backdropBaseline, layers }, { layers: 'progressive', scrollTint: false }), false).layers).toBe(layers);
    }
  });

  it('writes the tokens that differ, and prints every number in force as CSS and JSON', () => {
    expect(backdropTokens(preset('lean').tuning)).toEqual([
      ['--cloudlet-center-blur', '16px'], ['--cloudlet-center-backdrop-reach', '160px'],
      ['--cloudlet-center-blur-tint', '30%'], ['--cloudlet-center-tint', '45%'],
    ]);
    const summary = backdropSummary(preset('lean').tuning, { ...backdropQueryDefaults, layers: 'progressive', scrollTint: true });
    expect(summary).toContain('preset: Lean');
    expect(summary).toContain('--cloudlet-center-blur: 16px;');
    expect(summary).toContain('--cloudlet-center-tint: 45%;');
    expect(JSON.parse(summary.slice(summary.indexOf('\n{\n')))).toEqual({ backdrop: { layers: 4, scrollTint: true } });
    expect(backdropSummary(backdropBaseline, backdropQueryDefaults)).toContain('--cloudlet-center-blur-tint: 65%;');
  });

  it('accepts a stored tuning only whole and in range', () => {
    expect(parseBackdropTuning(JSON.stringify(preset('lean').tuning))).toEqual(preset('lean').tuning);
    expect(parseBackdropTuning(null)).toBeNull();
    expect(parseBackdropTuning('{')).toBeNull();
    expect(parseBackdropTuning(JSON.stringify({ ...backdropBaseline, layers: 1 }))).toBeNull();
    expect(parseBackdropTuning(JSON.stringify({ ...backdropBaseline, layers: 4.5 }))).toBeNull();
    expect(parseBackdropTuning(JSON.stringify({ ...backdropBaseline, blur: -1 }))).toBeNull();
    expect(parseBackdropTuning(JSON.stringify({ ...backdropBaseline, tint: '70%' }))).toBeNull();
    const { reach: _, ...partial } = backdropBaseline;
    expect(parseBackdropTuning(JSON.stringify(partial))).toBeNull();
  });
});
