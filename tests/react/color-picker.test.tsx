import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ColorPicker } from '@/components/ui/color-picker/color-picker';

const LABELS = { open: 'Pick color', panel: 'Color picker', close: 'Close picker' };

/** A controlled owner, like the style editor: the picker sees what it last emitted. */
function Owner({ initial = '#00ff00', alpha = false, onChange = () => {} }: { initial?: string; alpha?: boolean; onChange?: (hex: string) => void }) {
  const [color, setColor] = useState(initial);
  return (
    <>
      <ColorPicker color={color} alpha={alpha} labels={LABELS} onChange={(hex) => { setColor(hex); onChange(hex); }} />
      <output data-testid="value">{color}</output>
      <button type="button" onClick={() => setColor('#336699')}>Set blue</button>
    </>
  );
}

const open = () => {
  fireEvent.click(screen.getByRole('button', { name: LABELS.open }));
  return screen.getByRole('dialog', { name: LABELS.panel });
};
const value = () => screen.getByTestId('value').textContent;
const area = (dialog: HTMLElement) => within(dialog).getByRole('slider', { name: 'Saturation and brightness' });
const hue = (dialog: HTMLElement) => within(dialog).getByRole('slider', { name: 'Hue' });
const field = (scope: HTMLElement) => within(scope).getByRole('textbox', { name: 'Color value' });

/** Gives an element a layout box so pointer positions mean something in jsdom. */
const box = (element: HTMLElement, width: number, height: number) => {
  vi.spyOn(element, 'getBoundingClientRect').mockReturnValue({ x: 0, y: 0, left: 0, top: 0, right: width, bottom: height, width, height, toJSON: () => ({}) } as DOMRect);
};

describe('ColorPicker', () => {
  it('opens from the swatch into a dialog, focuses the area and names the sliders with their values', () => {
    render(<Owner />);
    const swatch = screen.getByRole('button', { name: LABELS.open });
    expect(swatch).toHaveAttribute('aria-expanded', 'false');
    const dialog = open();
    expect(swatch).toHaveAttribute('aria-expanded', 'true');
    expect(swatch).toHaveAttribute('aria-controls', dialog.id);
    expect(area(dialog)).toHaveFocus();
    expect(area(dialog)).toHaveAttribute('aria-valuetext', 'Saturation 100%, Brightness 100%');
    expect(hue(dialog)).toHaveAttribute('aria-valuenow', '120');
    expect(hue(dialog)).toHaveAttribute('aria-valuetext', 'Hue 120°');
    expect(within(dialog).queryByRole('slider', { name: 'Opacity' })).not.toBeInTheDocument();
    expect(field(dialog)).toHaveValue('#00ff00');
  });

  it('moves saturation and brightness with the arrows, ten times further with Shift, and never past the edges', () => {
    const onChange = vi.fn();
    render(<Owner onChange={onChange} />);
    const dialog = open();
    fireEvent.keyDown(area(dialog), { key: 'ArrowDown' });
    expect(value()).toBe('#00fc00');
    fireEvent.keyDown(area(dialog), { key: 'ArrowDown', shiftKey: true });
    expect(value()).toBe('#00e300');
    expect(area(dialog)).toHaveAttribute('aria-valuetext', 'Saturation 100%, Brightness 89%');
    fireEvent.keyDown(area(dialog), { key: 'ArrowLeft', shiftKey: true });
    expect(area(dialog)).toHaveAttribute('aria-valuenow', '90');
    fireEvent.keyDown(area(dialog), { key: 'ArrowRight', shiftKey: true });
    fireEvent.keyDown(area(dialog), { key: 'ArrowRight' });
    expect(area(dialog)).toHaveAttribute('aria-valuenow', '100');
    fireEvent.keyDown(area(dialog), { key: 'ArrowUp', shiftKey: true });
    fireEvent.keyDown(area(dialog), { key: 'ArrowUp', shiftKey: true });
    expect(value()).toBe('#00ff00');
    expect(onChange).toHaveBeenCalledTimes(7);
    expect(onChange).toHaveBeenLastCalledWith('#00ff00');
  });

  it('turns the hue with the arrows and jumps to the ends with Home and End', () => {
    render(<Owner />);
    const dialog = open();
    fireEvent.keyDown(hue(dialog), { key: 'ArrowRight', shiftKey: true });
    expect(hue(dialog)).toHaveAttribute('aria-valuenow', '130');
    expect(value()).toBe('#00ff2a');
    fireEvent.keyDown(hue(dialog), { key: 'ArrowLeft' });
    expect(hue(dialog)).toHaveAttribute('aria-valuenow', '129');
    fireEvent.keyDown(hue(dialog), { key: 'End' });
    expect(hue(dialog)).toHaveAttribute('aria-valuenow', '360');
    expect(value()).toBe('#ff0000');
    fireEvent.keyDown(hue(dialog), { key: 'Home' });
    expect(hue(dialog)).toHaveAttribute('aria-valuenow', '0');
    expect(value()).toBe('#ff0000');
  });

  it('keeps the hue while the color passes through white, so turning back restores the green', () => {
    render(<Owner />);
    const dialog = open();
    fireEvent.keyDown(area(dialog), { key: 'ArrowLeft', shiftKey: true });
    for (let i = 0; i < 9; i += 1) fireEvent.keyDown(area(dialog), { key: 'ArrowLeft', shiftKey: true });
    expect(value()).toBe('#ffffff');
    expect(hue(dialog)).toHaveAttribute('aria-valuenow', '120');
    fireEvent.keyDown(area(dialog), { key: 'ArrowRight', shiftKey: true });
    expect(value()).toBe('#e5ffe5');
  });

  it('picks with the pointer: a press in the area and a drag along the hue pill', () => {
    render(<Owner />);
    const dialog = open();
    box(area(dialog), 200, 100);
    fireEvent.pointerDown(area(dialog), { button: 0, buttons: 1, pointerId: 1, clientX: 100, clientY: 50 });
    expect(area(dialog)).toHaveAttribute('aria-valuetext', 'Saturation 50%, Brightness 50%');
    expect(value()).toBe('#408040');
    box(hue(dialog), 360, 14);
    fireEvent.pointerDown(hue(dialog), { button: 0, buttons: 1, pointerId: 1, clientX: 0, clientY: 7 });
    fireEvent.pointerMove(hue(dialog), { buttons: 1, pointerId: 1, clientX: 240, clientY: 7 });
    expect(hue(dialog)).toHaveAttribute('aria-valuenow', '240');
    fireEvent.pointerMove(hue(dialog), { buttons: 0, pointerId: 1, clientX: 0, clientY: 7 });
    expect(hue(dialog)).toHaveAttribute('aria-valuenow', '240');
    expect(value()).toBe('#404080');
  });

  it('follows a new color from outside and reads any CSS syntax, emitting hex', () => {
    const onChange = vi.fn();
    render(<Owner initial="oklch(62.8% 0.258 29.2)" onChange={onChange} />);
    const dialog = open();
    // The oklch canon rounds: this red lands one step off pure red, with the hue just under 360°.
    expect(field(dialog)).toHaveValue('#ff0001');
    expect(hue(dialog)).toHaveAttribute('aria-valuenow', '360');
    fireEvent.click(screen.getByRole('button', { name: 'Set blue' }));
    expect(field(dialog)).toHaveValue('#336699');
    expect(hue(dialog)).toHaveAttribute('aria-valuenow', '210');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('reads a prop that returns to a value the picker emitted earlier', () => {
    const emitted: string[] = [];
    function Shared() {
      const [color, setColor] = useState('#00ff00');
      return (
        <>
          <ColorPicker color={color} labels={LABELS} onChange={(hex) => { emitted.push(hex); setColor(hex); }} />
          <button type="button" onClick={() => setColor('#336699')}>Set blue</button>
          <button type="button" onClick={() => setColor(emitted.at(-1)!)}>Restore</button>
        </>
      );
    }
    render(<Shared />);
    const dialog = open();
    fireEvent.keyDown(area(dialog), { key: 'ArrowLeft' });
    const picked = emitted.at(-1)!;
    expect(field(dialog)).toHaveValue(picked);
    fireEvent.click(screen.getByRole('button', { name: 'Set blue' }));
    expect(field(dialog)).toHaveValue('#336699');
    // Back to the value the picker itself emitted: it must follow, not keep showing blue.
    fireEvent.click(screen.getByRole('button', { name: 'Restore' }));
    expect(field(dialog)).toHaveValue(picked);
  });

  it('keeps the last valid color when the prop stops parsing and paints the swatch with it', () => {
    const { rerender } = render(<ColorPicker color="#336699" labels={LABELS} onChange={() => {}} />);
    rerender(<ColorPicker color="var(--surface)" swatch="var(--surface)" labels={LABELS} onChange={() => {}} />);
    const dialog = open();
    expect(field(dialog)).toHaveValue('#336699');
    expect(screen.getByRole('button', { name: LABELS.open }).parentElement).toHaveStyle({ '--color-picker-swatch': 'var(--surface)' });
  });

  it('shows the opacity slider when asked and writes alpha into the hex only below 1', () => {
    render(<Owner initial="#ff000080" alpha />);
    const dialog = open();
    const opacity = within(dialog).getByRole('slider', { name: 'Opacity' });
    expect(opacity).toHaveAttribute('aria-valuenow', '0.5');
    expect(opacity).toHaveAttribute('aria-valuetext', 'Opacity 50%');
    fireEvent.keyDown(opacity, { key: 'ArrowRight', shiftKey: true });
    expect(value()).toBe('#ff00009a');
    fireEvent.keyDown(opacity, { key: 'End' });
    expect(value()).toBe('#ff0000');
    fireEvent.keyDown(opacity, { key: 'ArrowLeft' });
    expect(value()).toBe('#ff0000fc');
  });

  it('drops alpha from the input when the slider is off', () => {
    render(<Owner initial="#ff000080" />);
    open();
    fireEvent.keyDown(screen.getByRole('slider', { name: 'Hue' }), { key: 'ArrowRight' });
    expect(value()).toBe('#ff0400');
  });

  it('closes on Escape and from the inner swatch back to the trigger, and on a press outside without moving focus', () => {
    render(<Owner />);
    const swatch = screen.getByRole('button', { name: LABELS.open });
    let dialog = open();
    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(swatch).toHaveAttribute('aria-expanded', 'false');
    expect(swatch).toHaveFocus();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    dialog = open();
    fireEvent.click(within(dialog).getByRole('button', { name: LABELS.close }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(swatch).toHaveFocus();
    open();
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Set blue' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(swatch).not.toHaveFocus();
  });

  it('closes when Tab leaves the panel, in either direction, and leaves focus where Tab put it', async () => {
    const user = userEvent.setup();
    render(<Owner />);
    const swatch = screen.getByRole('button', { name: LABELS.open });
    let dialog = open();
    await user.tab();
    expect(hue(dialog)).toHaveFocus();
    await user.tab();
    await user.tab();
    expect(within(dialog).getByRole('button', { name: 'Copy' })).toHaveFocus();
    await user.tab();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Set blue' })).toHaveFocus();
    dialog = open();
    await user.tab({ shift: true });
    await user.tab({ shift: true });
    expect(within(dialog).getByRole('button', { name: LABELS.close })).toHaveFocus();
    await user.tab({ shift: true });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(swatch).toHaveFocus();
  });

  it('speaks the slider values in the given labels', () => {
    render(<ColorPicker defaultColor="#cc6633" alpha labels={{ ...LABELS, saturation: 'Насыщенность', brightness: 'Яркость', hue: 'Тон', alpha: 'Непрозрачность' }} />);
    const dialog = open();
    expect(within(dialog).getByRole('slider', { name: 'Saturation and brightness' })).toHaveAttribute('aria-valuetext', 'Насыщенность 75%, Яркость 80%');
    expect(within(dialog).getByRole('slider', { name: 'Тон' })).toHaveAttribute('aria-valuetext', 'Тон 20°');
    expect(within(dialog).getByRole('slider', { name: 'Непрозрачность' })).toHaveAttribute('aria-valuetext', 'Непрозрачность 100%');
  });
});

/** A layout for jsdom: the trigger at (x, y) in a viewport, the panel 256 × 320 where it opens by default (8 px padding up and left of the trigger). */
function layout({ x, y, width, height }: { x: number; y: number; width: number; height: number }) {
  vi.stubGlobal('innerWidth', width);
  vi.stubGlobal('innerHeight', height);
  const rect = (left: number, top: number, w: number, h: number) => ({ x: left, y: top, left, top, right: left + w, bottom: top + h, width: w, height: h, toJSON: () => ({}) }) as DOMRect;
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (this.getAttribute('aria-label') === LABELS.open) return rect(x, y, 32, 32);
    if (this.classList.contains('color-picker-panel')) return rect(x - 8, y - 8, 256, 320);
    return rect(0, 0, 0, 0);
  });
}
const flip = (dialog: HTMLElement) => dialog.parentElement?.getAttribute('data-flip');
const shift = (dialog: HTMLElement) => dialog.parentElement?.style.getPropertyValue('--color-picker-shift');

describe('ColorPicker motion', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    delete (HTMLElement.prototype as Partial<HTMLElement>).animate;
  });

  /** A Web Animations stand-in that records every animation the morph starts. */
  const animate = () => {
    const calls: unknown[] = [];
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} }));
    HTMLElement.prototype.animate = function (keyframes: unknown) {
      calls.push(keyframes);
      return { cancel() {}, finished: Promise.resolve(), playbackRate: 1 } as unknown as Animation;
    };
    return calls;
  };

  it('morphs open when the platform can animate', () => {
    const calls = animate();
    render(<Owner />);
    open();
    expect(calls.length).toBeGreaterThan(0);
  });

  it("lets the theme's corner reach the panel once it has opened: the morph's clip goes with its animations", async () => {
    animate();
    vi.stubGlobal('CSS', { registerProperty() {}, supports: () => true });
    render(<Owner />);
    const dialog = open();
    expect(dialog.dataset.morph).toBe('channels');
    expect(dialog.style.getPropertyValue('--color-picker-clip-radius')).not.toBe('');
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(dialog.dataset.morph).toBeUndefined();
    for (const side of ['top', 'right', 'bottom', 'left', 'radius']) expect(dialog.style.getPropertyValue(`--color-picker-clip-${side}`)).toBe('');
  });

  it("opens instantly inside a data-reduced-motion ancestor, an app's own reduce-motion setting", () => {
    const calls = animate();
    render(<div data-reduced-motion=""><Owner /></div>);
    const dialog = open();
    expect(calls).toHaveLength(0);
    expect(area(dialog)).toHaveFocus();
  });
});

describe('ColorPicker format radios', () => {
  it('wrap with the arrows from the last format to the first and back, as WebKit does not on its own', () => {
    const onChange = vi.fn();
    render(<ColorPicker defaultColor="#245cdb" defaultFormat="oklch" labels={LABELS} onChange={onChange} />);
    const dialog = open();
    const radio = (format: string) => dialog.querySelector<HTMLInputElement>(`input[type="radio"][value="${format}"]`)!;
    expect(radio('oklch')).toBeChecked();
    fireEvent.keyDown(radio('oklch'), { key: 'ArrowRight' });
    expect(radio('hex')).toBeChecked();
    expect(radio('hex')).toHaveFocus();
    expect(onChange).toHaveBeenLastCalledWith('#245cdb');
    fireEvent.keyDown(radio('hex'), { key: 'ArrowUp' });
    expect(radio('oklch')).toBeChecked();
    expect(radio('oklch')).toHaveFocus();
    // An arrow between two ends stays the browser's own.
    fireEvent.keyDown(radio('oklch'), { key: 'ArrowLeft' });
    expect(radio('oklch')).toBeChecked();
  });
});

describe('ColorPicker placement', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('opens down and to the right when there is room', () => {
    layout({ x: 100, y: 100, width: 1024, height: 768 });
    render(<Owner />);
    const dialog = open();
    expect(flip(dialog)).toBe('');
    expect(shift(dialog)).toBe('');
  });

  it('moves along the edge when the panel fits on neither side, keeping 8 px from it', () => {
    // A palette's fourth color on a 390 px phone: 149…405 to the right, −59…197 mirrored, so it stays right and moves 23 px left.
    layout({ x: 157, y: 100, width: 390, height: 844 });
    const { unmount } = render(<Owner />);
    let dialog = open();
    expect(flip(dialog)).toBe('');
    expect(shift(dialog)).toBe('-23px');
    unmount();
    // Mirrored, with more room on the left, and still past the left edge: −36…220 moves 44 px right.
    layout({ x: 180, y: 100, width: 375, height: 844 });
    render(<Owner />);
    dialog = open();
    expect(flip(dialog)).toBe('left');
    expect(shift(dialog)).toBe('44px');
  });

  it('never moves past the other edge: in a viewport narrower than the panel it starts at the left edge', () => {
    // 32…288 in 250 px: 46 px would keep 8 px from the right edge, 32 px puts the panel at 0.
    layout({ x: 40, y: 100, width: 250, height: 844 });
    render(<Owner />);
    const dialog = open();
    expect(flip(dialog)).toBe('');
    expect(shift(dialog)).toBe('-32px');
  });

  it('flips up and to the left at the bottom-right corner of the viewport', () => {
    layout({ x: 1024 - 48, y: 768 - 48, width: 1024, height: 768 });
    render(<Owner />);
    expect(flip(open())).toBe('up left');
  });

  it('flips only the side that would cross the edge', () => {
    layout({ x: 1024 - 48, y: 100, width: 1024, height: 768 });
    const { unmount } = render(<Owner />);
    expect(flip(open())).toBe('left');
    unmount();
    layout({ x: 100, y: 768 - 48, width: 1024, height: 768 });
    render(<Owner />);
    expect(flip(open())).toBe('up');
  });

  it('stays down when the viewport is too short either way and there is more room below', () => {
    // Below: 300 − 92 = 208 px; above, flipped: 132 + 8 = 140 px.
    layout({ x: 100, y: 100, width: 1024, height: 300 });
    render(<Owner />);
    expect(flip(open())).toBe('');
  });

  it('places the panel again when the viewport is resized while it is open', () => {
    layout({ x: 400, y: 100, width: 1024, height: 768 });
    render(<Owner />);
    const dialog = open();
    expect(flip(dialog)).toBe('');
    vi.stubGlobal('innerWidth', 500);
    fireEvent(window, new Event('resize'));
    expect(flip(dialog)).toBe('left');
  });

  it('measures the move again on a resize, and drops it once the panel fits', () => {
    layout({ x: 157, y: 100, width: 390, height: 844 });
    render(<Owner />);
    const dialog = open();
    expect(shift(dialog)).toBe('-23px');
    vi.stubGlobal('innerWidth', 1024);
    fireEvent(window, new Event('resize'));
    expect(flip(dialog)).toBe('');
    expect(shift(dialog)).toBe('');
  });
});
