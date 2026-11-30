'use client';

import type { ReactCloudletController } from '@cloudlet/toast';
import type { ComponentType } from 'react';
import { usePageNotificationCenter, usePageNotifications } from '@/components/site/notifications';
import { useTheme } from '@/components/site/theme';
import type { PageCenter } from '@/lib/notification-center-demo';
import type { ResolvedTheme } from '@/lib/theme';

/** What a live example of the notification center takes: the controller and the center its app's owner created. */
export interface PageCenterProps {
  readonly controller: ReactCloudletController;
  readonly center: PageCenter;
}

/**
 * A live example of the notification center on the page's own controller and center: the example
 * file takes them as props, as a component of an app takes them from its owner, so the code shown
 * is the app's. Until the client creates them (the server's HTML, the first frame) the stage stays
 * empty.
 */
export function withPageCenter(Example: ComponentType<PageCenterProps>): ComponentType {
  function PageCenterExample() {
    const controller = usePageNotifications();
    const center = usePageNotificationCenter();
    return controller && center ? <Example controller={controller} center={center} /> : null;
  }
  return PageCenterExample;
}

/** A live example that renders a panel of its own: it takes the site's resolved theme, as an app passes its own. */
export function withSiteTheme(Example: ComponentType<{ theme: ResolvedTheme }>): ComponentType {
  function ThemedExample() {
    return <Example theme={useTheme().resolved} />;
  }
  return ThemedExample;
}
