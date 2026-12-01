'use client';

import { useState } from 'react';
import { NotificationCenter, NotificationCenterButton, useNotificationCenter, type NotificationItem } from '@/components/ui/notification-center';

/** What the app's server would send: here a button stands in for a WebSocket message. */
const invoice = (): NotificationItem => ({ id: 'invoice-42', title: 'Invoice paid', description: 'Your server sent this one.', time: Date.now(), read: false });

export function NotificationCenterDemo() {
  const center = useNotificationCenter();
  // The app's own list: the center shows it and asks the app to change it.
  const [items, setItems] = useState<NotificationItem[]>([]);
  const unread = items.filter((item) => item.read === false).length;
  return <section>
    <NotificationCenterButton center={center} count={unread} />
    <button type="button" onClick={() => setItems((list) => list.some((item) => item.id === 'invoice-42') ? list : [invoice(), ...list])}>Receive a notification</button>
    <NotificationCenter
      center={center}
      notifications={items}
      theme="light"
      onDismiss={(id) => setItems((list) => list.filter((item) => item.id !== id))}
      onClear={(ids) => setItems((list) => list.filter((item) => !ids.includes(item.id)))}
      onRead={(ids) => setItems((list) => list.map((item) => (ids.includes(item.id) ? { ...item, read: true } : item)))}
    />
  </section>;
}
