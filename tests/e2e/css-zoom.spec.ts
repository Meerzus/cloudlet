import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import type {} from '../../apps/lab/src/scenario-fixtures.js';
import { drag, finishAudit, idle, openRoute } from './shell-audit.js';

// A CSS `zoom` on the page (or two nested ones) scales the whole Island: the shell is measured in
// viewport pixels and drawn in CSS pixels, the heading morph and the swipes read viewport pixels too.
// Each case runs the same checks at a different zoom; 1 is the control. Offsets are read from
// bounding boxes (viewport pixels): Firefox reports a computed transform already multiplied by the zoom.

const host = (page: Page) => page.locator('.cloudlet-host');
const stack = (page: Page) => host(page).locator('.cloudlet-stack');
const pill = (page: Page) => host(page).locator('.cloudlet-pill');
const island = (page: Page) => page.getByRole('region', { name: 'Current notifications', exact: true });
const heading = (page: Page) => host(page).locator('.cloudlet-stack > .cloudlet-shell > .cloudlet-clip > .cloudlet-slide > .cloudlet-header > .cloudlet-heading');
const title = (page: Page) => island(page).locator('[data-cloudlet-title]');
const body = (page: Page) => island(page).locator('.cloudlet-clip > .cloudlet-slide > .cloudlet-body');
const current = async (page: Page) => (await page.evaluate(() => window.sliderFixture!.snapshot())).current;

/** The drawn shell (the SVG silhouette) against the layout box of its content, both in viewport pixels. */
async function fit(page: Page) {
  return host(page).evaluate(element => {
    const box = (selector: string) => element.querySelector(selector)!.getBoundingClientRect();
    const content = box('.cloudlet-stack');
    const drawn = box('.cloudlet-bg');
    const clip = box('.cloudlet-clip');
    const svg = element.querySelector('.cloudlet-bg')!;
    return { content: { width: content.width, height: content.height }, drawn: { width: drawn.width, height: drawn.height },
      clip: { width: clip.width, height: clip.height }, svgWidth: Number(svg.getAttribute('width')) };
  });
}

async function expectFit(page: Page, zoom: number) {
  const shape = await fit(page);
  // The silhouette covers its content, no more: within a pixel of the layout box.
  expect(Math.abs(shape.drawn.width - shape.content.width), JSON.stringify(shape)).toBeLessThan(1.5);
  expect(Math.abs(shape.drawn.height - shape.content.height), JSON.stringify(shape)).toBeLessThan(1.5);
  // The SVG's own width is in CSS pixels: the content's viewport width divided by the zoom.
  expect(Math.abs(shape.svgWidth - shape.content.width / zoom), JSON.stringify(shape)).toBeLessThan(1);
  return shape;
}

async function center(target: Locator) {
  const box = (await target.boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** Left edge of an element on screen, transforms included. */
const left = async (target: Locator) => (await target.boundingBox())!.x;

for (const { name, query, zoom, legacy } of [
  { name: 'no zoom', query: '', zoom: 1, legacy: false },
  { name: 'zoom 1.5 on the page', query: '&cssZoom=1.5', zoom: 1.5, legacy: false },
  { name: 'zoom 0.75 on the page', query: '&cssZoom=0.75', zoom: 0.75, legacy: false },
  { name: 'nested zooms (2 × 0.75)', query: '&cssZoom=nested', zoom: 1.5, legacy: false },
  // An engine without `currentCSSZoom` (WebKit on Linux has none): the host falls back to its own ratio.
  { name: 'zoom 1.5 without currentCSSZoom', query: '&cssZoom=1.5', zoom: 1.5, legacy: true },
]) {
  test.describe(name, () => {
    test.beforeEach(async ({ page }) => {
      if (legacy) await page.addInitScript(() => { Reflect.deleteProperty(Element.prototype, 'currentCSSZoom'); });
    });
    test.afterEach(async ({ page }, info) => finishAudit(page, info, 'css-zoom-audit'));

    async function openSlider(page: Page, extra = '') {
      await page.setViewportSize({ width: 1024, height: 768 });
      await openRoute(page, `/?fixture=slider${query}${extra}`);
      await expect(page.getByTestId('slider-state')).toHaveAttribute('data-state', 'island');
      await expect.poll(async () => (await page.evaluate(() => window.sliderFixture!.snapshot())).readable).toBe(true);
      await idle(page);
    }

    test('the shell matches its content open and collapsed, through slides and back', async ({ page }) => {
      await openSlider(page);
      if (legacy) expect(await page.evaluate(() => 'currentCSSZoom' in document.body)).toBe(false);
      // The host sits in the 1024 × 768 viewport as without zoom, only scaled: centred, its 16 px
      // gutter and its CSS width multiplied by the zoom.
      const frame = (await host(page).boundingBox())!;
      const cssWidth = await host(page).evaluate(element => (element as HTMLElement).offsetWidth);
      expect(cssWidth).toBeGreaterThan(300);
      expect(Math.abs(frame.width - cssWidth * zoom), JSON.stringify(frame)).toBeLessThan(1);
      expect(Math.abs(frame.x - (1024 - frame.width) / 2), JSON.stringify(frame)).toBeLessThan(1);
      expect(Math.abs(frame.y - 16 * zoom), JSON.stringify(frame)).toBeLessThan(1);
      expect(frame.y + frame.height).toBeLessThanOrEqual(768);
      const opened = await expectFit(page, zoom);
      // Open, the Island is wider than the pill but never wider than the page.
      expect(opened.content.width).toBeLessThanOrEqual(1024);

      await title(page).focus();
      await page.keyboard.press('ArrowRight');
      await expect(island(page).getByRole('group', { name: '2 of 3' })).toHaveAttribute('data-current', 'true');
      await idle(page);
      await expectFit(page, zoom);

      await page.keyboard.press('Escape');
      await expect(host(page)).toHaveAttribute('data-state', 'stack');
      await idle(page);
      const collapsed = await expectFit(page, zoom);
      expect(collapsed.content.width).toBeLessThan(opened.content.width);

      await pill(page).click();
      await expect(host(page)).toHaveAttribute('data-state', 'island');
      await idle(page);
      await expectFit(page, zoom);
    });

    test('the heading morph starts where the title was in the pill', async ({ page }) => {
      // Slow motion: the first frames of the morph show where the heading starts from.
      await openSlider(page, '&timeScale=0.1');
      await title(page).focus();
      await page.keyboard.press('Escape');
      await expect(host(page)).toHaveAttribute('data-state', 'stack');
      await idle(page);
      const before = (await heading(page).boundingBox())!;
      // Opened from the page and read two frames later, while the slowed morph has barely begun.
      const start = await page.evaluate(async () => {
        window.sliderFixture!.open();
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const box = document.querySelector('.cloudlet-stack > .cloudlet-shell > .cloudlet-clip > .cloudlet-slide > .cloudlet-header > .cloudlet-heading')!.getBoundingClientRect();
        return { x: box.x, y: box.y, width: box.width, height: box.height };
      });
      await expect(host(page)).toHaveAttribute('data-state', 'island');
      await idle(page);
      const end = (await heading(page).boundingBox())!;
      const travel = Math.hypot(end.x - before.x, end.y - before.y);
      // The heading really moves between the pill and the Island…
      expect(travel).toBeGreaterThan(8);
      // …and its first frame sits on the pill's title, not a zoom's worth off.
      expect(Math.hypot(start.x - before.x, start.y - before.y), JSON.stringify({ before, start, end })).toBeLessThan(Math.max(3, travel * 0.15));
    });

    test('a swipe follows the finger, springs back below the threshold and navigates past it; the trackpad navigates', async ({ page }) => {
      await openSlider(page);
      const rest = await stack(page).boundingBox();
      const bodyRest = await left(body(page));
      // 40 viewport pixels of finger travel move the content 40 viewport pixels.
      await drag(page, body(page), -40, 0, 4, 60, false);
      await expect(host(page)).toHaveAttribute('data-dragging', 'x');
      await expect.poll(async () => (await left(body(page))) - bodyRest).toBeLessThan(-30);
      expect((await left(body(page))) - bodyRest).toBeGreaterThan(-44);
      expect(await stack(page).boundingBox()).toEqual(rest);
      await page.mouse.up();
      await idle(page);
      expect(await current(page)).toBe('slide-3');
      expect(Math.abs((await left(body(page))) - bodyRest)).toBeLessThan(0.5);

      // Past the threshold: 60 % of the Island's width on screen, which is 60 % of its interface
      // width under any zoom (the rule commits past 40 %). A fixed 220 px is 147 interface px under
      // zoom 1.5, 35 % of the Island: short of the distance and, with the runner's ~33 ms between
      // moves, short of a flick, so whether it navigated depended on timing. The release velocity
      // under zoom is covered with exact timestamps in tests/react/gestures.test.tsx.
      await drag(page, body(page), -rest!.width * 0.6, 0, 8, 15);
      await expect.poll(() => current(page)).toBe('slide-2');
      await idle(page);
      await expectFit(page, zoom);

      // A horizontal trackpad flick over the Island navigates like a swipe. One event past the release
      // distance: a stream of small ones depends on the runner delivering each within the idle gap
      // that ends a trackpad gesture, and a zoomed page in WebKit on a CI runner takes longer.
      await body(page).hover();
      await page.mouse.wheel(240, 0);
      await expect.poll(() => current(page)).toBe('slide-1');
      await idle(page);
      await expectFit(page, zoom);
    });

    test('the collapsed pill follows a sideways drag and springs back below the threshold', async ({ page }) => {
      await openSlider(page);
      await title(page).focus();
      await page.keyboard.press('Escape');
      await expect(host(page)).toHaveAttribute('data-state', 'stack');
      await idle(page);
      const shell = host(page).locator('.cloudlet-stack > .cloudlet-shell');
      const shellRest = await left(shell);
      const { x, y } = await center(pill(page));
      await page.mouse.move(x, y);
      await page.mouse.down();
      for (let step = 1; step <= 4; step += 1) { await page.mouse.move(x + 6 * step, y); await page.waitForTimeout(80); }
      await expect(host(page)).toHaveAttribute('data-dragging', 'x');
      // 24 viewport pixels of travel, the same 24 on screen whatever the zoom.
      await expect.poll(async () => (await left(shell)) - shellRest).toBeGreaterThan(16);
      expect((await left(shell)) - shellRest).toBeLessThan(26);
      await page.mouse.up();
      await idle(page);
      expect(Math.abs((await left(shell)) - shellRest)).toBeLessThan(0.5);
      await expect(host(page)).toHaveAttribute('data-state', 'stack');
      expect(await page.evaluate(() => window.sliderFixture!.snapshot().stack.length)).toBe(3);
      await expectFit(page, zoom);
    });
  });
}
