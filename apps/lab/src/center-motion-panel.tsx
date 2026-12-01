import { useEffect, useId, useState } from 'react';
import type { ReactNode } from 'react';
import { activePreset, activeStackPreset, baselineTuning, centerOverrides, centerPresets, centerSummary, closeSpring, parseTuning, stackPresets } from './center-motion.js';
import type { CenterTuning, SpringKnob, StackTuning } from './center-motion.js';

const STORAGE_KEY = 'cloudlet-lab-center-motion';
export const centerTimeScales = [1, 0.5, 0.25, 0.1] as const;

/** The tuning and the speed survive a reload of this tab only; storage may be unavailable (private mode). */
export function useCenterTuning() {
  const [state, setState] = useState<{ tuning: CenterTuning; timeScale: number }>(() => {
    try {
      const stored = JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? 'null') as { tuning?: unknown; timeScale?: unknown } | null;
      const tuning = parseTuning(stored?.tuning ? JSON.stringify(stored.tuning) : null);
      const timeScale = centerTimeScales.find(value => value === stored?.timeScale) ?? 1;
      return { tuning: tuning ?? baselineTuning, timeScale };
    } catch { return { tuning: baselineTuning, timeScale: 1 }; }
  });
  useEffect(() => {
    try { sessionStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch { /* Storage is a convenience only. */ }
  }, [state]);
  return [state, setState] as const;
}

const fixed = (value: number) => String(Math.round(value * 1e6) / 1e6);

/**
 * "Center motion": every number of the drawer's motion as `NotificationCenter motion.overrides`,
 * the three presets side by side and the numbers in force as text. A change applies to the next
 * opening, closing or card move; nothing needs a rebuild.
 */
export function CenterMotionPanel({ tuning, timeScale, onChange }: {
  tuning: CenterTuning; timeScale: number; onChange: (next: { tuning: CenterTuning; timeScale: number }) => void;
}) {
  const id = useId();
  const preset = activePreset(tuning);
  const stackPreset = activeStackPreset(tuning);
  const set = (next: CenterTuning) => onChange({ tuning: next, timeScale });
  const setStack = (stack: StackTuning) => set({ ...tuning, stack });
  const overrides = centerOverrides(tuning);
  const derived = closeSpring(tuning);

  return <section className="center-motion" aria-labelledby={`${id}-title`} data-lab-keep-island="" data-testid="center-motion" data-preset={preset ?? 'own'} data-stack-preset={stackPreset ?? 'own'}>
    <h2 id={`${id}-title`}>Center motion</h2>
    <p className="note">Numbers → <code>NotificationCenter motion.overrides</code>. A change applies to the next opening, closing, card move or stack expanding and collapsing; one already running finishes on the old numbers. Kept in this tab.</p>
    <div className="center-motion-presets" role="group" aria-label="Presets">
      {/* A drawer preset leaves the stack's numbers as they are. */}
      {centerPresets.map(item => <button key={item.id} type="button" aria-pressed={preset === item.id} data-preset={item.id}
        onClick={() => set({ ...item.tuning, stack: tuning.stack })}><strong>{item.label}</strong><small>{item.note}</small></button>)}
    </div>
    <div className="center-motion-speed" role="group" aria-label="Center speed">
      <span>timeScale</span>{centerTimeScales.map(value => <button key={value} type="button" aria-pressed={timeScale === value}
        onClick={() => onChange({ tuning, timeScale: value })}>×{value}</button>)}
    </div>
    <div className="center-motion-grid">
      <Group title="Drawer · open" note="The position spring opening">
        <Spring value={tuning.open} base={baselineTuning.open} onChange={open => set({ ...tuning, open })} />
      </Group>
      <Group title="Drawer · close" note="Linked: opening's stiffness × factor, same mass and damping ratio">
        <label className="center-motion-check"><input type="checkbox" checked={tuning.close.linked}
          onChange={event => set({ ...tuning, close: event.target.checked
            ? { ...tuning.close, linked: true }
            // Unlinking keeps the spring as it runs, now editable.
            : { ...tuning.close, ...derived, critical: tuning.open.critical, linked: false } })} />× open</label>
        {tuning.close.linked
          ? <>
            <NumberField label="factor" unit="×" step={0.1} min={0.01} value={tuning.close.factor} base={baselineTuning.close.factor}
              onCommit={factor => set({ ...tuning, close: { ...tuning.close, factor } })} />
            <p className="center-motion-derived">→ {fixed(Math.round(derived.stiffness * 100) / 100)} / {fixed(Math.round(derived.damping * 100) / 100)} / mass {fixed(derived.mass)}</p>
          </>
          : <Spring value={tuning.close} base={baselineTuning.close} onChange={spring => set({ ...tuning, close: { ...tuning.close, ...spring } })} />}
      </Group>
      <Group title="Trail" note="Each next card behind the previous one (to the eighth); where a closed card lies">
        <NumberField label="trail" unit="%" step={1} min={0} value={Math.round(tuning.lag * 1e6) / 1e4} base={baselineTuning.lag * 100}
          onCommit={value => set({ ...tuning, lag: value / 100 })} />
        <NumberField label="travel past the column" unit="px" step={4} min={0} value={tuning.travel} base={baselineTuning.travel}
          onCommit={travel => set({ ...tuning, travel })} />
      </Group>
      <Group title="Reflow" note="The other cards moving to their new places">
        <Spring value={tuning.reflow} base={baselineTuning.reflow} onChange={reflow => set({ ...tuning, reflow })} />
      </Group>
      <Group title="Card enter" note="A card arriving in the open center (the Toaster's enter)">
        <NumberField label="duration" unit="ms" step={10} min={0} value={tuning.enter.duration} base={baselineTuning.enter.duration}
          onCommit={duration => set({ ...tuning, enter: { ...tuning.enter, duration } })} />
        <NumberField label="bounce" unit="" step={0.05} min={0} value={tuning.enter.bounce} base={baselineTuning.enter.bounce}
          onCommit={bounce => set({ ...tuning, enter: { ...tuning.enter, bounce } })} />
        <NumberField label="scale from" unit="" step={0.05} min={0} value={tuning.enter.scale} base={baselineTuning.enter.scale}
          onCommit={scale => set({ ...tuning, enter: { ...tuning.enter, scale } })} />
        <NumberField label="opacity" unit="ms" step={10} min={0} value={tuning.enter.fade} base={baselineTuning.enter.fade}
          onCommit={fade => set({ ...tuning, enter: { ...tuning.enter, fade } })} />
      </Group>
      <Group title="Card exit" note="A card cleared with its button (a swiped one flies on the reflow spring)">
        <NumberField label="duration" unit="ms" step={10} min={0} value={tuning.exit.duration} base={baselineTuning.exit.duration}
          onCommit={duration => set({ ...tuning, exit: { ...tuning.exit, duration } })} />
        <NumberField label="bounce" unit="" step={0.05} min={0} value={tuning.exit.bounce} base={baselineTuning.exit.bounce}
          onCommit={bounce => set({ ...tuning, exit: { ...tuning.exit, bounce } })} />
      </Group>
      <Group title="Time ↔ clear" note="The swap on hover and focus">
        <NumberField label="duration" unit="ms" step={10} min={0} value={tuning.swap} base={baselineTuning.swap}
          onCommit={swap => set({ ...tuning, swap })} />
        <NumberField label="blur" unit="px" step={1} min={0} value={tuning.swapBlur} base={baselineTuning.swapBlur}
          onCommit={swapBlur => set({ ...tuning, swapBlur })} />
      </Group>
      <Group title="Reduced motion" note="Opacity only, opening, closing and the list">
        <NumberField label="fade" unit="ms" step={10} min={0} value={tuning.reduced} base={baselineTuning.reduced}
          onCommit={reduced => set({ ...tuning, reduced })} />
      </Group>
    </div>
    <h3 id={`${id}-stack`}>Stack</h3>
    <p className="note">A group's stack: <code>motion.overrides.stack</code>. A change applies to the next expanding or collapsing; the presets here leave the drawer as it is.</p>
    <div className="center-motion-presets" role="group" aria-labelledby={`${id}-stack`} data-testid="center-stack-presets">
      {stackPresets.map(item => <button key={item.id} type="button" aria-pressed={stackPreset === item.id} data-stack-preset={item.id}
        onClick={() => setStack(item.stack)}><strong>{item.label}</strong><small>{item.note}</small></button>)}
    </div>
    <div className="center-motion-grid center-motion-stack">
      <Group title="Stack · expand" note="Each card of the group from its place in the stack to its place in the list">
        <Spring value={tuning.stack.expand} base={baselineTuning.stack.expand} onChange={expand => setStack({ ...tuning.stack, expand })} />
      </Group>
      <Group title="Stack · collapse" note="Each card back from the list to the stack">
        <Spring value={tuning.stack.collapse} base={baselineTuning.stack.collapse} onChange={collapse => setStack({ ...tuning.stack, collapse })} />
      </Group>
      <Group title="Deck" note="Each edge under the top card, against the one above it">
        <NumberField label="step down" unit="px" step={1} min={0} value={tuning.stack.step} base={baselineTuning.stack.step}
          onCommit={step => setStack({ ...tuning.stack, step })} />
        <NumberField label="narrower" unit="%" step={1} min={0} value={Math.round(tuning.stack.shrink * 1e6) / 1e4} base={baselineTuning.stack.shrink * 100}
          onCommit={value => setStack({ ...tuning.stack, shrink: value / 100 })} />
      </Group>
      <Group title="Reveal" note="An edge's content, the heading row and the button under the stack: opacity with a blur">
        <NumberField label="duration" unit="ms" step={10} min={0} value={tuning.stack.reveal} base={baselineTuning.stack.reveal}
          onCommit={reveal => setStack({ ...tuning.stack, reveal })} />
        <NumberField label="blur" unit="px" step={1} min={0} value={tuning.stack.blur} base={baselineTuning.stack.blur}
          onCommit={blur => setStack({ ...tuning.stack, blur })} />
      </Group>
      <Group title="Cascade" note="Each next card starts once the group's first card has covered this share more of its way; 0 moves them together">
        <NumberField label="cascade" unit="% per card" step={1} min={0} value={Math.round(tuning.stack.cascade * 1e6) / 1e4} base={baselineTuning.stack.cascade * 100}
          onCommit={value => setStack({ ...tuning.stack, cascade: value / 100 })} />
      </Group>
    </div>
    <h3 id={`${id}-numbers`}>Numbers in force</h3>
    <output className="center-motion-summary" aria-labelledby={`${id}-numbers`} data-testid="center-motion-summary">{centerSummary(tuning, timeScale)}</output>
    <details className="center-motion-json">
      <summary>motion prop{Object.keys(overrides).length ? ` · ${Object.keys(overrides).length} changed` : ' · baseline'}</summary>
      <pre data-testid="center-motion-json">{JSON.stringify({ timeScale, overrides }, null, 2)}</pre>
    </details>
  </section>;
}

function Group({ title, note, children }: { title: string; note: string; children: ReactNode }) {
  return <fieldset className="center-motion-group"><legend>{title}</legend><p className="note">{note}</p>{children}</fieldset>;
}

/** Stiffness, mass and either damping or "critical", which derives it. */
function Spring({ value, base, onChange }: { value: SpringKnob; base: SpringKnob; onChange: (next: SpringKnob) => void }) {
  const damping = value.critical ? 2 * Math.sqrt(value.stiffness * value.mass) : value.damping;
  return <>
    <NumberField label="stiffness" unit="" step={10} min={1} value={value.stiffness} base={base.stiffness} onCommit={stiffness => onChange({ ...value, stiffness })} />
    <label className="center-motion-check"><input type="checkbox" checked={value.critical}
      // Leaving "critical" keeps the damping it had, now editable.
      onChange={event => onChange({ ...value, critical: event.target.checked, damping })} />critical damping</label>
    {value.critical
      ? <p className="center-motion-derived">damping {fixed(Math.round(damping * 100) / 100)}</p>
      : <NumberField label="damping" unit="" step={1} min={0} value={value.damping} base={base.damping} onCommit={next => onChange({ ...value, damping: next })} />}
    <NumberField label="mass" unit="" step={0.1} min={0.1} value={value.mass} base={base.mass} onCommit={mass => onChange({ ...value, mass })} />
  </>;
}

/** Keeps the typed text while editing (empty, «0.») and commits only valid numbers. */
function NumberField({ label, unit, step, min, value, base, onCommit }: {
  label: string; unit: string; step: number; min: number; value: number; base: number; onCommit: (value: number) => void;
}) {
  const [text, setText] = useState<string | null>(null);
  const changed = Math.abs(value - base) > 1e-9;
  return <label className="center-motion-field" data-changed={changed ? 'true' : undefined}>
    <span>{label}{unit && <small> · {unit}</small>}</span>
    <input type="number" inputMode="decimal" value={text ?? fixed(value)} step={step} min={min}
      onChange={event => {
        const input = event.currentTarget;
        setText(input.value);
        const next = input.valueAsNumber;
        if (Number.isFinite(next) && (min > 0 ? next >= min : next >= 0)) onCommit(next);
      }}
      onBlur={() => setText(null)} />
  </label>;
}
