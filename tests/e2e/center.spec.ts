import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { finishAudit, openRoute } from './shell-audit.js';

// `?fixture=center`: the notification center over the page's own list, through the laboratory's
// "Center" panel — notifications that arrive from a simulated REST endpoint and WebSocket, the
// unread count the page keeps and the center's `onRead`, actions, and how the page answers a
// dismiss or a clear: at once, after its "server", or never. The center never changes the list
// itself, and the Toaster stays apart from it.

const main = (page: Page) => page.getByRole('main');
const button = (page: Page, name: string) => main(page).getByRole('button', { name, exact: true });
const bell = (page: Page) => page.locator('.center-bell');
const dialog = (page: Page) => page.getByRole('dialog', { name: 'Notifications', exact: true });
const panel = (page: Page) => page.locator('[data-cloudlet-center]');
const cards = (page: Page) => dialog(page).getByRole('listitem');
const card = (page: Page, title: string) => cards(page).filter({ has: page.getByRole('heading', { level: 3, name: title, exact: true }) });
const titles = (page: Page) => panel(page).locator('.cloudlet-center-list > li h3').allTextContents();
const entries = (page: Page) => page.getByTestId('center-entry');
const state = (page: Page) => page.getByTestId('center-state');
const unread = (page: Page) => page.getByTestId('center-unread');
const log = (page: Page) => page.getByTestId('center-log');
const pills = (page: Page) => page.locator('.cloudlet-host:not([data-cloudlet-center]) .cloudlet-pill');

async function open(page: Page) {
  await openRoute(page, '/?fixture=center');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Center on the app\'s list');
}
async function openCenter(page: Page) {
  await bell(page).click();
  await expect(dialog(page)).toBeVisible();
  await expect(dialog(page).getByRole('heading', { level: 2, name: 'Notifications' })).toBeFocused();
}
/** How the page answers the center's dismiss and clear. */
async function confirm(page: Page, name: 'At once' | 'After the server · 800 ms' | 'Never') {
  await main(page).getByRole('radio', { name, exact: true }).check();
}
/** A trackpad stream away from the right edge over `target`, dispatched in one go: a 160 px flick. */
const flick = (target: Locator) => target.evaluate(async element => {
  for (let step = 0; step < 8; step += 1) element.dispatchEvent(new WheelEvent('wheel', { deltaX: 20, deltaY: 0, bubbles: true, cancelable: true, composed: true }));
  await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
});

test.afterEach(async ({ page }, info) => finishAudit(page, info, 'center-audit'));

test('REST fetch loads a page of older notifications; the panel lists the page\'s array newest first', async ({ page }) => {
  await open(page);
  await expect(page.getByTestId('center-empty')).toBeVisible();
  await button(page, 'Socket message').click();
  await button(page, 'REST fetch').click();
  await expect(button(page, 'Fetching…')).toBeDisabled();
  await expect(log(page)).toContainText('GET /notifications');
  await expect(log(page)).toContainText('200 · 3 notifications');
  await expect(state(page)).toContainText('4 notifications');
  await openCenter(page);
  // By time, whatever order the page keeps them in: the socket's message is now, the page is older.
  expect(await titles(page)).toEqual(['New comment', 'Invoice ready', 'Password changed', 'Welcome back']);
  await expect(card(page, 'Invoice ready').locator('time')).toHaveText('2h');
  await expect(card(page, 'Password changed').locator('time')).toHaveText('1d');
  // Fetched again, the same page's new ids arrive at their own times, under what is already listed.
  await button(page, 'REST fetch').click();
  await expect(cards(page)).toHaveCount(7);
  expect((await titles(page))[0]).toBe('New comment');
});

test('a socket message arrives at the top of the open center and is spoken, politely', async ({ page }) => {
  await open(page);
  await button(page, 'REST fetch').click();
  await expect(state(page)).toContainText('3 notifications');
  await openCenter(page);
  const region = page.locator('[data-cloudlet-center-announcer]');
  await expect(region).toHaveAttribute('aria-live', 'polite');
  await expect(region).toHaveText('');
  await button(page, 'Socket message').click();
  await expect(cards(page)).toHaveCount(4);
  await expect(cards(page).first().getByRole('heading', { level: 3 })).toHaveText('New comment');
  await expect(region).toHaveText('New comment. Anna replied to your post.');
  // The WebSocket switch sends one every 2.5 s.
  await main(page).getByRole('checkbox', { name: 'WebSocket', exact: true }).check();
  await expect(cards(page)).toHaveCount(5, { timeout: 5000 });
  await expect(cards(page).first().getByRole('heading', { level: 3 })).toHaveText('Build 483 passed');
  await main(page).getByRole('checkbox', { name: 'WebSocket', exact: true }).uncheck();
  await expect(pills(page)).toHaveCount(0);
});

test('the bell counts the page\'s unread notifications; opening the center reads them and the page marks them read', async ({ page }) => {
  await open(page);
  await button(page, 'Socket message').click();
  await button(page, 'Socket message').click();
  await expect(unread(page)).toHaveText('Unread: 2');
  await expect(page.getByTestId('center-bell-count')).toContainText('2');
  await expect(bell(page)).toHaveAccessibleName(/2 unread/);
  await openCenter(page);
  await expect(log(page)).toContainText(/read ws-\d+, ws-\d+/);
  await expect(unread(page)).toHaveText('Unread: 0');
  await expect(page.getByTestId('center-bell-count')).toHaveCount(0);
  await expect(entries(page).first()).toHaveAttribute('data-read', 'true');
  await expect(panel(page).locator('.cloudlet-center-unread')).toHaveCount(0);
  // One that arrives while it is open is read too.
  await button(page, 'Socket message').click();
  await expect(state(page)).toContainText('3 notifications');
  await expect(log(page)).toContainText(/read ws-\d+\n?.*read ws-\d+, ws-\d+/s);
  await expect(unread(page)).toHaveText('Unread: 0');
  // Escape on a control of the page is the page's: the panel is a non-modal dialog and closes on
  // Escape only from inside it, from its buttons or from the body (the lab's panels keep it open on a press).
  await button(page, 'Mark all read').focus();
  await page.keyboard.press('Escape');
  await expect(dialog(page)).toBeVisible();
  // Closed, a new one stays unread until the center opens or the page marks it.
  await dialog(page).getByRole('heading', { level: 2, name: 'Notifications' }).focus();
  await page.keyboard.press('Escape');
  await expect(dialog(page)).toBeHidden();
  await button(page, 'Socket message').click();
  await expect(unread(page)).toHaveText('Unread: 1');
  await button(page, 'Mark all read').click();
  await expect(unread(page)).toHaveText('Unread: 0');
});

test('dismissed at once, a card leaves with the page\'s next array', async ({ page }) => {
  await open(page);
  await button(page, 'Socket message').click();
  await button(page, 'Socket message').click();
  await openCenter(page);
  const first = card(page, 'Build 483 passed');
  await first.getByRole('heading', { level: 3 }).hover();
  await first.getByRole('button', { name: 'Clear notification' }).click();
  await expect(log(page)).toContainText(/dismiss ws-\d+/);
  await expect(first).toHaveCount(0);
  await expect(state(page)).toContainText('1 notifications');
});

test('after the server: a cleared card stays until the page removes it, a swiped one springs back and then leaves', async ({ page }) => {
  await open(page);
  await confirm(page, 'After the server · 800 ms');
  await button(page, 'Socket message').click();
  await button(page, 'Socket message').click();
  await openCenter(page);
  const first = card(page, 'Build 483 passed');
  await first.getByRole('heading', { level: 3 }).hover();
  await first.getByRole('button', { name: 'Clear notification' }).click();
  await expect(log(page)).toContainText(/dismiss ws-\d+/);
  // The center asked; the list is the page's, so the card is still there.
  await expect(first).toBeVisible();
  await expect(log(page)).toContainText(/removed ws-\d+/, { timeout: 3000 });
  await expect(first).toHaveCount(0);

  // A swipe past the threshold asks too: the card springs back to its place while the page waits.
  const second = card(page, 'New comment');
  await flick(second.getByRole('heading', { level: 3 }));
  await expect(log(page)).toContainText(/dismiss ws-\d+.*dismiss ws-\d+/s);
  // Back at its place to within half a pixel (a spring settles from either side, so -0.2 counts).
  await expect.poll(() => second.evaluate(item => Math.abs(item.getBoundingClientRect().left - item.parentElement!.getBoundingClientRect().left)), { timeout: 3000 }).toBeLessThan(0.5);
  await expect(second).toHaveCount(0, { timeout: 3000 });
  await expect(page.getByText('No notifications')).toBeVisible();
});

test('never: the page keeps what the center asks it to dismiss or clear', async ({ page }) => {
  await open(page);
  await confirm(page, 'Never');
  await button(page, 'Socket message').click();
  await button(page, 'Socket message').click();
  await openCenter(page);
  const first = card(page, 'Build 483 passed');
  await first.getByRole('heading', { level: 3 }).hover();
  await first.getByRole('button', { name: 'Clear notification' }).click();
  await expect(log(page)).toContainText(/dismiss ws-\d+/);
  const clearAll = dialog(page).getByRole('button', { name: 'Clear all', exact: true });
  await clearAll.click();
  await dialog(page).getByRole('button', { name: 'Clear 2', exact: true }).click();
  await expect(log(page)).toContainText(/clear ws-\d+, ws-\d+/);
  await page.waitForTimeout(1000);
  await expect(cards(page)).toHaveCount(2);
  await expect(state(page)).toContainText('2 notifications');
});

test('the page can empty its list while the center is open: every card leaves and the empty line shows', async ({ page }) => {
  await open(page);
  await button(page, 'REST fetch').click();
  await expect(state(page)).toContainText('3 notifications');
  await openCenter(page);
  await button(page, 'Empty the list').click();
  await expect(cards(page)).toHaveCount(0);
  await expect(dialog(page).getByText('No notifications')).toBeVisible();
  await expect(page.getByTestId('center-empty')).toBeVisible();
});

test('a toast stays in the Toaster and never reaches the center', async ({ page }) => {
  await open(page);
  await button(page, 'Toast').click();
  await expect(pills(page)).toHaveCount(1);
  await expect(state(page)).toContainText('0 notifications');
  await openCenter(page);
  await expect(dialog(page).getByText('No notifications')).toBeVisible();
});
