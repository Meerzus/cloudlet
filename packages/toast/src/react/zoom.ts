/**
 * Viewport pixels per CSS pixel of `element`: the product of the CSS `zoom` of the element and its
 * ancestors. `getBoundingClientRect`, pointer coordinates and wheel deltas are viewport pixels,
 * while the lengths the host writes (`width`, `translate`) are CSS pixels inside the same zoom:
 * divide by this before writing one into the other.
 *
 * `currentCSSZoom` answers directly. An engine without it falls back to the ratio of the element's
 * rectangle to its own CSS size, which is right whether that engine's rectangle includes the zoom
 * or not. 1 for an element without a box.
 */
export function cssZoom(element: Element | null | undefined): number {
  if (!element) return 1;
  const current = (element as Element & { readonly currentCSSZoom?: unknown }).currentCSSZoom;
  if (typeof current === 'number') return current > 0 && Number.isFinite(current) ? current : 1;
  const view = element.ownerDocument.defaultView;
  const width = view ? borderBoxWidth(view.getComputedStyle(element)) : NaN;
  const ratio = element.getBoundingClientRect().width / width;
  return ratio > 0 && Number.isFinite(ratio) ? ratio : 1;
}

function borderBoxWidth(style: CSSStyleDeclaration): number {
  const width = parseFloat(style.width);
  if (style.boxSizing === 'border-box') return width;
  return ['paddingLeft', 'paddingRight', 'borderLeftWidth', 'borderRightWidth']
    .reduce((sum, side) => sum + (parseFloat(style[side as 'paddingLeft']) || 0), width);
}
