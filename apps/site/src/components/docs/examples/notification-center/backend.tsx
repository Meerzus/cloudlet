"use client";

import type { NotificationCenterController } from "@cloudlet/toast/center";
import { useState, type ReactNode } from "react";

type Props = { center: NotificationCenterController<ReactNode> };

// What your server would answer: stable ids and the time each notification happened.
const MINUTE = 60_000;
const FROM_SERVER = [
  { id: "weather-1042", title: "Fog lifted over the harbour", body: "Visibility is back to 10 km.", minutesAgo: 95 },
  { id: "weather-1043", title: "Wind picked up", body: "Gusts of 40 km/h along the ridge.", minutesAgo: 40 },
];

export function FromYourBackend({ center }: Props) {
  const [result, setResult] = useState("");
  const load = () => {
    const now = Date.now();
    const added = FROM_SERVER.filter((notification) => {
      const answer = center.add({
        id: notification.id,
        title: notification.title,
        description: { kind: "text", text: notification.body },
        time: now - notification.minutesAgo * MINUTE,
      });
      return answer.status === "created";
    }).length;
    setResult(added > 0 ? `Added ${added}, no toast` : "Already in the center: id-conflict");
  };
  return (
    <div className="grid justify-items-center gap-3 text-sm">
      <div className="flex flex-wrap justify-center gap-2">
        <button type="button" className="rounded-md border px-3 py-1.5" onClick={load}>
          Load from the server
        </button>
        <button type="button" className="rounded-md border px-3 py-1.5" onClick={() => center.open()}>
          Open the center
        </button>
      </div>
      <output aria-live="polite" className="min-h-4 font-mono text-xs text-muted-foreground">
        {result}
      </output>
    </div>
  );
}
