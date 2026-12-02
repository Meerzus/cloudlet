'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { addTransitionType, startTransition, useEffect, useLayoutEffect, useState, ViewTransition, type MouseEvent, type ReactNode, type ViewTransitionInstance } from 'react';
import { pageStill, REDUCED_QUERY, stillWanted } from '@/lib/reduced-motion';
import { openTypes, SCENE_BACK, SCENE_OPEN, sceneOfTypes, traversalTypes, type SceneId } from '@/lib/scene-transition';
import { springEasing } from '@/lib/spring';
import { useMediaQuery } from './use-media-query';


/** The landing grows on this spring (CSS `linear()`), the feel of the Toaster's device morph. */
const GROW = springEasing({ stiffness: 190, damping: 24 });
/** Content settles in on a softer one. */
const SETTLE = springEasing({ stiffness: 150, damping: 22 });

interface Leaving {
  /** The scene's link in the window, when the kit's page is the one being left and the link is on screen. */
  readonly link: DOMRect | null;
  readonly scroll: number;
}
/** The page being left, as the navigation starts. */
let leaving: Leaving = { link: null, scroll: 0 };

const inView = (element: Element | null) => {
  if (!element) return false;
  const rect = element.getBoundingClientRect();
  return rect.width > 0 && rect.bottom > 0 && rect.top < window.innerHeight;
};

/** The scene's link on the kit's page. */
const linkOf = (scene: SceneId) => document.querySelector(`[data-scene-link='${scene}']`);

/** Notes the page being left, as a navigation with a scene's type starts. */
function leave(link: Element | null) {
  leaving = { link: inView(link) ? link!.getBoundingClientRect() : null, scroll: window.scrollY };
}

/*
 * Back and forward between the kit's page and a landing: an explicit machine on the Navigation API
 * (https://html.spec.whatwg.org/multipage/nav-history-apis.html#the-navigation-interface), not on
 * when React or the router happen to do their work.
 *
 * 1. `navigate` (type `traverse`), before anything changes: the scroll of the entry being left is
 *    noted, and a move with a scene's types is intercepted with `scroll: 'manual'`, so the browser
 *    does not put the returning page's scroll back while the old page is still on screen.
 * 2. `popstate` (capture, on the window: before the router's own listener): the stage takes the move
 *    over — the router's listener is stopped, and the page is swapped by `router.replace()` inside a
 *    transition that carries the types (React's `addTransitionType`), as a scene's link does with
 *    `router.push()`.
 * 3. The stage's commit with the new page (before the new picture is taken): the scroll noted when
 *    that entry was left is put back, and the interception ends.
 *
 * A browser without the Navigation API (or without view transitions, or with reduced motion) gets
 * the router's plain move through history.
 */

/** The scroll each history entry was left at, by its Navigation API key. */
const leftAt = new Map<string, number>();
/** Notes the scroll of the entry the visitor is on: a link pressed, a move through history about to start. */
const noteScroll = () => {
  const key = window.navigation?.currentEntry?.key;
  if (key) leftAt.set(key, window.scrollY);
};

type Traversal = {
  readonly types: readonly string[];
  /** The scroll to put back, or null to let the browser restore its own (`NavigateEvent.scroll()`). */
  readonly top: number | null;
  readonly scroll: () => void;
  readonly finish: () => void;
  /** The swap has been started from `popstate`. */
  swapping: boolean;
};
/** The move through history the stage has taken over, until the new page is in. */
let traversal: Traversal | null = null;
/** How long an interception waits for the new page before it lets the browser restore the scroll itself. */
export const TRAVERSAL_WAIT = 2000;

/** The location as the scene's types read it: a path and its hash. */
const pathAndHash = (url: string) => {
  const { pathname, hash } = new URL(url, window.location.href);
  return `${pathname}${hash}`;
};

const motionAllowed = () => !window.matchMedia(REDUCED_QUERY).matches && !stillWanted() && !pageStill() && 'startViewTransition' in document;

/** Step 1: a move through history with a scene's types is held until the stage has swapped the page. */
function intercept(event: NavigateEvent) {
  if (event.navigationType !== 'traverse') return;
  // Nothing has moved yet: the entry being left is still on screen as it was.
  noteScroll();
  const from = window.navigation?.currentEntry;
  if (!event.canIntercept || !from?.url || !event.destination.url) return;
  const types = traversalTypes(pathAndHash(from.url), pathAndHash(event.destination.url));
  if (!types || !motionAllowed()) return;
  const open = types.includes(SCENE_OPEN);
  const scene = sceneOfTypes(types);
  leave(open && scene ? linkOf(scene) : null);
  traversal?.finish();
  let finish = () => {};
  const done = new Promise<void>((resolve) => (finish = resolve));
  const timer = window.setTimeout(() => current.scroll(), TRAVERSAL_WAIT);
  const current: Traversal = {
    types,
    top: leftAt.get(event.destination.key) ?? null,
    scroll: () => {
      if (traversal === current) traversal = null;
      window.clearTimeout(timer);
      if (current.top === null) {
        try {
          event.scroll();
        } catch {
          // The navigation is over already: nothing to restore.
        }
      } else window.scrollTo({ top: current.top, behavior: 'instant' });
      finish();
    },
    finish: () => {
      if (traversal === current) traversal = null;
      window.clearTimeout(timer);
      finish();
    },
    swapping: false,
  };
  traversal = current;
  event.intercept({ scroll: 'manual', focusReset: 'manual', handler: () => done });
}

/*
 * The page's two pictures (old and new) are as tall as the page: a box in the window is a box in the
 * picture moved down by how far that page was scrolled.
 */
type Picture = 'old' | 'new';
/** Starts one animation on a picture of the transition (React's `ViewTransitionInstance`), held at its end. */
type Run = (picture: Picture, keyframes: Keyframe[], options: KeyframeAnimationOptions) => void;

interface Box {
  readonly top: number;
  readonly left: number;
  readonly right: number;
  readonly bottom: number;
}

/** `inset()` of a window box in a picture of a page scrolled by `scroll`, its corners rounded by `round`. */
function insetOf(box: Box, scroll: number, round: number) {
  return `inset(${box.top + scroll}px calc(100% - ${box.right}px) calc(100% - ${box.bottom + scroll}px) ${box.left}px round ${round}px)`;
}

/** The whole page goes soft and the next one settles in out of the blur; the header holds still. */
function blur(run: Run, open: boolean, shift: number) {
  const away = `translateY(${shift}px)`;
  run('old', [{ opacity: 1, filter: 'blur(0px)', transform: away }, { opacity: 0, filter: 'blur(12px)', transform: away }], { duration: 220, easing: 'cubic-bezier(0.4, 0, 1, 1)' });
  run(
    'new',
    [
      { opacity: 0, filter: 'blur(12px)', transform: `translateY(${open ? 18 : -18}px)` },
      { opacity: 1, filter: 'blur(0px)', transform: 'translateY(0px)' },
    ],
    { duration: SETTLE.duration, easing: SETTLE.easing, delay: 70 },
  );
}

/**
 * The landing grows out of the link that opened it, like the Island out of its pill; the page left
 * behind sinks back a little. Back is the same in reverse: the landing shrinks into the link.
 */
function grow(run: Run, open: boolean, link: DOMRect, scrolls: { old: number; new: number }) {
  const pad = 10;
  const pill = { top: link.top - pad, left: link.left - pad, right: link.right + pad, bottom: link.bottom + pad };
  const round = (link.height + pad * 2) / 2;
  const screen = { top: 0, left: 0, right: window.innerWidth, bottom: window.innerHeight };
  const options = { duration: GROW.duration, easing: GROW.easing };
  // The kit's page, behind: it sinks back around the link (the old picture going, or the new one coming back).
  const kit = open ? { picture: 'old' as const, scroll: scrolls.old, shift: scrolls.new - scrolls.old } : { picture: 'new' as const, scroll: scrolls.new, shift: 0 };
  const origin = `${link.left + link.width / 2}px ${link.top + link.height / 2 + kit.scroll}px`;
  const near = { transform: `translateY(${kit.shift}px) scale(1)`, transformOrigin: origin, opacity: 1, filter: 'blur(0px)' };
  const far = { transform: `translateY(${kit.shift}px) scale(0.94)`, transformOrigin: origin, opacity: 0.5, filter: 'blur(6px)' };
  if (open) {
    run('new', [{ clipPath: insetOf(pill, scrolls.new, round) }, { clipPath: insetOf(screen, scrolls.new, 0) }], options);
    run(kit.picture, [near, far], options);
    return;
  }
  // The landing leaves over the kit's page, from where it was scrolled.
  const from = `translateY(${scrolls.new - scrolls.old}px)`;
  run(
    'old',
    [
      { clipPath: insetOf(screen, scrolls.old, 0), transform: from, opacity: 1 },
      { clipPath: insetOf(pill, scrolls.old, round), transform: from, opacity: 1, offset: 0.8 },
      { clipPath: insetOf(pill, scrolls.old, round), transform: from, opacity: 0 },
    ],
    options,
  );
  run(kit.picture, [far, near], options);
}

/**
 * Plays the transition the navigation's types ask for, once both pictures are taken (`onUpdate`).
 * The animations run on the instance's pictures and are cancelled by the cleanup React calls when
 * the transition ends or is cut short — they target the pseudo-elements by name and would outlive it.
 * Reduced motion turned on since the click plays nothing: `animate()` does not read the CSS that stops the rest.
 */
function play(instance: ViewTransitionInstance, types: readonly string[]): (() => void) | undefined {
  const open = types.includes(SCENE_OPEN);
  if (!open && !types.includes(SCENE_BACK)) return undefined;
  if (pageStill() || stillWanted()) return undefined;
  const running: Animation[] = [];
  const run: Run = (picture, keyframes, options) => void running.push(instance[picture].animate(keyframes, { ...options, fill: 'both' }));
  const scrolls = { old: leaving.scroll, new: window.scrollY };
  const scene = sceneOfTypes(types);
  // The kit's page shows the link: the landing grows out of it. Otherwise (a link scrolled away) a soft swap.
  const back = !open && scene ? linkOf(scene) : null;
  const link = open ? leaving.link : inView(back) ? back!.getBoundingClientRect() : null;
  if (link) grow(run, open, link, scrolls);
  else blur(run, open, scrolls.new - scrolls.old);
  return () => {
    for (const animation of running) animation.cancel();
  };
}

const PAGE = { [SCENE_OPEN]: 'scene-page', [SCENE_BACK]: 'scene-page', default: 'none' };

/** Moves the stage in the navigation's own transition (SceneStage sets it). */
let kick: (() => void) | null = null;

/** Starts a navigation with the scene's types; `go` (the router's push, or its replace for a move through history) runs inside the same transition, with the stage's own update. */
function navigate(types: readonly string[], go: () => void) {
  startTransition(() => {
    for (const type of types) addTransitionType(type);
    kick?.();
    go();
  });
}

/**
 * A scene's "Open …" link: the only link that turns the kit's page into a landing. Nothing moves
 * with reduced motion, the page’s own switch on (or before the preference is known).
 */
export function SceneLink({ scene, href, className, children }: { scene: SceneId; href: string; className?: string; children: ReactNode }) {
  const router = useRouter();
  const reduced = useMediaQuery(REDUCED_QUERY);
  const open = (event: MouseEvent<HTMLAnchorElement>) => {
    // A new tab or window, or no motion: the link as it is.
    if (reduced !== false || pageStill() || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    noteScroll();
    leave(event.currentTarget);
    navigate(openTypes(scene), () => router.push(href));
  };
  return (
    <Link href={href} className={className} data-scene-link={scene} onClick={open}>
      {children}
    </Link>
  );
}

/**
 * The stage every page stands on (the root layout's child): one picture of the whole page that the
 * scene transition moves — React keeps the document root out of its view transitions. It becomes a
 * named picture only for a navigation with a scene's type, whatever the two pages are made of.
 *
 * It also plays the browser's back and forward between the kit's page and a landing (the machine
 * above): it takes such a move over from the router and swaps the page in a transition of its own,
 * with the scene's types, then puts the returning page's scroll back in that transition's commit.
 */
export function SceneStage({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [count, bump] = useState(0);

  useEffect(() => {
    kick = () => bump((value) => value + 1);
    const history = window.navigation;
    // Step 2: the router's own listener would restore the page in a transition without the types.
    const traverse = (event: PopStateEvent) => {
      const current = traversal;
      if (!current || current.swapping) return;
      current.swapping = true;
      event.stopImmediatePropagation();
      const { pathname: path, search, hash } = window.location;
      navigate(current.types, () => router.replace(`${path}${search}${hash}`, { scroll: false }));
    };
    // A pressed link: the scroll its page is left at, for a later move back to it.
    const press = (event: globalThis.MouseEvent) => {
      if (event.target instanceof Element && event.target.closest('a[href]')) noteScroll();
    };
    history?.addEventListener('navigate', intercept);
    window.addEventListener('popstate', traverse, { capture: true });
    document.addEventListener('click', press, { capture: true });
    return () => {
      kick = null;
      history?.removeEventListener('navigate', intercept);
      window.removeEventListener('popstate', traverse, { capture: true });
      document.removeEventListener('click', press, { capture: true });
      traversal?.finish();
    };
  }, [router]);

  // Step 3, in the commit of the new page: the returning page's scroll, before the new picture is taken.
  useLayoutEffect(() => {
    if (traversal?.swapping) traversal.scroll();
  }, [pathname]);

  return (
    <ViewTransition name="scene-page" update={PAGE} default="none" onUpdate={play}>
      <div className="scene-page" data-scene-run={count}>
        {children}
      </div>
    </ViewTransition>
  );
}
