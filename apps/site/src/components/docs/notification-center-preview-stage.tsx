'use client';

import type { NotificationItem } from '@cloudlet/toast/center';
import { useEffect, useRef, useState } from 'react';
import { usePageNotifications } from '@/components/site/notifications';
import { Segmented } from '@/components/site/segmented';
import { useTheme } from '@/components/site/theme';
import { NotificationCenter, NotificationCenterButton, useNotificationCenter } from '@/components/ui/notification-center';
import { tableCode, type CodeTable } from '@/lib/code-table';
import { DOCS_UI } from '@/lib/docs-ui-strings';
import { demoGroup, demoNotification, demoServerPage, SERVER_DELAY_MS } from '@/lib/notification-center-demo';
import { CENTER_BACKDROPS, CENTER_SIDES, centerPreviewKey, type CenterBackdrop, type CenterSide } from '@/lib/notification-center-settings';
import { PreviewShell } from './preview-shell';

const STRINGS = DOCS_UI.notificationCenterPreview;

/**
 * The Preview of the notification center's page on the shared shell: the Preview keeps its own
 * list of notifications, as an app does, and three buttons change it (one as a socket would send
 * it, a group of three, a page from a simulated server). The bell counts the unread ones; the
 * panel's callbacks take notifications out of the list or mark them read. The controls set the
 * panel's side and backdrop, and the code under them follows. The theme is the site's.
 */
export function NotificationCenterPreviewStage({ codes }: { codes: CodeTable }) {
  const center = useNotificationCenter();
  const toaster = usePageNotifications();
  const { resolved } = useTheme();
  const [notifications, setNotifications] = useState<readonly NotificationItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [side, setSide] = useState<CenterSide>('right');
  const [backdrop, setBackdrop] = useState<CenterBackdrop>('blur');
  const next = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const add = (items: readonly NotificationItem[]) => setNotifications((list) => [...items, ...list]);
  const remove = (ids: readonly string[]) => setNotifications((list) => list.filter((item) => !ids.includes(item.id)));
  const markRead = (ids: readonly string[]) =>
    setNotifications((list) => list.map((item) => (ids.includes(item.id) && item.read === false ? { ...item, read: true } : item)));
  const load = () => {
    setLoading(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      add(demoServerPage(++next.current));
      setLoading(false);
    }, SERVER_DELAY_MS);
  };
  const unread = notifications.filter((item) => item.read === false).length;
  const trigger = (label: string, name: string, onClick: () => void, disabled = false) => (
    <button type="button" className="docs-demo-trigger" data-preview={name} disabled={disabled} onClick={onClick}>
      {label}
    </button>
  );

  return (
    <PreviewShell
      className="docs-center-preview"
      stage={
        <>
          <NotificationCenterButton center={center} count={unread} />
          <div className="docs-center-triggers">
            {trigger(STRINGS.sendOne, 'one', () => add([demoNotification(++next.current)]))}
            {trigger(STRINGS.sendGroup, 'group', () => add(demoGroup(++next.current)))}
            {trigger(loading ? STRINGS.loading : STRINGS.fromServer, 'server', load, loading)}
          </div>
          <NotificationCenter
            center={center}
            notifications={notifications}
            onDismiss={(id) => remove([id])}
            onClear={remove}
            onRead={markRead}
            onAction={() => toaster?.show({ title: 'Reminder set for 3:45 pm', kind: 'success' })}
            side={side}
            backdrop={backdrop}
            theme={resolved}
          />
        </>
      }
      settings={STRINGS.settings}
      controls={
        <>
          <Segmented legend={STRINGS.side} options={CENTER_SIDES} value={side} onChange={setSide} />
          <Segmented legend={STRINGS.backdrop} options={CENTER_BACKDROPS} value={backdrop} onChange={setBackdrop} />
        </>
      }
      codeTitle={STRINGS.codeTitle}
      code={tableCode(codes, centerPreviewKey({ side, backdrop }))}
    />
  );
}
