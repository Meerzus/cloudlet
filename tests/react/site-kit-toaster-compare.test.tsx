import { act, fireEvent, render } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PRESS_STYLE } from '../../apps/site/src/components/kit/kit-press';
import { ToasterCompare, firstViewThresholds } from '../../apps/site/src/components/kit/toaster-compare';
import { FRAME_CHANNEL } from '../../apps/site/src/lib/frame-protocol';

vi.mock('../../apps/site/src/components/hero/device-shell', () => ({ DeviceShell: ({ children }: { children: ReactNode }) => <div>{children}</div> }));
vi.mock('../../apps/site/src/components/frame/frame-skeleton', () => ({ ScreenSkeleton: () => null }));
vi.mock('../../apps/site/src/components/site/theme', () => ({ useTheme: () => ({ preference: 'light', resolved: 'light', setPreference() {} }) }));
vi.mock('../../apps/site/src/components/site/motion', () => ({ useMotion: () => ({ lenis: null }) }));

interface Watcher {
  readonly callback: IntersectionObserverCallback;
  readonly options: IntersectionObserverInit | undefined;
}
let watchers: Watcher[] = [];

beforeEach(() => {
  vi.useFakeTimers();
  watchers = [];
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(
        private readonly callback: IntersectionObserverCallback,
        private readonly options?: IntersectionObserverInit,
      ) {}
      observe() {
        watchers.push({ callback: this.callback, options: this.options });
      }
      disconnect() {}
    },
  );
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** `height` is how much of the phones is on screen, in px (the screen is 1000 px tall). */
const report = (watcher: Watcher, isIntersecting: boolean, intersectionRatio: number, height = 0) =>
  act(() => {
    watcher.callback(
      [{ isIntersecting, intersectionRatio, intersectionRect: { height }, rootBounds: { height: 1000 } } as unknown as IntersectionObserverEntry],
      {} as IntersectionObserver,
    );
  });
/** The observer that loads the frame, and the one that starts the first step. */
const near = () => watchers.find((watcher) => watcher.options?.rootMargin)!;
/** The current first-view observer: a new fit or a resize replaces it, and only the latest one counts. */
const autoplay = () => watchers.filter((watcher) => watcher.options?.threshold !== undefined).at(-1)!;

/** Mounts the scene with its frame in the page; `shown` lists the toasts the real Toaster is sent. */
function mount() {
  const view = render(<ToasterCompare />);
  report(near(), true, 0.2);
  const frame = view.container.querySelector('iframe')!;
  const posted: { type: string; id?: string }[] = [];
  vi.spyOn(frame.contentWindow!, 'postMessage').mockImplementation(((message: { type: string; id?: string }) => {
    posted.push(message);
  }) as never);
  /** The frame reports in. */
  const ready = () =>
    act(() => {
      window.dispatchEvent(new MessageEvent('message', { data: { channel: FRAME_CHANNEL, type: 'ready' }, origin: window.location.origin, source: frame.contentWindow }));
    });
  const press = (name: string) => fireEvent.click([...view.container.querySelectorAll('button')].find((button) => button.textContent === name)!);
  const shown = () => posted.filter((message) => message.type === 'toast-show').map((message) => message.id);
  const plain = () => view.container.querySelectorAll('.kt-plain-toast').length;
  return { view, ready, press, shown, plain };
}
const wait = (ms: number) => act(() => void vi.advanceTimersByTime(ms));

describe('the Toaster scene on the kit landing', () => {
  it("takes the press spring from the kit's one shared helper", () => {
    const { view } = mount();
    const scene = view.container.querySelector<HTMLElement>('.kt-compare')!;
    expect(scene.style.getPropertyValue('--press-duration')).toBe(PRESS_STYLE['--press-duration' as keyof typeof PRESS_STYLE]);
    expect(scene.style.getPropertyValue('--press-ease')).toBe(PRESS_STYLE['--press-ease' as keyof typeof PRESS_STYLE]);
  });

  it('keeps every press made before the frame is ready and plays them in order once it is', () => {
    const { ready, press, shown, plain } = mount();
    press('Send one');
    press('Update');
    press('Send one');
    wait(100);
    expect(shown()).toEqual([]);
    expect(plain()).toBe(0);
    ready();
    wait(10);
    expect(shown()).toEqual(['r1-a', 'r2-a', 'r3-a']);
    expect(plain()).toBe(3);
  });

  it('plays a press made after the frame is ready at once, as before', () => {
    const { ready, press, shown } = mount();
    ready();
    press('Send one');
    wait(10);
    expect(shown()).toEqual(['r1-a']);
  });

  it('does not start by itself on a first report that shows less of the phones than the scene waits for', () => {
    const { ready, shown } = mount();
    ready();
    report(autoplay(), true, 0.2);
    wait(2000);
    expect(shown()).toEqual([]);
    report(autoplay(), true, 0.6);
    wait(1000);
    expect(shown()).toEqual(['r1-a', 'r1-b', 'r1-c']);
  });

  it('starts by itself when phones taller than the screen fill most of it, though their share stays low', () => {
    const { ready, shown } = mount();
    ready();
    report(autoplay(), true, 0.3, 400);
    wait(1000);
    expect(shown()).toEqual([]);
    report(autoplay(), true, 0.45, 700);
    wait(1000);
    expect(shown()).toEqual(['r1-a', 'r1-b', 'r1-c']);
  });

  it('plays its first step once the frame reports in, when the phones came into view first', () => {
    const { ready, shown } = mount();
    report(autoplay(), true, 0.8);
    ready();
    wait(1000);
    expect(shown()).toEqual(['r1-a', 'r1-b', 'r1-c']);
  });

  it('gives way to a press made before it: the first step neither displaces nor joins it', () => {
    const { ready, press, shown } = mount();
    press('Send one');
    report(autoplay(), true, 0.9);
    ready();
    wait(1000);
    expect(shown()).toEqual(['r1-a']);
  });

  it('drops a first step already waiting for the frame when a press comes after it, and keeps every press', () => {
    const { ready, press, shown } = mount();
    report(autoplay(), true, 0.9);
    press('Send one');
    press('Send one');
    ready();
    wait(1000);
    expect(shown()).toEqual(['r1-a', 'r2-a']);
  });

  it('reports every 5 % of the phones, and exactly where phones taller than the screen fill 60 % of it', () => {
    const steps = Array.from({ length: 21 }, (_, index) => index / 20);
    mount();
    expect(autoplay().options?.threshold).toEqual(steps);
    // 760 px of phones in a 70 px window: 42 px is 5.5 % of them, between two steps and short of the next.
    expect(firstViewThresholds(760, 70)).toEqual([...steps, (0.6 * 70) / 760].sort((a, b) => a - b));
    expect(firstViewThresholds(400, 1000)).toEqual(steps);
  });

  it('measures its thresholds again when only the window height changes, and plays at the new one', () => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ height: 760 } as DOMRect);
    const height = window.innerHeight;
    try {
      window.innerHeight = 280;
      const { ready, shown } = mount();
      ready();
      expect(autoplay().options?.threshold).toContain((0.6 * 280) / 760);
      window.innerHeight = 70;
      act(() => void window.dispatchEvent(new Event('resize')));
      const latest = watchers.filter((watcher) => watcher.options?.threshold !== undefined).at(-1)!;
      expect(latest.options?.threshold).toContain((0.6 * 70) / 760);
      // 42 px of the phones in the 70 px window: 60 % of it, at 5.5 % of them.
      act(() => {
        latest.callback(
          [{ isIntersecting: true, intersectionRatio: 42 / 760, intersectionRect: { height: 42 }, rootBounds: { height: 70 } } as unknown as IntersectionObserverEntry],
          {} as IntersectionObserver,
        );
      });
      wait(1000);
      expect(shown()).toEqual(['r1-a', 'r1-b', 'r1-c']);
    } finally {
      window.innerHeight = height;
    }
  });

  it('plays its first step once when a replaced observer still delivers an entry after a resize', () => {
    const { ready, shown } = mount();
    ready();
    const first = autoplay();
    act(() => void window.dispatchEvent(new Event('resize')));
    const latest = watchers.filter((watcher) => watcher.options?.threshold !== undefined).at(-1)!;
    expect(latest).not.toBe(first);
    report(first, true, 0.9);
    wait(1000);
    expect(shown()).toEqual([]);
    report(latest, true, 0.9);
    report(latest, true, 0.95);
    wait(1000);
    expect(shown()).toEqual(['r1-a', 'r1-b', 'r1-c']);
  });

  it('does not play its first step after a press made once the frame was ready', () => {
    const { ready, press, shown } = mount();
    ready();
    press('Take back');
    report(autoplay(), true, 0.9);
    wait(1000);
    expect(shown()).toEqual(['r1-a']);
  });
});
