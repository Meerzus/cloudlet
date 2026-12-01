import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { finishAudit, nativeTab, openRoute } from './shell-audit.js';

// `?fixture=center`: the NotificationCenter drawer's groups — notifications with one group key stand
// as a collapsed stack (its top card, up to two edges under it and a "Deploys · 2 more" button), a
// click or the keyboard expands it under a heading row and collapses it again, a second click while
// it moves turns the motion back, and a group or the whole center clears in two presses.
//
// Motion is read in the page every frame, as the drawer's FLIP in `center-drawer.spec.ts`: a click
// dispatched from inside the page and the cards' boxes sampled on each animation frame after it.

const main = (page: Page) => page.getByRole('main');
const labButton = (page: Page, name: string) => main(page).getByRole('button', { name, exact: true });
const bell = (page: Page) => page.locator('.center-bell');
const dialog = (page: Page) => page.getByRole('dialog', { name: 'Notifications', exact: true });
/** The panel's element, also while its parts move (inert copies and hidden cards are in it too). */
const panel = (page: Page) => page.locator('[data-cloudlet-center]');
const heading = (page: Page) => dialog(page).getByRole('heading', { level: 2, name: 'Notifications' });
const group = (page: Page, name: string) => dialog(page).getByRole('group', { name, exact: true });
/** A group's item in the panel's list, by its key (the label of the default `group` formatter). */
const groupItem = (page: Page, key: string) => panel(page).locator('.cloudlet-center-list > li.cloudlet-center-group')
  .filter({ has: page.locator(`[role="group"][aria-label^="${key}, "]`) });
/** The cards of a group a person sees: in a collapsed stack the top card and its edges. */
const shown = (item: Locator) => item.locator('.cloudlet-center-group-list > li:not([data-cloudlet-place="hidden"])');
const edges = (item: Locator) => item.locator('.cloudlet-center-group-list > li[data-cloudlet-place="edge"]');
const top = (item: Locator) => item.locator('.cloudlet-center-group-list > li[data-cloudlet-place="top"]');
const topLevel = (page: Page) => panel(page).locator('.cloudlet-center-list > li');
const status = (page: Page) => dialog(page).getByRole('status');
const log = (page: Page) => page.getByTestId('center-log');
const DEPLOYS = ['Deploy finished', 'Health checks passed', 'Deploy started'];

async function open(page: Page, query = '') {
  await openRoute(page, `/?fixture=center${query}`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Center on the app\'s list');
}
/** Opens the drawer with the bell and waits until it stands. */
async function openCenter(page: Page) {
  await bell(page).click();
  await expect(dialog(page)).toBeVisible();
  await expect(heading(page)).toBeFocused();
  await still(page);
}
/** "Deploys ×3" into the open center: three notifications of the group "Deploys", 0.4 s apart. */
async function deploys(page: Page) {
  await labButton(page, 'Deploys ×3').click();
  await expect(group(page, 'Deploys, 3 notifications')).toBeVisible();
  await expect(dialog(page).getByRole('button', { name: 'Deploys · 2 more', exact: true })).toBeVisible();
  await still(page);
}
/** "Fill 20 · groups": stacks "Deploys" (3) and "mail" (2), 15 cards of their own. */
async function fillGroups(page: Page) {
  await labButton(page, 'Fill 20 · groups').click();
  await expect(page.getByTestId('center-state')).toContainText('20 notifications');
}
/**
 * Nothing in the panel moves: every card's box is the same over three frames, no inert copy is
 * leaving and no text is still blurring in.
 */
async function still(page: Page) {
  await expect.poll(() => panel(page).evaluate(async root => {
    const boxes = () => [...root.querySelectorAll('li')].map(item => {
      const box = item.getBoundingClientRect();
      return `${Math.round(box.left)},${Math.round(box.top)},${Math.round(box.width)},${Math.round(box.height)}`;
    }).join(' ');
    const first = boxes();
    for (let frame = 0; frame < 3; frame += 1) await new Promise(resolve => requestAnimationFrame(resolve));
    return first === boxes() && !root.querySelector('.cloudlet-center-exits > *, [data-cloudlet-reveal]');
  }), { timeout: 5000 }).toBe(true);
}
const titles = (item: Locator) => shown(item).evaluateAll(cards => cards.map(card => card.querySelector('h3, h4')!.textContent));

/**
 * Clicks `target` from inside the page and reads the top of the card `title` in the group every
 * frame for `duration` ms, with each frame's time; with `turnAfter`, clicks `target` again that
 * many ms after the first click, on a timer. The motion runs on the clock, so the second click finds
 * the card as far along as the time says, however few frames the renderer drew by then: a loaded
 * machine draws fewer of them, and WebKit on Linux, painting the blur under the column in software,
 * may draw none for half a second — a click on the first frame past a line would come late there.
 */
function sampleClick(target: Locator, title: string, { turnAfter, duration = 1000 }: { turnAfter?: number; duration?: number } = {}) {
  return target.evaluate(async (element, { title, turnAfter, duration }) => {
    const root = element.closest('[data-cloudlet-center]')!;
    const card = [...root.querySelectorAll('.cloudlet-center-group-list > li')].find(item => item.querySelector('h3, h4')!.textContent === title)!;
    const from = card.getBoundingClientRect().top;
    (element as HTMLElement).click();
    const samples: number[] = [];
    const times: number[] = [];
    const start = performance.now();
    if (turnAfter !== undefined) setTimeout(() => (element as HTMLElement).click(), turnAfter);
    while (performance.now() - start < duration) {
      times.push(await new Promise<number>(resolve => requestAnimationFrame(resolve)));
      samples.push(card.getBoundingClientRect().top);
    }
    return { from, samples, times };
  }, { title, turnAfter, duration });
}

test.afterEach(async ({ page }, info) => finishAudit(page, info, 'center-groups-audit'));

test('three notifications of one group stand as a stack: the top card, two edges and "Deploys · 2 more"', async ({ page }) => {
  await open(page);
  await openCenter(page);
  await deploys(page);
  const item = groupItem(page, 'Deploys');
  await expect(item).toHaveAttribute('data-expanded', 'false');
  // The newest card is on top in full; the two under it are edges with nothing to read.
  await expect(topLevel(page)).toHaveCount(1);
  await expect(top(item).getByRole('heading', { level: 3 })).toHaveText('Deploy finished');
  await expect(top(item)).toContainText('production · build 483 is live');
  await expect(edges(item)).toHaveCount(2);
  expect(await titles(item)).toEqual(DEPLOYS);
  // Each edge peeks out lower and narrower than the card above it, centred under it.
  const boxes = await shown(item).evaluateAll(cards => cards.map(card => {
    const box = card.getBoundingClientRect();
    return { bottom: box.bottom, width: box.width, centre: box.left + box.width / 2 };
  }));
  for (let index = 1; index < boxes.length; index += 1) {
    expect(boxes[index]!.bottom).toBeGreaterThan(boxes[index - 1]!.bottom + 2);
    expect(boxes[index]!.width).toBeLessThan(boxes[index - 1]!.width - 2);
    expect(Math.abs(boxes[index]!.centre - boxes[0]!.centre)).toBeLessThan(1);
  }
  const more = dialog(page).getByRole('button', { name: 'Deploys · 2 more', exact: true });
  await expect(more).toHaveAttribute('aria-expanded', 'false');
  // In the stack the top card has no clear button of its own: the stack's cross is in its place.
  await expect(top(item).getByRole('button', { name: 'Clear notification' })).toHaveCount(0);
  await expect(top(item).getByRole('button', { name: 'Clear Deploys', exact: true })).toHaveCount(1);
});

test('a click on the stack expands it under its heading with all its cards; "Show less" collapses it', async ({ page }) => {
  await open(page);
  await openCenter(page);
  await deploys(page);
  const item = groupItem(page, 'Deploys');
  await top(item).getByRole('heading', { level: 3 }).click();
  await expect(item).toHaveAttribute('data-expanded', 'true');
  const title = item.getByRole('button', { name: 'Deploys 3', exact: true });
  await expect(item.getByRole('heading', { level: 3 })).toHaveText('Deploys 3');
  await expect(title).toHaveAttribute('aria-expanded', 'true');
  await expect(item.getByRole('heading', { level: 4 })).toHaveText(DEPLOYS);
  await expect(dialog(page).getByRole('button', { name: /more$/ })).toHaveCount(0);
  await still(page);
  // Expanded, the cards stand one under another, full width, each with its own clear button.
  const boxes = await shown(item).evaluateAll(cards => cards.map(card => card.getBoundingClientRect().toJSON() as DOMRect));
  expect(boxes).toHaveLength(3);
  for (let index = 1; index < boxes.length; index += 1) {
    expect(boxes[index]!.top).toBeGreaterThanOrEqual(boxes[index - 1]!.bottom);
    expect(Math.round(boxes[index]!.width)).toBe(Math.round(boxes[0]!.width));
  }
  await expect(item.getByRole('button', { name: 'Clear notification' })).toHaveCount(3);

  await item.getByRole('button', { name: 'Show less', exact: true }).click();
  await expect(item).toHaveAttribute('data-expanded', 'false');
  await expect(dialog(page).getByRole('button', { name: 'Deploys · 2 more', exact: true })).toBeVisible();
  await expect(item.getByRole('button', { name: 'Show less' })).toHaveCount(0);
  await still(page);
  await expect(edges(item)).toHaveCount(2);
  await expect(top(item).getByRole('heading', { level: 3 })).toHaveText('Deploy finished');
  // The group's name in its heading collapses it too. (Focus after a press is the keyboard test's:
  // a mouse press focuses no button in WebKit, so focus has nothing to follow there.)
  await dialog(page).getByRole('button', { name: 'Deploys · 2 more', exact: true }).click();
  await expect(item).toHaveAttribute('data-expanded', 'true');
  await title.click();
  await expect(item).toHaveAttribute('data-expanded', 'false');
  await expect(dialog(page).getByRole('button', { name: 'Deploys · 2 more', exact: true })).toBeVisible();
});

test('a click on the cards while they spread out turns them back to the stack without a jump', async ({ page }) => {
  await open(page);
  await openCenter(page);
  await deploys(page);
  const item = groupItem(page, 'Deploys');
  // Where the deepest card lies at rest, collapsed and expanded.
  const rest = () => shown(item).last().evaluate(card => card.getBoundingClientRect().top);
  const collapsed = await rest();
  await top(item).getByRole('heading', { level: 3 }).click();
  await still(page);
  const expanded = await rest();
  await item.getByRole('button', { name: 'Show less', exact: true }).click();
  await still(page);
  expect(await rest()).toBeCloseTo(collapsed, 0);
  const distance = expanded - collapsed;
  expect(distance).toBeGreaterThan(80);

  // A click on the stack's top card, and a second one on the same card 400 ms later, when the deepest
  // card has gone about a quarter of the way. The motion runs at a tenth of its speed: at full speed
  // the expand spring carries the card most of the way within two or three frames.
  await page.getByTestId('center-motion').getByRole('button', { name: '×0.1', exact: true }).click();
  const target = top(item).locator('.cloudlet-card-head');
  const { from, samples, times } = await sampleClick(target, 'Deploy started', { turnAfter: 400, duration: 6000 });
  expect(from).toBeCloseTo(collapsed, 0);
  await expect(item).toHaveAttribute('data-expanded', 'false');
  // It moved down part of the way, then turned and came back up: one turn, every frame a small step,
  // never past the expanded end, at rest exactly in the stack. The collapse spring is a little under
  // critical: the card passes its place in the stack by a few hundredths of the way it came back
  // (under a twentieth) and settles there.
  const peak = Math.max(...samples);
  expect(peak - collapsed).toBeGreaterThan(distance * 0.05);
  expect(peak - collapsed).toBeLessThan(distance * 0.95);
  const turn = samples.indexOf(peak);
  const settle = (peak - collapsed) * 0.05;
  // The first frame after the turn in which the card is back at its place: from there it only settles.
  const back = samples.findIndex((sample, index) => index > turn && sample <= collapsed + 0.5);
  expect(back).toBeGreaterThan(turn);
  for (let index = 1; index < samples.length; index += 1) {
    const step = samples[index]! - samples[index - 1]!;
    // A long frame (a loaded machine) carries the motion further between two samples: the bound grows
    // with the longer of the two frames around the step, never below one frame at 60 Hz.
    const frame = Math.max(times[index]! - times[index - 1]!, index > 1 ? times[index - 1]! - times[index - 2]! : 0);
    expect(Math.abs(step), `frame ${index}, ${Math.round(frame)} ms`).toBeLessThan(distance * 0.3 * Math.max(1, frame / (1000 / 60)));
    if (index <= turn) expect(step).toBeGreaterThanOrEqual(-0.5);
    else if (index <= back) expect(step).toBeLessThanOrEqual(0.5);
    else expect(Math.abs(samples[index]! - collapsed), `frame ${index}`).toBeLessThanOrEqual(settle);
  }
  expect(Math.abs(samples[0]! - from)).toBeLessThan(distance * 0.3);
  for (const sample of samples) {
    expect(sample).toBeGreaterThanOrEqual(collapsed - settle);
    expect(sample).toBeLessThanOrEqual(expanded + 0.5);
  }
  expect(samples.at(-1)!).toBeCloseTo(collapsed, 0);
  await still(page);
  await expect(dialog(page).getByRole('button', { name: 'Deploys · 2 more', exact: true })).toBeVisible();
  await expect(edges(item)).toHaveCount(2);
});

test('a notification without a group stands as a card of its own beside the stacks', async ({ page }) => {
  await open(page);
  await fillGroups(page);
  await openCenter(page);
  // Two stacks and fifteen cards of their own, in the order of their newest notification.
  await expect(topLevel(page)).toHaveCount(17);
  await expect(dialog(page).getByRole('group')).toHaveCount(2);
  await expect(group(page, 'Deploys, 3 notifications')).toBeVisible();
  await expect(group(page, 'mail, 2 notifications')).toBeVisible();
  await expect(dialog(page).getByRole('button', { name: 'mail · 1 more', exact: true })).toBeVisible();
  await expect(edges(groupItem(page, 'mail'))).toHaveCount(1);
  const order = await topLevel(page).evaluateAll(items => items.slice(0, 4).map(item =>
    item.querySelector('[role="group"]')?.getAttribute('aria-label') ?? item.querySelector('h3')!.textContent));
  expect(order).toEqual(['Anna replied', 'Deploys, 3 notifications', 'mail, 2 notifications', 'Storage almost full']);
  const alone = topLevel(page).first();
  await expect(alone).toHaveClass(/cloudlet-card/);
  await expect(alone).not.toHaveAttribute('data-cloudlet-place', /.*/);
  await expect(alone.getByRole('heading', { level: 3 })).toHaveText('Anna replied');
  await expect(alone.getByRole('button', { name: 'Clear notification' })).toHaveCount(1);

  // A new notification without a group goes on top as a card of its own; the stacks stay as they were.
  await labButton(page, 'Socket message').click();
  await expect(topLevel(page)).toHaveCount(18);
  await expect(topLevel(page).first().getByRole('heading', { level: 3 })).toHaveText('New comment');
  await expect(topLevel(page).first()).not.toHaveClass(/cloudlet-center-group/);
  await expect(dialog(page).getByRole('group')).toHaveCount(2);
});

test('a notification arriving in a collapsed stack becomes its top card and the count grows', async ({ page }) => {
  await open(page);
  await fillGroups(page);
  await openCenter(page);
  const item = groupItem(page, 'Deploys');
  await expect(top(item).getByRole('heading', { level: 3 })).toHaveText('Build 482 passed');
  await main(page).getByRole('radio', { name: 'Deploys', exact: true }).check();
  await labButton(page, 'Socket message').click();
  await expect(group(page, 'Deploys, 4 notifications')).toBeVisible();
  await expect(top(item).getByRole('heading', { level: 3 })).toHaveText('New comment');
  await expect(dialog(page).getByRole('button', { name: 'Deploys · 3 more', exact: true })).toBeVisible();
  await expect(item).toHaveAttribute('data-expanded', 'false');
  await still(page);
  // The group moves to the top, the old top card is the first edge, and there are still two edges.
  await expect(topLevel(page).first()).toHaveAttribute('data-cloudlet-motion-key', await item.getAttribute('data-cloudlet-motion-key') ?? '');
  expect(await titles(item)).toEqual([await top(item).locator('h3').textContent(), 'Build 482 passed', 'Deploy failed']);
  await expect(edges(item)).toHaveCount(2);
  await expect(item.locator('.cloudlet-center-group-list > li[data-cloudlet-place="hidden"]')).toHaveCount(1);
});

test('Clear in the group\'s heading arms with "Clear 3" and clears the group with the second press; leaving focus disarms it', async ({ page }) => {
  await open(page);
  await fillGroups(page);
  await openCenter(page);
  const item = groupItem(page, 'Deploys');
  await dialog(page).getByRole('button', { name: 'Deploys · 2 more', exact: true }).click();
  await still(page);
  const clear = item.getByRole('button', { name: 'Clear', exact: true });
  await clear.click();
  await expect(clear).toHaveCount(0);
  const armed = item.getByRole('button', { name: 'Clear 3', exact: true });
  await expect(armed).toHaveAttribute('data-armed', 'true');
  await expect(status(page)).toHaveText('Clear 3');
  // Left alone, it disarms when its 3 s run out.
  await expect(clear).toHaveAttribute('data-armed', 'false', { timeout: 4500 });
  await expect(status(page)).toHaveText('');
  // Focus leaving the armed button disarms it at once (armed from the keyboard, so the button holds
  // focus in WebKit too, where a mouse press focuses no button).
  await clear.focus();
  await page.keyboard.press('Enter');
  await expect(armed).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(item.getByRole('button', { name: 'Clear', exact: true })).toHaveAttribute('data-armed', 'false', { timeout: 1000 });
  await expect(status(page)).toHaveText('');
  // Armed again, the second press clears the group: all three cards, nothing else.
  await clear.click();
  await armed.click();
  await expect(dialog(page).getByRole('group', { name: /^Deploys/ })).toHaveCount(0);
  await expect(groupItem(page, 'Deploys')).toHaveCount(0);
  await expect(topLevel(page)).toHaveCount(16);
  await expect(page.getByTestId('center-state')).toContainText('17 notifications');
  await expect(log(page)).toContainText(/clear fill-\d+, fill-\d+/);
  await expect(group(page, 'mail, 2 notifications')).toBeVisible();
  await still(page);
});

test('the collapsed stack\'s cross arms into "Clear 3" and clears the group with the second press', async ({ page }) => {
  await open(page);
  await fillGroups(page);
  await openCenter(page);
  const item = groupItem(page, 'Deploys');
  const cross = top(item).getByRole('button', { name: 'Clear Deploys', exact: true });
  await expect(cross).toHaveCSS('opacity', '0');
  await top(item).getByRole('heading', { level: 3 }).hover();
  await expect(cross).toHaveCSS('opacity', '1');
  await cross.click();
  // The press arms the cross and does not expand the stack.
  const armed = top(item).getByRole('button', { name: 'Clear 3', exact: true });
  await expect(armed).toHaveAttribute('data-armed', 'true');
  await expect(status(page)).toHaveText('Clear 3');
  await expect(item).toHaveAttribute('data-expanded', 'false');
  await armed.click();
  await expect(groupItem(page, 'Deploys')).toHaveCount(0);
  await expect(topLevel(page)).toHaveCount(16);
  await expect(log(page)).toContainText(/clear fill-\d+, fill-\d+/);
  await still(page);
});

test('Clear all in the panel\'s header clears the whole center with the second press and shows the empty line', async ({ page }) => {
  await open(page);
  await fillGroups(page);
  await openCenter(page);
  const clearAll = dialog(page).getByRole('button', { name: 'Clear all', exact: true });
  await clearAll.click();
  const armed = dialog(page).getByRole('button', { name: 'Clear 20', exact: true });
  await expect(armed).toHaveAttribute('data-armed', 'true');
  await expect(status(page)).toHaveText('Clear 20');
  await expect(topLevel(page)).toHaveCount(17);
  await armed.click();
  await expect(dialog(page).getByText('No notifications')).toBeVisible();
  await expect(topLevel(page)).toHaveCount(0);
  await expect(page.getByTestId('center-state')).toContainText('0 notifications');
  await expect(heading(page)).toBeFocused();
  await expect(dialog(page).getByRole('button', { name: /^Clear/ })).toHaveCount(0);
  await still(page);
  await expect(dialog(page)).toBeVisible();
});

test('the cards of an expanded group dismissed one by one: the last one stands as a full card and leaves for good', async ({ page }) => {
  await open(page);
  await openCenter(page);
  await deploys(page);
  const item = groupItem(page, 'Deploys');
  await dialog(page).getByRole('button', { name: 'Deploys · 2 more', exact: true }).click();
  await expect(item).toHaveAttribute('data-expanded', 'true');
  await still(page);
  const width = (locator: Locator) => locator.evaluate(element => element.getBoundingClientRect().width);
  const card = (title: string) => panel(page).locator('.cloudlet-center-list li.cloudlet-card').filter({ has: page.getByRole('heading', { name: title, exact: true }) });
  // A card of the expanded group is as wide as the list: a normal card's width.
  const full = await width(card(DEPLOYS[0]!));
  expect(full).toBeGreaterThan(200);
  for (const title of DEPLOYS.slice(0, 2)) {
    await card(title).hover();
    await card(title).getByRole('button', { name: 'Clear notification' }).click();
    // One copy leaves and is gone: `still` waits for an empty exits layer.
    await still(page);
  }
  // The group shrank to one: a card of its own, no heading row, as wide as before, at rest.
  const lone = topLevel(page);
  await expect(lone).toHaveCount(1);
  await expect(lone).toHaveClass(/cloudlet-card/);
  await expect(lone).not.toHaveAttribute('data-cloudlet-place', /.*/);
  await expect(lone.getByRole('heading', { level: 3 })).toHaveText(DEPLOYS[2]!);
  await expect(dialog(page).getByRole('group')).toHaveCount(0);
  expect(Math.abs(await width(lone) - full)).toBeLessThan(0.5);
  expect(await lone.evaluate(element => getComputedStyle(element).transform)).toBe('none');
  await lone.hover();
  await lone.getByRole('button', { name: 'Clear notification' }).click();
  await expect(dialog(page).getByText('No notifications')).toBeVisible();
  await still(page);
  // The empty line stays: no card comes back, in the list or as a copy that never left.
  await page.waitForTimeout(600);
  await expect(dialog(page).getByText('No notifications')).toBeVisible();
  await expect(panel(page).locator('li')).toHaveCount(0);
  await expect(panel(page).locator('.cloudlet-center-exits > *')).toHaveCount(0);
  await expect(page.getByTestId('center-state')).toContainText('0 notifications');
});

test('with the keyboard a stack expands and collapses; after a group is cleared focus goes to the next item, after the last to the heading', async ({ page }, info) => {
  await open(page);
  await fillGroups(page);
  await openCenter(page);
  const tab = await nativeTab(page, info);
  const shiftTab = `Shift+${tab}`;
  const more = dialog(page).getByRole('button', { name: 'Deploys · 2 more', exact: true });
  const item = groupItem(page, 'Deploys');
  await more.focus();
  await page.keyboard.press('Enter');
  await expect(item).toHaveAttribute('data-expanded', 'true');
  const title = item.getByRole('button', { name: 'Deploys 3', exact: true });
  await expect(title).toBeFocused();
  // In the heading row Tab goes from the name to "Show less" and "Clear", then into the first card.
  await page.keyboard.press(tab);
  await expect(item.getByRole('button', { name: 'Show less', exact: true })).toBeFocused();
  await page.keyboard.press(tab);
  await expect(item.getByRole('button', { name: 'Clear', exact: true })).toBeFocused();
  await page.keyboard.press(shiftTab);
  await page.keyboard.press(' ');
  await expect(item).toHaveAttribute('data-expanded', 'false');
  await expect(more).toBeFocused();
  // In the collapsed stack Tab reaches the stack's cross, then the button under it.
  await page.keyboard.press(shiftTab);
  const cross = top(item).getByRole('button', { name: 'Clear Deploys', exact: true });
  await expect(cross).toBeFocused();
  await expect(cross).toHaveCSS('opacity', '1');
  await page.keyboard.press(tab);
  await expect(more).toBeFocused();
  await page.keyboard.press(' ');
  await expect(title).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(more).toBeFocused();

  // Cleared with the keyboard, the group hands focus to the next item's first control: the next stack's cross.
  await page.keyboard.press(shiftTab);
  await expect(cross).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(top(item).getByRole('button', { name: 'Clear 3', exact: true })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(groupItem(page, 'Deploys')).toHaveCount(0);
  const mail = groupItem(page, 'mail');
  await expect(top(mail).getByRole('button', { name: 'Clear mail', exact: true })).toBeFocused();
  // That one cleared too, focus goes to the card that follows it.
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await expect(groupItem(page, 'mail')).toHaveCount(0);
  const storage = topLevel(page).filter({ has: page.getByRole('heading', { level: 3, name: 'Storage almost full', exact: true }) });
  await expect(storage.getByRole('button', { name: 'Clear notification' })).toBeFocused();
  await still(page);
});

test('the last group cleared, focus goes to the center\'s heading over "No notifications"', async ({ page }) => {
  await open(page);
  await openCenter(page);
  await deploys(page);
  const item = groupItem(page, 'Deploys');
  const cross = top(item).getByRole('button', { name: 'Clear Deploys', exact: true });
  await cross.focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await expect(groupItem(page, 'Deploys')).toHaveCount(0);
  await expect(dialog(page).getByText('No notifications')).toBeVisible();
  await expect(heading(page)).toBeFocused();
  await expect(log(page)).toContainText(/clear deploy-\d+, deploy-\d+, deploy-\d+/);
  await still(page);
});

test('the accessibility tree reads the stack as a collapsed group named with its count', async ({ page }) => {
  await open(page);
  await openCenter(page);
  await deploys(page);
  await expect(group(page, 'Deploys, 3 notifications')).toMatchAriaSnapshot(`
    - group "Deploys, 3 notifications":
      - list:
        - listitem:
          - text: Success
          - heading "Deploy finished" [level=3]
          - time
          - button "Clear Deploys"
          - paragraph: production · build 483 is live
      - button "Deploys · 2 more" [expanded=false]
  `);
  // The edges are out of the tree and out of Tab.
  for (const edge of await edges(groupItem(page, 'Deploys')).all()) {
    await expect(edge).toHaveAttribute('aria-hidden', 'true');
    await expect(edge).toHaveAttribute('inert', '');
  }
  // Expanded: a heading row with the name and count over three cards with their own titles.
  await dialog(page).getByRole('button', { name: 'Deploys · 2 more', exact: true }).click();
  await expect(group(page, 'Deploys, 3 notifications')).toMatchAriaSnapshot(`
    - group "Deploys, 3 notifications":
      - heading "Deploys 3" [level=3]:
        - button "Deploys 3" [expanded]
      - button "Show less"
      - button "Clear"
      - list:
        - listitem:
          - heading "Deploy finished" [level=4]
        - listitem:
          - heading "Health checks passed" [level=4]
        - listitem:
          - heading "Deploy started" [level=4]
  `);
});

for (const [name, setup] of [
  ['the system preference', async (page: Page) => { await page.emulateMedia({ reducedMotion: 'reduce' }); await open(page); }],
  ['the page switch (reducedMotion prop)', async (page: Page) => { await open(page, '&reduced=1'); }],
] as const) {
  test(`with reduced motion from ${name} a stack expands and collapses without moving, to the same places`, async ({ page }) => {
    await setup(page);
    await openCenter(page);
    await expect(panel(page)).toHaveAttribute('data-reduced-motion', 'true');
    await deploys(page);
    const item = groupItem(page, 'Deploys');
    // Every frame the deepest card is where it rests before or after: no frame in between.
    const expanding = await sampleClick(top(item).locator('.cloudlet-card-head'), 'Deploy started', { duration: 500 });
    await expect(item).toHaveAttribute('data-expanded', 'true');
    await still(page);
    const expanded = await shown(item).last().evaluate(card => card.getBoundingClientRect().top);
    expect(expanded - expanding.from).toBeGreaterThan(80);
    for (const sample of expanding.samples) expect(sample).toBeCloseTo(expanded, 0);
    await expect(item.getByRole('heading', { level: 4 })).toHaveText(DEPLOYS);

    const showLess = item.getByRole('button', { name: 'Show less', exact: true });
    const collapsing = await sampleClick(showLess, 'Deploy started', { duration: 500 });
    await expect(item).toHaveAttribute('data-expanded', 'false');
    for (const sample of collapsing.samples) expect(sample).toBeCloseTo(expanding.from, 0);
    await still(page);
    await expect(edges(item)).toHaveCount(2);
    await expect(top(item).getByRole('heading', { level: 3 })).toHaveText('Deploy finished');
    await expect(dialog(page).getByRole('button', { name: 'Deploys · 2 more', exact: true })).toBeVisible();
  });
}
