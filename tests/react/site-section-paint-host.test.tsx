import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { heroRamp } from '../../apps/site/src/lib/picker-ramp';

/** A renderer that only records what it was asked: jsdom has no WebGL. */
type Made = { canvas: HTMLCanvasElement; calls: string[]; destroyed: boolean; live: boolean; context: (live: boolean) => void };
const made = vi.hoisted(() => [] as Made[]);
vi.mock('../../apps/site/src/components/picker/paint-renderer', () => ({
  LIFT: 0.97,
  PaintRenderer: {
    create(canvas: HTMLCanvasElement, _lut: Uint8Array, options: { onContext?: (live: boolean) => void } = {}) {
      // `context` plays the browser: it loses the context or gives it back, as the renderer reports it.
      const record: Made = { canvas, calls: [], destroyed: false, live: true, context: (live) => ((record.live = live), options.onContext?.(live)) };
      made.push(record);
      const note = (name: string) => () => void record.calls.push(name);
      return {
        get live() {
          return record.live;
        },
        setFrame: note('setFrame'),
        setLayout: note('setLayout'),
        setScroll: note('setScroll'),
        setInvert: note('setInvert'),
        paint: note('paint'),
        pointerMove: note('pointerMove'),
        pointerDown: note('pointerDown'),
        pointerLeave: note('pointerLeave'),
        setMoving: note('setMoving'),
        setActive: (active: boolean) => void record.calls.push(`setActive(${active})`),
        destroy: () => void (record.destroyed = true),
      };
    },
  },
}));
vi.mock('../../apps/site/src/lib/picker-motion', () => ({ softwareGL: () => false }));

type Watcher = { callback: IntersectionObserverCallback; options: IntersectionObserverInit | undefined; targets: Element[] };
let watchers: Watcher[] = [];

beforeEach(() => {
  made.length = 0;
  watchers = [];
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      private readonly watcher: Watcher;
      constructor(callback: IntersectionObserverCallback, options?: IntersectionObserverInit) {
        this.watcher = { callback, options, targets: [] };
        watchers.push(this.watcher);
      }
      observe(target: Element) {
        this.watcher.targets.push(target);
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
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

/** A section with its paint box, as paint-section.tsx renders it. */
function section(id: string) {
  const element = document.createElement('section');
  element.id = id;
  const box = document.createElement('div');
  box.className = 'paint-section';
  const still = document.createElement('canvas');
  const frame = document.createElement('img');
  box.append(still);
  element.append(box);
  document.body.append(element);
  return { element, box, still, frame };
}

/** Tells the "near the window" observer of a section whether it is near. */
function near(target: Element, isIntersecting: boolean) {
  for (const watcher of watchers) {
    if (watcher.options?.rootMargin === '25% 0px' && watcher.targets.includes(target)) {
      watcher.callback([{ isIntersecting } as IntersectionObserverEntry], {} as IntersectionObserver);
    }
  }
}

describe('the paint of several sections on one page', () => {
  it('shares one WebGL context: the canvas draws the section near the window and moves with it', async () => {
    const { mountSectionPaint } = await import('../../apps/site/src/components/picker/section-paint');
    const colors = { hex: '#ff6a3d', stops: heroRamp('#ff6a3d')!.stops };
    const hero = section('hero');
    const chapter = section('chapter');
    const first = mountSectionPaint({ box: hero.box, section: hero.element, still: hero.still, frame: hero.frame, calm: 'p', ...colors });
    const second = mountSectionPaint({ box: chapter.box, section: chapter.element, still: chapter.still, frame: chapter.frame, calm: 'p', ...colors });
    expect(made).toHaveLength(1);
    const [renderer] = made;

    near(hero.element, true);
    expect(document.querySelectorAll('canvas.paint-section-gl')).toHaveLength(1);
    expect(renderer!.canvas.parentElement).toBe(hero.box);
    expect(hero.box.dataset.state).toBe('drawn');
    expect(chapter.box.dataset.state).toBe('flat');

    // The page scrolls down: the hero leaves, the chapter comes near and takes the same canvas.
    near(hero.element, false);
    near(chapter.element, true);
    expect(renderer!.canvas.parentElement).toBe(chapter.box);
    expect(chapter.box.dataset.state).toBe('drawn');
    expect(hero.box.dataset.state).toBe('flat');
    expect(made).toHaveLength(1);

    // A section that goes keeps the context for the other; the last one takes it away.
    first.destroy();
    expect(renderer!.destroyed).toBe(false);
    second.destroy();
    expect(renderer!.destroyed).toBe(true);
    expect(document.querySelectorAll('canvas.paint-section-gl')).toHaveLength(0);
  });

  it('a lost context shows the flat color, comes back to the section on screen, and is given up if it never does', async () => {
    vi.useFakeTimers();
    try {
      const { mountSectionPaint, RESTORE_WAIT } = await import('../../apps/site/src/components/picker/section-paint');
      const only = section('chapter');
      const paint = mountSectionPaint({ box: only.box, section: only.element, still: only.still, frame: only.frame, calm: 'p', hex: '#2e8b57', stops: heroRamp('#2e8b57')!.stops });
      near(only.element, true);
      const [renderer] = made;
      expect(only.box.dataset.state).toBe('drawn');

      // The GPU resets: the canvas leaves and the box shows its flat color while the renderer waits, asleep.
      renderer!.calls.length = 0;
      renderer!.context(false);
      expect(renderer!.calls).toContain('setActive(false)');
      expect(renderer!.canvas.parentElement).toBeNull();
      expect(only.box.dataset.state).toBe('flat');
      expect(only.box.dataset.paint).toBe('fixed');
      expect(renderer!.destroyed).toBe(false);

      // It comes back: the same renderer, rebuilt, draws the section again.
      renderer!.calls.length = 0;
      renderer!.context(true);
      expect(renderer!.canvas.parentElement).toBe(only.box);
      expect(only.box.dataset.state).toBe('drawn');
      expect(renderer!.calls).toEqual(expect.arrayContaining(['setLayout', 'paint', 'setActive(true)']));
      vi.advanceTimersByTime(RESTORE_WAIT * 2);
      expect(renderer!.destroyed).toBe(false);

      // Lost again and never back: after RESTORE_WAIT the section draws still frames on the CPU.
      renderer!.context(false);
      vi.advanceTimersByTime(RESTORE_WAIT - 1);
      expect(only.box.dataset.paint).toBe('fixed');
      vi.advanceTimersByTime(1);
      expect(renderer!.destroyed).toBe(true);
      expect(only.box.dataset.paint).toBe('still');
      paint.destroy();
      expect(made).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('a page with one painted section draws it as before', async () => {
    const { mountSectionPaint } = await import('../../apps/site/src/components/picker/section-paint');
    const only = section('chapter');
    const paint = mountSectionPaint({ box: only.box, section: only.element, still: only.still, frame: only.frame, calm: 'p', hex: '#2e8b57', stops: heroRamp('#2e8b57')!.stops });
    near(only.element, true);
    expect(made).toHaveLength(1);
    expect(made[0]!.canvas.parentElement).toBe(only.box);
    expect(only.box.dataset.paint).toBe('fixed');
    expect(made[0]!.calls).toContain('setLayout');
    paint.destroy();
    expect(made[0]!.destroyed).toBe(true);
  });
});
