'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';

/**
 * History entries the router did not write become its own. A hash typed into the address bar or set
 * by `location.hash = …` makes a new entry with no state, and the router ignores a move back to an
 * entry without its state: after another page, Back left that page on screen under the old address.
 * Such an entry (`history.state` is null: the router always writes some) is handed to the router as
 * soon as it appears, or when Back or Forward lands on it, by `router.replace()` with the same address,
 * which renders the address's page and writes the router's state into the entry; the scroll stays.
 */
export function HashEntries() {
  const router = useRouter();
  useEffect(() => {
    /** A move both events report (a traversal that changes the hash fires popstate and hashchange): handed over once. */
    let pending: string | null = null;
    let timer = 0;
    const adopt = () => {
      if (window.history.state != null) return;
      const { pathname, search, hash } = window.location;
      const href = `${pathname}${search}${hash}`;
      if (pending === href) return;
      pending = href;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => (pending = null), 500);
      router.replace(href, { scroll: false });
    };
    window.addEventListener('hashchange', adopt);
    window.addEventListener('popstate', adopt);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('hashchange', adopt);
      window.removeEventListener('popstate', adopt);
    };
  }, [router]);
  return null;
}
