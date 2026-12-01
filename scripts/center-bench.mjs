#!/usr/bin/env node
/**
 * Frame times of the notification center in headless Chromium: opening (the bell), closing (Escape),
 * closing by a swipe (a sideways wheel stream over the panel), the page scrolled by the wheel under
 * the open center (outside the panel: down and back up, twice, as apps/site/scripts/scroll-bench.mjs)
 * and the center's own list scrolled by the wheel (after "Fill 20") — for every backdrop look:
 * Progressive, Single, both with the scroll tint, Tint and None, on the laboratory's busy page.
 *
 * The frames are counted by the laboratory's own Frame meter (`?fixture=center&meter=1`): only
 * while something moves, from the first changed frame until the page stood still, exactly as the
 * meter and "Measure" count them by hand. Three runs per look, each in a fresh tab; the table shows
 * the median of the runs.
 *
 * Profiles: `intel-proxy` — no GPU (software compositing), CPU ×4 slower through CDP, 1440×900 at
 * 2×, a stand-in for a laptop on integrated graphics; `native` — headless as it is, 1280×800 at 1×.
 * A measurement, not a test: it never fails, and its numbers on Apple silicon are a reference for
 * a before-and-after of any change to the backdrop, never the budget's verdict (that is a real Intel
 * laptop with the laboratory's "Measure"). Local only, not in CI: a shared runner's frame times say
 * more about the runner than about the page.
 *
 *   npm run build && npm run build:lab
 *   node scripts/center-bench.mjs [--profile intel-proxy|native|all] [--runs 3] [--out artifacts/center-bench]
 *
 * It serves apps/lab/dist with scripts/serve-csp.mjs on 127.0.0.1:4173 unless a server already
 * answers there (the laboratory reads the built package: rebuild both after a change). Writes
 * `<profile>.json` (every run) and `<profile>.md` (the table) into --out and prints the table.
 */
import { chromium } from '@playwright/test';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

const BASE = 'http://127.0.0.1:4173';
const PROFILES = {
  'intel-proxy': { args: ['--disable-gpu'], viewport: { width: 1440, height: 900 }, scale: 2, cpu: 4 },
  native: { args: [], viewport: { width: 1280, height: 800 }, scale: 1, cpu: 1 },
};
const VARIANTS = [
  ['Progressive', 'layers=progressive'],
  ['Single', 'layers=single'],
  ['Progressive + scroll tint', 'layers=progressive&scrollTint=1'],
  ['Single + scroll tint', 'layers=single&scrollTint=1'],
  ['Tint', 'backdrop=tint'],
  ['None', 'backdrop=none'],
];
const SCENARIOS = [
  ['open', 'Open (bell)'],
  ['close', 'Close (Escape)'],
  ['swipe', 'Close (swipe)'],
  ['page', 'Page scroll (wheel)'],
  ['list', 'List scroll (wheel)'],
];
const BUDGET = { p95: 20, slowShare: 0.01 };

function option(name, fallback) {
  const index = process.argv.indexOf(`--${name}`);
  return index > 0 && process.argv[index + 1] ? process.argv[index + 1] : fallback;
}
const profileNames = option('profile', 'all') === 'all' ? Object.keys(PROFILES) : [option('profile', 'all')];
const RUNS = Math.max(1, Number.parseInt(option('runs', '3'), 10) || 3);
const OUT = resolve(option('out', 'artifacts/center-bench'));

const median = values => [...values].sort((a, b) => a - b)[Math.floor((values.length - 1) / 2)];
const medianOf = runs => {
  const measured = runs.filter(Boolean);
  if (!measured.length) return null;
  const pick = key => median(measured.map(run => run[key]));
  const p95 = pick('p95');
  const slowShare = pick('slowShare');
  return { frames: pick('frames'), p95, worst: pick('worst'), slow: pick('slow'), slowShare, inBudget: p95 <= BUDGET.p95 && slowShare < BUDGET.slowShare };
};

async function up() {
  try { return (await fetch(BASE)).ok; } catch { return false; }
}

/** The meter's readout counts the motions; resolves with the next one's numbers, or null if nothing moved. */
async function nextMotion(page, before, timeout = 15_000) {
  try {
    await page.waitForFunction(run => Number(document.querySelector('[data-testid="center-frame-meter"]')?.dataset.run ?? 0) > run, before, { timeout, polling: 100 });
  } catch {
    return null;
  }
  return page.evaluate(() => JSON.parse(document.querySelector('[data-testid="center-frame-meter"]').dataset.stats));
}
const motions = page => page.evaluate(() => Number(document.querySelector('[data-testid="center-frame-meter"]')?.dataset.run ?? 0));
const centerGone = page => page.waitForFunction(() => !document.querySelector('[data-cloudlet-center]'), null, { timeout: 5000 }).then(() => true, () => false);

/** One run of every scenario in a fresh tab; a scenario that breaks is recorded, the rest go on. */
async function run(browser, spec, query) {
  const context = await browser.newContext({ viewport: spec.viewport, deviceScaleFactor: spec.scale, reducedMotion: 'no-preference' });
  const page = await context.newPage();
  const result = { notes: [] };
  try {
    await page.goto(`${BASE}/?fixture=center&page=busy&meter=1&${query}`);
    await page.getByRole('heading', { level: 1, name: 'Center memory' }).waitFor();
    await page.getByRole('main').getByRole('button', { name: 'Fill 20', exact: true }).click();
    await page.getByTestId('center-bell-count').waitFor();
    const cdp = await context.newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: spec.cpu });
    await page.waitForTimeout(600);
    const { width, height } = spec.viewport;
    const step = async (name, action) => {
      try {
        const before = await motions(page);
        await action();
        result[name] = await nextMotion(page, before);
        if (!result[name]) result.notes.push(`${name}: nothing moved`);
      } catch (error) {
        result[name] = null;
        result.notes.push(`${name}: ${error instanceof Error ? error.message.split('\n')[0] : String(error)}`);
      }
    };
    const bell = page.locator('.center-bell');
    const heading = page.locator('[data-cloudlet-center] .cloudlet-center-heading');

    await step('open', () => bell.click());
    result.drawn = await page.evaluate(() => {
      const root = document.querySelector('[data-cloudlet-center]');
      return root ? `${root.dataset.backdrop}${root.dataset.backdropLayers ? ` · ${root.dataset.backdropLayers}` : ''}` : 'closed';
    });
    // The page under the open center: the wheel left of the panel, down and back up, twice, one stream.
    await step('page', async () => {
      await page.mouse.move(Math.round(width * 0.2), Math.round(height / 2));
      for (let pass = 0; pass < 2; pass++) {
        for (const direction of [1, -1]) {
          for (let index = 0; index < 40; index++) { await page.mouse.wheel(0, direction * 60); await page.waitForTimeout(16); }
        }
      }
    });
    result.pageScrolled = await page.evaluate(() => Math.round(scrollY));
    // The center's own list: the wheel over its column, down and back up.
    await step('list', async () => {
      const box = await page.locator('[data-cloudlet-center] .cloudlet-center-scroll').boundingBox();
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      for (const direction of [1, -1]) {
        for (let index = 0; index < 30; index++) { await page.mouse.wheel(0, direction * 60); await page.waitForTimeout(16); }
      }
    });
    await step('close', () => page.keyboard.press('Escape'));
    if (!(await centerGone(page))) result.notes.push('close: the panel stayed');
    // Open again (not counted) and close with fingers towards the edge over the heading.
    const before = await motions(page);
    await bell.click();
    await nextMotion(page, before);
    await step('swipe', async () => {
      const box = await heading.boundingBox();
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      for (let index = 0; index < 12; index++) { await page.mouse.wheel(-20, 0); await page.waitForTimeout(16); }
    });
    if (!(await centerGone(page))) result.notes.push('swipe: the panel stayed');
  } catch (error) {
    result.notes.push(error instanceof Error ? error.message.split('\n')[0] : String(error));
  } finally {
    await context.close();
  }
  return result;
}

const fmt = value => value.toFixed(1);
function table(profile, results) {
  const lines = [
    `Profile ${profile}: median of ${RUNS} run${RUNS === 1 ? '' : 's'}; budget p95 ≤ ${BUDGET.p95} ms and under ${BUDGET.slowShare * 100} % of the frames over 34 ms.`,
    '',
    '| Look | Drawn | Scenario | p95, ms | Worst, ms | > 34 ms | Frames | Budget |',
    '|---|---|---|---|---|---|---|---|',
  ];
  for (const entry of results) {
    for (const [scenario, label] of SCENARIOS) {
      const stats = entry.median[scenario];
      lines.push(stats
        ? `| ${entry.variant} | ${entry.drawn} | ${label} | ${fmt(stats.p95)} | ${fmt(stats.worst)} | ${stats.slow} (${fmt(stats.slowShare * 100)} %) | ${stats.frames} | ${stats.inBudget ? 'within' : 'over'} |`
        : `| ${entry.variant} | ${entry.drawn} | ${label} | — | — | — | — | nothing measured |`);
    }
  }
  const notes = results.flatMap(entry => entry.runs.flatMap((runResult, index) => runResult.notes.map(note => `- ${entry.variant}, run ${index + 1}: ${note}`)));
  if (notes.length) lines.push('', 'Notes:', ...notes);
  return lines.join('\n');
}

let server = null;
let browser = null;
try {
  if (!(await up())) {
    if (!existsSync('apps/lab/dist/index.html')) {
      console.log('No laboratory build: run `npm run build && npm run build:lab` from the workspace root first.');
      process.exit(0);
    }
    server = spawn(process.execPath, ['scripts/serve-csp.mjs'], { stdio: 'ignore' });
    for (let index = 0; index < 100 && !(await up()); index++) await new Promise(done => setTimeout(done, 100));
  }
  await mkdir(OUT, { recursive: true });
  for (const profile of profileNames) {
    const spec = PROFILES[profile];
    if (!spec) { console.log(`Unknown profile "${profile}": intel-proxy, native or all.`); continue; }
    browser = await chromium.launch({ args: spec.args });
    const results = [];
    for (const [variant, query] of VARIANTS) {
      const runs = [];
      for (let index = 0; index < RUNS; index++) {
        process.stdout.write(`\r${profile} · ${variant} · run ${index + 1} of ${RUNS}        `);
        runs.push(await run(browser, spec, query));
      }
      const medianRow = Object.fromEntries(SCENARIOS.map(([scenario]) => [scenario, medianOf(runs.map(item => item[scenario]))]));
      results.push({ variant, query, drawn: runs.find(item => item.drawn)?.drawn ?? '?', median: medianRow, runs });
    }
    const version = browser.version();
    await browser.close();
    browser = null;
    process.stdout.write('\r'.padEnd(60) + '\r');
    const report = {
      profile, ...spec, runs: RUNS, taken: new Date().toISOString(), chromium: version,
      budget: { ...BUDGET, slowFrame: 34 }, results,
    };
    const markdown = table(profile, results);
    await writeFile(join(OUT, `${profile}.json`), `${JSON.stringify(report, null, 2)}\n`);
    await writeFile(join(OUT, `${profile}.md`), `${markdown}\n`);
    console.log(`${markdown}\n`);
  }
  console.log(`Written to ${OUT}`);
} catch (error) {
  console.log(`The bench stopped: ${error instanceof Error ? error.message : String(error)}`);
} finally {
  await browser?.close().catch(() => undefined);
  server?.kill();
}
