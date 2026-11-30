'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { createCloudlet, type ReactCloudletController } from '@cloudlet/toast';
import { createNotificationCenter, type NotificationCenterController } from '@cloudlet/toast/center';
import { Toaster } from '@/components/ui/toaster';
import { NotificationCenter, NotificationCenterButton } from '@/components/ui/notification-center';

interface Owner {
  readonly controller: ReactCloudletController;
  readonly center: NotificationCenterController<ReactNode>;
}

export function NotificationCenterDemo() {
  // null on the server and in the first client render: the bell renders disabled, the panel waits.
  const [owner, setOwner] = useState<Owner | null>(null);
  useEffect(() => {
    const controller = createCloudlet();
    // Right after the controller: notifications admitted before never reach the center.
    const center = createNotificationCenter(controller);
    setOwner({ controller, center });
    return () => { controller.dispose(); };
  }, []);
  const center = owner?.center ?? null;
  return <section>
    <Toaster controller={owner?.controller ?? null} theme="light">
      <NotificationCenterButton center={center} />
      <button type="button" disabled={!owner} onClick={() => { owner?.controller.show({ title: 'Export ready', description: { kind: 'text', text: 'Your report is ready to download.' } }); }}>Show a toast with a description</button>
      <button type="button" disabled={!center} onClick={() => { center?.add({ id: 'invoice-42', title: 'Invoice paid', description: { kind: 'text', text: 'Your server kept this one.' } }); }}>Add from your backend</button>
    </Toaster>
    <NotificationCenter center={center} theme="light" />
  </section>;
}
