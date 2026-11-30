'use client';

import {
  CloudletProvider,
  createCloudlet,
  Toaster,
  useOptionalCloudlet,
  type ReactCloudletController,
  type ToasterProps,
} from '@cloudlet/toast';
import { createNotificationCenter } from '@cloudlet/toast/center';
import { usePathname } from 'next/navigation';
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { NotificationCenter } from '@/components/ui/notification-center';
import { docsCenterPersist, type PageCenter } from '@/lib/notification-center-demo';
import type { CenterPreviewSettings } from '@/lib/notification-center-settings';
import { useTheme } from './theme';

/** Live Toaster options a page may set (the docs' Preview); null = site defaults. */
export interface ToasterSettings {
  readonly position: NonNullable<ToasterProps['position']>;
  readonly dir: 'ltr' | 'rtl';
}

const ToasterSettingsContext = createContext<(settings: ToasterSettings | null) => void>(() => {});
const CenterContext = createContext<PageCenter | null>(null);
const CenterSettingsContext = createContext<(settings: CenterPreviewSettings | null) => void>(() => {});

/** The controller of the page, and the center connected to it right after it was created. */
interface PageNotifications {
  readonly controller: ReactCloudletController;
  readonly center: PageCenter | null;
}

/** A path as `centerPath` names it: without a trailing slash. */
const pathOf = (pathname: string | null) => (pathname && pathname.length > 1 ? pathname.replace(/\/+$/u, '') : pathname);

/**
 * Page-level client owner (registry/README.md): the effect creates the controller and disposes
 * exactly that instance, so Strict Mode replays stay correct. The provider takes the controller
 * while it is still null: children render on the server and before it exists, and the Toaster
 * attaches once it does.
 *
 * On `centerPath` the controller gets a notification center right after it is created, kept in the
 * browser's storage, and the page renders its panel. A center never leaves its controller, so the
 * page owns a controller of its own: arriving there and leaving swap the controller, and every
 * other page keeps a Toaster without a center, where a toast with a description never goes to one.
 */
export function Notifications({ children, centerPath }: { children: ReactNode; centerPath?: string }) {
  const [page, setPage] = useState<PageNotifications | null>(null);
  const [settings, setSettings] = useState<ToasterSettings | null>(null);
  const [centerSettings, setCenterSettings] = useState<CenterPreviewSettings | null>(null);
  const { resolved } = useTheme();
  const withCenter = centerPath !== undefined && pathOf(usePathname()) === centerPath;

  useEffect(() => {
    const controller = createCloudlet();
    const center = withCenter ? createNotificationCenter(controller, { persist: docsCenterPersist(controller) }) : null;
    setPage({ controller, center });
    return () => controller.dispose();
  }, [withCenter]);

  const center = page?.center ?? null;
  return (
    <CloudletProvider controller={page?.controller ?? null}>
      <ToasterSettingsContext.Provider value={setSettings}>
        <CenterContext.Provider value={center}>
          <CenterSettingsContext.Provider value={setCenterSettings}>
            {children}
            {/* Toaster reads position and dir on every render: changing them needs no remount, the stack stays. */}
            <Toaster theme={resolved} position={settings?.position ?? 'auto'} {...(settings ? { dir: settings.dir } : {})} />
            <NotificationCenter center={center} theme={resolved} {...centerSettings} />
          </CenterSettingsContext.Provider>
        </CenterContext.Provider>
      </ToasterSettingsContext.Provider>
    </CloudletProvider>
  );
}

/** The page controller, or null on the server and before the client creates it. */
export function usePageNotifications() {
  return useOptionalCloudlet();
}

/** The center of the page controller: only on the notification center's page, and null before the client creates it. */
export function usePageNotificationCenter() {
  return useContext(CenterContext);
}

/** Applies the Preview's side and backdrop to the page's notification center while the calling component is mounted. */
export function useNotificationCenterSettings(settings: CenterPreviewSettings) {
  const set = useContext(CenterSettingsContext);
  const { side, backdrop } = settings;
  useEffect(() => {
    set({ side, backdrop });
    return () => set(null);
  }, [set, side, backdrop]);
}

/** Applies page-owned Toaster options while the calling component is mounted. */
export function useToasterSettings(settings: ToasterSettings) {
  const set = useContext(ToasterSettingsContext);
  const { position, dir } = settings;
  useEffect(() => {
    set({ position, dir });
    return () => set(null);
  }, [set, position, dir]);
}

/**
 * Copies text and confirms with the real page Toaster. `toast: false` keeps the
 * success silent (the caller confirms in place); failures always notify.
 */
export function useCopy({ toast = true }: { toast?: boolean } = {}) {
  const controller = usePageNotifications();
  return useCallback(
    async (text: string) => {
      try {
        await navigator.clipboard.writeText(text);
        if (toast) controller?.show({ title: 'Copied', kind: 'success', dedupeKey: 'site-copied' });
        return true;
      } catch {
        controller?.show({
          title: "Couldn't copy",
          kind: 'error',
          description: { kind: 'text', text: 'Your browser blocked clipboard access.' },
          dedupeKey: 'site-copy-failed',
        });
        return false;
      }
    },
    [controller, toast],
  );
}
