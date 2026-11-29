/**
 * One animated number on a spring, stepped by the component's frame loop. The target can change at
 * any moment: the value and its speed carry over, so a quick Next picks the movement up where it is
 * instead of stopping and starting again. Built on `@/lib/spring`, like the color picker's
 * `SpringChannel`, but stepped frame by frame because a tour's targets move while it plays (scroll,
 * resize, the pill following the cutout).
 */

import { springAt, springVelocityAt, type SpringConfig } from '@/lib/spring';

/** The integration step of `@/lib/spring`; frames are cut into whole steps of this length. */
export const SPRING_STEP = 1 / 240;

/** Settled when this close to the target (px) and this slow (px per second). */
const REST_DISTANCE = 0.01;
const REST_SPEED = 0.5;

export class SpringChannel {
  value: number;
  velocity = 0;
  target: number;
  config: SpringConfig;

  constructor(value: number, config: SpringConfig) {
    this.value = value;
    this.target = value;
    this.config = config;
  }

  /** Still moving towards the target. */
  get moving(): boolean {
    return this.value !== this.target || this.velocity !== 0;
  }

  /** Aims at `target`, optionally on another spring, from the current value and speed. */
  retarget(target: number, config: SpringConfig = this.config): void {
    this.target = target;
    this.config = config;
  }

  /** Puts the channel at `value` with no movement (first frame, reduced motion). */
  jump(value: number): void {
    this.value = value;
    this.target = value;
    this.velocity = 0;
  }

  /**
   * Moves the whole movement by `delta`: the value and the target shift together and the speed is
   * kept. A spring is the same in any frame of reference, so a page scroll carries the cutout with
   * its target and a transition in flight goes on undisturbed.
   */
  shift(delta: number): void {
    this.value += delta;
    this.target += delta;
  }

  /** Advances `seconds` (a whole number of steps); `true` while still moving. */
  advance(seconds: number): boolean {
    if (!this.moving || seconds <= 0) return this.moving;
    const value = springAt(this.config, this.value, this.velocity, this.target, seconds);
    const velocity = springVelocityAt(this.config, this.value, this.velocity, this.target, seconds);
    if (Math.abs(value - this.target) < REST_DISTANCE && Math.abs(velocity) < REST_SPEED) {
      this.jump(this.target);
      return false;
    }
    this.value = value;
    this.velocity = velocity;
    return true;
  }
}
