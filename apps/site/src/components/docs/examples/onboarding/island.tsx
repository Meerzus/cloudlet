"use client";

import { useRef, useState } from "react";
import { useOptionalCloudlet } from "@cloudlet/toast";
import { OnboardingIsland, type OnboardingStep } from "@/components/ui/onboarding-island/onboarding-island";

export function IslandTour() {
  // The tour takes the controller of the nearest CloudletProvider: here, the Toaster of this page.
  const cloudlet = useOptionalCloudlet();
  const [open, setOpen] = useState(false);
  const [likes, setLikes] = useState(0);
  const like = useRef<HTMLButtonElement>(null);
  const send = useRef<HTMLButtonElement>(null);
  const steps: OnboardingStep[] = [
    { id: "like", target: like, title: "Like it", body: "The page stays bright: press Like, or scroll, while the tour is open." },
    { id: "send", target: send, title: "Send a notification", body: "It waits in the stack while the tour holds the Island." },
    { id: "done", title: "All set", body: "Done gives the Island back, and the notification opens." },
  ];
  return (
    <div className="grid justify-items-center gap-3">
      <div className="flex items-center gap-2 rounded-lg border p-1.5 text-sm">
        <button ref={like} type="button" className="rounded-md px-2.5 py-1 hover:bg-muted" onClick={() => setLikes((n) => n + 1)}>
          Like · {likes}
        </button>
        <button
          ref={send}
          type="button"
          className="rounded-md border px-2.5 py-1"
          disabled={!cloudlet}
          // Lives longer than the tour: a notification with a timer could run out in the stack first.
          onClick={() => cloudlet?.show({ title: "Sent during the tour", duration: null })}
        >
          Send a notification
        </button>
      </div>
      <button type="button" className="rounded-md border px-3 py-1.5 text-sm" disabled={!cloudlet} onClick={() => setOpen(true)}>
        Start tour
      </button>
      <OnboardingIsland steps={steps} open={open} onOpenChange={setOpen} labels={{ tour: "Island tour" }} />
    </div>
  );
}
