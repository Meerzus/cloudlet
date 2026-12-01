'use client';

import type { ComponentType } from 'react';
import { useTheme } from '@/components/site/theme';
import type { ResolvedTheme } from '@/lib/theme';

/**
 * A live example of the notification center renders a panel of its own, over its own list: it
 * takes the site's resolved theme, as an app passes its own.
 */
export function withSiteTheme(Example: ComponentType<{ theme: ResolvedTheme }>): ComponentType {
  function ThemedExample() {
    return <Example theme={useTheme().resolved} />;
  }
  return ThemedExample;
}
