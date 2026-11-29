/**
 * The tour's memory under `storageKey`: one JSON record in localStorage,
 * `{ "version": 1, "firstShownAt": <ms>, "outcome": "completed" | "skipped", "finishedAt": <ms> }`.
 * `firstShownAt` is written the first time the tour shows; `outcome` and `finishedAt` when the
 * person (or an agent) finishes it. A record this version does not know reads as no record and is
 * overwritten next time. Without localStorage (server, private mode, blocked access) every read is
 * `null` and every write is a no-op.
 */

export type OnboardingOutcome = 'completed' | 'skipped';

export interface OnboardingRecord {
  readonly version: 1;
  /** When the tour first showed, in ms since the epoch. */
  readonly firstShownAt: number;
  /** How the tour last finished; absent until it has. */
  readonly outcome?: OnboardingOutcome;
  /** When it finished, in ms since the epoch; present with `outcome`. */
  readonly finishedAt?: number;
}

/** The part of `Storage` the memory uses. */
export type RecordStore = Pick<Storage, 'getItem' | 'setItem'>;

const isTime = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0;

/** The record in `raw`, or `null` for nothing, broken JSON or a shape this version does not know. */
export function parseRecord(raw: string | null): OnboardingRecord | null {
  if (raw === null) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null) return null;
  const { version, firstShownAt, outcome, finishedAt } = value as Record<string, unknown>;
  if (version !== 1 || !isTime(firstShownAt)) return null;
  if (outcome === undefined && finishedAt === undefined) return { version: 1, firstShownAt };
  if ((outcome !== 'completed' && outcome !== 'skipped') || !isTime(finishedAt)) return null;
  return { version: 1, firstShownAt, outcome, finishedAt };
}

/** localStorage, or `null` on the server and where reaching it throws (a sandboxed frame, blocked site data). */
export function localStore(): RecordStore | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage ?? null;
  } catch {
    return null;
  }
}

/** The record under `key`; `null` without a store, without a record, for one it cannot read or when reading throws. */
export function readRecord(store: RecordStore | null, key: string): OnboardingRecord | null {
  if (!store) return null;
  try {
    return parseRecord(store.getItem(key));
  } catch {
    return null;
  }
}

/** Stores `record` under `key`; `false` without a store or when writing throws (quota, private mode). */
export function writeRecord(store: RecordStore | null, key: string, record: OnboardingRecord): boolean {
  if (!store) return false;
  try {
    store.setItem(key, JSON.stringify(record));
    return true;
  } catch {
    return false;
  }
}

/** The record once the tour has shown at `at`: the first show's time stays. */
export function markShown(record: OnboardingRecord | null, at: number): OnboardingRecord {
  return record ?? { version: 1, firstShownAt: at };
}

/** The record once the tour has finished with `outcome` at `at`; a tour never recorded as shown counts as shown now. */
export function markFinished(record: OnboardingRecord | null, outcome: OnboardingOutcome, at: number): OnboardingRecord {
  return { version: 1, firstShownAt: record?.firstShownAt ?? at, outcome, finishedAt: at };
}

/** Whether a tour that opens on its own (`defaultOpen`) should stay closed: it has been completed or skipped. */
export function isFinished(record: OnboardingRecord | null): boolean {
  return record?.outcome !== undefined;
}
