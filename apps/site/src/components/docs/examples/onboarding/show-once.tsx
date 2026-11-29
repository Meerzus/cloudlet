"use client";

import { useRef, useState } from "react";
import { Onboarding, type OnboardingStep } from "@/components/ui/onboarding/onboarding";

const KEY = "docs-welcome-tour";

function readRecord() {
  try {
    return localStorage.getItem(KEY) ?? "no record";
  } catch {
    return "no storage";
  }
}

function WelcomeTour({ onChange }: { onChange: () => void }) {
  const help = useRef<HTMLButtonElement>(null);
  const steps: OnboardingStep[] = [
    { id: "welcome", title: "Welcome", body: "This tour opens by itself once." },
    { id: "help", target: help, title: "Help", body: "Finish or skip it, then load the page again." },
  ];
  return (
    <>
      <button ref={help} type="button" className="rounded-md border px-3 py-1.5">Help</button>
      <Onboarding steps={steps} defaultOpen storageKey={KEY} onOpenChange={onChange} />
    </>
  );
}

export function ShowOnce() {
  const [visit, setVisit] = useState(0);
  const [record, setRecord] = useState("");
  const reset = () => {
    try {
      localStorage.removeItem(KEY);
    } catch {}
    setRecord(readRecord());
  };
  return (
    <div className="grid justify-items-center gap-3 text-sm">
      <div className="flex flex-wrap justify-center gap-2">
        <button
          type="button"
          className="rounded-md border px-3 py-1.5"
          onClick={() => {
            setVisit((n) => n + 1);
            setRecord(readRecord());
          }}
        >
          Load the page
        </button>
        <button type="button" className="rounded-md border px-3 py-1.5" onClick={reset}>
          Reset
        </button>
      </div>
      {visit > 0 ? <WelcomeTour key={visit} onChange={() => setRecord(readRecord())} /> : null}
      <output className="max-w-full break-all text-center font-mono text-xs text-muted-foreground">{record}</output>
    </div>
  );
}
