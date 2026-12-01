import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { finishAudit, openRoute } from './shell-audit.js';

// `?fixture=center&persist=1`: the notification center keeps its entries across a real reload of the
// laboratory — the same entries, groups and times, buttons back through `revive` (and without them
// when it is off), a link either way, nothing that was cleared, nothing at all without `persist`,
// no typed form text in storage, an empty center and a diagnostic for a spoiled value, and a storage
// of the app's own in place of localStorage. Two tabs of one browser keep one center: what one sends
// arrives quietly in the other, what one clears goes in both, and what one sees is seen in both.
//
// The center writes in a microtask after a change and the "Stored" line reads the storages a task
// later: every wait for a write goes through its attributes, never a fixed delay.

const KEY = 'cloudlet-lab:center';
const CUSTOM_KEY = `${KEY}:custom`;

const main = (page: Page) => page.getByRole('main');
const button = (page: Page, name: string) => main(page).getByRole('button', { name, exact: true });
const entries = (page: Page) => page.getByTestId('center-entry');
const stored = (page: Page) => page.getByTestId('center-stored');
const unseen = (page: Page) => page.getByTestId('center-unseen');
const bell = (page: Page) => page.locator('.center-bell');
const dialog = (page: Page) => page.getByRole('dialog', { name: 'Notifications', exact: true });
const panel = (page: Page) => page.locator('[data-cloudlet-center]');
const group = (page: Page, name: string) => dialog(page).getByRole('group', { name, exact: true });
/** A card standing alone in the drawer, by its title. */
const card = (page: Page, title: string) => dialog(page).getByRole('listitem')
  .filter({ has: page.getByRole('heading', { level: 3, name: title, exact: true }) });
const log = (page: Page) => page.getByTestId('center-log');

/**
 * The laboratory's list of entries as `id · title · group · HH:MM:SS`: the relative age and the
 * place (a live toast before the reload is a center entry after it) are left out.
 */
const rows = (page: Page) => entries(page).evaluateAll(items => items.map(item => {
  const [title, group, time] = item.querySelector('span')!.textContent!.split(' · ');
  return `${item.getAttribute('data-id')} · ${title} · ${group} · ${time!.replace(/ \(.*\)$/, '')}`;
}));
/** Every key of the storage whose name starts with the laboratory's center key. */
const keysOf = (page: Page, storage: 'localStorage' | 'sessionStorage') => page.evaluate(({ storage, key }) =>
  Object.keys(window[storage]).filter(name => name.startsWith(key)), { storage, key: KEY });
const read = (page: Page, storage: 'localStorage' | 'sessionStorage', key: string) =>
  page.evaluate(({ storage, key }) => window[storage].getItem(key), { storage, key });

interface StoredEntry { readonly id: string; readonly time: number; readonly title: string }

async function open(page: Page, query: string) {
  await openRoute(page, `/?fixture=center${query}`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Center memory');
}
/** Reloads the page; the shell audit goes in again with it. */
async function reload(page: Page) {
  await page.reload();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Center memory');
}
/** Opens the drawer with the bell and waits until its heading has focus. */
async function openCenter(page: Page) {
  await bell(page).click();
  await expect(dialog(page)).toBeVisible();
  await expect(dialog(page).getByRole('heading', { level: 2, name: 'Notifications' })).toBeFocused();
}
const chooseGroup = (page: Page, name: 'None' | 'chat') =>
  main(page).getByRole('group', { name: 'Group', exact: true }).getByRole('radio', { name, exact: true }).check();

// Page errors are counted over every load of a test: the shell audit starts over with each reload.
const pageErrors = new WeakMap<Page, string[]>();
test.beforeEach(({ page }) => {
  const errors: string[] = [];
  pageErrors.set(page, errors);
  page.on('pageerror', error => errors.push(String(error)));
});
test.afterEach(async ({ page }, info) => {
  expect(pageErrors.get(page)).toEqual([]);
  await finishAudit(page, info, 'center-persist-audit');
});

test('after a reload the center has the same entries, groups, times and unseen count', async ({ page }) => {
  await open(page, '&persist=1');
  await chooseGroup(page, 'chat');
  await button(page, 'With description').click();
  await button(page, 'With description').click();
  await chooseGroup(page, 'None');
  await button(page, 'With description').click();
  await button(page, 'Command').click();
  await button(page, 'Form').click();
  await button(page, 'Link').click();
  await button(page, 'From backend').click();
  await button(page, 'Fill 20 · groups').click();
  await expect(entries(page)).toHaveCount(27);
  await expect(stored(page)).toHaveAttribute('data-local-entries', '27');

  const before = await rows(page);
  const unseenBefore = await unseen(page).textContent();
  expect(unseenBefore).toBe('Unseen: 27');
  const text = await read(page, 'localStorage', KEY);
  const document = JSON.parse(text!) as { version: number; entries: StoredEntry[] };
  expect(document.version).toBe(1);
  expect(document.entries.map(entry => entry.id).sort()).toEqual(before.map(row => row.split(' · ')[0]).sort());

  await reload(page);
  await expect(entries(page)).toHaveCount(27);
  expect(await rows(page)).toEqual(before);
  await expect(unseen(page)).toHaveText(unseenBefore!);
  await expect(bell(page).getByTestId('center-bell-count')).toContainText('27');
  // Nothing changed, so nothing was written: the stored text is the one of the visit before.
  expect(await read(page, 'localStorage', KEY)).toBe(text);
  await expect(page.getByTestId('center-diagnostics')).toHaveAttribute('data-count', '0');

  // The drawer stacks the same groups and every card carries its stored time.
  await openCenter(page);
  await expect(group(page, 'Deploys, 3 notifications')).toBeVisible();
  await expect(group(page, 'mail, 2 notifications')).toBeVisible();
  await expect(group(page, 'chat, 2 notifications')).toBeVisible();
  await expect(dialog(page).getByRole('button', { name: 'Deploys · 2 more', exact: true })).toBeVisible();
  const times = await panel(page).locator('li.cloudlet-card').evaluateAll(cards => Object.fromEntries(cards.map(item =>
    [item.querySelector('h3, h4')!.textContent, item.querySelector('time')!.getAttribute('datetime')])));
  expect(times).toEqual(Object.fromEntries(document.entries.map(entry => [entry.title, new Date(entry.time).toISOString()])));
  // Opening the drawer marks them seen, and that is stored too.
  await expect(unseen(page)).toHaveText('Unseen: 0');
  await expect.poll(async () => (JSON.parse((await read(page, 'localStorage', KEY))!) as { entries: { unseen: boolean }[] })
    .entries.filter(entry => entry.unseen).length).toBe(0);
});

test('with revive the entry\'s button runs its action and its form sends; typed text never reaches storage', async ({ page }) => {
  await open(page, '&persist=1');
  await button(page, 'Command').click();
  await button(page, 'Command · error').click();
  await button(page, 'Form').click();
  await button(page, 'Link').click();
  await expect(stored(page)).toHaveAttribute('data-local-entries', '4');
  await reload(page);
  await expect(entries(page)).toHaveCount(4);
  await openCenter(page);

  const secret = 'typed reply that stays in the page';
  const form = card(page, 'Anna asks 3');
  await form.getByRole('textbox', { name: 'Reply' }).fill(secret);
  // A change after the typing makes the center write again.
  const undo = card(page, 'Message archived 1');
  await undo.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(undo).toHaveCount(0);
  await expect(log(page)).toContainText('closed command-1');
  await expect(stored(page)).toHaveAttribute('data-local-entries', '3');
  const values = await page.evaluate(() => [...Object.values(localStorage), ...Object.values(sessionStorage)]);
  expect(values.length).toBeGreaterThan(0);
  for (const value of values) expect(value).not.toContain(secret);

  const failing = card(page, 'Message archived 2');
  await failing.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(failing.getByText('Could not undo. You are offline.')).toBeVisible();
  await expect(log(page)).toContainText('action-failed command-2');

  await form.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(form).toHaveCount(0);
  await expect(log(page)).toContainText('closed form-3');
  await expect(stored(page)).toHaveAttribute('data-local-entries', '2');
});

test('without revive the entries come back without their buttons and forms, and the link still works', async ({ page }) => {
  await open(page, '&persist=1');
  await button(page, 'Command').click();
  await button(page, 'Form').click();
  await button(page, 'Link').click();
  await expect(stored(page)).toHaveAttribute('data-local-entries', '3');
  await open(page, '&persist=1&revive=0');
  await expect(entries(page)).toHaveCount(3);
  await openCenter(page);
  const command = card(page, 'Message archived 1');
  await expect(command).toHaveCount(1);
  await expect(command.getByRole('button', { name: 'Undo', exact: true })).toHaveCount(0);
  const form = card(page, 'Anna asks 2');
  await expect(form).toHaveCount(1);
  await expect(form.getByRole('textbox')).toHaveCount(0);
  await expect(form.getByRole('button', { name: 'Send', exact: true })).toHaveCount(0);
  const link = card(page, 'Docs updated 3').getByRole('link', { name: 'Open', exact: true });
  await expect(link).toHaveAttribute('href', '#center-persist');
  await link.click();
  await expect(page).toHaveURL(/#center-persist$/);
});

test('entries cleared before a reload stay gone: a card\'s cross, a group\'s Clear and Clear all, which leaves no text', async ({ page }) => {
  await open(page, '&persist=1');
  await button(page, 'Fill 20 · groups').click();
  await expect(stored(page)).toHaveAttribute('data-local-entries', '20');
  await openCenter(page);
  const welcome = card(page, 'Welcome');
  await welcome.getByRole('heading', { level: 3 }).hover();
  await welcome.getByRole('button', { name: 'Clear notification', exact: true }).click();
  await expect(welcome).toHaveCount(0);
  const deploys = panel(page).locator('.cloudlet-center-list > li.cloudlet-center-group')
    .filter({ has: page.locator('[role="group"][aria-label^="Deploys, "]') });
  const top = deploys.locator('.cloudlet-center-group-list > li[data-cloudlet-place="top"]');
  await top.getByRole('heading', { level: 3 }).hover();
  await top.getByRole('button', { name: 'Clear Deploys', exact: true }).click();
  await top.getByRole('button', { name: 'Clear 3', exact: true }).click();
  await expect(deploys).toHaveCount(0);
  await expect(stored(page)).toHaveAttribute('data-local-entries', '16');
  await page.keyboard.press('Escape');
  await expect(dialog(page)).toBeHidden();

  await reload(page);
  await expect(entries(page)).toHaveCount(16);
  const titles = (await rows(page)).map(row => row.split(' · ')[1]);
  for (const gone of ['Welcome', 'Build 482 passed', 'Deploy failed', 'Release 1.4.1']) expect(titles).not.toContain(gone);

  await button(page, 'Clear all').click();
  await expect(page.getByTestId('center-empty')).toBeVisible();
  // What stays is only what other tabs need to remove the same entries: identifiers, no text.
  await expect(stored(page)).toHaveAttribute('data-local-entries', '0');
  await expect(stored(page)).toHaveAttribute('data-removed', '20');
  const cleared = JSON.parse((await read(page, 'localStorage', KEY))!) as { entries: unknown[]; removed: { uid: string; time: number }[] };
  expect(cleared.entries).toEqual([]);
  for (const item of cleared.removed) expect(Object.keys(item)).toEqual(['uid', 'time']);
  await reload(page);
  await expect(page.getByTestId('center-empty')).toBeVisible();
});

test('without persist the center is empty after a reload and writes nothing to storage', async ({ page }) => {
  await open(page, '');
  await expect(page.getByTestId('center-persist').getByRole('radio', { name: 'Off', exact: true })).toBeChecked();
  await button(page, 'With description').click();
  await button(page, 'Form').click();
  await button(page, 'From backend').click();
  await button(page, 'Fill 20').click();
  await expect(entries(page)).toHaveCount(23);
  await reload(page);
  await expect(page.getByTestId('center-empty')).toBeVisible();
  await expect(stored(page)).toHaveAttribute('data-local-entries', '');
  await expect(stored(page)).toHaveAttribute('data-custom-entries', '');
  expect(await keysOf(page, 'localStorage')).toEqual([]);
  expect(await keysOf(page, 'sessionStorage')).toEqual([]);
});

for (const [name, value, reason] of [
  ['text that is not JSON', 'not a stored document', 'Not JSON'],
  ['another version', '{"version":2,"entries":[]}', 'Unsupported version 2'],
  ['another shape', '{"version":1,"entries":"none"}', 'Expected {"version":1,"entries":[…]}'],
] as const) {
  test(`a spoiled value (${name}) gives an empty center and a diagnostic and is dropped; the next change writes`, async ({ page }) => {
    // Spoils the key before the first load only: the reload at the end reads what the center wrote.
    await page.addInitScript(({ key, value }) => {
      if (sessionStorage.getItem('spoiled')) return;
      sessionStorage.setItem('spoiled', '1');
      localStorage.setItem(key, value);
    }, { key: KEY, value });
    await open(page, '&persist=1');
    const diagnostic = page.getByTestId('center-diagnostic');
    await expect(diagnostic).toHaveCount(1);
    await expect(diagnostic).toHaveAttribute('data-code', 'invalid-input');
    await expect(diagnostic).toHaveAttribute('data-source', 'center.persist');
    await expect(diagnostic).toContainText(`Stored notifications ignored: ${reason}`);
    await expect(page.getByTestId('center-empty')).toBeVisible();
    // The value it could not read goes as soon as the reading ends (an empty center keeps no key),
    // so the next load reads nothing and reports nothing.
    await expect.poll(() => read(page, 'localStorage', KEY)).toBeNull();

    await button(page, 'With description').click();
    await expect(stored(page)).toHaveAttribute('data-local-entries', '1');
    await reload(page);
    await expect(entries(page)).toHaveCount(1);
    await expect(page.getByTestId('center-diagnostics')).toHaveAttribute('data-count', '0');
  });
}

test('with a storage of its own the entries go there and come back from it; localStorage stays empty', async ({ page }) => {
  await open(page, '&persist=1&storage=custom');
  await button(page, 'Command').click();
  await button(page, 'Form').click();
  await button(page, 'Fill 20').click();
  await expect(entries(page)).toHaveCount(22);
  // The custom storage answers 150 ms later, one write at a time.
  await expect(stored(page)).toHaveAttribute('data-custom-entries', '22');
  await expect(stored(page)).toHaveAttribute('data-local-entries', '');
  expect(await keysOf(page, 'localStorage')).toEqual([]);
  expect(await keysOf(page, 'sessionStorage')).toEqual([CUSTOM_KEY]);
  const before = await rows(page);

  await reload(page);
  await expect(entries(page)).toHaveCount(22);
  expect(await rows(page)).toEqual(before);
  await expect(stored(page)).toContainText(/Custom calls: [1-9]\d* reads?/);
  expect(await keysOf(page, 'localStorage')).toEqual([]);
  // Revive works over the slow storage as well.
  await openCenter(page);
  const undo = card(page, 'Message archived 1');
  await undo.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(undo).toHaveCount(0);
  await expect(stored(page)).toHaveAttribute('data-custom-entries', '21');
  expect(await keysOf(page, 'localStorage')).toEqual([]);
});

/** Opens the same laboratory in a second tab of the page's browser, with its own error count. */
async function secondTab(page: Page, query: string) {
  const other = await page.context().newPage();
  const errors: string[] = [];
  pageErrors.set(other, errors);
  other.on('pageerror', error => errors.push(String(error)));
  await open(other, query);
  return other;
}
/** Checks the second tab as the first is checked after each test, then closes it. */
async function closeTab(other: Page, name: string) {
  expect(pageErrors.get(other)).toEqual([]);
  await finishAudit(other, test.info(), name);
  await other.close();
}

test.describe('two tabs', () => {
  test('a notification sent in one tab arrives quietly in the other, counted on its bell', async ({ page }) => {
    await open(page, '&persist=1');
    const other = await secondTab(page, '&persist=1');
    await button(page, 'With description').click();
    await expect(entries(other)).toHaveCount(1);
    // In the other tab it is an entry of the center, never a toast, brought in by the system.
    await expect(entries(other).first()).toContainText('New comment 1');
    await expect(entries(other).first()).toContainText('· center');
    await expect(entries(page).first()).toContainText('· toast');
    await expect(log(other)).toContainText('admitted comment-1 · system');
    await expect(unseen(other)).toHaveText('Unseen: 1');
    await expect(bell(other).getByTestId('center-bell-count')).toContainText('1');
    // A new one in the other tab takes the next number: the first is taken there now.
    await button(other, 'With description').click();
    await expect(entries(page)).toHaveCount(2);
    await expect(entries(page).first()).toContainText('New comment 2');
    await closeTab(other, 'center-persist-second-tab');
  });

  test('clearing in one tab removes in the other: one card, then Clear all', async ({ page }) => {
    await open(page, '&persist=1');
    const other = await secondTab(page, '&persist=1');
    await button(page, 'Fill 20').click();
    await expect(entries(other)).toHaveCount(20);
    await openCenter(other);
    const first = dialog(other).getByRole('listitem').first();
    const title = await first.getByRole('heading', { level: 3 }).textContent();
    await first.getByRole('heading', { level: 3 }).hover();
    await first.getByRole('button', { name: 'Clear notification', exact: true }).click();
    await expect(entries(page)).toHaveCount(19);
    expect((await rows(page)).map(row => row.split(' · ')[1])).not.toContain(title);
    await expect(log(page)).toContainText('· clear · system');
    await other.keyboard.press('Escape');
    await expect(dialog(other)).toBeHidden();
    await button(other, 'Clear all').click();
    await expect(page.getByTestId('center-empty')).toBeVisible();
    await expect(stored(page)).toHaveAttribute('data-local-entries', '0');
    await reload(page);
    await expect(page.getByTestId('center-empty')).toBeVisible();
    await closeTab(other, 'center-persist-second-tab');
  });

  test('opening the center in one tab clears the badge in the other', async ({ page }) => {
    await open(page, '&persist=1');
    const other = await secondTab(page, '&persist=1');
    await button(page, 'With description').click();
    await button(page, 'From backend').click();
    await expect(unseen(other)).toHaveText('Unseen: 2');
    await openCenter(page);
    await expect(unseen(page)).toHaveText('Unseen: 0');
    await expect(unseen(other)).toHaveText('Unseen: 0');
    await expect(bell(other).getByTestId('center-bell-count')).toHaveCount(0);
    await closeTab(other, 'center-persist-second-tab');
  });

  test('two tabs sending at the same moment both keep both', async ({ page }) => {
    await open(page, '&persist=1');
    const other = await secondTab(page, '&persist=1');
    await Promise.all([button(page, 'With description').click(), button(other, 'Command').click()]);
    for (const tab of [page, other]) {
      await expect(entries(tab)).toHaveCount(2);
      expect((await rows(tab)).map(row => row.split(' · ')[0]).sort()).toEqual(['command-1', 'comment-1']);
    }
    await expect(stored(page)).toHaveAttribute('data-local-entries', '2');
    await closeTab(other, 'center-persist-second-tab');
  });
});
