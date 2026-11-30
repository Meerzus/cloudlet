'use client';

import { useState } from 'react';
import { useNotificationCenterSettings, usePageNotificationCenter, usePageNotifications } from '@/components/site/notifications';
import { Segmented } from '@/components/site/segmented';
import { NotificationCenterButton } from '@/components/ui/notification-center';
import { tableCode, type CodeTable } from '@/lib/code-table';
import { DOCS_UI } from '@/lib/docs-ui-strings';
import { sendFromBackend, sendGroup, sendNotification } from '@/lib/notification-center-demo';
import { CENTER_BACKDROPS, CENTER_SIDES, centerPreviewKey, type CenterBackdrop, type CenterSide } from '@/lib/notification-center-settings';
import { PreviewShell } from './preview-shell';

const STRINGS = DOCS_UI.notificationCenterPreview;

/**
 * The Preview of the notification center's page on the shared shell: the bell that opens the
 * page's own center over the whole page, three ways to send to it, and the controls of the panel's
 * side and backdrop, which the page's panel takes (`useNotificationCenterSettings`) and the code
 * under them follows. Leaving the page puts them back. The theme is the site's.
 */
export function NotificationCenterPreviewStage({ codes }: { codes: CodeTable }) {
  const controller = usePageNotifications();
  const center = usePageNotificationCenter();
  const [side, setSide] = useState<CenterSide>('right');
  const [backdrop, setBackdrop] = useState<CenterBackdrop>('blur');
  useNotificationCenterSettings({ side, backdrop });
  // Disabled until the page's controller and its center exist (server render, before mount).
  const ready = controller && center ? { controller, center } : null;
  const trigger = (label: string, name: string, send: (page: NonNullable<typeof ready>) => void) => (
    <button
      type="button"
      className="docs-demo-trigger"
      data-preview={name}
      disabled={!ready}
      onClick={() => {
        if (ready) send(ready);
      }}
    >
      {label}
    </button>
  );

  return (
    <PreviewShell
      className="docs-center-preview"
      stage={
        <>
          <NotificationCenterButton center={center} />
          <div className="docs-center-triggers">
            {trigger(STRINGS.sendOne, 'one', (page) => sendNotification(page.controller))}
            {trigger(STRINGS.sendGroup, 'group', (page) => sendGroup(page.controller))}
            {trigger(STRINGS.fromBackend, 'backend', (page) => sendFromBackend(page.center))}
          </div>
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
