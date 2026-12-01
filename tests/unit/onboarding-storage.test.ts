import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_REMIND,
  checklistProgress,
  completedAtOf,
  isChecklistFinished,
  markChecklistFinished,
  markTaskDone,
  parseChecklistRecord,
  readChecklistRecord,
  withDone,
  withExpanded,
  withoutChecklistOutcome,
  writeChecklistRecord,
  isFinished,
  isRemindDue,
  localStore,
  markDismissed,
  markFinished,
  markShown,
  nextShowAt,
  parseDuration,
  parseRecord,
  readRecord,
  remindEndsAt,
  resolveRemind,
  watchRecord,
  writeRecord,
  type OnboardingChecklistRecord,
  type OnboardingRecord,
  type RecordStore,
} from '@/components/ui/onboarding/storage';

function memoryStore(initial: Record<string, string> = {}): RecordStore & { data: Record<string, string> } {
  const data = { ...initial };
  return {
    data,
    getItem: (key) => data[key] ?? null,
    setItem: (key, value) => {
      data[key] = value;
    },
  };
}

const failing: RecordStore = {
  getItem: () => {
    throw new Error('SecurityError');
  },
  setItem: () => {
    throw new Error('QuotaExceededError');
  },
};

describe('onboarding storage', () => {
  it('reads a shown record and a finished one', () => {
    expect(parseRecord('{"version":1,"firstShownAt":1000}')).toEqual({ version: 1, firstShownAt: 1000 });
    expect(parseRecord('{"version":1,"firstShownAt":1000,"outcome":"skipped","finishedAt":2000}')).toEqual({
      version: 1,
      firstShownAt: 1000,
      outcome: 'skipped',
      finishedAt: 2000,
    });
  });

  it('reads nothing, broken JSON and unknown shapes as no record', () => {
    for (const raw of [
      null,
      '',
      'not json',
      'null',
      '"text"',
      '42',
      '[]',
      '{}',
      '{"version":2,"firstShownAt":1000}',
      '{"version":"1","firstShownAt":1000}',
      '{"version":1}',
      '{"version":1,"firstShownAt":-5}',
      '{"version":1,"firstShownAt":"1000"}',
      '{"version":1,"firstShownAt":1000,"outcome":"later","finishedAt":2000}',
      '{"version":1,"firstShownAt":1000,"outcome":"completed"}',
      '{"version":1,"firstShownAt":1000,"finishedAt":2000}',
    ]) {
      expect(parseRecord(raw), String(raw)).toBeNull();
    }
  });

  it('writes and reads back through a store', () => {
    const store = memoryStore();
    expect(readRecord(store, 'tour')).toBeNull();
    expect(writeRecord(store, 'tour', markShown(null, 1000))).toBe(true);
    expect(JSON.parse(store.data.tour ?? '')).toEqual({ version: 1, firstShownAt: 1000, lastShownAt: 1000 });
    expect(readRecord(store, 'tour')).toEqual({ version: 1, firstShownAt: 1000, lastShownAt: 1000 });
    writeRecord(store, 'tour', markFinished(readRecord(store, 'tour'), 'completed', 5000));
    expect(JSON.parse(store.data.tour ?? '')).toEqual({
      version: 1,
      firstShownAt: 1000,
      lastShownAt: 1000,
      outcome: 'completed',
      finishedAt: 5000,
      completedAt: 5000,
    });
  });

  it('keeps the first show and takes the latest outcome', () => {
    const shown = markShown(null, 1000);
    expect(markShown(shown, 9000)).toEqual({ version: 1, firstShownAt: 1000, lastShownAt: 9000 });
    const skipped = markFinished(shown, 'skipped', 2000);
    expect(markShown(skipped, 9000)).toEqual({ ...skipped, lastShownAt: 9000 });
    expect(markFinished(skipped, 'completed', 3000)).toEqual({
      version: 1,
      firstShownAt: 1000,
      lastShownAt: 1000,
      outcome: 'completed',
      finishedAt: 3000,
      completedAt: 3000,
    });
    // Never recorded as shown (a broken record, a store that failed at the show): the finish counts as the first show.
    expect(markFinished(null, 'skipped', 4000)).toEqual({ version: 1, firstShownAt: 4000, outcome: 'skipped', finishedAt: 4000 });
  });

  it('counts only a completed or skipped record as finished', () => {
    expect(isFinished(null)).toBe(false);
    expect(isFinished(markShown(null, 1))).toBe(false);
    expect(isFinished(markFinished(null, 'completed', 1))).toBe(true);
    expect(isFinished(markFinished(null, 'skipped', 1))).toBe(true);
  });

  it('overwrites a broken record with the next outcome', () => {
    const store = memoryStore({ tour: '{"version":7}' });
    const record = readRecord(store, 'tour');
    expect(record).toBeNull();
    writeRecord(store, 'tour', markFinished(record, 'skipped', 1234));
    expect(readRecord(store, 'tour')).toEqual({ version: 1, firstShownAt: 1234, outcome: 'skipped', finishedAt: 1234 });
  });

  it('stays silent without a store or when it throws', () => {
    expect(readRecord(null, 'tour')).toBeNull();
    expect(writeRecord(null, 'tour', markShown(null, 1))).toBe(false);
    expect(readRecord(failing, 'tour')).toBeNull();
    expect(writeRecord(failing, 'tour', markShown(null, 1))).toBe(false);
  });

  it('tells a watcher of the key about each write in this tab and in another; nothing on the server', () => {
    // The unit project runs in node: no window, so watching does nothing and writing sends nothing.
    const store = memoryStore();
    const off = watchRecord('tour', () => { throw new Error('no window, no call'); });
    off();
    expect(writeRecord(store, 'tour', markShown(null, 1))).toBe(true);
    const target = new EventTarget();
    vi.stubGlobal('window', target);
    try {
      const heard = vi.fn();
      const stop = watchRecord('tour', heard);
      writeRecord(store, 'tour', markShown(null, 2));
      writeRecord(store, 'other', markShown(null, 2));
      expect(writeRecord(failing, 'tour', markShown(null, 2))).toBe(false);
      expect(heard).toHaveBeenCalledTimes(1);
      // Another tab: a storage event for the key, or for a cleared storage.
      for (const key of ['tour', 'other', null]) target.dispatchEvent(Object.assign(new Event('storage'), { key }));
      expect(heard).toHaveBeenCalledTimes(3);
      stop();
      writeRecord(store, 'tour', markShown(null, 3));
      expect(heard).toHaveBeenCalledTimes(3);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('finds no localStorage on the server or where reaching it throws', () => {
    // The unit project runs in node: no window.
    expect(localStore()).toBeNull();
    vi.stubGlobal('window', {
      get localStorage(): Storage {
        throw new Error('SecurityError');
      },
    });
    try {
      expect(localStore()).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

const H = 3_600_000;
const D = 24 * H;

describe('onboarding durations', () => {
  it('reads every unit, whole and fractional numbers, and plain ms', () => {
    expect(parseDuration('90s')).toBe(90_000);
    expect(parseDuration('30m')).toBe(30 * 60_000);
    expect(parseDuration('6h')).toBe(6 * H);
    expect(parseDuration('7d')).toBe(7 * D);
    expect(parseDuration('2w')).toBe(14 * D);
    expect(parseDuration('1.5d')).toBe(36 * H);
    expect(parseDuration('.5h')).toBe(30 * 60_000);
    expect(parseDuration('0.0005s')).toBe(1);
    expect(parseDuration(1500)).toBe(1500);
    expect(parseDuration(1.4)).toBe(1);
  });

  it('reads zero, negatives, broken strings and other types as null', () => {
    for (const value of [
      0,
      -1,
      0.4,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      '0h',
      '0.0001s',
      '-6h',
      '6',
      'h',
      '6 h',
      ' 6h',
      '6H',
      '6hr',
      '6h30m',
      '1e3s',
      '1.d',
      '',
      '1y',
      null,
      undefined,
      {},
      ['6h'],
    ]) {
      expect(parseDuration(value), String(value)).toBeNull();
    }
  });

  it('fills the defaults and names the fields it could not read', () => {
    expect(DEFAULT_REMIND).toEqual({ every: 6 * H, for: 7 * D });
    expect(resolveRemind({})).toEqual({ every: 6 * H, for: 7 * D, invalid: [] });
    expect(resolveRemind({ every: '1h', for: 1000 })).toEqual({ every: H, for: 1000, invalid: [] });
    expect(resolveRemind({ every: '0h' as const, for: '3d' })).toEqual({ every: 6 * H, for: 3 * D, invalid: ['every'] });
    // A value from untyped code: wrong at runtime, read as the default and reported.
    expect(resolveRemind({ every: -5, for: 'week' as never })).toEqual({ every: 6 * H, for: 7 * D, invalid: ['every', 'for'] });
  });
});

describe('onboarding reminder memory', () => {
  it('reads the new fields and is strict about their types', () => {
    const full = { version: 1, firstShownAt: 1, lastShownAt: 5, outcome: 'skipped', finishedAt: 6, completedAt: 3, dismissedAt: 4 };
    expect(parseRecord(JSON.stringify(full))).toEqual(full);
    expect(parseRecord('{"version":1,"firstShownAt":1,"dismissedAt":2}')).toEqual({ version: 1, firstShownAt: 1, dismissedAt: 2 });
    for (const field of ['lastShownAt', 'completedAt', 'dismissedAt']) {
      for (const bad of ['5', -1, null, true]) {
        expect(parseRecord(JSON.stringify({ ...full, [field]: bad })), `${field}: ${String(bad)}`).toBeNull();
      }
    }
  });

  it('reads a record written before the new fields and adds to it', () => {
    const old = parseRecord('{"version":1,"firstShownAt":1000,"outcome":"skipped","finishedAt":2000}');
    expect(old).toEqual({ version: 1, firstShownAt: 1000, outcome: 'skipped', finishedAt: 2000 });
    expect(markShown(old, 9000)).toEqual({ version: 1, firstShownAt: 1000, outcome: 'skipped', finishedAt: 2000, lastShownAt: 9000 });
    // A completed record of the old shape: its finish is the first completion, and a later skip keeps it.
    const completed = parseRecord('{"version":1,"firstShownAt":1000,"outcome":"completed","finishedAt":2000}');
    expect(completedAtOf(completed)).toBe(2000);
    expect(markFinished(completed, 'skipped', 3000)).toEqual({
      version: 1,
      firstShownAt: 1000,
      outcome: 'skipped',
      finishedAt: 3000,
      completedAt: 2000,
    });
  });

  it('sets the first completion once and keeps it, the last show and a dismissal through later finishes', () => {
    let record = markShown(null, 1000);
    record = markFinished(record, 'skipped', 1100);
    expect(completedAtOf(record)).toBeUndefined();
    expect(record).not.toHaveProperty('completedAt');
    record = markShown(record, 2000);
    record = markFinished(record, 'completed', 2100);
    expect(record.completedAt).toBe(2100);
    record = markDismissed(markShown(record, 3000), true, 3050);
    record = markFinished(record, 'skipped', 3100);
    expect(record).toEqual({ version: 1, firstShownAt: 1000, lastShownAt: 3000, outcome: 'skipped', finishedAt: 3100, completedAt: 2100, dismissedAt: 3050 });
    record = markFinished(record, 'completed', 4000);
    expect(record.completedAt).toBe(2100);
  });

  it('sets and clears a dismissal', () => {
    const shown = markShown(null, 1000);
    const dismissed = markDismissed(shown, true, 1500);
    expect(dismissed).toEqual({ version: 1, firstShownAt: 1000, lastShownAt: 1000, dismissedAt: 1500 });
    expect(markDismissed(dismissed, false, 1600)).toEqual(shown);
    expect(markDismissed(shown, false, 1600)).toEqual(shown);
    expect(markDismissed(null, true, 7)).toEqual({ version: 1, firstShownAt: 7, dismissedAt: 7 });
    expect(markDismissed(null, false, 7)).toEqual({ version: 1, firstShownAt: 7 });
  });
});

describe('onboarding reminder rule', () => {
  const schedule = resolveRemind({ every: '6h', for: '7d' });
  const T = 1_764_000_000_000;
  const shown = (first: number, last?: number): OnboardingRecord =>
    last === undefined ? { version: 1, firstShownAt: first } : { version: 1, firstShownAt: first, lastShownAt: last };

  it('is due with no record, and the term has not started', () => {
    expect(isRemindDue(null, schedule, T)).toBe(true);
    expect(nextShowAt(null, schedule, T)).toBe(T);
    expect(remindEndsAt(null, schedule)).toBeNull();
  });

  it('is due once every has passed since the last show', () => {
    const record = shown(T, T + D);
    expect(isRemindDue(record, schedule, T + D + 6 * H - 1)).toBe(false);
    expect(isRemindDue(record, schedule, T + D + 6 * H)).toBe(true);
    expect(nextShowAt(record, schedule, T + D)).toBe(T + D + 6 * H);
    expect(remindEndsAt(record, schedule)).toBe(T + 7 * D);
  });

  it('stops once for has passed since the first show', () => {
    const record = shown(T, T + 6 * D);
    expect(isRemindDue(record, schedule, T + 7 * D - 1)).toBe(true);
    expect(isRemindDue(record, schedule, T + 7 * D)).toBe(false);
    expect(nextShowAt(record, schedule, T + 7 * D)).toBeNull();
    // The next show would fall exactly at the end: there is none.
    const late = shown(T, T + 7 * D - 6 * H);
    expect(nextShowAt(late, schedule, T + 7 * D - 6 * H)).toBeNull();
    expect(isRemindDue(late, schedule, T + 7 * D - 1)).toBe(false);
    const almost = shown(T, T + 7 * D - 6 * H - 1);
    expect(nextShowAt(almost, schedule, T + 7 * D - 6 * H)).toBe(T + 7 * D - 1);
  });

  it('never comes back once dismissed, completed or not', () => {
    const dismissed = markDismissed(shown(T, T), true, T + 1);
    expect(isRemindDue(dismissed, schedule, T + D)).toBe(false);
    expect(nextShowAt(dismissed, schedule, T + D)).toBeNull();
    expect(remindEndsAt(dismissed, schedule)).toBe(T + 7 * D);
  });

  it('keeps coming back after a completion', () => {
    const completed = markFinished(shown(T, T), 'completed', T + 60_000);
    expect(isRemindDue(completed, schedule, T + 6 * H)).toBe(true);
  });

  it('counts from the finish, then the first show, in a record without the last show', () => {
    const finished: OnboardingRecord = { version: 1, firstShownAt: T, outcome: 'skipped', finishedAt: T + H };
    expect(nextShowAt(finished, schedule, T + H)).toBe(T + 7 * H);
    expect(isRemindDue(finished, schedule, T + 7 * H - 1)).toBe(false);
    expect(isRemindDue(finished, schedule, T + 7 * H)).toBe(true);
    expect(nextShowAt(shown(T), schedule, T)).toBe(T + 6 * H);
  });

  it('reports a due show as a time at or before now', () => {
    const record = shown(T, T);
    expect(nextShowAt(record, schedule, T + 2 * D)).toBe(T + 6 * H);
  });
});

describe('onboarding checklist memory', () => {
  const T = 1_764_000_000_000;

  it('reads an open record and a finished one, dropping repeated ids', () => {
    expect(parseChecklistRecord('{"version":1,"done":[]}')).toEqual({ version: 1, done: [] });
    expect(parseChecklistRecord('{"version":1,"done":["a","b","a"],"outcome":"dismissed","finishedAt":5}')).toEqual({
      version: 1,
      done: ['a', 'b'],
      outcome: 'dismissed',
      finishedAt: 5,
    });
  });

  it('keeps whether the person left the panel open, through every change of the record', () => {
    expect(parseChecklistRecord('{"version":1,"done":["a"],"expanded":true}')).toEqual({ version: 1, done: ['a'], expanded: true });
    expect(parseChecklistRecord('{"version":1,"done":[],"expanded":false,"outcome":"completed","finishedAt":5}')).toEqual({
      version: 1,
      done: [],
      expanded: false,
      outcome: 'completed',
      finishedAt: 5,
    });
    // A value of another kind is left out; what was done still reads.
    expect(parseChecklistRecord('{"version":1,"done":["a"],"expanded":"yes"}')).toEqual({ version: 1, done: ['a'] });
    const open = withExpanded(null, true);
    expect(open).toEqual({ version: 1, done: [], expanded: true });
    expect(withDone(open, ['a'])).toMatchObject({ expanded: true });
    expect(markTaskDone(open, 'a')).toMatchObject({ expanded: true });
    const finished = markChecklistFinished(open, 'completed', 5);
    expect(withoutChecklistOutcome(finished)).toEqual({ version: 1, done: [], expanded: true });
    expect(withExpanded(finished, false)).toMatchObject({ outcome: 'completed', expanded: false });
  });

  it('reads nothing, broken JSON, a tour record and other shapes as no record', () => {
    for (const raw of [
      null,
      '',
      'not json',
      'null',
      '[]',
      '{}',
      '{"version":2,"done":[]}',
      '{"version":1}',
      '{"version":1,"done":"a"}',
      '{"version":1,"done":[1]}',
      '{"version":1,"done":[],"outcome":"completed"}',
      '{"version":1,"done":[],"finishedAt":5}',
      '{"version":1,"done":[],"outcome":"skipped","finishedAt":5}',
      '{"version":1,"done":[],"outcome":"completed","finishedAt":-1}',
      // The tour's record under the same key.
      '{"version":1,"firstShownAt":1000,"outcome":"completed","finishedAt":2000}',
    ]) {
      expect(parseChecklistRecord(raw)).toBeNull();
    }
  });

  it('writes and reads back through a store; silent without one or when it throws', () => {
    const store = memoryStore({ tour: '{"version":1,"firstShownAt":1000}' });
    expect(readChecklistRecord(store, 'tour')).toBeNull();
    expect(readChecklistRecord(store, 'list')).toBeNull();
    const record = markTaskDone(null, 'project');
    expect(writeChecklistRecord(store, 'list', record)).toBe(true);
    expect(readChecklistRecord(store, 'list')).toEqual({ version: 1, done: ['project'] });
    expect(store.data.tour).toBe('{"version":1,"firstShownAt":1000}');
    expect(readChecklistRecord(null, 'list')).toBeNull();
    expect(writeChecklistRecord(null, 'list', record)).toBe(false);
    expect(readChecklistRecord(failing, 'list')).toBeNull();
    expect(writeChecklistRecord(failing, 'list', record)).toBe(false);
  });

  it('marks a task done once, keeps the order and the outcome', () => {
    const one = markTaskDone(null, 'a');
    const two = markTaskDone(one, 'b');
    expect(two.done).toEqual(['a', 'b']);
    expect(markTaskDone(two, 'a')).toBe(two);
    const finished = markChecklistFinished(two, 'dismissed', T);
    expect(markTaskDone(finished, 'c')).toEqual({ version: 1, done: ['a', 'b', 'c'], outcome: 'dismissed', finishedAt: T });
    expect(withDone(finished, ['c', 'c', 'a'])).toEqual({ version: 1, done: ['c', 'a'], outcome: 'dismissed', finishedAt: T });
    expect(withDone(null, [])).toEqual({ version: 1, done: [] });
  });

  it('records the outcome and its time; the last finish wins and what was done stays', () => {
    const open: OnboardingChecklistRecord = { version: 1, done: ['a'] };
    expect(isChecklistFinished(null)).toBe(false);
    expect(isChecklistFinished(open)).toBe(false);
    const completed = markChecklistFinished(open, 'completed', T);
    expect(completed).toEqual({ version: 1, done: ['a'], outcome: 'completed', finishedAt: T });
    expect(isChecklistFinished(completed)).toBe(true);
    expect(markChecklistFinished(completed, 'dismissed', T + 1)).toEqual({ version: 1, done: ['a'], outcome: 'dismissed', finishedAt: T + 1 });
    // A controlled list keeps only the outcome.
    expect(markChecklistFinished(null, 'dismissed', T)).toEqual({ version: 1, done: [], outcome: 'dismissed', finishedAt: T });
    expect(parseChecklistRecord(JSON.stringify(completed))).toEqual(completed);
  });

  it('counts by the current list: unknown ids do not count, new tasks are not done', () => {
    const tasks = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
    expect(checklistProgress(tasks, [])).toEqual({ done: [], total: 3, all: false });
    expect(checklistProgress(tasks, ['c', 'gone', 'a'])).toEqual({ done: ['a', 'c'], total: 3, all: false });
    expect(checklistProgress(tasks, ['b', 'c', 'a'])).toEqual({ done: ['a', 'b', 'c'], total: 3, all: true });
    // A task added to the list later is not done, and the old ids stay in the record.
    const record = withDone(null, ['a', 'b', 'c', 'gone']);
    expect(checklistProgress([...tasks, { id: 'd' }], record.done)).toEqual({ done: ['a', 'b', 'c'], total: 4, all: false });
    expect(record.done).toContain('gone');
    // A task taken out of the list: the rest can be all done.
    expect(checklistProgress([{ id: 'a' }, { id: 'b' }], ['a', 'b', 'c'])).toEqual({ done: ['a', 'b'], total: 2, all: true });
    expect(checklistProgress([], ['a'])).toEqual({ done: [], total: 0, all: false });
  });

  it('tells a watcher of the key about each checklist write, as with the tour record', () => {
    const store = memoryStore();
    const target = new EventTarget();
    vi.stubGlobal('window', target);
    try {
      const heard = vi.fn();
      const stop = watchRecord('list', heard);
      writeChecklistRecord(store, 'list', markTaskDone(null, 'a'));
      writeChecklistRecord(store, 'other', markTaskDone(null, 'a'));
      expect(writeChecklistRecord(failing, 'list', markTaskDone(null, 'b'))).toBe(false);
      expect(heard).toHaveBeenCalledTimes(1);
      target.dispatchEvent(Object.assign(new Event('storage'), { key: 'list' }));
      expect(heard).toHaveBeenCalledTimes(2);
      stop();
      writeChecklistRecord(store, 'list', markTaskDone(null, 'c'));
      expect(heard).toHaveBeenCalledTimes(2);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
