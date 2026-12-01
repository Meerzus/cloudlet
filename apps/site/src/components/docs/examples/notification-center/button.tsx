"use client";

import { createCloudlet } from "@cloudlet/toast";
import { createNotificationCenter, useNotificationCenter, type NotificationCenterController } from "@cloudlet/toast/center";
import { useEffect, useState, type ReactNode } from "react";
import { NotificationCenter } from "@/components/ui/notification-center";

type Center = NotificationCenterController<ReactNode>;

function Inbox({ center }: { center: Center }) {
  const { unseen, triggerProps } = useNotificationCenter(center);
  return (
    <button
      type="button"
      {...triggerProps}
      aria-label={unseen > 0 ? `Inbox, ${unseen} new` : "Inbox"}
      className="inline-flex items-center gap-2 rounded-md border px-3 py-1.5"
    >
      Inbox
      {unseen > 0 && (
        <span aria-hidden="true" className="rounded-full bg-foreground px-1.5 text-xs tabular-nums text-background">
          {unseen}
        </span>
      )}
    </button>
  );
}

export function OwnButton({ theme }: { theme: "light" | "dark" }) {
  const [center, setCenter] = useState<Center | null>(null);
  useEffect(() => {
    // Not another button of the page center: this inbox has a controller and a center of its own.
    const controller = createCloudlet();
    setCenter(createNotificationCenter(controller));
    return () => controller.dispose();
  }, []);
  const send = () =>
    center?.add({ title: "A cloud passed overhead", description: { kind: "text", text: "It left a little shade." } });
  return (
    <div className="flex flex-wrap justify-center gap-2 text-sm">
      {center ? (
        <Inbox center={center} />
      ) : (
        <button type="button" disabled aria-label="Inbox" aria-expanded={false} aria-haspopup="dialog" className="rounded-md border px-3 py-1.5">
          Inbox
        </button>
      )}
      <button type="button" className="rounded-md border px-3 py-1.5" disabled={!center} onClick={send}>
        Send to the inbox
      </button>
      <NotificationCenter center={center} theme={theme} />
    </div>
  );
}
