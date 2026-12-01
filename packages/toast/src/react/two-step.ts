// The two-step clear shared by the Island's Clear all and the notification center's clear buttons,
// free of React so both the Island's host (a class with its own focus lifecycle) and the center's hook
// wrap the same rules:
// - the first press arms a button and a second press within `CLEAR_CONFIRM` clears;
// - the second click of a double click arms and no more (it never confirms at once);
// - a button disarms when its time runs out, when focus leaves it (`disarm`) and when it leaves the
//   surface or the surface closes (`retain`);
// - one button is armed at a time: arming another disarms the first.

/** How long an armed button waits for its second press, in milliseconds. */
export const CLEAR_CONFIRM = 3000;

export interface TwoStepTimers {
  readonly setTimeout: (callback: () => void, delay: number) => unknown;
  readonly clearTimeout: (id: never) => void;
}

export interface TwoStepOptions {
  /** Called with the armed button's id (or null) whenever it changes. */
  readonly onChange: (armed: string | null) => void;
  /** The timers of the surface's window (an iframe's own); the global ones by default. */
  readonly timers?: TwoStepTimers | null;
}

export interface TwoStep {
  /** The id of the armed button, if any. */
  readonly armed: () => string | null;
  /**
   * A press of the button `id`: arms it, or runs `clear` when it is armed already. `detail` is the
   * click's count (`MouseEvent.detail`, 0 from the keyboard): a double click's second click is ignored.
   */
  readonly press: (id: string, clear: () => void, detail?: number) => void;
  /** Disarms the button `id` (focus left it), or whichever is armed without an id. */
  readonly disarm: (id?: string) => void;
  /** After a commit: the armed button disarms unless `shown(id)` still says it is on screen. */
  readonly retain: (shown: (id: string) => boolean) => void;
  /** Stops the timer and forgets the armed button without a change notice (the surface unmounts). */
  readonly dispose: () => void;
}

export function createTwoStep({ onChange, timers }: TwoStepOptions): TwoStep {
  const clock = timers ?? globalThis;
  let armed: string | null = null;
  let timer: unknown;
  const stop = () => {
    if (timer !== undefined) clock.clearTimeout(timer as never);
    timer = undefined;
  };
  const set = (id: string | null) => {
    stop();
    if (armed === id) return;
    armed = id;
    onChange(id);
  };
  const disarm = (id?: string) => {
    if (armed === null || (id !== undefined && armed !== id)) return;
    set(null);
  };
  return {
    armed: () => armed,
    press(id, clear, detail = 0) {
      if (detail > 1) return;
      if (armed === id) {
        set(null);
        clear();
        return;
      }
      set(id);
      timer = clock.setTimeout(() => disarm(id), CLEAR_CONFIRM);
    },
    disarm,
    retain(shown) {
      if (armed !== null && !shown(armed)) set(null);
    },
    dispose() {
      stop();
      armed = null;
    },
  };
}
