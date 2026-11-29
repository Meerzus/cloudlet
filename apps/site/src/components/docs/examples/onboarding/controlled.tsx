"use client";

import { useRef, useState } from "react";
import { Onboarding, type OnboardingStep } from "@/components/ui/onboarding/onboarding";

export function ControlledStep() {
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState("inbox");
  const inbox = useRef<HTMLLIElement>(null);
  const drafts = useRef<HTMLLIElement>(null);
  const sent = useRef<HTMLLIElement>(null);
  const steps: OnboardingStep[] = [
    { id: "inbox", target: inbox, title: "Inbox", body: "New mail lands here.", placement: "right" },
    { id: "drafts", target: drafts, title: "Drafts", body: "Unsent mail waits here.", placement: "right" },
    { id: "sent", target: sent, title: "Sent", body: "Everything you sent.", placement: "right" },
  ];
  const start = (id: string) => {
    setStep(id);
    setOpen(true);
  };
  return (
    <div className="grid justify-items-center gap-3 text-sm">
      <ul className="grid w-40 gap-1 rounded-lg border p-1.5">
        <li ref={inbox} className="rounded-md px-2.5 py-1">Inbox</li>
        <li ref={drafts} className="rounded-md px-2.5 py-1">Drafts</li>
        <li ref={sent} className="rounded-md px-2.5 py-1">Sent</li>
      </ul>
      <div className="flex flex-wrap justify-center gap-2">
        {steps.map((item) => (
          <button key={item.id} type="button" className="rounded-md border px-3 py-1.5" onClick={() => start(item.id)}>
            Show {item.title}
          </button>
        ))}
      </div>
      <output className="text-muted-foreground">step: {step}</output>
      <Onboarding steps={steps} open={open} onOpenChange={setOpen} step={step} onStepChange={setStep} />
    </div>
  );
}
