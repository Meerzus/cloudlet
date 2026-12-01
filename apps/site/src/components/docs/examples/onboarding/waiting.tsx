"use client";

import { useRef, useState } from "react";
import { Onboarding, type OnboardingStep, type OnboardingWait } from "@/components/ui/onboarding/onboarding";

export function WaitingTour() {
  const [open, setOpen] = useState(false);
  const [report, setReport] = useState(false);
  const [wait, setWait] = useState<OnboardingWait | null>(null);
  const upload = useRef<HTMLButtonElement>(null);
  const reportCard = useRef<HTMLDivElement>(null);
  const steps: OnboardingStep[] = [
    {
      id: "upload",
      target: upload,
      title: "Upload",
      body: "Add a file to build a report.",
      // Back to this step hides the report, so Next shows the wait again.
      before: () => setReport(false),
    },
    {
      id: "report",
      target: reportCard,
      title: "Your report",
      body: "It appears a moment after the upload.",
      // The report "loads" 1.5 s after the step becomes current; the step waits for it.
      before: ({ signal }) => {
        const timer = setTimeout(() => setReport(true), 1500);
        signal.addEventListener("abort", () => clearTimeout(timer));
      },
    },
    {
      id: "archive",
      target: "#docs-waiting-archive",
      title: "Archive",
      body: "Its target never appears: after 2 s the step shows in the centre, with Next.",
      advanceOn: "click",
      timeout: 2000,
    },
    { id: "done", title: "All set", body: "A step without a target never waits." },
  ];
  const close = (next: boolean) => {
    setOpen(next);
    if (!next) setReport(false);
  };
  return (
    <div className="grid justify-items-center gap-3 text-sm">
      <div className="flex flex-wrap items-start justify-center gap-3">
        <button ref={upload} type="button" className="rounded-md border px-3 py-1.5">
          Upload
        </button>
        <div className="grid h-16 w-40 place-items-center rounded-lg border border-dashed text-muted-foreground">
          {report ? (
            <div ref={reportCard} className="rounded-md bg-muted px-3 py-1.5 text-foreground">
              Report · 12 rows
            </div>
          ) : (
            "No report yet"
          )}
        </div>
      </div>
      <button type="button" className="rounded-md border px-3 py-1.5" onClick={() => setOpen(true)}>
        Start tour
      </button>
      <output className="text-muted-foreground">
        {wait ? `waiting for ${wait.for} of “${wait.step}”` : "not waiting"}
      </output>
      <Onboarding steps={steps} open={open} onOpenChange={close} onWaitChange={setWait} />
    </div>
  );
}
