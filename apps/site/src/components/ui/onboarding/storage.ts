/**
 * The tour's memory under `storageKey`: one JSON record in localStorage,
 *
 * ```json
 * {
 *   "version": 1,
 *   "firstShownAt": 1764400000000,
 *   "lastShownAt": 1764421600000,
 *   "outcome": "skipped",
 *   "finishedAt": 1764421650000,
 *   "completedAt": 1764400090000,
 *   "dismissedAt": 1764421640000
 * }
 * ```
 *
 * Times are ms since the epoch. `firstShownAt` is written the first time the tour shows and
 * `lastShownAt` every time it shows; `outcome` and `finishedAt` when the person (or an agent)
 * finishes it, `completedAt` the first time it is completed, and `dismissedAt` while the person
 * has asked not to see it again. Only `version` and `firstShownAt` are always there: a record
 * written before the other fields existed reads as is. A record this version does not know reads
 * as no record and is overwritten next time. Without localStorage (server, private mode, blocked
 * access) every read is `null` and every write is a no-op.
 *
 * Reminders: with `remind` the tour shows again once `every` has passed since the last show, until
 * `for` has passed since the first show or the person dismisses it. Completing the tour does not
 * stop them.
 */

export type OnboardingOutcome = 'completed' | 'skipped';

export interface OnboardingRecord {
  readonly version: 1;
  /** When the tour first showed, in ms since the epoch. */
  readonly firstShownAt: number;
  /** When it last showed; absent in a record written before this field existed. */
  readonly lastShownAt?: number;
  /** How the tour last finished; absent until it has. */
  readonly outcome?: OnboardingOutcome;
  /** When it finished, in ms since the epoch; present with `outcome`. */
  readonly finishedAt?: number;
  /** When it was first completed; a later skip keeps it. */
  readonly completedAt?: number;
  /** When the person asked not to see it again; absent while they have not. */
  readonly dismissedAt?: number;
}

/** A length of time: ms, or a number and one unit — `'90s'`, `'30m'`, `'6h'`, `'1.5d'`, `'2w'`. */
export type OnboardingDuration = number | `${number}${'s' | 'm' | 'h' | 'd' | 'w'}`;

/** How often (`every`, default `'6h'`) and for how long from the first show (`for`, default `'7d'`) the tour comes back. */
export interface OnboardingRemind {
  readonly every?: OnboardingDuration;
  readonly for?: OnboardingDuration;
}

/** `OnboardingRemind` in ms, with the defaults filled in. */
export interface RemindSchedule {
  readonly every: number;
  readonly for: number;
}

/** The part of `Storage` the memory uses. */
export type RecordStore = Pick<Storage, 'getItem' | 'setItem'>;

const isTime = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0;

const UNIT_MS = { s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000, w: 604_800_000 } as const;
const DURATION = /^(\d+(?:\.\d+)?|\.\d+)([smhdw])$/;

/** `value` in ms, rounded to a whole ms; `null` for anything that is not a positive duration. */
export function parseDuration(value: unknown): number | null {
  let ms: number;
  if (typeof value === 'number') ms = value;
  else if (typeof value === 'string') {
    const match = DURATION.exec(value);
    if (!match) return null;
    ms = Number(match[1]) * UNIT_MS[match[2] as keyof typeof UNIT_MS];
  } else return null;
  if (!Number.isFinite(ms)) return null;
  ms = Math.round(ms);
  return ms > 0 ? ms : null;
}

export const DEFAULT_REMIND: RemindSchedule = { every: UNIT_MS.h * 6, for: UNIT_MS.d * 7 };

/**
 * `remind` in ms, with the default for every field that is missing or not a positive duration;
 * `invalid` names the fields that were given but could not be read, so the caller can warn.
 */
export function resolveRemind(remind: OnboardingRemind): RemindSchedule & { readonly invalid: readonly ('every' | 'for')[] } {
  const invalid: ('every' | 'for')[] = [];
  const pick = (field: 'every' | 'for'): number => {
    const given = remind[field];
    if (given === undefined) return DEFAULT_REMIND[field];
    const ms = parseDuration(given);
    if (ms !== null) return ms;
    invalid.push(field);
    return DEFAULT_REMIND[field];
  };
  return { every: pick('every'), for: pick('for'), invalid };
}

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
  const { version, firstShownAt, lastShownAt, outcome, finishedAt, completedAt, dismissedAt } = value as Record<string, unknown>;
  if (version !== 1 || !isTime(firstShownAt)) return null;
  const optional = { lastShownAt, completedAt, dismissedAt };
  for (const time of Object.values(optional)) if (time !== undefined && !isTime(time)) return null;
  let record: OnboardingRecord = { version: 1, firstShownAt };
  if (outcome !== undefined || finishedAt !== undefined) {
    if ((outcome !== 'completed' && outcome !== 'skipped') || !isTime(finishedAt)) return null;
    record = { ...record, outcome, finishedAt };
  }
  for (const [field, time] of Object.entries(optional)) if (time !== undefined) record = { ...record, [field]: time };
  return record;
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

/** The event a stored record sends on `window` in this tab; its `detail` is the key. */
const RECORD_EVENT = 'onboarding-record';

/** Stores `record` under `key` and tells `watchRecord` in this tab; `false` without a store or when writing throws (quota, private mode). */
export function writeRecord(store: RecordStore | null, key: string, record: OnboardingRecord): boolean {
  if (!store) return false;
  try {
    store.setItem(key, JSON.stringify(record));
  } catch {
    return false;
  }
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(RECORD_EVENT, { detail: key }));
  return true;
}

/**
 * Calls `listener` after the record under `key` was written: by `writeRecord` in this tab, or in
 * another tab (a `storage` event). Returns the unsubscribe; does nothing on the server.
 */
export function watchRecord(key: string, listener: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const own = (event: Event) => {
    if ((event as CustomEvent<unknown>).detail === key) listener();
  };
  const other = (event: StorageEvent) => {
    if (event.key === key || event.key === null) listener();
  };
  window.addEventListener(RECORD_EVENT, own);
  window.addEventListener('storage', other);
  return () => {
    window.removeEventListener(RECORD_EVENT, own);
    window.removeEventListener('storage', other);
  };
}

/** When the tour was first completed: `completedAt`, or `finishedAt` of a completed record written before that field existed. */
export function completedAtOf(record: OnboardingRecord | null): number | undefined {
  if (!record) return undefined;
  return record.completedAt ?? (record.outcome === 'completed' ? record.finishedAt : undefined);
}

/** The record once the tour has shown at `at`: the first show's time stays, the last show moves to `at`. */
export function markShown(record: OnboardingRecord | null, at: number): OnboardingRecord {
  return { ...(record ?? { version: 1, firstShownAt: at }), lastShownAt: at };
}

/**
 * The record once the tour has finished with `outcome` at `at`; a tour never recorded as shown
 * counts as shown now. The first completion's time, the last show and a dismissal stay.
 */
export function markFinished(record: OnboardingRecord | null, outcome: OnboardingOutcome, at: number): OnboardingRecord {
  const completedAt = completedAtOf(record) ?? (outcome === 'completed' ? at : undefined);
  return {
    ...(record ?? { version: 1, firstShownAt: at }),
    outcome,
    finishedAt: at,
    ...(completedAt === undefined ? {} : { completedAt }),
  };
}

/** The record once the person has asked (`dismissed`) or stopped asking not to see the tour again, at `at`. */
export function markDismissed(record: OnboardingRecord | null, dismissed: boolean, at: number): OnboardingRecord {
  const { dismissedAt: _, ...rest } = record ?? { version: 1 as const, firstShownAt: at };
  return dismissed ? { ...rest, dismissedAt: at } : rest;
}

/** Whether a tour that opens on its own (`defaultOpen`) should stay closed: it has been completed or skipped. */
export function isFinished(record: OnboardingRecord | null): boolean {
  return record?.outcome !== undefined;
}

/** When the reminders stop: `for` after the first show; `null` before the tour has ever shown. */
export function remindEndsAt(record: OnboardingRecord | null, schedule: RemindSchedule): number | null {
  return record ? record.firstShownAt + schedule.for : null;
}

/**
 * When the tour may show next under `schedule`, as seen at `now`: `now` when it has never shown,
 * otherwise `every` after the last show — a time at or before `now` means it is due. `null` when
 * it will not show again on its own: dismissed, or the next show would fall at or past the end.
 */
export function nextShowAt(record: OnboardingRecord | null, schedule: RemindSchedule, now: number): number | null {
  if (!record) return now;
  if (record.dismissedAt !== undefined) return null;
  const end = record.firstShownAt + schedule.for;
  if (now >= end) return null;
  const next = (record.lastShownAt ?? record.finishedAt ?? record.firstShownAt) + schedule.every;
  return next < end ? next : null;
}

/** Whether a tour with reminders should open on its own at `now`. */
export function isRemindDue(record: OnboardingRecord | null, schedule: RemindSchedule, now: number): boolean {
  const next = nextShowAt(record, schedule, now);
  return next !== null && next <= now;
}
