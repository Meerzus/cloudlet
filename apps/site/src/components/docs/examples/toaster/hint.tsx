"use client";

import { useState } from "react";
import { useOptionalCloudlet } from "@cloudlet/toast";
import { useIslandGuide } from "@cloudlet/toast/guide";

export function ShortcutHint() {
  const cloudlet = useOptionalCloudlet();
  const guide = useIslandGuide();
  const [result, setResult] = useState("not shown");
  const showHint = () => {
    const outcome = guide.show(
      {
        title: "Press ? for shortcuts",
        body: "Every command has one. The list opens from anywhere.",
        label: "Shortcut hint",
        actions: [
          { id: "later", label: "Later", variant: "quiet" },
          { id: "ok", label: "Got it", variant: "primary" },
        ],
        onAction: () => guide.hide(),
        onDismiss: () => guide.hide(),
      },
      // A person asked for it: focus goes to Got it.
      { focus: true },
    );
    setResult(outcome.status === "rejected" ? `rejected: ${outcome.reason}` : outcome.status);
  };
  return (
    <div className="grid justify-items-center gap-3">
      <div className="flex gap-2 text-sm">
        <button type="button" className="rounded-md border px-3 py-1.5" disabled={!cloudlet} onClick={showHint}>
          Show a hint
        </button>
        <button
          type="button"
          className="rounded-md border px-3 py-1.5"
          disabled={!cloudlet}
          onClick={() => cloudlet?.show({ title: "Waited for the hint", duration: null })}
        >
          Send a notification
        </button>
      </div>
      <output className="text-sm text-muted-foreground">
        {guide.active ? "The hint holds the Island" : `Last show: ${result}`}
      </output>
    </div>
  );
}
