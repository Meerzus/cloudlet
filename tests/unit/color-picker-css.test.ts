import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * The parts of color-picker.css that jsdom cannot lay out: the corners it takes from shadcn's
 * --radius and --primary, and the pressable bands of the sliders. The bands are checked in a browser
 * by the pickers audit (apps/site/scripts/audit-color-picker.mjs); here, their arithmetic.
 */
const css = readFileSync(new URL('../../apps/site/src/components/ui/color-picker/color-picker.css', import.meta.url), 'utf8');
const REM = 16;

/** The declarations of every top-level rule whose selector list is exactly `selector`, later ones winning. */
function rule(selector: string): Record<string, string> {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
  const matches = [...css.matchAll(new RegExp(`(?:^|\\n)${escaped}\\s*\\{([^}]*)\\}`, 'gu'))];
  expect(matches.length, selector).toBeGreaterThan(0);
  return Object.fromEntries(matches.flatMap((match) => match[1]!.split(';')).map((line) => line.trim()).filter(Boolean).map((line) => {
    const colon = line.indexOf(':');
    return [line.slice(0, colon).trim(), line.slice(colon + 1).trim()];
  }));
}
const rem = (value: string) => {
  const match = /^(-?[\d.]+)rem$/u.exec(value);
  expect(match, value).not.toBeNull();
  return Number(match![1]) * REM;
};
/** An `inset` shorthand of one or two lengths, as top, right, bottom, left. */
const inset = (value: string) => {
  const [vertical, horizontal = vertical] = value.split(/\s+/u);
  return { top: rem(vertical!), bottom: rem(vertical!), horizontal };
};

describe('color-picker.css: shadcn tokens', () => {
  it('takes every corner from --radius, except the round parts, and keeps its own look without one', () => {
    const radii = [...css.matchAll(/border-radius:\s*([^;]+);/gu)].map((match) => match[1]!.trim());
    for (const radius of radii) expect(radius, radius).toMatch(/^(9999px|var\(--color-picker-radius-(xl|lg|md)\))$/u);
    // Round: the swatch, the sliders and the thumbs.
    expect(radii.filter((radius) => radius === '9999px')).toHaveLength(3);
    const block = /--color-picker-radius-xl:\s*([^;]+);\s*--color-picker-radius-lg:\s*([^;]+);\s*--color-picker-radius-md:\s*([^;]+);/u.exec(css);
    expect(block?.slice(1)).toEqual(['calc(var(--radius, 1rem) + 0.25rem)', 'var(--radius, 1rem)', 'max(0px, calc(var(--radius, 1rem) - 0.125rem))']);
    // Without --radius (1rem): the panel 1.25rem, the field and the track 1rem, the area 0.875rem — the look before tokens.
    expect(rule('.color-picker-panel')['border-radius']).toBe('var(--color-picker-radius-xl)');
    expect(rule('.color-picker-value')['border-radius']).toBe('var(--color-picker-radius-lg)');
    expect(rule('.color-picker-area')['border-radius']).toBe('var(--color-picker-radius-md)');
  });

  it('marks the checked format and the copy check with --primary, and falls back to its neutral look', () => {
    expect(css).toContain('--color-picker-selected: var(--primary, var(--background));');
    expect(css).toContain('--color-picker-selected-text: var(--primary-foreground, var(--foreground));');
    expect(css).toContain('--color-picker-accent: var(--primary, var(--foreground));');
    expect(rule('.color-picker-segment-indicator').background).toBe('var(--color-picker-selected)');
    expect(rule('.color-picker-segment:has(:checked)').color).toBe('var(--color-picker-selected-text)');
    expect(rule('.color-picker-icon[data-copied]').color).toBe('var(--color-picker-accent)');
    // Hover never repaints the checked label: its rule comes after the hover's.
    expect(css.indexOf('.color-picker-segment:has(:checked) {')).toBeGreaterThan(css.indexOf('.color-picker-segment:hover {'));
  });
});

describe('color-picker.css: the sliders\' pressable bands', () => {
  const gap = rem(rule('.color-picker-body').gap!);
  const pill = rem(rule('.color-picker-slider').height!);
  const own = inset(rule('.color-picker-slider::before').inset!);
  const beforeSlider = rem(rule('.color-picker-slider:has(+ .color-picker-slider)::before').bottom!);
  const afterSlider = rem(rule('.color-picker-slider + .color-picker-slider::before').top!);

  it('reach the area\'s edge and the footer\'s, and no further: the area keeps its darkest row', () => {
    expect(-own.top).toBe(gap);
    expect(-own.bottom).toBe(gap);
    expect(own.horizontal).toBe('0');
    // Over the footer's own bands (the format switch, the tools), which reach into the gap from below.
    expect(rule('.color-picker-slider')['z-index']).toBe('1');
  });

  it('split the gap between hue and opacity at its middle, without overlap', () => {
    expect(-beforeSlider - afterSlider).toBe(gap);
    expect(-beforeSlider).toBe(gap / 2);
  });

  it('are at least 24 px tall (WCAG 2.5.8): 30 px for hue alone, 26 px for hue and opacity', () => {
    expect(-own.top + pill - own.bottom).toBe(30);
    expect(-own.top + pill - beforeSlider).toBe(26);
    expect(-afterSlider + pill - own.bottom).toBe(26);
  });
});
