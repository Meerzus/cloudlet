"use client";

import { useState } from "react";
import {
  NotificationCenter,
  NotificationCenterButton,
  useNotificationCenter,
  type NotificationItem,
} from "@/components/ui/notification-center";

const ALERT: NotificationItem = {
  id: "frost",
  title: "Frost tonight",
  description: "Cover the seedlings before 9 pm.",
  kind: "warning",
  time: Date.now(),
  actions: [{ id: "done", label: "Done" }],
};

export function ControlledCenter({ theme }: { theme: "light" | "dark" }) {
  // Your state decides: the bell, Escape, a press outside and the close button ask through onOpenChange.
  const [open, setOpen] = useState(false);
  const center = useNotificationCenter({ open, onOpenChange: setOpen });
  const [notifications, setNotifications] = useState<NotificationItem[]>([ALERT]);
  return (
    <div className="flex flex-wrap items-center justify-center gap-2 text-sm">
      <NotificationCenterButton center={center} />
      <button type="button" className="rounded-md border px-3 py-1.5" onClick={() => { setNotifications([ALERT]); setOpen(true); }}>
        Show the alert
      </button>
      <span aria-live="polite">{open ? "Open" : "Closed"}</span>
      <NotificationCenter
        center={center}
        notifications={notifications}
        onAction={() => {
          // Done closes the center from your code and takes the alert out.
          setOpen(false);
          setNotifications([]);
        }}
        theme={theme}
      />
    </div>
  );
}
