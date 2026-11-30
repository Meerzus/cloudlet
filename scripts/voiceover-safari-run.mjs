// Drives real Safari through the VoiceOver scenarios with safaridriver,
// while scripts/voiceover-log.mjs records what VoiceOver speaks. A step log with timestamps and the
// focused element lets each scenario's speech be read off the speech log. macOS only.
//
//   node scripts/voiceover-safari-run.mjs [--only arrival,pill-island,slider,...,picker,palette,center] [--out-dir dir] [--site URL]
//
// Needs the lab served on 127.0.0.1:4173 (node scripts/serve-csp.mjs) for the Toaster's scenarios; the
// color picker's, the color palette's and the notification center's (`picker`, `palette`, `center`) serve
// the site's static export themselves (npm run build && npm run build:site), or use --site,
// VoiceOver on with AppleScript
// control (see scripts/voiceover-log.mjs) and Safari Settings > Developer > Allow remote automation.
// Safari runs the session in its own automation window; do not touch the keyboard or mouse meanwhile.
import { spawn } from 'node:child_process';
import { appendFile, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';

const { values } = parseArgs({
  options: {
    only: { type: 'string' },
    'out-dir': { type: 'string', default: 'artifacts/release/manual/1.0.0' },
    port: { type: 'string', default: '4448' },
    settle: { type: 'string', default: '15000' },
    site: { type: 'string' },
  },
});
const base = 'http://127.0.0.1:4173/';
const port = Number(values.port);
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const dir = resolve(values['out-dir']);
const speechFile = `${dir}/voiceover-safari-${stamp}.jsonl`;
const stepsFile = `${dir}/voiceover-safari-${stamp}-steps.jsonl`;
/** Time for VoiceOver to finish a phrase before the next key. */
const SPEAK = 2500;
/** WebDriver key codes. */
const KEYS = { Enter: '\uE007', Escape: '\uE00C', Tab: '\uE004', Shift: '\uE008', ArrowLeft: '\uE012', ArrowRight: '\uE014', ArrowUp: '\uE013', ArrowDown: '\uE015', Home: '\uE011', End: '\uE010', Delete: '\uE017' };

const pause = (ms) => new Promise((settle) => setTimeout(settle, ms));
let session = null;

async function wd(method, path, body) {
  const response = await fetch(`http://127.0.0.1:${port}${path}`, {
    method, headers: { 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const json = await response.json();
  if (json.value?.error) throw new Error(`${method} ${path}: ${json.value.message}`);
  return json.value;
}
const at = (path) => `/session/${session}${path}`;
let loaded = '';
/**
 * Loads a fixture only when the route changes, then waits: VoiceOver reads a freshly loaded page
 * aloud and, with keyboard focus following its cursor, would otherwise move focus mid-scenario.
 * The same route is reused through its fixture API instead of a reload.
 */
async function go(route) {
  if (route === loaded) {
    await js(`window.accessibilityFixture?.reset(); window.attentionFixture?.clear(); document.activeElement?.blur?.()`);
    return;
  }
  await wd('POST', at('/url'), { url: /^https?:/u.test(route) ? route : base + route });
  loaded = route;
  await pause(Number(values.settle));
}
const js = (script, ...args) => wd('POST', at('/execute/sync'), { script, args });
/** Presses a key, or a chord such as 'Shift+ArrowUp' (modifiers held around the key). */
const press = (chord) => {
  const keys = chord.split('+').map((key) => KEYS[key]);
  return wd('POST', at('/actions'), {
    actions: [{ type: 'key', id: 'keyboard', actions: [...keys.map((value) => ({ type: 'keyDown', value })), ...keys.reverse().map((value) => ({ type: 'keyUp', value }))] }],
  });
};
/** What the keyboard focus is on, as a short label; a slider's or radio's value follows its name. */
const focused = () => js(`const e = document.activeElement;
  if (!e || e === document.body) return 'body';
  const value = e.getAttribute('aria-valuetext') || (e.type === 'radio' ? e.value + (e.checked ? ' (checked)' : '') : '');
  return (e.tagName.toLowerCase() + ' ' + (e.getAttribute('aria-label') || e.textContent || '').trim().replace(/\\s+/g, ' ') + (value ? ' = ' + value : '')).slice(0, 90);`);
/** Focuses the first element matching a selector, optionally with exact text; VoiceOver follows keyboard focus. */
const focus = (selector, text) => js(`const found = [...document.querySelectorAll(arguments[0])]
  .find(e => arguments[1] === null || e.textContent.trim() === arguments[1]);
  if (!found) throw new Error('Not found: ' + arguments[0] + ' ' + arguments[1]);
  found.focus(); return true;`, selector, text ?? null);

/** Opens the Island from the pill unless an auto-open already did. */
async function openIsland(scenario) {
  const pill = await js('return Boolean(document.querySelector("[data-cloudlet-pill]"))');
  if (!pill) return note(scenario, 'Island already open (auto-open), pill skipped', await focused());
  await step(scenario, 'focus the pill, Enter', async () => { await focus('[data-cloudlet-pill]'); await press('Enter'); });
}

async function step(scenario, label, action) {
  await appendFile(stepsFile, `${JSON.stringify({ at: new Date().toISOString(), scenario, step: label })}\n`);
  await action();
  await pause(SPEAK);
  const focus = await focused();
  await appendFile(stepsFile, `${JSON.stringify({ at: new Date().toISOString(), scenario, step: label, done: true, focus })}\n`);
  console.log(`${scenario.padEnd(12)} ${label.padEnd(44)} focus: ${focus}`);
}
const note = (scenario, label, value) => appendFile(stepsFile, `${JSON.stringify({ at: new Date().toISOString(), scenario, step: label, value })}\n`);

const clearButton = () => focus('button', 'Clear notifications');

/** The color picker's, the color palette's and the notification center's docs pages; set in main() once the site is served. */
let pickerPage = '';
let palettePage = '';
let centerPage = '';
/** Where the center's page keeps its notifications across reloads. */
const CENTER_KEY = 'cloudlet-docs:notifications';

const scenarios = {
  arrival: async (name) => {
    await step(name, 'load accessibility fixture', () => go('?fixture=accessibility'));
    await step(name, 'focus «Clear notifications»', clearButton);
    await step(name, 'first record arrives (focus must stay)', () => js(`window.accessibilityFixture.show({ id: 'a', title: 'First notification' })`));
    await step(name, 'second and third arrive', () => js(`window.accessibilityFixture.show({ id: 'b', title: 'Second notification' });
      window.accessibilityFixture.show({ id: 'c', title: 'Third notification' })`));
    await step(name, 'focus the pill', () => focus('[data-cloudlet-pill]'));
  },
  'pill-island': async (name) => {
    await step(name, 'load accessibility fixture', () => go('?fixture=accessibility'));
    await step(name, 'focus “Three notifications”, Enter', async () => { await focus('button', 'Three notifications'); await press('Enter'); });
    await step(name, 'focus the pill', () => focus('[data-cloudlet-pill]'));
    await step(name, 'Enter on the pill', () => press('Enter'));
  },
  slider: async (name) => {
    for (const key of ['ArrowRight', 'ArrowRight', 'ArrowLeft', 'End', 'Home']) await step(name, key, () => press(key));
    await step(name, 'dot 2, Enter', async () => { await focus('.cloudlet-dot-button:nth-of-type(2)'); await press('Enter'); });
  },
  close: async (name) => {
    await step(name, 'focus close', () => focus('[data-cloudlet-control="close"]'));
    for (const count of [1, 2, 3]) await step(name, `Enter on close (${count} of 3)`, () => press('Enter'));
  },
  escape: async (name) => {
    await step(name, 'focus “Three notifications”, Enter', async () => { await focus('button', 'Three notifications'); await press('Enter'); });
    await step(name, 'focus the pill, Enter', async () => { await focus('[data-cloudlet-pill]'); await press('Enter'); });
    await step(name, 'Escape', () => press('Escape'));
  },
  attention: async (name) => {
    await step(name, 'load attention fixture', () => go('?fixture=attention&delay=600'));
    for (const label of ['auto + description', 'auto + action', 'open, plain']) {
      await step(name, `«${label}», Enter (focus must stay)`, async () => { await focus('button', label); await press('Enter'); });
      await pause(1500);
      await note(name, `after auto-open of «${label}»`, await focused());
      await js('window.attentionFixture.clear()');
    }
  },
  action: async (name) => {
    await step(name, 'load accessibility fixture', () => go('?fixture=accessibility'));
    await step(name, '«Check action», Enter', async () => { await focus('button', 'Check action'); await press('Enter'); });
    await openIsland(name);
    await step(name, 'focus “Save”, Enter (pending)', async () => { await focus('[data-cloudlet-control="action"]'); await press('Enter'); });
    await step(name, 'action fails', () => js('window.accessibilityFixture.settleAction(false)'));
    await step(name, 'focus “Save”, Enter (retry)', async () => { await focus('[data-cloudlet-control="action"]'); await press('Enter'); });
    await step(name, 'action succeeds', () => js('window.accessibilityFixture.settleAction(true)'));
  },
  operation: async (name) => {
    await step(name, 'load accessibility fixture', () => go('?fixture=accessibility'));
    await step(name, '«Check operation», Enter', async () => { await focus('button', 'Check operation'); await press('Enter'); });
    await openIsland(name);
    await step(name, 'attempt fails', () => js('window.accessibilityFixture.settleOperation(false)'));
    await step(name, 'focus “Retry”, Enter', async () => { await focus('[data-cloudlet-control="retry"]'); await press('Enter'); });
    await step(name, 'focus «Request cancellation», Enter', async () => { await focus('[data-cloudlet-control="cancel"]'); await press('Enter'); });
    await step(name, 'cancelled attempt settles', () => js('window.accessibilityFixture.settleOperation(false)'));
    await step(name, 'focus “Retry”, Enter', async () => { await focus('[data-cloudlet-control="retry"]'); await press('Enter'); });
    await step(name, 'attempt succeeds', () => js('window.accessibilityFixture.settleOperation(true)'));
    await note(name, 'Retry button after success', await js('return document.querySelector(\'[data-cloudlet-control="retry"]\') ? "present" : "absent"'));
  },
  link: async (name) => {
    await step(name, 'load accessibility fixture', () => go('?fixture=accessibility'));
    await step(name, 'one record with a link', () => js(`window.accessibilityFixture.reset([{ id: 'link', title: 'Report ready',
      action: { kind: 'link', label: 'Open report', href: '#accessibility-destination' } }])`));
    await openIsland(name);
    await step(name, 'focus “Open report”', () => focus('[data-cloudlet-control="action"]'));
    await step(name, 'Enter on the link', () => press('Enter'));
    await note(name, 'after the link', await js('return { hash: location.hash, records: window.accessibilityFixture.snapshot().stack.length }'));
  },
  overflow: async (name) => {
    await step(name, 'load accessibility fixture', () => go('?fixture=accessibility'));
    await step(name, 'focus «Clear notifications»', clearButton);
    await step(name, '101 records (one over the cap)', () => js(`for (let i = 0; i < 101; i++) window.accessibilityFixture.show({ id: 'o' + i, title: 'Record ' + i })`));
    await step(name, 'focus the pill', () => focus('[data-cloudlet-pill]'));
    await step(name, 'Enter on the pill', () => press('Enter'));
    await step(name, 'focus «Acknowledge missed», Enter', async () => { await focus('.cloudlet-overflow button'); await press('Enter'); });
  },
  hidden: async (name) => {
    await step(name, 'load accessibility fixture', () => go('?fixture=accessibility'));
    await step(name, 'one record, focus the page', async () => {
      await js(`window.accessibilityFixture.reset([{ id: 'x', title: 'First' }])`);
      await clearButton();
    });
    const original = await wd('GET', at('/window'));
    await step(name, 'another tab; a record arrives while this one is hidden', async () => {
      await js(`setTimeout(() => window.accessibilityFixture.show({ id: 'h', title: 'While the tab is hidden' }), 1500)`);
      const { handle } = await wd('POST', at('/window/new'), { type: 'tab' });
      await wd('POST', at('/window'), { handle });
      await pause(4000);
      await wd('DELETE', at('/window'));
      await wd('POST', at('/window'), { handle: original });
    });
    await note(name, 'back on the stand', await js('return { visibility: document.visibilityState, records: window.accessibilityFixture.snapshot().stack.length }'));
  },
  // The color picker (COLOR_PICKER §5) on its docs page: each step names what VoiceOver should say,
  // as the docs and the Keyboards cheat sheet promise ("Saturation 40%, Brightness 80%", "Hue 48°").
  picker: async (name) => {
    const swatch = '.docs-picker-preview .color-picker > .color-picker-swatch';
    const panel = '.docs-picker-preview .color-picker [role="dialog"]';
    await step(name, 'load /docs/components/color-picker', () => go(pickerPage));
    await step(name, 'focus the swatch (“Open the preview picker”, collapsed, button)', () => focus(swatch));
    await step(name, 'Enter (“Preview picker”; “Saturation 84%, Brightness 86%”, slider)', () => press('Enter'));
    await step(name, '→ (“Saturation 85%, Brightness 86%”)', () => press('ArrowRight'));
    await step(name, 'Shift+↑ (“Saturation 85%, Brightness 96%”)', () => press('Shift+ArrowUp'));
    await step(name, 'Tab (“Hue 222°”, Hue, slider)', () => press('Tab'));
    await step(name, '→ (“Hue 223°”)', () => press('ArrowRight'));
    await step(name, 'Shift+Tab ×2 (“Color value”, text field)', async () => { await press('Shift+Tab'); await pause(SPEAK); await press('Shift+Tab'); });
    await step(name, 'Tab ×3 (“hex”, radio button, 1 of 4, Format)', async () => { for (const _ of [1, 2, 3]) { await press('Tab'); await pause(600); } });
    await step(name, '→ (“rgb”, selected radio button, 2 of 4)', () => press('ArrowRight'));
    await note(name, 'value field after the format switch', await js(`return document.querySelector('${panel} .color-picker-value')?.value ?? null`));
    await step(name, 'Tab (“Copy”, button; no eyedropper in Safari)', () => press('Tab'));
    await step(name, 'Enter on copy (“Copied”)', () => press('Enter'));
    await note(name, 'live region after copy', await js(`return document.querySelector('${panel} [aria-live]')?.textContent ?? null`));
    await step(name, 'Escape (“Open the preview picker”, collapsed, button)', () => press('Escape'));
    await note(name, 'swatch after Escape', await js(`const s = document.querySelector('${swatch}'); return { focused: s === document.activeElement, expanded: s.getAttribute('aria-expanded') }`));
  },
  // The color palette (COLOR_PALETTE §4) on its docs page: add, change, remove. One Tab stop
  // for the row; each swatch says its place and value; a removal is announced and focus moves on.
  palette: async (name) => {
    // The palette on the stage of the Preview; the controls under it are a group too.
    const row = '.docs-palette-preview .docs-demo-stage [role="group"]';
    const current = () => js(`return [...document.querySelectorAll('${row} .color-picker > .color-picker-swatch')].map((s) => s.getAttribute('aria-label'))`);
    await step(name, 'load /docs/components/color-palette', () => go(palettePage));
    await step(name, 'focus the first swatch (“Color 1 of 3, #245cdb”, button, Preview palette, group)', () => focus(`${row} .color-picker > .color-picker-swatch`));
    await step(name, '→ (“Color 2 of 3, #f2b84b”)', () => press('ArrowRight'));
    await step(name, 'End (“Add color”, button)', () => press('End'));
    await step(name, 'Enter — add (“Color picker”; “Saturation …, Brightness …”, slider)', () => press('Enter'));
    await note(name, 'swatches after adding', await current());
    await step(name, '→ in the new color’s area (“Saturation …”, one percent more)', () => press('ArrowRight'));
    await step(name, 'Escape (“Color 4 of 4, #…”, button)', () => press('Escape'));
    await note(name, 'swatches after the change', await current());
    await step(name, 'Delete — remove (“Color removed”; “Color 3 of 3, #2f8f9d”)', () => press('Delete'));
    await note(name, 'swatches and live region after removing', await js(`return { swatches: [...document.querySelectorAll('${row} .color-picker > .color-picker-swatch')].map((s) => s.getAttribute('aria-label')), live: document.querySelector('${row} > .color-palette-sr-only')?.textContent ?? null }`));
    await step(name, 'Home (“Color 1 of 3, #245cdb”)', () => press('Home'));
  },
  // The notification center on its docs page, the Preview's bell and the panel it opens: each step
  // names what VoiceOver should say, as the page's Keyboard and screen readers section promises.
  center: async (name) => {
    const bell = '.docs-center-preview [data-slot="notification-center-button"]';
    const panel = '[data-cloudlet-center]:not([aria-hidden="true"])';
    await step(name, 'load /docs/components/notification-center', () => go(centerPage));
    // Nothing kept from an earlier run: the page's storage emptied, then a reload.
    await step(name, 'empty the page’s storage, reload', async () => {
      await js(`localStorage.removeItem('${CENTER_KEY}')`);
      await wd('POST', at('/refresh'), {});
      await pause(Number(values.settle));
    });
    await step(name, '«Send a group» and «From your backend» (three toasts in the Island)', () => js(`document.querySelector('.docs-center-preview [data-preview="group"]').click();
      document.querySelector('.docs-center-preview [data-preview="backend"]').click();`));
    await step(name, 'focus the bell (“Notifications, 4 new”, collapsed, pop-up button)', () => focus(bell));
    await step(name, 'Enter (“Notifications”, heading level 2; “Notifications”, dialog)', () => press('Enter'));
    await note(name, 'bell after opening', await js(`const b = document.querySelector('${bell}'); return { expanded: b.getAttribute('aria-expanded'), controls: b.getAttribute('aria-controls'), label: b.getAttribute('aria-label') }`));
    await step(name, 'Tab (“Clear all”, button)', () => press('Tab'));
    await step(name, 'Tab (“Close notifications”, button)', () => press('Tab'));
    await step(name, 'Tab (“Clear Summer skies”, button; “Summer skies, 3 notifications”, group)', () => press('Tab'));
    await step(name, 'Tab (“Summer skies · 2 more”, collapsed, button)', () => press('Tab'));
    await step(name, 'Enter — expand (“Summer skies 3”, expanded, button, heading level 3)', () => press('Enter'));
    await step(name, 'Tab (“Show less”, button)', () => press('Tab'));
    await step(name, 'Tab (“Clear”, button)', () => press('Tab'));
    await step(name, 'Tab (“Clear notification”, button, “rainbow.jpg is in the cloud”: the first card of the group)', () => press('Tab'));
    await note(name, 'groups after expanding', await js(`return [...document.querySelectorAll('${panel} .cloudlet-center-group')].map((g) => g.dataset.expanded)`));
    await step(name, 'focus the clear button of «Storm warning lifted» (“Clear notification”, button)', () => js(`const card = [...document.querySelectorAll('${panel} .cloudlet-card')].find((c) => c.textContent.includes('Storm warning lifted'));
      card.querySelector('[data-cloudlet-control="clear"]').focus();`));
    await step(name, 'Enter — clear one (focus on the next item or the heading)', () => press('Enter'));
    await note(name, 'cards after clearing one', await js(`return [...document.querySelectorAll('${panel} .cloudlet-card .cloudlet-title')].map((t) => t.textContent)`));
    await step(name, 'focus «Clear all» (“Clear all”, button)', () => focus(`${panel} [data-cloudlet-control="clear-all"]`));
    await step(name, 'Enter — arm (“Clear 3”, status)', () => press('Enter'));
    await step(name, 'Enter again within 3 s — clear (silent; “Notifications”, heading level 2)', () => press('Enter'));
    await note(name, 'panel after Clear all', await js(`return document.querySelector('${panel} .cloudlet-center-empty')?.textContent ?? null`));
    await step(name, 'Escape (“Notifications”, collapsed, pop-up button)', () => press('Escape'));
    await note(name, 'bell after Escape', await js(`const b = document.querySelector('${bell}'); return { focused: b === document.activeElement, expanded: b.getAttribute('aria-expanded'), panels: document.querySelectorAll('[data-cloudlet-center]').length }`));
  },
  'long-body': async (name) => {
    const rect = await wd('GET', at('/window/rect'));
    await wd('POST', at('/window/rect'), { width: 420, height: 820 });
    try {
      await step(name, 'load surface fixture (narrow window)', () => go('?surface'));
      await step(name, '“Long text”, Enter', async () => { await focus('button', 'Long text'); await press('Enter'); });
      await step(name, 'open the Island, focus the title', async () => {
        await js('window.surfaceFixture.open()');
        await pause(800);
        await focus('[data-cloudlet-title]');
      });
      await note(name, 'body scrolls', await js(`const b = document.querySelector('.cloudlet-body');
        return b ? { scrolls: b.scrollHeight > b.clientHeight, tabindex: b.getAttribute('tabindex') } : null;`));
      await step(name, 'Tab from the title (onto the body)', () => press('Tab'));
      await step(name, 'End on the body', () => press('End'));
      await note(name, 'body scrollTop after End', await js('return document.querySelector(".cloudlet-body")?.scrollTop ?? null'));
    } finally {
      await wd('POST', at('/window/rect'), { width: rect.width, height: rect.height });
    }
  },
};

const selected = values.only ? values.only.split(',') : Object.keys(scenarios);
for (const name of selected) if (!scenarios[name]) throw new Error(`Unknown scenario ${name}; known: ${Object.keys(scenarios).join(', ')}`);

const children = [];
async function main() {
  await mkdir(dir, { recursive: true });
  if (selected.includes('picker') || selected.includes('palette') || selected.includes('center')) {
    let site = values.site;
    if (!site) {
      const { serve } = await import('../apps/site/scripts/serve-out.mjs');
      const server = await serve();
      children.push({ kill: () => server.close() });
      site = `http://127.0.0.1:${server.address().port}`;
    }
    const components = `${site.replace(/\/$/u, '')}/docs/components`;
    pickerPage = `${components}/color-picker`;
    palettePage = `${components}/color-palette`;
    centerPage = `${components}/notification-center`;
  }
  const driver = spawn('safaridriver', ['-p', String(port)], { stdio: 'ignore' });
  children.push(driver);
  for (let attempt = 0; ; attempt += 1) {
    try { if ((await wd('GET', '/status')).ready !== undefined) break; } catch { /* not listening yet */ }
    if (attempt > 50) throw new Error('safaridriver did not start');
    await pause(200);
  }
  // Fast polling: a phrase cut short by the next one (the fixture's live status) still gets logged.
  const logger = spawn(process.execPath, ['scripts/voiceover-log.mjs', '--out', speechFile, '--interval', '50'], { stdio: ['ignore', 'ignore', 'inherit'] });
  children.push(logger);
  await pause(1500);
  ({ sessionId: session } = await wd('POST', '/session', { capabilities: { alwaysMatch: { browserName: 'safari' } } }));
  for (const name of selected) await scenarios[name](name);
}

try {
  await main();
  console.log(`\nSpeech: ${speechFile}\nSteps:  ${stepsFile}`);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  if (session) await wd('DELETE', at('')).catch(() => {});
  for (const child of children.reverse()) child.kill('SIGTERM');
}
