"use client";

import { useEffect, useState } from "react";
import {
  NotificationCenter,
  NotificationCenterButton,
  useNotificationCenter,
  type NotificationItem,
} from "@/components/ui/notification-center";

const CLOUDS = ["Cumulus", "Cirrus", "Stratus", "Nimbus"];

/** Stands in for a WebSocket: a message every two seconds until the returned function closes it. */
function connect(onMessage: (item: NotificationItem) => void) {
  let count = 0;
  const timer = setInterval(() => {
    count += 1;
    const cloud = CLOUDS[count % CLOUDS.length];
    onMessage({ id: `cloud-${Date.now()}`, title: `${cloud} overhead`, description: "Seen from the station.", time: Date.now(), read: false });
  }, 2000);
  return () => clearInterval(timer);
}

export function LiveFeed({ theme }: { theme: "light" | "dark" }) {
  const center = useNotificationCenter();
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [live, setLive] = useState(false);
  // Each message joins the list; the open panel grows it in at the top.
  useEffect(() => (live ? connect((item) => setNotifications((list) => [item, ...list])) : undefined), [live]);
  const remove = (ids: readonly string[]) => setNotifications((list) => list.filter((item) => !ids.includes(item.id)));
  const markRead = (ids: readonly string[]) =>
    setNotifications((list) => list.map((item) => (ids.includes(item.id) ? { ...item, read: true } : item)));
  return (
    <div className="flex flex-wrap items-center justify-center gap-2 text-sm">
      <NotificationCenterButton center={center} count={notifications.filter((item) => item.read === false).length} />
      <button type="button" className="rounded-md border px-3 py-1.5" aria-pressed={live} onClick={() => setLive(!live)}>
        {live ? "Disconnect" : "Connect"}
      </button>
      <NotificationCenter
        center={center}
        notifications={notifications}
        onDismiss={(id) => remove([id])}
        onClear={remove}
        onRead={markRead}
        theme={theme}
      />
    </div>
  );
}
