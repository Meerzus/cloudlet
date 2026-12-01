import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { formatColor, hsvToRgb, oklchToRgb, parseColor, rgbToOklch, type Rgba } from '../../apps/site/src/components/ui/color-picker/color';
import { LIFT } from '../../apps/site/src/components/picker/paint-renderer';
import { contrast, flatLut, flatOf, heroRamp, LUT_SIZE, pageRamp, paletteRamp, RANK_BLEND, rampLut, sampleRamp, sceneOf, THEME_FOREGROUND, themeOf } from '../../apps/site/src/lib/picker-ramp';
import { colorFromSearch, paletteFromSearch, paletteParam, START_COLORS, START_GLOBAL, START_SCRIPT, startColor } from '../../apps/site/src/lib/picker-start';

/** Runs the inline start script against a fake <html> and returns what it left there. */
function runStartScript(search: string, random = 0) {
  const properties: Record<string, string> = {};
  const attributes: Record<string, string> = {};
  const window: Record<string, unknown> = {};
  const documentElement = {
    style: { setProperty: (name: string, value: string) => void (properties[name] = value) },
    setAttribute: (name: string, value: string) => void (attributes[name] = value),
  };
  runInNewContext(START_SCRIPT, { window, location: { search }, document: { documentElement }, Math: Object.assign(Object.create(Math), { random: () => random }) });
  return { color: properties['--cp-color'], attributes, global: window[START_GLOBAL] };
}

const oklch = (color: string | Rgba) => rgbToOklch(typeof color === 'string' ? parseColor(color)! : color);
const lab = (color: string | Rgba) => {
  const { l, c, h } = oklch(color);
  return [l, c * Math.cos((h * Math.PI) / 180), c * Math.sin((h * Math.PI) / 180)] as const;
};
const distance = (p: string | Rgba, q: string | Rgba) => Math.hypot(...lab(p).map((value, index) => value - lab(q)[index]!));
const hueGap = (p: number, q: number) => Math.abs(((p - q + 540) % 360) - 180);

/** A grid over OKLCH — every 30° of hue, light to dark, greyish to vivid — plus the curated set and the extremes. */
const GRID: string[] = [...START_COLORS, '#ffffff', '#000000', '#808080', '#f7f7f7', '#0a0a0a', '#ffff00', '#0000ff', '#3d5a80'];
for (let h = 0; h < 360; h += 30) for (const l of [0.2, 0.35, 0.44, 0.46, 0.6, 0.75, 0.9]) for (const c of [0.05, 0.12, 0.2]) GRID.push(formatColor(oklchToRgb({ l, c, h, a: 1 }), 'hex'));

describe('color picker ramps (COLOR_PICKER §8.2)', () => {
  it('sets the scene by OKLCH lightness: dark under 0.45, light from there', () => {
    expect(heroRamp('#1b1f4a')?.scene).toBe('dark');
    expect(heroRamp('#000000')?.scene).toBe('dark');
    expect(heroRamp('#ff6a3d')?.scene).toBe('light');
    expect(heroRamp('#ffffff')?.scene).toBe('light');
    for (const color of GRID) expect(heroRamp(color)!.scene, color).toBe(sceneOf(oklch(color).l));
    // A dark scene reads the frame upside down: its pale paper becomes the deep end, under light ink.
    expect(heroRamp('#1b1f4a')?.invert).toBe(true);
    expect(heroRamp('#ff6a3d')?.invert).toBe(false);
  });

  it('takes any color the picker parses and ignores alpha; null for the rest', () => {
    expect(heroRamp('oklch(70% 0.19 48)')?.stops).toHaveLength(5);
    expect(heroRamp('rgb(255 106 61 / 0.3)')).toEqual(heroRamp('#ff6a3d'));
    expect(heroRamp('var(--accent)')).toBeNull();
  });

  it('the picked color holds the middle tones', () => {
    for (const color of GRID) {
      const { stops, scene } = heroRamp(color)!;
      const own = stops[scene === 'dark' ? 1 : 2];
      expect(own?.color, color).toBe(formatColor({ ...parseColor(color)!, a: 1 }, 'hex'));
      expect(own!.at, color).toBeGreaterThan(0.2);
      expect(own!.at, color).toBeLessThan(0.7);
      // Around its stop, every tone is nearest the picked color, or a stop indistinguishable from it (a near-white's lights).
      for (const t of [own!.at - 0.08, own!.at, own!.at + 0.08]) {
        const sample = sampleRamp(stops, t);
        const nearest = [...stops].sort((p, q) => distance(sample, p.color) - distance(sample, q.color))[0]!;
        expect(distance(nearest.color, own!.color), `${color} at ${t.toFixed(2)}: nearest ${nearest.color}`).toBeLessThan(0.06);
      }
    }
  });

  it('a dark color builds its lights from a neighbouring hue, never the complement', () => {
    for (const color of GRID) {
      const { scene, stops } = heroRamp(color)!;
      const { c, h } = oklch(color);
      if (scene !== 'dark' || c < 0.04) continue;
      for (let t = 0.6; t <= 1; t += 0.05) {
        const sample = oklch(sampleRamp(stops, t));
        if (sample.c < 0.02) continue;
        expect(hueGap(sample.h, h), `${color} at ${t.toFixed(2)}`).toBeLessThanOrEqual(45);
      }
    }
  });

  it('a light scene keeps the complement to the deepest shadow', () => {
    const { stops } = heroRamp('#ff6a3d')!;
    const { h } = oklch('#ff6a3d');
    expect(hueGap(oklch(stops[0]!.color).h, h)).toBeGreaterThan(150);
    for (let t = 0.25; t <= 1; t += 0.05) expect(hueGap(oklch(sampleRamp(stops, t)).h, h), t.toFixed(2)).toBeLessThanOrEqual(60);
  });

  it('a grey or near-white pick makes a grey ramp, not a borrowed hue', () => {
    for (const color of ['#808080', '#f7f7f7', '#ffffff', '#000000', '#0a0a0a']) {
      for (const stop of heroRamp(color)!.stops) expect(oklch(stop.color).c, `${color} ${stop.at}`).toBeLessThan(0.01);
    }
  });

  it("the theme's ink reads over the lifted paper: the lights in the light theme, the shadows in the dark one", () => {
    const ink = { light: parseColor(THEME_FOREGROUND.light)!, dark: parseColor(THEME_FOREGROUND.dark)! };
    // The muted text of each theme (globals.css --muted-foreground): ledes and table cells.
    const muted = { light: parseColor('oklch(0.2 0.05 255)')!, dark: parseColor('oklch(0.82 0.03 255)')! };
    const palettes = [['#1b1f4a', '#0f3d5c', '#3b2a6b'], ['#f7d6e0', '#f2b84b', '#9be7a8'], ['#fff3c4', '#f7d6e0', '#dff5e1'], ['#000000', '#ffffff'], ['#ffff00', '#0000ff', '#ff00ff', '#00ffff']];
    const ramps = [...GRID.map((color) => heroRamp(color)!), ...palettes.map((colors) => paletteRamp(colors)!)];
    for (const [index, { stops }] of ramps.entries()) {
      // The shader lifts the frame's brightness under the copy to LIFT at least, read upside down in the dark
      // theme; at the edge of a line's paper the lift has begun to fall.
      for (const t of [LIFT - 0.02, LIFT, 1]) expect(contrast(ink.light, sampleRamp(stops, t)), `${index} light at ${t}`).toBeGreaterThanOrEqual(5);
      for (const t of [0, 1 - LIFT, 1 - LIFT + 0.02]) expect(contrast(ink.dark, sampleRamp(stops, t)), `${index} dark at ${t}`).toBeGreaterThanOrEqual(5);
      for (const t of [LIFT - 0.02, LIFT, 1]) expect(contrast(muted.light, sampleRamp(stops, t)), `${index} muted light at ${t}`).toBeGreaterThanOrEqual(4.5);
      for (const t of [0, 1 - LIFT, 1 - LIFT + 0.02]) expect(contrast(muted.dark, sampleRamp(stops, t)), `${index} muted dark at ${t}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('the flat background mixes the color into the theme and keeps the ink readable', () => {
    // The muted text of each theme (globals.css --muted-foreground): the lede, the table cells.
    const muted = { light: 'oklch(0.2 0.05 255)', dark: 'oklch(0.82 0.03 255)' };
    for (const color of [...GRID, '#ffffff', '#000000', '#ffff00']) {
      for (const theme of ['light', 'dark'] as const) {
        const flat = parseColor(flatOf(color, theme)!)!;
        expect(contrast(parseColor(THEME_FOREGROUND[theme])!, flat), `${color} ${theme}`).toBeGreaterThanOrEqual(4.5);
        expect(contrast(parseColor(muted[theme])!, flat), `${color} ${theme} muted`).toBeGreaterThanOrEqual(4.5);
      }
    }
    // A white page color in the dark theme stays a night, a black one in the light theme stays paper.
    expect(oklch(flatOf('#ffffff', 'dark')!).l).toBeLessThanOrEqual(0.401);
    expect(oklch(flatOf('#000000', 'light')!).l).toBeGreaterThanOrEqual(0.639);
    // 35 % of the color: an orange tints the light theme's paper and the dark theme's night.
    expect(oklch(flatOf('#ff6a3d', 'light')!).l).toBeGreaterThan(0.8);
    expect(oklch(flatOf('#ff6a3d', 'dark')!).l).toBeLessThan(0.5);
    expect(flatOf('nope', 'light')).toBeNull();
  });

  it('the theme picks the scene, and an own palette paints the page', () => {
    const root = (classes: string[]) => ({ classList: { contains: (name: string) => classes.includes(name) } }) as unknown as Element;
    expect(themeOf(root(['light']))).toBe('light');
    expect(themeOf(root([]))).toBe('light');
    expect(themeOf(root(['dark']))).toBe('dark');
    const ramp = heroRamp('#ff6a3d')!;
    const palette = paletteRamp(['#ff6a3d', '#2f8f9d'])!;
    expect(pageRamp({ ramp, paletteRamp: palette, own: false })).toBe(ramp);
    expect(pageRamp({ ramp, paletteRamp: palette, own: true })).toBe(palette);
  });

  it('lays a palette out by lightness and builds its ends from the darkest and the lightest', () => {
    const colors = ['#f2b84b', '#1b1f4a', '#e8577e'];
    const { stops, scene, invert } = paletteRamp(colors)!;
    expect(scene).toBe('light');
    expect(invert).toBe(false);
    expect(stops.map((stop) => stop.color).slice(1, -1)).toEqual(['#1b1f4a', '#e8577e', '#f2b84b']);
    expect(stops[0]!.at).toBe(0);
    expect(stops.at(-1)!.at).toBe(1);
    expect(oklch(stops[0]!.color).l).toBeLessThan(oklch('#1b1f4a').l);
    expect(oklch(stops.at(-1)!.color).l).toBeGreaterThan(oklch('#f2b84b').l);
    for (let index = 1; index < stops.length; index += 1) expect(stops[index]!.at).toBeGreaterThan(stops[index - 1]!.at);
    // One color is the hero's ramp; the scene follows the first (the page's) color.
    expect(paletteRamp(['#ff6a3d'])).toEqual(heroRamp('#ff6a3d'));
    expect(paletteRamp(['#1b1f4a', '#f2b84b'])!.scene).toBe('dark');
    expect(paletteRamp(['nope'])).toBeNull();
  });

  it('any 2–4 colors give the palette ramp depth: lightness climbs, the darkest color sits in the shadows', () => {
    const grid: string[] = [];
    for (let r = 0; r < 256; r += 85) for (let g = 0; g < 256; g += 85) for (let b = 0; b < 256; b += 85) grid.push(`#${[r, g, b].map((value) => value.toString(16).padStart(2, '0')).join('')}`);
    const l = (hex: string) => rgbToOklch(parseColor(hex)!).l;
    for (let size = 2; size <= 4; size++) {
      for (let start = 0; start < grid.length; start += 3) {
        const colors = Array.from({ length: size }, (_, index) => grid[(start + index * 17) % grid.length]!);
        const { stops } = paletteRamp(colors)!;
        const lightness = stops.map((stop) => l(stop.color));
        expect(lightness, colors.join()).toEqual([...lightness].sort((a, b) => a - b));
        // The darkest color holds the first stop as it is, unless another is too near its lightness to tell them apart.
        const [darkest, next] = [...colors].sort((a, b) => l(a) - l(b));
        if (l(next!) - l(darkest!) >= RANK_BLEND) expect(stops[1]!.color, colors.join()).toBe(darkest);
        // The shadow end is darker than the darkest color (unless that is black already), the light end lighter than the lightest.
        expect(lightness[0]!, colors.join()).toBeLessThanOrEqual(Math.min(...colors.map(l)) * 0.5 + 0.001);
        expect(lightness.at(-1)!, colors.join()).toBeGreaterThanOrEqual(Math.max(...colors.map(l)) - 0.001);
      }
    }
  });

  it('drags a palette color past the others without a jump in the paint: the ramp is continuous in its colors', () => {
    // The page color dragged round the hue wheel as the picker's area does (HSV), so its OKLCH lightness
    // crosses the others'; unrounded, so a step is a tenth of a degree and not a whole 8-bit level.
    const pastels = [{ l: 0.75, c: 0.08, h: 30 }, { l: 0.765, c: 0.08, h: 150 }, { l: 0.74, c: 0.08, h: 270 }].map((color) => formatColor(oklchToRgb({ ...color, a: 1 }), 'hex'));
    const cases = [
      { others: pastels, s: 0.42, v: 0.9 },
      { others: pastels, s: 0.7, v: 0.8 },
      { others: ['#f7d6e0', '#f2b84b', '#9be7a8'], s: 0.3, v: 0.95 },
      { others: ['#2f8f9d'], s: 0.7, v: 0.8 },
    ];
    for (const { others, s, v } of cases) {
      const page = (hue: number) => {
        const { l, c, h } = oklch(hsvToRgb({ h: hue, s, v, a: 1 }));
        return { l, color: `oklch(${l} ${c} ${h})` };
      };
      const lut = (hue: number) => rampLut(paletteRamp([page(hue).color, ...others])!.stops);
      const step = 0.1;
      let previous = lut(0);
      let previousL = page(0).l;
      let worst = { delta: 0, hue: 0 };
      let crossings = 0;
      for (let hue = step; hue <= 360; hue += step) {
        const next = lut(hue);
        let delta = 0;
        for (let index = 0; index < next.length; index += 1) delta = Math.max(delta, Math.abs(next[index]! - previous[index]!));
        if (delta > worst.delta) worst = { delta, hue };
        const { l } = page(hue);
        for (const other of others) if ((previousL - oklch(other).l) * (l - oklch(other).l) <= 0) crossings += 1;
        previous = next;
        previousL = l;
      }
      const label = `${others.join()} s ${s} v ${v}`;
      // The page color passes the others' lightness on the way: a sorted ramp swapped stops there, 40–160 levels in one step.
      expect(crossings, label).toBeGreaterThanOrEqual(2);
      // A tenth of a degree moves no entry of the table by more than a few of its 255 levels, as a drag that crosses nothing does.
      expect(worst.delta, `${label} at hue ${worst.hue.toFixed(1)}`).toBeLessThanOrEqual(6);
    }
  }, 30_000);

  it('two colors of the same lightness give the same ramp in either order', () => {
    const a = formatColor(oklchToRgb({ l: 0.75, c: 0.1, h: 20, a: 1 }), 'hex');
    const b = formatColor(oklchToRgb({ l: 0.75, c: 0.1, h: 200, a: 1 }), 'hex');
    expect(oklch(a).l).toBeCloseTo(oklch(b).l, 2);
    const forward = rampLut(paletteRamp([a, b, '#1b1f4a'])!.stops);
    const backward = rampLut(paletteRamp([b, a, '#1b1f4a'])!.stops);
    for (let index = 0; index < forward.length; index += 1) expect(Math.abs(forward[index]! - backward[index]!), String(index)).toBeLessThanOrEqual(1);
  });

  it('turns a ramp into the lookup table the shader samples', () => {
    const { stops } = heroRamp('#ff6a3d')!;
    const lut = rampLut(stops);
    expect(lut).toHaveLength(LUT_SIZE * 4);
    const at = (index: number) => Array.from(lut.slice(index * 4, index * 4 + 4));
    expect(at(0)).toEqual([...Object.values(parseColor(stops[0]!.color)!).slice(0, 3).map((value) => Math.round(value * 255)), 255]);
    expect(at(LUT_SIZE - 1)).toEqual([...Object.values(parseColor(stops.at(-1)!.color)!).slice(0, 3).map((value) => Math.round(value * 255)), 255]);
    // The picked color sits at its stop (t = 0.6 → entry 153).
    expect(at(Math.round(0.6 * (LUT_SIZE - 1))).slice(0, 3)).toEqual([0xff, 0x6a, 0x3d]);
    expect(new Set(Array.from({ length: LUT_SIZE }, (_, index) => Array.from(flatLut('#123456').slice(index * 4, index * 4 + 4)).join()))).toEqual(new Set(['18,52,86,255']));
  });
});

describe('color picker landing start (COLOR_PICKER §8.2)', () => {
  it('reads ?c= as 3 or 6 hex digits and starts from a curated color otherwise', () => {
    expect(colorFromSearch('?c=FF5500')).toBe('#ff5500');
    expect(colorFromSearch('?x=1&c=f50')).toBe('#ff5500');
    expect(colorFromSearch('?c=%23ff5500')).toBeNull();
    expect(colorFromSearch('?c=ff55')).toBeNull();
    expect(colorFromSearch('')).toBeNull();
    expect(startColor('?c=0af', 0.5)).toBe('#00aaff');
    expect(startColor('', 0)).toBe(START_COLORS[0]);
    expect(startColor('', 0.99999)).toBe(START_COLORS.at(-1));
    expect(new Set(START_COLORS.map((color) => heroRamp(color)!.scene))).toEqual(new Set(['dark', 'light']));
  });

  it('reads ?c= as a palette: comma separated, the page color first, links with one color still work', () => {
    expect(paletteFromSearch('?c=ff6a3d')).toEqual(['#ff6a3d']);
    expect(paletteFromSearch('?c=ff6a3d,2f8f9d,f50')).toEqual(['#ff6a3d', '#2f8f9d', '#ff5500']);
    expect(paletteFromSearch('?c=ff6a3d%2C2f8f9d')).toEqual(['#ff6a3d', '#2f8f9d']);
    // Entries that are not colors drop out, at most four stay; without a first color there is no palette.
    expect(paletteFromSearch('?c=ff6a3d,nope,2f8f9d,111,222,333')).toEqual(['#ff6a3d', '#2f8f9d', '#111111', '#222222']);
    expect(paletteFromSearch('?c=nope,2f8f9d')).toBeNull();
    expect(colorFromSearch('?c=ff6a3d,2f8f9d')).toBe('#ff6a3d');
    expect(paletteParam(['#ff6a3d', '#2f8f9d'])).toBe('ff6a3d,2f8f9d');
    expect(runStartScript('?c=2f8f9d,ff6a3d').color).toBe('#2f8f9d');
    expect(runStartScript('?c=2f8f9d%2Cff6a3d').color).toBe('#2f8f9d');
  });

  it('the start script picks the same color as the page will and leaves the scene to the theme', () => {
    const grid: string[] = [];
    for (let r = 0; r < 256; r += 51) for (let g = 0; g < 256; g += 51) for (let b = 0; b < 256; b += 51) grid.push(`#${[r, g, b].map((value) => value.toString(16).padStart(2, '0')).join('')}`);
    for (const hex of [...grid, ...GRID]) {
      const run = runStartScript(`?c=${hex.slice(1)}`);
      expect(run.color, hex).toBe(hex);
      expect(run.global, hex).toBe(hex);
      expect(run.attributes, hex).toEqual({});
    }
    expect(runStartScript('?c=F50').color).toBe('#ff5500');
    START_COLORS.forEach((_, index) => {
      const random = (index + 0.5) / START_COLORS.length;
      expect(runStartScript('?c=nope', random).color).toBe(startColor('', random));
    });
  });
});
