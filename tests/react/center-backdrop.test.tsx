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
  it('draws the tone in one container, the first drawn child of the root, by default and for blur and tint', () => {
    const { center, diagnostics } = setup();
    act(() => { center.open(); });
    const { rerender } = render(<NotificationCenter center={center} />);
    expect(root()).toHaveAttribute('data-backdrop', 'blur');
    // No blur layers yet, so no count of them.
    expect(root()).not.toHaveAttribute('data-backdrop-layers');
    const backdrop = container()!;
    expect(backdrop).toHaveAttribute('aria-hidden', 'true');
    // After the panel's own (undrawn) <style>, before the column.
    expect(backdrop.previousElementSibling?.tagName).toBe('STYLE');
    expect(backdrop.nextElementSibling).toHaveClass('cloudlet-center-column');
    expect(backdrop.lastElementChild).toHaveClass('cloudlet-center-tone');
    expect(backdrop.children).toHaveLength(1);
    expect(root().querySelectorAll('.cloudlet-center-tone')).toHaveLength(1);

    for (const value of ['blur', 'tint'] as const) {
      rerender(<NotificationCenter center={center} backdrop={value} />);
      expect(root()).toHaveAttribute('data-backdrop', value);
      expect(container()?.lastElementChild).toHaveClass('cloudlet-center-tone');
    }
    expect(diagnostics).toEqual([]);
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

    it('fades nothing on the root while the drawer moves, also for none', async () => {
      const { center } = setup();
      render(<NotificationCenter center={center} backdrop="none" />);
      act(() => { center.open(); });
      await step(48);
      expect(container()).toBeNull();
      expect(rules()[':root'] ?? '').not.toMatch(/opacity/u);
    });
  });
});
