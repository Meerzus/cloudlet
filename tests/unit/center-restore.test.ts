// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createNotificationCenter } from '@cloudlet/toast/center';
import type { NotificationCenterOptions, NotificationCenterStorage, NotificationCenterStoredEntry } from '@cloudlet/toast/center';
import type { ChangeSource, Diagnostic } from '../../packages/toast/src/contracts/events.js';
import type { NotificationSpec } from '../../packages/toast/src/contracts/notifications.js';
import { getCenterPort } from '../../packages/toast/src/core/center.js';
import { acknowledge, admit, attach, disposeHarnesses, harness } from '../support/controller-harness.js';

const NOW = 1_000_000;
const KEY = 'acme:notifications';
const described = { kind: 'text' as const, text: 'More' };
/** Lets queued microtasks and settled promises run. */
const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/** A storage that records every call and keeps values like `localStorage`. */
function spyStorage() {
  const values = new Map<string, string>();
  const calls: [string, ...string[]][] = [];
  const storage: NotificationCenterStorage = {
    getItem: vi.fn((key: string) => { calls.push(['getItem', key]); return values.get(key) ?? null; }),
    setItem: vi.fn((key: string, value: string) => { calls.push(['setItem', key, value]); values.set(key, value); }),
    removeItem: vi.fn((key: string) => { calls.push(['removeItem', key]); values.delete(key); }),
  };
  const stored = () => {
    const value = values.get(KEY);
    return value === undefined ? undefined : JSON.parse(value) as { version: number; entries: Record<string, unknown>[] };
  };
  const writes = () => calls.filter(([method]) => method !== 'getItem');
  /** Puts a document of these entries under the key, filling the fields an entry always has. */
  const put = (entries: readonly Partial<NotificationCenterStoredEntry>[]) => {
    values.set(KEY, JSON.stringify({ version: 1, entries: entries.map((entry) => ({ kind: 'info', priority: 'normal', rich: false,
      data: null, unseen: true, time: NOW, title: 'Stored', ...entry })) }));
  };
  return { storage, values, calls, stored, writes, put };
}

/** A controller with a center that keeps its entries, an attached host, its diagnostics and the sources of its admissions. */
function connected(persist: NotificationCenterOptions<unknown>['persist'], extra: Omit<NotificationCenterOptions<unknown>, 'persist'> = {}) {
  const { controller, bridge } = harness();
  const center = createNotificationCenter(controller, { ...extra, ...(persist ? { persist } : {}) });
  const lease = attach(bridge);
  const diagnostics: Diagnostic[] = [];
  const admitted: [string, ChangeSource][] = [];
  controller.onEvent((event) => {
    if (event.type === 'diagnostic') diagnostics.push(event.diagnostic);
    if (event.type === 'admitted') admitted.push([event.handle.id, event.source]);
  });
  const show = (spec: NotificationSpec<unknown>) => {
    const handle = admit(controller, spec);
    if (bridge.getSnapshot().presentation?.handle === handle) acknowledge(bridge, lease, handle);
    return handle;
  };
  const reports = () => diagnostics.map((item) => `${item.code}:${item.source}`);
  const port = getCenterPort(center as never);
  const entry = (id: string) => center.getSnapshot().entries.find((item) => item.handle.id === id);
  const ids = () => center.getSnapshot().entries.map((item) => item.handle.id);
  return { controller, bridge, center, show, diagnostics, reports, admitted, port, entry, ids };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  localStorage.clear();
});
afterEach(() => {
  disposeHarnesses();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
});

describe('bringing stored entries back', () => {
  it('brings back the same entries with their time, groups and unseen count after a reload', async () => {
    const s = spyStorage();
    const before = connected({ key: KEY, storage: s.storage });
    before.center.add({ id: 'old', title: 'Old', time: NOW - 90_000, group: 'billing', kind: 'success', priority: 'high' });
    before.center.add({ id: 'older', title: 'Older', time: NOW - 120_000, group: 'billing', data: { invoice: 7 } });
    before.center.open();
    before.center.close();
    before.center.add({ id: 'new', title: 'New', time: NOW - 30_000, description: described });
    const live = before.show({ title: 'Live', description: described, group: 'deploys' });
    await flush();
    const was = before.center.getSnapshot();
    expect(was.unseen).toBe(2);
    const text = s.values.get(KEY);

    const after = connected({ key: KEY, storage: s.storage });
    // Nothing comes back inside the call: the first snapshot is the empty one.
    expect(after.center.getSnapshot().entries).toEqual([]);
    await flush();
    const now = after.center.getSnapshot();
    expect(now.entries.map((entry) => [entry.handle.id, entry.time, entry.group, entry.kind, entry.priority, entry.toast]))
      .toEqual(was.entries.map((entry) => [entry.handle.id, entry.time, entry.group, entry.kind, entry.priority, false]));
    expect(now.groups.map((group) => [group.key, group.entries.length])).toEqual(was.groups.map((group) => [group.key, group.entries.length]));
    expect(now.unseen).toBe(2);
    expect(after.entry('older')!.data).toEqual({ invoice: 7 });
    expect(after.entry('new')!.content.description).toEqual(described);
    expect(after.entry(live.id)!.content.title).toBe('Live');
    // Every entry came back as the system's admission, and nothing changed, so nothing is written.
    expect(after.admitted.map(([, source]) => source)).toEqual(['system', 'system', 'system', 'system']);
    expect(s.values.get(KEY)).toBe(text);
    expect(s.writes()).toHaveLength(1);
    expect(after.reports()).toEqual([]);
    // Opening counts them seen, as before the reload.
    after.center.open();
    expect(after.center.getSnapshot().unseen).toBe(0);
  });

  it('asks groupBy again over the stored group', async () => {
    const s = spyStorage();
    s.put([{ id: 'a', group: 'billing', time: NOW - 2 }, { id: 'b', time: NOW - 1 }]);
    const groupBy = vi.fn((entry: { readonly group: string | null }) => entry.group === 'billing' ? 'money' : null);
    const t = connected({ key: KEY, storage: s.storage }, { groupBy });
    await flush();
    expect(t.center.getSnapshot().groups.map((group) => group.key)).toEqual([null, 'money']);
    // `groupBy` receives the stored group of the spec, and the stored text keeps it.
    expect(groupBy).toHaveBeenCalledWith(expect.objectContaining({ group: 'billing' }));
    expect(t.entry('a')!.group).toBe('money');
    expect(s.stored()!.entries.find((entry) => entry.id === 'a')!.group).toBe('billing');
  });

  it('places entries that come back seen below every arrival, and unseen ones as arrivals', async () => {
    const s = spyStorage();
    s.put([
      { id: 'unseen-tie', time: NOW - 10, unseen: true },
      { id: 'seen-tie', time: NOW - 10, unseen: false },
      { id: 'seen-old', time: NOW - 50, unseen: false },
    ]);
    const t = connected({ key: KEY, storage: s.storage });
    // A live toast at the same time as two stored entries arrives before they come back.
    vi.setSystemTime(NOW - 10);
    const live = t.show({ title: 'Live', description: described });
    vi.setSystemTime(NOW);
    await flush();
    // Of the same time, the unseen stored entry arrived last, the seen ones below everything.
    expect(t.ids()).toEqual(['unseen-tie', live.id, 'seen-tie', 'seen-old']);
    expect(t.center.getSnapshot().unseen).toBe(2);
    // The stored text orders entries of the same time by their identifier, the same in every tab.
    const stored = s.stored()!.entries;
    expect(stored.map((entry) => entry.time)).toEqual([NOW - 10, NOW - 10, NOW - 10, NOW - 50]);
    expect(new Map(stored.map((entry) => [entry.id, entry.unseen])))
      .toEqual(new Map([['unseen-tie', true], [live.id, true], ['seen-tie', false], ['seen-old', false]]));
  });

  it('counts entries that come back while the center is open as seen', async () => {
    const s = spyStorage();
    s.put([{ id: 'a', unseen: true }, { id: 'b', time: NOW - 1, unseen: false }]);
    const t = connected({ key: KEY, storage: s.storage });
    t.center.open();
    await flush();
    expect(t.ids()).toEqual(['a', 'b']);
    expect(t.center.getSnapshot().unseen).toBe(0);
    expect(s.stored()!.entries.map((entry) => entry.unseen)).toEqual([false, false]);
  });

  it('keeps the center capacity: of more stored entries, the newest come back', async () => {
    const s = spyStorage();
    s.put(Array.from({ length: 120 }, (_, index) => ({ id: `n${index}`, time: NOW - index })));
    const t = connected({ key: KEY, storage: s.storage });
    await flush();
    expect(t.ids()).toEqual(Array.from({ length: 100 }, (_, index) => `n${index}`));
    expect(t.admitted).toHaveLength(100);
    expect(t.reports()).toEqual([]);
    expect(s.stored()!.entries).toHaveLength(100);
  });

  it('brings nothing back without a stored value, and writes nothing for a page where nothing happened', async () => {
    const s = spyStorage();
    const t = connected({ key: KEY, storage: s.storage });
    await flush();
    expect(t.ids()).toEqual([]);
    expect(s.calls).toEqual([['getItem', KEY]]);
    expect(t.reports()).toEqual([]);
  });

  it('reads localStorage by default', async () => {
    localStorage.setItem(KEY, JSON.stringify({ version: 1, entries: [
      { id: 'a', time: NOW, kind: 'info', priority: 'normal', title: 'A', rich: false, data: null, unseen: true },
    ] }));
    const t = connected({ key: KEY });
    await flush();
    expect(t.ids()).toEqual(['a']);
  });
});

describe('what comes back without revive', () => {
  it('keeps a link, drops a command and a form, and shows rich content as its announcement', async () => {
    const s = spyStorage();
    const run = vi.fn();
    const before = connected({ key: KEY, storage: s.storage });
    before.center.add({ id: 'link', title: 'Invoice', time: NOW - 3,
      action: { kind: 'link', label: 'Open', href: '/invoices/1', target: '_blank', rel: 'noopener' } });
    before.center.add({ id: 'command', title: 'Deploy', time: NOW - 2, action: { kind: 'command', label: 'Undo', run } });
    before.center.add({ id: 'form', title: 'Reply', time: NOW - 1,
      action: { kind: 'form', label: 'Send', run, fields: [{ name: 'reply', kind: 'text', label: 'Reply' }] } });
    before.center.add({ id: 'rich', title: 'Rich', time: NOW, description: { kind: 'rich', content: { node: 'b' }, announcement: 'Bold text' } });
    await flush();

    const after = connected({ key: KEY, storage: s.storage });
    await flush();
    expect(after.entry('link')!.content.action).toEqual({ kind: 'link', label: 'Open', href: '/invoices/1', target: '_blank', rel: 'noopener' });
    expect(after.entry('command')!.content.action).toBeUndefined();
    expect(after.entry('form')!.content.action).toBeUndefined();
    expect(after.entry('rich')!.content.description).toEqual({ kind: 'text', text: 'Bold text' });
    expect(after.reports()).toEqual([]);
    // What came back differs from what was stored, so the center writes it once.
    expect(s.stored()!.entries.map((entry) => entry.action ?? null)).toEqual([null, null, null,
      { kind: 'link', label: 'Open', href: '/invoices/1', target: '_blank', rel: 'noopener' }]);
  });
});

describe('revive', () => {
  it('gives each stored entry back once, frozen, and lays what it returns over the stored content', async () => {
    const s = spyStorage();
    s.put([
      { id: 'deploy', title: 'Deploy', time: NOW, action: { kind: 'command', label: 'Undo' }, data: { deploy: 42 } },
      { id: 'rich', title: 'Rich', time: NOW - 1, description: 'Bold text', rich: true },
      { id: 'plain', title: 'Plain', time: NOW - 2 },
    ]);
    const undo = vi.fn();
    const seen: NotificationCenterStoredEntry[] = [];
    const revive = vi.fn((stored: NotificationCenterStoredEntry) => {
      seen.push(stored);
      if (stored.action?.kind === 'command') return { action: { kind: 'command' as const, label: stored.action.label, run: () => undo(stored.data) } };
      if (stored.rich) return { description: { kind: 'rich' as const, content: { node: 'b' }, announcement: stored.description! }, icon: { glyph: 'star' } };
      return undefined;
    });
    const t = connected({ key: KEY, storage: s.storage, revive });
    await flush();
    expect(revive).toHaveBeenCalledTimes(3);
    expect(seen.map((stored) => stored.id)).toEqual(['deploy', 'rich', 'plain']);
    expect(seen.every((stored) => Object.isFrozen(stored))).toBe(true);
    expect(Object.isFrozen(seen[0]!.data)).toBe(true);
    expect(seen[0]).toEqual({ id: 'deploy', time: NOW, kind: 'info', priority: 'normal', title: 'Deploy', rich: false,
      action: { kind: 'command', label: 'Undo' }, data: { deploy: 42 }, unseen: true });
    expect(t.entry('rich')!.content).toMatchObject({ description: { kind: 'rich', content: { node: 'b' }, announcement: 'Bold text' },
      icon: { glyph: 'star' } });
    expect(t.entry('plain')!.content.action).toBeUndefined();
    expect(t.port.invokeAction(t.entry('deploy')!.handle)).toEqual({ status: 'started' });
    await flush();
    expect(undo).toHaveBeenCalledWith({ deploy: 42 });
    expect(t.reports()).toEqual([]);
  });

  it('drops an entry it returns null for', async () => {
    const s = spyStorage();
    s.put([{ id: 'stale', time: NOW }, { id: 'kept', time: NOW - 1 }]);
    const t = connected({ key: KEY, storage: s.storage, revive: (stored) => stored.id === 'stale' ? null : undefined });
    await flush();
    expect(t.ids()).toEqual(['kept']);
    expect(s.stored()!.entries.map((entry) => entry.id)).toEqual(['kept']);
    expect(t.reports()).toEqual([]);
  });

  it('takes an entry as stored when it throws, and says so once', async () => {
    const s = spyStorage();
    s.put([{ id: 'a', time: NOW, action: { kind: 'command', label: 'Undo' } }, { id: 'b', time: NOW - 1, action: { kind: 'link', label: 'Go', href: '/b' } }]);
    const failure = new Error('No such button');
    const t = connected({ key: KEY, storage: s.storage, revive: () => { throw failure; } });
    await flush();
    expect(t.ids()).toEqual(['a', 'b']);
    expect(t.entry('a')!.content.action).toBeUndefined();
    expect(t.entry('b')!.content.action).toEqual({ kind: 'link', label: 'Go', href: '/b' });
    expect(t.diagnostics).toMatchObject([{ code: 'callback-error', source: 'center.revive', error: failure }]);
  });

  it('stores an entry taken as stored the way it came back, keeping data, so a later revive by data still restores it', async () => {
    const s = spyStorage();
    s.put([{ id: 'a', time: NOW, action: { kind: 'command', label: 'Undo' }, data: { button: 'undo' } },
      { id: 'b', time: NOW - 1, description: 'Bold text', rich: true, data: { rich: 'b' } }]);
    const broken = connected({ key: KEY, storage: s.storage, revive: () => { throw new Error('Not deployed yet'); } });
    await flush();
    expect(broken.reports()).toEqual(['callback-error:center.revive']);
    // Written again at once as shown: no command, the rich content as text; the data stays.
    expect(s.stored()!.entries).toEqual([
      expect.objectContaining({ id: 'a', rich: false, data: { button: 'undo' } }),
      expect.objectContaining({ id: 'b', description: 'Bold text', rich: false, data: { rich: 'b' } }),
    ]);
    expect(s.stored()!.entries[0]).not.toHaveProperty('action');

    const run = vi.fn();
    const fixed = connected({ key: KEY, storage: s.storage, revive: (stored) => {
      const data = stored.data as { readonly button?: string; readonly rich?: string };
      if (data.button === 'undo') return { action: { kind: 'command', label: 'Undo', run } };
      if (data.rich) return { description: { kind: 'rich', content: { node: data.rich }, announcement: stored.description! } };
      return undefined;
    } });
    await flush();
    expect(fixed.entry('a')!.content.action).toMatchObject({ kind: 'command', label: 'Undo' });
    expect(fixed.entry('b')!.content.description).toEqual({ kind: 'rich', content: { node: 'b' }, announcement: 'Bold text' });
    expect(fixed.reports()).toEqual([]);
  });

  it('takes an entry as stored when what it returns is not content, and says so once', async () => {
    const s = spyStorage();
    s.put([{ id: 'a', time: NOW, description: 'Kept' }, { id: 'b', time: NOW - 1 }, { id: 'c', time: NOW - 2 }, { id: 'd', time: NOW - 3 }]);
    const results: Record<string, unknown> = {
      a: { description: { kind: 'text' } },
      b: { title: 'Another title' },
      c: 'text',
      d: { action: { kind: 'command', label: 'Run', run: () => {} } },
    };
    const t = connected({ key: KEY, storage: s.storage, revive: (stored) => results[stored.id] as never });
    await flush();
    expect(t.ids()).toEqual(['a', 'b', 'c', 'd']);
    expect(t.entry('a')!.content.description).toEqual({ kind: 'text', text: 'Kept' });
    expect(t.entry('b')!.content.title).toBe('Stored');
    expect(t.entry('d')!.content.action).toMatchObject({ kind: 'command', label: 'Run' });
    expect(t.reports()).toEqual(['invalid-input:center.revive']);
  });

  it('brings a form back with its default values', async () => {
    const s = spyStorage();
    const before = connected({ key: KEY, storage: s.storage });
    const form = before.show({ title: 'Message', data: { thread: 7 },
      action: { kind: 'form', label: 'Send', run: vi.fn(), fields: [{ name: 'reply', kind: 'text', label: 'Reply', defaultValue: 'Hi' }] } });
    before.center.open();
    expect(before.port.setFormValue(form, 'reply', 'typed by a person')).toEqual({ status: 'applied' });
    await flush();
    expect(s.values.get(KEY)).not.toContain('typed by a person');

    const send = vi.fn();
    const after = connected({ key: KEY, storage: s.storage, revive: (stored) => stored.action?.kind === 'form'
      ? { action: { kind: 'form', label: stored.action.label, run: send, fields: [{ name: 'reply', kind: 'text', label: 'Reply', defaultValue: 'Hi' }] } }
      : undefined });
    await flush();
    const handle = after.entry(form.id)!.handle;
    expect(after.port.forms().find((draft) => draft.handle === handle)?.values).toEqual({ reply: 'Hi' });
  });
});

describe('the same id', () => {
  it('leaves out a stored entry whose id a live notification of the app has, and refuses an add of a restored id', async () => {
    const s = spyStorage();
    s.put([{ id: 'backend-1', title: 'Stored copy', time: NOW - 5 }, { id: 'backend-2', title: 'Second', time: NOW - 6 }]);
    const t = connected({ key: KEY, storage: s.storage });
    expect(t.center.add({ id: 'backend-1', title: 'Live copy', time: NOW - 5 }).status).toBe('created');
    await flush();
    expect(t.ids()).toEqual(['backend-1', 'backend-2']);
    expect(t.entry('backend-1')!.content.title).toBe('Live copy');
    expect(t.reports()).toEqual([]);
    expect(t.center.add({ id: 'backend-2', title: 'Again', time: NOW })).toEqual({ status: 'rejected', reason: 'id-conflict' });
    expect(t.center.getSnapshot().entries).toHaveLength(2);
  });

  it('brings an id the controller gave back as it was, or under a new one when a live notification has it', async () => {
    const s = spyStorage();
    const t = connected({ key: KEY, storage: s.storage });
    // The controller gives the same ids after a reload: the live toast has the first one.
    const live = t.show({ title: 'Live', description: described });
    const [identity] = live.id.split(':');
    const free = `${identity}:notification-9`;
    s.put([{ id: live.id, title: 'Stored with the same id', time: NOW - 10 }, { id: free, title: 'Stored with a free id', time: NOW - 20 }]);
    await flush();
    expect(t.center.getSnapshot().entries.map((entry) => entry.content.title)).toEqual(['Live', 'Stored with the same id', 'Stored with a free id']);
    const moved = t.center.getSnapshot().entries[1]!.handle.id;
    expect(moved).not.toBe(live.id);
    expect(moved).toMatch(/^cloudlet-\d+:notification-\d+$/);
    expect(t.entry(free)!.content.title).toBe('Stored with a free id');
    // The controller's next id skips the ones that came back.
    expect(t.show({ title: 'Next', description: described }).id).not.toBe(free);
  });
});

describe('a stored value that is not valid', () => {
  it.each([
    ['not JSON', '{"version":1,', 'Not JSON'],
    ['another shape', '[1,2,3]', 'Expected {"version":1,"entries":[…]}'],
    ['without entries', '{"version":1}', 'Expected {"version":1,"entries":[…]}'],
    ['another version', '{"version":2,"entries":[]}', 'Unsupported version 2'],
  ])('leaves the center empty and reports %s once, without throwing', async (_, text, problem) => {
    const s = spyStorage();
    s.values.set(KEY, text);
    const t = connected({ key: KEY, storage: s.storage });
    await flush();
    expect(t.ids()).toEqual([]);
    expect(t.diagnostics).toEqual([{ code: 'invalid-input', source: 'center.persist', message: `Stored notifications ignored: ${problem}` }]);
    // The next write replaces the value: the empty center removes it.
    expect(s.values.has(KEY)).toBe(false);
    t.center.add({ id: 'a', title: 'A', time: NOW });
    await flush();
    expect(s.stored()!.entries.map((entry) => entry.id)).toEqual(['a']);
  });

  it('skips entries that are not valid, with one diagnostic for all of them', async () => {
    const s = spyStorage();
    s.values.set(KEY, JSON.stringify({ version: 1, entries: [
      { id: 'good', time: NOW, kind: 'info', priority: 'normal', title: 'Good', rich: false, data: null, unseen: true },
      { id: 'loading', time: NOW, kind: 'loading', priority: 'normal', title: 'Spinner', rich: false, data: null, unseen: true },
      { id: 'untitled', time: NOW, kind: 'info', priority: 'normal', title: '', rich: false, data: null, unseen: true },
      { id: 'unsafe', time: NOW, kind: 'info', priority: 'normal', title: 'Link', rich: false, data: null, unseen: true,
        action: { kind: 'link', label: 'Go', href: 'javascript:alert(1)' } },
      { id: 'good', time: NOW, kind: 'info', priority: 'normal', title: 'Twice', rich: false, data: null, unseen: true },
      { id: 'no-time', kind: 'info', priority: 'normal', title: 'No time', rich: false, data: null, unseen: true },
      'text',
    ] }));
    const t = connected({ key: KEY, storage: s.storage });
    await flush();
    expect(t.ids()).toEqual(['good']);
    expect(t.diagnostics).toEqual([{ code: 'invalid-input', source: 'center.persist', message: '6 stored notifications skipped' }]);
  });

  it('reports a storage whose getItem throws once, goes on empty and leaves what is stored', async () => {
    const failure = new Error('Blocked');
    const s = spyStorage();
    s.put([{ id: 'stored', time: NOW - 100 }]);
    s.storage.getItem = vi.fn(() => { throw failure; });
    const t = connected({ key: KEY, storage: s.storage });
    await flush();
    expect(t.ids()).toEqual([]);
    expect(t.diagnostics).toMatchObject([{ code: 'callback-error', source: 'center.storage', error: failure }]);
    t.center.add({ id: 'a', title: 'A', time: NOW });
    await flush();
    expect(t.ids()).toEqual(['a']);
    expect(s.stored()!.entries.map((entry) => entry.id)).toEqual(['stored']);
  });
});

describe('writing around the reading', () => {
  it('writes nothing before the stored entries are back, then once with everything', async () => {
    const s = spyStorage();
    s.put([{ id: 'stored', time: NOW - 100 }]);
    const t = connected({ key: KEY, storage: s.storage });
    t.center.add({ id: 'early', title: 'Early', time: NOW - 1 });
    t.show({ title: 'Live', description: described });
    expect(s.calls).toEqual([]);
    await flush();
    expect(s.calls.map(([method]) => method)).toEqual(['getItem', 'setItem']);
    expect(s.stored()!.entries.map((entry) => entry.id)).toEqual([expect.any(String), 'early', 'stored']);
  });

  it('drops what is stored and keeps it only as removed when the center is cleared before the reading', async () => {
    const s = spyStorage();
    s.put([{ id: 'stored', time: NOW - 100 }]);
    const t = connected({ key: KEY, storage: s.storage });
    t.center.clear();
    await flush();
    expect(t.ids()).toEqual([]);
    expect(s.calls.map(([method]) => method)).toEqual(['getItem', 'setItem']);
    expect(s.stored()).toEqual({ version: 1, entries: [], removed: [{ uid: 'id:stored', time: NOW - 100 }] });
  });

  it('keeps what came after a clear before the reading', async () => {
    const s = spyStorage();
    s.put([{ id: 'stored', time: NOW - 100 }]);
    const t = connected({ key: KEY, storage: s.storage });
    t.center.add({ id: 'cleared', title: 'Cleared', time: NOW - 2 });
    t.port.clearAll();
    t.center.add({ id: 'after', title: 'After', time: NOW - 1 });
    await flush();
    expect(t.ids()).toEqual(['after']);
    expect(s.stored()!.entries.map((entry) => entry.id)).toEqual(['after']);
  });

  it('stops bringing back when revive clears the center', async () => {
    const s = spyStorage();
    s.put([{ id: 'a', time: NOW }, { id: 'b', time: NOW - 1 }]);
    let center: ReturnType<typeof createNotificationCenter> | undefined;
    const t = connected({ key: KEY, storage: s.storage, revive: () => { center!.clear(); return undefined; } });
    center = t.center as never;
    await flush();
    expect(t.ids()).toEqual([]);
    expect(s.stored()).toEqual({ version: 1, entries: [], removed: [{ uid: 'id:a', time: NOW }, { uid: 'id:b', time: NOW - 1 }] });
  });

  it('brings back and writes nothing after the controller is disposed', async () => {
    const s = spyStorage();
    s.put([{ id: 'stored', time: NOW - 100 }]);
    const text = s.values.get(KEY);
    const t = connected({ key: KEY, storage: s.storage });
    t.center.add({ id: 'early', title: 'Early', time: NOW });
    t.controller.dispose();
    await flush();
    expect(s.calls).toEqual([]);
    expect(s.values.get(KEY)).toBe(text);
  });

  it('does not bring back an entry cleared before the reload', async () => {
    const s = spyStorage();
    const before = connected({ key: KEY, storage: s.storage });
    before.center.add({ id: 'kept', title: 'Kept', time: NOW - 2 });
    before.center.add({ id: 'dismissed', title: 'Dismissed', time: NOW - 1 });
    await flush();
    before.center.open();
    expect(before.port.dismiss(before.entry('dismissed')!.handle, 'close-button')).toEqual({ status: 'applied' });
    await flush();

    const after = connected({ key: KEY, storage: s.storage });
    await flush();
    expect(after.ids()).toEqual(['kept']);

    after.center.clear();
    await flush();
    const again = connected({ key: KEY, storage: s.storage });
    await flush();
    expect(again.ids()).toEqual([]);
  });
});

describe('on the server', () => {
  it('reads nothing where there is no document', async () => {
    vi.stubGlobal('document', undefined);
    const s = spyStorage();
    s.put([{ id: 'stored', time: NOW }]);
    const t = connected({ key: KEY, storage: s.storage });
    await flush();
    expect(t.ids()).toEqual([]);
    expect(s.calls).toEqual([]);
  });
});
