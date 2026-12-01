"use client";

import { useState } from "react";
import {
  NotificationCenter,
  NotificationCenterButton,
  useNotificationCenter,
  type NotificationItem,
} from "@/components/ui/notification-center";

const MINUTE = 60_000;

function journal(now: number): NotificationItem[] {
  return [
    { id: "deploy-3", title: "Deploy finished", description: "production · build 483 is live", kind: "success", group: "Deploys", time: now - MINUTE },
    { id: "deploy-2", title: "Health checks passed", description: "12 of 12 instances", kind: "success", group: "Deploys", time: now - 2 * MINUTE },
    { id: "deploy-1", title: "Deploy started", description: "production · build 483", kind: "info", group: "Deploys", time: now - 3 * MINUTE },
    { id: "invoice", title: "Invoice paid", description: "November · 3 seats", time: now - 40 * MINUTE },
    { id: "mail-2", title: "Anna replied", description: "See you at 7.", group: "Mail", time: now - 90 * MINUTE },
    { id: "mail-1", title: "Mark mentioned you", description: "in the launch checklist", group: "Mail", time: now - 120 * MINUTE },
  ];
}

export function GroupedJournal({ theme }: { theme: "light" | "dark" }) {
  const center = useNotificationCenter();
  const [notifications, setNotifications] = useState(() => journal(Date.now()));
  const deploy = () =>
    setNotifications((list) => [
      { id: `deploy-${Date.now()}`, title: "Rollback ready", description: "build 482 can go back live", kind: "warning", group: "Deploys", time: Date.now() },
      ...list,
    ]);
  // Clear on a group and Clear all pass the ids they clear.
  const remove = (ids: readonly string[]) => setNotifications((list) => list.filter((item) => !ids.includes(item.id)));
  return (
    <div className="flex flex-wrap items-center justify-center gap-2 text-sm">
      <NotificationCenterButton center={center} />
      <button type="button" className="rounded-md border px-3 py-1.5" onClick={deploy}>
        Add a deploy
      </button>
      <button type="button" className="rounded-md border px-3 py-1.5" onClick={() => setNotifications(journal(Date.now()))}>
        Reset
      </button>
      <NotificationCenter center={center} notifications={notifications} onDismiss={(id) => remove([id])} onClear={remove} theme={theme} />
    </div>
  );
}
