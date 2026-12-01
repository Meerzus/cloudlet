'use client';

import { createContext, useContext, useEffect, useMemo, useRef, type ReactNode } from 'react';
import { PickerColorProvider, usePickerColor } from '@/components/picker/picker-color';
import { usePageNotifications } from '@/components/site/notifications';
import { formatColor, parseColor } from '@/components/ui/color-picker/color';
import { createColorReport, type ColorChangeKind } from '@/lib/color-report';

const NoteContext = createContext<((kind: ColorChangeKind) => void) | null>(null);

/** The page's Island answers a change of the visitor's once it has settled; loading and scrolling say nothing. */
function Reports({ children }: { children: ReactNode }) {
  const controller = usePageNotifications();
  const { hex, paletteHex } = usePickerColor();
  const latest = useRef({ controller, hex, count: paletteHex.length });
  useEffect(() => {
    latest.current = { controller, hex, count: paletteHex.length };
  });
  const report = useMemo(() => createColorReport({ controller: () => latest.current.controller, read: () => latest.current }), []);
  useEffect(() => () => report.cancel(), [report]);
  return <NoteContext.Provider value={report.note}>{children}</NoteContext.Provider>;
}

/**
 * One color for the whole kit's landing ("change one color and the whole kit answers"): the hero's
 * picker and palette and the chapter's comparisons read and set the same state, both paints show it,
 * and one notification in the Island reports the visitor's changes, updated in place while it is on
 * screen. Each visit starts with a random curated color, picked by the page's start script before
 * it paints (StartColorScript); the address is never written (`page={false}`), and `?c=` still sets
 * the start (the audits).
 */
export function KitColor({ children }: { children: ReactNode }) {
  return (
    <PickerColorProvider page={false}>
      <Reports>{children}</Reports>
    </PickerColorProvider>
  );
}

/** Notes a change the visitor made (the page color or the palette): the Island reports it once it settles. */
export function useColorNote(): (kind: ColorChangeKind) => void {
  const note = useContext(NoteContext);
  if (!note) throw new Error('useColorNote needs KitColor');
  return note;
}

/** Any color the controls emit as `#rrggbb`, alpha dropped; null when it does not parse. */
export const hexOf = (value: string) => {
  const rgba = parseColor(value);
  return rgba ? formatColor({ ...rgba, a: 1 }, 'hex') : null;
};

/**
 * The page color and palette as the kit's controls set them: a new color or palette repaints out of
 * `from` and is reported; the same one again (a format switch, an unchanged row) is not reported.
 */
export function useNotedColor() {
  const { hex, paletteHex, pick, setPalette } = usePickerColor();
  const note = useColorNote();
  return {
    pick(next: string, from?: Element | null, bleed?: boolean) {
      const changed = hexOf(next) !== hex;
      pick(next, from ?? undefined, bleed);
      if (changed) note('accent');
    },
    setPalette(colors: readonly string[], from?: Element | null, bleed?: boolean) {
      const changed = colors.map((color) => hexOf(color) ?? '').join() !== paletteHex.join();
      setPalette(colors, from ?? undefined, bleed);
      if (changed) note('palette');
    },
  };
}
