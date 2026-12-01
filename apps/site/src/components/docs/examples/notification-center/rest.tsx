"use client";

import { useCallback, useEffect, useState } from "react";
import {
  NotificationCenter,
  NotificationCenterButton,
  useNotificationCenter,
  type NotificationItem,
} from "@/components/ui/notification-center";

const MINUTE = 60_000;

/** Stands in for `fetch("/api/notifications")`: your server answers with its list a moment later. */
function fetchNotifications(): Promise<NotificationItem[]> {
  const now = Date.now();
  return new Promise((resolve) =>
    setTimeout(
      () =>
        resolve([
          { id: "forecast-3", title: "Rain on the way", description: "Showers reach the coast around 4 pm.", kind: "info", time: now - 5 * MINUTE, read: false },
          { id: "forecast-2", title: "Storm warning lifted", description: "The front moved out to sea.", kind: "success", time: now - 2 * 60 * MINUTE },
          { id: "forecast-1", title: "Weekly outlook", description: "Mostly sunny, a cloud or two.", time: now - 3 * 24 * 60 * MINUTE },
        ]),
      600,
    ),
  );
}

export function RestInbox({ theme }: { theme: "light" | "dark" }) {
  const center = useNotificationCenter();
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [loading, setLoading] = useState(false);
  const load = useCallback(async () => {
    setLoading(true);
    setNotifications(await fetchNotifications());
    setLoading(false);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  // Optimistic: the list changes at once, and your DELETE request goes out next to it.
  const remove = (ids: readonly string[]) => setNotifications((list) => list.filter((item) => !ids.includes(item.id)));
  const markRead = (ids: readonly string[]) =>
    setNotifications((list) => list.map((item) => (ids.includes(item.id) ? { ...item, read: true } : item)));
  return (
    <div className="flex flex-wrap items-center justify-center gap-2 text-sm">
      <NotificationCenterButton center={center} count={notifications.filter((item) => item.read === false).length} />
      <button type="button" className="rounded-md border px-3 py-1.5" disabled={loading} onClick={() => void load()}>
        {loading ? "Loading…" : "Load again"}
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
