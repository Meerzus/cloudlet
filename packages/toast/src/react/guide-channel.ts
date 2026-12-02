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
  /** Where the guide comes to rest: its box once the shape has settled (React's `frame`). */
  readonly frame: () => IslandGuideFrame | null;
  /** Where the shape is drawn at this frame of its spring (`subscribeFrame`). */
  readonly live: () => IslandGuideFrame | null;
  /** `focus`: the app asks for focus in the guide (`show(content, { focus: true })`), once. */
  readonly set: (owner: object, content: IslandGuideContent, focus?: boolean) => void;
  /** Whether a focus request waits for the host, clearing it: the host that draws the guide takes it once. */
  readonly takeFocus: () => boolean;
  /** Forgets the content and the frame, if `owner` put them there. */
  readonly clear: (owner: object) => void;
  /**
   * The host reports where the guide comes to rest, or null; an equal frame notifies no one. Null
   * also clears the live frame.
   */
  readonly setFrame: (frame: IslandGuideFrame | null) => void;
  /** The host reports the shape of each frame of its spring; an equal frame notifies no one. */
  readonly setLive: (frame: IslandGuideFrame | null) => void;
  /** Content and resting frame: React's store (`useSyncExternalStore`). */
  readonly subscribe: (listener: () => void) => () => void;
  /** Every live frame, outside React: no render per frame. */
  readonly subscribeFrame: (listener: () => void) => () => void;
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
  let live: IslandGuideFrame | null = null;
  let focus = false;
  const listeners = new Set<() => void>();
  const frameListeners = new Set<() => void>();
  const notify = () => { for (const listener of [...listeners]) listener(); };
  const notifyFrame = () => { for (const listener of [...frameListeners]) listener(); };
  const copy = (next: IslandGuideFrame | null) => next && Object.freeze({ x: next.x, y: next.y, width: next.width, height: next.height });
  const setLive = (next: IslandGuideFrame | null) => {
    if (sameFrame(live, next)) return;
    live = copy(next);
    notifyFrame();
  };
  channel = Object.freeze<GuideChannel>({
    entry: () => entry,
    frame: () => frame,
    live: () => live,
    set(owner, content, wantsFocus = false) {
      // A request survives the same owner's next step until a host takes it.
      focus = wantsFocus || (focus && entry?.owner === owner);
      entry = Object.freeze({ owner, content });
      notify();
    },
    clear(owner) {
      if (entry?.owner !== owner) return;
      entry = null;
      frame = null;
      focus = false;
      notify();
      setLive(null);
    },
    setFrame(next) {
      if (!next) setLive(null);
      if (sameFrame(frame, next)) return;
      frame = copy(next);
      notify();
    },
    takeFocus() {
      const wanted = focus;
      focus = false;
      return wanted;
    },
    setLive,
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    subscribeFrame(listener) {
      frameListeners.add(listener);
      return () => { frameListeners.delete(listener); };
    },
  });
  channels.set(controller, channel);
  return channel;
}
