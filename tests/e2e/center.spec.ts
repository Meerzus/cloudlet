import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { finishAudit, openRoute } from './shell-audit.js';

// `?fixture=center`: the notification center's memory through the laboratory's "Center" panel —
// which notifications reach it, how they leave the Toaster for it and how they leave it for good.

const main = (page: Page) => page.getByRole('main');
const button = (page: Page, name: string) => main(page).getByRole('button', { name, exact: true });
const host = (page: Page) => page.locator('.cloudlet-host');
const entries = (page: Page) => page.getByTestId('center-entry');
const entry = (page: Page, id: string) => page.locator(`[data-testid="center-entry"][data-id="${id}"]`);
const ids = (page: Page) => entries(page).evaluateAll(rows => rows.map(row => `${row.getAttribute('data-id')}:${row.getAttribute('data-place')}`));
const toaster = (page: Page) => page.getByTestId('center-toaster');
const log = (page: Page) => page.getByTestId('center-log');
const result = (page: Page) => page.getByTestId('center-result');
const unseen = (page: Page) => page.getByTestId('center-unseen');
const centerOpen = (page: Page) => main(page).getByRole('checkbox', { name: 'Center open', exact: true });

async function open(page: Page, { clock = false } = {}) {
  // The fake clock goes in before the page loads, so the controller's timers run on it.
  if (clock) await page.clock.install();
  await openRoute(page, '/?fixture=center');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Center memory');
  if (clock) await page.clock.pauseAt(new Date(Date.now() + 1000));
}
/** Moves the pointer off the Toaster (hover would hold the time) and lets the toast be presented. */
async function settle(page: Page) {
  await page.mouse.move(0, 0);
  await page.clock.runFor(1000);
}

test.afterEach(async ({ page }, info) => finishAudit(page, info, 'center-audit'));

test('a toast with a description leaves the Toaster after 8 s and stays in the list as the same record', async ({ page }) => {
  await open(page, { clock: true });
  await page.getByRole('radio', { name: 'mail', exact: true }).check();
  await button(page, 'With description').click();
  await expect(entry(page, 'comment-1')).toHaveAttribute('data-place', 'toast');
  await expect(entry(page, 'comment-1')).toContainText('New comment 1 · mail');
  await expect(toaster(page)).toHaveText('Toaster: comment-1');
  await settle(page);
  await page.clock.runFor(6000);
  await expect(entry(page, 'comment-1')).toHaveAttribute('data-place', 'toast');
  await page.clock.runFor(2000);
  await expect(entry(page, 'comment-1')).toHaveAttribute('data-place', 'center');
  await expect(toaster(page)).toHaveText('Toaster: empty');
  await expect(host(page).locator('.cloudlet-pill')).toHaveCount(0);
  // Leaving for the center is not a close.
  await expect(log(page)).toContainText('admitted comment-1 · app');
  await expect(log(page)).not.toContainText('closed comment-1');
});

test('Saved without a description stays out, with center: true goes in; a description with center: false stays out', async ({ page }) => {
  await open(page, { clock: true });
  await button(page, 'Saved').click();
  await button(page, 'Saved · center: true').click();
  await button(page, 'Description · center: false').click();
  await expect(toaster(page)).toContainText('saved-1');
  await expect(toaster(page)).toContainText('local-3');
  expect(await ids(page)).toEqual(['saved-2:toast']);
  // The stack leaves one at a time, newest first: only the presented toast spends its time.
  await settle(page);
  await page.clock.runFor(6000);
  await expect(log(page)).toContainText('closed local-3 · timeout · system');
  await page.clock.runFor(8500);
  expect(await ids(page)).toEqual(['saved-2:center']);
  await page.clock.runFor(6500);
  await expect(log(page)).toContainText('closed saved-1 · timeout · system');
  await expect(toaster(page)).toHaveText('Toaster: empty');
  expect(await ids(page)).toEqual(['saved-2:center']);
  await expect(log(page)).not.toContainText('closed saved-2');
});

test('a toast closed with the Island close button leaves the list', async ({ page }) => {
  await open(page);
  await button(page, 'With description').click();
  await expect(entry(page, 'comment-1')).toBeVisible();
  // The description opens the Island by itself.
  await expect(host(page)).toHaveAttribute('data-state', 'island');
  await host(page).getByRole('button', { name: 'Close notification', exact: true }).click();
  await expect(entries(page)).toHaveCount(0);
  await expect(page.getByTestId('center-empty')).toBeVisible();
  await expect(log(page)).toContainText('closed comment-1 · close-button · user');
});

test('a pressed action removes the record from the list', async ({ page }) => {
  await open(page);
  await button(page, 'Command').click();
  await expect(entry(page, 'command-1')).toHaveAttribute('data-place', 'toast');
  await expect(host(page)).toHaveAttribute('data-state', 'island');
  await host(page).getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(entries(page)).toHaveCount(0);
  await expect(log(page)).toContainText('closed command-1 · action-success · user');
});

test('From backend adds a record without a toast at its own time; loading it again is an id conflict', async ({ page }) => {
  await open(page);
  await page.getByRole('radio', { name: 'mail', exact: true }).check();
  await button(page, 'With description').click();
  await button(page, 'From backend').click();
  await expect(result(page)).toHaveText('Last result: created backend-2');
  // An hour old: below the live toast, never in the Toaster.
  expect(await ids(page)).toEqual(['comment-1:toast', 'backend-2:center']);
  await expect(entry(page, 'backend-2')).toContainText('From backend 2 · mail');
  await expect(entry(page, 'backend-2')).toContainText('(1h)');
  await expect(toaster(page)).toHaveText('Toaster: comment-1');
  await button(page, 'Load again').click();
  await expect(result(page)).toHaveText('Last result: rejected · id-conflict');
  await expect(entries(page)).toHaveCount(2);
});

test('with the center open a new toast is not shown and is listed at once; closing it brings nothing back', async ({ page }) => {
  await open(page);
  await button(page, 'With description').click();
  await expect(toaster(page)).toHaveText('Toaster: comment-1');
  await centerOpen(page).check();
  await expect(result(page)).toHaveText('Last result: applied');
  await expect(entry(page, 'comment-1')).toHaveAttribute('data-place', 'center');
  await expect(toaster(page)).toHaveText('Toaster: empty');
  await button(page, 'With description').click();
  await expect(entry(page, 'comment-2')).toHaveAttribute('data-place', 'center');
  await expect(toaster(page)).toHaveText('Toaster: empty');
  await expect(host(page).locator('.cloudlet-pill')).toHaveCount(0);
  // A short reply that does not go to the center still shows.
  await button(page, 'Saved').click();
  await expect(toaster(page)).toHaveText('Toaster: saved-3');
  await centerOpen(page).uncheck();
  await expect(page.getByTestId('center-state')).toContainText('closed');
  await expect(toaster(page)).toHaveText('Toaster: saved-3');
  expect(await ids(page)).toEqual(['comment-2:center', 'comment-1:center']);
  await expect(log(page)).not.toContainText('closed comment');
});

test('the unseen count grows while the center is closed and drops to zero when it opens', async ({ page }) => {
  await open(page);
  await expect(unseen(page)).toHaveText('Unseen: 0');
  await button(page, 'With description').click();
  await button(page, 'Saved · center: true').click();
  await expect(unseen(page)).toHaveText('Unseen: 2');
  await button(page, 'From backend').click();
  await expect(unseen(page)).toHaveText('Unseen: 3');
  // Saved without a description does not reach the center, so it does not count.
  await button(page, 'Saved').click();
  await expect(unseen(page)).toHaveText('Unseen: 3');
  await centerOpen(page).check();
  await expect(unseen(page)).toHaveText('Unseen: 0');
  await button(page, 'With description').click();
  await expect(entries(page)).toHaveCount(4);
  await expect(unseen(page)).toHaveText('Unseen: 0');
  await centerOpen(page).uncheck();
  await button(page, 'With description').click();
  await expect(unseen(page)).toHaveText('Unseen: 1');
});

test('Clear on an entry closes its live toast; Clear all empties the list and leaves other toasts', async ({ page }) => {
  await open(page);
  await button(page, 'With description').click();
  await expect(toaster(page)).toHaveText('Toaster: comment-1');
  await button(page, 'Clear New comment 1').click();
  await expect(entries(page)).toHaveCount(0);
  await expect(toaster(page)).toHaveText('Toaster: empty');
  await expect(log(page)).toContainText('closed comment-1 · programmatic · app');

  await button(page, 'With description').click();
  await button(page, 'Saved · center: true').click();
  await button(page, 'From backend').click();
  await button(page, 'Saved').click();
  await expect(entries(page)).toHaveCount(3);
  await button(page, 'Clear all').click();
  await expect(result(page)).toHaveText('Last result: cleared 3');
  await expect(entries(page)).toHaveCount(0);
  await expect(toaster(page)).toHaveText('Toaster: saved-5');
  await expect(log(page)).toContainText('closed backend-4 · clear · app');
});

test('an operation keeps its toast until it settles, then leaves for the center with its outcome', async ({ page }) => {
  await open(page, { clock: true });
  await page.getByRole('radio', { name: 'builds', exact: true }).check();
  await button(page, 'Operation · error').click();
  await expect(entry(page, 'upload-1')).toContainText('Uploading 1 · builds');
  await expect(entry(page, 'upload-1')).toContainText('operation pending');
  await settle(page);
  await page.clock.runFor(2000);
  await expect(entry(page, 'upload-1')).toContainText('Upload 1 failed');
  await expect(entry(page, 'upload-1')).toHaveAttribute('data-place', 'toast');
  // The outcome's toast has its own 8 s.
  await page.clock.runFor(9000);
  await expect(entry(page, 'upload-1')).toContainText('Upload 1 failed');
  await expect(entry(page, 'upload-1')).toHaveAttribute('data-place', 'center');
  await button(page, 'Retry Upload 1 failed').click();
  await expect(entry(page, 'upload-1')).toContainText('operation pending');
  await expect(entry(page, 'upload-1')).toHaveAttribute('data-place', 'center');
  await expect(toaster(page)).toHaveText('Toaster: empty');
});
