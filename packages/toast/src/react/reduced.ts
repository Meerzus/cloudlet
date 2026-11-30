/**
 * Reduced motion as the Toaster's host and the notification center's panel read it, live: the
 * system's `prefers-reduced-motion: reduce`, the app's own `reducedMotion` prop, or
 * `data-reduced-motion` on any ancestor of `root` (by presence, as the registry components read
 * it). The app's setting can only add calm. The search starts at the parent, so the root's own
 * output attribute never feeds back. `onChange` runs on every change after the first reading;
 * `sync` re-reads after a render (the prop); `dispose` stops listening.
 */
export function watchReducedMotion(root: HTMLElement, prop: () => boolean, onChange: (reduced: boolean) => void) {
  const view = root.ownerDocument.defaultView;
  const media = view?.matchMedia?.('(prefers-reduced-motion: reduce)');
  let fromAncestor = !!root.parentElement?.closest('[data-reduced-motion]');
  const resolve = () => (media?.matches ?? false) || prop() || fromAncestor;
  let reduced = resolve();
  const sync = () => {
    const next = resolve();
    if (next === reduced) return;
    reduced = next;
    onChange(reduced);
  };
  // Only the ancestor chain, only this attribute: the root's own attribute is not observed.
  const ancestors = view?.MutationObserver ? new view.MutationObserver(() => {
    fromAncestor = !!root.parentElement?.closest('[data-reduced-motion]');
    sync();
  }) : null;
  for (let node = root.parentElement; node && ancestors; node = node.parentElement) {
    ancestors.observe(node, { attributes: true, attributeFilter: ['data-reduced-motion'] });
  }
  media?.addEventListener('change', sync);
  return {
    get reduced() { return reduced; },
    sync,
    dispose() {
      media?.removeEventListener('change', sync);
      ancestors?.disconnect();
    },
  };
}
