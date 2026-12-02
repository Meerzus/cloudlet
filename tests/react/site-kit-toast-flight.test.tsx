import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flyToast, sendToast } from '../../apps/site/src/components/kit/toast-flight';

const rect = { left: 10, top: 20, width: 100, height: 30, right: 110, bottom: 50, x: 10, y: 20, toJSON() {} } as DOMRect;
let reduced = false;

beforeEach(() => {
  reduced = false;
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('reduce') ? reduced : false, media: query, addEventListener() {}, removeEventListener() {} }));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  delete (HTMLElement.prototype as { animate?: unknown }).animate;
  document.body.innerHTML = '';
});

/** `Element.animate()` whose flights end when the test says so. */
function animations() {
  const ends: (() => void)[] = [];
  HTMLElement.prototype.animate = function () {
    let end = () => {};
    const finished = new Promise<void>((resolve) => (end = resolve));
    ends.push(end);
    return { finished } as unknown as Animation;
  };
  return { endAll: () => ends.splice(0).forEach((end) => end()) };
}

describe('a notification sent from a control on the kit landing', () => {
  it('just lands under reduced motion, without the element or without Element.animate()', () => {
    const land = vi.fn();
    reduced = true;
    animations();
    sendToast(document.body, 'Saved', 'success', land);
    expect(land).toHaveBeenCalledTimes(1);
    reduced = false;
    sendToast(null, 'Saved', 'success', land);
    expect(land).toHaveBeenCalledTimes(2);
    delete (HTMLElement.prototype as { animate?: unknown }).animate;
    sendToast(document.body, 'Saved', 'success', land);
    expect(land).toHaveBeenCalledTimes(3);
    expect(document.querySelector('.ki-pill')).toBeNull();
  });

  it('flies, and lands once: on the hand-off, or at the end when the hand-off never came (a background tab)', async () => {
    vi.useFakeTimers();
    const flights = animations();
    const land = vi.fn();
    flyToast(rect, 'Saved', 'success', land);
    expect(document.querySelector('.ki-pill')).not.toBeNull();
    // The hand-off timer is throttled: the flight and the fade end before it.
    flights.endAll();
    await vi.advanceTimersByTimeAsync(0);
    flights.endAll();
    await vi.advanceTimersByTimeAsync(0);
    expect(land).toHaveBeenCalledTimes(1);
    expect(document.querySelector('.ki-pill')).toBeNull();
    await vi.advanceTimersByTimeAsync(5000);
    expect(land).toHaveBeenCalledTimes(1);

    // In front, the hand-off lands it during the flight, and the end does not land it again.
    const again = vi.fn();
    flyToast(rect, 'Saved', 'success', again);
    await vi.advanceTimersByTimeAsync(5000);
    expect(again).toHaveBeenCalledTimes(1);
    flights.endAll();
    await vi.advanceTimersByTimeAsync(0);
    flights.endAll();
    await vi.advanceTimersByTimeAsync(0);
    expect(again).toHaveBeenCalledTimes(1);
  });
});
