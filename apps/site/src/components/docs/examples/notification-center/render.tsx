"use client";

import { useState } from "react";
import {
  NotificationCenter,
  NotificationCenterButton,
  useNotificationCenter,
  type NotificationItem,
} from "@/components/ui/notification-center";

type Message = { author: string; tone: string };

const MINUTE = 60_000;

function messages(now: number): NotificationItem[] {
  return [
    { id: "m-2", title: "Anna", description: "The radar shows a gap at 5. Walk then?", time: now - 2 * MINUTE, data: { author: "Anna", tone: "bg-pink-200" }, actions: [{ id: "reply", label: "Reply" }] },
    { id: "m-1", title: "Oleg", description: "Uploaded the cloud photos.", time: now - 30 * MINUTE, data: { author: "Oleg", tone: "bg-teal-200" } },
  ];
}

export function MessageCards({ theme }: { theme: "light" | "dark" }) {
  const center = useNotificationCenter();
  const [notifications, setNotifications] = useState(() => messages(Date.now()));
  const [replied, setReplied] = useState("");
  const remove = (ids: readonly string[]) => setNotifications((list) => list.filter((item) => !ids.includes(item.id)));
  return (
    <div className="flex flex-wrap items-center justify-center gap-2 text-sm">
      <NotificationCenterButton center={center} />
      <span aria-live="polite">{replied && `Replying to ${replied}`}</span>
      <NotificationCenter
        center={center}
        notifications={notifications}
        onDismiss={(id) => remove([id])}
        onClear={remove}
        onAction={(id) => {
          setReplied((notifications.find((item) => item.id === id)?.data as Message).author);
          center.setOpen(false);
        }}
        // The center keeps the card, its motion and swipe; this draws what is inside it from the default parts.
        renderNotification={(item, parts) => {
          const message = item.data as Message;
          return (
            <div className="flex items-start gap-3 py-2.5 ps-3.5">
              <span aria-hidden="true" className={`mt-1 grid size-8 shrink-0 place-items-center rounded-full text-xs font-semibold text-black ${message.tone}`}>
                {message.author[0]}
              </span>
              <div className="min-w-0 flex-1">
                {parts.title}
                {parts.description}
                {parts.actions}
              </div>
              {parts.time}
            </div>
          );
        }}
        theme={theme}
      />
    </div>
  );
}
