"use client";

import { useState } from "react";
import {
  NotificationCenter,
  NotificationCenterButton,
  useNotificationCenter,
  type NotificationItem,
} from "@/components/ui/notification-center";

const MINUTE = 60_000;

function unreadNews(now: number): NotificationItem[] {
  return [
    { id: "news-3", title: "Fog this morning", description: "It lifts by 10.", time: now - MINUTE, read: false },
    { id: "news-2", title: "Pollen count high", description: "Birch, mostly.", kind: "warning", time: now - 20 * MINUTE, read: false },
    { id: "news-1", title: "New station online", description: "Readings every minute.", kind: "success", time: now - 4 * 60 * MINUTE },
  ];
}

export function ReadState({ theme }: { theme: "light" | "dark" }) {
  const center = useNotificationCenter();
  const [notifications, setNotifications] = useState(() => unreadNews(Date.now()));
  // The badge is your count: here, what is still `read: false`.
  const unread = notifications.filter((item) => item.read === false).length;
  // Called with the unread ids the panel showed: your PATCH request goes out here.
  const markRead = (ids: readonly string[]) =>
    setNotifications((list) => list.map((item) => (ids.includes(item.id) ? { ...item, read: true } : item)));
  return (
    <div className="flex flex-wrap items-center justify-center gap-2 text-sm">
      <NotificationCenterButton center={center} count={unread} />
      <span className="tabular-nums">{unread} unread</span>
      <button type="button" className="rounded-md border px-3 py-1.5" onClick={() => setNotifications(unreadNews(Date.now()))}>
        Mark unread again
      </button>
      <NotificationCenter center={center} notifications={notifications} onRead={markRead} theme={theme} />
    </div>
  );
}
