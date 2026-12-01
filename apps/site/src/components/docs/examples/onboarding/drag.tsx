"use client";

import { useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { Onboarding, type OnboardingStep } from "@/components/ui/onboarding/onboarding";

const steps: OnboardingStep[] = [
  {
    id: "drag",
    // The card is drawn anew in the column it lands in: `{ id }` finds it wherever it is.
    target: { id: "docs-drag-card" },
    // The drop zone is cut out of the dimming too, and stays live.
    areas: [{ testId: "docs-drag-done" }],
    title: "Drag the card to Done",
    body: "Hold it and move it across: the cutout follows it, and the step goes on when it lands. Next works too.",
    advanceOn: { event: "card-dropped" },
  },
  { id: "landed", target: { testId: "docs-drag-done" }, title: "Done", body: "The step went on by an event of the board, dispatched when the card landed." },
];

type Column = "todo" | "done";

export function DragTour() {
  const [open, setOpen] = useState(false);
  const [column, setColumn] = useState<Column>("todo");
  const [offset, setOffset] = useState<{ x: number; y: number } | null>(null);
  const from = useRef({ x: 0, y: 0 });
  const done = useRef<HTMLDivElement>(null);

  // The drop of the board: the card moves to the column and, landing in Done, tells the tour.
  const land = (to: Column) => {
    setColumn(to);
    if (to === "done") done.current?.dispatchEvent(new CustomEvent("card-dropped", { bubbles: true }));
  };
  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    from.current = { x: event.clientX, y: event.clientY };
    setOffset({ x: 0, y: 0 });
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (offset === null) return;
    setOffset({ x: event.clientX - from.current.x, y: event.clientY - from.current.y });
  };
  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    if (offset === null) return;
    setOffset(null);
    const zone = done.current?.getBoundingClientRect();
    const over = zone !== undefined && event.clientX >= zone.left && event.clientX <= zone.right && event.clientY >= zone.top && event.clientY <= zone.bottom;
    const to: Column = over ? "done" : "todo";
    if (to !== column) land(to);
  };
  // From the keyboard, Enter or Space sends the card to the other column.
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    land(column === "todo" ? "done" : "todo");
  };

  const card = (
    <div
      id="docs-drag-card"
      role="button"
      tabIndex={0}
      aria-roledescription="draggable"
      aria-label={`Write the docs, in ${column === "todo" ? "To do" : "Done"}. Enter moves it to the other column.`}
      className="cursor-grab touch-none select-none rounded-md border bg-background px-3 py-2 text-left shadow-sm active:cursor-grabbing"
      style={{
        transform: offset ? `translate(${offset.x}px, ${offset.y}px) rotate(2deg)` : undefined,
        transition: offset ? "none" : "transform 200ms ease-out",
        position: "relative",
        zIndex: offset ? 1 : undefined,
      }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={() => setOffset(null)}
      onKeyDown={onKeyDown}
    >
      Write the docs
    </div>
  );

  return (
    <div className="grid w-full max-w-sm justify-items-center gap-3 text-sm">
      <div className="grid w-full grid-cols-2 gap-3">
        <div className="grid min-h-28 content-start gap-2 rounded-lg border p-2">
          <span className="text-xs text-muted-foreground">To do</span>
          {column === "todo" ? card : null}
        </div>
        <div ref={done} data-testid="docs-drag-done" className="grid min-h-28 content-start gap-2 rounded-lg border border-dashed p-2">
          <span className="text-xs text-muted-foreground">Done</span>
          {column === "done" ? card : null}
        </div>
      </div>
      <div className="flex gap-2">
        <button
          type="button"
          className="rounded-md border px-3 py-1.5"
          onClick={() => {
            setColumn("todo");
            setOpen(true);
          }}
        >
          Start tour
        </button>
        <button type="button" className="rounded-md border px-3 py-1.5" onClick={() => setColumn("todo")}>
          Reset
        </button>
      </div>
      <Onboarding steps={steps} open={open} onOpenChange={setOpen} />
    </div>
  );
}
