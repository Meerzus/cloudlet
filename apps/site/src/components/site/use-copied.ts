'use client';

import { useCallback, useEffect, useState } from 'react';
import { useCopy } from './notifications';

/** How long a Copy button reads Copied. */
const COPIED_MS = 1600;

/**
 * Copy with its confirmation in place: `copied` turns true after a successful copy and back after
 * a moment, for a button that reads Copy → Copied or shows a check. The success is silent unless
 * `toast` asks the page's Toaster to say it too; a failure notifies (`useCopy`).
 */
export function useCopied({ toast = false }: { toast?: boolean } = {}): readonly [copied: boolean, copy: (text: string) => Promise<void>] {
  const write = useCopy({ toast });
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), COPIED_MS);
    return () => window.clearTimeout(timer);
  }, [copied]);
  const copy = useCallback(async (text: string) => setCopied(await write(text)), [write]);
  return [copied, copy];
}
