"use client";

import { useEffect, useRef, useState } from "react";
import { OnboardingChecklist } from "@/components/ui/onboarding/checklist";
import type { OnboardingStep } from "@/components/ui/onboarding/onboarding";

const KEY = "docs-get-started";

function readRecord() {
  try {
    return localStorage.getItem(KEY) ?? "no record";
  } catch {
    return "no storage";
  }
}

export function Checklist() {
  const project = useRef<HTMLButtonElement>(null);
  const invite = useRef<HTMLButtonElement>(null);
  const theme = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [mount, setMount] = useState(0);
  const [record, setRecord] = useState("");
  const [projects, setProjects] = useState(0);
  // The checklist writes its record after it renders the change.
  const refresh = () => setTimeout(() => setRecord(readRecord()), 0);
  useEffect(() => setRecord(readRecord()), []);
  const steps: OnboardingStep[] = [
    { id: "project", target: project, task: "Create a project", title: "New project", body: "Press New project." },
    { id: "invite", target: invite, task: "Invite a teammate", title: "Invite", body: "Press Invite." },
    { id: "theme", target: theme, task: "Pick a theme", title: "Theme", body: "Press Theme." },
    { id: "shortcuts", task: "Learn the shortcuts", title: "Shortcuts", body: "Press ? anywhere to see them." },
  ];
  const reset = () => {
    try {
      localStorage.removeItem(KEY);
    } catch {}
    setOpen(false);
    setMount((n) => n + 1);
    setRecord(readRecord());
  };
  return (
    <div className="grid justify-items-center gap-3 text-sm">
      <div className="flex flex-wrap justify-center gap-2">
        <button ref={project} type="button" className="rounded-md border px-3 py-1.5" onClick={() => setProjects((n) => n + 1)}>
          New project{projects > 0 ? ` (${projects})` : ""}
        </button>
        <button ref={invite} type="button" className="rounded-md border px-3 py-1.5">Invite</button>
        <button ref={theme} type="button" className="rounded-md border px-3 py-1.5">Theme</button>
      </div>
      <div className="flex flex-wrap justify-center gap-2">
        <button type="button" className="rounded-md border px-3 py-1.5" onClick={() => setOpen(true)}>
          Get started
        </button>
        <button type="button" className="rounded-md border px-3 py-1.5" onClick={reset}>
          Reset
        </button>
      </div>
      <OnboardingChecklist
        key={mount}
        steps={steps}
        open={open}
        onOpenChange={setOpen}
        // Opened by a press on Get started: the list shows at once.
        defaultExpanded
        onDoneChange={refresh}
        onFinish={refresh}
        storageKey={KEY}
        // On a phone the Toaster of these docs shows its notifications across the bottom: lift the checklist above them.
        className="max-sm:bottom-[calc(6.5rem+env(safe-area-inset-bottom,0px))]!"
      />
      <output className="max-w-full break-all text-center font-mono text-xs text-muted-foreground">{record}</output>
    </div>
  );
}
