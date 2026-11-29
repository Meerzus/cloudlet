import { describe, expect, it } from 'vitest';
import { cssZoom } from '../../packages/toast/src/react/zoom.js';

type Style = Partial<Pick<CSSStyleDeclaration, 'width' | 'boxSizing' | 'paddingLeft' | 'paddingRight' | 'borderLeftWidth' | 'borderRightWidth'>>;

/** Just enough of an element for `cssZoom`: its rectangle width, its computed style and maybe `currentCSSZoom`. */
function element(rectWidth: number, style: Style, currentCSSZoom?: unknown): Element {
  const computed = { boxSizing: 'content-box', paddingLeft: '0px', paddingRight: '0px', borderLeftWidth: '0px', borderRightWidth: '0px', ...style };
  return {
    ...(currentCSSZoom === undefined ? {} : { currentCSSZoom }),
    getBoundingClientRect: () => ({ width: rectWidth }),
    ownerDocument: { defaultView: { getComputedStyle: () => computed } },
  } as unknown as Element;
}

describe('cssZoom', () => {
  it('takes currentCSSZoom where the engine has it', () => {
    expect(cssZoom(element(999, { width: '1px' }, 1.5))).toBe(1.5);
    expect(cssZoom(element(999, { width: '1px' }, 0.75))).toBe(0.75);
    expect(cssZoom(element(999, { width: '1px' }, 1))).toBe(1);
  });

  it('without currentCSSZoom, divides the rectangle by the CSS border box', () => {
    expect(cssZoom(element(300.75, { width: '200.5px' }))).toBeCloseTo(1.5, 9);
    // content-box: padding and borders count towards the box the rectangle measures.
    expect(cssZoom(element(150, { width: '180px', paddingLeft: '8px', paddingRight: '8px', borderLeftWidth: '2px', borderRightWidth: '2px' }))).toBeCloseTo(0.75, 9);
    expect(cssZoom(element(150, { width: '200px', boxSizing: 'border-box', paddingLeft: '8px' }))).toBeCloseTo(0.75, 9);
    // An engine whose rectangle leaves the zoom out reads as 1: nothing to divide.
    expect(cssZoom(element(200.5, { width: '200.5px' }))).toBe(1);
  });

  it('falls back to 1 for no element, no box or a nonsense zoom', () => {
    expect(cssZoom(null)).toBe(1);
    expect(cssZoom(undefined)).toBe(1);
    expect(cssZoom(element(0, { width: '0px' }))).toBe(1);
    expect(cssZoom(element(0, { width: 'auto' }))).toBe(1);
    expect(cssZoom(element(10, { width: '10px' }, 0))).toBe(1);
    expect(cssZoom(element(10, { width: '10px' }, Number.NaN))).toBe(1);
  });
});
