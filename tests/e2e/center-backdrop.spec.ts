import { readFile } from 'node:fs/promises';
import { chromium, expect, test } from '@playwright/test';
import type { Browser, Locator, Page, TestInfo } from '@playwright/test';
import { finishAudit, openRoute } from './shell-audit.js';

// `?fixture=center`: the NotificationCenter's backdrop — what lies under its column and a band past
// it. The checks read how the backdrop is built (the root's attributes, the blur layers' boxes,
// radii and masks, the tone's share, the CSSOM fades through computed opacity and visibility),
// frame by frame where it moves; frame times are the frame bench's, not these tests'.
//
// Pixels only where nothing else can tell: whether the page under the layers is blurred, and still
// the current page after it scrolls. `page.screenshot()` does not draw `backdrop-filter` in Firefox
// and WebKit, so those checks record a video of the page, decode its last frame in Chromium (a
// <video> on a blank page, drawn to a canvas) and read the frame there.
//
// Motion is read frame by frame, and a frame's length is the renderer's: WebKit on Linux paints
// `backdrop-filter` in software, where a frame whose blur changes takes ~100 ms on a CI runner and
// the first one with the blur up to a second. So the samplers run until the motion has ended rather
// than for a number of frames, the scrollers scroll a number of frames rather than for a time, and a
// check names the frames it needs (the first, one on the way, the last) rather than counting them.

const main = (page: Page) => page.getByRole('main');
const labButton = (page: Page, name: string) => main(page).getByRole('button', { name, exact: true });
const bell = (page: Page) => page.locator('.center-bell');
const dialog = (page: Page) => page.getByRole('dialog', { name: 'Notifications', exact: true });
/** The panel's element, also while it is closing (inert and hidden from the accessibility tree). */
const panel = (page: Page) => page.locator('[data-cloudlet-center]');

/** The package's numbers: the strongest radius, the reach past the column, the column's width, the blur layers. */
const BLUR = 16;
const REACH = 160;
const COLUMN = 392;
const LAYERS = 4;
/** The zone the blur layers share: the reach and 90 px into the column. */
const ZONE = REACH + 90;
/**
 * Share of the background in the tone: over blur layers in a light center (these tests' pages are
 * light unless one says otherwise) and in a dark one, and without blur layers (`tint`).
 */
const BLUR_TINT = 0.38;
const BLUR_TINT_DARK = 0.58;
const TINT = 0.7;

async function open(page: Page, query = '') {
  await openRoute(page, `/?fixture=center${query}`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Center on the app\'s list');
}
/** Opens the drawer with the bell and waits until the spring has settled and the layers are whole. */
async function openCenter(page: Page) {
  await bell(page).click();
  await expect(dialog(page)).toBeVisible();
  await settled(page);
}
async function settled(page: Page) {
  await expect.poll(async () => {
    const frame = await read(page);
    return frame.offset === 0 && frame.layers.every(layer => layer.opacity === 1);
  }, { timeout: 10_000 }).toBe(true);
}
async function closed(page: Page) {
  await expect(dialog(page)).toBeHidden();
  await expect(panel(page)).toHaveCount(0);
}
const isWebKit = (info: TestInfo) => info.project.name === 'webkit';
/** Blur layers the engine gets by default: one in an Apple engine, four elsewhere. */
const layerCount = (info: TestInfo) => isWebKit(info) ? 1 : LAYERS;

interface Layer {
  /** `data-cloudlet-layer`: 0 at the edge, the strongest. */
  level: number;
  left: number; right: number; width: number;
  display: string; visibility: string; opacity: number;
  /** The `backdrop-filter` radius in px, 0 for none. */
  radius: number;
  mask: string; contain: string; pointer: string;
}
interface Frame {
  /** The panel is in the document. */
  present: boolean;
  backdrop: string | null; layersAttr: string | null; side: string | null;
  root: number;
  container: { left: number; right: number; width: number; opacity: number; hidden: string | null; pointer: string; display: string } | null;
  column: number;
  layers: Layer[];
  tone: { display: string; visibility: string; opacity: number; share: number | null; last: boolean } | null;
  /** Horizontal offset of the column's first item from its place at rest, CSS px (null without one). */
  offset: number | null;
}

/**
 * Reads the backdrop in the page. Shared by `read` and the per-frame sampler below, which takes it
 * into the page as source text: one definition of what a frame of the backdrop is.
 */
function readBackdrop(): Frame {
  const root = document.querySelector<HTMLElement>('[data-cloudlet-center]');
  const round = (value: number) => Math.round(value * 100) / 100;
  if (!root) return { present: false, backdrop: null, layersAttr: null, side: null, root: 1, container: null, column: 1, layers: [], tone: null, offset: null };
  const container = root.querySelector<HTMLElement>(':scope > .cloudlet-center-backdrop');
  const box = container?.getBoundingClientRect();
  const tone = container?.querySelector<HTMLElement>(':scope > .cloudlet-center-tone');
  const toneStyle = tone ? getComputedStyle(tone) : null;
  const share = toneStyle?.backgroundImage.match(/\/\s*([\d.]+)\s*\)/);
  const first = root.querySelector('.cloudlet-center-list > li, .cloudlet-center-empty');
  const stack = root.querySelector('.cloudlet-center-stack');
  return {
    present: true,
    backdrop: root.getAttribute('data-backdrop'), layersAttr: root.getAttribute('data-backdrop-layers'), side: root.getAttribute('data-side'),
    root: Number(getComputedStyle(root).opacity),
    container: container && box ? {
      left: round(box.left), right: round(box.right), width: round(box.width), opacity: Number(getComputedStyle(container).opacity),
      hidden: container.getAttribute('aria-hidden'), pointer: getComputedStyle(container).pointerEvents, display: getComputedStyle(container).display,
    } : null,
    column: Number(getComputedStyle(root.querySelector('.cloudlet-center-column')!).opacity),
    layers: [...root.querySelectorAll<HTMLElement>('.cloudlet-center-blur')].map(layer => {
      const rect = layer.getBoundingClientRect();
      const style = getComputedStyle(layer);
      const radius = style.backdropFilter.match(/blur\(([\d.]+)px\)/);
      return {
        level: Number(layer.dataset['cloudletLayer']), left: round(rect.left), right: round(rect.right), width: round(rect.width),
        display: style.display, visibility: style.visibility, opacity: Number(style.opacity), radius: radius ? Number(radius[1]) : 0,
        mask: style.maskImage, contain: style.contain, pointer: style.pointerEvents,
      };
    }),
    tone: tone && toneStyle ? {
      display: toneStyle.display, visibility: toneStyle.visibility, opacity: Number(toneStyle.opacity),
      share: share ? Number(share[1]) : null, last: tone === container!.lastElementChild,
    } : null,
    offset: first && stack ? Math.round(first.getBoundingClientRect().left - stack.getBoundingClientRect().left - parseFloat(getComputedStyle(stack).paddingLeft)) : null,
  };
}
const read = (page: Page) => page.evaluate(readBackdrop);

/** The flag on `window` that keeps the sampler reading while the test's `act` runs. */
const ACTING = '__centerBackdropActing';
/** The longest a sampler reads, whatever its `until` says: past it the checks fail on what it read. */
const SAMPLE_LIMIT = 10_000;
/** A frame of the open center at rest: the drawer in place and every layer whole. */
const atRest = (frame: Frame) => frame.present && frame.offset === 0 && frame.layers.every(layer => layer.opacity === 1);
const gone = (frame: Frame) => !frame.present;

/**
 * Reads the backdrop every animation frame while `act` runs (a click, keys, or events dispatched in
 * the page), then on for at least `min` ms from the start and until a frame meets `until` — the end
 * of the motion, however few frames the renderer gives it. The sampler goes into the page as an
 * expression: the page's CSP rightly refuses `eval` and `new Function`, the protocol's own
 * evaluation is not subject to it; `until` goes in as source text too, so it reads only its frame.
 */
async function sample(page: Page, act: () => Promise<unknown>, { min = 0, until }: { min?: number; until?: (frame: Frame) => boolean } = {}): Promise<Frame[]> {
  await page.evaluate(flag => { (window as unknown as Record<string, unknown>)[flag] = true; }, ACTING);
  const sampler = page.evaluate(`(async () => {
    const readFrame = ${readBackdrop.toString()};
    const until = ${until ? until.toString() : '() => true'};
    const frames = [];
    const start = performance.now();
    while (performance.now() - start < ${SAMPLE_LIMIT}) {
      await new Promise(resolve => requestAnimationFrame(resolve));
      const frame = readFrame();
      frames.push(frame);
      if (!window[${JSON.stringify(ACTING)}] && performance.now() - start >= ${min} && until(frame)) break;
    }
    return frames;
  })()`) as Promise<Frame[]>;
  const acted = act().finally(() => page.evaluate(flag => { (window as unknown as Record<string, unknown>)[flag] = false; }, ACTING));
  const [frames] = await Promise.all([sampler, acted]);
  return frames;
}
/**
 * A trackpad stream over `target`, one event per animation frame: slow fingers. (Events dispatched
 * in one go arrive as a burst, released at the capped speed.)
 */
const trackpad = (target: Locator, deltas: readonly number[]) => target.evaluate(async (element, list) => {
  for (const deltaX of list) {
    element.dispatchEvent(new WheelEvent('wheel', { deltaX, deltaY: 0, bubbles: true, cancelable: true, composed: true }));
    await new Promise(resolve => requestAnimationFrame(resolve));
  }
}, deltas);
/**
 * Scrolls `target` (the window for the document's root) by `step` px in each of `frames` animation
 * frames: the distance is the test's, whatever the renderer's frame rate.
 */
const scrollEveryFrame = (target: Locator, step: number, frames: number) => target.evaluate(async (element, { step, frames }) => {
  for (let frame = 0; frame < frames; frame += 1) {
    if (element === document.documentElement) scrollBy(0, step); else element.scrollTop += step;
    await new Promise(resolve => requestAnimationFrame(resolve));
  }
}, { step, frames });

/** Each blur layer's box is the same in every frame it is drawn in. */
function expectStill(frames: Frame[], reference: Layer[]) {
  for (const frame of frames) {
    for (const layer of frame.layers) {
      const rest = reference.find(item => item.level === layer.level)!;
      expect(layer.left, `layer ${layer.level}`).toBeCloseTo(rest.left, 0);
      expect(layer.width, `layer ${layer.level}`).toBeCloseTo(rest.width, 0);
    }
  }
}

test.afterEach(async ({ page }, info) => finishAudit(page, info, 'center-backdrop-audit'));

test('blur draws masked blur layers under the tone — four, one in WebKit — tint only the tone, none no backdrop', async ({ page }, info) => {
  await open(page);
  await openCenter(page);
  const width = page.viewportSize()!.width;
  const frame = await read(page);
  expect(frame.backdrop).toBe('blur');
  expect(frame.layersAttr).toBe(String(layerCount(info)));
  // The container: at the right edge, the column and the reach wide, hidden from assistive technology
  // and the pointer; the tone is its last layer, over the blur.
  expect(frame.container).toMatchObject({ right: width, width: COLUMN + REACH, hidden: 'true', pointer: 'none', opacity: 1 });
  expect(frame.tone).toMatchObject({ last: true, display: 'block', share: BLUR_TINT });
  expect(frame.layers).toHaveLength(layerCount(info));
  for (const layer of frame.layers) {
    expect(layer).toMatchObject({ display: 'block', visibility: 'visible', opacity: 1, contain: 'strict', pointer: 'none' });
    expect(layer.mask).toContain('linear-gradient');
  }
  if (isWebKit(info)) {
    // One layer at 0.7 of the radius over the whole zone, to the screen's edge.
    expect(frame.layers[0]).toMatchObject({ level: 0, right: width });
    expect(frame.layers[0]!.radius).toBeCloseTo(BLUR * 0.7, 1);
    expect(frame.layers[0]!.left).toBeCloseTo(frame.container!.left, 0);
  } else {
    expectProgressive(frame, width, 'right');
  }

  // The same mirrored at the left edge.
  await open(page, '&side=left');
  await openCenter(page);
  const left = await read(page);
  expect(left.container).toMatchObject({ left: 0, width: COLUMN + REACH });
  expect(left.layers).toHaveLength(layerCount(info));
  if (!isWebKit(info)) expectProgressive(left, width, 'left');
  else expect(left.layers[0]!.left).toBe(0);

  // The laboratory's layer switch reaches every engine through motion.overrides.backdrop.
  await open(page, `&layers=${isWebKit(info) ? 'progressive' : 'single'}`);
  await openCenter(page);
  const switched = await read(page);
  expect(switched.layers).toHaveLength(isWebKit(info) ? LAYERS : 1);
  expect(switched.layersAttr).toBe(isWebKit(info) ? String(LAYERS) : '1');

  await open(page, '&backdrop=tint');
  await openCenter(page);
  const tint = await read(page);
  expect(tint.backdrop).toBe('tint');
  expect(tint.layersAttr).toBeNull();
  expect(tint.layers).toEqual([]);
  expect(tint.container).toMatchObject({ right: width, width: COLUMN + REACH });
  expect(tint.tone).toMatchObject({ display: 'block', share: TINT });

  await open(page, '&backdrop=none');
  await openCenter(page);
  const none = await read(page);
  expect(none.backdrop).toBe('none');
  expect(none.container).toBeNull();
  expect(none.tone).toBeNull();
});

/**
 * Four layers in boxes no wider than their bands: the zone splits into four steps, the layer `k`
 * steps from the edge starts `3 - k` steps from the band's inner side and spans three, the strongest
 * reaches the screen's edge; the radius doubles towards the edge.
 */
function expectProgressive(frame: Frame, width: number, side: 'left' | 'right') {
  const step = ZONE / LAYERS;
  const container = frame.container!;
  const fromEdge = (layer: Layer) => side === 'right' ? width - layer.right : layer.left;
  const fromInner = (layer: Layer) => side === 'right' ? layer.left - container.left : container.right - layer.right;
  for (const layer of frame.layers) {
    expect(layer.radius, `layer ${layer.level}`).toBeCloseTo(BLUR / 2 ** layer.level, 2);
    expect(fromInner(layer), `layer ${layer.level}`).toBeCloseTo((LAYERS - 1 - layer.level) * step, 0);
    if (layer.level === 0) expect(fromEdge(layer)).toBeCloseTo(0, 0);
    else expect(layer.width, `layer ${layer.level}`).toBeCloseTo(3 * step, 0);
  }
  // Nearer the edge, stronger.
  const byEdge = [...frame.layers].sort((a, b) => fromEdge(a) - fromEdge(b));
  for (let index = 1; index < byEdge.length; index += 1) expect(byEdge[index]!.radius).toBeLessThan(byEdge[index - 1]!.radius);
  // Together the boxes are the container and two steps for each layer but the strongest wide: 927 px,
  // where four full-width layers would be 2208.
  const area = frame.layers.reduce((sum, layer) => sum + layer.width, 0);
  expect(Math.abs(area - (container.width + 2 * (LAYERS - 1) * step))).toBeLessThan(LAYERS);
  expect(area).toBeLessThan(container.width * LAYERS * 0.5);
}

/** The tokens as the center's root computes them. */
const tokensOf = (page: Page) => panel(page).evaluate(root => {
  const style = getComputedStyle(root);
  const token = (name: string) => style.getPropertyValue(name).trim();
  return { blur: token('--cloudlet-center-blur'), reach: token('--cloudlet-center-backdrop-reach'), blurTint: token('--cloudlet-center-blur-tint'), tint: token('--cloudlet-center-tint') };
});

test('the tone over the blur follows the center\'s theme, the tone of tint does not; the laboratory\'s Default leaves it to the package and a preset\'s own tone holds in both themes', async ({ page }) => {
  // A light center: forced, and the system's.
  for (const query of ['', '&theme=light']) {
    await open(page, query);
    await openCenter(page);
    expect(await tokensOf(page), query).toEqual({ blur: `${BLUR}px`, reach: `${REACH}px`, blurTint: '38%', tint: '70%' });
    expect((await read(page)).tone, query).toMatchObject({ share: BLUR_TINT });
  }
  // A dark one, forced on a light system.
  await open(page, '&theme=dark');
  await openCenter(page);
  expect(await tokensOf(page)).toEqual({ blur: `${BLUR}px`, reach: `${REACH}px`, blurTint: '58%', tint: '70%' });
  expect((await read(page)).tone).toMatchObject({ share: BLUR_TINT_DARK });

  // The system's dark scheme: `system` follows it, `light` does not.
  await page.emulateMedia({ colorScheme: 'dark' });
  await open(page);
  await openCenter(page);
  expect(await tokensOf(page)).toMatchObject({ blurTint: '58%', tint: '70%' });
  expect((await read(page)).tone).toMatchObject({ share: BLUR_TINT_DARK });
  // The laboratory's knob shows the package's tone for the theme, and its numbers name both.
  const section = page.getByTestId('center-backdrop');
  await expect(section).toHaveAttribute('data-preset', 'default');
  await expect(section.getByRole('slider', { name: /^Tone over the blur/ })).toHaveValue('58');
  await expect(section.getByTestId('center-backdrop-by-theme')).toHaveText('· the package’s, dark theme');
  await expect(page.getByTestId('center-backdrop-summary')).toContainText('--cloudlet-center-blur-tint: 58%; /* the package\'s, by theme: 38% light, 58% dark */');
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(section.getByRole('slider', { name: /^Tone over the blur/ })).toHaveValue('38');
  await expect.poll(async () => (await read(page)).tone?.share).toBe(BLUR_TINT);
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect.poll(async () => (await read(page)).tone?.share).toBe(BLUR_TINT_DARK);
  // The tone of tint is one for both themes.
  await open(page, '&backdrop=tint');
  await openCenter(page);
  expect((await read(page)).tone).toMatchObject({ share: TINT });
  await open(page, '&theme=light');
  await openCenter(page);
  expect(await tokensOf(page)).toMatchObject({ blurTint: '38%' });

  // A preset with a tone of its own writes it for both themes; Default gives the tone back to the theme.
  for (const theme of ['dark', 'light'] as const) {
    await open(page, `&theme=${theme}`);
    await page.locator('[data-backdrop-preset="lean"]').click();
    await expect(page.getByTestId('center-backdrop')).toHaveAttribute('data-preset', 'lean');
    await openCenter(page);
    expect(await tokensOf(page), theme).toEqual({ blur: `${BLUR}px`, reach: `${REACH}px`, blurTint: '30%', tint: '45%' });
    expect((await read(page)).tone, theme).toMatchObject({ share: 0.3 });
    await page.keyboard.press('Escape');
    await closed(page);
    await page.locator('[data-backdrop-preset="default"]').click();
    await expect(page.getByTestId('center-backdrop')).toHaveAttribute('data-preset', 'default');
    await openCenter(page);
    expect(await tokensOf(page), theme).toMatchObject({ blurTint: theme === 'dark' ? '58%' : '38%', tint: '70%' });
    await page.keyboard.press('Escape');
    await closed(page);
  }
});

// ---------------------------------------------------------------------------------------------
// Pixels from a video frame.

/** Vertical stripes 12/12 px over the first screen, solid green under it, three screens in all; the tone hidden. */
const UNDERLAY = `
  .backdrop-underlay { position: absolute; left: 0; top: 0; width: 100%; height: 300vh; pointer-events: none;
    background: repeating-linear-gradient(90deg, #000 0 12px, #fff 12px 24px) 0 0 / 100% 100vh no-repeat, rgb(32, 160, 96); }
  .cloudlet-center .cloudlet-center-tone { display: none !important; }`;
const VIDEO = { width: 1280, height: 720 };

interface Region { x: number; y: number; width: number; height: number }
/**
 * A region's mean colour, and the σ of its luminance about the region's straight trend across x:
 * the stripes left, not a smooth shading. (WebKit on Linux blurs the page's edge into the dark: its
 * last 16 px towards the screen's edge darken smoothly, which a plain σ would count as stripes.)
 */
interface Stats { mean: number[]; sigma: number }

/**
 * Opens a page in a fresh context that records a video, runs `scene`, holds still and closes it;
 * then decodes the video's last frame in a blank Chromium page and returns the mean colour and the σ
 * of luminance of each region (CSS px of a 1280 × 720 window at scale 1). WebKit on Linux records
 * the blur as it paints it, but draws a decoded WebM frame to a canvas as black: Chromium's decoder
 * draws it on every platform, so the frame is read there, for every project alike.
 */
async function videoFrame(browser: Browser, info: TestInfo, name: string, scene: (page: Page) => Promise<void>, regions: Region[]): Promise<Stats[]> {
  const context = await browser.newContext({
    viewport: VIDEO, deviceScaleFactor: 1, baseURL: info.project.use.baseURL ?? 'http://127.0.0.1:4173',
    recordVideo: { dir: info.outputPath(`video-${name}`), size: VIDEO },
  });
  let path: string;
  try {
    const page = await context.newPage();
    await scene(page);
    // The last frames of the video are the scene at rest.
    await page.waitForTimeout(700);
    await finishAudit(page, info, `center-backdrop-${name}-audit`);
    path = await page.video()!.path();
  } finally {
    await context.close();
  }
  const video = await readFile(path);
  const decoder = browser.browserType().name() === 'chromium' ? null : await chromium.launch();
  const reader = await (decoder ?? browser).newContext();
  try {
    const blank = await reader.newPage();
    const { stats, png } = await blank.evaluate(async ({ base64, regions }) => {
      const bytes = Uint8Array.from(atob(base64), char => char.charCodeAt(0));
      const element = document.createElement('video');
      element.muted = true;
      element.src = URL.createObjectURL(new Blob([bytes], { type: 'video/webm' }));
      await new Promise((resolve, reject) => { element.onloadedmetadata = resolve; element.onerror = () => reject(new Error(`video: ${element.error?.code}`)); });
      element.currentTime = Math.max(0, element.duration - 0.25);
      await new Promise(resolve => { element.onseeked = resolve; });
      const canvas = document.createElement('canvas');
      canvas.width = element.videoWidth;
      canvas.height = element.videoHeight;
      const context = canvas.getContext('2d', { willReadFrequently: true })!;
      context.drawImage(element, 0, 0);
      const stats = regions.map(({ x, y, width, height }) => {
        const { data } = context.getImageData(x, y, width, height);
        let red = 0, green = 0, blue = 0, luma = 0, square = 0, column = 0, columnSquare = 0, product = 0;
        for (let index = 0; index < data.length; index += 4) {
          red += data[index]!; green += data[index + 1]!; blue += data[index + 2]!;
          const value = 0.2126 * data[index]! + 0.7152 * data[index + 1]! + 0.0722 * data[index + 2]!;
          const at = (index / 4) % width;
          luma += value; square += value * value;
          column += at; columnSquare += at * at; product += at * value;
        }
        const count = data.length / 4;
        // Variance of luminance less the share its straight fit across x explains.
        const variance = square / count - (luma / count) ** 2;
        const spread = columnSquare / count - (column / count) ** 2;
        const covariance = product / count - (column / count) * (luma / count);
        const trend = spread > 0 ? covariance ** 2 / spread : 0;
        return { mean: [red / count, green / count, blue / count], sigma: Math.sqrt(Math.max(0, variance - trend)) };
      });
      return { stats, png: canvas.toDataURL('image/png') };
    }, { base64: video.toString('base64'), regions });
    await info.attach(`${name}.png`, { body: Buffer.from(png.split(',')[1]!, 'base64'), contentType: 'image/png' });
    return stats;
  } finally {
    await reader.close();
    await decoder?.close();
  }
}

/** The lab with the underlay and the center open over it, the tone hidden so only the blur shows. */
async function underlay(page: Page, query = '') {
  await open(page, query);
  await page.evaluate(css => {
    // A constructed sheet: the page's CSP admits no <style> without its nonce.
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(css);
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    const layer = document.createElement('div');
    layer.className = 'backdrop-underlay';
    document.body.append(layer);
  }, UNDERLAY);
  await openCenter(page);
}

test('over a striped page the blur is strongest at the edge and fades out towards the band\'s inner side without a line (video frame)', async ({ browser }, info) => {
  test.setTimeout(60_000);
  // 24 px columns (one period of the stripes) from the screen's edge inwards across the band, and a
  // reference far from it; rows below the panel's heading and empty line.
  const columns = Array.from({ length: 28 }, (_, index) => ({ x: VIDEO.width - (index + 1) * 24, y: 360, width: 24, height: 120 }));
  const reference = { x: 48, y: 360, width: 240, height: 120 };
  const stats = await videoFrame(browser, info, 'profile', page => underlay(page), [reference, ...columns]);
  const sharp = stats[0]!.sigma;
  expect(sharp).toBeGreaterThan(100);
  // σ of each column over σ of the sharp page: 0 is flat, 1 is sharp.
  const profile = stats.slice(1).map(item => Math.round(item.sigma / sharp * 100) / 100);
  await info.attach('profile.json', { body: JSON.stringify({ project: info.project.name, columns: '24 px from the edge inwards', profile }), contentType: 'application/json' });
  // Flat at the edge, sharp past the band's inner side (552 px from the edge), and every step on the
  // way small: stronger towards the edge, no hard line where one layer gives way to the next.
  expect(Math.max(...profile.slice(0, 2))).toBeLessThan(0.15);
  expect(Math.min(...profile.slice(-2))).toBeGreaterThan(0.85);
  for (let index = 1; index < profile.length; index += 1) {
    expect(profile[index]!, `column ${index}`).toBeGreaterThanOrEqual(profile[index - 1]! - 0.1);
    expect(profile[index]! - profile[index - 1]!, `column ${index}`).toBeLessThan(0.3);
  }
});

test('after the page scrolls under the open center, the blur shows the new page, not a stale picture (video frame)', async ({ browser }, info) => {
  test.setTimeout(60_000);
  // Under the strongest layer near the edge, and the same rows of the page far from the band.
  const under = { x: VIDEO.width - 300, y: 300, width: 280, height: 200 };
  const away = { x: 48, y: 300, width: 240, height: 200 };
  const stats = await videoFrame(browser, info, 'scrolled', async tab => {
    await underlay(tab);
    // Stripes under the layer now; a wheel over the page scrolls it a screen and a half, onto green.
    await tab.mouse.move(200, 400);
    for (let step = 0; step < 9; step += 1) await tab.mouse.wheel(0, VIDEO.height / 6);
    await expect.poll(() => tab.evaluate(() => scrollY)).toBeGreaterThanOrEqual(VIDEO.height * 1.4);
    await expect(dialog(tab)).toBeVisible();
  }, [away, under]);
  const [plain, blurred] = stats as [Stats, Stats];
  await info.attach('scrolled.json', { body: JSON.stringify({ project: info.project.name, plain, blurred }), contentType: 'application/json' });
  // The page there is solid green (the video's colours drift a little by engine, so green by its
  // channels rather than by value); under the layer the same green, flat — the stripes would leave grey.
  expect(plain.sigma).toBeLessThan(6);
  expect(plain.mean[1]! - plain.mean[0]!).toBeGreaterThan(50);
  expect(plain.mean[1]! - plain.mean[2]!).toBeGreaterThan(25);
  expect(blurred.sigma).toBeLessThan(6);
  blurred.mean.forEach((value, channel) => expect(Math.abs(value - plain.mean[channel]!), `channel ${channel}`).toBeLessThan(16));
});

// ---------------------------------------------------------------------------------------------
// Where blur gives way to the tone.

/** Every element of the document that would draw a backdrop filter. */
const filtered = (page: Page) => page.evaluate(() => [...document.querySelectorAll('*')]
  .filter(element => element.getClientRects().length > 0 && !['none', ''].includes(getComputedStyle(element).backdropFilter))
  .map(element => element.className));

test('in a 375 px window the center keeps the tone and nothing draws a backdrop filter', async ({ page }, info) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await open(page);
  await openCenter(page);
  const frame = await read(page);
  // The phone is CSS: the root still says what the app asked for.
  expect(frame.backdrop).toBe('blur');
  expect(frame.layersAttr).toBe(String(layerCount(info)));
  expect(frame.layers.every(layer => layer.display === 'none')).toBe(true);
  expect(frame.tone).toMatchObject({ display: 'block', share: TINT });
  expect(frame.container).toMatchObject({ left: 0, width: 375 });
  expect(await filtered(page)).toEqual([]);
});

test('the app\'s reduced transparency — data-reduced-transparency on an ancestor, live, or backdrop="tint" — gives the tone', async ({ page }, info) => {
  // The laboratory's switch sets the attribute on <html> before the center opens: no blur layer at all.
  await open(page, '&transparency=1');
  await expect(page.locator('html')).toHaveAttribute('data-reduced-transparency', '');
  await openCenter(page);
  let frame = await read(page);
  expect(frame).toMatchObject({ backdrop: 'tint', layersAttr: null, layers: [] });
  expect(frame.tone).toMatchObject({ display: 'block', share: TINT });
  expect(await filtered(page)).toEqual([]);

  // On <body> while the center is open, and taken off again.
  await open(page);
  await openCenter(page);
  expect((await read(page)).layers).toHaveLength(layerCount(info));
  await page.evaluate(() => document.body.setAttribute('data-reduced-transparency', 'yes'));
  await expect.poll(async () => (await read(page)).backdrop).toBe('tint');
  frame = await read(page);
  expect(frame.layers).toEqual([]);
  expect(frame.tone).toMatchObject({ share: TINT });
  await page.evaluate(() => document.body.removeAttribute('data-reduced-transparency'));
  await expect.poll(async () => (await read(page)).layers.length).toBe(layerCount(info));
  frame = await read(page);
  expect(frame).toMatchObject({ backdrop: 'blur', layersAttr: String(layerCount(info)) });
  expect(frame.tone).toMatchObject({ share: BLUR_TINT });

  // The prop: tint, whatever the attribute says.
  await open(page, '&backdrop=tint&transparency=1');
  await openCenter(page);
  expect(await read(page)).toMatchObject({ backdrop: 'tint', layers: [] });
});

test('the controls on a backdrop are solid pills, armed and not; with none they stay translucent', async ({ page }) => {
  /** The alpha of each control's computed background: 1 when the page cannot show through. */
  const alphas = () => panel(page).evaluate(root => Object.fromEntries(['clear-all', 'dismiss', 'show-less', 'group-clear'].map(part => {
    const element = root.querySelector(`.cloudlet-center-${part}`);
    const colour = element ? getComputedStyle(element).backgroundColor : '';
    const alpha = /\/\s*([\d.]+%?)\s*\)$/u.exec(colour)?.[1] ?? /^rgba\([^,]+,[^,]+,[^,]+,\s*([\d.]+)\)$/u.exec(colour)?.[1] ?? (colour ? '1' : 'none');
    return [part, alpha.endsWith('%') ? Number.parseFloat(alpha) / 100 : Number(alpha)];
  })));
  for (const backdrop of ['blur', 'tint', 'none'] as const) {
    await open(page, backdrop === 'blur' ? '' : `&backdrop=${backdrop}`);
    await bell(page).click();
    await expect(dialog(page)).toBeVisible();
    await labButton(page, 'Deploys ×3').click();
    const more = dialog(page).getByRole('button', { name: 'Deploys · 2 more', exact: true });
    await more.click();
    await expect(dialog(page).locator('.cloudlet-center-show-less')).toBeVisible();
    await page.mouse.move(2, 2);
    const solid = backdrop !== 'none';
    for (const alpha of Object.values(await alphas())) {
      if (solid) expect(alpha).toBe(1);
      else expect(alpha).toBeLessThan(0.2);
    }
    // Armed, Clear all keeps its error tint, solid on a backdrop too.
    await dialog(page).locator('.cloudlet-center-clear-all').click();
    await expect(dialog(page).locator('.cloudlet-center-clear-all')).toHaveAttribute('data-armed', 'true');
    await page.mouse.move(2, 2);
    const armed = (await alphas())['clear-all']!;
    if (solid) expect(armed).toBe(1);
    else expect(armed).toBeLessThan(0.3);
  }
});

test('the system\'s prefers-reduced-transparency (Chromium) hides the blur layers and shows the tone of tint', async ({ page, browserName, context }) => {
  test.skip(browserName !== 'chromium', 'Only Chromium emulates prefers-reduced-transparency, through the DevTools protocol.');
  const client = await context.newCDPSession(page);
  await client.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-transparency', value: 'reduce' }] });
  await open(page);
  expect(await page.evaluate(() => matchMedia('(prefers-reduced-transparency: reduce)').matches)).toBe(true);
  await openCenter(page);
  const frame = await read(page);
  // CSS, not the attribute: the root says blur and the layers stay in the document, undrawn.
  expect(frame).toMatchObject({ backdrop: 'blur', layersAttr: String(LAYERS) });
  expect(frame.layers).toHaveLength(LAYERS);
  expect(frame.layers.every(layer => layer.display === 'none')).toBe(true);
  expect(frame.tone).toMatchObject({ display: 'block', share: TINT });
  expect(await filtered(page)).toEqual([]);
});

test('forced colours (Chromium): no backdrop, the column is solid Canvas under blur and tint; nothing under none', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'forcedColors is emulated in Chromium.');
  await page.emulateMedia({ forcedColors: 'active', colorScheme: 'light' });
  const columnOf = () => page.evaluate(() => {
    const root = document.querySelector('[data-cloudlet-center]')!;
    return { background: getComputedStyle(root.querySelector('.cloudlet-center-column')!).backgroundColor, heading: getComputedStyle(root.querySelector('.cloudlet-center-heading')!).color };
  });
  for (const backdrop of ['blur', 'tint'] as const) {
    await open(page, backdrop === 'tint' ? '&backdrop=tint' : '');
    await openCenter(page);
    const frame = await read(page);
    expect(frame.container?.display, backdrop).toBe('none');
    expect(await filtered(page)).toEqual([]);
    expect(await columnOf(), backdrop).toEqual({ background: 'rgb(255, 255, 255)', heading: 'rgb(0, 0, 0)' });
  }
  await open(page, '&backdrop=none');
  await openCenter(page);
  expect((await read(page)).container).toBeNull();
  expect((await columnOf()).background).toMatch(/^rgba\(.*, 0\)$/);
});

// ---------------------------------------------------------------------------------------------
// Motion.

test('the blur layers stand still while the drawer opens, follows a swipe and the page scrolls; their opacity follows the drawer, and a closed center draws no blur', async ({ page }, info) => {
  await open(page, '&page=busy');
  await expect(page.getByTestId('center-busy')).toBeVisible();
  // Opening: from hidden at the first frame to whole once the drawer is in place, never moving.
  const opening = await sample(page, () => bell(page).click(), { min: 900, until: atRest });
  await expect(dialog(page)).toBeVisible();
  await settled(page);
  const rest = await read(page);
  expect(rest.layers).toHaveLength(layerCount(info));
  // At least the first frame and the last; the checks below name the others they need. (At 60 Hz the
  // opening is a dozen frames, in WebKit on Linux two or three.)
  const drawn = opening.filter(frame => frame.present && frame.layers.length);
  expect(drawn.length).toBeGreaterThan(1);
  expectStill(drawn, rest.layers);
  const opacities = drawn.map(frame => frame.layers[0]!.opacity);
  expect(opacities[0]).toBeLessThan(0.5);
  for (let index = 1; index < opacities.length; index += 1) expect(opacities[index]!).toBeGreaterThanOrEqual(opacities[index - 1]! - 0.05);
  expect(opacities.at(-1)).toBe(1);
  // Every layer, the tone included, takes the same value in a frame; hidden at 0.
  for (const frame of drawn) {
    for (const layer of frame.layers) {
      expect(layer.opacity).toBe(frame.layers[0]!.opacity);
      if (layer.opacity === 0) expect(layer.visibility).toBe('hidden');
    }
    expect(frame.tone!.opacity).toBe(frame.layers[0]!.opacity);
    expect(frame.root).toBe(1);
    expect(frame.container!.opacity).toBe(1);
  }
  // While the drawer is still on its way, the layers are still partly transparent.
  const moving = drawn.filter(frame => (frame.offset ?? 0) > 40);
  expect(moving.length).toBeGreaterThan(0);
  for (const frame of moving) expect(frame.layers[0]!.opacity).toBeLessThan(1);

  // A trackpad stream towards the edge, short of the threshold: the layers pale under the fingers
  // and come back with the spring, in place.
  const swipe = await sample(page, () => trackpad(dialog(page).getByRole('heading', { level: 2 }), [-5, -5, -5, -5]), { min: 900, until: atRest });
  expectStill(swipe, rest.layers);
  const pale = Math.min(...swipe.map(frame => frame.layers[0]!.opacity));
  expect(pale).toBeLessThan(0.99);
  expect(pale).toBeGreaterThan(0.5);
  await settled(page);
  await expect(dialog(page)).toBeVisible();

  // The page scrolls under the open center: the layers neither move nor fade.
  const scrolling = await sample(page, () => scrollEveryFrame(page.locator('html'), 12, 24));
  expect(await page.evaluate(() => scrollY)).toBeGreaterThan(200);
  expectStill(scrolling, rest.layers);
  for (const frame of scrolling) for (const layer of frame.layers) expect(layer).toMatchObject({ opacity: 1, visibility: 'visible' });

  // Closing: the layers fade with the drawer, hidden at 0, and the panel leaves the document.
  const closing = await sample(page, () => page.keyboard.press('Escape'), { min: 900, until: gone });
  const leaving = closing.filter(frame => frame.present && frame.layers.length);
  expectStill(leaving, rest.layers);
  const fading = leaving.map(frame => frame.layers[0]!.opacity);
  for (let index = 1; index < fading.length; index += 1) expect(fading[index]!).toBeLessThanOrEqual(fading[index - 1]! + 0.05);
  const last = leaving.at(-1);
  if (last && closing.at(-1)!.present) expect(last.layers[0]).toMatchObject({ opacity: 0, visibility: 'hidden' });
  await closed(page);
  expect(await filtered(page)).toEqual([]);
});

for (const [name, setup] of [
  ['the system preference', async (page: Page) => { await page.emulateMedia({ reducedMotion: 'reduce' }); await open(page); }],
  ['the page switch (reducedMotion prop)', async (page: Page) => { await open(page, '&reduced=1'); }],
] as const) {
  test(`with reduced motion from ${name} the column and the backdrop's layers fade with one value, the root never`, async ({ page }, info) => {
    await setup(page);
    // The fade is 80 ms: five frames at 60 Hz, fewer on a loaded runner, and in WebKit on Linux, which
    // paints the blur in software, one frame can outlast it. At a tenth of the speed it lasts 800 ms,
    // so frames on the way are sampled even there, if only one or two.
    await page.getByTestId('center-motion').getByRole('button', { name: '×0.1', exact: true }).click();
    const opening = await sample(page, () => bell(page).click(), { min: 600, until: frame => frame.present && frame.column === 1 });
    await expect(dialog(page)).toBeVisible();
    await expect(panel(page)).toHaveAttribute('data-reduced-motion', 'true');
    const check = (frames: Frame[]) => {
      // Each frame drawn holds the rule below; the callers need one on the way (under 1) and the last.
      const drawn = frames.filter(frame => frame.present);
      expect(drawn.length).toBeGreaterThan(1);
      for (const frame of drawn) {
        // An opacity on the root would make it the blur's backdrop root and cut the page off.
        expect(frame.root).toBe(1);
        expect(frame.container!.opacity).toBe(1);
        for (const layer of frame.layers) expect(layer.opacity).toBe(frame.column);
        expect(frame.tone!.opacity).toBe(frame.column);
        // No travel under reduced motion.
        expect(frame.offset ?? 0).toBe(0);
      }
      return drawn.map(frame => frame.column);
    };
    const fadeIn = check(opening);
    expect(Math.min(...fadeIn)).toBeLessThan(1);
    expect(fadeIn.at(-1)).toBe(1);
    // The same backdrop at rest as without reduced motion.
    const rest = await read(page);
    expect(rest).toMatchObject({ backdrop: 'blur', layersAttr: String(layerCount(info)), root: 1, column: 1 });
    expect(rest.layers).toHaveLength(layerCount(info));
    for (const layer of rest.layers) expect(layer).toMatchObject({ display: 'block', visibility: 'visible', opacity: 1 });

    const closing = await sample(page, () => page.keyboard.press('Escape'), { min: 600, until: gone });
    const fadeOut = check(closing);
    expect(Math.min(...fadeOut)).toBeLessThan(1);
    await closed(page);
  });
}

test('scrollTint: the blur layers fade out while the page scrolls under the open center and come back after; the center\'s own list does not count', async ({ page }, info) => {
  await open(page, '&page=busy&scrollTint=1');
  await labButton(page, 'Fill 20').click();
  await expect(page.getByTestId('center-state')).toContainText('20 notifications');
  await openCenter(page);
  expect((await read(page)).layers).toHaveLength(layerCount(info));

  // The center's list scrolls: the blur stays.
  const list = await sample(page, () => scrollEveryFrame(panel(page).locator('.cloudlet-center-scroll'), 10, 12), { min: 300 });
  expect(await panel(page).locator('.cloudlet-center-scroll').evaluate(element => element.scrollTop)).toBeGreaterThan(50);
  for (const frame of list) for (const layer of frame.layers) expect(layer).toMatchObject({ opacity: 1, visibility: 'visible' });

  // The page scrolls on for 50 frames: mid-way the blur layers are out, the tone stays whole.
  const scrolling = await sample(page, () => scrollEveryFrame(page.locator('html'), 6, 50));
  expect(await page.evaluate(() => scrollY)).toBeGreaterThan(200);
  const middle = scrolling.filter((_, index) => index > scrolling.length / 2);
  expect(middle.length).toBeGreaterThan(5);
  for (const frame of middle) {
    for (const layer of frame.layers) expect(layer).toMatchObject({ opacity: 0, visibility: 'hidden' });
    expect(frame.tone).toMatchObject({ opacity: 1, visibility: 'visible' });
  }
  // Still: they come back, whole, with nothing left written.
  await expect.poll(async () => (await read(page)).layers.every(layer => layer.opacity === 1 && layer.visibility === 'visible'), { timeout: 2000 }).toBe(true);
  await expect(dialog(page)).toBeVisible();
});
