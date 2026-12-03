import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import type { GuideFixtureApi } from '../../apps/lab/src/guide-fixture.js';
import { finishAudit, nativeTab, openRoute } from './shell-audit.js';

// The Island guide (`?fixture=guide`, reduced motion so each step is at rest at once) from the
// keyboard and for screen readers: the landmark, F6 and Tab, the focus request of a tour a person
// started, the arrows and Escape, focus handed back, the polite live region and axe. Live-DOM
// delivery does not prove speech; VoiceOver is checked by hand.

declare global { interface Window { guideFixture?: GuideFixtureApi } }

const guide = (page: Page) => page.getByRole('region', { name: 'Lab tour' });
const counter = (page: Page) => guide(page).locator('.cloudlet-guide-header .cloudlet-guide-counter');
const action = (page: Page, name: string) => guide(page).getByRole('button', { name, exact: true });
const pageButton = (page: Page, name: string) => page.locator('main > section').getByRole('button', { name, exact: true });
const polite = (page: Page) => page.locator('[data-cloudlet-announcer="polite"]');

async function openFixture(page: Page) {
  await openRoute(page, '/?fixture=guide&reduced=1');
  await expect.poll(() => page.evaluate(() => Boolean(window.guideFixture))).toBe(true);
  await expect(polite(page)).toHaveCount(1);
}

test.afterEach(async ({ page }, info) => finishAudit(page, info, 'guide-audit'));

test('a tour started by a press takes focus on Next; the arrows page, Escape leaves and focus returns to the press', async ({ page }) => {
  await openFixture(page);
  await pageButton(page, 'Start tour').focus();
  await page.keyboard.press('Enter');
  await expect(action(page, 'Next')).toBeFocused();
  await expect(counter(page)).toHaveText('1/3');
  // Back is disabled on the first step: the arrow towards it does nothing.
  await page.keyboard.press('ArrowLeft');
  await expect(counter(page)).toHaveText('1/3');
  await page.keyboard.press('ArrowRight');
  await expect(counter(page)).toHaveText('2/3');
  await expect(action(page, 'Next')).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(counter(page)).toHaveText('1/3');
  await page.keyboard.press('Escape');
  await expect(guide(page)).toHaveCount(0);
  await expect(pageButton(page, 'Start tour')).toBeFocused();
});

test('a guide that opens on its own keeps focus in place; F6 jumps to it and back, Tab reaches it in its place', async ({ page }, info) => {
  const tab = await nativeTab(page, info);
  await openFixture(page);
  await pageButton(page, 'Pending').focus();
  await page.evaluate(() => window.guideFixture!.step(1));
  await expect(guide(page)).toBeVisible();
  await expect(pageButton(page, 'Pending')).toBeFocused();
  await page.keyboard.press('F6');
  await expect(action(page, 'Next')).toBeFocused();
  await page.keyboard.press('F6');
  await expect(pageButton(page, 'Pending')).toBeFocused();
  // The guide's buttons follow the page's last control in the tab order.
  await page.getByRole('button', { name: 'Reduced motion' }).focus();
  await page.keyboard.press(tab);
  await expect(action(page, 'Skip')).toBeFocused();
  await page.keyboard.press(tab);
  await expect(action(page, 'Back')).toBeFocused();
  // The app hides the guide: focus goes back to where it entered from.
  await page.evaluate(() => window.guideFixture!.hide());
  await expect(guide(page)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Reduced motion' })).toBeFocused();
});

test('the step is read in the polite region when it arrives and changes; a waiting step is busy; axe finds nothing', async ({ page }) => {
  await openFixture(page);
  await page.evaluate(() => window.guideFixture!.step(0));
  await expect(polite(page)).toHaveText('Create a project. 1/3. Projects keep your files, people and history together.');
  await page.evaluate(() => window.guideFixture!.step(2));
  await expect(polite(page)).toHaveText('Ship it. 3/3. Publish when you are ready.');
  await page.evaluate(() => window.guideFixture!.pending(true));
  await expect(guide(page)).toHaveAttribute('aria-busy', 'true');
  await expect(polite(page)).toHaveText('Ship it. 3/3. Publish when you are ready.');
  const results = await new AxeBuilder({ page }).include('.cloudlet-host').analyze();
  expect(results.violations.map(violation => violation.id)).toEqual([]);
});
