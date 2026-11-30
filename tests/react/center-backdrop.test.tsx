import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NotificationCenter, createNotificationCenter } from '@cloudlet/toast/center';
import type { NotificationCenterController } from '@cloudlet/toast/center';
import type { ReactNode } from 'react';
import { createCloudlet, type Diagnostic, type ReactCloudletController } from '../../packages/toast/src/index.js';

type Center = NotificationCenterController<ReactNode>;
const controllers: ReactCloudletController[] = [];

function setup() {
  const diagnostics: Diagnostic[] = [];
  const controller = createCloudlet({ onDiagnostic: (diagnostic) => diagnostics.push(diagnostic) });
  controllers.push(controller);
  return { controller, center: createNotificationCenter(controller) as Center, diagnostics };
}
const root = () => document.querySelector<HTMLElement>('[data-cloudlet-center]')!;
const container = () => root().querySelector<HTMLElement>(':scope > .cloudlet-center-backdrop');
const blurs = () => [...root().querySelectorAll<HTMLElement>(':scope > .cloudlet-center-backdrop > .cloudlet-center-blur')];
/** The panel's own CSSOM rules as `selector → declarations`, scope stripped (the root's own rule is `:root`). */
function rules(): Record<string, string> {
  const sheet = document.querySelector<HTMLStyleElement>('style[data-cloudlet-center-motion]')?.sheet;
  const result: Record<string, string> = {};
  for (const rule of sheet?.cssRules ?? []) {
    const style = rule as CSSStyleRule;
    result[style.selectorText.replace(/^#cloudlet-center-\d+\s*/u, '') || ':root'] = style.style.cssText;
  }
  return result;
}
const step = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

afterEach(() => {
  cleanup();
  controllers.splice(0).forEach((instance) => instance.dispose());
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('NotificationCenter backdrop', () => {
  // jsdom says it is Apple's: the tests are in a Chromium-like engine unless they say otherwise.
  beforeEach(() => { vi.spyOn(navigator, 'vendor', 'get').mockReturnValue('Google Inc.'); });

  it('draws the backdrop in one container, the first drawn child of the root, the tone last, by default and for blur and tint', () => {
    const { center, diagnostics } = setup();
    act(() => { center.open(); });
    const { rerender } = render(<NotificationCenter center={center} />);
    expect(root()).toHaveAttribute('data-backdrop', 'blur');
    const backdrop = container()!;
    expect(backdrop).toHaveAttribute('aria-hidden', 'true');
    // After the panel's own (undrawn) <style>, before the column.
    expect(backdrop.previousElementSibling?.tagName).toBe('STYLE');
    expect(backdrop.nextElementSibling).toHaveClass('cloudlet-center-column');
    expect(backdrop.lastElementChild).toHaveClass('cloudlet-center-tone');
    expect(root().querySelectorAll('.cloudlet-center-tone')).toHaveLength(1);

    for (const value of ['blur', 'tint'] as const) {
      rerender(<NotificationCenter center={center} backdrop={value} />);
      expect(root()).toHaveAttribute('data-backdrop', value);
      expect(container()?.lastElementChild).toHaveClass('cloudlet-center-tone');
    }
    expect(diagnostics).toEqual([]);
  });

  it('puts five blur layers under the tone for blur, the strongest last, and says how many in data-backdrop-layers', () => {
    const { center } = setup();
    act(() => { center.open(); });
    const { rerender } = render(<NotificationCenter center={center} />);
    expect(root()).toHaveAttribute('data-backdrop-layers', '5');
    // Counted from the edge: the weakest, nearest the column's inner side, comes first.
    expect(blurs().map((layer) => layer.getAttribute('data-cloudlet-layer'))).toEqual(['4', '3', '2', '1', '0']);
    expect([...container()!.children].map((child) => child.className)).toEqual([...Array(5).fill('cloudlet-center-blur'), 'cloudlet-center-tone']);
    // The look is the stylesheet's: no inline style on any layer.
    for (const layer of blurs()) expect(layer).not.toHaveAttribute('style');

    // tint and none have no blur layers and no count; blur brings them back on the fly.
    rerender(<NotificationCenter center={center} backdrop="tint" />);
    expect(root()).not.toHaveAttribute('data-backdrop-layers');
    expect(blurs()).toEqual([]);
    expect(container()!.children).toHaveLength(1);
    rerender(<NotificationCenter center={center} backdrop="none" />);
    expect(root()).not.toHaveAttribute('data-backdrop-layers');
    expect(root().querySelector('.cloudlet-center-blur')).toBeNull();
    rerender(<NotificationCenter center={center} backdrop="blur" />);
    expect(root()).toHaveAttribute('data-backdrop-layers', '5');
    expect(blurs()).toHaveLength(5);
  });

  it('takes the count of layers from motion.overrides.backdrop.layers, live, and keeps five for anything but an integer from 1 to 8', () => {
    const { center, diagnostics } = setup();
    act(() => { center.open(); });
    const { rerender } = render(<NotificationCenter center={center} motion={{ overrides: { backdrop: { layers: 1 } } }} />);
    const panel = root();
    expect(panel).toHaveAttribute('data-backdrop-layers', '1');
    expect(blurs().map((layer) => layer.getAttribute('data-cloudlet-layer'))).toEqual(['0']);
    rerender(<NotificationCenter center={center} motion={{ overrides: { backdrop: { layers: 3, scrollTint: true } } }} />);
    expect(root()).toBe(panel);
    expect(panel).toHaveAttribute('data-backdrop-layers', '3');
    expect(blurs().map((layer) => layer.getAttribute('data-cloudlet-layer'))).toEqual(['2', '1', '0']);
    for (const layers of [0, 9, 2.5, Number.NaN, '4']) {
      rerender(<NotificationCenter center={center} motion={{ overrides: { backdrop: { layers: layers as number } } }} />);
      expect(panel).toHaveAttribute('data-backdrop-layers', '5');
      expect(blurs()).toHaveLength(5);
    }
    rerender(<NotificationCenter center={center} backdrop="tint" motion={{ overrides: { backdrop: { layers: 2 } } }} />);
    expect(panel).not.toHaveAttribute('data-backdrop-layers');
    expect(blurs()).toEqual([]);
    expect(diagnostics).toEqual([]);
  });

  it('gives an Apple engine one layer, read when the panel mounts, unless the channel sets the count', () => {
    const vendor = vi.spyOn(navigator, 'vendor', 'get').mockReturnValue('Apple Computer, Inc.');
    const { center } = setup();
    act(() => { center.open(); });
    const { rerender } = render(<NotificationCenter center={center} />);
    expect(root()).toHaveAttribute('data-backdrop-layers', '1');
    expect(blurs()).toHaveLength(1);
    // The engine is not read again on a later render.
    vendor.mockReturnValue('Google Inc.');
    rerender(<NotificationCenter center={center} side="left" />);
    expect(root()).toHaveAttribute('data-backdrop-layers', '1');
    rerender(<NotificationCenter center={center} motion={{ overrides: { backdrop: { layers: 5 } } }} />);
    expect(root()).toHaveAttribute('data-backdrop-layers', '5');
    cleanup();
    render(<NotificationCenter center={center} />);
    expect(root()).toHaveAttribute('data-backdrop-layers', '5');
  });

  it('draws no backdrop at all for none, and switches on the fly without reopening', () => {
    const { center } = setup();
    act(() => { center.open(); });
    const { rerender } = render(<NotificationCenter center={center} backdrop="none" />);
    const panel = root();
    expect(panel).toHaveAttribute('data-backdrop', 'none');
    expect(container()).toBeNull();
    expect(panel.querySelector('.cloudlet-center-tone')).toBeNull();

    rerender(<NotificationCenter center={center} backdrop="tint" />);
    expect(root()).toBe(panel);
    expect(panel).toHaveAttribute('data-backdrop', 'tint');
    expect(container()?.querySelector('.cloudlet-center-tone')).not.toBeNull();
    rerender(<NotificationCenter center={center} backdrop="none" />);
    expect(container()).toBeNull();
    rerender(<NotificationCenter center={center} />);
    expect(root()).toBe(panel);
    expect(panel).toHaveAttribute('data-backdrop', 'blur');
    expect(container()).not.toBeNull();
  });

  it('takes any other value as blur, without a diagnostic', () => {
    const { center, diagnostics } = setup();
    act(() => { center.open(); });
    for (const value of ['frosted', '', null, 3, 'TINT']) {
      cleanup();
      render(<NotificationCenter center={center} backdrop={value as unknown as 'blur'} />);
      expect(root()).toHaveAttribute('data-backdrop', 'blur');
      expect(container()).not.toBeNull();
    }
    expect(diagnostics).toEqual([]);
  });

  describe('with data-reduced-transparency on an ancestor', () => {
    afterEach(() => {
      document.documentElement.removeAttribute('data-reduced-transparency');
      document.body.removeAttribute('data-reduced-transparency');
    });
    /** Lets the ancestors' MutationObserver deliver and the panel render. */
    const settle = () => act(async () => { await Promise.resolve(); });

    it('draws the tone of tint in place of blur when <html> has it before the panel opens, with no blur layer ever in the document', () => {
      document.documentElement.setAttribute('data-reduced-transparency', '');
      const { center, diagnostics } = setup();
      const observer = new MutationObserver(() => undefined);
      observer.observe(document.body, { childList: true, subtree: true });
      act(() => { center.open(); });
      render(<NotificationCenter center={center} />);
      // A blur layer drawn and dropped at once would be among the removed nodes.
      const records = observer.takeRecords();
      observer.disconnect();
      const touched = records.flatMap((record) => [...record.addedNodes, ...record.removedNodes]);
      expect(root()).toHaveAttribute('data-backdrop', 'tint');
      expect(root()).not.toHaveAttribute('data-backdrop-layers');
      expect(blurs()).toEqual([]);
      expect([...container()!.children].map((child) => child.className)).toEqual(['cloudlet-center-tone']);
      expect(touched.some((node) => node instanceof HTMLElement && (node.matches('.cloudlet-center-blur') || !!node.querySelector('.cloudlet-center-blur')))).toBe(false);
      // By presence: any value, "false" too.
      document.documentElement.setAttribute('data-reduced-transparency', 'false');
      expect(root()).toHaveAttribute('data-backdrop', 'tint');
      expect(diagnostics).toEqual([]);
    });

    it('follows the attribute on <body>, an ancestor between <html> and the panel, set and removed while the panel is open', async () => {
      const { center } = setup();
      act(() => { center.open(); });
      render(<NotificationCenter center={center} />);
      const panel = root();
      expect(panel).toHaveAttribute('data-backdrop', 'blur');
      expect(blurs()).toHaveLength(5);

      document.body.setAttribute('data-reduced-transparency', 'true');
      await settle();
      expect(root()).toBe(panel);
      expect(panel).toHaveAttribute('data-backdrop', 'tint');
      expect(panel).not.toHaveAttribute('data-backdrop-layers');
      expect(blurs()).toEqual([]);

      document.body.removeAttribute('data-reduced-transparency');
      await settle();
      expect(panel).toHaveAttribute('data-backdrop', 'blur');
      expect(panel).toHaveAttribute('data-backdrop-layers', '5');
      expect(blurs()).toHaveLength(5);

      // On <html> too, live; the panel's own root never carries it.
      document.documentElement.setAttribute('data-reduced-transparency', '');
      await settle();
      expect(panel).toHaveAttribute('data-backdrop', 'tint');
      expect(panel).not.toHaveAttribute('data-reduced-transparency');
      document.documentElement.removeAttribute('data-reduced-transparency');
      await settle();
      expect(panel).toHaveAttribute('data-backdrop', 'blur');
    });

    it('is an "or" with the prop: tint stays tint, none stays none, and blur comes back only when both allow it', async () => {
      const { center } = setup();
      act(() => { center.open(); });
      const { rerender } = render(<NotificationCenter center={center} backdrop="tint" />);
      expect(root()).toHaveAttribute('data-backdrop', 'tint');
      document.body.setAttribute('data-reduced-transparency', '');
      await settle();
      expect(root()).toHaveAttribute('data-backdrop', 'tint');
      rerender(<NotificationCenter center={center} backdrop="none" />);
      expect(root()).toHaveAttribute('data-backdrop', 'none');
      expect(container()).toBeNull();
      rerender(<NotificationCenter center={center} backdrop="blur" motion={{ overrides: { backdrop: { layers: 3 } } }} />);
      expect(root()).toHaveAttribute('data-backdrop', 'tint');
      expect(blurs()).toEqual([]);
      document.body.removeAttribute('data-reduced-transparency');
      await settle();
      expect(root()).toHaveAttribute('data-backdrop', 'blur');
      expect(root()).toHaveAttribute('data-backdrop-layers', '3');
      rerender(<NotificationCenter center={center} backdrop="tint" />);
      expect(root()).toHaveAttribute('data-backdrop', 'tint');
    });
  });

  describe('with the drawer moving', () => {
    beforeEach(() => { vi.useFakeTimers({ toFake: ['performance', 'requestAnimationFrame', 'cancelAnimationFrame', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] }); });

    it('fades each layer of the backdrop with the drawer, never the container or the root, and removes it once open', async () => {
      const { center } = setup();
      const writes: [CSSStyleDeclaration, string][] = [];
      const setProperty = CSSStyleDeclaration.prototype.setProperty;
      vi.spyOn(CSSStyleDeclaration.prototype, 'setProperty').mockImplementation(function (this: CSSStyleDeclaration, property: string, value: string | null, priority?: string) {
        if (property === 'opacity') writes.push([this, String(value)]);
        return setProperty.call(this, property, value, priority);
      });
      render(<NotificationCenter center={center} />);
      act(() => { center.open(); });
      const layers = () => rules()['> .cloudlet-center-backdrop > *'] ?? '';
      const fade = () => Number(/opacity: ([\d.]+)/u.exec(layers())?.[1] ?? 1);
      // Closed on the first frame: the layers are clear.
      expect(fade()).toBe(0);
      await step(48);
      const midway = fade();
      expect(midway).toBeGreaterThan(0);
      expect(midway).toBeLessThan(1);
      expect(rules()[':root'] ?? '').not.toMatch(/opacity/u);
      expect(Object.keys(rules()).filter((selector) => /^> \.cloudlet-center-backdrop$/u.test(selector.trim()))).toEqual([]);
      expect(root()).not.toHaveAttribute('style');
      expect(container()).not.toHaveAttribute('style');
      await step(1000);
      expect(layers()).toBe('');
      // Written only when the value changes: never the same opacity twice in a row.
      const sheet = document.querySelector<HTMLStyleElement>('style[data-cloudlet-center-motion]')!.sheet!;
      const rule = [...sheet.cssRules].find((each) => (each as CSSStyleRule).selectorText.endsWith('.cloudlet-center-backdrop > *')) as CSSStyleRule;
      const values = writes.filter(([style]) => style === rule.style).map(([, value]) => value);
      expect(values.length).toBeGreaterThan(2);
      expect(values.filter((value, index) => index > 0 && value === values[index - 1])).toEqual([]);

      // Closing fades them out again.
      act(() => { center.close(); });
      await step(48);
      const closing = fade();
      expect(closing).toBeGreaterThan(0);
      expect(closing).toBeLessThan(1);
    });

    it('hides the layers at 0, so a closed or leaving center computes no blur, and fades them as the drawer\'s position', async () => {
      const { center } = setup();
      render(<NotificationCenter center={center} />);
      act(() => { center.open(); });
      const layers = () => rules()['> .cloudlet-center-backdrop > *'] ?? '';
      const fade = () => Number(/opacity: ([\d.]+)/u.exec(layers())?.[1] ?? 1);
      const offset = () => Number(/translate: (-?[\d.]+)px/u.exec(rules()['[data-cloudlet-lag="0"]'] ?? '')?.[1] ?? 0);
      // Closed on the first frame: the drawer's whole way (the column and the travel) is its offset.
      const way = offset();
      expect(way).toBeGreaterThan(0);
      const p = () => 1 - offset() / way;
      expect(layers()).toContain('opacity: 0');
      expect(layers()).toContain('visibility: hidden');
      const seen: number[] = [];
      for (let frame = 0; frame < 30 && fade() < 1; frame++) {
        await step(16);
        if (!layers()) break;
        expect(fade()).toBeCloseTo(p(), 2);
        expect(layers()).not.toContain('visibility');
        seen.push(fade());
      }
      // Seen on the way: one near the start, one near the middle, one near the end.
      expect(seen.some((value) => value < 0.3)).toBe(true);
      expect(seen.some((value) => value > 0.3 && value < 0.7)).toBe(true);
      expect(seen.some((value) => value > 0.7)).toBe(true);
      await step(1000);
      // At 1 nothing is written.
      expect(layers()).toBe('');
    });

    it('fades nothing on the root while the drawer moves, also for none', async () => {
      const { center } = setup();
      render(<NotificationCenter center={center} backdrop="none" />);
      act(() => { center.open(); });
      await step(48);
      expect(container()).toBeNull();
      expect(rules()[':root'] ?? '').not.toMatch(/opacity/u);
    });
  });

  describe('with the scroll tint', () => {
    beforeEach(() => { vi.useFakeTimers({ toFake: ['performance', 'requestAnimationFrame', 'cancelAnimationFrame', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] }); });
    const tinted = { overrides: { backdrop: { scrollTint: true } } };
    const blurRule = () => rules()['> .cloudlet-center-backdrop > .cloudlet-center-blur'] ?? '';
    const blurFade = () => Number(/opacity: ([\d.]+)/u.exec(blurRule())?.[1] ?? 1);
    const layers = () => rules()['> .cloudlet-center-backdrop > *'] ?? '';
    const scroll = (target: EventTarget = document) => act(() => { target.dispatchEvent(new Event('scroll')); });
    function listeners() {
      const added: unknown[] = [];
      const removed: unknown[] = [];
      const add = document.addEventListener.bind(document);
      const remove = document.removeEventListener.bind(document);
      vi.spyOn(document, 'addEventListener').mockImplementation((type: string, listener: EventListenerOrEventListenerObject, options?: boolean | AddEventListenerOptions) => {
        if (type === 'scroll') added.push(listener);
        add(type, listener, options);
      });
      vi.spyOn(document, 'removeEventListener').mockImplementation((type: string, listener: EventListenerOrEventListenerObject, options?: boolean | EventListenerOptions) => {
        if (type === 'scroll') removed.push(listener);
        remove(type, listener, options);
      });
      return { added, removed };
    }

    it('fades the blur layers out while the page scrolls under the open center and back 150 ms after, the tone staying', async () => {
      const { center } = setup();
      render(<NotificationCenter center={center} motion={tinted} />);
      act(() => { center.open(); });
      await step(1000);
      expect(blurRule()).toBe('');
      scroll();
      await step(48);
      // Out over 120 ms: midway at first, the tone (the other layers' rule) untouched.
      expect(blurFade()).toBeGreaterThan(0);
      expect(blurFade()).toBeLessThan(1);
      expect(layers()).toBe('');
      await step(100);
      expect(blurFade()).toBe(0);
      expect(blurRule()).toContain('visibility: hidden');
      // Scrolling on keeps them out.
      for (let index = 0; index < 6; index++) { scroll(); await step(50); }
      expect(blurFade()).toBe(0);
      // 150 ms without a scroll (the last was 50 ms ago): back over 120 ms, then nothing written.
      await step(90);
      expect(blurFade()).toBe(0);
      await step(70);
      expect(blurFade()).toBeGreaterThan(0);
      expect(blurFade()).toBeLessThan(1);
      expect(blurRule()).not.toContain('visibility');
      await step(200);
      expect(blurRule()).toBe('');
      expect(layers()).toBe('');
    });

    it('ignores the scroll of the center\'s own list', async () => {
      const { controller, center } = setup();
      act(() => { controller.show({ id: 'a', title: 'First', description: { kind: 'text', text: 'One' } }); });
      render(<NotificationCenter center={center} motion={tinted} />);
      act(() => { center.open(); });
      await step(1000);
      scroll(root().querySelector('.cloudlet-center-scroll')!);
      await step(100);
      expect(blurRule()).toBe('');
      scroll(root());
      await step(100);
      expect(blurRule()).toBe('');
    });

    it('listens only while the center is open with blur layers and the tint on', async () => {
      const seen = listeners();
      const { center } = setup();
      const { rerender } = render(<NotificationCenter center={center} />);
      act(() => { center.open(); });
      await step(1000);
      // scrollTint off (the default): no listener at all.
      expect(seen.added).toEqual([]);
      rerender(<NotificationCenter center={center} backdrop="tint" motion={tinted} />);
      expect(seen.added).toEqual([]);
      rerender(<NotificationCenter center={center} motion={tinted} />);
      expect(seen.added).toHaveLength(1);
      act(() => { center.close(); });
      expect(seen.removed).toEqual(seen.added);
      await step(1000);
      expect(root()).toBeNull();
      expect(seen.added).toHaveLength(1);
    });

    it('keeps the blur layers out while the center leaves and shows them when it opens again; turning the tint off shows them', async () => {
      const { center } = setup();
      const { rerender } = render(<NotificationCenter center={center} motion={tinted} />);
      act(() => { center.open(); });
      await step(1000);
      scroll();
      await step(140);
      expect(blurFade()).toBe(0);
      act(() => { center.close(); });
      await step(48);
      // Leaving: the blur layers stay out, the tone fades with the drawer.
      expect(blurFade()).toBe(0);
      expect(Number(/opacity: ([\d.]+)/u.exec(layers())?.[1])).toBeLessThan(1);
      act(() => { center.open(); });
      await step(1000);
      expect(blurRule()).toBe('');
      scroll();
      await step(140);
      expect(blurFade()).toBe(0);
      rerender(<NotificationCenter center={center} />);
      await step(200);
      expect(blurRule()).toBe('');
    });

    it('hides and shows the blur layers at once under reduced motion', async () => {
      const { center } = setup();
      render(<NotificationCenter center={center} motion={tinted} reducedMotion />);
      act(() => { center.open(); });
      await step(1000);
      scroll();
      expect(blurFade()).toBe(0);
      await step(149);
      expect(blurFade()).toBe(0);
      await step(1);
      expect(blurRule()).toBe('');
    });

    it('runs no frame at rest, open and scrolled', async () => {
      const { center } = setup();
      render(<NotificationCenter center={center} motion={tinted} />);
      act(() => { center.open(); });
      scroll();
      await step(1000);
      const frames = vi.spyOn(window, 'requestAnimationFrame');
      await step(1000);
      expect(frames).not.toHaveBeenCalled();
    });
  });
});
