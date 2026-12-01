import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react';
import type { ReactNode } from 'react';
import { activeBackdropPreset, backdropBaseline, backdropKnobs, backdropPresets, backdropSummary, backdropTokens, backdropValue, backdrops, layerChoices, pages, parseBackdropTuning } from './center-backdrop.js';
import type { BackdropQuery, BackdropScheme, BackdropTuning } from './center-backdrop.js';
import { Choice } from './choice.js';

const STORAGE_KEY = 'cloudlet-lab-center-backdrop';
/** The class the center's root gets (`classNames.center`): the knobs' tokens are written on it alone. */
export const BACKDROP_TOKENS_CLASS = 'lab-center-backdrop';

/** The knobs survive a reload of this tab only; a fresh tab starts from the package's numbers. */
export function useBackdropTuning() {
  const [tuning, setTuning] = useState<BackdropTuning>(() => {
    try { return parseBackdropTuning(sessionStorage.getItem(STORAGE_KEY)) ?? backdropBaseline; } catch { return backdropBaseline; }
  });
  useEffect(() => {
    try { sessionStorage.setItem(STORAGE_KEY, JSON.stringify(tuning)); } catch { /* Storage is a convenience only. */ }
  }, [tuning]);
  return [tuning, setTuning] as const;
}

const DARK = '(prefers-color-scheme: dark)';
const watchScheme = (notify: () => void) => {
  const media = matchMedia(DARK);
  media.addEventListener('change', notify);
  return () => media.removeEventListener('change', notify);
};

/** The theme the center resolves `theme` to, live: `system` follows the page's colour scheme. */
export function useBackdropScheme(theme: 'system' | 'light' | 'dark'): BackdropScheme {
  const dark = useSyncExternalStore(watchScheme, () => matchMedia(DARK).matches, () => false);
  return theme === 'system' ? dark ? 'dark' : 'light' : theme;
}

/**
 * The knobs' tokens as one CSSOM rule on the center's root (the CSP forbids style attributes):
 * never on `<html>` or `<body>`, whose custom properties every element of the page would inherit.
 * The package's numbers write nothing, so its tone over the blur keeps following the theme; the rule
 * comes after the package's styles and matches its dark theme's weight, so a tone of one's own holds
 * in both themes.
 */
export function BackdropTokens({ tuning, nonce }: { tuning: BackdropTuning; nonce: string | undefined }) {
  const ref = useRef<HTMLStyleElement>(null);
  const tokens = backdropTokens(tuning);
  const text = tokens.map(([name, value]) => `${name}: ${value};`).join(' ');
  useEffect(() => {
    const sheet = ref.current?.sheet;
    if (!sheet) return;
    while (sheet.cssRules.length) sheet.deleteRule(0);
    if (text) sheet.insertRule(`.cloudlet-host.${BACKDROP_TOKENS_CLASS} { ${text} }`);
  }, [text]);
  return <style ref={ref} nonce={nonce} data-lab-center-backdrop="" />;
}

/**
 * "Backdrop": the center's `backdrop`, its blur layers, the tone while the page scrolls, reduced
 * transparency and the page under it (all in the address), and the four tokens and the layer count
 * as knobs with presets (kept in the tab), with the numbers in force to copy. The tone over the
 * blur is the package's until its knob moves, and till then the knob shows the one for the center's
 * theme (`scheme`); a number of one's own holds in both themes.
 */
export function CenterBackdropPanel({ query, onQuery, tuning, onTuning, scheme, children }: {
  query: BackdropQuery; onQuery: (next: BackdropQuery) => void; tuning: BackdropTuning; onTuning: (next: BackdropTuning) => void;
  /** The theme the center resolves to. */
  scheme: BackdropScheme;
  /** "Measure", after the numbers in force. */
  children?: ReactNode;
}) {
  const id = useId();
  const preset = activeBackdropPreset(tuning, query.layers);
  const summary = backdropSummary(tuning, query, scheme);
  const [status, setStatus] = useState('');
  const output = useRef<HTMLOutputElement>(null);
  const set = <K extends keyof BackdropQuery>(key: K, value: BackdropQuery[K]) => onQuery({ ...query, [key]: value });
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(summary);
      setStatus('Copied: the tokens as CSS and motion.overrides.backdrop as JSON.');
    } catch {
      const selection = getSelection();
      if (output.current && selection) selection.selectAllChildren(output.current);
      setStatus('The clipboard is unavailable: the numbers are selected below, copy them by hand.');
    }
  };

  return <section className="center-backdrop" aria-labelledby={`${id}-title`} data-lab-keep-island="" data-testid="center-backdrop" data-preset={preset ?? 'own'}>
    <h2 id={`${id}-title`}>Backdrop</h2>
    <p className="note">What lies under the column: the <code>backdrop</code> prop, the blur's layers (<code>motion.overrides.backdrop.layers</code>: Auto leaves four, one in Safari; Progressive takes the layer knob; Single one), the tone alone while the page scrolls (<code>scrollTint</code>), the app's reduced transparency and a long busy page to judge them on. Frame meter shows the frames of the last motion in the corner (p95, the worst, those over 34 ms); it runs only while the center or the page moves. The switches stay in the address; the knobs write the tokens on the center's root and stay in this tab. The tone over the blur is the package's until its knob moves, 38 % in a light center and 58 % in a dark one; a number of your own holds in both themes, and Default gives the tone back to the theme.</p>
    <div className="center-choices">
      <Choice label="Backdrop" value={query.backdrop} onChange={value => set('backdrop', value)} options={backdrops} />
      <Choice label="Layers" value={query.layers} onChange={value => set('layers', value)} options={layerChoices} />
      <Choice label="Page" value={query.page} onChange={value => set('page', value)} options={pages} />
    </div>
    <div className="center-checks">
      <label><input type="checkbox" checked={query.scrollTint} onChange={event => set('scrollTint', event.target.checked)} />Tint while the page scrolls</label>
      <label><input type="checkbox" checked={query.transparency} onChange={event => set('transparency', event.target.checked)} />data-reduced-transparency on &lt;html&gt;</label>
      <label><input type="checkbox" checked={query.meter} onChange={event => set('meter', event.target.checked)} />Frame meter</label>
    </div>
    <div className="center-motion-presets" role="group" aria-label="Backdrop presets" data-testid="center-backdrop-presets">
      {backdropPresets.map(item => <button key={item.id} type="button" aria-pressed={preset === item.id} data-backdrop-preset={item.id}
        onClick={() => { onTuning(item.tuning); if (query.layers !== item.layers) set('layers', item.layers); }}>
        <strong>{item.label}</strong><small>{item.note}</small></button>)}
    </div>
    <div className="center-backdrop-knobs">
      {backdropKnobs.map(knob => {
        const value = backdropValue(tuning, knob.key, scheme);
        const changed = tuning[knob.key] !== backdropBaseline[knob.key];
        return <label key={knob.key} className="center-backdrop-knob" data-changed={changed ? 'true' : undefined}>
          <span>{knob.label}{knob.token && <small> · {knob.token}</small>}{tuning[knob.key] === null && <small data-testid="center-backdrop-by-theme"> · the package’s, {scheme} theme</small>}</span>
          <input type="range" min={knob.min} max={knob.max} step={knob.step} value={value}
            onChange={event => {
              onTuning({ ...tuning, [knob.key]: event.currentTarget.valueAsNumber });
              // The layer count acts under "Progressive" only: turning it picks that switch.
              if (knob.key === 'layers' && query.layers !== 'progressive') set('layers', 'progressive');
            }} />
          <output>{value}{knob.unit && ` ${knob.unit}`}</output>
        </label>;
      })}
    </div>
    <h3 id={`${id}-numbers`}>Numbers in force</h3>
    <output ref={output} className="center-motion-summary" aria-labelledby={`${id}-numbers`} data-testid="center-backdrop-summary">{summary}</output>
    <div className="controls">
      <button type="button" onClick={() => void copy()}>Copy</button>
      <p className="note" role="status">{status}</p>
    </div>
    {children}
  </section>;
}
