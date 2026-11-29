"use client";

import { useEffect, useRef, useState } from "react";
import { Onboarding, type OnboardingStep } from "@/components/ui/onboarding/onboarding";

const KEY = "docs-remind-tour";
const HOUR = 60 * 60 * 1000;
const EVERY = 6 * HOUR;
const FOR = 7 * 24 * HOUR;
const TIMES = ["firstShownAt", "lastShownAt", "finishedAt", "completedAt", "dismissedAt"] as const;

type TourRecord = { [K in (typeof TIMES)[number]]?: number };

function load(): TourRecord | null | undefined {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as TourRecord) : null;
  } catch {
    return undefined;
  }
}

function inHours(ms: number) {
  const h = Math.ceil(ms / HOUR);
  return h >= 24 ? `${Math.floor(h / 24)} d ${h % 24} h` : `${h} h`;
}

/** The record and when the tour opens on its own next: `every` after the last show, within `for` of the first. */
function describe() {
  const record = load();
  if (record === undefined) return "no storage";
  if (record === null) return "Next show: on the next load\nno record";
  const now = Date.now();
  const first = record.firstShownAt ?? now;
  const next = (record.lastShownAt ?? record.finishedAt ?? first) + EVERY;
  const end = first + FOR;
  const when =
    record.dismissedAt !== undefined
      ? "No more shows: Don’t show again is checked"
      : now >= end || next >= end
        ? "No more shows: the seven days are over"
        : next <= now
          ? "Next show: on the next load"
          : `Next show: in ${inHours(next - now)}`;
  return `${when}\n${JSON.stringify(record)}`;
}

function RemindTour() {
  const help = useRef<HTMLButtonElement>(null);
  const steps: OnboardingStep[] = [
    { id: "welcome", title: "Welcome", body: "This tour comes back every six hours for a week." },
    { id: "help", target: help, title: "Help", body: "Finish it once, and the next shows offer Don’t show again." },
  ];
  return (
    <>
      <button ref={help} type="button" className="rounded-md border px-3 py-1.5">Help</button>
      <Onboarding steps={steps} defaultOpen storageKey={KEY} remind={{ every: "6h", for: "7d" }} />
    </>
  );
}

export function Remind() {
  const [visit, setVisit] = useState(0);
  const [state, setState] = useState("");
  // The tour writes its record as it shows, finishes and as the checkbox changes; read it again often.
  useEffect(() => {
    setState(describe());
    const timer = setInterval(() => setState(describe()), 500);
    return () => clearInterval(timer);
  }, []);
  // Every time in the record six hours earlier: the clock of the example goes forward.
  const forward = () => {
    const record = load();
    if (!record) return;
    const moved: { [key: string]: unknown } = { ...record };
    for (const field of TIMES) {
      const at = record[field];
      if (at !== undefined) moved[field] = at - EVERY;
    }
    try {
      localStorage.setItem(KEY, JSON.stringify(moved));
    } catch {}
    setState(describe());
  };
  const reset = () => {
    try {
      localStorage.removeItem(KEY);
    } catch {}
    setState(describe());
  };
  const [when, record] = state.split("\n");
  return (
    <div className="grid justify-items-center gap-3 text-sm">
      <div className="flex flex-wrap justify-center gap-2">
        <button type="button" className="rounded-md border px-3 py-1.5" onClick={() => setVisit((n) => n + 1)}>
          Load the page
        </button>
        <button type="button" className="rounded-md border px-3 py-1.5" onClick={forward}>
          +6 h
        </button>
        <button type="button" className="rounded-md border px-3 py-1.5" onClick={reset}>
          Reset
        </button>
      </div>
      {visit > 0 ? <RemindTour key={visit} /> : null}
      <output className="grid max-w-full justify-items-center gap-1 text-center text-xs text-muted-foreground">
        <span>{when}</span>
        <span className="max-w-full break-all font-mono">{record}</span>
      </output>
    </div>
  );
}
