#!/usr/bin/env node
/**
 * Walks the kit's docs in headless Chromium against the static export — the Introduction and
 * Installation of the kit, the Toaster's pages, the color picker's, the color palette's and the
 * notification center's: every
 * page of the sidebar opens with a clean console, the drawer and the table of contents work, Copy copies
 * the example, and axe finds no violations with the drawer closed and open. The component page:
 * the tabs of its Installation switch from the keyboard and copy their example, its Preview shows
 * one notification and five on the page Toaster (top on desktop, bottom on phones:
 * `position="auto"`), its Position, Side and Direction move that Toaster with the code under them,
 * from the mouse and the keyboard, Auto keeps the Side at Center with Left and Right off, Examples run where they put it and leaving the page resets it,
 * and its Examples run the whole catalog. Guides: every demo button of the
 * component page, Notifications, Operations and Forms shows its own
 * toast; in a group the pressed button selects the snippet under the stage; a long snippet unfolds
 * under Show code.
 * The kit's Introduction and Installation: every command and code block copies, every link into
 * the docs lands on a page and a heading, the Toaster, the color picker, the color palette and the
 * notification center are linked, axe is clean. The sidebar lists those four in the kit's order. The color picker's and the color palette's pages: their
 * sections go Preview, Installation, Usage, Examples, API Reference; every live example answers
 * the keyboard in place and copies the code under it, every code block copies, every link into
 * the docs lands on a page and a heading, axe is clean and the page never scrolls sideways. Their
 * Previews: Component, Format
 * and Opacity change the live picker, the value and the code (the picker's own format switch moves
 * the Format control, the open panel is not clipped); Max, Format and Opacity change the live
 * palette, its array and the code, and a smaller Max drops the last colors; both from the mouse
 * and the keyboard, with Copy, reduced motion and axe.
 * The notification center's page: its sections go Preview, Installation, Usage, Examples, Agent, API
 * Reference; every code block copies, every link into the docs lands, axe is clean, no sideways
 * scroll (375 px on phones, the open center too). Its Preview: the bell is on once the page's center
 * exists, Send a notification, Send a group and From your backend (mouse, Enter, Space) are counted
 * on the bell, the bell opens the panel with the focus on its heading, `aria-expanded` and
 * `aria-controls`, the group's stack expands, Escape closes and the focus is back on the bell, Enter
 * on the bell opens it too; Side and Backdrop change the code and the panel's `data-side` and
 * `data-backdrop`, Copy gives the code; axe with the center closed, open and its group expanded.
 * Its six examples each do what their code says, open the center on what they sent and copy their
 * code; the kept notification survives a reload and its button still works. Leaving the page: on
 * the Toaster's page there is no center and a Run with a description is not kept. Every step on the
 * center waits for its springs to rest, not for a time; the page's storage is emptied before each
 * part (on another page, where no center writes it), so neither parts nor scenarios inherit
 * notifications.
 * Styling and the advanced pages (Positioning, SSR, CSP, Accessibility) pass axe, the page never scrolls sideways, and every table wider
 * than the column scrolls inside itself. Style editor: the stage frame shows a
 * pinned pill and an open Island that stays open while the controls are pressed, the radius control
 * and the morphing color picker change the computed CSS and copied stylesheet for the site theme,
 * Copy link shares the current URL, a new tab restores it, an old `theme=` link is a foreign
 * parameter, Reset preserves foreign parameters, and Back skips intermediate edits. An editor
 * screenshot and axe audit per scenario cover light/dark × desktop/phone.
 * Reference:
 * the Toaster's five pages and the bridge's two keep every section other pages link to and have no Next steps, fit the width
 * (rows of three or more columns are a grid line with the description
 * under it, every row a card on phones), every link to a docs anchor lands on
 * an existing heading, and axe is clean. Search and agents: the search window opens from its
 * button, ⌘K / Ctrl K and `/` (not on the landings, `/` stays a character in the
 * field), a word from Accessibility finds the page and Enter opens it, arrows move, there is an
 * empty and a no-result state, Escape closes and gives the focus back, axe is clean with it open;
 * the drawer opens and closes from the keyboard; "notification center", `createNotificationCenter` and
 * `useNotificationCenter` find the center's page; `/llms.txt`, `/llms-full.txt`, the `.md` of a page
 * and the registry items (the center's too) are served, and the lists for agents, the sitemap and
 * the search index know the component pages. Agents: the demo runs, waits at the press that needs a person, goes on once
 * "Send to client" is pressed in the Island, and finishes; axe, no sideways scroll at 375 px, and the
 * search finds the page by "agent".
 *
 *   npm run build && npm run build:site
 *   node apps/site/scripts/record-docs.mjs <out-dir> [scenario ...]
 *
 * Writes a PNG per step, a video per scenario and report.json; exits 1 on any failure.
 */
import AxeBuilder from '@axe-core/playwright';
import { mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { chromium } from '@playwright/test';
import { serve } from './serve-out.mjs';

const DESKTOP = { viewport: { width: 1440, height: 900 } };
const PHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };

const SCENARIOS = {
  'desktop-light': { context: { ...DESKTOP, colorScheme: 'light' } },
  'desktop-dark': { context: { ...DESKTOP, colorScheme: 'dark' } },
  'mobile-light': { context: { ...PHONE, colorScheme: 'light' } },
  'mobile-dark': { context: { ...PHONE, colorScheme: 'dark' } },
};

const wait = (page, ms) => page.waitForTimeout(ms);

/** The component page's sections and its Examples groups (DEMO_GROUPS), as table-of-contents links. */
const TOC_ENTRIES = ['preview', 'installation', 'usage', 'examples', 'kinds', 'content', 'actions', 'forms', 'promises', 'attention', 'stack', 'agent', 'api-reference'].map((id) => `#${id}`);

/** What the page Toaster shows: edge, state and the visible titles. */
async function toaster(page) {
  return page.evaluate(() => {
    const host = document.querySelector('.cloudlet-host');
    const visible = (element) => {
      const box = element.getBoundingClientRect();
      return box.width > 0 && box.height > 0 && getComputedStyle(element).visibility !== 'hidden';
    };
    return {
      edge: host?.getAttribute('data-edge') ?? null,
      state: host?.getAttribute('data-state') ?? null,
      pill: host?.querySelector('.cloudlet-pill')?.getAttribute('aria-label') ?? null,
      titles: [...(host?.querySelectorAll('.cloudlet-title') ?? [])].filter(visible).map((title) => title.textContent?.trim() ?? ''),
    };
  });
}

/** Copies a code block with its Copy button and compares the clipboard with the block's text. */
async function copyBlock(page, figure) {
  await figure.scrollIntoViewIfNeeded();
  // The button of the code bar by its class: a color picker on the stage has a Copy button of its own.
  await figure.locator('.docs-code-button').click();
  await wait(page, 300);
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  const source = await figure.locator('pre').evaluate((pre) => pre.textContent?.replace(/\n$/u, '') ?? '');
  return { ok: copied === source && copied.length > 0, length: copied.length, label: await figure.locator('.docs-code-title').textContent() };
}

/** Installation of the component page: npm / shadcn tabs from the keyboard, each tab's example copies verbatim. */
async function installation(page, base, still, failures) {
  await page.goto(`${base}/docs/components/toaster#installation`);
  await wait(page, 600);
  await still('installation');
  const result = { axe: await axe(page), tabs: [] };
  const tabs = page.getByRole('tab');
  await tabs.first().focus();
  for (const key of [null, 'ArrowRight', 'ArrowRight']) {
    if (key) await page.keyboard.press(key);
    await wait(page, 250);
    const selected = await page.locator('[role="tab"][aria-selected="true"]').textContent();
    const focused = await page.evaluate(() => document.activeElement?.textContent ?? '');
    const blocks = page.locator('[role="tabpanel"] .docs-code');
    const copy = await copyBlock(page, blocks.last());
    result.tabs.push({ key, selected, focused, blocks: await blocks.count(), copy });
    if (selected !== focused || (await blocks.count()) !== 2 || !copy.ok) failures.push(`installation tab ${key}: ${JSON.stringify(result.tabs.at(-1))}`);
    await tabs.first().scrollIntoViewIfNeeded();
    await page.locator('[role="tab"][aria-selected="true"]').focus();
  }
  // → moves npm → shadcn → npm (wraps).
  const order = result.tabs.map((tab) => tab.selected);
  if (order.join(',') !== 'npm,shadcn,npm') failures.push(`installation tab order: ${order}`);
  await page.getByRole('tab', { name: 'shadcn' }).click();
  await wait(page, 300);
  await still('installation-shadcn');
  return result;
}

/** The page's own Toaster (not a Toaster inside the article, as the Style editor has): where it sits. */
async function pageHost(page) {
  return page.evaluate(() => {
    const host = [...document.querySelectorAll('.cloudlet-host')].find((element) => !element.closest('article'));
    return { position: host?.dataset.position ?? null, edge: host?.dataset.edge ?? null, align: host?.dataset.align ?? null, dir: host?.getAttribute('dir') ?? null };
  });
}

/** The code the Preview shows for a setting: `<Toaster />` with the props off their defaults. */
const toasterCode = (position, dir) => `<Toaster${position === 'auto' ? '' : ` position="${position}"`}${dir === 'ltr' ? '' : ` dir="${dir}"`} />`;

/**
 * Preview of the component page, the live page Toaster: its two buttons are enabled after mount
 * and show one notification and five; every control moves the page Toaster (`data-position`,
 * `data-edge`, `data-align` and `dir` of its host) and the code under them follows and copies
 * verbatim; a Run of the Examples lands where the controls put it; Tab goes button, button, the
 * three radio groups (arrows move inside), the Styling link, Copy, the code; Auto takes the Side to
 * Center and turns Left and Right off (neither a click nor an arrow reaches them), Top and Bottom
 * take every side, and the code is `<Toaster />` on Auto at any width; with reduced motion
 * the code swaps without its fade and the stack moves at once; leaving the page puts the Toaster
 * back to `auto`, and coming back starts the controls at their defaults.
 */
async function preview(page, base, phone, still, failures) {
  // A fresh document: after the Installation scenario a goto to #preview would be a fragment
  // navigation, a history entry the app router never wrote, and Back to it leaves Styling on screen.
  await page.goto('about:blank');
  await page.goto(`${base}/docs/components/toaster#preview`);
  await wait(page, 600);
  await still('preview');
  const fail = (step, value) => failures.push(`preview ${step}: ${JSON.stringify(value)}`);
  const result = { axe: { page: await axe(page) }, steps: [] };
  const figure = page.locator('.docs-preview');
  const one = figure.locator('[data-preview="one"]');
  const five = figure.locator('[data-preview="five"]');
  const code = () => figure.locator('pre').evaluate((pre) => pre.textContent ?? '');
  // Mid-screen before every press: on a phone the stack sits at the bottom, over whatever is under it.
  const press = async (locator) => {
    await locator.evaluate((element) => element.scrollIntoView({ block: 'center' }));
    await locator.click();
  };
  const pick = async (group, option) => {
    await press(figure.getByRole('group', { name: group, exact: true }).getByText(option, { exact: true }));
    await wait(page, 300);
  };
  // position="auto": the top edge on a desktop, the bottom one on a phone.
  const auto = phone ? 'bottom' : 'top';

  // The page says once what the snippets assume, above the first demo block of the Examples.
  result.note = await page.locator('.docs-demo-note').count();
  result.enabled = (await one.isEnabled()) && (await five.isEnabled());
  result.initial = { code: await code(), host: await pageHost(page) };
  if (result.note !== 1 || !result.enabled) fail('buttons', result);
  if (result.initial.code !== '<Toaster />' || result.initial.host.position !== 'auto' || result.initial.host.edge !== auto || result.initial.host.dir !== 'ltr') fail('defaults', result.initial);

  // Keyboard: Tab reaches every control once, a radio group by its checked option.
  await one.focus();
  const path = [];
  for (let step = 0; step < 8; step += 1) {
    path.push(await page.evaluate(() => {
      const element = document.activeElement;
      if (!element) return null;
      if (element.matches('[data-preview]')) return element.getAttribute('data-preview');
      if (element.matches('input[type="radio"]')) return `radio:${element.value}`;
      if (element.matches('a')) return `link:${element.textContent}`;
      if (element.matches('button')) return `button:${element.getAttribute('aria-label')}`;
      return element.tagName.toLowerCase();
    }));
    await page.keyboard.press('Tab');
  }
  result.tab = path;
  const expectedPath = ['one', 'five', 'radio:auto', 'radio:center', 'radio:ltr', 'link:Customize the look', 'button:Copy Toaster', 'pre'];
  if (path.join(',') !== expectedPath.join(',')) fail('tab path', path);
  // Arrows move inside a group and move the Toaster with it.
  await figure.locator('input[value="auto"]').focus();
  await page.keyboard.press('ArrowRight');
  await wait(page, 300);
  result.arrow = { checked: await figure.locator('fieldset:has(input[value="auto"]) input:checked').getAttribute('value'), host: await pageHost(page), code: await code() };
  await page.keyboard.press('ArrowLeft');
  await wait(page, 300);
  if (result.arrow.checked !== 'top' || result.arrow.host.position !== 'top-center' || result.arrow.code !== toasterCode('top-center', 'ltr')) fail('arrows', result.arrow);
  if ((await pageHost(page)).position !== 'auto') fail('arrow back', await pageHost(page));

  await press(one);
  await wait(page, 1200);
  result.toast = await toaster(page);
  await still('run');
  result.axe.toast = await axe(page);
  if (result.toast.edge !== auto || !result.toast.titles.includes('Synced to the cloud')) fail('show a notification', result.toast);

  // Every control: the host and the code follow.
  const steps = [
    ['Position', 'Top', 'top-center', 'top', 'center', 'ltr'],
    ['Side', 'Left', 'top-left', 'top', 'left', 'ltr'],
    ['Side', 'Right', 'top-right', 'top', 'right', 'ltr'],
    ['Position', 'Bottom', 'bottom-right', 'bottom', 'right', 'ltr'],
    ['Direction', 'RTL', 'bottom-right', 'bottom', 'right', 'rtl'],
    // Auto from Right: the Side goes to Center.
    ['Position', 'Auto', 'auto', auto, 'center', 'rtl'],
    ['Direction', 'LTR', 'auto', auto, 'center', 'ltr'],
  ];
  for (const [group, option, position, edge, align, dir] of steps) {
    await pick(group, option);
    const step = { group, option, host: await pageHost(page), code: await code() };
    result.steps.push(step);
    const host = step.host;
    if (host.position !== position || host.edge !== edge || host.align !== align || host.dir !== dir || step.code !== toasterCode(position, dir)) fail(`${group} ${option}`, step);
    if (option === 'RTL') await still('preview-rtl');
  }

  // Auto lives in the centre: Left and Right are shown but off, a click on them and the arrows
  // inside the group leave Center checked and the Toaster at auto.
  const sideGroup = figure.getByRole('group', { name: 'Side', exact: true });
  const sides = () => sideGroup.locator('input').evaluateAll((inputs) => inputs.map((input) => `${input.value}${input.disabled ? ':off' : ''}${input.checked ? ':checked' : ''}`).join(','));
  result.auto = { sides: await sides() };
  // Forced: Playwright would wait for a disabled control to turn on; the browser drops the click.
  await sideGroup.evaluate((element) => element.scrollIntoView({ block: 'center' }));
  for (const option of ['Left', 'Right']) await sideGroup.getByText(option, { exact: true }).click({ force: true });
  await wait(page, 300);
  result.auto.clicked = { sides: await sides(), host: await pageHost(page), code: await code() };
  await sideGroup.locator('input[value="center"]').focus();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await wait(page, 300);
  result.auto.arrows = { sides: await sides(), host: await pageHost(page), focused: await page.evaluate(() => (document.activeElement instanceof HTMLInputElement ? document.activeElement.value : null)) };
  await still('preview-auto');
  const centred = 'left:off,center:checked,right:off';
  if (result.auto.sides !== centred || result.auto.clicked.sides !== centred || result.auto.clicked.host.position !== 'auto' || result.auto.clicked.code !== '<Toaster />') fail('auto sides', result.auto);
  if (result.auto.arrows.sides !== centred || result.auto.arrows.focused !== 'center' || result.auto.arrows.host.position !== 'auto') fail('auto arrows', result.auto.arrows);
  // Top frees every side again.
  await pick('Position', 'Top');
  result.auto.top = await sides();
  if (result.auto.top !== 'left,center:checked,right') fail('top sides', result.auto.top);

  // Five notifications in a corner; the code copies as shown.
  await pick('Position', 'Top');
  await pick('Side', 'Left');
  // An empty stack first: the notification shown above leaves on its timer, so the count after the
  // press is this button's own.
  await page.waitForFunction(() => !document.querySelector('.cloudlet-host .cloudlet-pill'), null, { timeout: 15000 }).catch(() => {});
  const before = (await toaster(page)).pill;
  await press(five);
  await wait(page, 1200);
  result.five = { ...(await toaster(page)), host: await pageHost(page), before };
  await still('preview-five');
  // The pill names how many are stacked: exactly five.
  result.five.stacked = Number(/(\d+) notifications/u.exec(result.five.pill ?? '')?.[1] ?? 0);
  if (before !== null || result.five.host.align !== 'left' || result.five.edge !== 'top' || !result.five.titles.includes('Altocumulus drifted by') || result.five.stacked !== 5) fail('show five', result.five);
  result.copy = await copyBlock(page, figure);
  if (!result.copy.ok || (await code()) !== toasterCode('top-left', 'ltr')) fail('copy', result.copy);

  // A Run of the Examples lands where the Preview put the Toaster.
  await pick('Position', 'Bottom');
  const run = page.locator('.docs-demo:not(.docs-preview) .docs-demo-trigger[data-demo="error"]').first();
  await press(run);
  await wait(page, 1200);
  result.examples = await toaster(page);
  result.examples.host = await pageHost(page);
  await still('preview-examples');
  if (result.examples.edge !== 'bottom' || result.examples.host.align !== 'left' || !result.examples.titles.includes('Sync got lost in the fog')) fail('run in Examples', result.examples);

  // Reduced motion: the new code is there without its fade, the stack is already on its side.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await press(figure.getByRole('group', { name: 'Side', exact: true }).getByText('Right', { exact: true }));
  // A render and an effect later; nothing of either moves (a fade would still run its 220 ms).
  await wait(page, 150);
  result.reduced = await page.evaluate(() => {
    const pre = document.querySelector('.docs-preview pre');
    const host = [...document.querySelectorAll('.cloudlet-host')].find((element) => !element.closest('article'));
    return { animation: pre ? getComputedStyle(pre).animationName : null, align: host?.dataset.align ?? null };
  });
  await page.emulateMedia({ reducedMotion: null });
  if (result.reduced.animation !== 'none' || result.reduced.align !== 'right') fail('reduced motion', result.reduced);

  // Leaving the page (a client-side link) puts the Toaster back; coming back resets the controls.
  await press(figure.getByRole('link', { name: 'Customize the look' }));
  await page.waitForURL('**/docs/components/toaster/styling');
  await wait(page, 600);
  result.left = await pageHost(page);
  await page.goBack();
  await page.waitForURL((url) => url.pathname === '/docs/components/toaster');
  await wait(page, 600);
  result.back = { checked: await figure.locator('input:checked').evaluateAll((inputs) => inputs.map((input) => input.value)), code: await code(), host: await pageHost(page) };
  if (result.left.position !== 'auto' || result.left.dir !== 'ltr') fail('leave', result.left);
  if (result.back.checked.join(',') !== 'auto,center,ltr' || result.back.code !== '<Toaster />' || result.back.host.position !== 'auto') fail('back', result.back);
  return result;
}

/** The color picker's and the color palette's pages in the docs. */
const PICKER_PAGE = '/docs/components/color-picker';
const PALETTE_PAGE = '/docs/components/color-palette';

/** The codes the picker's and the palette's Preview show: the lines that follow the controls. */
const pickerLine = (component, format, alpha) => `  return <${component} color={color} onChange={setColor}${format === 'hex' ? '' : ` defaultFormat="${format}"`}${alpha ? ' alpha' : ''} />;`;
const paletteLine = (max, format, alpha) => `  return <ColorPalette colors={colors} onChange={setColors}${max === '4' ? '' : ` max={${max}}`}${format === 'hex' ? '' : ` defaultFormat="${format}"`}${alpha ? ' alpha' : ''} />;`;

/**
 * A Preview of a color component, on `path`: `figure` holds the live component, the value its
 * `onChange` gave, the controls and the code. Shared by the picker's and the palette's scenarios.
 */
function colorPreview(page, selector) {
  const figure = page.locator(selector);
  return {
    figure,
    code: () => figure.locator('.docs-demo-code pre').evaluate((pre) => pre.textContent ?? ''),
    value: () => figure.locator('.docs-preview-value').evaluate((output) => output.textContent ?? ''),
    checked: (group) => figure.locator('.docs-preview-controls').getByRole('group', { name: group, exact: true }).locator('input:checked').getAttribute('value'),
    pick: async (group, option) => {
      const label = figure.locator('.docs-preview-controls').getByRole('group', { name: group, exact: true }).getByText(option, { exact: true });
      await label.evaluate((element) => element.scrollIntoView({ block: 'center' }));
      await label.click();
      await wait(page, 250);
    },
  };
}

/**
 * Preview of the color picker: Component, Format and Opacity change the live picker, the value and
 * the code, from the mouse and the keyboard; the picker's own format switch moves the Format
 * control; the open panel is not clipped by the block; Copy gives the code; with reduced motion the
 * code swaps without its fade; axe with the panel closed and open.
 */
async function pickerPreview(page, base, path, still, failures) {
  await page.goto('about:blank');
  await page.goto(`${base}${path}`);
  await wait(page, 600);
  const fail = (step, value) => failures.push(`picker preview ${step}: ${JSON.stringify(value)}`);
  const preview = colorPreview(page, '.docs-picker-preview');
  const { figure } = preview;
  await figure.scrollIntoViewIfNeeded();
  const result = { axe: {}, steps: [] };
  const state = async () => ({ code: await preview.code(), value: await preview.value(), swatch: await figure.locator('.docs-preview-swap > .color-picker').count(), panel: await figure.locator('.docs-preview-swap > .color-picker-inline').count() });

  result.initial = await state();
  if (!result.initial.code.includes(pickerLine('ColorPicker', 'hex', false)) || result.initial.value !== '#245cdb' || result.initial.swatch !== 1) fail('defaults', result.initial);
  await still('picker-preview');

  // The swatch opens its panel over the controls and the code: nothing of the block clips it.
  await figure.locator('.docs-demo-stage .color-picker-swatch').first().click();
  await wait(page, 900);
  result.open = await figure.locator('.color-picker-panel[data-phase="open"]').evaluate((panel) => {
    const box = panel.getBoundingClientRect();
    const at = (x, y) => panel.contains(document.elementFromPoint(x, y));
    return { width: Math.round(box.width), height: Math.round(box.height), corners: [at(box.left + 12, box.top + 12), at(box.right - 12, box.top + 12), at(box.left + 12, box.bottom - 12), at(box.right - 12, box.bottom - 12)] };
  });
  if (result.open.corners.includes(false)) fail('open panel is covered or clipped', result.open);
  await still('picker-preview-open');
  result.axe.open = await axe(page);
  // The keyboard picks in the open panel and the value follows; Escape closes it back onto the swatch.
  await figure.locator('.color-picker-panel .color-picker-hue').focus();
  await page.keyboard.press('Shift+ArrowRight');
  await wait(page, 150);
  result.keyboard = await preview.value();
  if (result.keyboard === '#245cdb') fail('keyboard in the panel', result.keyboard);
  await page.keyboard.press('Escape');
  await wait(page, 700);
  result.closed = { panels: await figure.locator('.color-picker-panel[data-phase="open"]').count(), focus: await page.evaluate(() => document.activeElement?.className ?? '') };
  if (result.closed.panels !== 0 || !result.closed.focus.includes('color-picker-swatch')) fail('Escape', result.closed);

  // Every control: the component, the value and the code follow.
  await page.reload();
  await wait(page, 600);
  const steps = [
    ['Component', 'Panel', 'ColorPickerPanel', 'hex', false, /^#245cdb$/u],
    ['Format', 'rgb', 'ColorPickerPanel', 'rgb', false, /^rgb\(36 92 219\)$/u],
    ['Opacity', 'On', 'ColorPickerPanel', 'rgb', true, /^rgb\(36 92 219\)$/u],
    ['Format', 'oklch', 'ColorPickerPanel', 'oklch', true, /^oklch\(/u],
    ['Component', 'Swatch', 'ColorPicker', 'oklch', true, /^oklch\(/u],
    ['Opacity', 'Off', 'ColorPicker', 'oklch', false, /^oklch\(/u],
    ['Format', 'hex', 'ColorPicker', 'hex', false, /^#245cdb$/u],
  ];
  for (const [group, option, component, format, alpha, value] of steps) {
    await preview.pick(group, option);
    const now = await state();
    const ok = now.code.includes(pickerLine(component, format, alpha)) && now.code.includes(`import { ${component} }`) && value.test(now.value) && now.swatch === (component === 'ColorPicker' ? 1 : 0) && now.panel === (component === 'ColorPicker' ? 0 : 1);
    result.steps.push({ group, option, ok, value: now.value });
    if (!ok) fail(`${group} ${option}`, now);
  }

  // The panel: opacity appears with Opacity On; the reader's own switch of the format moves the control.
  await preview.pick('Component', 'Panel');
  await preview.pick('Opacity', 'On');
  result.opacitySlider = await figure.locator('.docs-demo-stage .color-picker-alpha').count();
  await figure.locator('.docs-demo-stage .color-picker-formats').getByText('hsl', { exact: true }).click();
  await wait(page, 300);
  result.ownSwitch = { control: await preview.checked('Format'), ...(await state()) };
  if (result.opacitySlider !== 1 || result.ownSwitch.control !== 'hsl' || !/^hsl\(/u.test(result.ownSwitch.value) || !result.ownSwitch.code.includes(pickerLine('ColorPickerPanel', 'hsl', true))) fail('own format switch', result);
  await still('picker-preview-panel');
  result.axe.panel = await axe(page);

  // Keyboard: arrows move inside a group and the code follows.
  await figure.locator('.docs-preview-controls input[value="panel"]').focus();
  await page.keyboard.press('ArrowLeft');
  await wait(page, 250);
  result.arrow = { checked: await preview.checked('Component'), code: (await preview.code()).includes(pickerLine('ColorPicker', 'hsl', true)) };
  if (result.arrow.checked !== 'swatch' || !result.arrow.code) fail('arrows', result.arrow);

  result.copy = await copyBlock(page, figure);
  if (!result.copy.ok) fail('copy', result.copy);

  // Reduced motion: the code swaps without its fade.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await preview.pick('Format', 'rgb');
  result.reduced = await figure.locator('.docs-demo-code pre').evaluate((pre) => getComputedStyle(pre).animationName);
  if (result.reduced !== 'none') fail('reduced motion', result.reduced);
  await page.emulateMedia({ reducedMotion: null });
  result.sideways = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  if (result.sideways > 0) fail('sideways scroll', result.sideways);
  return result;
}

/**
 * Preview of the color palette: Max, Format and Opacity change the live palette, the array and the
 * code; a Max below the number of colors drops the last ones and the control keeps the focus; the
 * add button is gone at Max; Copy gives the code; axe.
 */
async function palettePreview(page, base, path, still, failures) {
  await page.goto('about:blank');
  await page.goto(`${base}${path}`);
  await wait(page, 600);
  const fail = (step, value) => failures.push(`palette preview ${step}: ${JSON.stringify(value)}`);
  const preview = colorPreview(page, '.docs-palette-preview');
  const { figure } = preview;
  await figure.scrollIntoViewIfNeeded();
  const result = { axe: {}, steps: [] };
  const state = async () => ({
    code: await preview.code(),
    value: await preview.value(),
    swatches: await figure.locator('.docs-demo-stage .color-palette .color-picker').count(),
    add: await figure.locator('.docs-demo-stage').getByRole('button', { name: 'Add color' }).count(),
  });
  result.initial = await state();
  if (!result.initial.code.includes(paletteLine('4', 'hex', false)) || result.initial.value !== '["#245cdb", "#f2b84b", "#2f8f9d"]' || result.initial.swatches !== 3 || result.initial.add !== 1) fail('defaults', result.initial);
  await still('palette-preview');
  result.axe.page = await axe(page);

  const steps = [
    ['Max', '3', '3', 'hex', false, 3, 0, '["#245cdb", "#f2b84b", "#2f8f9d"]'],
    ['Max', '2', '2', 'hex', false, 2, 0, '["#245cdb", "#f2b84b"]'],
    ['Format', 'rgb', '2', 'rgb', false, 2, 0, '["rgb(36 92 219)", "rgb(242 184 75)"]'],
    ['Opacity', 'On', '2', 'rgb', true, 2, 0, '["rgb(36 92 219)", "rgb(242 184 75)"]'],
    ['Max', '4', '4', 'rgb', true, 2, 1, '["rgb(36 92 219)", "rgb(242 184 75)"]'],
  ];
  for (const [group, option, max, format, alpha, swatches, add, value] of steps) {
    await preview.pick(group, option);
    const now = await state();
    const ok = now.code.includes(paletteLine(max, format, alpha)) && now.value === value && now.swatches === swatches && now.add === add;
    result.steps.push({ group, option, ok });
    if (!ok) fail(`${group} ${option}`, now);
  }
  // The focus stays on the control that dropped a color.
  result.focus = await page.evaluate(() => document.activeElement?.getAttribute('value') ?? document.activeElement?.tagName ?? null);
  if (result.focus !== '4') fail('focus after Max', result.focus);

  // Add from the stage: a third color, its picker open at once and not clipped; Escape closes it.
  await figure.locator('.docs-demo-stage').getByRole('button', { name: 'Add color' }).click();
  await wait(page, 900);
  result.added = { ...(await state()), open: await figure.locator('.color-picker-panel[data-phase="open"]').count() };
  if (result.added.swatches !== 3 || result.added.open !== 1 || JSON.parse(result.added.value).length !== 3) fail('add', result.added);
  await still('palette-preview-open');
  result.axe.open = await axe(page);
  await page.keyboard.press('Escape');
  await wait(page, 700);

  // Keyboard: arrows in a group.
  await figure.locator('.docs-preview-controls input[value="4"]').focus();
  await page.keyboard.press('ArrowLeft');
  await wait(page, 250);
  result.arrow = { checked: await preview.checked('Max'), ...(await state()) };
  if (result.arrow.checked !== '3' || !result.arrow.code.includes(paletteLine('3', 'rgb', true)) || result.arrow.add !== 0) fail('arrows', result.arrow);

  result.copy = await copyBlock(page, figure);
  if (!result.copy.ok) fail('copy', result.copy);
  result.sideways = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  if (result.sideways > 0) fail('sideways scroll', result.sideways);
  return result;
}

/**
 * A live example of a page: the component on its stage answers the keyboard in place (a swatch
 * opens its picker, the hue slider moves and the value follows, Escape closes it), and Copy gives
 * the code under it.
 */
async function liveExample(page, name, failures) {
  const figure = page.locator(`[data-example="${name}"]`);
  const entry = { name, shown: (await figure.count()) === 1 };
  if (!entry.shown) {
    failures.push(`example ${name}: not on the page`);
    return entry;
  }
  await figure.evaluate((element) => element.scrollIntoView({ block: 'center' }));
  const stage = figure.locator('.docs-demo-stage');
  // A swatch opens its picker first; an inline panel is there already.
  const swatch = stage.locator('.color-picker > .color-picker-swatch');
  entry.kind = (await swatch.count()) > 0 ? 'swatch' : 'panel';
  if (entry.kind === 'swatch') {
    await swatch.first().click();
    await wait(page, 900);
  }
  const panel = entry.kind === 'swatch' ? stage.locator('.color-picker-panel[data-phase="open"]') : stage.locator('.color-picker-inline');
  const value = () => panel.locator('.color-picker-value').inputValue();
  const before = await value();
  await panel.locator('.color-picker-hue').focus();
  await page.keyboard.press('Shift+ArrowRight');
  await wait(page, 150);
  entry.value = { before, after: await value() };
  if (entry.value.after === before) failures.push(`example ${name}: the hue slider did not change ${before}`);
  if (entry.kind === 'swatch') {
    await page.keyboard.press('Escape');
    await wait(page, 700);
    entry.closed = (await stage.locator('.color-picker-panel[data-phase="open"]').count()) === 0;
    if (!entry.closed) failures.push(`example ${name}: Escape did not close the picker`);
  }
  // Long code starts folded: Show code unfolds it, and Copy below gives the whole file either way.
  const fold = figure.locator('.docs-demo-fold');
  if ((await fold.count()) > 0) {
    const area = figure.locator('.docs-demo-code');
    const folded = await area.evaluate((element) => element.offsetHeight);
    await fold.click();
    await wait(page, 500);
    entry.fold = { expanded: await fold.getAttribute('aria-expanded'), grew: (await area.evaluate((element) => element.offsetHeight)) > folded };
    if (entry.fold.expanded !== 'true' || !entry.fold.grew) failures.push(`example ${name}: Show code did not unfold the code`);
  }
  entry.copy = await copyBlock(page, figure);
  if (!entry.copy.ok) failures.push(`example ${name}: Copy gave ${entry.copy.length} characters, not the code shown`);
  return entry;
}

/** Links of a page's text into the docs: the page exists, and so does the heading a link names. */
async function docsLinks(page, base) {
  const links = [];
  for (const href of await page.locator('.docs-prose a[href^="/docs"]').evaluateAll((anchors) => [...new Set(anchors.map((anchor) => anchor.getAttribute('href')))])) {
    const [path, hash] = href.split('#');
    const html = await page.evaluate(async (url) => {
      const response = await fetch(url);
      return response.ok ? response.text() : null;
    }, `${base}${path}`);
    links.push({ href, ok: html !== null && (!hash || html.includes(` id="${hash}"`)) });
  }
  return links;
}

/** The kit's own pages and the component pages each of them must lead to. */
const KIT_PAGES = { '/docs': 'Introduction', '/docs/installation': 'Installation' };
const COMPONENT_PAGES = ['/docs/components/toaster', '/docs/components/color-picker', '/docs/components/color-palette', '/docs/components/notification-center'];

/**
 * The kit's Introduction and Installation: the page opens under its title, every command and code
 * block copies, every link into the docs lands on a page and a heading, the Toaster, the color
 * picker, the color palette and the notification center are linked, axe is clean and the page never
 * scrolls sideways.
 */
async function kitPages(page, base, still, failures) {
  const result = {};
  for (const [path, title] of Object.entries(KIT_PAGES)) {
    await page.goto(`${base}${path}`);
    await wait(page, 600);
    const entry = { h1: (await page.locator('article h1').textContent())?.trim(), blocks: [] };
    if (entry.h1 !== title) failures.push(`${path}: h1 "${entry.h1}"`);
    for (const figure of await page.locator('.docs-code').all()) {
      const copied = await copyBlock(page, figure);
      entry.blocks.push(copied);
      if (!copied.ok) failures.push(`${path}: Copy of "${copied.label}" gave ${copied.length} characters`);
    }
    entry.links = await docsLinks(page, base);
    for (const link of entry.links) if (!link.ok) failures.push(`${path}: link ${link.href} leads nowhere`);
    const missing = COMPONENT_PAGES.filter((component) => !entry.links.some((link) => link.href === component || link.href.startsWith(`${component}#`)));
    if (missing.length) failures.push(`${path}: no link to ${missing.join(', ')}`);
    entry.sideways = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    if (entry.sideways > 0) failures.push(`${path} scrolls sideways by ${entry.sideways}px`);
    await page.evaluate(() => window.scrollTo(0, 0));
    await still(`kit-${title.toLowerCase()}`);
    entry.axe = await axe(page);
    result[path] = entry;
  }
  return result;
}

/** The pages of the two color components: their sections as table-of-contents links, in order, and their live examples. */
const COLOR_PAGES = {
  picker: {
    path: PICKER_PAGE,
    toc: ['preview', 'installation', 'usage', 'styling', 'placement-and-limits', 'reduced-motion', 'examples', 'agent', 'api-reference', 'props', 'formats', 'eyedropper-and-copy', 'keyboard-and-screen-readers', 'labels'],
    examples: ['panel', 'one-format', 'opacity', 'format', 'swatch', 'labels'].map((name) => `color-picker/${name}`),
  },
  palette: {
    path: PALETTE_PAGE,
    toc: ['preview', 'installation', 'usage', 'examples', 'agent', 'api-reference', 'props', 'keyboard', 'labels'],
    examples: ['form', 'oklch', 'opacity'].map((name) => `color-palette/${name}`),
  },
};

/**
 * The page of a color component: its sections are in the table of contents in the order Preview,
 * Installation, Usage, Examples, Agent, API Reference; every live example works in place and copies its
 * code, and every code block copies; every link to a section of the docs lands on a heading;
 * axe; no sideways scroll.
 */
async function colorPage(page, base, name, phone, still, failures) {
  const spec = COLOR_PAGES[name];
  await page.goto(`${base}${spec.path}`);
  await wait(page, 600);
  const result = { examples: [] };
  result.h1 = (await page.locator('article h1').textContent())?.trim();
  result.toc = await page.locator(phone ? '.docs-toc-mobile .docs-toc-item' : '.docs-toc .docs-toc-item').evaluateAll((items) => items.map((item) => item.getAttribute('href')));
  const order = spec.toc.map((entry) => result.toc.indexOf(`#${entry}`));
  if (order.includes(-1) || order.some((place, index) => index > 0 && place < order[index - 1])) failures.push(`${name} page: sections ${JSON.stringify(result.toc)}`);
  const names = await page.locator('[data-example]').evaluateAll((figures) => figures.map((figure) => figure.getAttribute('data-example')));
  if (names.join() !== spec.examples.join()) failures.push(`${name} page: examples ${names.join(', ')}`);
  for (const example of names) result.examples.push(await liveExample(page, example, failures));
  await still(`${name}-example`);
  result.blocks = [];
  for (const figure of await page.locator('.docs-code').all()) {
    const copied = await copyBlock(page, figure);
    result.blocks.push(copied);
    if (!copied.ok) failures.push(`${name} page: Copy of "${copied.label}" gave ${copied.length} characters`);
  }
  result.links = await docsLinks(page, base);
  for (const link of result.links) if (!link.ok) failures.push(`${name} page: link ${link.href} leads nowhere`);
  result.sideways = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  if (result.sideways > 0) failures.push(`${name} page scrolls sideways by ${result.sideways}px`);
  await page.evaluate(() => window.scrollTo(0, 0));
  result.axe = await axe(page);
  return result;
}

/** The notification center's page, the key its center keeps the page's notifications under, its sections and its live examples. */
const CENTER_PAGE = '/docs/components/notification-center';
const CENTER_KEY = 'cloudlet-docs:notifications';
const CENTER_SECTIONS = ['preview', 'installation', 'usage', 'examples', 'agent', 'api-reference'];
const CENTER_EXAMPLES = ['connect', 'groups', 'backend', 'keep', 'form', 'button'].map((name) => `notification-center/${name}`);
/** The open panel: a closed one is removed once its spring settles, a closing one is `aria-hidden`. */
const OPEN_CENTER = '[data-cloudlet-center]:not([aria-hidden="true"])';
const PREVIEW_BELL = '.docs-center-preview [data-slot="notification-center-button"]';

/** The code the center's Preview shows: `<NotificationCenter />` with the props off their defaults. */
const centerCode = (side, backdrop) => `<NotificationCenter center={center}${side === 'right' ? '' : ` side="${side}"`}${backdrop === 'blur' ? '' : ` backdrop="${backdrop}"`} />`;

/**
 * The center's page with nothing kept: its storage is emptied on another page of the docs, where no
 * center reads or writes it, so no step and no scenario inherits another's notifications. Resolves
 * once the Preview's bell is on (the page's controller and center exist).
 */
async function freshCenterPage(page, base, hash = '') {
  await page.goto(`${base}/docs/installation`);
  await page.evaluate((key) => localStorage.removeItem(key), CENTER_KEY);
  await page.goto(`${base}${CENTER_PAGE}${hash}`);
  await centerReady(page);
}

/** The Preview's bell is enabled: the client created the page's center (after a load or a reload). */
async function centerReady(page) {
  await page.waitForFunction((selector) => document.querySelector(selector)?.disabled === false, PREVIEW_BELL, { timeout: 10000 }).catch(() => {});
  await wait(page, 300);
}

/** The open panel, if any: id, side, backdrop, the titles of its cards, its groups and where the focus is. */
async function centerState(page) {
  return page.evaluate((selector) => {
    const root = document.querySelector(selector);
    if (!root) return null;
    const active = document.activeElement;
    return {
      id: root.id,
      side: root.dataset.side ?? null,
      backdrop: root.dataset.backdrop ?? null,
      titles: [...root.querySelectorAll('.cloudlet-center-list .cloudlet-card .cloudlet-title')].map((title) => title.textContent?.trim() ?? ''),
      groups: [...root.querySelectorAll('.cloudlet-center-group')].map((group) => ({ name: group.querySelector('[role="group"]')?.getAttribute('aria-label') ?? null, expanded: group.dataset.expanded ?? null })),
      focus: active && root.contains(active) ? (active.matches('.cloudlet-center-heading') ? 'heading' : (active.getAttribute('data-cloudlet-control') ?? active.tagName.toLowerCase())) : null,
    };
  }, OPEN_CENTER);
}

/**
 * Waits for the panel to open (the focus is in it) and come to rest: its column inside the window,
 * and the column, every card and every layer of the backdrop where they were on the last polls;
 * the drawer, its trailing cards and the blur move on springs, so this waits for motion, not time.
 */
async function centerOpened(page) {
  await page.waitForFunction((selector) => document.querySelector(selector)?.contains(document.activeElement) === true, OPEN_CENTER, { timeout: 5000 }).catch(() => {});
  await centerRest(page);
  return centerState(page);
}

/**
 * The open panel at rest (see centerOpened); also after a group expands or folds. Each poll, 100 ms
 * apart, compares the frame with the previous poll's; two equal in a row are rest.
 */
async function centerRest(page) {
  await page.evaluate(() => {
    window.__centerRest = { key: null, same: 0 };
  });
  await page.waitForFunction((selector) => {
    const root = document.querySelector(selector);
    const column = root?.querySelector('.cloudlet-center-column');
    if (!column) return false;
    const box = (element) => {
      const rect = element.getBoundingClientRect();
      return `${Math.round(rect.left)},${Math.round(rect.top)},${Math.round(rect.width)},${Math.round(rect.height)}`;
    };
    const opacity = (element) => Number(getComputedStyle(element).opacity).toFixed(2);
    const rect = column.getBoundingClientRect();
    const key = [box(column), ...[...root.querySelectorAll('.cloudlet-card, .cloudlet-center-empty')].map(box), ...[...root.querySelectorAll('.cloudlet-center-backdrop > *')].map(opacity)].join('|');
    const state = window.__centerRest;
    state.same = key === state.key ? state.same + 1 : 0;
    state.key = key;
    return state.same >= 2 && rect.left >= -1 && rect.right <= window.innerWidth + 1;
  }, OPEN_CENTER, { timeout: 8000, polling: 100 }).catch(() => {});
}

/** Waits for the panel to close: once its spring settles it leaves the document. */
async function centerClosed(page) {
  await page.waitForFunction(() => document.querySelector('[data-cloudlet-center]') === null, null, { timeout: 5000 }).catch(() => {});
  return page.evaluate(() => document.querySelectorAll('[data-cloudlet-center]').length);
}

/** Titles on the page's own Toaster (not the center's panel, which shares its host class). */
async function pageToasts(page) {
  return page.evaluate(() => {
    const host = [...document.querySelectorAll('.cloudlet-host:not([data-cloudlet-center])')].find((element) => !element.closest('article'));
    return [...(host?.querySelectorAll('.cloudlet-title') ?? [])].map((title) => title.textContent?.trim() ?? '');
  });
}

/** The bell's name and state, and whether it holds the focus. */
async function bellState(bell) {
  return bell.evaluate((element) => ({
    label: element.getAttribute('aria-label'),
    expanded: element.getAttribute('aria-expanded'),
    controls: element.getAttribute('aria-controls'),
    focused: document.activeElement === element,
  }));
}

/**
 * Preview of the notification center: the bell is on once the page's center exists; Send a
 * notification (mouse), Send a group (Enter) and From your backend (Space) reach the center and the
 * bell counts them; the bell opens the panel over the page with the focus on its heading,
 * `aria-expanded` and `aria-controls` naming the panel; the group's stack opens into three; Escape
 * closes and gives the focus back to the bell, whose count is gone; Enter on the bell opens it too;
 * Side and Backdrop change the code and the panel's `data-side` and `data-backdrop`, from the
 * mouse and the arrows; Copy gives the code; axe with the center closed, open and its group
 * expanded; no sideways scroll.
 */
async function centerPreview(page, base, still, failures) {
  const fail = (step, value) => failures.push(`center preview ${step}: ${JSON.stringify(value)}`);
  await freshCenterPage(page, base, '#preview');
  const preview = colorPreview(page, '.docs-center-preview');
  const { figure } = preview;
  const bell = page.locator(PREVIEW_BELL);
  const press = async (locator) => {
    await locator.evaluate((element) => element.scrollIntoView({ block: 'center' }));
    await locator.click();
  };
  const result = { axe: {}, steps: [] };
  await figure.evaluate((element) => element.scrollIntoView({ block: 'center' }));
  result.initial = { bell: await bellState(bell), code: await preview.code(), panels: await page.locator('[data-cloudlet-center]').count() };
  if (result.initial.bell.label !== 'Notifications' || result.initial.bell.expanded !== 'false' || result.initial.code !== centerCode('right', 'blur') || result.initial.panels !== 0) fail('defaults', result.initial);
  await still('center-preview');
  result.axe.closed = await axe(page);

  // The mouse sends a toast; the keyboard sends a group (Enter) and one from the backend (Space).
  await press(figure.locator('[data-preview="one"]'));
  await wait(page, 500);
  result.one = { bell: await bellState(bell), toasts: await pageToasts(page) };
  if (result.one.bell.label !== 'Notifications, 1 new' || !result.one.toasts.includes('Rain on the way')) fail('send a notification', result.one);
  await figure.locator('[data-preview="group"]').focus();
  await page.keyboard.press('Enter');
  await wait(page, 300);
  await figure.locator('[data-preview="backend"]').focus();
  await page.keyboard.press('Space');
  await wait(page, 300);
  result.keyboard = await bellState(bell);
  if (result.keyboard.label !== 'Notifications, 5 new') fail('send from the keyboard', result.keyboard);

  // The bell opens the center: everything sent is there, the group as one stack.
  await press(bell);
  result.open = { ...(await centerOpened(page)), bell: await bellState(bell) };
  const sent = ['Rain on the way', 'Storm warning lifted', 'sunrise.jpg is in the cloud', 'cumulus.jpg is in the cloud', 'rainbow.jpg is in the cloud'];
  if (result.open.side !== 'right' || result.open.backdrop !== 'blur' || result.open.focus !== 'heading' || result.open.bell.expanded !== 'true' || result.open.bell.controls !== result.open.id || sent.some((title) => !result.open.titles?.includes(title))) fail('open', result.open);
  if (result.open.groups?.length !== 1 || result.open.groups[0].name !== 'Summer skies, 3 notifications' || result.open.groups[0].expanded !== 'false') fail('stack', result.open.groups);
  await still('center-open');
  result.axe.open = await axe(page);

  // The stack opens into three; the focus moves to the group's title.
  await page.locator(`${OPEN_CENTER} [data-cloudlet-control="more"]`).click();
  await page.waitForFunction((selector) => document.querySelector(`${selector} .cloudlet-center-group`)?.getAttribute('data-expanded') === 'true', OPEN_CENTER, { timeout: 3000 }).catch(() => {});
  await centerRest(page);
  result.group = { ...(await centerState(page)), title: await page.locator(`${OPEN_CENTER} [data-cloudlet-control="group-title"]`).getAttribute('aria-expanded').catch(() => null) };
  if (result.group.groups?.[0]?.expanded !== 'true' || result.group.title !== 'true' || result.group.focus !== 'group-title') fail('expand', result.group);
  await still('center-group');
  result.axe.group = await axe(page);

  // Escape closes; the focus is back on the bell and the count is gone.
  await page.keyboard.press('Escape');
  result.closed = { panels: await centerClosed(page), bell: await bellState(bell) };
  if (result.closed.panels !== 0 || !result.closed.bell.focused || result.closed.bell.expanded !== 'false' || result.closed.bell.label !== 'Notifications') fail('Escape', result.closed);

  // The keyboard alone: Enter on the bell opens the center, Escape closes it.
  await bell.focus();
  await page.keyboard.press('Enter');
  result.enter = await centerOpened(page);
  await page.keyboard.press('Escape');
  result.enter = { ...result.enter, panels: await centerClosed(page), back: (await bellState(bell)).focused };
  if (result.enter.focus !== 'heading' || result.enter.panels !== 0 || !result.enter.back) fail('Enter on the bell', result.enter);

  // Side and Backdrop: the code follows at once, the panel opens where they say.
  const steps = [
    ['Side', 'Left', 'left', 'blur'],
    ['Backdrop', 'Tint', 'left', 'tint'],
    ['Backdrop', 'None', 'left', 'none'],
    ['Side', 'Right', 'right', 'none'],
    ['Backdrop', 'Blur', 'right', 'blur'],
  ];
  for (const [group, option, side, backdrop] of steps) {
    await preview.pick(group, option);
    const code = await preview.code();
    await press(bell);
    const open = await centerOpened(page);
    if (option === 'Tint') await still('center-left-tint');
    await page.keyboard.press('Escape');
    const panels = await centerClosed(page);
    const ok = code === centerCode(side, backdrop) && open?.side === side && open?.backdrop === backdrop && panels === 0;
    result.steps.push({ group, option, ok, code, side: open?.side, backdrop: open?.backdrop });
    if (!ok) fail(`${group} ${option}`, result.steps.at(-1));
  }
  // Arrows inside a group change the code too.
  await figure.locator('.docs-preview-controls input[value="right"]').focus();
  await page.keyboard.press('ArrowRight');
  await wait(page, 250);
  result.arrow = { checked: await preview.checked('Side'), code: await preview.code() };
  await page.keyboard.press('ArrowLeft');
  await wait(page, 250);
  if (result.arrow.checked !== 'left' || result.arrow.code !== centerCode('left', 'blur') || (await preview.code()) !== centerCode('right', 'blur')) fail('arrows', result.arrow);

  result.copy = await copyBlock(page, figure);
  if (!result.copy.ok) fail('copy', result.copy);
  result.sideways = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  if (result.sideways > 0) fail('sideways scroll', result.sideways);
  return result;
}

/**
 * The live examples of the center's page, each on the page's own center (the last on a center of
 * its own): a press does what its code says, the center opens on what it sent, Escape closes it;
 * Show code unfolds the file and Copy gives it. The example that keeps notifications: after a
 * reload its entry and its Track button are back, and Track still shows its toast.
 */
async function centerExamples(page, base, still, failures) {
  await freshCenterPage(page, base, '#examples');
  const result = [];
  const button = (figure, name) => figure.locator('.docs-demo-stage').getByRole('button', { name, exact: true });
  // "Open the center" of an example; its panel is the page's.
  const openFrom = async (figure) => {
    await button(figure, 'Open the center').click();
    return centerOpened(page);
  };
  const close = async () => {
    await page.keyboard.press('Escape');
    return centerClosed(page);
  };
  for (const name of CENTER_EXAMPLES) {
    const short = name.split('/')[1];
    const figure = page.locator(`[data-example="${name}"]`);
    const entry = { name, shown: (await figure.count()) === 1 };
    result.push(entry);
    const fail = (step, value) => failures.push(`center example ${short} ${step}: ${JSON.stringify(value)}`);
    if (!entry.shown) {
      fail('not on the page', entry);
      continue;
    }
    await figure.evaluate((element) => element.scrollIntoView({ block: 'center' }));
    if (short === 'connect') {
      await button(figure, 'Upload a photo').click();
      await wait(page, 500);
      entry.toasts = await pageToasts(page);
      entry.open = await openFrom(figure);
      if (!entry.toasts.includes('sunset.jpg is in the cloud') || !entry.open?.titles.includes('sunset.jpg is in the cloud')) fail('toast into the center', entry);
    } else if (short === 'groups') {
      await button(figure, 'Spot three clouds').click();
      await wait(page, 500);
      entry.open = await openFrom(figure);
      if (!entry.open?.groups.some((group) => group.name === 'Sky journal, 3 notifications' && group.expanded === 'false')) fail('stack', entry.open);
    } else if (short === 'backend') {
      const output = () => figure.locator('output').textContent();
      await button(figure, 'Load from the server').click();
      await wait(page, 300);
      entry.first = await output();
      await button(figure, 'Load from the server').focus();
      await page.keyboard.press('Enter');
      await wait(page, 300);
      entry.again = await output();
      entry.toasts = await pageToasts(page);
      entry.open = await openFrom(figure);
      if (entry.first !== 'Added 2, no toast' || entry.again !== 'Already in the center: id-conflict' || entry.toasts.includes('Wind picked up') || !entry.open?.titles.includes('Wind picked up') || !entry.open?.titles.includes('Fog lifted over the harbour')) fail('add', entry);
    } else if (short === 'keep') {
      await button(figure, 'Order a cloud').click();
      await wait(page, 500);
      entry.open = await openFrom(figure);
      await close();
      // A reload: the entry comes back from storage with its button, which still runs its command.
      await page.reload();
      await centerReady(page);
      await page.locator(PREVIEW_BELL).click();
      entry.reloaded = await centerOpened(page);
      const track = page.locator(OPEN_CENTER).getByRole('button', { name: 'Track', exact: true });
      entry.track = await track.count();
      if (entry.track === 1) await track.click();
      await wait(page, 500);
      entry.toasts = await pageToasts(page);
      await still('center-keep-reloaded');
      if (!entry.open?.titles.includes('A cloud is on its way') || !entry.reloaded?.titles.includes('A cloud is on its way') || entry.track !== 1 || !entry.toasts.includes('Your cloud is over the hills')) fail('kept across a reload', entry);
      await close();
      await figure.evaluate((element) => element.scrollIntoView({ block: 'center' }));
    } else if (short === 'form') {
      await button(figure, 'Ask a cloud').click();
      await wait(page, 500);
      entry.toasts = await pageToasts(page);
      entry.open = await openFrom(figure);
      // The question moved into the center with its field; the answer joins it at once.
      const field = page.locator(OPEN_CENTER).getByRole('textbox', { name: 'Where to' });
      entry.field = await field.count();
      if (entry.field === 1) {
        await field.fill('the sea');
        await page.locator(OPEN_CENTER).getByRole('button', { name: 'Send', exact: true }).click();
        await page.waitForFunction((selector) => document.querySelector(selector)?.textContent?.includes('Drifting to the sea'), OPEN_CENTER, { timeout: 3000 }).catch(() => {});
      }
      entry.answered = await centerState(page);
      if (!entry.toasts.includes('A cloud asks where to drift') || !entry.open?.titles.includes('A cloud asks where to drift') || entry.field !== 1 || !entry.answered?.titles.includes('Drifting to the sea')) fail('form', entry);
      await still('center-form');
    } else if (short === 'button') {
      const inbox = figure.locator('.docs-demo-stage button[aria-haspopup="dialog"]');
      await button(figure, 'Send to the inbox').click();
      await wait(page, 300);
      entry.inbox = await bellState(inbox);
      await inbox.click();
      entry.open = await centerOpened(page);
      if (entry.inbox.label !== 'Inbox, 1 new' || entry.open?.focus !== 'heading' || entry.open?.titles.join() !== 'A cloud passed overhead') fail('own button', entry);
    }
    entry.closed = await close();
    if (short === 'button') {
      entry.back = await bellState(figure.locator('.docs-demo-stage button[aria-haspopup="dialog"]'));
      if (!entry.back.focused || entry.back.label !== 'Inbox') fail('focus back', entry.back);
    }
    if (entry.closed !== 0) fail('Escape', entry.closed);
    // Long code starts folded: Show code unfolds it; Copy gives the whole file either way.
    const fold = figure.locator('.docs-demo-fold');
    if ((await fold.count()) > 0) {
      await fold.click();
      await wait(page, 500);
      entry.fold = await fold.getAttribute('aria-expanded');
      if (entry.fold !== 'true') fail('Show code', entry.fold);
    }
    entry.copy = await copyBlock(page, figure);
    if (!entry.copy.ok) fail('copy', entry.copy);
  }
  return result;
}

/**
 * The center's page as a whole: its sections are in the table of contents in the order Preview,
 * Installation, Usage, Examples, Agent, API Reference; its examples are the six; every code
 * block copies; every link into the docs lands on a page and a heading; axe; no sideways scroll, at
 * 375 px on phones too. Then leaving it: on the Toaster's page (a client-side link) there is no
 * center, a Run with a description leaves by its timer, and the page's storage is untouched.
 */
async function centerPage(page, base, phone, still, failures) {
  const fail = (step, value) => failures.push(`center page ${step}: ${JSON.stringify(value)}`);
  await freshCenterPage(page, base);
  const result = {};
  result.h1 = (await page.locator('article h1').textContent())?.trim();
  result.toc = await page.locator(phone ? '.docs-toc-mobile .docs-toc-item' : '.docs-toc .docs-toc-item').evaluateAll((items) => items.map((item) => item.getAttribute('href')));
  const order = CENTER_SECTIONS.map((entry) => result.toc.indexOf(`#${entry}`));
  if (result.h1 !== 'Notification center' || order.includes(-1) || order.some((place, index) => index > 0 && place < order[index - 1])) fail('sections', { h1: result.h1, toc: result.toc });
  result.examples = await page.locator('[data-example]').evaluateAll((figures) => figures.map((figure) => figure.getAttribute('data-example')));
  if (result.examples.join() !== CENTER_EXAMPLES.join()) fail('examples', result.examples);
  result.blocks = [];
  for (const figure of await page.locator('.docs-code').all()) {
    const copied = await copyBlock(page, figure);
    result.blocks.push(copied);
    if (!copied.ok) fail(`Copy of "${copied.label}"`, copied.length);
  }
  result.links = await docsLinks(page, base);
  for (const link of result.links) if (!link.ok) fail(`link ${link.href} leads nowhere`, link);
  result.sideways = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  if (result.sideways > 0) fail('sideways scroll', result.sideways);
  if (phone) {
    const size = page.viewportSize();
    await page.setViewportSize({ width: 375, height: size.height });
    await wait(page, 300);
    result.sideways375 = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    if (result.sideways375 > 0) fail('sideways at 375 px', result.sideways375);
    // The open center fits the narrow screen as well.
    await page.locator(PREVIEW_BELL).evaluate((element) => element.scrollIntoView({ block: 'center' }));
    await page.locator(PREVIEW_BELL).click();
    await centerOpened(page);
    result.open375 = await page.evaluate((selector) => {
      const column = document.querySelector(`${selector} .cloudlet-center-column`)?.getBoundingClientRect();
      return { left: Math.round(column?.left ?? -1), right: Math.round(column?.right ?? -1), width: window.innerWidth, sideways: document.documentElement.scrollWidth - document.documentElement.clientWidth };
    }, OPEN_CENTER);
    await still('center-375');
    await page.keyboard.press('Escape');
    await centerClosed(page);
    await page.setViewportSize(size);
    if (result.open375.left < 0 || result.open375.right > result.open375.width || result.open375.sideways > 0) fail('open at 375 px', result.open375);
  }
  await page.evaluate(() => window.scrollTo(0, 0));
  result.axe = await axe(page);

  // Leaving the page: a notification sent here is kept; on the Toaster's page nothing reaches the center.
  await page.locator('[data-preview="backend"]').evaluate((element) => element.scrollIntoView({ block: 'center' }));
  await page.locator('[data-preview="backend"]').click();
  await wait(page, 300);
  const kept = await page.evaluate((key) => localStorage.getItem(key), CENTER_KEY);
  if (phone) {
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.getByRole('button', { name: 'Menu', exact: true }).click();
    await wait(page, 400);
    await page.locator('dialog.docs-drawer a[href="/docs/components/toaster"]').click();
  } else {
    await page.locator('.docs-sidebar a[href="/docs/components/toaster"]').click();
  }
  await page.waitForURL((url) => url.pathname === '/docs/components/toaster', { timeout: 5000 }).catch(() => {});
  await wait(page, 600);
  const run = page.locator('.docs-demo:not(.docs-preview) .docs-demo-trigger[data-demo="description"]').first();
  await run.evaluate((element) => element.scrollIntoView({ block: 'center' }));
  await run.click();
  await wait(page, 500);
  result.left = { path: new URL(page.url()).pathname, toasts: await pageToasts(page), bells: await page.locator('[data-slot="notification-center-button"]').count() };
  // Info leaves after six seconds; with a center it would go to the center (and its storage) after eight.
  await page.waitForFunction(() => ![...document.querySelectorAll('.cloudlet-host .cloudlet-title')].some((title) => title.textContent?.trim() === 'Forecast updated'), null, { timeout: 15000 }).catch(() => {});
  await wait(page, 2500);
  result.left.after = { toasts: await pageToasts(page), panels: await page.locator('[data-cloudlet-center]').count(), storage: (await page.evaluate((key) => localStorage.getItem(key), CENTER_KEY)) === kept };
  if (result.left.path !== '/docs/components/toaster' || !result.left.toasts.includes('Forecast updated') || result.left.bells !== 0 || result.left.after.toasts.includes('Forecast updated') || result.left.after.panels !== 0 || !result.left.after.storage || kept === null) fail('leave', result.left);
  await page.evaluate((key) => localStorage.removeItem(key), CENTER_KEY);
  return result;
}

/** Pages whose every demo button is checked (`''` is the component page); a fresh load per demo, so each toast is its own. */
const GUIDES = ['', 'notifications', 'operations', 'forms'];

/**
 * Guides: each demo button shows a notification titled as its snippet; `dismiss-all` empties the
 * stack after `overflow`. Then the demo blocks themselves: in a group every button selects
 * its snippet and the page does not jump; a folded snippet unfolds under Show code.
 */
async function guides(page, base, still, failures) {
  const result = {};
  for (const slug of GUIDES) {
    const url = `${base}/docs/components/toaster${slug && `/${slug}`}`;
    const name = slug || 'toaster';
    await page.goto(url);
    await wait(page, 600);
    await page.screenshot({ path: still.path(`full-${name}`), fullPage: true });
    const entry = { axe: { page: await axe(page) }, runs: [], groups: [], folds: [] };
    // By block and button, not by id: the same demo may run from two blocks of a page.
    const buttons = await page.locator('.docs-demo').evaluateAll((blocks) =>
      blocks.flatMap((block, at) => [...block.querySelectorAll('.docs-demo-trigger[data-demo]')].map((button, index) => ({ at, index, id: button.getAttribute('data-demo') }))),
    );
    for (const [run, { at, index, id }] of buttons.entries()) {
      // dismiss-all clears what the demo before it (overflow) left; every other demo starts from an empty stack.
      if (id !== 'dismiss-all') {
        await page.goto(url);
        await wait(page, 600);
      }
      const figure = page.locator('.docs-demo').nth(at);
      const trigger = figure.locator('.docs-demo-trigger').nth(index);
      await trigger.scrollIntoViewIfNeeded();
      await trigger.click();
      await wait(page, 900);
      // The pressed button's figure now shows its snippet (data-demo follows the selection).
      const source = await figure.locator('pre').evaluate((pre) => pre.textContent ?? '');
      // The first title of the snippet; of a template literal, its longest literal part (`${name} drifted by`).
      const title = /title: (['"`])(.*?)\1/u.exec(source)?.[2] ?? '';
      const expected = title.split(/\$\{[^}]*\}/u).map((part) => part.trim()).sort((a, b) => b.length - a.length)[0] || null;
      const toast = await toaster(page);
      const shown = [toast.pill ?? '', ...toast.titles].join(' | ');
      const ok = id === 'dismiss-all' ? toast.pill === null && toast.titles.length === 0 : Boolean(expected) && shown.includes(expected);
      entry.runs.push({ id, expected, shown, ok });
      if (!ok) failures.push(`run ${name} ${id}: expected "${expected}", shown "${shown}"`);
      if (run === 0) {
        await still(`run-${name}`);
        entry.axe.toast = await axe(page);
      }
    }
    await page.goto(url);
    await wait(page, 600);
    entry.groups = await groups(page, name, still, failures);
    entry.folds = await folds(page, name, still, failures);
    result[name] = entry;
  }
  return result;
}

/** Every grouped demo block of the page: pressing a button selects its snippet, the current mark follows, the page stays put. */
async function groups(page, slug, still, failures) {
  const checks = [];
  const blocks = page.locator('.docs-demo[data-group]');
  for (let index = 0; index < (await blocks.count()); index += 1) {
    const block = blocks.nth(index);
    await block.scrollIntoViewIfNeeded();
    const buttons = block.locator('.docs-demo-trigger');
    for (let button = 0; button < (await buttons.count()); button += 1) {
      const id = await buttons.nth(button).getAttribute('data-demo');
      const before = await page.evaluate(() => window.scrollY);
      await buttons.nth(button).click();
      await wait(page, 500);
      const check = {
        id,
        title: await block.locator('.docs-code-title').textContent(),
        current: await block.locator('.docs-demo-trigger[aria-current="true"]').getAttribute('data-demo'),
        jumped: Math.abs((await page.evaluate(() => window.scrollY)) - before) > 1,
      };
      checks.push(check);
      if (check.title !== id || check.current !== id || check.jumped) failures.push(`group ${slug} ${id}: ${JSON.stringify(check)}`);
      if (index === 0 && button === 1) await still(`group-${slug}`);
    }
  }
  return checks;
}

/** The first folded snippet of the page unfolds under Show code and folds back under Hide code. */
async function folds(page, slug, still, failures) {
  // Element handles, not locators: the fold attribute the block is found by goes away once it unfolds.
  const block = await page.locator('.docs-demo:has(.docs-demo-code[data-folded])').first().elementHandle({ timeout: 2000 }).catch(() => null);
  if (!block) return [];
  await block.scrollIntoViewIfNeeded();
  const area = await block.$('.docs-demo-code');
  const button = await area.$('.docs-demo-fold');
  const id = await block.getAttribute('data-demo');
  const check = { id, label: await button.textContent(), shown: await button.getAttribute('aria-expanded') };
  await still(`fold-${slug}`);
  await button.click();
  await wait(page, 500);
  check.expanded = (await area.getAttribute('data-folded')) === null;
  check.hide = await button.textContent();
  check.hideExpanded = await button.getAttribute('aria-expanded');
  await still(`unfold-${slug}`);
  await button.click();
  await wait(page, 500);
  check.foldedAgain = (await area.getAttribute('data-folded')) !== null;
  const ok = check.label === 'Show code' && check.shown === 'false' && check.expanded && check.hide === 'Hide code' && check.hideExpanded === 'true' && check.foldedAgain;
  if (!ok) failures.push(`fold ${slug}: ${JSON.stringify(check)}`);
  return [check];
}

const INTEGRATION = ['styling', 'positioning', 'ssr', 'csp', 'accessibility'];

/** Styling's editor: a stage frame with a pinned pill and an open Island, real CSSOM, clipboard and URL behaviour. */
async function styleEditor(page, base, still, failures, previousUrl) {
  const editor = page.locator('.docs-style-editor');
  const radius = editor.getByRole('slider', { name: 'Pill radius', exact: true });
  const swatch = editor.getByRole('button', { name: 'Pick background color', exact: true });
  // The preview follows the site theme, so this scenario edits that theme's colors.
  const theme = await page.evaluate(() => (document.documentElement.classList.contains('dark') ? 'dark' : 'light'));
  const surfaceParam = theme === 'dark' ? 'background-dark' : 'background';
  const before = await page.evaluate(() => ({ length: history.length, pathname: location.pathname, hash: location.hash }));
  const result = { axe: {}, theme };
  const fail = (step, detail) => failures.push(`style editor ${step}: ${JSON.stringify(detail)}`);
  /** The two hosts inside the stage frame: state, theme and the computed tokens under test. */
  const stage = (target = page) => target.evaluate(() => {
    const doc = document.querySelector('iframe.docs-style-frame')?.contentDocument;
    const read = (zone) => {
      const host = doc?.querySelector(`[data-zone="${zone}"] .cloudlet-host`);
      const body = host?.querySelector('.cloudlet-slide > .cloudlet-body');
      const style = host && getComputedStyle(host);
      return host ? {
        state: host.getAttribute('data-state'), theme: host.getAttribute('data-theme'),
        settled: !body || Number(getComputedStyle(body).opacity) > .99,
        radius: style.getPropertyValue('--cloudlet-pill-radius').trim(), background: style.getPropertyValue('--cloudlet-background').trim(),
      } : null;
    };
    return { pill: read('pill'), island: read('island') };
  });
  const islandOpen = (target = page) => target.waitForFunction(() => {
    const host = document.querySelector('iframe.docs-style-frame')?.contentDocument?.querySelector('[data-zone="island"] .cloudlet-host');
    const body = host?.querySelector('.cloudlet-slide > .cloudlet-body');
    return host?.getAttribute('data-state') === 'island' && body && Number(getComputedStyle(body).opacity) > .99;
  });

  // Nothing to trigger: the pill and the Island are there from the first frame.
  await islandOpen();
  result.shapes = await stage();
  if (result.shapes.pill?.state !== 'stack' || result.shapes.island?.state !== 'island' || result.shapes.island.theme !== theme) fail('shapes', result.shapes);

  // Native range keyboard input exercises the slider without assigning DOM values; a pointer
  // press on the controls must leave the Island open (they are outside the stage document).
  await editor.getByText('Island radius', { exact: true }).click();
  await radius.focus();
  await page.keyboard.press('Home');
  for (let step = 0; step < 4; step++) await page.keyboard.press('ArrowRight');
  await page.waitForFunction(() => getComputedStyle(document.querySelector('iframe.docs-style-frame').contentDocument.querySelector('.cloudlet-host')).getPropertyValue('--cloudlet-pill-radius').trim() === '12px');
  await page.waitForURL((url) => url.searchParams.get('pill-radius') === '12px');
  const shaped = await stage();
  result.radius = { slider: await radius.inputValue(), pill: shaped.pill?.radius, island: shaped.island?.state };
  if (result.radius.slider !== '12' || result.radius.pill !== '12px' || result.radius.island !== 'island') fail('radius', result.radius);

  // The swatch opens the picker; the keyboard picks; Escape closes it back onto the swatch.
  await swatch.click();
  const picker = editor.getByRole('dialog', { name: 'Background color picker' });
  await picker.waitFor();
  await picker.getByRole('slider', { name: 'Saturation and brightness', exact: true }).focus();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Escape');
  await picker.waitFor({ state: 'detached' });
  const picked = await editor.getByRole('textbox', { name: 'Background', exact: true }).inputValue();
  await page.waitForURL((url) => url.searchParams.get(surfaceParam) === picked);
  result.color = {
    picked, expanded: await swatch.getAttribute('aria-expanded'), focused: await swatch.evaluate((element) => element === document.activeElement),
    preview: (await stage()).island?.background, island: (await stage()).island?.state,
  };
  if (result.color.preview !== picked || result.color.expanded !== 'false' || !result.color.focused || result.color.island !== 'island') fail('color', result.color);
  result.url = page.url();

  await editor.getByRole('button', { name: 'Copy CSS', exact: true }).click();
  await page.waitForFunction(async () => (await navigator.clipboard.readText()).includes('--cloudlet-pill-radius: 12px;'));
  const css = await editor.locator('pre').textContent();
  const copiedCss = await page.evaluate(() => navigator.clipboard.readText());
  result.copyCss = copiedCss === css && copiedCss.includes(`--cloudlet-background: ${picked};`) && (theme === 'light' || copiedCss.includes('.cloudlet-host[data-theme="dark"]'));
  if (!result.copyCss) fail('Copy CSS', { copiedCss, css });
  await editor.getByRole('button', { name: 'Copy link', exact: true }).click();
  await page.waitForFunction(async () => (await navigator.clipboard.readText()) === location.href);
  const link = await page.evaluate(() => navigator.clipboard.readText());
  result.copyLink = link === page.url();
  if (!result.copyLink) fail('Copy link', { link, href: page.url() });

  await islandOpen();
  await editor.screenshot({
    path: still.path(`style-editor-${theme}`),
    // Hide overlapping sticky chrome only during this element capture.
    style: '.site-header, .site-edge, .docs-mobile-bar { visibility: hidden !important; }',
  });
  result.axe[theme] = await axe(page);

  // A new tab has no editor state to inherit: the copied URL is the complete contract.
  const fresh = await page.context().newPage();
  const freshConsole = [];
  fresh.on('console', (message) => {
    if (['error', 'warning'].includes(message.type())) freshConsole.push(`${message.type()}: ${message.text()}`);
  });
  fresh.on('pageerror', (error) => freshConsole.push(`pageerror: ${error.message}`));
  fresh.on('response', (response) => {
    if (response.status() >= 400) freshConsole.push(`${response.status()} ${new URL(response.url()).pathname}`);
  });
  try {
    await fresh.goto(link);
    await fresh.waitForFunction(() => document.querySelector('.docs-style-editor input[type="range"][aria-valuetext="12px"]'));
    await islandOpen(fresh);
    const freshEditor = fresh.locator('.docs-style-editor');
    result.newTab = {
      radius: await freshEditor.getByRole('slider', { name: 'Pill radius', exact: true }).inputValue(),
      background: await freshEditor.getByRole('textbox', { name: 'Background', exact: true }).inputValue(),
      preview: (await stage(fresh)).island?.background,
      console: freshConsole,
    };
    if (result.newTab.radius !== '12' || result.newTab.background !== picked || result.newTab.preview !== picked || freshConsole.length) fail('new tab', result.newTab);
  } finally {
    await fresh.close();
  }

  await editor.getByRole('button', { name: 'Reset', exact: true }).click();
  await page.waitForURL((url) => url.search === '?foo=1');
  result.reset = await page.evaluate(() => ({ length: history.length, pathname: location.pathname, search: location.search, hash: location.hash }));
  result.reset.emptyCss = (await editor.locator('pre').textContent()) === '/* Nothing changed yet */';
  result.reset.full = await radius.getAttribute('aria-valuetext') === 'Full';
  result.reset.island = (await stage()).island?.state;
  if (result.reset.length !== before.length || result.reset.pathname !== before.pathname || result.reset.hash !== before.hash || !result.reset.emptyCss || !result.reset.full || result.reset.island !== 'island') fail('Reset/history', { before, after: result.reset });
  await page.goBack();
  result.back = { expected: previousUrl, actual: page.url() };
  if (result.back.actual !== previousUrl) fail('Back', result.back);

  // Links from before the amendments carry theme=dark: it is now a foreign parameter, the preview keeps the site theme.
  await page.goto(`${base}/docs/components/toaster/styling?pill-radius=12px&theme=dark`);
  await page.waitForFunction(() => document.querySelector('.docs-style-editor input[type="range"][aria-valuetext="12px"]'));
  await islandOpen();
  result.oldLink = { radius: await radius.inputValue(), theme: (await stage()).island?.theme };
  if (result.oldLink.radius !== '12' || result.oldLink.theme !== theme) fail('old link', result.oldLink);
  await editor.getByRole('button', { name: 'Reset', exact: true }).click();
  await page.waitForURL((url) => url.search === '?theme=dark');
  result.resetForeignQuery = new URL(page.url()).search;
  return result;
}

/** Styling and the advanced pages: no horizontal page scroll; a table wider than its column scrolls inside its own wrapper. */
async function integration(page, base, still, failures) {
  const result = {};
  for (const slug of INTEGRATION) {
    const previousUrl = page.url();
    await page.goto(`${base}/docs/components/toaster/${slug}${slug === 'styling' ? '?foo=1#style-editor' : ''}`);
    await wait(page, 600);
    await page.screenshot({ path: still.path(`full-${slug}`), fullPage: true });
    const layout = await page.evaluate(() => {
      const root = document.documentElement;
      const tables = [...document.querySelectorAll('.docs-table')].map((wrapper) => {
        const overflow = wrapper.scrollWidth - wrapper.clientWidth;
        wrapper.scrollLeft = overflow;
        const scrolled = wrapper.scrollLeft;
        wrapper.scrollLeft = 0;
        return { overflow, scrolled };
      });
      return { pageOverflow: root.scrollWidth - root.clientWidth, tables };
    });
    const wide = layout.tables.filter((table) => table.overflow > 0);
    const entry = { axe: await axe(page), pageOverflow: layout.pageOverflow, tables: layout.tables.length, wide: wide.length };
    if (layout.pageOverflow > 0) failures.push(`${slug}: page scrolls sideways by ${layout.pageOverflow}px`);
    if (wide.some((table) => table.scrolled === 0)) failures.push(`${slug}: a wide table does not scroll: ${JSON.stringify(wide)}`);
    if (wide.length) {
      // The first wide table, scrolled to its end: the columns stay readable inside the wrapper.
      const wrapper = page.locator('.docs-table').nth(layout.tables.findIndex((table) => table.overflow > 0));
      await wrapper.scrollIntoViewIfNeeded();
      await wrapper.evaluate((element) => { element.scrollLeft = element.scrollWidth; });
      await wait(page, 200);
      await still(`table-${slug}`);
    }
    if (slug === 'styling') {
      entry.editor = await styleEditor(page, base, still, failures, previousUrl);
      for (const [theme, violations] of Object.entries(entry.editor.axe)) entry.axe.push(...violations.map((violation) => `editor ${theme}: ${violation}`));
    }
    result[slug] = entry;
  }
  return result;
}

/** Reference pages (the Toaster's by slug, the bridge's by path) and the section ids other pages link to: each must still be a heading of its page. */
const REFERENCE = {
  'create-cloudlet': ['options', 'messages', 'onoverflow', 'ondiagnostic'],
  controller: ['show', 'admissionresult', 'update', 'mutationresult', 'gethandle', 'track', 'operationhandle', 'operationsnapshot', 'dismiss', 'clear', 'requestfocus', 'acknowledgeoverflow', 'getsnapshot-and-getserversnapshot', 'subscribe-and-onevent', 'dispose', 'notificationcontroller'],
  toaster: ['props', 'toasteroffsets', 'toasterattention', 'toastermotion', 'classnames', 'cloudletprovider', 'usecloudlet', 'useoptionalcloudlet'],
  labels: ['cloudletlabels', 'announcementformatters', 'controller-messages', 'a-complete-translation'],
  types: ['identity', 'notifications', 'description', 'progress', 'primaryaction', 'closereason', 'operations', 'snapshots', 'notificationsnapshot', 'events', 'changesource', 'controller', 'react'],
  '/docs/agents/api/agent': ['options', 'agent', 'connect', 'subscribe', 'act', 'tools-and-calltool', 'permissions', 'registertools', 'writing-an-adapter'],
  '/docs/agents/api/toast': ['records', 'verbs-and-permissions', 'refusals', 'changes', 'toasteragent'],
};
const referencePath = (key) => (key.startsWith('/') ? key : `/docs/components/toaster/api/${key}`);

/** Reference: its sections, no Next steps, no sideways scrolling of the page or a table, card rows on phones, docs links land on a real id. */
async function reference(page, base, phone, still, failures) {
  const result = {};
  const ids = new Map();
  for (const [key, sections] of Object.entries(REFERENCE)) {
    const path = referencePath(key);
    const slug = key.startsWith('/') ? key.split('/').slice(2).join('-') : key;
    await page.goto(`${base}${path}`);
    await wait(page, 600);
    await page.screenshot({ path: still.path(`full-api-${slug}`), fullPage: true });
    const layout = await page.evaluate(() => ({
      overflow: document.documentElement.scrollWidth - window.innerWidth,
      scrollingTables: [...document.querySelectorAll('.docs-table')].filter((table) => table.scrollWidth > table.clientWidth + 1).length,
      tables: document.querySelectorAll('table[data-reference]').length,
      // A Prop · Type · Default · Description row: a card on phones, a grid line on wider screens.
      rows: getComputedStyle(document.querySelector('table[data-grid="4"] tbody tr') ?? document.querySelector('table[data-grid] tbody tr') ?? document.body).display,
      links: [...document.querySelectorAll('article a[href^="/docs/components/"], article a[href^="/docs/agents"], article a[href^="#"]')].map((link) => link.getAttribute('href') ?? ''),
      headings: [...document.querySelectorAll('article :is(h2, h3)')].map((heading) => heading.id),
    }));
    const missing = sections.filter((id) => !layout.headings.includes(id));
    const entry = { ...layout, links: layout.links.length, headings: layout.headings.length, missingSections: missing, axe: await axe(page), brokenLinks: [] };
    if (missing.length) failures.push(`reference ${slug}: sections without a heading ${missing.join(', ')}`);
    if (layout.headings.includes('next-steps')) failures.push(`reference ${slug}: a Next steps section repeats the sidebar`);
    if (entry.overflow > 0 || entry.scrollingTables > 0) failures.push(`reference ${slug}: overflow ${entry.overflow}px, ${entry.scrollingTables} scrolling tables`);
    if (entry.tables === 0 || entry.rows !== (phone ? 'block' : 'grid')) failures.push(`reference ${slug}: ${entry.tables} tables, rows ${entry.rows}`);
    for (const href of new Set(layout.links)) {
      const [target, hash] = href.startsWith('#') ? [path, href.slice(1)] : href.split('#');
      if (!hash) continue;
      if (!ids.has(target)) {
        const html = await page.evaluate(async (url) => (await fetch(url)).text(), target);
        ids.set(target, new Set([...html.matchAll(/ id="([^"]+)"/gu)].map((match) => match[1])));
      }
      if (!ids.get(target).has(decodeURIComponent(hash))) entry.brokenLinks.push(href);
    }
    if (entry.brokenLinks.length) failures.push(`reference ${slug}: links without a target ${entry.brokenLinks.join(', ')}`);
    result[slug] = entry;
  }
  return result;
}

/** The word typed into the search, and the page it must find first. */
const SEARCH_QUERY = 'live region';
const SEARCH_PAGE = { name: 'Accessibility', path: '/docs/components/toaster/accessibility' };

/** The open search window, if any: its state, the options and the active one. */
async function searchState(page) {
  return page.evaluate(() => {
    const dialog = document.querySelector('dialog.docs-search-dialog');
    const input = dialog?.querySelector('input[role="combobox"]');
    const active = input?.getAttribute('aria-activedescendant');
    return {
      open: dialog?.open ?? false,
      focused: document.activeElement === input,
      value: input?.value ?? null,
      expanded: input?.getAttribute('aria-expanded') ?? null,
      options: dialog ? dialog.querySelectorAll('[role="option"]').length : 0,
      pages: dialog ? [...dialog.querySelectorAll('.docs-search-page')].map((element) => element.textContent?.trim() ?? '') : [],
      active: active ? (document.getElementById(active)?.textContent?.trim() ?? null) : null,
      status: dialog?.querySelector('.docs-search-status')?.textContent?.trim() ?? null,
      count: dialog?.querySelector('[role="status"]')?.textContent?.trim() ?? null,
      highlights: typeof CSS !== 'undefined' && CSS.highlights ? (CSS.highlights.get('fd-search')?.size ?? 0) : 0,
    };
  });
}

/** Search: button and shortcuts, a word from Accessibility → Enter opens the page; states, Escape, axe; the center's page by its name and exports. */
async function search(page, base, phone, still, failures) {
  const result = {};
  const fail = (step, state) => failures.push(`search ${step}: ${JSON.stringify(state)}`);
  await page.goto(`${base}/docs/components/toaster`);
  await wait(page, 600);
  const button = phone ? page.locator('.docs-mobile-bar .docs-search-compact') : page.locator('.docs-sidebar .docs-search');

  // The button opens an empty window with the hint, the field focused.
  await button.click();
  await wait(page, 500);
  result.empty = await searchState(page);
  if (!result.empty.open || !result.empty.focused || !result.empty.status) fail('empty', result.empty);
  await still('search-empty');
  result.axeEmpty = await axe(page);

  // `/` inside the field is a character, not the shortcut.
  await page.keyboard.type('a/b');
  await wait(page, 200);
  result.slashInField = (await searchState(page)).value;
  if (result.slashInField !== 'a/b') fail('slash in field', result.slashInField);
  await page.locator('dialog.docs-search-dialog input').fill('');

  // A word nobody wrote: the no-result state.
  await page.keyboard.type('zzqxv');
  await wait(page, 1200);
  result.none = await searchState(page);
  if (result.none.options !== 0 || !/No results/u.test(result.none.status ?? '')) fail('no results', result.none);
  await still('search-none');
  await page.locator('dialog.docs-search-dialog input').fill('');

  // A word from Accessibility: its page comes first, highlighted, and the arrows move.
  await page.keyboard.type(SEARCH_QUERY);
  await wait(page, 1200);
  result.found = await searchState(page);
  if (result.found.pages[0] !== SEARCH_PAGE.name || result.found.expanded !== 'true' || !result.found.active?.startsWith(SEARCH_PAGE.name)) fail('results', result.found);
  if (result.found.highlights === 0) fail('highlight', result.found);
  await still('search-results');
  result.axeResults = await axe(page);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  const down = (await searchState(page)).active;
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  const back = (await searchState(page)).active;
  result.arrows = { down, back };
  if (down === back || back !== result.found.active) fail('arrows', result.arrows);

  // Enter opens the page; the window closes.
  await page.keyboard.press('Enter');
  await page.waitForURL((url) => url.pathname === SEARCH_PAGE.path, { timeout: 5000 }).catch(() => {});
  await wait(page, 600);
  result.navigated = { path: new URL(page.url()).pathname, open: (await searchState(page)).open, h1: await page.locator('article h1').textContent() };
  if (result.navigated.path !== SEARCH_PAGE.path || result.navigated.open || result.navigated.h1 !== SEARCH_PAGE.name) fail('enter', result.navigated);
  await still('search-enter');

  // Escape closes and the focus goes back to the button; on phones the close button closes too.
  await button.focus();
  await page.keyboard.press('Enter');
  await wait(page, 400);
  await page.keyboard.press('Escape');
  await wait(page, 300);
  result.escape = { open: (await searchState(page)).open, focusBack: await button.evaluate((element) => document.activeElement === element) };
  if (result.escape.open || !result.escape.focusBack) fail('escape', result.escape);
  if (phone) {
    await button.click();
    await wait(page, 400);
    await page.getByRole('button', { name: 'Close search' }).click();
    await wait(page, 300);
    result.closeButton = !(await searchState(page)).open;
    if (!result.closeButton) fail('close button', result.closeButton);
  }

  // Shortcuts: ⌘K and Ctrl K toggle, `/` opens when the focus is not in a field.
  result.shortcuts = {};
  for (const key of ['Meta+k', 'Control+k', '/']) {
    await page.locator('article h1').click();
    await page.keyboard.press(key);
    await wait(page, 400);
    const opened = (await searchState(page)).open;
    await page.keyboard.press(key === '/' ? 'Escape' : key);
    await wait(page, 300);
    const closed = !(await searchState(page)).open;
    result.shortcuts[key] = { opened, closed };
    if (!opened || !closed) fail(`shortcut ${key}`, result.shortcuts[key]);
  }

  // The notification center's page by its name and by the names of its exports.
  result.center = {};
  for (const query of ['notification center', 'createNotificationCenter', 'useNotificationCenter']) {
    await page.locator('article h1').click();
    await page.keyboard.press('/');
    await wait(page, 400);
    await page.keyboard.type(query);
    await wait(page, 1200);
    result.center[query] = (await searchState(page)).pages;
    await page.keyboard.press('Escape');
    await wait(page, 300);
    if (!result.center[query].includes('Notification center')) fail(`center by "${query}"`, result.center[query]);
  }

  // No search outside the documentation (the landing; /color-picker's paint would fill the console with WebGL notes).
  result.elsewhere = {};
  for (const path of ['/toaster']) {
    await page.goto(`${base}${path}`);
    await wait(page, 800);
    await page.keyboard.press('Meta+k');
    await page.keyboard.press('/');
    await wait(page, 400);
    result.elsewhere[path] = await page.evaluate(() => document.querySelectorAll('dialog.docs-search-dialog, .docs-search').length);
    if (result.elsewhere[path] !== 0) fail(`on ${path}`, result.elsewhere[path]);
  }
  return result;
}

/**
 * The Agents page and its live demo: Run starts the scripted agent on the page's own Toaster, the
 * log grows, the press that needs a person opens the Island on "Invoice ready" and the run waits;
 * pressing "Send to client" there lets it finish with the picker and the palette changed. The page
 * never scrolls sideways (at 375 px too), axe is clean with the Island open and at the end, and
 * the search finds the page by the word "agent".
 */
async function agentsPage(page, base, phone, still, failures) {
  const fail = (step, state) => failures.push(`agents page ${step}: ${JSON.stringify(state)}`);
  const result = {};
  await page.goto(`${base}/docs/agents`);
  await wait(page, 600);
  const card = page.locator('.agent-demo');
  await card.scrollIntoViewIfNeeded();
  // The live chunk arrives as the card nears the screen: the picker replaces its stand-in.
  await card.locator('.color-picker').first().waitFor({ timeout: 10000 });
  const state = () => page.evaluate(() => {
    const host = [...document.querySelectorAll('.cloudlet-host')].find((element) => !element.closest('article'));
    return {
      status: document.querySelector('.agent-demo-status')?.textContent?.trim() ?? null,
      lines: [...document.querySelectorAll('.agent-demo-log:not([data-sample]) .agent-demo-line')].map((line) => line.getAttribute('data-status')),
      island: host?.getAttribute('data-state') ?? null,
      titles: [...(host?.querySelectorAll('.cloudlet-title') ?? [])].map((title) => title.textContent?.trim() ?? ''),
      palette: document.querySelectorAll('.agent-demo .color-palette [aria-label^="Color "]').length,
    };
  });
  result.before = await state();
  await card.getByRole('button', { name: 'Run', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('.agent-demo-status')?.textContent?.startsWith('Waiting for you'), null, { timeout: 15000 }).catch(() => {});
  result.waiting = await state();
  if (!result.waiting.status?.startsWith('Waiting for you') || result.waiting.lines.length < 4 || result.waiting.lines.at(-1) !== 'person') fail('waiting', result.waiting);
  await still('agents-waiting');
  result.axeWaiting = await axe(page);
  // The person's press, in the Island the bridge opened.
  const press = page.locator('.cloudlet-host').getByRole('button', { name: 'Send to client' });
  await press.waitFor({ state: 'visible', timeout: 5000 }).catch(() => {});
  result.islandButton = await press.isVisible();
  if (!result.islandButton) fail('island button', result.waiting);
  else await press.click();
  await page.waitForFunction(() => document.querySelector('.agent-demo-status')?.textContent?.startsWith('Done:'), null, { timeout: 15000 }).catch(() => {});
  result.done = await state();
  if (!result.done.status?.startsWith('Done:') || result.done.lines.length !== 6 || result.done.lines.includes('error') || result.done.palette !== 3) fail('done', result.done);
  if (await card.getByRole('button', { name: 'Run again' }).count() !== 1) fail('run again', result.done);
  await still('agents-done');
  result.axe = await axe(page);
  result.sideways = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  if (result.sideways > 0) fail('sideways', result.sideways);
  if (phone) {
    const size = page.viewportSize();
    await page.setViewportSize({ width: 375, height: size.height });
    await wait(page, 300);
    result.sideways375 = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    if (result.sideways375 > 0) fail('sideways at 375 px', result.sideways375);
    await page.setViewportSize(size);
  }
  // Leaving the page takes the demo's notifications off the page Toaster.
  await page.goto(`${base}/docs/installation`);
  await wait(page, 600);
  // The search finds the page by the word "agent".
  await page.keyboard.press('/');
  await wait(page, 400);
  await page.keyboard.type('agent');
  await wait(page, 1200);
  result.search = (await searchState(page)).pages;
  if (!result.search.includes('Agents')) fail('search', result.search);
  await page.keyboard.press('Escape');
  return result;
}

/** The output for agents is served next to the pages, as text and Markdown. */
async function agents(page, base, failures) {
  const files = { '/llms.txt': '# Cloudlet', '/llms-full.txt': '# Introduction', '/docs/components/toaster.md': '# Toaster', '/docs/components/color-picker.md': '# Color picker', '/docs/components/color-palette.md': '# Color palette', '/r/color-palette.json': '{', '/docs/components/toaster/accessibility.md': '# Accessibility', '/docs/components/toaster/api/toaster.md': '# Toaster props', '/r/toaster.json': '{', '/docs/agents.md': '# Agents', '/docs/agents/models.md': '# Connect a model', '/docs/agents/api/agent.md': '# createAgent', '/docs/agents/api/toast.md': '# toasterAgent', [`${CENTER_PAGE}.md`]: '# Notification center', '/r/notification-center.json': '{' };
  const result = {};
  for (const [path, start] of Object.entries(files)) {
    result[path] = await page.evaluate(async (url) => {
      const response = await fetch(url);
      return { status: response.status, type: response.headers.get('content-type'), start: (await response.text()).split('\n')[0] };
    }, `${base}${path}`);
    if (result[path].status !== 200 || result[path].start !== start) failures.push(`agents ${path}: ${JSON.stringify(result[path])}`);
  }
  // The lists for agents, the sitemap and the search index know the color picker's, the color palette's, the notification center's and the agents' pages.
  for (const [file, mark] of [['/llms.txt', (url) => `](${url}.md)`], ['/llms-full.txt', (url) => `Source: ${url}\n`], ['/sitemap.xml', (url) => `<loc>${url}</loc>`], ['/api/search', (url) => `"${new URL(url).pathname}#`]]) {
    const text = await page.evaluate(async (url) => (await fetch(url)).text(), `${base}${file}`);
    for (const path of [PICKER_PAGE, PALETTE_PAGE, CENTER_PAGE, '/docs/agents', '/docs/agents/models']) if (!text.includes(mark(`https://cloudlet.dev${path}`))) failures.push(`agents ${file}: no ${path}`);
  }
  return result;
}

async function axe(page) {
  const audit = await new AxeBuilder({ page }).analyze();
  return audit.violations.map((violation) => `${violation.id}: ${violation.nodes.map((node) => node.target.join(' ')).join(', ')}`);
}

/** Sidebar links of the documentation (the drawer on phones holds the same list). */
async function sidebarLinks(page) {
  return page.evaluate(() =>
    [...document.querySelectorAll('nav[aria-label="Documentation"] a')]
      .filter((link, index, all) => all.findIndex((other) => other.getAttribute('href') === link.getAttribute('href')) === index)
      .map((link) => ({ name: link.textContent?.trim() ?? '', href: link.getAttribute('href') ?? '' })),
  );
}

async function run(name, scenario, base, out) {
  const browser = await chromium.launch();
  const videoDir = join(out, `${name}-video`);
  const context = await browser.newContext({ ...scenario.context, recordVideo: { dir: videoDir, size: scenario.context.viewport } });
  const page = await context.newPage();
  const failures = [];
  const console_ = [];
  // Links to documentation pages that are not written yet are prefetched and 404 until the page lands:
  // reported, not failed, as long as the page is not in the sidebar.
  const pending = new Set();
  page.on('response', (response) => {
    const path = new URL(response.url()).pathname;
    if (response.status() === 404 && path.startsWith('/docs/components/toaster/')) pending.add(path);
    else if (response.status() >= 400) console_.push(`${response.status()} ${path}`);
  });
  page.on('console', (message) => {
    if (!['error', 'warning'].includes(message.type())) return;
    const at = message.location()?.url ? new URL(message.location().url).pathname : '';
    if (message.text().startsWith('Failed to load resource') && pending.has(at)) return;
    console_.push(`${message.type()}: ${message.text()}`);
  });
  page.on('pageerror', (error) => console_.push(`pageerror: ${error.message}`));
  const phone = scenario.context.isMobile === true;
  const still = async (step) => page.screenshot({ path: still.path(step), fullPage: false });
  still.path = (step) => join(out, `${name}-${step}.png`);

  await page.goto(`${base}/docs/components/toaster`);
  await wait(page, 800);
  const report = { name, pages: [], axe: {}, quiet: null, toc: null, copy: null, drawer: null, installation: null, preview: null, guides: null, kit: null, picker: null, palette: null, pickerPreview: null, palettePreview: null, center: null, centerPreview: null, centerExamples: null, integration: null, reference: null, search: null, agents: null };

  // Quiet mode: no sky, no Lenis, a flat page colour.
  report.quiet = await page.evaluate(() => ({
    sky: document.querySelector('.sky') !== null,
    lenis: document.documentElement.classList.contains('lenis'),
    dark: document.documentElement.classList.contains('dark'),
  }));
  if (report.quiet.sky || report.quiet.lenis) failures.push(`quiet mode: ${JSON.stringify(report.quiet)}`);
  await still('introduction');
  report.axe.introduction = await axe(page);

  // Every sidebar page opens, with the right title and a clean console.
  const links = await sidebarLinks(page);
  // Components in the sidebar: the Toaster, the color picker, the color palette and the notification center, in the kit's order.
  report.components = links.filter((link) => ['/docs/components/toaster', PICKER_PAGE, PALETTE_PAGE, CENTER_PAGE].includes(link.href)).map((link) => `${link.name} ${link.href}`);
  if (report.components.join() !== `Toaster /docs/components/toaster,Color picker ${PICKER_PAGE},Color palette ${PALETTE_PAGE},Notification center ${CENTER_PAGE}`) failures.push(`sidebar components: ${report.components.join(', ')}`);
  for (const link of links.filter((item) => item.href === '/docs' || item.href.startsWith('/docs/'))) {
    await page.goto(`${base}${link.href}`);
    await wait(page, 500);
    const h1 = await page.locator('article h1').textContent();
    const ok = h1?.trim() === link.name;
    if (!ok) failures.push(`${link.href}: h1 "${h1}" for sidebar "${link.name}"`);
    report.pages.push({ ...link, h1: h1?.trim(), ok });
  }
  await page.goto(`${base}/docs/components/toaster`);
  await wait(page, 500);

  // Table of contents: the first entry points at a heading on the page; on phones it is a disclosure.
  if (phone) {
    const summary = page.locator('.docs-toc-mobile summary');
    await summary.click();
    await wait(page, 300);
  }
  const toc = page.locator(phone ? '.docs-toc-mobile .docs-toc-item' : '.docs-toc .docs-toc-item');
  const first = await toc.first().getAttribute('href');
  report.toc = { count: await toc.count(), first, target: first ? await page.locator(first).count() : 0 };
  if (report.toc.count === 0 || report.toc.target !== 1) failures.push(`toc: ${JSON.stringify(report.toc)}`);
  // The component page's sections and the groups of its Examples are all in the table of contents.
  report.toc.entries = await toc.evaluateAll((items) => items.map((item) => item.getAttribute('href')));
  const missing = TOC_ENTRIES.filter((entry) => !report.toc.entries.includes(entry));
  if (missing.length) failures.push(`toc misses ${missing.join(', ')}`);
  await toc.first().click();
  await wait(page, 600);
  await still('toc');
  if (phone) await page.locator('.docs-toc-mobile summary').click();

  // Copy copies the example verbatim.
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const figure = page.locator('.docs-code').first();
  await figure.scrollIntoViewIfNeeded();
  await figure.getByRole('button', { name: /Copy/ }).click();
  await wait(page, 300);
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  const source = await figure.locator('pre').evaluate((pre) => pre.textContent?.replace(/\n$/u, '') ?? '');
  report.copy = { ok: copied === source && copied.length > 0, length: copied.length };
  if (!report.copy.ok) failures.push(`copy: ${copied.length} chars vs ${source.length}`);
  await still('code');

  report.installation = await installation(page, base, still, failures);
  report.axe.installation = report.installation.axe;
  report.preview = await preview(page, base, phone, still, failures);
  report.axe.preview = report.preview.axe.page;
  report.axe.previewToast = report.preview.axe.toast;
  report.guides = await guides(page, base, still, failures);
  for (const [slug, entry] of Object.entries(report.guides)) {
    report.axe[slug] = entry.axe.page;
    report.axe[`${slug}Toast`] = entry.axe.toast ?? [];
  }
  report.kit = await kitPages(page, base, still, failures);
  for (const [path, entry] of Object.entries(report.kit)) report.axe[`kit ${path}`] = entry.axe;
  report.picker = await colorPage(page, base, 'picker', phone, still, failures);
  report.axe.picker = report.picker.axe;
  report.palette = await colorPage(page, base, 'palette', phone, still, failures);
  report.axe.palette = report.palette.axe;
  report.pickerPreview = await pickerPreview(page, base, `${PICKER_PAGE}#preview`, still, failures);
  report.axe.pickerPreviewOpen = report.pickerPreview.axe.open;
  report.axe.pickerPreviewPanel = report.pickerPreview.axe.panel;
  report.palettePreview = await palettePreview(page, base, `${PALETTE_PAGE}#preview`, still, failures);
  report.axe.palettePreview = report.palettePreview.axe.page;
  report.axe.palettePreviewOpen = report.palettePreview.axe.open;
  report.center = await centerPage(page, base, phone, still, failures);
  report.axe.center = report.center.axe;
  report.centerPreview = await centerPreview(page, base, still, failures);
  for (const [step, violations] of Object.entries(report.centerPreview.axe)) report.axe[`centerPreview ${step}`] = violations;
  report.centerExamples = await centerExamples(page, base, still, failures);
  report.integration = await integration(page, base, still, failures);
  for (const [slug, entry] of Object.entries(report.integration)) report.axe[slug] = entry.axe;
  report.reference = await reference(page, base, phone, still, failures);
  for (const [slug, entry] of Object.entries(report.reference)) report.axe[`api-${slug}`] = entry.axe;
  report.search = await search(page, base, phone, still, failures);
  report.axe.searchEmpty = report.search.axeEmpty;
  report.axe.searchResults = report.search.axeResults;
  report.agents = await agents(page, base, failures);
  report.agentsPage = await agentsPage(page, base, phone, still, failures);
  report.axe.agentsWaiting = report.agentsPage.axeWaiting;
  report.axe.agentsDone = report.agentsPage.axe;
  await page.goto(`${base}/docs/components/toaster`);
  await wait(page, 500);

  // Phones: the drawer opens from Menu with the keyboard, lists the sidebar, closes on Escape and
  // gives the focus back; axe with it open. Its search button closes it and opens the search.
  if (phone) {
    await page.evaluate(() => window.scrollTo(0, 0));
    const menu = page.getByRole('button', { name: 'Menu', exact: true });
    await menu.focus();
    await page.keyboard.press('Enter');
    await wait(page, 400);
    const dialog = page.locator('dialog.docs-drawer');
    report.drawer = {
      open: await dialog.evaluate((element) => element.open),
      links: await dialog.locator('a').count(),
    };
    await still('drawer');
    report.axe.drawer = await axe(page);
    await page.keyboard.press('Escape');
    await wait(page, 300);
    report.drawer.closed = !(await dialog.evaluate((element) => element.open));
    report.drawer.focusBack = await menu.evaluate((element) => document.activeElement === element);
    if (!report.drawer.open || !report.drawer.closed || !report.drawer.focusBack || report.drawer.links === 0) failures.push(`drawer: ${JSON.stringify(report.drawer)}`);
    await menu.click();
    await wait(page, 400);
    await dialog.locator('.docs-search').click();
    await wait(page, 500);
    report.drawer.search = { drawer: await dialog.evaluate((element) => element.open), search: (await searchState(page)).open };
    await still('drawer-search');
    if (report.drawer.search.drawer || !report.drawer.search.search) failures.push(`drawer search: ${JSON.stringify(report.drawer.search)}`);
    await page.keyboard.press('Escape');
    await wait(page, 300);
  }

  for (const [step, violations] of Object.entries(report.axe)) {
    if (violations.length) failures.push(`axe ${step}: ${violations.join('; ')}`);
  }
  if (console_.length) failures.push(`console: ${console_.join(' | ')}`);
  report.console = console_;
  report.pendingLinks = [...pending].sort();
  const sidebar = new Set(links.map((link) => link.href));
  for (const path of pending) if (sidebar.has(path)) failures.push(`${path} is in the sidebar but 404`);
  report.failures = failures;
  const video = page.video();
  await context.close();
  if (video) renameSync(await video.path(), join(out, `${name}.webm`));
  rmSync(videoDir, { recursive: true, force: true });
  await browser.close();
  return report;
}

const [outDir, ...only] = process.argv.slice(2);
if (!outDir) {
  console.error('Usage: node apps/site/scripts/record-docs.mjs <out-dir> [scenario ...]');
  process.exit(2);
}
const out = resolve(outDir);
mkdirSync(out, { recursive: true });
const server = await serve();
const base = `http://127.0.0.1:${server.address().port}`;
const reports = [];
try {
  for (const [name, scenario] of Object.entries(SCENARIOS)) {
    if (only.length && !only.includes(name)) continue;
    const report = await run(name, scenario, base, out);
    reports.push(report);
    console.log(`${name}: ${report.failures.length ? `FAILED\n  ${report.failures.join('\n  ')}` : 'ok'} (${report.pages.length} pages)`);
  }
} finally {
  server.close();
}
writeFileSync(join(out, 'report.json'), JSON.stringify(reports, null, 2) + '\n');
process.exit(reports.some((report) => report.failures.length) ? 1 : 0);
