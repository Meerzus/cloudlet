import type { IslandGuideContent, IslandGuideFrame } from '../guide-react.js';

// What `useIslandGuide` and the Toaster's host share for one controller: the guide's content and
// where the host drew it. The controller's core only knows that a guide holds the Island (its owner
// and name); the content stays out of the core and its snapshots, so a new step commits nothing and
// controller subscribers see no change. Both the guide subpath and the lazy renderer import this
// module; the root entry's start bundle does not.

export interface GuideEntry {
  /** The hook's token, the same object the core holds as the guest's owner. */
  readonly owner: object;
  readonly content: IslandGuideContent;
}

export interface GuideChannel {
  /** The newest content; the host draws it only while the core's guest is set. */
  readonly entry: () => GuideEntry | null;
  readonly frame: () => IslandGuideFrame | null;
  readonly set: (owner: object, content: IslandGuideContent) => void;
  /** Forgets the content and the frame, if `owner` put them there. */
  readonly clear: (owner: object) => void;
  /** The host reports where it drew the guide, or null; an equal frame notifies no one. */
  readonly setFrame: (frame: IslandGuideFrame | null) => void;
  readonly subscribe: (listener: () => void) => () => void;
}

const channels = new WeakMap<object, GuideChannel>();
const sameFrame = (a: IslandGuideFrame | null, b: IslandGuideFrame | null) => a === b
  || (!!a && !!b && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height);

/** The channel of `controller`, created on first use and dropped with the controller. */
export function guideChannel(controller: object): GuideChannel {
  let channel = channels.get(controller);
  if (channel) return channel;
  let entry: GuideEntry | null = null;
  let frame: IslandGuideFrame | null = null;
  const listeners = new Set<() => void>();
  const notify = () => { for (const listener of [...listeners]) listener(); };
  channel = Object.freeze<GuideChannel>({
    entry: () => entry,
    frame: () => frame,
    set(owner, content) {
      entry = Object.freeze({ owner, content });
      notify();
    },
    clear(owner) {
      if (entry?.owner !== owner) return;
      entry = null;
      frame = null;
      notify();
    },
    setFrame(next) {
      if (sameFrame(frame, next)) return;
      frame = next && Object.freeze({ x: next.x, y: next.y, width: next.width, height: next.height });
      notify();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  });
  channels.set(controller, channel);
  return channel;
}
