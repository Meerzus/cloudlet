import { describe, expect, it } from 'vitest';
import {
  centerOf,
  chooseSide,
  closedHole,
  cssEscape,
  describeTarget,
  fullHole,
  inflate,
  overlayPath,
  pillAt,
  placePill,
  resolveTarget,
  roundedRectPath,
  targetProblem,
  targetShown,
  testIdSelector,
  type OnboardingTarget,
  type Rect,
} from '@/components/ui/onboarding/geometry';
import { SpringChannel } from '@/components/ui/onboarding/spring-channel';

const VIEWPORT = { width: 1280, height: 800 };
const PHONE = { width: 375, height: 667 };
const LAYOUT = { gap: 12, margin: 12 };
const PILL = { width: 280, height: 96 };

const inside = (pill: { x: number; y: number }, size: { width: number; height: number }, viewport: { width: number; height: number }, margin = LAYOUT.margin) =>
  pill.x >= margin && pill.y >= margin && pill.x + size.width <= viewport.width - margin && pill.y + size.height <= viewport.height - margin;
const overlaps = (pill: { x: number; y: number }, size: { width: number; height: number }, target: Rect) =>
  pill.x < target.x + target.width && pill.x + size.width > target.x && pill.y < target.y + target.height && pill.y + size.height > target.y;

describe('the dimming path', () => {
  it('draws the viewport and a rounded cutout as one evenodd path', () => {
    const d = overlayPath(VIEWPORT, { x: 100, y: 50, width: 200, height: 40 }, 8);
    expect(d.startsWith('M0 0H1280V800H0Z')).toBe(true);
    expect(d).toContain('M108 50H292A8 8 0 0 1 300 58V82A8 8 0 0 1 292 90H108A8 8 0 0 1 100 82V58A8 8 0 0 1 108 50Z');
    expect(d.match(/Z/g)).toHaveLength(2);
  });

  it('caps the radius at half the shorter side, so a thin cutout stays a pill', () => {
    expect(roundedRectPath({ x: 0, y: 0, width: 100, height: 20 }, 40)).toContain('A10 10');
  });

  it('leaves a closed cutout out: a step without a target dims the whole viewport', () => {
    const hole = closedHole(VIEWPORT);
    expect(hole).toEqual({ x: 640, y: 400, width: 0, height: 0 });
    expect(overlayPath(VIEWPORT, hole, 12)).toBe('M0 0H1280V800H0Z');
    expect(overlayPath(VIEWPORT, null, 12)).toBe('M0 0H1280V800H0Z');
    expect(roundedRectPath({ x: 10, y: 10, width: 0.2, height: 30 }, 4)).toBe('');
  });

  it('opens the cutout past every edge, rounded corners included, when the tour is completed', () => {
    const full = fullHole(VIEWPORT, 48);
    expect(full).toEqual({ x: -48, y: -48, width: 1376, height: 896 });
    // The arc's innermost point lies r·(1 − 1/√2) inside the rectangle's corner: still off screen.
    const inward = 48 * (1 - Math.SQRT1_2);
    expect(full.x + inward).toBeLessThan(0);
    expect(full.y + inward).toBeLessThan(0);
  });

  it('rounds coordinates to hundredths', () => {
    expect(roundedRectPath({ x: 0.123456, y: 0, width: 10, height: 10 }, 0)).toContain('M0.12 0');
  });

  it('grows a rectangle by padding and finds its centre', () => {
    expect(inflate({ x: 10, y: 20, width: 30, height: 40 }, 6)).toEqual({ x: 4, y: 14, width: 42, height: 52 });
    expect(centerOf({ x: 10, y: 20, width: 30, height: 40 })).toEqual({ x: 25, y: 40, width: 0, height: 0 });
  });
});

describe('placing the pill', () => {
  const middle: Rect = { x: 540, y: 300, width: 200, height: 48 };

  it('stands under the target by default, centred on it', () => {
    const at = placePill(middle, PILL, VIEWPORT, 'auto', LAYOUT);
    expect(at.side).toBe('bottom');
    expect(at).toMatchObject({ x: 540 + 100 - 140, y: 300 + 48 + 12 });
  });

  it('keeps an explicit side that fits', () => {
    expect(placePill(middle, PILL, VIEWPORT, 'top', LAYOUT)).toMatchObject({ side: 'top', y: 300 - 12 - 96 });
    expect(placePill(middle, PILL, VIEWPORT, 'left', LAYOUT)).toMatchObject({ side: 'left', x: 540 - 12 - 280 });
    expect(placePill(middle, PILL, VIEWPORT, 'right', LAYOUT)).toMatchObject({ side: 'right', x: 540 + 200 + 12 });
  });

  it('flips at each of the four edges and stays inside the viewport', () => {
    const cases: Array<{ target: Rect; placement: 'top' | 'bottom' | 'left' | 'right'; side: string }> = [
      { target: { x: 540, y: 8, width: 200, height: 40 }, placement: 'top', side: 'bottom' },
      { target: { x: 540, y: 752, width: 200, height: 40 }, placement: 'bottom', side: 'top' },
      { target: { x: 8, y: 380, width: 120, height: 40 }, placement: 'left', side: 'right' },
      { target: { x: 1150, y: 380, width: 120, height: 40 }, placement: 'right', side: 'left' },
    ];
    for (const { target, placement, side } of cases) {
      const at = placePill(target, PILL, VIEWPORT, placement, LAYOUT);
      expect(at.side, `${placement} at the edge`).toBe(side);
      expect(inside(at, PILL, VIEWPORT), `${placement} inside`).toBe(true);
      expect(overlaps(at, PILL, target), `${placement} clear of the target`).toBe(false);
    }
  });

  it('pushes a pill centred on a corner target inside the margins', () => {
    const corner: Rect = { x: 4, y: 4, width: 32, height: 32 };
    const at = placePill(corner, PILL, VIEWPORT, 'auto', LAYOUT);
    expect(at.side).toBe('bottom');
    expect(at.x).toBe(12);
    expect(inside(at, PILL, VIEWPORT)).toBe(true);
  });

  it('fits whole on a 375 px phone, top to bottom of the screen', () => {
    const phonePill = { width: 351, height: 120 };
    for (const y of [8, 120, 300, 520, 620]) {
      for (const target of [{ x: 8, y, width: 40, height: 40 }, { x: 160, y, width: 200, height: 40 }, { x: 327, y, width: 40, height: 40 }]) {
        const at = placePill(target, phonePill, PHONE, 'auto', LAYOUT);
        expect(inside(at, phonePill, PHONE), `target at ${target.x},${y}`).toBe(true);
      }
    }
  });

  it('takes the side with the most room when it fits nowhere, still inside the viewport', () => {
    const huge: Rect = { x: 20, y: 20, width: 1240, height: 700 };
    expect(chooseSide(huge, PILL, VIEWPORT, 'auto', LAYOUT)).toBe('bottom');
    const at = placePill(huge, PILL, VIEWPORT, 'auto', LAYOUT);
    expect(inside(at, PILL, VIEWPORT)).toBe(true);
  });

  it('centres the pill for a step without a target', () => {
    expect(placePill(null, PILL, VIEWPORT, 'auto', LAYOUT)).toEqual({ x: 500, y: 352, side: 'center' });
    expect(inside(placePill(null, { width: 351, height: 140 }, PHONE, 'auto', LAYOUT), { width: 351, height: 140 }, PHONE)).toBe(true);
  });

  it('follows a moving cutout on a fixed side', () => {
    const a = pillAt({ x: 300, y: 100, width: 50, height: 20 }, PILL, VIEWPORT, 'bottom', LAYOUT);
    const b = pillAt({ x: 500, y: 200, width: 50, height: 20 }, PILL, VIEWPORT, 'bottom', LAYOUT);
    expect(b.x - a.x).toBe(200);
    expect(b.y - a.y).toBe(100);
  });
});

describe('resolving a target', () => {
  const element = (connected = true, attributes: Record<string, string> = {}, id = '') =>
    ({ isConnected: connected, nodeType: 1, id, tagName: 'BUTTON', getBoundingClientRect: () => ({}), getAttribute: (name: string) => attributes[name] ?? null }) as unknown as Element;
  const root = (found: Element | null) => ({ querySelector: () => found }) as unknown as Pick<Document, 'querySelector'>;
  /** A root that records the selectors it was asked for and finds `found` for them. */
  const asked = (found: Element | null) => {
    const selectors: string[] = [];
    return { selectors, root: { querySelector: (selector: string) => (selectors.push(selector), found) } as unknown as Pick<Document, 'querySelector'> };
  };

  it('takes a selector, a ref or a function', () => {
    const node = element();
    expect(resolveTarget('#new', root(node))).toBe(node);
    expect(resolveTarget({ current: node }, root(null))).toBe(node);
    expect(resolveTarget(() => node, root(null))).toBe(node);
  });

  it('takes an element itself', () => {
    const node = element();
    expect(resolveTarget(node, root(null))).toBe(node);
    expect(resolveTarget(element(false), root(null))).toBeNull();
  });

  it('takes { id } by getElementById, or an escaped id selector without one', () => {
    const node = element();
    const byId = { querySelector: () => null, getElementById: (id: string) => (id === 'new project' ? node : null) } as unknown as Document;
    expect(resolveTarget({ id: 'new project' }, byId)).toBe(node);
    const { root: plain, selectors } = asked(node);
    expect(resolveTarget({ id: '1st:step' }, plain)).toBe(node);
    expect(selectors).toEqual(['#\\31 st\\:step']);
    expect(resolveTarget({ id: '' }, plain)).toBeNull();
  });

  it('takes { testId } by data-testid, or the attribute given, with the value escaped', () => {
    const node = element();
    const { root: plain, selectors } = asked(node);
    expect(resolveTarget({ testId: 'create' }, plain)).toBe(node);
    expect(resolveTarget({ testId: 'say "hi"\\' }, plain, { testIdAttribute: 'data-cy' })).toBe(node);
    expect(selectors).toEqual(['[data-testid="create"]', '[data-cy="say\\ \\"hi\\"\\\\"]']);
    expect(resolveTarget({ testId: '' }, plain)).toBeNull();
    expect(selectors).toHaveLength(2);
  });

  it('escapes as CSS.escape does where the environment has none', () => {
    const cases: Record<string, string> = {
      create: 'create',
      '1st': '\\31 st',
      '-2x': '-\\32 x',
      'a b': 'a\\ b',
      'say "hi"': 'say\\ \\"hi\\"',
      'a\\b': 'a\\\\b',
      '#id': '\\#id',
      '-': '\\-',
      'ünï': 'ünï',
      'tab\there': 'tab\\9 here',
    };
    for (const [value, escaped] of Object.entries(cases)) expect(cssEscape(value)).toBe(escaped);
    expect(testIdSelector('x"y', 'data-qa')).toBe('[data-qa="x\\"y"]');
  });

  it('gives null for a value of no known form', () => {
    expect(resolveTarget(42 as unknown as OnboardingTarget, root(element()))).toBeNull();
    expect(resolveTarget({ name: 'x' } as unknown as OnboardingTarget, root(element()))).toBeNull();
    expect(resolveTarget('   ', root(element()))).toBeNull();
  });

  it('names every form for warnings and the agent', () => {
    expect(describeTarget('#billing')).toBe('selector "#billing"');
    expect(describeTarget({ id: 'billing' })).toBe('id "billing"');
    expect(describeTarget({ testId: 'billing' })).toBe('test id "billing" ([data-testid])');
    expect(describeTarget({ testId: 'billing' }, { testIdAttribute: 'data-cy' })).toBe('test id "billing" ([data-cy])');
    expect(describeTarget(element(true, {}, 'create'))).toBe('element <button#create>');
    expect(describeTarget(element(true, { 'data-testid': 'go' }))).toBe('element <button data-testid="go">');
    expect(describeTarget(element())).toBe('element <button>');
    expect(describeTarget({ current: null })).toBe('a ref target');
    expect(describeTarget(() => null)).toBe('a function target');
  });

  it('tells why a target can never point at anything', () => {
    const throwing = { querySelector: () => { throw new SyntaxError('bad selector'); } } as unknown as Pick<Document, 'querySelector'>;
    expect(targetProblem('#ok', root(null))).toBeNull();
    expect(targetProblem('##', throwing)).toBe('selector "##", which does not parse');
    expect(targetProblem('', root(null))).toBe('an empty selector');
    expect(targetProblem({ id: '' }, null)).toBe('an { id } without a value');
    expect(targetProblem({ testId: 3 }, null)).toBe('a { testId } without a value');
    expect(targetProblem(42, null)).toMatch(/^number, which is not a selector/);
    expect(targetProblem(null, null)).toMatch(/^null, which is not/);
    for (const fine of [undefined, { id: 'a' }, { testId: 'a' }, { current: null }, () => null, element()]) expect(targetProblem(fine, null)).toBeNull();
  });

  it('gives null for no target, nothing found, an empty ref or a detached element', () => {
    expect(resolveTarget(undefined, root(element()))).toBeNull();
    expect(resolveTarget('#missing', root(null))).toBeNull();
    expect(resolveTarget({ current: null }, root(null))).toBeNull();
    expect(resolveTarget(() => null, root(null))).toBeNull();
    expect(resolveTarget({ current: element(false) }, root(null))).toBeNull();
  });

  it('gives null for a selector that does not parse or a function that throws', () => {
    const throwing = { querySelector: () => { throw new SyntaxError('bad selector'); } } as unknown as Pick<Document, 'querySelector'>;
    expect(resolveTarget('##', throwing)).toBeNull();
    expect(resolveTarget(() => { throw new Error('gone'); }, root(null))).toBeNull();
  });
});

describe('a target that is shown', () => {
  const element = ({ connected = true, width = 120, height = 40, visible }: { connected?: boolean; width?: number; height?: number; visible?: boolean } = {}) =>
    ({
      isConnected: connected,
      getBoundingClientRect: () => ({ x: 0, y: 0, width, height }),
      ...(visible === undefined ? {} : { checkVisibility: () => visible }),
    }) as unknown as Element;

  it('is in the document with a box of some size', () => {
    expect(targetShown(element())).toBe(true);
    // A line has one dimension; it is still something to point at.
    expect(targetShown(element({ height: 0 }))).toBe(true);
  });

  it('is not detached, of no size (display: none) or hidden where checkVisibility can tell', () => {
    expect(targetShown(element({ connected: false }))).toBe(false);
    expect(targetShown(element({ width: 0, height: 0 }))).toBe(false);
    expect(targetShown(element({ visible: false }))).toBe(false);
    expect(targetShown(element({ visible: true }))).toBe(true);
  });
});

describe('the spring channel', () => {
  const SHAPE = { stiffness: 900, damping: 60, mass: 2 };

  it('settles on its target and stops', () => {
    const channel = new SpringChannel(0, SHAPE);
    channel.retarget(100);
    for (let frame = 0; frame < 240 && channel.advance(1 / 60); frame += 1);
    expect(channel.moving).toBe(false);
    expect(channel.value).toBe(100);
  });

  it('keeps value and speed when the target changes mid-flight', () => {
    const channel = new SpringChannel(0, SHAPE);
    channel.retarget(100);
    for (let frame = 0; frame < 3; frame += 1) channel.advance(1 / 60);
    const { value, velocity } = channel;
    expect(velocity).toBeGreaterThan(100);
    // Aimed at where it is now, it does not stop dead: the speed carries it on before it comes back.
    channel.retarget(value);
    expect(channel.value).toBe(value);
    expect(channel.velocity).toBe(velocity);
    channel.advance(1 / 60);
    expect(channel.value).toBeGreaterThan(value);
    expect(channel.value - value).toBeLessThan(velocity / 60);
  });

  it('shifts the whole movement, so a scroll does not disturb a transition in flight', () => {
    const moved = new SpringChannel(0, SHAPE);
    const still = new SpringChannel(0, SHAPE);
    moved.retarget(100);
    still.retarget(100);
    for (let frame = 0; frame < 4; frame += 1) {
      moved.advance(1 / 60);
      still.advance(1 / 60);
    }
    moved.shift(-40);
    moved.advance(1 / 60);
    still.advance(1 / 60);
    expect(moved.value).toBeCloseTo(still.value - 40, 9);
    expect(moved.target).toBe(60);
  });

  it('jumps without movement', () => {
    const channel = new SpringChannel(0, SHAPE);
    channel.retarget(50);
    channel.advance(1 / 60);
    channel.jump(10);
    expect(channel).toMatchObject({ value: 10, target: 10, velocity: 0, moving: false });
  });
});
