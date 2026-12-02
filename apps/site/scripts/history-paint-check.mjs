/**
 * Browser checks of the site's history moves and of the paint's WebGL context, on the static export
 * (or any running site with `--url`):
 *
 *  - hash entries: a hash written by `location.hash = …` or typed into the address bar, then a
 *    sidebar link, then Back shows the page of the address again (not the page left on screen);
 *  - scene transitions: a scene's "Open …" link on the kit's page, Back and Forward each run a view
 *    transition with the scene's types, Back and Forward put each page's scroll back, and no
 *    animation outlives its transition;
 *  - the paint's context: `WEBGL_lose_context` on `/color-picker` and on `/` leaves the flat color,
 *    `restoreContext()` brings the paint back, and leaving the page lets its context go.
 *
 * Chromium on the GPU (ANGLE on Metal) on a Mac, as visitors see the paint; SwiftShader elsewhere.
 *
 *   npm run build:site && node apps/site/scripts/history-paint-check.mjs [--url http://127.0.0.1:3104] [--only entries,scene,paint]
 */
import { chromium } from '@playwright/test';
import { serve } from './serve-out.mjs';

const args = process.argv.slice(2);
const urlIndex = args.indexOf('--url');
const external = urlIndex >= 0 ? args[urlIndex + 1] : null;
const onlyIndex = args.indexOf('--only');
/** `--only entries,scene,paint` runs some of the checks. */
const only = onlyIndex >= 0 ? args[onlyIndex + 1].split(',') : ['entries', 'scene', 'paint'];
const server = external ? null : await serve();
const base = external ?? `http://127.0.0.1:${server.address().port}`;
const gpu = process.platform === 'darwin' ? ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'];

const failures = [];
const check = (ok, message) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${message}`);
  if (!ok) failures.push(message);
};

const browser = await chromium.launch({ args: gpu });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'no-preference' });
// Every view transition React starts, with its types; and its end.
await context.addInitScript(() => {
  window.__transitions = [];
  const start = Document.prototype.startViewTransition;
  if (!start) return;
  Document.prototype.startViewTransition = function (options) {
    const transition = start.call(this, options);
    const record = { types: [...(options?.types ?? [])], done: false };
    window.__transitions.push(record);
    transition.finished.finally(() => (record.done = true));
    return transition;
  };
});
const page = await context.newPage();
const errors = [];
page.on('pageerror', (error) => errors.push(error.message));

/** Waits for a transition after the first `before` ones (the page may be fetched first), and for every one to end; not ending in 10 s fails. */
const settle = (before) =>
  page
    .waitForFunction((count) => window.__transitions.length > count && window.__transitions.every((record) => record.done), before, { timeout: 10000 })
    .then(
      () => true,
      () => false,
    )
    .then((done) => {
      check(done, 'a view transition starts and ends within 10 s');
      return page.waitForTimeout(150);
    });
const lastTypes = () => page.evaluate(() => window.__transitions.at(-1)?.types ?? []);
const transitions = () => page.evaluate(() => window.__transitions.length);
/** Animations still on the document's view transition pseudo-elements. */
const leftovers = () => page.evaluate(() => document.getAnimations().filter((animation) => animation.effect?.pseudoElement?.startsWith('::view-transition')).map((animation) => `${animation.effect.pseudoElement} ${animation.playState}`));
const heading = () => page.locator('main h1, article h1, h1').first().textContent();

// --- Hash entries ------------------------------------------------------------------------------
if (only.includes('entries')) {
  for (const how of ['location.hash', 'address bar']) {
    await page.goto(`${base}/docs/components/toaster`, { waitUntil: 'networkidle' });
    const before = (await heading())?.trim();
    if (how === 'location.hash') await page.evaluate(() => (location.hash = 'usage'));
    else await page.goto(`${base}/docs/components/toaster#usage`);
    await page.waitForTimeout(300);
    await page.locator('a.docs-nav-link[href$="/docs/components/toaster/forms"]:visible').first().click();
    await page.waitForURL(/\/toaster\/forms$/u);
    await page.waitForTimeout(300);
    const forms = (await heading())?.trim();
    await page.goBack();
    await page.waitForURL(/\/docs\/components\/toaster#usage$/u);
    await page.waitForFunction((text) => document.querySelector('main h1, article h1, h1')?.textContent?.trim() === text, before, { timeout: 5000 }).catch(() => {});
    const after = (await heading())?.trim();
    check(after === before && after !== forms, `${how}: Back from a sidebar link shows "${after}" under …/toaster#usage (expected "${before}")`);
    await page.goForward();
    await page.waitForURL(/\/toaster\/forms$/u);
    await page.waitForTimeout(300);
    check((await heading())?.trim() === forms, `${how}: Forward shows "${forms}" again`);
  }
}

// --- Scene transitions ---------------------------------------------------------------------------
if (only.includes('scene')) {
  await page.goto(`${base}/`, { waitUntil: 'networkidle' });
  const link = page.locator("[data-scene-link='color-picker']").first();
  await link.scrollIntoViewIfNeeded();
  await page.waitForTimeout(600);
  /** Where the link stands in the window: a section above it that grows after the swap moves the scroll, not the view. */
  const linkTop = () => page.evaluate(() => Math.round(document.querySelector("[data-scene-link='color-picker']").getBoundingClientRect().top));
  const kitTop = await linkTop();
  let count = await transitions();
  await link.click();
  await page.waitForURL(/\/color-picker/u);
  await settle(count);
  check((await transitions()) > count && (await lastTypes()).includes('scene-open'), `Open Color picker runs a transition typed ${JSON.stringify(await lastTypes())}`);
  check((await leftovers()).length === 0, `no animation outlives the opening ${JSON.stringify(await leftovers())}`);
  await page.evaluate(() => window.scrollTo({ top: 700, behavior: 'instant' }));
  await page.waitForTimeout(300);
  const landingScroll = await page.evaluate(() => window.scrollY);

  count = await transitions();
  await page.goBack();
  await page.waitForURL((url) => url.pathname === '/');
  await settle(count);
  check((await transitions()) > count && (await lastTypes()).includes('scene-back'), `Back runs a transition typed ${JSON.stringify(await lastTypes())}`);
  const backTop = await linkTop();
  // The scroll is put back as it was left; a section above the link then settles about 33 px (it measures
  // itself after the swap), with the old mechanism as with this one: a far larger miss is a lost scroll.
  check(Math.abs(backTop - kitTop) <= 40, `Back puts the kit's page where it was (the link ${backTop} px from the top, left at ${kitTop} px)`);
  check((await leftovers()).length === 0, `no animation outlives the way back ${JSON.stringify(await leftovers())}`);

  count = await transitions();
  await page.goForward();
  await page.waitForURL(/\/color-picker/u);
  await settle(count);
  check((await transitions()) > count && (await lastTypes()).includes('scene-open'), `Forward runs a transition typed ${JSON.stringify(await lastTypes())}`);
  const forwardScroll = await page.evaluate(() => window.scrollY);
  check(Math.abs(forwardScroll - landingScroll) <= 2, `Forward puts the landing where it was (${forwardScroll} px, left at ${landingScroll} px)`);
}

// --- The paint's context -------------------------------------------------------------------------
if (only.includes('paint')) {
  /** Spread of brightness in the window's middle band: the paint has form and grain, a flat color has none. */
  const texture = async () => {
    const shot = await page.screenshot({ clip: { x: 40, y: 300, width: 200, height: 200 } });
    // Decoded in the page itself: the scripts carry no image library.
    return page.evaluate(async (base64) => {
      const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${base64}`)).blob());
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      const context = canvas.getContext('2d');
      context.drawImage(bitmap, 0, 0);
      const { data } = context.getImageData(0, 0, bitmap.width, bitmap.height);
      const values = [];
      for (let index = 0; index < data.length; index += 4) values.push(0.2126 * data[index] + 0.7152 * data[index + 1] + 0.0722 * data[index + 2]);
      const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
      return Math.sqrt(values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length);
    }, shot.toString('base64'));
  };

  await page.goto(`${base}/color-picker`, { waitUntil: 'networkidle' });
  await page.waitForSelector('html[data-cp-paint]', { timeout: 10000 });
  await page.waitForTimeout(1500);
  const renderer = await page.evaluate(() => {
    const gl = document.querySelector('canvas.cp-paint').getContext('webgl2');
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    return String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
  });
  console.log(`     renderer: ${renderer}`);
  const painted = await texture();
  await page.evaluate(() => {
    window.__release = document.querySelector('canvas.cp-paint').getContext('webgl2').getExtension('WEBGL_lose_context');
    window.__release.loseContext();
  });
  await page.waitForSelector('canvas.cp-paint[data-mode="flat"]', { timeout: 5000 }).catch(() => {});
  check(await page.evaluate(() => document.querySelector('canvas.cp-paint').dataset.mode === 'flat' && !document.documentElement.hasAttribute('data-cp-paint')), '/color-picker: a lost context shows the flat background');
  await page.evaluate(() => window.__release.restoreContext());
  await page.waitForSelector('html[data-cp-paint]', { timeout: 5000 }).catch(() => {});
  await page.waitForTimeout(800);
  const mode = await page.evaluate(() => document.querySelector('canvas.cp-paint').dataset.mode);
  check(mode === 'fixed' || mode === 'page', `/color-picker: the restored context paints again (mode ${mode})`);
  const restored = await texture();
  if (painted !== null && restored !== null) check(restored > 2 && Math.abs(restored - painted) < Math.max(3, painted * 0.5), `/color-picker: the restored paint has its form again (σ ${restored.toFixed(1)}, before ${painted.toFixed(1)})`);

  // Leaving the page lets the context go.
  await page.evaluate(() => (window.__oldGl = document.querySelector('canvas.cp-paint').getContext('webgl2')));
  await page.evaluate(() => document.querySelector('a[href="/docs"], a[href^="/docs/"]')?.click());
  await page.waitForURL(/\/docs/u);
  await page.waitForTimeout(500);
  check(await page.evaluate(() => window.__oldGl?.isContextLost() === true), "/color-picker: leaving the page releases the paint's context");

  await page.goto(`${base}/`, { waitUntil: 'networkidle' });
  await page.waitForSelector('.paint-section-gl', { state: 'attached', timeout: 10000 });
  await page.waitForTimeout(800);
  const box = () => page.evaluate(() => {
    const canvas = document.querySelector('.paint-section-gl');
    const owner = document.querySelector('[data-paint][data-state="drawn"]');
    return { attached: canvas?.isConnected === true, drawn: owner !== null, paint: owner?.dataset.paint ?? null };
  });
  check((await box()).drawn, '/: the hero draws its paint');
  await page.evaluate(() => {
    window.__heroGl = document.querySelector('.paint-section-gl').getContext('webgl2');
    window.__release = window.__heroGl.getExtension('WEBGL_lose_context');
    window.__release.loseContext();
  });
  await page.waitForTimeout(300);
  const lost = await box();
  check(!lost.attached && !lost.drawn, `/: a lost context shows the flat color (${JSON.stringify(lost)})`);
  await page.evaluate(() => window.__release.restoreContext());
  await page.waitForTimeout(800);
  const back = await box();
  check(back.attached && back.drawn && back.paint !== 'still', `/: the restored context paints again (${JSON.stringify(back)})`);
}

check(errors.length === 0, `no page errors${errors.length ? `: ${errors.join(' | ')}` : ''}`);
await browser.close();
server?.close();
if (failures.length) {
  console.error(`\n${failures.length} check(s) failed`);
  process.exit(1);
}
console.log('\nall checks passed');
