import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ReactElement, RefObject } from 'react';
import type { NotificationCenterBackdropConstants } from '../center-react.js';
import { watchAncestorAttribute } from './reduced.js';

// The notification center's backdrop: what lies under its column and a band past it, at the panel's
// edge. One container, the root's first drawn child, holds the backdrop's layers, the tone last; it
// stands at the edge for the panel's whole height and does not travel with the drawer. The layers
// fade in and out with the drawer's position, each on its own (the panel's motion writes one CSSOM
// rule for the container's children): the container itself never takes `opacity`, `filter`,
// `mask`, `clip-path` or `will-change`, nor does the root, since any of them would cut a blur in
// the container off from the page under it.
//
// `blur` draws blur layers under the tone; `tint` draws the tone; `none` draws nothing. The layers'
// boxes, radii and masks are CSS (styles.css) on the tokens of `.cloudlet-host`, so an app restyles
// the backdrop without JavaScript; the markup only says how many layers there are and which is
// which. A window narrower than 48rem and a browser without `backdrop-filter` hide the layers by
// CSS and keep the tone.
//
// Reduced transparency turns the blur into the tone, never the other way: the app's way is `tint`
// or `data-reduced-transparency` on any ancestor of the root (Safari does not tell the page the
// system's setting); the system's `prefers-reduced-transparency: reduce` is CSS.

/** The backdrop the app asks for: anything but `tint` and `none` is `blur`, the default. */
export type CenterBackdrop = 'blur' | 'tint' | 'none';

/**
 * The `backdrop` prop as the panel uses it: `tint` and `none` as given, anything else `blur`; with
 * the app's reduced transparency (`reduced`), `tint` in place of `blur`.
 */
export function resolveBackdrop(value: unknown, reduced = false): CenterBackdrop {
  if (value === 'tint' || value === 'none') return value;
  return reduced ? 'tint' : 'blur';
}

/** The ancestor attribute by which an app asks for reduced transparency, by presence. */
export const REDUCED_TRANSPARENCY = 'data-reduced-transparency';

/**
 * Whether an ancestor of the panel's root has `data-reduced-transparency`, live. The panel is
 * portalled into `document.body`, so its first render reads from there and draws no blur layers it
 * would drop at once; the root's own ancestors are watched once it is in the document.
 */
export function useReducedTransparency(rootRef: RefObject<HTMLElement | null>): boolean {
  const [reduced, setReduced] = useState(() => typeof document !== 'undefined' && !!document.body?.closest(`[${REDUCED_TRANSPARENCY}]`));
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const ancestors = watchAncestorAttribute(root, REDUCED_TRANSPARENCY, () => setReduced(ancestors.present()));
    setReduced(ancestors.present());
    return () => ancestors.dispose();
  }, [rootRef]);
  return reduced;
}

/**
 * The backdrop's constants, the one place to change them: five blur layers (one if the frame budget
 * asks for it) and the blur kept while the page scrolls under the center (`scrollTint: true` shows
 * the tone alone then, see `BACKDROP_SCROLL`).
 */
export const CENTER_BACKDROP: NotificationCenterBackdropConstants = { layers: 5, scrollTint: false };

/** The most blur layers the styles place (each has its rule, see styles.css). */
export const MAX_BACKDROP_LAYERS = 8;

/**
 * True in an Apple engine (Safari on macOS, every browser on iOS and iPadOS): a stack of masked
 * blur layers there shows a stale picture of the page, so it gets one layer.
 */
export function appleEngine(): boolean {
  const vendor = typeof navigator === 'undefined' ? undefined : navigator.vendor;
  return typeof vendor === 'string' && vendor.startsWith('Apple');
}

/**
 * Resolves `NotificationCenterMotion.overrides.backdrop` (a debugging channel) onto the constants
 * with the motion's contract: `layers` an integer from 1 to `MAX_BACKDROP_LAYERS`, `scrollTint` a
 * boolean, anything else keeps its default; unknown keys are ignored. Without a valid `layers`, an
 * Apple engine (`apple`) gets one layer.
 */
export function resolveCenterBackdrop(overrides: unknown, apple: boolean): NotificationCenterBackdropConstants {
  const source = overrides && typeof overrides === 'object' ? overrides as Record<string, unknown> : {};
  const layers = source.layers;
  const scrollTint = source.scrollTint;
  return {
    layers: Number.isInteger(layers) && (layers as number) >= 1 && (layers as number) <= MAX_BACKDROP_LAYERS
      ? layers as number
      : apple ? 1 : CENTER_BACKDROP.layers,
    scrollTint: typeof scrollTint === 'boolean' ? scrollTint : CENTER_BACKDROP.scrollTint,
  };
}

/** The CSSOM selector, under the panel's root, of every layer the drawer's position fades. */
export const BACKDROP_LAYERS = ' > .cloudlet-center-backdrop > *';
/** The CSSOM selector, under the panel's root, of the blur layers alone (the scroll tint fades them). */
export const BACKDROP_BLURS = ' > .cloudlet-center-backdrop > .cloudlet-center-blur';

/**
 * The scroll tint's numbers (`scrollTint`): the blur layers fade out over `fade` ms when the page
 * starts to scroll under the open center and back in over `fade` ms once it has not scrolled for
 * `idle` ms; the tone stays.
 */
export const BACKDROP_SCROLL = { fade: 120, idle: 150 } as const;

/**
 * The scroll tint: while the center is `open` and `enabled` (blur layers and `scrollTint`), a scroll
 * anywhere in the document but inside the panel (its own list) hides the blur layers through
 * `setBlur` and shows them again after `BACKDROP_SCROLL.idle` ms without one. No listener and no
 * timer otherwise.
 * A center that closes keeps its blur layers hidden while it leaves; one that opens again, or turns
 * the tint off while open, shows them.
 */
export function useScrollTint(open: boolean, enabled: boolean, rootRef: RefObject<HTMLElement | null>, setBlur: (shown: boolean) => void): void {
  const hidden = useRef(false);
  useEffect(() => {
    const show = () => { if (hidden.current) { hidden.current = false; setBlur(true); } };
    if (!open) return;
    show();
    const root = rootRef.current;
    if (!enabled || !root) return;
    const doc = root.ownerDocument;
    const view = doc.defaultView!;
    let timer: number | undefined;
    const onScroll = (event: Event) => {
      const target = event.target;
      if (target instanceof view.Node && root.contains(target)) return;
      if (!hidden.current) { hidden.current = true; setBlur(false); }
      if (timer !== undefined) view.clearTimeout(timer);
      timer = view.setTimeout(() => { timer = undefined; show(); }, BACKDROP_SCROLL.idle);
    };
    doc.addEventListener('scroll', onScroll, { capture: true, passive: true });
    return () => {
      doc.removeEventListener('scroll', onScroll, { capture: true });
      if (timer !== undefined) view.clearTimeout(timer);
    };
  }, [open, enabled, rootRef, setBlur]);
}

/**
 * The backdrop's container and its layers; nothing for `none`. Hidden from assistive technology and
 * the pointer. With `blur`, `layers` blur layers come first, the weakest (nearest the column's inner
 * side) first and the strongest, at the edge, last: `data-cloudlet-layer` counts from the edge (0).
 */
export function CenterBackdropLayers({ backdrop, layers }: { readonly backdrop: CenterBackdrop; readonly layers: number }): ReactElement | null {
  if (backdrop === 'none') return null;
  const blur = backdrop === 'blur' ? Array.from({ length: layers }, (_, index) => layers - 1 - index) : [];
  return <div className="cloudlet-center-backdrop" aria-hidden="true">
    {blur.map(level => <div key={level} className="cloudlet-center-blur" data-cloudlet-layer={level} />)}
    <div className="cloudlet-center-tone" />
  </div>;
}
