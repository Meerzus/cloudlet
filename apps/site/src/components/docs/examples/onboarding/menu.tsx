"use client";

import { useRef, useState } from "react";
import { Onboarding, type OnboardingStep } from "@/components/ui/onboarding/onboarding";

export function MenuTour() {
  const [open, setOpen] = useState(false);
  const [menu, setMenu] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const exportItem = useRef<HTMLButtonElement>(null);
  const steps: OnboardingStep[] = [
    {
      id: "file",
      target: trigger,
      title: "The File menu",
      body: "Press File to open it.",
      advanceOn: "click",
      // Back from the next step closes the menu again.
      before: () => setMenu(false),
    },
    {
      id: "export",
      target: exportItem,
      title: "Export",
      body: "Saves the project as a file.",
      placement: "right",
      // However the tour gets here, the menu is open; the step waits until the item is on the page.
      before: () => setMenu(true),
    },
  ];
  const close = (next: boolean) => {
    setOpen(next);
    if (!next) setMenu(false);
  };
  return (
    <div className="grid justify-items-center gap-3 text-sm">
      <div className="relative">
        <button
          ref={trigger}
          type="button"
          aria-expanded={menu}
          aria-haspopup="menu"
          className="rounded-md border px-3 py-1.5"
          onClick={() => setMenu((value) => !value)}
        >
          File
        </button>
        {menu ? (
          <div role="menu" className="absolute left-0 top-full z-10 mt-1 grid w-36 gap-0.5 rounded-lg border bg-background p-1 shadow-md">
            <button type="button" role="menuitem" className="rounded-md px-2.5 py-1 text-left" onClick={() => setMenu(false)}>
              New
            </button>
            <button ref={exportItem} type="button" role="menuitem" className="rounded-md px-2.5 py-1 text-left" onClick={() => setMenu(false)}>
              Export
            </button>
            <button type="button" role="menuitem" className="rounded-md px-2.5 py-1 text-left" onClick={() => setMenu(false)}>
              Close
            </button>
          </div>
        ) : null}
      </div>
      <button type="button" className="mt-28 rounded-md border px-3 py-1.5" onClick={() => setOpen(true)}>
        Start tour
      </button>
      <Onboarding steps={steps} open={open} onOpenChange={close} />
    </div>
  );
}
