/**
 * Geometry of the tour: the dimming path with its cutout, where the pill stands next to a target,
 * and how a step's target turns into an element. Pure functions; the component owns the DOM.
 */

import type { RefObject } from 'react';

export type OnboardingPlacement = 'auto' | 'top' | 'bottom' | 'left' | 'right';
/** A CSS selector, a ref, or a function that returns the element at the moment the step shows. */
export type OnboardingTarget = string | RefObject<Element | null> | (() => Element | null);

export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface Size {
  readonly width: number;
  readonly height: number;
}

export type Side = 'top' | 'bottom' | 'left' | 'right';

/** Coordinates are rounded to 1/100 px: shorter strings, the same picture. */
const fixed = (value: number) => String(Math.round(value * 100) / 100);

/** Below this size the cutout is closed: the path draws no hole at all. */
const CLOSED = 0.5;

/**
 * A rounded rectangle as path commands, clockwise from the top-left corner. The radius is capped at
 * half the shorter side, so a small or thin hole stays a pill instead of crossing its own arcs.
 * Empty when the rectangle is too small to show (a closed cutout).
 */
export function roundedRectPath({ x, y, width, height }: Rect, radius: number): string {
  if (!(width >= CLOSED && height >= CLOSED)) return '';
  const r = Math.max(0, Math.min(radius, width / 2, height / 2));
  const right = x + width;
  const bottom = y + height;
  const arc = `A${fixed(r)} ${fixed(r)} 0 0 1`;
  return `M${fixed(x + r)} ${fixed(y)}H${fixed(right - r)}${arc} ${fixed(right)} ${fixed(y + r)}V${fixed(bottom - r)}${arc} ${fixed(right - r)} ${fixed(bottom)}H${fixed(x + r)}${arc} ${fixed(x)} ${fixed(bottom - r)}V${fixed(y + r)}${arc} ${fixed(x + r)} ${fixed(y)}Z`;
}

/**
 * The dimming as one path for `fill-rule="evenodd"`: the viewport's rectangle plus the cutout's
 * rounded rectangle. The fill catches presses beside the target; the hole lets them through to it.
 * A closed cutout (`null` or a rectangle under half a pixel) leaves the whole viewport dimmed.
 */
export function overlayPath(viewport: Size, hole: Rect | null, radius: number): string {
  const frame = `M0 0H${fixed(viewport.width)}V${fixed(viewport.height)}H0Z`;
  return hole ? frame + roundedRectPath(hole, radius) : frame;
}

/** A closed cutout: a point at the centre of the viewport, where a step without a target stands. */
export function closedHole(viewport: Size): Rect {
  return { x: viewport.width / 2, y: viewport.height / 2, width: 0, height: 0 };
}

/**
 * A cutout past every edge of the viewport ("completed" opens the dimming away). It overhangs by
 * `radius`, so even the rounded corners lie outside the screen.
 */
export function fullHole(viewport: Size, radius: number): Rect {
  return { x: -radius, y: -radius, width: viewport.width + radius * 2, height: viewport.height + radius * 2 };
}

/** The rectangle grown by `padding` on every side (the cutout breathes around its target). */
export function inflate(rect: Rect, padding: number): Rect {
  return { x: rect.x - padding, y: rect.y - padding, width: rect.width + padding * 2, height: rect.height + padding * 2 };
}

/** A rectangle of no size at the centre of `rect`: where the tour grows from when nothing had focus. */
export function centerOf(rect: Rect): Rect {
  return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2, width: 0, height: 0 };
}

export interface PillLayout {
  /** Gap between the cutout and the pill. */
  readonly gap: number;
  /** The pill keeps at least this far from every edge of the viewport. */
  readonly margin: number;
}

export interface PillPosition {
  readonly x: number;
  readonly y: number;
  /** The side of the target the pill stands on; `center` for a step without a target. */
  readonly side: Side | 'center';
}

const OPPOSITE: Record<Side, Side> = { top: 'bottom', bottom: 'top', left: 'right', right: 'left' };
/** `auto` tries these in order: under the target reads first, then above, then beside. */
const AUTO_ORDER: readonly Side[] = ['bottom', 'top', 'right', 'left'];

/** Room between the target and the viewport's edge on `side`, after the gap and the margin. */
function room(target: Rect, viewport: Size, side: Side, layout: PillLayout): number {
  switch (side) {
    case 'top': return target.y - layout.gap - layout.margin;
    case 'bottom': return viewport.height - (target.y + target.height) - layout.gap - layout.margin;
    case 'left': return target.x - layout.gap - layout.margin;
    case 'right': return viewport.width - (target.x + target.width) - layout.gap - layout.margin;
  }
}

function fits(target: Rect, pill: Size, viewport: Size, side: Side, layout: PillLayout): boolean {
  const need = side === 'top' || side === 'bottom' ? pill.height : pill.width;
  return room(target, viewport, side, layout) >= need;
}

/**
 * Which side of the target the pill stands on. An explicit placement is kept when the pill fits
 * there and flips to the opposite side when only that one fits; `auto` (and a placement that fits
 * on neither of its two sides) takes the first side in bottom, top, right, left where the pill
 * fits, and when it fits nowhere, the side with the most room — the pill is then pushed inside the
 * viewport and may cover part of the target.
 */
export function chooseSide(target: Rect, pill: Size, viewport: Size, placement: OnboardingPlacement, layout: PillLayout): Side {
  if (placement !== 'auto') {
    if (fits(target, pill, viewport, placement, layout)) return placement;
    if (fits(target, pill, viewport, OPPOSITE[placement], layout)) return OPPOSITE[placement];
  }
  for (const side of AUTO_ORDER) if (fits(target, pill, viewport, side, layout)) return side;
  let best: Side = 'bottom';
  for (const side of AUTO_ORDER) {
    // Compare the leftover room along each side's own axis.
    const spare = (s: Side) => room(target, viewport, s, layout) - (s === 'top' || s === 'bottom' ? pill.height : pill.width);
    if (spare(side) > spare(best)) best = side;
  }
  return best;
}

const clamp = (value: number, low: number, high: number) => Math.min(Math.max(value, low), Math.max(low, high));

/**
 * Top-left corner of the pill on `side` of the target: centred along that side, then pushed inside
 * the viewport with `margin` to spare. A pill wider than the viewport (it should not be: its CSS
 * caps the width) sticks to the left margin.
 */
export function pillAt(target: Rect, pill: Size, viewport: Size, side: Side, layout: PillLayout): { readonly x: number; readonly y: number } {
  let x: number;
  let y: number;
  switch (side) {
    case 'top':
      x = target.x + target.width / 2 - pill.width / 2;
      y = target.y - layout.gap - pill.height;
      break;
    case 'bottom':
      x = target.x + target.width / 2 - pill.width / 2;
      y = target.y + target.height + layout.gap;
      break;
    case 'left':
      x = target.x - layout.gap - pill.width;
      y = target.y + target.height / 2 - pill.height / 2;
      break;
    case 'right':
      x = target.x + target.width + layout.gap;
      y = target.y + target.height / 2 - pill.height / 2;
      break;
  }
  return {
    x: clamp(x, layout.margin, viewport.width - layout.margin - pill.width),
    y: clamp(y, layout.margin, viewport.height - layout.margin - pill.height),
  };
}

/**
 * Where the pill stands: next to the target on the chosen side, or — for a step without a target
 * (`null`) — at the centre of the viewport.
 */
export function placePill(target: Rect | null, pill: Size, viewport: Size, placement: OnboardingPlacement, layout: PillLayout): PillPosition {
  if (!target) {
    return {
      x: clamp(viewport.width / 2 - pill.width / 2, layout.margin, viewport.width - layout.margin - pill.width),
      y: clamp(viewport.height / 2 - pill.height / 2, layout.margin, viewport.height - layout.margin - pill.height),
      side: 'center',
    };
  }
  const side = chooseSide(target, pill, viewport, placement, layout);
  return { ...pillAt(target, pill, viewport, side, layout), side };
}

/**
 * The element a step points at, or `null` when there is none to point at: no target, a selector
 * that matches nothing or does not parse, an empty ref, a function that returns nothing or throws,
 * or an element no longer in the document.
 */
export function resolveTarget(target: OnboardingTarget | undefined, root: Pick<Document, 'querySelector'>): Element | null {
  if (target === undefined) return null;
  let element: Element | null = null;
  try {
    if (typeof target === 'string') element = root.querySelector(target);
    else if (typeof target === 'function') element = target();
    else element = target.current;
  } catch {
    return null;
  }
  return element && element.isConnected ? element : null;
}

/**
 * The target is there to point at: in the document, with a box of some size, and not hidden where
 * the browser can tell (`checkVisibility` sees `visibility: hidden` and a `display: none` ancestor).
 * An element that is in the document but not shown measures 0 × 0 at the viewport's corner.
 */
export function targetShown(element: Element): boolean {
  if (!element.isConnected) return false;
  const box = element.getBoundingClientRect();
  if (!(box.width > 0 || box.height > 0)) return false;
  const check = (element as Element & { checkVisibility?: (options?: object) => boolean }).checkVisibility;
  return typeof check === 'function' ? check.call(element, { visibilityProperty: true }) : true;
}

/** How a target reads in a development warning: the selector, or what kind of reference it was. */
export function describeTarget(target: OnboardingTarget): string {
  if (typeof target === 'string') return `selector "${target}"`;
  return typeof target === 'function' ? 'a function target' : 'a ref target';
}
