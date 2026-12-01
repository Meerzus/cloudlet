import { afterEach, describe, expect, it, vi } from 'vitest';
import { appleEngine, CENTER_BACKDROP, MAX_BACKDROP_LAYERS, resolveCenterBackdrop } from '../../packages/toast/src/react/center-backdrop.js';
import { resolveCenterMotion, CENTER_MOTION } from '../../packages/toast/src/react/center-motion.js';

afterEach(() => { vi.unstubAllGlobals(); });

describe('resolveCenterBackdrop', () => {
  it('starts from four layers and the blur kept while the page scrolls', () => {
    expect(CENTER_BACKDROP).toEqual({ layers: 4, scrollTint: false });
    expect(MAX_BACKDROP_LAYERS).toBe(8);
    expect(resolveCenterBackdrop(undefined, false)).toEqual({ layers: 4, scrollTint: false });
  });

  it('takes an integer from 1 to 8 for layers and a boolean for scrollTint', () => {
    for (const layers of [1, 2, 5, 8]) expect(resolveCenterBackdrop({ layers }, false).layers).toBe(layers);
    expect(resolveCenterBackdrop({ scrollTint: true }, false)).toEqual({ layers: 4, scrollTint: true });
    expect(resolveCenterBackdrop({ layers: 3, scrollTint: false }, true)).toEqual({ layers: 3, scrollTint: false });
  });

  it('keeps the default for anything else, field by field, and ignores unknown keys', () => {
    for (const layers of [0, -1, 9, 2.5, Number.NaN, Number.POSITIVE_INFINITY, '3', null, true]) {
      expect(resolveCenterBackdrop({ layers, scrollTint: true }, false)).toEqual({ layers: 4, scrollTint: true });
    }
    for (const scrollTint of [1, 'true', null, undefined]) {
      expect(resolveCenterBackdrop({ layers: 2, scrollTint }, false)).toEqual({ layers: 2, scrollTint: false });
    }
    for (const overrides of [null, 5, 'layers', [], { unknown: 1 }]) {
      expect(resolveCenterBackdrop(overrides, false)).toEqual(CENTER_BACKDROP);
    }
  });

  it('gives an Apple engine one layer unless the channel sets the count', () => {
    expect(resolveCenterBackdrop(undefined, true)).toEqual({ layers: 1, scrollTint: false });
    expect(resolveCenterBackdrop({ layers: 0 }, true).layers).toBe(1);
    expect(resolveCenterBackdrop({ layers: 5 }, true).layers).toBe(5);
  });

  it('leaves the motion constants alone: backdrop is not a motion number', () => {
    expect(resolveCenterMotion({ backdrop: { layers: 1, scrollTint: true } })).toEqual(CENTER_MOTION);
  });
});

describe('appleEngine', () => {
  it('reads the vendor: Apple engines start with "Apple"', () => {
    vi.stubGlobal('navigator', { vendor: 'Apple Computer, Inc.' });
    expect(appleEngine()).toBe(true);
    for (const other of ['Google Inc.', '', 'apple', undefined]) {
      vi.stubGlobal('navigator', { vendor: other });
      expect(appleEngine()).toBe(false);
    }
    vi.stubGlobal('navigator', undefined);
    expect(appleEngine()).toBe(false);
  });
});
