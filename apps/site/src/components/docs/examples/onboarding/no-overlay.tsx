"use client";

import { useRef, useState } from "react";
import { Onboarding, type OnboardingStep } from "@/components/ui/onboarding/onboarding";

export function RingTour() {
  const [open, setOpen] = useState(false);
  const [presses, setPresses] = useState(0);
  const format = useRef<HTMLDivElement>(null);
  const share = useRef<HTMLButtonElement>(null);
  const steps: OnboardingStep[] = [
    { id: "format", target: format, title: "Format", body: "The page stays bright and every button keeps working." },
    { id: "share", target: share, title: "Share", body: "Press it while the tour is open." },
  ];
  return (
    <div className="grid justify-items-center gap-3">
      <div className="flex items-center gap-2 rounded-lg border p-1.5 text-sm">
        <div ref={format} className="flex gap-1">
          <button type="button" className="rounded-md px-2.5 py-1 font-bold hover:bg-muted" onClick={() => setPresses((n) => n + 1)}>B</button>
          <button type="button" className="rounded-md px-2.5 py-1 italic hover:bg-muted" onClick={() => setPresses((n) => n + 1)}>I</button>
        </div>
        <button ref={share} type="button" className="rounded-md border px-2.5 py-1" onClick={() => setPresses((n) => n + 1)}>Share</button>
      </div>
      <button type="button" className="rounded-md border px-3 py-1.5 text-sm" onClick={() => setOpen(true)}>Start tour</button>
      <output className="text-sm text-muted-foreground">Presses: {presses}</output>
      <Onboarding steps={steps} open={open} onOpenChange={setOpen} overlay="none" />
    </div>
  );
}
