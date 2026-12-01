import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

// The notification center's two-step clear buttons: "Clear all" in the panel's header, "Clear" in
// an expanded group's heading row and the clear button of a collapsed stack. The first press arms a
// button and shows what the second one clears; a second press within `CLEAR_CONFIRM` clears. A
// button disarms when its time runs out, when focus leaves it and when it leaves the panel (the group
// collapsed or expanded, shrank to one card, the center to one notification, the center closed).
// One button is armed at a time: arming another disarms the first.

/** How long an armed button waits for its second press, as the Island's Clear all. */
export const CLEAR_CONFIRM = 3000;

export interface TwoStepClear {
  /** The id of the armed button, if any. */
  readonly armed: string | null;
  /** A press of the button `id`: arms it, or runs `clear` when it is armed already. */
  readonly press: (id: string, clear: () => void) => void;
  /** Disarms the button `id` (focus left it), or whichever is armed without an id. */
  readonly disarm: (id?: string) => void;
}

/**
 * The armed state of the panel's two-step buttons. `present` names the buttons the panel shows in
 * this render; `active` is false while the center is closed (or closing).
 */
export function useTwoStepClear(present: readonly string[], active: boolean): TwoStepClear {
  const [armed, setArmed] = useState<string | null>(null);
  const current = useRef<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const set = useCallback((id: string | null) => {
    clearTimeout(timer.current);
    timer.current = undefined;
    current.current = id;
    setArmed(id);
  }, []);
  const disarm = useCallback((id?: string) => {
    if (current.current === null || (id !== undefined && current.current !== id)) return;
    set(null);
  }, [set]);
  const press = useCallback((id: string, clear: () => void) => {
    if (current.current === id) {
      set(null);
      clear();
      return;
    }
    set(id);
    timer.current = setTimeout(() => disarm(id), CLEAR_CONFIRM);
  }, [set, disarm]);
  // The armed button left with this commit: the next one starts unarmed.
  useLayoutEffect(() => {
    const id = current.current;
    if (id !== null && (!active || !present.includes(id))) set(null);
  });
  useEffect(() => () => clearTimeout(timer.current), []);
  return { armed, press, disarm };
}
