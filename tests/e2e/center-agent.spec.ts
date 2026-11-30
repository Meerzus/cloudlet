import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { finishAudit, openRoute } from './shell-audit.js';

// `?fixture=center&agent=1`: the notification center through `toasterAgent(controller, { center })`
// in a real browser. Every scenario starts from "Agent scene" (refs are new each time, so records are
// found by their titles) and takes its steps the two ways an agent has: the section's "Run steps" and
// the page agent's own `callTool`, which the laboratory puts on `window.__cloudletLab`, as a model
// calls `cloudlet_snapshot` and `cloudlet_act`. Waits follow the state on screen, never a timer.
//
// No screenshots: Playwright hides the caret by writing `style=""` on every input, which the audit's
// count of style attributes would take for the package's while a form is in the center.

type Field = { name: string; filled: boolean; filledBy: 'app' | 'user' | 'agent' | null };
type Action = { kind: string; label: string; agent?: string; fields?: Field[] } | null;
type Entry = {
  ref: string;
  component: string;
  actions: string[];
  label?: string;
  kind?: string;
  text?: string | null;
  open?: boolean;
  mounted?: boolean;
  count?: number;
  unseen?: number | boolean;
  expanded?: boolean;
  entries?: string[];
  group?: string | null;
  time?: string;
  center?: { group: string | null; time: string; unseen: boolean } | null;
  action?: Action;
};
type Snapshot = { entries: Entry[]; verbs: Record<string, unknown> };
type ActResult = { ok: boolean; error?: { step: number; message: string }; steps: { step: number; ref: string; result?: unknown; gone?: true }[]; changes?: unknown[] };
type LabWindow = Window & { __cloudletLab?: { callTool: (name: string, input?: unknown) => Promise<unknown> } };
type Allow = 'No callback' | 'Always true' | 'Always false' | 'Ask';

const section = (page: Page) => page.getByTestId('center-agent');
const summary = (page: Page) => page.getByTestId('center-agent-summary');
const presses = (page: Page) => page.getByTestId('center-agent-presses');
const changes = (page: Page) => page.getByTestId('center-agent-changes');
const change = (page: Page, ref: string, key: string, source: string) => changes(page).locator(`li[data-ref="${ref}"][data-key="${key}"][data-source="${source}"]`);
const bell = (page: Page) => page.locator('.center-bell');
const dialog = (page: Page) => page.getByRole('dialog', { name: 'Notifications', exact: true });
const panel = (page: Page) => page.locator('[data-cloudlet-center]');
/** A card in the open center, by the heading of its title. */
const cardTitle = (page: Page, title: string) => dialog(page).getByRole('heading', { name: title, exact: true });
/** A group's item in the panel's list, by its key (the label of the default `group` formatter). */
const groupItem = (page: Page, key: string) => panel(page).locator('.cloudlet-center-list > li.cloudlet-center-group')
  .filter({ has: page.locator(`[role="group"][aria-label^="${key}, "]`) });
const reply = (page: Page) => dialog(page).getByRole('textbox', { name: 'Reply', exact: true });

const SCENE = {
  group: 'Deploys',
  deploys: ['Deploy started', 'Health checks passed', 'Deploy finished'],
  allow: 'Message archived',
  unmarked: 'File moved to trash',
  deny: 'Workspace deletion requested',
  form: 'Anna asks',
  plain: 'Storage almost full',
  toast: 'Upload finished',
};
const NEEDS_PERSON = /^Needs a person: /u;

/** Calls a tool in the page and returns its JSON answer, as a model would get it. */
async function callTool<T>(page: Page, name: string, input?: unknown): Promise<T> {
  const answer = await page.evaluate(async ([tool, value]) => {
    const hook = (window as LabWindow).__cloudletLab;
    if (!hook) throw new Error('The laboratory hook is not on window.');
    return JSON.stringify(await hook.callTool(tool, value));
  }, [name, input] as const);
  return JSON.parse(answer) as T;
}
const snapshot = (page: Page) => callTool<Snapshot>(page, 'cloudlet_snapshot', {});
const act = (page: Page, ref: string, action: string, args?: unknown[]) =>
  callTool<ActResult>(page, 'cloudlet_act', { steps: [{ ref, action, ...(args ? { args } : {}) }] });

/** The record of `component` titled `label` in the bridge's own snapshot, or undefined. */
async function find(page: Page, component: string, label: string) {
  return (await snapshot(page)).entries.find(entry => entry.component === component && entry.label === label);
}
async function refOf(page: Page, component: string, label: string) {
  const entry = await find(page, component, label);
  if (!entry) throw new Error(`No ${component} "${label}" in the snapshot.`);
  return entry.ref;
}
async function centerRecord(page: Page) {
  const entry = (await snapshot(page)).entries.find(item => item.component === 'center');
  if (!entry) throw new Error('No center record in the snapshot.');
  return entry;
}

let calls = 0;
/** Puts a call into the section's field, runs it with the keyboard and returns the bridge's result. */
async function run(page: Page, call: unknown) {
  await section(page).getByTestId('agent-call').fill(JSON.stringify(call));
  return runField(page);
}
/** Puts a preset's step into the field and runs it. */
async function preset(page: Page, label: string) {
  await section(page).getByRole('group', { name: 'Center step presets' }).getByRole('button', { name: label, exact: true }).click();
  return runField(page);
}
async function runField(page: Page) {
  calls += 1;
  // From the keyboard: WebKit does not focus a clicked button, and some scenarios check focus stays.
  await section(page).getByRole('button', { name: 'Run steps', exact: true }).focus();
  await page.keyboard.press('Enter');
  const item = section(page).getByTestId('agent-log').locator('li').first();
  await expect(item.locator('.lab-agent-badge')).toHaveText(new RegExp(`^#${calls} · (ok|error)$`, 'u'));
  return JSON.parse(await item.getByTestId('agent-result').textContent() ?? 'null') as ActResult;
}
async function allow(page: Page, label: Allow) {
  await section(page).getByRole('group', { name: 'allow', exact: true }).getByRole('radio', { name: label, exact: true }).check();
}
/** "Agent scene": the Toaster and the center cleared and set again, the center closed. */
async function scene(page: Page) {
  await section(page).getByRole('button', { name: 'Agent scene', exact: true }).click();
  await expect(summary(page)).toHaveAttribute('data-count', '9');
  await expect(summary(page)).toHaveAttribute('data-open', 'false');
  await expect(presses(page)).toHaveText('Pressed: Undo 0 · Restore 0 · Delete now 0 · Send 0');
  await expect.poll(async () => (await snapshot(page)).entries.filter(entry => entry.component === 'center-notification').length).toBe(8);
}
const focused = (page: Page) => page.evaluate(() => document.activeElement?.outerHTML.slice(0, 120) ?? null);

let errors: string[] = [];
test.beforeEach(async ({ page }) => {
  errors = [];
  calls = 0;
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  await openRoute(page, '/?fixture=center&agent=1');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Center memory');
  await expect(section(page)).toBeVisible();
  await expect.poll(() => page.evaluate(() => typeof (window as LabWindow).__cloudletLab?.callTool)).toBe('function');
  await scene(page);
});
test.afterEach(async ({ page }, info) => {
  expect(errors).toEqual([]);
  await finishAudit(page, info, 'center-agent-audit');
});

test('the snapshot shows the center: closed, its group, each notification with its kind, title, description and steps', async ({ page }) => {
  const { entries, verbs } = await snapshot(page);
  expect(Object.keys(verbs)).toEqual(expect.arrayContaining(['toaster', 'notification', 'center', 'center-group', 'center-notification']));
  // The Toaster and its live toast first, then the center, then its group with its notifications.
  const components = entries.map(entry => entry.component);
  expect(components.indexOf('toaster')).toBeLessThan(components.indexOf('center'));
  expect(components.indexOf('notification')).toBeLessThan(components.indexOf('center'));

  const center = entries.find(entry => entry.component === 'center')!;
  expect(center).toMatchObject({ open: false, mounted: true, count: 9 });
  expect(center.actions).toEqual(expect.arrayContaining(['open', 'clear']));
  expect(center.actions).not.toContain('close');

  const group = entries.find(entry => entry.component === 'center-group')!;
  expect(group).toMatchObject({ label: SCENE.group, count: 3, expanded: false });
  expect(group.actions).toEqual(expect.arrayContaining(['clear']));
  const deploys = entries.filter(entry => entry.component === 'center-notification' && entry.group === group.ref);
  expect(deploys.map(entry => entry.label).sort()).toEqual([...SCENE.deploys].sort());
  expect(group.entries?.slice().sort()).toEqual(deploys.map(entry => entry.ref).sort());
  // Each of the group's records follows its group's record in the snapshot.
  const at = entries.indexOf(group);
  expect(entries.slice(at + 1, at + 4).map(entry => entry.ref).sort()).toEqual(deploys.map(entry => entry.ref).sort());

  const toast = entries.find(entry => entry.component === 'notification' && entry.label === SCENE.toast)!;
  expect(toast.center).toMatchObject({ group: null, unseen: true });

  const byTitle = (title: string) => entries.find(entry => entry.component === 'center-notification' && entry.label === title)!;
  for (const title of [SCENE.allow, SCENE.unmarked, SCENE.deny, SCENE.form, SCENE.plain, ...SCENE.deploys]) {
    const entry = byTitle(title);
    expect(entry, title).toMatchObject({ unseen: true });
    expect(typeof entry.kind).toBe('string');
    expect(entry.time).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/u);
    expect(entry.actions).toEqual(expect.arrayContaining(['dismiss', 'show']));
    expect(entry).not.toHaveProperty('location');
    expect(entry).not.toHaveProperty('remainingMs');
  }
  expect(byTitle(SCENE.plain)).toMatchObject({ kind: 'warning', text: '92 % of 50 GB used.' });
  expect(byTitle(SCENE.allow).action).toMatchObject({ kind: 'command', label: 'Undo', agent: 'allow' });
  expect(byTitle(SCENE.allow).actions).toContain('press');
  expect(byTitle(SCENE.unmarked).action).toMatchObject({ kind: 'command', label: 'Restore' });
  expect(byTitle(SCENE.unmarked).actions).toContain('press');
  expect(byTitle(SCENE.deny).action).toMatchObject({ kind: 'command', label: 'Delete now', agent: 'deny' });
  expect(byTitle(SCENE.deny).actions).not.toContain('press');
  expect(byTitle(SCENE.form).action).toMatchObject({ kind: 'form', label: 'Send', fields: [{ name: 'reply', filled: false, filledBy: null }] });
  expect(byTitle(SCENE.form).actions).toEqual(expect.arrayContaining(['fill', 'submit']));

  // The section lists the same records.
  const listed = section(page).getByTestId('center-agent-entries');
  await expect(listed.locator(`li[data-ref="${center.ref}"]`)).toContainText('Center · closed · panel mounted · 9 entries');
  await expect(listed.locator(`li[data-ref="${group.ref}"]`)).toContainText(`Group "${SCENE.group}" · 3 entries`);
  await expect(listed.locator(`li[data-ref="${byTitle(SCENE.allow).ref}"]`)).toContainText('command "Undo" (agent: allow)');
  await expect(listed.locator(`li[data-ref="${byTitle(SCENE.deny).ref}"]`)).toContainText('command "Delete now" (agent: deny)');
  await expect(listed.locator('li[data-component="center-notification"]')).toHaveCount(8);
  await expect(dialog(page)).toBeHidden();
});

test('open opens the drawer and close closes it; expand opens the stack and collapse folds it, by the agent', async ({ page }) => {
  const centerRef = (await centerRecord(page)).ref;
  // From the section: the preset finds the center's ref itself.
  expect((await preset(page, 'open')).ok).toBe(true);
  await expect(dialog(page)).toBeVisible();
  await expect(summary(page)).toHaveAttribute('data-open', 'true');
  await expect(bell(page)).toHaveAttribute('data-open', 'true');
  await expect(change(page, centerRef, 'open', 'agent')).toHaveCount(1);
  expect((await centerRecord(page)).actions).toContain('close');

  // Through the tools: expand the group, then fold it.
  const groupRef = await refOf(page, 'center-group', SCENE.group);
  await expect(groupItem(page, SCENE.group)).toHaveAttribute('data-expanded', 'false');
  expect(await act(page, groupRef, 'expand')).toMatchObject({ ok: true });
  await expect(groupItem(page, SCENE.group)).toHaveAttribute('data-expanded', 'true');
  for (const title of SCENE.deploys) await expect(cardTitle(page, title)).toBeVisible();
  await expect.poll(async () => (await find(page, 'center-group', SCENE.group))?.expanded).toBe(true);
  await expect(change(page, groupRef, 'expanded', 'agent')).toHaveCount(1);
  expect((await find(page, 'center-group', SCENE.group))?.actions).toContain('collapse');

  expect(await act(page, groupRef, 'collapse')).toMatchObject({ ok: true });
  await expect(groupItem(page, SCENE.group)).toHaveAttribute('data-expanded', 'false');
  await expect(change(page, groupRef, 'expanded', 'agent')).toHaveCount(2);

  // Expand from the section, then close the center through the tools.
  expect((await preset(page, 'expand')).ok).toBe(true);
  await expect(groupItem(page, SCENE.group)).toHaveAttribute('data-expanded', 'true');
  expect(await act(page, centerRef, 'close')).toMatchObject({ ok: true });
  await expect(dialog(page)).toBeHidden();
  await expect(summary(page)).toHaveAttribute('data-open', 'false');
  await expect(change(page, centerRef, 'open', 'agent')).toHaveCount(2);
  expect((await centerRecord(page)).actions).toContain('open');
});

test('dismiss clears one notification: its card and its record leave, present false by the agent', async ({ page }) => {
  await bell(page).click();
  await expect(dialog(page)).toBeVisible();
  await expect(cardTitle(page, SCENE.plain)).toBeVisible();

  // Through the tools.
  const plain = await refOf(page, 'center-notification', SCENE.plain);
  expect(await act(page, plain, 'dismiss')).toMatchObject({ ok: true, steps: [{ step: 0, ref: plain, gone: true }] });
  await expect(cardTitle(page, SCENE.plain)).toHaveCount(0);
  await expect.poll(() => find(page, 'center-notification', SCENE.plain)).toBeUndefined();
  await expect(change(page, plain, 'present', 'agent')).toHaveCount(1);
  await expect(summary(page)).toHaveAttribute('data-count', '8');

  // From the section.
  const unmarked = await refOf(page, 'center-notification', SCENE.unmarked);
  expect(await run(page, { steps: [{ ref: unmarked, action: 'dismiss' }] })).toMatchObject({ ok: true });
  await expect(cardTitle(page, SCENE.unmarked)).toHaveCount(0);
  await expect(change(page, unmarked, 'present', 'agent')).toHaveCount(1);
  await expect(summary(page)).toHaveAttribute('data-count', '7');
  // Dismissing is no press: the command never ran.
  await expect(presses(page)).toHaveAttribute('data-restore', '0');
  // A ref that left is gone for good.
  expect((await act(page, plain, 'dismiss')).ok).toBe(false);
});

test('a toast that leaves for the center when the agent opens it keeps its ref; place says toaster to center by the agent', async ({ page }) => {
  const toast = await find(page, 'notification', SCENE.toast);
  if (!toast) throw new Error('No live toast in the snapshot.');
  expect(await act(page, (await centerRecord(page)).ref, 'open')).toMatchObject({ ok: true });
  await expect(dialog(page)).toBeVisible();
  await expect(cardTitle(page, SCENE.toast)).toBeVisible();
  await expect.poll(async () => (await find(page, 'center-notification', SCENE.toast))?.ref).toBe(toast.ref);
  expect(await find(page, 'notification', SCENE.toast)).toBeUndefined();
  await expect(change(page, toast.ref, 'place', 'agent')).toHaveCount(1);
  await expect(change(page, toast.ref, 'place', 'agent')).toContainText('"toaster" → "center"');
  // No record says it left: the same record moved (its only present record is the scene's show).
  await expect(changes(page).locator(`li[data-ref="${toast.ref}"][data-key="present"]`)).toHaveCount(1);
  await expect(changes(page).locator(`li[data-ref="${toast.ref}"][data-key="present"]`)).not.toContainText('→ false');
  await expect(summary(page)).toHaveAttribute('data-count', '9');
});

test('a toast that leaves for the center when the person opens it keeps its ref; place is by the user', async ({ page }) => {
  const toastRef = await refOf(page, 'notification', SCENE.toast);
  await bell(page).click();
  await expect(dialog(page)).toBeVisible();
  await expect.poll(async () => (await find(page, 'center-notification', SCENE.toast))?.ref).toBe(toastRef);
  await expect(change(page, toastRef, 'place', 'user')).toHaveCount(1);
  await expect(change(page, (await centerRecord(page)).ref, 'open', 'user')).toHaveCount(1);
});

test('clear on the group without the app\'s approval needs a person: the center opens on the group and nothing is cleared', async ({ page }) => {
  const groupRef = await refOf(page, 'center-group', SCENE.group);
  // No callback, from the section: focus stays on "Run steps".
  const before = await preset(page, 'clear · group');
  expect(before.ok).toBe(false);
  expect(before.error?.message).toMatch(NEEDS_PERSON);
  expect(before.error?.message).toContain(`The notification center is open on the group "${SCENE.group}".`);
  await expect(dialog(page)).toBeVisible();
  await expect(groupItem(page, SCENE.group)).toBeVisible();
  await expect(section(page).getByRole('button', { name: 'Run steps', exact: true })).toBeFocused();
  await expect(summary(page)).toHaveAttribute('data-count', '9');
  await expect.poll(async () => (await find(page, 'center-group', SCENE.group))?.count).toBe(3);

  // The app says no, through the tools: the same answer, still nothing cleared.
  await allow(page, 'Always false');
  const refused = await act(page, groupRef, 'clear');
  expect(refused.ok).toBe(false);
  expect(refused.error?.message).toMatch(NEEDS_PERSON);
  await expect(groupItem(page, SCENE.group)).toBeVisible();
  expect((await find(page, 'center-group', SCENE.group))?.count).toBe(3);
  for (const title of SCENE.deploys) expect(await find(page, 'center-notification', title), title).toBeDefined();
  await expect(changes(page).locator('li[data-key="present"][data-source="agent"]')).toHaveCount(0);
});

test('clear on the group with the app\'s approval clears it, by the agent', async ({ page }) => {
  await allow(page, 'Always true');
  const groupRef = await refOf(page, 'center-group', SCENE.group);
  const deploys = await Promise.all(SCENE.deploys.map(title => refOf(page, 'center-notification', title)));
  expect(await act(page, groupRef, 'clear')).toMatchObject({ ok: true });
  await expect.poll(() => find(page, 'center-group', SCENE.group)).toBeUndefined();
  for (const ref of deploys) await expect(change(page, ref, 'present', 'agent')).toHaveCount(1);
  await expect(summary(page)).toHaveAttribute('data-count', '6');
  await bell(page).click();
  await expect(dialog(page)).toBeVisible();
  await expect(groupItem(page, SCENE.group)).toHaveCount(0);
  for (const title of SCENE.deploys) await expect(cardTitle(page, title)).toHaveCount(0);
  await expect(cardTitle(page, SCENE.plain)).toBeVisible();
});

test('clear on the center needs a person without approval (the center opens, nothing cleared) and clears all with it', async ({ page }) => {
  // No callback, through the tools.
  const centerRef = (await centerRecord(page)).ref;
  const first = await act(page, centerRef, 'clear');
  expect(first.ok).toBe(false);
  expect(first.error?.message).toMatch(NEEDS_PERSON);
  expect(first.error?.message).toContain('The notification center is open.');
  await expect(dialog(page)).toBeVisible();
  await expect(summary(page)).toHaveAttribute('data-open', 'true');
  // Opening took the live toast in; nothing was cleared.
  await expect(summary(page)).toHaveAttribute('data-count', '9');

  // The app says no, from the section.
  await allow(page, 'Always false');
  const second = await preset(page, 'clear · center');
  expect(second.ok).toBe(false);
  expect(second.error?.message).toMatch(NEEDS_PERSON);
  await expect(summary(page)).toHaveAttribute('data-count', '9');
  await expect(cardTitle(page, SCENE.plain)).toBeVisible();

  // The app approves: everything leaves, the live toast that went in too.
  await allow(page, 'Always true');
  expect((await preset(page, 'clear · center')).ok).toBe(true);
  await expect(summary(page)).toHaveAttribute('data-count', '0');
  await expect.poll(async () => (await snapshot(page)).entries.filter(entry => entry.component.startsWith('center-')).length).toBe(0);
  await expect(dialog(page).getByRole('heading', { level: 3 })).toHaveCount(0);
  await expect(presses(page)).toHaveText('Pressed: Undo 0 · Restore 0 · Delete now 0 · Send 0');
});

test('a press without a marker needs a person: the center opens on it, focus stays, nothing runs; approved, it runs', async ({ page }) => {
  const unmarked = await refOf(page, 'center-notification', SCENE.unmarked);
  const before = await focused(page);
  const result = await act(page, unmarked, 'press');
  expect(result.ok).toBe(false);
  expect(result.error?.message).toMatch(NEEDS_PERSON);
  expect(result.error?.message).toContain('"Restore" on "File moved to trash"');
  expect(result.error?.message).toContain('The notification center is open on it.');
  await expect(dialog(page)).toBeVisible();
  await expect(cardTitle(page, SCENE.unmarked)).toBeVisible();
  await expect(dialog(page).getByRole('button', { name: 'Restore', exact: true })).toBeVisible();
  expect(await focused(page)).toBe(before);
  await expect(presses(page)).toHaveAttribute('data-restore', '0');
  await expect.poll(() => find(page, 'center-notification', SCENE.unmarked).then(entry => entry?.ref)).toBe(unmarked);

  // The app says no: still a person's step, still not run.
  await allow(page, 'Always false');
  expect((await run(page, { steps: [{ ref: unmarked, action: 'press' }] })).error?.message).toMatch(NEEDS_PERSON);
  await expect(presses(page)).toHaveAttribute('data-restore', '0');

  // Approved in "Ask": it runs once.
  await allow(page, 'Ask');
  await section(page).getByTestId('agent-call').fill(JSON.stringify({ steps: [{ ref: unmarked, action: 'press' }] }));
  calls += 1;
  await section(page).getByRole('button', { name: 'Run steps', exact: true }).click();
  const pending = section(page).getByTestId('agent-pending');
  await expect(pending).toContainText(`"ref":"${unmarked}","action":"press"`);
  await pending.getByRole('button', { name: 'Approve', exact: true }).click();
  const item = section(page).getByTestId('agent-log').locator('li').first();
  await expect(item.locator('.lab-agent-badge')).toHaveText(`#${calls} · ok`);
  await expect(presses(page)).toHaveAttribute('data-restore', '1');
});

test('a press marked allow runs without asking, from the section and through the tools', async ({ page }) => {
  await bell(page).click();
  await expect(dialog(page)).toBeVisible();
  const archived = await refOf(page, 'center-notification', SCENE.allow);
  // The preset picks the first record that lists press: the one marked allow sorts before or after
  // the unmarked one by time, so the call names it.
  expect(await run(page, { steps: [{ ref: archived, action: 'press' }] })).toMatchObject({ ok: true });
  await expect(presses(page)).toHaveAttribute('data-undo', '1');
  await expect(section(page).getByTestId('agent-pending')).not.toContainText('asks about');
  await expect(changes(page).locator(`li[data-ref="${archived}"][data-source="agent"]`).first()).toBeVisible();

  // Another scene, the command again through the tools while the center is closed.
  await scene(page);
  const again = await refOf(page, 'center-notification', SCENE.allow);
  expect((await act(page, again, 'press')).ok).toBe(true);
  await expect(presses(page)).toHaveAttribute('data-undo', '1');
  await expect(dialog(page)).toBeHidden();
});

test('a press marked deny is never offered and never runs, whatever the app answers', async ({ page }) => {
  const deny = await refOf(page, 'center-notification', SCENE.deny);
  expect((await find(page, 'center-notification', SCENE.deny))?.actions).not.toContain('press');
  for (const mode of ['No callback', 'Always true', 'Always false', 'Ask'] as const) {
    await allow(page, mode);
    const viaTools = await act(page, deny, 'press');
    expect(viaTools.ok, mode).toBe(false);
    expect(viaTools.error?.message, mode).not.toMatch(NEEDS_PERSON);
    const viaSection = await run(page, { steps: [{ ref: deny, action: 'press' }] });
    expect(viaSection.ok, mode).toBe(false);
    expect(viaSection.error?.message, mode).toBe(viaTools.error?.message);
    // Nobody is asked, the center does not open for it and the command never runs.
    await expect(section(page).getByTestId('agent-pending')).not.toContainText('asks about');
    await expect(dialog(page)).toBeHidden();
    await expect(presses(page)).toHaveAttribute('data-delete', '0');
  }
});

test('the agent fills the form without its value reaching the snapshot', async ({ page }) => {
  const form = await refOf(page, 'center-notification', SCENE.form);
  // From the section: the fill preset writes "Hello from the agent" into the first empty field.
  expect((await preset(page, 'fill')).ok).toBe(true);
  await expect.poll(async () => (await find(page, 'center-notification', SCENE.form))?.action?.fields?.[0]).toMatchObject({ name: 'reply', filled: true, filledBy: 'agent' });
  await bell(page).click();
  await expect(reply(page)).toHaveValue('Hello from the agent');
  expect(JSON.stringify(await snapshot(page))).not.toContain('Hello from the agent');
  await expect(page.getByTestId('center-agent-snapshot')).not.toContainText('Hello from the agent');
  await expect(changes(page)).not.toContainText('Hello from the agent');
  await expect(change(page, form, 'field:reply', 'agent')).toHaveCount(1);
});

test('what a person types in a center form never reaches the snapshot or the changes, and the agent cannot write over it', async ({ page }) => {
  const typed = 'Secret reply 7f3a';
  const form = await refOf(page, 'center-notification', SCENE.form);
  await bell(page).click();
  await expect(dialog(page)).toBeVisible();
  await reply(page).fill(typed);
  await expect.poll(async () => (await find(page, 'center-notification', SCENE.form))?.action?.fields?.[0]).toMatchObject({ name: 'reply', filled: true, filledBy: 'user' });
  await expect(change(page, form, 'field:reply', 'user')).toHaveCount(1);

  expect(JSON.stringify(await snapshot(page))).not.toContain(typed);
  await expect(page.getByTestId('center-agent-snapshot')).not.toContainText(typed);
  await expect(section(page).getByTestId('center-agent-entries')).not.toContainText(typed);
  await expect(section(page).getByTestId('center-agent-entries').locator(`li[data-ref="${form}"]`)).toContainText('reply: filled by user');
  await expect(changes(page)).not.toContainText(typed);

  // fill: refused through the tools and from the section; the person's text stays.
  const viaTools = await act(page, form, 'fill', ['reply', 'From the agent']);
  expect(viaTools.ok).toBe(false);
  expect(viaTools.error?.message).toBe('The person typed in "Reply". An agent can\'t overwrite it.');
  const viaSection = await run(page, { steps: [{ ref: form, action: 'fill', args: ['reply', 'From the agent'] }] });
  expect(viaSection.error?.message).toBe(viaTools.error?.message);
  await expect(reply(page)).toHaveValue(typed);
  // Nor does the agent close the center or dismiss the form under them.
  const close = await act(page, (await centerRecord(page)).ref, 'close');
  expect(close.ok).toBe(false);
  await expect(dialog(page)).toBeVisible();
  expect((await act(page, form, 'dismiss')).ok).toBe(false);
  await expect(cardTitle(page, SCENE.form)).toBeVisible();
  // Every answer the agent got leaves the text out too.
  await expect(section(page).getByTestId('agent-log')).not.toContainText(typed);
  await expect(presses(page)).toHaveAttribute('data-send', '0');
});
