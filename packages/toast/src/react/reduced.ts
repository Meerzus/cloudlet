/**
 * Watches `attribute` on the ancestors of `root`, by presence: `present()` says whether one of them
 * has it, `onChange` runs whenever it is set, changed or removed on any of them, `dispose` stops
 * listening. The search starts at the parent, so the root's own attribute never counts, and only the
 * ancestor chain is observed, for this one attribute.
 */
export function watchAncestorAttribute(root: HTMLElement, attribute: string, onChange: () => void) {
  const view = root.ownerDocument.defaultView;
  const observer = view?.MutationObserver ? new view.MutationObserver(onChange) : null;
  for (let node = root.parentElement; node && observer; node = node.parentElement) {
    observer.observe(node, { attributes: true, attributeFilter: [attribute] });
  }
  return {
    present: () => !!root.parentElement?.closest(`[${attribute}]`),
    dispose() { observer?.disconnect(); },
  };
}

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
  const ancestors = watchAncestorAttribute(root, 'data-reduced-motion', () => {
    fromAncestor = ancestors.present();
    sync();
  });
  let fromAncestor = ancestors.present();
  const resolve = () => (media?.matches ?? false) || prop() || fromAncestor;
  let reduced = resolve();
  const sync = () => {
    const next = resolve();
    if (next === reduced) return;
    reduced = next;
    onChange(reduced);
  };
  media?.addEventListener('change', sync);
  return {
    get reduced() { return reduced; },
    sync,
    dispose() {
      media?.removeEventListener('change', sync);
      ancestors.dispose();
    },
  };
}
