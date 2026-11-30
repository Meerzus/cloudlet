import type { ReactElement } from 'react';

// The notification center's backdrop: what lies under its column and a band past it, at the panel's
// edge. One container, the root's first drawn child, holds the backdrop's layers, the tone last; it
// stands at the edge for the panel's whole height and does not travel with the drawer. The layers
// fade in and out with the drawer's position, each on its own (the panel's motion writes one CSSOM
// rule for the container's children): the container itself never takes `opacity`, `filter`,
// `mask`, `clip-path` or `will-change`, nor does the root, since any of them would cut a blur in
// the container off from the page under it.
//
// `blur` draws the tone for now; `tint` draws the tone; `none` draws nothing. The look comes from
// CSS tokens on `.cloudlet-host` (see styles.css), so an app restyles it without JavaScript.

/** The backdrop the app asks for: anything but `tint` and `none` is `blur`, the default. */
export type CenterBackdrop = 'blur' | 'tint' | 'none';

/** The `backdrop` prop as the panel uses it: `tint` and `none` as given, anything else `blur`. */
export function resolveBackdrop(value: unknown): CenterBackdrop {
  return value === 'tint' || value === 'none' ? value : 'blur';
}

/** The CSSOM selector, under the panel's root, of every layer the drawer's position fades. */
export const BACKDROP_LAYERS = ' > .cloudlet-center-backdrop > *';

/** The backdrop's container and its layers; nothing for `none`. Hidden from assistive technology and the pointer. */
export function CenterBackdropLayers({ backdrop }: { readonly backdrop: CenterBackdrop }): ReactElement | null {
  if (backdrop === 'none') return null;
  return <div className="cloudlet-center-backdrop" aria-hidden="true">
    <div className="cloudlet-center-tone" />
  </div>;
}
