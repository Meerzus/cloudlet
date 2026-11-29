"use client";

import { useRef, useState } from "react";
import { Onboarding, type OnboardingStep } from "@/components/ui/onboarding/onboarding";

export function CenteredSteps() {
  const [open, setOpen] = useState(false);
  const [finish, setFinish] = useState("");
  const chart = useRef<HTMLDivElement>(null);
  const steps: OnboardingStep[] = [
    { id: "intro", title: "What is new", body: "A step without a target stands in the centre of the screen." },
    { id: "chart", target: chart, title: "Weekly chart", body: "Steps with a target point at it.", placement: "bottom" },
    { id: "outro", title: "That is all", body: "Done finishes the tour." },
  ];
  return (
    <div className="grid justify-items-center gap-3 text-sm">
      <div ref={chart} className="flex h-16 items-end gap-1.5 rounded-lg border p-2" aria-label="Weekly chart" role="img">
        {[40, 65, 30, 80, 55, 90, 70].map((height, day) => (
          <span key={day} className="w-3 rounded-sm bg-foreground/70" style={{ height: `${height}%` }} />
        ))}
      </div>
      <button type="button" className="rounded-md border px-3 py-1.5" onClick={() => setOpen(true)}>
        Start tour
      </button>
      <output className="text-muted-foreground">{finish}</output>
      <Onboarding steps={steps} open={open} onOpenChange={setOpen} onFinish={({ reason, step }) => setFinish(`${reason} at ${step}`)} />
    </div>
  );
}
