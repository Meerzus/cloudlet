import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { getControllerKernel } from '../core/controller.js';
import type { IslandGuideContent, IslandGuideFrame, IslandGuideResult, IslandGuideShowOptions, UseIslandGuideResult } from '../guide-react.js';
import type { ReactCloudletController } from '../react.js';
import { useOptionalCloudlet } from './bindings.js';
import { guideChannel } from './guide-channel.js';

const freeze = Object.freeze;
const SHOWN: IslandGuideResult = freeze({ status: 'shown' });
const WAITING: IslandGuideResult = freeze({ status: 'waiting', reason: 'no-host' });
const rejected = (reason: 'occupied' | 'no-controller' | 'disposed' | 'invalid-input'): IslandGuideResult =>
  freeze({ status: 'rejected', reason });
const VARIANTS = new Set(['primary', 'quiet', 'default']);
const ROLES = new Set(['back', 'next']);
const noop = () => () => {};
const never = () => false;
const none = () => null;

const optionalString = (value: unknown) => value === undefined || typeof value === 'string';
const optionalBoolean = (value: unknown) => value === undefined || typeof value === 'boolean';
const optionalFunction = (value: unknown) => value === undefined || typeof value === 'function';

/** The content as `IslandGuideContent` describes it; anything else is refused whole. */
function valid(content: unknown): content is IslandGuideContent {
  if (typeof content !== 'object' || content === null) return false;
  const { title, body, counter, actions, pending, label, ref, onAction, onDismiss } = content as Record<string, unknown>;
  if (typeof title !== 'string' || !optionalString(body) || !optionalString(counter) || !optionalBoolean(pending)
    || !optionalFunction(onAction) || !optionalFunction(onDismiss)) return false;
  if (label !== undefined && (typeof label !== 'string' || !label)) return false;
  if (ref !== undefined && (typeof ref !== 'string' || !ref)) return false;
  if (!Array.isArray(actions)) return false;
  const ids = new Set<string>();
  const roles = new Set<unknown>();
  for (const action of actions as unknown[]) {
    if (typeof action !== 'object' || action === null) return false;
    const { id, label: text, variant, disabled, role } = action as Record<string, unknown>;
    if (typeof id !== 'string' || ids.has(id) || typeof text !== 'string' || !optionalBoolean(disabled)
      || (variant !== undefined && !VARIANTS.has(variant as string))
      || (role !== undefined && (!ROLES.has(role as string) || roles.has(role)))) return false;
    ids.add(id);
    roles.add(role);
  }
  return true;
}

/** Takes the Island away from `owner`, if it holds it; a disposed controller has nothing to give back. */
function leave(controller: ReactCloudletController, owner: object) {
  getControllerKernel(controller).release(owner);
  guideChannel(controller).clear(owner);
}

/**
 * Holds the Toaster's Island for app content, such as the steps of a tour: `show(content)` puts it
 * there (and replaces it on the next call), `hide()` gives the Island back. Without an argument it
 * takes the controller of the nearest `CloudletProvider`.
 *
 * One guide holds a controller's Island at a time: while one hook holds it, another hook's `show`
 * returns `{ status: 'rejected', reason: 'occupied' }` and changes nothing. The hook holds the Island
 * until `hide()` or until it unmounts or its controller changes, which give it back on their own.
 */
export function useIslandGuide(controller?: ReactCloudletController | null): UseIslandGuideResult {
  const provided = useOptionalCloudlet();
  const target = controller ?? provided;
  // The opaque token the core holds as the guest's owner: one per hook, for its whole life.
  const [owner] = useState<object>(() => ({}));

  const subscribe = useMemo(() => {
    if (!target) return noop;
    const channel = guideChannel(target);
    return (listener: () => void) => {
      const stopChannel = channel.subscribe(listener);
      const stopController = target.subscribe(listener);
      return () => { stopChannel(); stopController(); };
    };
  }, [target]);
  const holds = useCallback(() => !!target && getControllerKernel(target).guest?.owner === owner, [target, owner]);
  const active = useSyncExternalStore(subscribe, holds, never);
  const frameOf = useCallback((): IslandGuideFrame | null => {
    if (!holds()) return null;
    const channel = guideChannel(target!);
    return channel.entry()?.owner === owner ? channel.frame() : null;
  }, [target, owner, holds]);
  const frame = useSyncExternalStore(subscribe, target ? frameOf : none, none);
  const subscribeFrame = useCallback((listener: (frame: IslandGuideFrame | null) => void) => {
    let last: IslandGuideFrame | null | undefined;
    const channel = target ? guideChannel(target) : null;
    const current = () => channel && holds() && channel.entry()?.owner === owner ? channel.live() : null;
    const deliver = () => {
      const next = current();
      if (next === last) return;
      last = next;
      // A throw is the app's: reported, never thrown into the Toaster's animation frame.
      try { listener(next); } catch (error) {
        if (target) getControllerKernel(target).diagnostic({ code: 'callback-error', source: 'useIslandGuide.subscribeFrame',
          message: 'useIslandGuide subscribeFrame listener failed', error });
      }
    };
    deliver();
    return channel ? channel.subscribeFrame(deliver) : () => {};
  }, [target, owner, holds]);

  const show = useCallback((content: IslandGuideContent, options?: IslandGuideShowOptions): IslandGuideResult => {
    if (!target) return rejected('no-controller');
    const kernel = getControllerKernel(target);
    if (kernel.disposed) return rejected('disposed');
    if (!valid(content) || (options !== undefined && (typeof options !== 'object' || options === null || !optionalBoolean(options.focus)))) {
      kernel.diagnostic({ code: 'invalid-input', source: 'useIslandGuide.show', message: 'Invalid Island guide content' });
      return rejected('invalid-input');
    }
    if (kernel.guest && kernel.guest.owner !== owner) return rejected('occupied');
    const channel = guideChannel(target);
    // The content first: the commit of `occupy` renders the host, which draws what it finds here.
    channel.set(owner, content, options?.focus === true);
    const result = kernel.occupy(owner, content.ref ?? content.label ?? null, 'app');
    if (result.status === 'rejected') {
      channel.clear(owner);
      return rejected(result.reason === 'occupied' || result.reason === 'disposed' ? result.reason : 'invalid-input');
    }
    return kernel.lease === null ? WAITING : SHOWN;
  }, [target, owner]);
  const hide = useCallback(() => { if (target) leave(target, owner); }, [target, owner]);

  // Unmount, or a new controller: the old one's Island is given back.
  useEffect(() => () => { if (target) leave(target, owner); }, [target, owner]);

  return useMemo(() => ({ show, hide, active, frame, subscribeFrame }), [show, hide, active, frame, subscribeFrame]);
}
