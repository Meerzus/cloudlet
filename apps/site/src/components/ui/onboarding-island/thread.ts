import type { Rect } from '../onboarding/geometry';

// The thread from the Island to the step's target, as plain geometry: where it leaves the Island,
// where it meets the ring, how far it bends towards the pointer. No DOM here, so it is tested alone.

export interface Point {
  readonly x: number;
  readonly y: number;
}

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), Math.max(min, max));

/** The point of `rect` (its inside and edge) nearest to `point`. */
export function nearestIn(rect: Rect, point: Point): Point {
  return { x: clamp(point.x, rect.x, rect.x + rect.width), y: clamp(point.y, rect.y, rect.y + rect.height) };
}

const area = (rect: Rect) => Math.max(0, rect.width) * Math.max(0, rect.height);

/** The two rectangles overlap (touching edges do not count). */
export function overlaps(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

/**
 * The part of `target` that `cover` leaves in sight: the target itself when they do not overlap,
 * otherwise the largest of the strips beside the cover (above, below, before, after) — the edge a
 * thread can reach when the Island lies over a pinned target. Null when the cover hides it all.
 */
export function visiblePart(target: Rect, cover: Rect): Rect | null {
  if (!overlaps(target, cover)) return target;
  const right = target.x + target.width;
  const bottom = target.y + target.height;
  const strips: Rect[] = [
    { x: target.x, y: target.y, width: target.width, height: cover.y - target.y },
    { x: target.x, y: cover.y + cover.height, width: target.width, height: bottom - (cover.y + cover.height) },
    { x: target.x, y: target.y, width: cover.x - target.x, height: target.height },
    { x: cover.x + cover.width, y: target.y, width: right - (cover.x + cover.width), height: target.height },
  ];
  let best: Rect | null = null;
  for (const strip of strips) if (area(strip) > 0.5 && (!best || area(strip) > area(best))) best = strip;
  return best;
}

/** Shorter than this (px) the thread is not drawn: the Island touches the target. */
export const MIN_THREAD = 6;

/**
 * Where the thread runs: from the point of the Island nearest to the target to the point of the
 * target nearest to the Island's middle. A target the Island partly covers is met in the middle of
 * the part in sight (its edge touches the Island, so the nearest point would leave no thread). Null
 * when nothing of the target is in sight or the two touch.
 */
export function threadEnds(island: Rect, target: Rect): { readonly from: Point; readonly to: Point } | null {
  const part = visiblePart(target, island);
  if (!part) return null;
  const to = part === target
    ? nearestIn(target, { x: island.x + island.width / 2, y: island.y + island.height / 2 })
    : { x: part.x + part.width / 2, y: part.y + part.height / 2 };
  const from = nearestIn(island, to);
  if (Math.hypot(to.x - from.x, to.y - from.y) < MIN_THREAD) return null;
  return { from, to };
}

/**
 * How much of the pointer's pull reaches the thread at `distance`, measured in radii: 1 at the
 * pointer, 0.31 at 42% of the radius, 0.09 at the edge, nothing past 1.6 radii.
 */
export function falloff(distance: number): number {
  if (distance <= 0) return 1;
  if (distance < 0.42) return 1 - 0.69 * (distance / 0.42);
  if (distance < 1) return 0.31 - 0.22 * ((distance - 0.42) / 0.58);
  if (distance < 1.6) return 0.09 * (1 - (distance - 1) / 0.6);
  return 0;
}

/** The pull towards the pointer: this share of the distance, at most `BEND_CAP` px, fading over `BEND_RADIUS` px. */
export const BEND_SHARE = 0.22;
export const BEND_CAP = 30;
export const BEND_RADIUS = 220;

/** How far the thread's middle bends towards `pointer` (px), or nothing without one. */
export function bendToward(from: Point, to: Point, pointer: Point | null): Point {
  if (!pointer) return { x: 0, y: 0 };
  const middle = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };
  const dx = pointer.x - middle.x;
  const dy = pointer.y - middle.y;
  const distance = Math.hypot(dx, dy);
  const pull = falloff(distance / BEND_RADIUS);
  if (pull === 0) return { x: 0, y: 0 };
  let x = dx * BEND_SHARE;
  let y = dy * BEND_SHARE;
  const length = Math.hypot(x, y);
  if (length > BEND_CAP) {
    x *= BEND_CAP / length;
    y *= BEND_CAP / length;
  }
  return { x: x * pull, y: y * pull };
}

const fixed = (value: number) => Math.round(value * 100) / 100;

/** The thread as an SVG path: a quadratic curve whose control point is the middle moved by `bend`. */
export function threadPath(from: Point, to: Point, bend: Point): string {
  const cx = (from.x + to.x) / 2 + bend.x;
  const cy = (from.y + to.y) / 2 + bend.y;
  return `M${fixed(from.x)} ${fixed(from.y)}Q${fixed(cx)} ${fixed(cy)} ${fixed(to.x)} ${fixed(to.y)}`;
}
