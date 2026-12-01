import { devices, expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { finishAudit, nativeTab, openRoute } from './shell-audit.js';

// `?fixture=center`: the NotificationCenter drawer itself — opened by the bell on its hook (and by
// a second button of the same center), closed by Escape, a press on the page and a swipe towards
// its edge; its cards act, send forms, run
// operations and are cleared by their clear button or a swipe away from the edge.
//
// Trackpad streams are dispatched in the page in one go, as in `slider.spec.ts`: `page.mouse.wheel`
// sends sideways deltas in Chromium only, and a runner's delay between its events can split one
// stream into several. Events dispatched together arrive faster than any flick, so a stream stays
// below `MOTION.swipe.minDistance` (24 px) to come back and goes past it to commit.

const main = (page: Page) => page.getByRole('main');
const labButton = (page: Page, name: string) => main(page).getByRole('button', { name, exact: true });
const bell = (page: Page) => page.locator('.center-bell');
/** The center's second button, after the lab's panels: its press reaches the document, as in an app. */
const inbox = (page: Page) => page.locator('.center-inbox');
const dialog = (page: Page) => page.getByRole('dialog', { name: 'Notifications', exact: true });
/** The panel's element, also while it is closing (inert and hidden from the accessibility tree). */
const panel = (page: Page) => page.locator('[data-cloudlet-center]');
const column = (page: Page) => panel(page).locator('.cloudlet-center-column');
const cards = (page: Page) => dialog(page).getByRole('listitem');
const card = (page: Page, title: string) => cards(page).filter({ has: page.getByRole('heading', { level: 3, name: title, exact: true }) });
const titles = (page: Page) => panel(page).locator('.cloudlet-center-list > li h3').allTextContents();
const log = (page: Page) => page.getByTestId('center-log');
const toaster = (page: Page) => page.getByTestId('center-toaster');
const state = (page: Page) => page.getByTestId('center-state');

async function open(page: Page, query = '') {
  await openRoute(page, `/?fixture=center${query}`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Center memory');
}
async function fill(page: Page) {
  await labButton(page, 'Fill 20').click();
  await expect(page.getByTestId('center-bell-count')).toContainText('20');
}
/** Opens the drawer with the bell and waits until the spring has settled. */
async function openCenter(page: Page) {
  await bell(page).click();
  await expect(dialog(page)).toBeVisible();
  await expect(dialog(page).getByRole('heading', { level: 2, name: 'Notifications' })).toBeFocused();
  await settled(page);
}
/** The drawer is at rest: no motion rule moves its first card or the empty line. */
async function settled(page: Page) {
  await expect.poll(() => shift(page), { timeout: 5000 }).toBe(0);
}
async function closed(page: Page) {
  await expect(dialog(page)).toBeHidden();
  await expect(state(page)).toContainText('closed');
  // The closing panel stays inert in the document until its spring settles (~0.5 s).
  await expect(panel(page)).toHaveCount(0);
}
/** Horizontal offset of the first card from where the column puts it at rest, in CSS px. */
const shift = (page: Page) => panel(page).evaluate(root => {
  const first = root.querySelector('.cloudlet-center-list > li, .cloudlet-center-empty')!;
  const box = root.querySelector('.cloudlet-center-stack')!.getBoundingClientRect();
  const style = getComputedStyle(root.querySelector('.cloudlet-center-stack')!);
  return Math.round(first.getBoundingClientRect().left - box.left - parseFloat(style.paddingLeft));
});

/**
 * One trackpad stream over `target`, dispatched in one go; resolves after two frames with the
 * first card's offset (the drawer following the fingers) and whether every sideways event was
 * held back from the browser's history swipe.
 */
function trackpad(target: Locator, deltas: readonly number[]) {
  return target.evaluate(async (element, list) => {
    const root = element.closest('[data-cloudlet-center]')!;
    const stack = root.querySelector('.cloudlet-center-stack')!;
    const rest = () => {
      const first = root.querySelector('.cloudlet-center-list > li')!;
      return first.getBoundingClientRect().left - stack.getBoundingClientRect().left - parseFloat(getComputedStyle(stack).paddingLeft);
    };
    let held = true;
    for (const deltaX of list) {
      const allowed = element.dispatchEvent(new WheelEvent('wheel', { deltaX, deltaY: 0, bubbles: true, cancelable: true, composed: true }));
      if (allowed) held = false;
    }
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    return { offset: root.isConnected && root.querySelector('.cloudlet-center-list > li') ? Math.round(rest()) : null, held };
  }, deltas);
}

test.afterEach(async ({ page }, info) => finishAudit(page, info, 'center-drawer-audit'));

test('the bell opens the drawer at the right edge, and with side "left" at the left edge', async ({ page }) => {
  await open(page);
  await fill(page);
  await openCenter(page);
  await expect(bell(page)).toHaveAttribute('aria-expanded', 'true');
  const width = page.viewportSize()!.width;
  let box = (await column(page).boundingBox())!;
  expect(Math.round(box.x + box.width)).toBeGreaterThanOrEqual(width - 1);
  expect(box.x).toBeGreaterThan(width / 2);
  // The bell toggles it shut again.
  await bell(page).click();
  await closed(page);
  await expect(bell(page)).toHaveAttribute('aria-expanded', 'false');

  await open(page, '&side=left');
  await fill(page);
  await openCenter(page);
  await expect(panel(page)).toHaveAttribute('data-side', 'left');
  box = (await column(page).boundingBox())!;
  expect(Math.round(box.x)).toBeLessThanOrEqual(1);
  expect(box.x + box.width).toBeLessThan(width / 2);
});

test('Escape closes the drawer and gives focus back to the bell', async ({ page }) => {
  await open(page);
  await fill(page);
  await openCenter(page);
  await page.keyboard.press('Escape');
  await closed(page);
  await expect(bell(page)).toBeFocused();
  // Escape inside a card's field closes too; the draft stays with the record.
  await openCenter(page);
  const reply = card(page, 'Anna replied').getByRole('textbox', { name: 'Reply' });
  await reply.fill('On my way');
  await page.keyboard.press('Escape');
  await closed(page);
  await expect(bell(page)).toBeFocused();
  await openCenter(page);
  await expect(card(page, 'Anna replied').getByRole('textbox', { name: 'Reply' })).toHaveValue('On my way');
});

test('a second button of the center opens and closes the drawer too, and focus goes back to the one that opened it', async ({ page }) => {
  await open(page);
  await fill(page);
  await openCenter(page);
  await expect(inbox(page)).toHaveAttribute('aria-expanded', 'true');
  await expect(inbox(page)).toHaveAttribute('aria-controls', (await panel(page).getAttribute('id'))!);
  // Opened by the bell, closed by the other button: its press is not a press outside that its
  // click would follow by opening the drawer again.
  await inbox(page).click();
  await closed(page);
  await expect(inbox(page)).toHaveAttribute('aria-expanded', 'false');
  await expect(bell(page)).toHaveAttribute('aria-expanded', 'false');

  // It opens the drawer, and Escape gives focus back to it, not to the bell.
  await inbox(page).click();
  await expect(dialog(page).getByRole('heading', { level: 2, name: 'Notifications' })).toBeFocused();
  await settled(page);
  await expect(bell(page)).toHaveAttribute('aria-expanded', 'true');
  await page.keyboard.press('Escape');
  await closed(page);
  await expect(inbox(page)).toBeFocused();
  // And the bell closes what the other button opened.
  await inbox(page).click();
  await expect(dialog(page)).toBeVisible();
  await settled(page);
  await bell(page).click();
  await closed(page);

  // Opened by the page itself, the drawer gives focus back to what had it, not to a button.
  const toggle = main(page).getByRole('checkbox', { name: 'Center open' });
  await toggle.focus();
  await page.keyboard.press('Space');
  await expect(dialog(page).getByRole('heading', { level: 2, name: 'Notifications' })).toBeFocused();
  await settled(page);
  await page.keyboard.press('Escape');
  await closed(page);
  await expect(toggle).toBeFocused();
});

test('a press on the page outside the panel closes the drawer', async ({ page }) => {
  await open(page);
  await fill(page);
  await openCenter(page);
  // A press inside the column, between its cards, keeps it open.
  await dialog(page).getByRole('heading', { level: 2 }).click();
  await expect(dialog(page)).toBeVisible();
  await page.getByRole('heading', { level: 1 }).click();
  await closed(page);
  await expect(log(page)).not.toContainText('closed');
});

test('a trackpad stream towards the edge moves the drawer: short of the threshold it comes back, past it the drawer closes', async ({ page }) => {
  await open(page);
  await fill(page);
  await openCenter(page);
  const heading = dialog(page).getByRole('heading', { level: 2 });
  // Fingers moving right (negative deltaX) push the drawer towards the right edge.
  const short = await trackpad(heading, [-5, -5, -5, -5]);
  expect(short.held).toBe(true);
  expect(short.offset).toBeGreaterThan(10);
  expect(short.offset).toBeLessThan(40);
  await settled(page);
  await expect(dialog(page)).toBeVisible();

  const far = await trackpad(heading, Array.from({ length: 8 }, () => -20));
  expect(far.held).toBe(true);
  await closed(page);
  await expect(bell(page)).toBeFocused();
  await expect(log(page)).not.toContainText('closed');
});

test('the drawer follows a mouse drag towards the edge and springs back when let go short of the threshold', async ({ page }) => {
  await open(page);
  await fill(page);
  await openCenter(page);
  const box = (await dialog(page).getByRole('heading', { level: 2 }).boundingBox())!;
  const x = box.x + 20, y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  for (let step = 1; step <= 10; step += 1) await page.mouse.move(x + step * 6, y);
  await expect.poll(() => shift(page)).toBeGreaterThan(30);
  // A pause before letting go is not a flick: 60 px is short of 30 % of the column.
  await page.waitForTimeout(150);
  await page.mouse.up();
  await settled(page);
  await expect(dialog(page)).toBeVisible();
  // Dragged on past the threshold it closes.
  await page.mouse.move(x, y);
  await page.mouse.down();
  for (let step = 1; step <= 10; step += 1) await page.mouse.move(x + step * 20, y);
  await page.mouse.up();
  await closed(page);
});

test('a trackpad stream away from the edge on a card clears it; the cards below move up without a jump', async ({ page }) => {
  await open(page);
  await fill(page);
  await openCenter(page);
  const before = await titles(page);
  expect(before.slice(0, 3)).toEqual(['Anna replied', 'Build 482 passed', 'Message archived']);
  const target = card(page, 'Build 482 passed').getByRole('heading', { level: 3 });
  // Fingers moving left (positive deltaX) on a card at the right edge; the third card is sampled every frame.
  const result = await target.evaluate(async (element, list) => {
    const items = () => [...element.closest('ul')!.children];
    const third = items()[2]!;
    const from = third.getBoundingClientRect().top;
    const to = items()[1]!.getBoundingClientRect().top;
    let held = true;
    for (const deltaX of list) {
      if (element.dispatchEvent(new WheelEvent('wheel', { deltaX, deltaY: 0, bubbles: true, cancelable: true, composed: true }))) held = false;
    }
    const samples: number[] = [];
    const start = performance.now();
    while (performance.now() - start < 1200) {
      await new Promise(resolve => requestAnimationFrame(resolve));
      samples.push(third.getBoundingClientRect().top);
    }
    return { from, to, samples, held };
  }, [20, 20, 20, 20, 20, 20, 20, 20]);
  expect(result.held).toBe(true);
  await expect(card(page, 'Build 482 passed')).toHaveCount(0);
  await expect(log(page)).toContainText(/closed fill-\d+ · swipe · user/);
  expect(await titles(page)).toEqual(before.filter(title => title !== 'Build 482 passed'));
  // FLIP: the third card starts where it was and glides up to the second card's place — every
  // frame closer, no frame taking most of the way, at rest exactly there.
  const distance = result.from - result.to;
  expect(distance).toBeGreaterThan(40);
  const { samples } = result;
  expect(Math.abs(samples[0]! - result.from)).toBeLessThan(distance * 0.5);
  for (let index = 1; index < samples.length; index += 1) {
    expect(samples[index]!).toBeLessThanOrEqual(samples[index - 1]! + 0.5);
    expect(samples[index - 1]! - samples[index]!).toBeLessThan(distance * 0.5);
  }
  expect(samples.at(-1)!).toBeCloseTo(result.to, 0);
  // The leaving copy is gone once it has flown out.
  await expect(panel(page).locator('.cloudlet-center-exits > *')).toHaveCount(0);
  await expect(dialog(page)).toBeVisible();
});

test('the clear button takes the time\'s place on hover and on keyboard focus, and clears the card', async ({ page }, info) => {
  await open(page);
  await fill(page);
  await openCenter(page);
  const first = card(page, 'Anna replied');
  const clear = first.getByRole('button', { name: 'Clear notification' });
  const time = first.locator('time');
  await expect(clear).toHaveCSS('opacity', '0');
  await first.getByRole('heading', { level: 3 }).hover();
  await expect(clear).toHaveCSS('opacity', '1');
  await expect(time).toHaveCSS('opacity', '0');
  await page.mouse.move(1, 1);
  await expect(clear).toHaveCSS('opacity', '0');
  await expect(time).toHaveCSS('opacity', '1');

  // Keyboard: from the heading, Tab reaches the header's Clear all and the panel's close button, then
  // the first card's clear button, in every engine (the list's scroller is no Tab stop of its own, in
  // Firefox either).
  const tab = await nativeTab(page, info);
  await page.keyboard.press(tab);
  await expect(dialog(page).getByRole('button', { name: 'Clear all' })).toBeFocused();
  await page.keyboard.press(tab);
  await expect(dialog(page).getByRole('button', { name: 'Close notifications' })).toBeFocused();
  await page.keyboard.press(tab);
  await expect(clear).toBeFocused();
  await expect(clear).toHaveCSS('opacity', '1');
  await page.keyboard.press('Enter');
  await expect(first).toHaveCount(0);
  await expect(log(page)).toContainText(/closed fill-\d+ · close-button · user/);
  // Focus goes to the card that followed.
  await expect(card(page, 'Build 482 passed').getByRole('button', { name: 'Clear notification' })).toBeFocused();
  // A mouse press on a hovered card's clear button clears it too.
  const next = card(page, 'Build 482 passed');
  await next.getByRole('heading', { level: 3 }).hover();
  await next.getByRole('button', { name: 'Clear notification' }).click();
  await expect(next).toHaveCount(0);
  await expect(cards(page)).toHaveCount(18);
});

test('an action runs and removes its record on success; a failed action shows its error in the card', async ({ page }) => {
  await open(page);
  await openCenter(page);
  await expect(dialog(page).getByText('No notifications')).toBeVisible();
  await labButton(page, 'Command').click();
  const done = card(page, 'Message archived 1');
  await expect(done).toBeVisible();
  await done.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(done).toHaveCount(0);
  await expect(log(page)).toContainText('closed command-1 · action-success · user');

  await labButton(page, 'Command · error').click();
  const failing = card(page, 'Message archived 2');
  const undo = failing.getByRole('button', { name: 'Undo', exact: true });
  await undo.click();
  await expect(failing.getByText('Could not undo. You are offline.')).toBeVisible();
  await expect(undo).toHaveAccessibleDescription('Could not undo. You are offline.');
  await expect(log(page)).toContainText('action-failed command-2 · Could not undo. You are offline.');
  await expect(failing).toBeVisible();
  await expect(toaster(page)).toHaveText('Toaster: empty');
});

test('a form in a card sends; an empty required field shows its error under the field', async ({ page }) => {
  await open(page);
  await openCenter(page);
  await labButton(page, 'Form').click();
  const form = card(page, 'Anna asks 1');
  const reply = form.getByRole('textbox', { name: 'Reply' });
  await form.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(form.getByText('This field is required')).toBeVisible();
  await expect(reply).toHaveAttribute('aria-invalid', 'true');
  await expect(reply).toHaveAccessibleDescription('This field is required');
  await expect(dialog(page)).toBeVisible();
  await reply.fill('Yes, at 7');
  await form.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(form).toHaveCount(0);
  await expect(log(page)).toContainText('closed form-1 · action-success · user');
});

test('an operation shows its progress in the card; Retry and cancellation work', async ({ page }) => {
  await open(page);
  await openCenter(page);
  await labButton(page, 'Operation · error').click();
  // Without a progress value the card shows its course as the loading kind with a spinner.
  const pending = card(page, 'Uploading 1');
  await expect(pending).toHaveAttribute('data-kind', 'loading');
  await expect(pending.locator('.cloudlet-spinner')).toBeVisible();
  await expect(pending).toMatchAriaSnapshot(`
    - listitem:
      - text: In progress
      - heading "Uploading 1" [level=3]
      - paragraph: report.pdf
      - button "Request cancellation"
  `);
  // The lab's operation fails after 2 s.
  const failed = card(page, 'Upload 1 failed');
  await expect(failed).toBeVisible({ timeout: 5000 });
  await failed.getByRole('button', { name: 'Retry', exact: true }).click();
  await expect(card(page, 'Uploading 1').locator('.cloudlet-spinner')).toBeVisible();
  await card(page, 'Uploading 1').getByRole('button', { name: 'Request cancellation', exact: true }).click();
  // The request is taken: the title says so and the button is gone. The lab's work ignores the
  // signal, so the attempt still ends in its error.
  const cancelling = card(page, 'Cancellation requested');
  await expect(cancelling).toBeVisible();
  await expect(cancelling.getByRole('button', { name: 'Request cancellation' })).toHaveCount(0);
  await expect(card(page, 'Upload 1 failed')).toBeVisible({ timeout: 5000 });
  await expect(state(page)).toContainText('open');
  await expect(toaster(page)).toHaveText('Toaster: empty');
});

test('a notification that arrives in the open center is listed at the top, and the Toaster does not show it', async ({ page }) => {
  await open(page);
  await fill(page);
  await openCenter(page);
  await labButton(page, 'With description').click();
  await expect(cards(page)).toHaveCount(21);
  await expect(cards(page).first().getByRole('heading', { level: 3 })).toHaveText('New comment 21');
  await expect(toaster(page)).toHaveText('Toaster: empty');
  await expect(page.locator('.cloudlet-host .cloudlet-pill')).toHaveCount(0);
});

for (const [name, setup] of [
  ['the system preference', async (page: Page) => { await page.emulateMedia({ reducedMotion: 'reduce' }); await open(page); }],
  ['the page switch (reducedMotion prop)', async (page: Page) => { await open(page, '&reduced=1'); }],
] as const) {
  test(`with reduced motion from ${name} the drawer opens and closes without moving, with the same list`, async ({ page }) => {
    await setup(page);
    await fill(page);
    // Open from inside the page and read every frame: the first card never leaves its place.
    const lefts = await bell(page).evaluate(async element => {
      (element as HTMLButtonElement).click();
      const seen: number[] = [];
      for (let frame = 0; frame < 20; frame += 1) {
        await new Promise(resolve => requestAnimationFrame(resolve));
        const first = document.querySelector('[data-cloudlet-center] .cloudlet-center-list > li');
        if (first) seen.push(Math.round(first.getBoundingClientRect().left));
      }
      return seen;
    });
    expect(lefts.length).toBeGreaterThan(10);
    expect(new Set(lefts).size).toBe(1);
    await expect(dialog(page)).toBeVisible();
    await expect(panel(page)).toHaveAttribute('data-reduced-motion', 'true');
    const list = await titles(page);
    expect(list).toHaveLength(20);
    // Swipes are off; the buttons stay.
    await trackpad(dialog(page).getByRole('heading', { level: 2 }), Array.from({ length: 8 }, () => -20));
    await expect(dialog(page)).toBeVisible();
    await page.keyboard.press('Escape');
    await closed(page);
    await bell(page).click();
    await expect(dialog(page)).toBeVisible();
    expect(await titles(page)).toEqual(list);
    await dialog(page).getByRole('button', { name: 'Close notifications' }).click();
    await closed(page);
  });
}

test('the panel is a dialog named Notifications; a card reads its kind, title, description and action', async ({ page }) => {
  await open(page);
  await fill(page);
  await openCenter(page);
  await expect(page.getByRole('dialog')).toHaveAccessibleName('Notifications');
  await expect(dialog(page)).not.toHaveAttribute('aria-modal', /.*/);
  await expect(dialog(page).getByRole('heading', { level: 2 })).toHaveText('Notifications');
  await expect(dialog(page).getByRole('list')).toBeVisible();
  await expect(card(page, 'Build 482 passed')).toMatchAriaSnapshot(`
    - listitem:
      - text: Success
      - heading "Build 482 passed" [level=3]
      - time
      - button "Clear notification"
      - paragraph: main · 3 min 12 s
  `);
  await expect(card(page, 'Message archived')).toMatchAriaSnapshot(`
    - listitem:
      - heading "Message archived" [level=3]
      - time
      - button "Clear notification"
      - paragraph: The thread moved to the archive.
      - button "Undo"
  `);
});

test('touch (Chromium): a finger away from the edge on a card clears it, towards the edge on the panel closes it', async ({ browser, browserName }, info) => {
  test.skip(browserName !== 'chromium', 'Touch sequences are dispatched through the Chromium DevTools protocol.');
  const context = await browser.newContext({ ...devices['Pixel 6a'], baseURL: 'http://127.0.0.1:4173' });
  try {
    const page = await context.newPage();
    await open(page);
    await fill(page);
    await bell(page).tap();
    await expect(dialog(page)).toBeVisible();
    await settled(page);
    const client = await context.newCDPSession(page);
    const swipe = async (target: Locator, dx: number, dy = 0) => {
      const box = (await target.boundingBox())!;
      const x = box.x + box.width / 2, y = box.y + box.height / 2;
      await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
      for (let step = 1; step <= 8; step += 1) {
        await page.waitForTimeout(16);
        await client.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + dx * step / 8, y: y + dy * step / 8 }] });
      }
      await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    };
    // Vertical on a card: the list scrolls natively, nothing is cleared.
    await swipe(card(page, 'Message archived').getByRole('heading', { level: 3 }), 0, -120);
    await expect(cards(page)).toHaveCount(20);
    await swipe(card(page, 'Build 482 passed').getByRole('heading', { level: 3 }), -200);
    await expect(card(page, 'Build 482 passed')).toHaveCount(0);
    await expect(log(page)).toContainText(/closed fill-\d+ · swipe · user/);
    await expect(cards(page)).toHaveCount(19);
    await swipe(dialog(page).getByRole('heading', { level: 2 }), 200);
    await closed(page);
    await finishAudit(page, info, 'center-drawer-touch-audit');
  } finally {
    await context.close();
  }
});
