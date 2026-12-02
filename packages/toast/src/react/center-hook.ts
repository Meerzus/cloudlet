import { useId, useMemo, useRef, useState, version } from 'react';
import type { NotificationCenterOpenOptions, UseNotificationCenterResult } from '../center-react.js';

// The notification center's hook for the app's buttons, apart from the panel (react/center.tsx): an
// app that loads the panel later, when it is first opened, keeps the hook, its buttons and their
// state in the code it loads at once. The panel finds the hook's center here by its `setOpen`.

/**
 * What the hook and the panel share for one center: the panel's id for `aria-controls`, the
 * center's buttons, the one whose click opened it (for focus to come back to), and its state.
 */
export interface CenterLink {
  readonly id: string;
  readonly buttons: Set<HTMLElement>;
  opener: HTMLElement | null;
  readonly isOpen: () => boolean;
  readonly request: (open: boolean) => void;
}
/** By the hook's `setOpen`, the one function of its result that never changes. */
export const links = new WeakMap<object, CenterLink>();

/** The center's buttons: the elements a hook's ref holds. One that left the document is not a button. */
export function centerButtons(link: CenterLink): HTMLElement[] {
  return [...link.buttons].filter(element => element.isConnected);
}
/** The same, in the document's order. */
export function buttonsInOrder(link: CenterLink): HTMLElement[] {
  return centerButtons(link).sort((a, b) => a.compareDocumentPosition(b) & a.DOCUMENT_POSITION_FOLLOWING ? -1 : 1);
}

/**
 * The ref and the click of one `useNotificationCenter()`. Every element the ref is given is a
 * button of the center until the ref lets it go, so the same props work on several buttons.
 *
 * React takes an element back by calling the ref with `null`, which does not say which element, and
 * a ref function of the app that changes at every render lets the button go and gives it back in
 * the same commit. So a `null` is settled once the commit is over: the elements that came back
 * stay; else the hook's only button goes, or all of them when as many `null`s came as it holds
 * buttons; short of that the one that left is told from the others by having left the document, or,
 * when the others came back in the commit, by not coming back. A ref of the app that never passes `null` on leaves its element to that last rule alone.
 *
 * React 19 and later call the cleanup a ref returns in place of `null`, which names the element: the
 * hook's own ref returns one there, so a button that keeps its place in the document but loses the
 * props is let go at once. React 18 would warn about the returned function, so it gets none.
 */
function connectButtons(link: CenterLink) {
  const own = link.buttons;
  /** `null`s heard in this commit that no element has come back for. */
  let released = 0;
  /** Elements given back in this commit after a `null`: the app's ref changes at every render. */
  const returned = new Set<HTMLElement>();
  let settling = false;
  const settle = () => {
    settling = false;
    for (const element of [...own]) {
      if (element.isConnected) continue;
      own.delete(element);
      released -= 1;
    }
    if (released > 0 && released >= own.size) own.clear();
    else if (released > 0 && returned.size) {
      // Every button that stayed came back: the ones that did not are those the `null`s let go.
      const others = [...own].filter(element => !returned.has(element));
      if (others.length === released) for (const element of others) own.delete(element);
    }
    released = 0;
    returned.clear();
  };
  const ref = (element: HTMLElement | null): (() => void) | undefined => {
    if (!element) {
      released += 1;
      if (!settling) queueMicrotask(settle);
      settling = true;
      return undefined;
    }
    // A button that is out of a live document has left for good: the center holds on to none. Its
    // `null` in this commit, if it sent one, is settled with it.
    if (element.isConnected) {
      for (const other of [...own]) {
        if (other.isConnected) continue;
        own.delete(other);
        released = Math.max(0, released - 1);
      }
    }
    if (own.has(element)) released = Math.max(0, released - 1);
    if (settling) returned.add(element);
    own.add(element);
    return cleanups ? () => { own.delete(element); } : undefined;
  };
  // React hands the click its event; a call without one is the hook's only button's.
  const onClick = (event?: { readonly currentTarget: EventTarget | null }) => {
    if (link.isOpen()) { link.request(false); return; }
    const pressed = event?.currentTarget as HTMLElement | null | undefined;
    link.opener = pressed ? own.has(pressed) ? pressed : null : own.size === 1 ? [...own][0]! : null;
    link.request(true);
  };
  return { ref, onClick };
}

/** React 19 and later call a ref's returned cleanup in place of the ref with `null`. */
const cleanups = Number.parseInt(version, 10) >= 19;

/** The panel's id: React's `useId`, without the characters a CSS selector would need escaped. */
function usePanelId(): string {
  return `cloudlet-center-${useId().replace(/[^\w-]/gu, '')}`;
}

/**
 * The center's open state and the props of the app's buttons that open and close it: uncontrolled
 * (`defaultOpen`) or controlled (`open` with `onOpenChange`).
 */
export function useNotificationCenter(options?: NotificationCenterOpenOptions): UseNotificationCenterResult {
  const [inner, setInner] = useState(() => options?.defaultOpen === true);
  const controlled = typeof options?.open === 'boolean';
  const open = controlled ? options!.open! : inner;
  const state = useRef({ open, controlled, onOpenChange: options?.onOpenChange });
  // Read by the callbacks, which never change: the latest props.
  state.current = { open, controlled, onOpenChange: options?.onOpenChange };
  const id = usePanelId();
  const [link] = useState<CenterLink>(() => {
    // A request already made in this task: one press can reach the close button and the press
    // outside, and is asked once. It never stands for the app's answer, which may be no (a
    // controlled `open` the app keeps): the next task reads the open state from the props again.
    let pending: { readonly open: boolean } | null = null;
    const isOpen = () => pending ? pending.open : state.current.open;
    const request = (next: boolean) => {
      if (next === isOpen()) return;
      const current = state.current;
      const made = { open: next };
      pending = made;
      if (!current.controlled) setInner(next);
      current.onOpenChange?.(next);
      // Queued after React's own render of the change, so the props say it by then.
      queueMicrotask(() => { if (pending === made) pending = null; });
    };
    return { id, buttons: new Set(), opener: null, isOpen, request };
  });
  const { ref, onClick } = useMemo(() => connectButtons(link), [link]);
  links.set(link.request, link);
  return useMemo(() => ({
    open,
    setOpen: link.request,
    triggerProps: { ref, 'aria-expanded': open, 'aria-controls': open ? link.id : undefined, 'aria-haspopup': 'dialog' as const, onClick },
  }), [open, link, ref, onClick]);
}
