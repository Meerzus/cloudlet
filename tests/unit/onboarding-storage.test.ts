import { describe, expect, it, vi } from 'vitest';
import {
  isFinished,
  localStore,
  markFinished,
  markShown,
  parseRecord,
  readRecord,
  writeRecord,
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
    expect(JSON.parse(store.data.tour ?? '')).toEqual({ version: 1, firstShownAt: 1000 });
    expect(readRecord(store, 'tour')).toEqual({ version: 1, firstShownAt: 1000 });
    writeRecord(store, 'tour', markFinished(readRecord(store, 'tour'), 'completed', 5000));
    expect(JSON.parse(store.data.tour ?? '')).toEqual({ version: 1, firstShownAt: 1000, outcome: 'completed', finishedAt: 5000 });
  });

  it('keeps the first show and takes the latest outcome', () => {
    const shown = markShown(null, 1000);
    expect(markShown(shown, 9000)).toBe(shown);
    const skipped = markFinished(shown, 'skipped', 2000);
    expect(markShown(skipped, 9000)).toBe(skipped);
    expect(markFinished(skipped, 'completed', 3000)).toEqual({ version: 1, firstShownAt: 1000, outcome: 'completed', finishedAt: 3000 });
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
