/**
 * Stand-ins for WebKit on Linux, which draws every frame in software (no GPU on a CI runner or in the
 * Playwright image). Two things on the landings hold it at about one frame every two seconds while the
 * page's own thread sits idle, so transitions and animations barely move and an audit measures them
 * mid-way (a switch's highlight not yet under its label, a picker panel clipped to a sliver):
 *
 * - the progressive blur under the top edge (`.site-edge`, layers of backdrop-filter behind masks):
 *   /toaster and /color-picker draw at 0.5 fps with it and at 30–60 fps without it, `/` at 2–20 and 59;
 * - the paint's WebGL 2 shader on /color-picker: about 3 fps even without the edge.
 *
 * Neither is what these audits check (Safari on a Mac draws both on its GPU), so on that engine the pages
 * run without them: WebGL 2 is taken away (the paint shows its own fallback, as a browser without it
 * would) and the edge's blur layers are left out (its tint stays, the header's text keeps its backdrop).
 */
export const isSoftwareWebKit = (engine) => engine.name() === 'webkit' && process.platform === 'linux';

/** Takes WebGL 2 away before the page runs (the `flat` mode of audit-color-picker.mjs). An init script. */
export function NO_WEBGL() {
  const original = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (type, ...rest) {
    return type === 'webgl2' ? null : original.call(this, type, ...rest);
  };
}

/**
 * Leaves out the blur layers of the top edge before the page runs. An init script; the rule is an adopted
 * style sheet, so no node joins the document React hydrates.
 */
export function NO_EDGE_BLUR() {
  const sheet = new CSSStyleSheet();
  sheet.replaceSync('.site-edge > :not(.site-edge-tint) { display: none !important; }');
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
}
