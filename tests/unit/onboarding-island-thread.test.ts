import { describe, expect, it } from 'vitest';
import { BEND_CAP, bendToward, falloff, nearestIn, threadEnds, threadPath, visiblePart } from '@/components/ui/onboarding-island/thread';

const island = { x: 400, y: 700, width: 320, height: 80 };

describe('the thread of OnboardingIsland', () => {
  it('runs from the Island edge facing the target to the target point nearest the Island', () => {
    // A target up and to the left of an Island at the bottom: the thread leaves the top edge.
    const ends = threadEnds(island, { x: 100, y: 200, width: 120, height: 40 })!;
    expect(ends.to).toEqual({ x: 220, y: 240 });
    expect(ends.from).toEqual({ x: 400, y: 700 });
    // Straight above: a vertical thread from the middle of the top edge.
    expect(threadEnds(island, { x: 500, y: 100, width: 120, height: 40 })).toEqual({ from: { x: 560, y: 700 }, to: { x: 560, y: 140 } });
  });

  it('reaches the visible edge of a target the Island lies over, and none when it hides it all', () => {
    const target = { x: 380, y: 650, width: 360, height: 100 };
    // The part above the Island is the largest strip in sight.
    expect(visiblePart(target, island)).toEqual({ x: 380, y: 650, width: 360, height: 50 });
    // The thread runs to the middle of that strip.
    expect(threadEnds(island, target)).toEqual({ from: { x: 560, y: 700 }, to: { x: 560, y: 675 } });
    expect(visiblePart({ x: 450, y: 710, width: 40, height: 20 }, island)).toBeNull();
    expect(threadEnds(island, { x: 450, y: 710, width: 40, height: 20 })).toBeNull();
    // Apart, the target is in sight whole.
    const apart = { x: 0, y: 0, width: 10, height: 10 };
    expect(visiblePart(apart, island)).toBe(apart);
  });

  it('bends its middle towards a near pointer, capped, and not at all for a far one', () => {
    const from = { x: 0, y: 0 };
    const to = { x: 0, y: 200 };
    expect(bendToward(from, to, null)).toEqual({ x: 0, y: 0 });
    // At the middle itself there is nothing to lean towards.
    expect(bendToward(from, to, { x: 0, y: 100 })).toEqual({ x: 0, y: 0 });
    const near = bendToward(from, to, { x: 40, y: 100 });
    expect(near.y).toBeCloseTo(0);
    expect(near.x).toBeGreaterThan(0);
    expect(near.x).toBeLessThan(40 * 0.22);
    const pulled = bendToward(from, to, { x: 200, y: 100 });
    expect(Math.hypot(pulled.x, pulled.y)).toBeLessThanOrEqual(BEND_CAP);
    expect(bendToward(from, to, { x: 2000, y: 100 })).toEqual({ x: 0, y: 0 });
  });

  it('fades the pull with the falloff of the pointer response', () => {
    expect(falloff(0)).toBe(1);
    expect(falloff(0.42)).toBeCloseTo(0.31);
    expect(falloff(1)).toBeCloseTo(0.09);
    expect(falloff(1.6)).toBe(0);
    expect(falloff(3)).toBe(0);
  });

  it('draws a quadratic curve through the bent middle', () => {
    expect(threadPath({ x: 0, y: 0 }, { x: 0, y: 200 }, { x: 10, y: 0 })).toBe('M0 0Q10 100 0 200');
    expect(nearestIn({ x: 0, y: 0, width: 10, height: 10 }, { x: 20, y: -5 })).toEqual({ x: 10, y: 0 });
  });
});
