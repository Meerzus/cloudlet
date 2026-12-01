import { useEffect, useLayoutEffect, useState } from 'react';
import { createTwoStep } from './two-step.js';

// The notification center's two-step clear buttons: "Clear all" in the panel's header, "Clear" in
// an expanded group's heading row and the clear button of a collapsed stack. They follow the
// Island's Clear all (`createTwoStep`): a button also disarms when it leaves the panel (the group
// collapsed or expanded, shrank to one card, the center to one notification, the center closed).

export interface TwoStepClear {
  /** The id of the armed button, if any. */
  readonly armed: string | null;
  /** A press of the button `id` (`detail`: the click's count): arms it, or runs `clear` when it is armed already. */
  readonly press: (id: string, clear: () => void, detail?: number) => void;
  /** Disarms the button `id` (focus left it), or whichever is armed without an id. */
  readonly disarm: (id?: string) => void;
}

/**
 * The armed state of the panel's two-step buttons. `present` names the buttons the panel shows in
 * this render; `active` is false while the center is closed (or closing).
 */
export function useTwoStepClear(present: readonly string[], active: boolean): TwoStepClear {
  const [armed, setArmed] = useState<string | null>(null);
  const [twoStep] = useState(() => createTwoStep({ onChange: setArmed }));
  // The armed button left with this commit: the next one starts unarmed.
  useLayoutEffect(() => { twoStep.retain(id => active && present.includes(id)); });
  useEffect(() => () => twoStep.dispose(), [twoStep]);
  return { armed, press: twoStep.press, disarm: twoStep.disarm };
}
