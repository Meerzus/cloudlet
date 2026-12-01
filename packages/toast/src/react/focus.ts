/**
 * Focuses `element` only where a person could reach it: connected, enabled, and neither hidden,
 * inert, `aria-hidden`, `display: none`, `visibility: hidden` nor skipped by `content-visibility`.
 * Returns whether focus landed on it.
 */
export function focusIfVisible(element: HTMLElement | null | undefined): boolean {
  if (!element?.isConnected || element.closest('[hidden],[inert],[aria-hidden="true"]')
    || element.matches(':disabled')) return false;
  const doc = element.ownerDocument;
  const view = doc.defaultView;
  for (let ancestor: HTMLElement | null = element; ancestor; ancestor = ancestor.parentElement) {
    const style = view?.getComputedStyle(ancestor);
    if (style?.display === 'none' || style?.visibility === 'hidden' || style?.visibility === 'collapse'
      || style?.contentVisibility === 'hidden') return false;
  }
  element.focus({ preventScroll: true });
  return doc.activeElement === element;
}
