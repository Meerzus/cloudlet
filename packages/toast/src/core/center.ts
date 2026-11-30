import type {
  NotificationCenterController, NotificationCenterEntry, NotificationCenterGroup, NotificationCenterOptions, NotificationCenterSnapshot,
  NotificationCenterStoredEntry,
} from '../contracts/center.js';
import type { ClearResult, MutationResult } from '../contracts/controller.js';
import type { ChangeSource, Diagnostic } from '../contracts/events.js';
import type { InputIssue, NotificationHandle, OperationAttemptToken } from '../contracts/identity.js';
import type { CenterCloseReason, CenterPort, FormDraft } from '../contracts/internal.js';
import type { AdmissionResult, CloseReason, NotificationContent, NotificationSpec } from '../contracts/notifications.js';
import type { CenterMemory, CenterReader, Delivery, GroupMemory, OperationBinding, RecordState } from './controller.js';
import { APPLIED, UNCHANGED, getControllerKernel, reject, type ControllerKernel } from './controller.js';
import { invokeAction, setFormValue } from './actions.js';
import { copyData, validateSpec } from './validation.js';
import {
  checkPersist, createStorageLink, decodeStored, encodeStored, givenByController, inPage, revivedSpec, storedEntry, storedSpec,
  type StorageRead,
} from './center-persist.js';

// The notification center's side of a controller. Only the `center` entry imports this module, so
// the root entry and the renderer chunk never carry it. The core keeps one slot for it (`center`
// on the kernel), reports each record it admits there and asks it whether a toast goes to the
// center; everything the center decides lives here: which records go to it, how long their toast
// stays, their wall-clock time and order, the unseen count and the snapshot. The core owns where a
// record lives (the Toaster's `records` or the center's `centerRecords`) and every close, because
// a record in the center is the same open record with the same handle. A controller without a
// center leaves the slot empty and runs no line of this module.
//
// While the center is open, the Toaster keeps only what does not go to the center: opening takes
// every live toast that goes to it, in one commit, and a new one is admitted straight into the
// center. Closing changes only the state.
//
// `add` admits a notification straight into the center with its own wall-clock time, open or not.
// The center keeps at most 100 records that have left the Toaster (live toasts count against the
// Toaster's capacity instead): one more closes the oldest by time, and an `add` that would itself
// be the oldest is refused. `clear` closes every record of the center and every live toast that
// goes to it.
//
// The center's own interface (the cards of `NotificationCenter`) acts through a port of its own,
// always as the person: the renderer bridge and the agent port never see a record in the center,
// and the Toaster's host lease stays the Toaster's.
//
// The snapshot also gathers its entries into groups: by the spec's `group`, or by the key the
// app's `groupBy` gives, asked once per new or changed entry. A group stands where its newest
// entry stands. Whether a group is expanded is the center's state by key, changed by the person
// through the port in a commit of its own; opening the center collapses every group in its commit,
// and a group that leaves or shrinks to one entry forgets it. The center reads its snapshot after
// every commit, so `groupBy` runs while the commit is delivered rather than in a renderer's read,
// and a group forgets it was expanded in the commit that shrank it.
//
// With `persist`, the center brings back the entries its storage holds, in a microtask after it
// connects (or when the promise of an asynchronous storage settles, keeping what it admitted
// meanwhile), and then writes its entries there after every commit that changed them, one write at
// a time
// (`center-persist.ts` holds the format, the reading and the writing). Each stored entry comes back
// the way `add` admits one, with its own time, its id and the system as the source, after the app's
// `revive` gave it what the storage could not keep. A live notification with the app's id wins over
// a stored one with that id; an id the controller gave comes back as it was unless a live
// notification has it, and then under a new one. Stored entries that were unseen are unseen again;
// the others arrive below everything the center has seen. Nothing is written until the reading is
// over, and then once, only if what the center holds differs from what was read. `clear()` before
// then drops what is read and removes the key; `dispose()` brings back and writes nothing. What the
// center writes is taken in the commit itself, so the commit of `dispose()`, which closes every
// record, writes nothing and the entries written last stay. Without `persist`, or where there is no
// `document`, no storage is ever touched.

const freeze = Object.freeze;
const EMPTY: readonly never[] = freeze([]);
const SERVER: NotificationCenterSnapshot<never> = freeze({ open: false, entries: EMPTY, groups: EMPTY, unseen: 0 });
/** Time on screen of a toast that goes to the center, when its spec gives none. */
const TOAST_DURATION = 8000;
/** Records the center keeps once they have left the Toaster. */
const CAPACITY = 100;

/** When a record reached the center: its wall-clock time and its place in arrival order. */
interface Arrival {
  readonly time: number;
  readonly order: number;
}

/** An entry of the snapshot with the spec's own group, and when it arrived. */
interface Row {
  readonly entry: NotificationCenterEntry<unknown>;
  readonly arrival: Arrival;
}

// One center per kernel, so a second call on the same controller returns the first center.
const centers = new WeakMap<ControllerKernel<unknown>, NotificationCenterController<unknown>>();
// Opening, closing and clearing with a named source, and the port of the center's own interface.
interface Inner {
  readonly setOpen: (open: boolean, source: ChangeSource) => MutationResult;
  readonly clear: (reason: CloseReason, source: ChangeSource) => ClearResult;
  readonly port: CenterPort;
}
const inners = new WeakMap<object, Inner>();
const innerOf = (center: NotificationCenterController<unknown>) => {
  const inner = inners.get(center);
  if (!inner) throw new TypeError('Notification center was not created by this Cloudlet package instance');
  return inner;
};

/**
 * Checks a spec for `add`: the Toaster's rules for a spec, a `time` that is a finite number, and no
 * `dedupeKey` or `center`. Returns the spec without `time` for the core.
 */
function check(value: unknown): { readonly issues: readonly InputIssue[]; readonly spec: unknown; readonly time: number | undefined } {
  const time = value !== null && typeof value === 'object' ? Object.getOwnPropertyDescriptor(value, 'time') : undefined;
  let spec = value;
  const extra: InputIssue[] = [];
  if (time) {
    // The copy keeps every other property as it is, accessors too, for the spec's own check.
    const rest = Object.create(Object.getPrototypeOf(value)) as object;
    for (const key of Reflect.ownKeys(value as object)) {
      if (key !== 'time') Object.defineProperty(rest, key, Object.getOwnPropertyDescriptor(value, key)!);
    }
    spec = rest;
    if (!('value' in time)) extra.push(freeze({ path: 'time', message: 'Expected a data property' }));
    else if (time.value === undefined) extra.push(freeze({ path: 'time', message: 'Omit optional fields instead of passing undefined' }));
    else if (typeof time.value !== 'number' || !Number.isFinite(time.value)) extra.push(freeze({ path: 'time', message: 'Expected a finite number' }));
  }
  const issues = [...validateSpec(spec)];
  if (spec !== null && typeof spec === 'object') {
    for (const key of ['dedupeKey', 'center']) {
      if (Object.hasOwn(spec, key)) issues.push(freeze({ path: key, message: 'Field is not allowed for the notification center' }));
    }
  }
  issues.push(...extra);
  return { issues: freeze(issues), spec, time: extra.length || !time ? undefined : time.value as number };
}

/** The center's rule: the spec's flag, else a description, an action or an operation. */
const rule = (flag: boolean | undefined, content: Pick<NotificationContent<unknown>, 'description' | 'action'>, operation: boolean) =>
  flag ?? (!!content.description || !!content.action || operation);
const goesToCenter = (record: RecordState<unknown>) => rule(record.center, record.content, record.operation !== null);

/**
 * Opens or closes a center on behalf of `source` (the person, for the center's own interface).
 * The public `open()` and `close()` act for the app.
 */
export function setCenterOpen(center: NotificationCenterController<unknown>, open: boolean, source: ChangeSource): MutationResult {
  return innerOf(center).setOpen(open, source);
}

/**
 * Clears a center with a named reason and source (a close button, a swipe or the clear button of
 * the center's own interface). The public `clear()` closes with `clear` for the app.
 */
export function clearCenter(center: NotificationCenterController<unknown>, reason: CloseReason, source: ChangeSource): ClearResult {
  return innerOf(center).clear(reason, source);
}

/**
 * The port of a center's own interface: its cards' actions, forms, operations and clearing, and
 * opening and closing, all as the person. Throws a TypeError for a center this package instance
 * did not create.
 */
export function getCenterPort(center: NotificationCenterController<unknown>): CenterPort {
  return innerOf(center).port;
}

/** Diagnostic codes the center's interface may report, as the renderer may. */
const REPORTABLE: readonly Diagnostic['code'][] = ['invalid-input', 'second-host', 'stale-host', 'mapper-error', 'callback-error',
  'listener-error', 'cancellation-error', 'slot-error', 'formatter-error', 'invalid-container'];

/** Checks a center's settings as the controller's options are checked: a TypeError naming each field. */
function settings<Slot>(value: unknown): NotificationCenterOptions<Slot> {
  if (value === undefined) return {};
  if (value === null || typeof value !== 'object' || (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)) {
    throw new TypeError('options: Expected a plain object');
  }
  const issues: string[] = [];
  for (const key of Reflect.ownKeys(value)) if (key !== 'groupBy' && key !== 'persist') issues.push(`${String(key)}: Unknown field`);
  const { groupBy, persist } = value as { readonly groupBy?: unknown; readonly persist?: unknown };
  if (groupBy !== undefined && typeof groupBy !== 'function') issues.push('groupBy: Expected a function');
  const stored = persist === undefined ? undefined : checkPersist(persist);
  if (stored) issues.push(...stored.issues);
  if (issues.length) throw new TypeError(issues.join('; '));
  return {
    ...(groupBy === undefined ? {} : { groupBy: groupBy as NonNullable<NotificationCenterOptions<Slot>['groupBy']> }),
    ...(stored?.persist ? { persist: stored.persist as NonNullable<NotificationCenterOptions<Slot>['persist']> } : {}),
  };
}

/**
 * Throws a TypeError for a controller this package instance did not create, or for settings that
 * are not valid. A second call on the same controller returns the first center with its settings.
 */
export function createNotificationCenter<Slot>(controller: object, options?: unknown): NotificationCenterController<Slot> {
  const k = getControllerKernel<Slot>(controller);
  const { groupBy, persist } = settings<Slot>(options);
  const existing = centers.get(k as ControllerKernel<unknown>);
  if (existing) return existing as NotificationCenterController<Slot>;

  const arrivals = new WeakMap<RecordState<Slot>, Arrival>();
  const entries = new WeakMap<RecordState<Slot>, NotificationCenterEntry<Slot>>();
  let arrived = 0;
  // Arrivals after this one are unseen; opening the center moves it, and so does each arrival
  // while it is open.
  let seen = 0;
  let open = false;
  let source: unknown;
  let snapshot: NotificationCenterSnapshot<Slot> = SERVER;
  // The entries of the last snapshot as the center made them, before `groupBy`, with their arrival.
  let rows: readonly Row[] = EMPTY;
  // The time of the record `add` is admitting; any other record takes the time it is admitted. The
  // record's admission takes it, so a listener that shows a toast while the add commits does not.
  let stamp: number | undefined;
  // The place in arrival order of a stored entry coming back as seen: below every arrival, so it
  // never counts as unseen. A stored entry coming back unseen arrives as any record does.
  let returning: number | undefined;
  // Stops the bringing back of stored entries that has not finished; `clear()` calls it.
  let dropStored = () => {};

  const takes = (record: RecordState<Slot>) => arrivals.has(record) && goesToCenter(record as RecordState<unknown>);
  k.center = freeze({
    admitted(record: RecordState<Slot>) {
      arrivals.set(record, { time: stamp ?? Date.now(), order: returning ?? ++arrived });
      stamp = undefined;
      returning = undefined;
      if (open) seen = arrived;
    },
    receives: (spec: NotificationSpec<Slot>, operation: boolean) => open && rule(spec.center, spec, operation),
    // Records admitted before the center connected never reach it.
    takes,
    duration: TOAST_DURATION,
    excess: () => k.centerRecords.size > CAPACITY ? oldest() : null,
    // Called only after this function has returned, so every name below is in place by then.
    reader: freeze<CenterReader<Slot>>({
      get owner() { return center; },
      snapshot: () => getSnapshot(),
      forms: () => getForms(),
      unseen(handle) {
        const record = k.records.get(handle.id) ?? k.centerRecords.get(handle.id);
        const arrival = record && record.handle === handle ? arrivals.get(record) : undefined;
        return arrival !== undefined && arrival.order > seen;
      },
      mounted: () => panels > 0,
      memory: () => getMemory(),
      setOpen: (next, by) => setOpen(next, by),
      setExpanded: (key, value, by) => setExpanded(key, value, by),
      reveal: (handle, by) => reveal(handle, by),
      clear: (key, by) => key === null ? clear('clear', by) : clearGroup(key, 'clear', by),
    }),
  });
  // Panels of `NotificationCenter` mounted now; each one counts until it unmounts.
  let panels = 0;

  /** The center's oldest record by time; of two with the same time, the one that came first. */
  function oldest(): RecordState<Slot> | null {
    let found: RecordState<Slot> | null = null;
    let first: Arrival | undefined;
    for (const record of k.centerRecords.values()) {
      const arrival = arrivals.get(record)!;
      if (!first || arrival.time < first.time || (arrival.time === first.time && arrival.order < first.order)) {
        found = record;
        first = arrival;
      }
    }
    return found;
  }

  const entryOf = (record: RecordState<Slot>, arrival: Arrival, toast: boolean): NotificationCenterEntry<Slot> => {
    const operation = record.operation?.getSnapshot() ?? null;
    const group = record.group ?? null;
    const data = record.data ?? null;
    const previous = entries.get(record);
    if (previous && previous.data === data && previous.kind === record.kind && previous.content === record.content && previous.priority === record.priority
        && previous.occurrences === record.occurrences && previous.operation === operation && previous.action === record.action
        && previous.toast === toast) return previous;
    const entry = freeze({ handle: record.handle, kind: record.kind, content: record.content, priority: record.priority,
      occurrences: record.occurrences, operation, action: record.action, group, time: arrival.time, data, toast });
    entries.set(record, entry);
    return entry;
  };

  // The entry with the key `groupBy` gave, kept for as long as the entry it was asked about.
  const placed = new WeakMap<NotificationCenterEntry<Slot>, NotificationCenterEntry<Slot>>();
  let groupByFailed = false;
  const place = (entry: NotificationCenterEntry<Slot>): NotificationCenterEntry<Slot> => {
    if (!groupBy) return entry;
    const known = placed.get(entry);
    if (known) return known;
    let key: string | null;
    try {
      const value: unknown = groupBy(entry);
      key = typeof value === 'string' && value.trim().length > 0 ? value : null;
    } catch (error) {
      key = entry.group;
      // One report per center: its function never changes.
      if (!groupByFailed) {
        groupByFailed = true;
        k.failure('callback-error', 'center.groupBy', error, entry.handle);
      }
    }
    const result = key === entry.group ? entry : freeze({ ...entry, group: key });
    placed.set(entry, result);
    return result;
  };

  // Keys of the groups the person expanded; only groups of two entries or more stay in it.
  const expanded = new Set<string>();
  // Who opened the center last and who expanded or collapsed each group, for the agent adapter's
  // change records; nothing public carries it. A group that leaves while collapsed is forgotten.
  let openedBy: ChangeSource | null = null;
  const remembered = new Map<string, GroupMemory>();
  let memory: CenterMemory | undefined;
  const remember = (key: string, value: boolean, by: ChangeSource | null): void => {
    remembered.set(key, freeze({ expanded: value, by }));
    memory = undefined;
  };
  const getMemory = (): CenterMemory => memory ??= freeze({ open, openedBy, groups: new Map(remembered) });
  // The last snapshot's groups, so an unchanged group keeps its object.
  let keyed = new Map<string, NotificationCenterGroup<Slot>>();
  const singles = new WeakMap<NotificationCenterEntry<Slot>, NotificationCenterGroup<Slot>>();
  function gather(list: readonly NotificationCenterEntry<Slot>[]): NotificationCenterGroup<Slot>[] {
    const slots: NotificationCenterEntry<Slot>[][] = [];
    const byKey = new Map<string, NotificationCenterEntry<Slot>[]>();
    // The list is newest first, so a group takes the place of its first, newest entry.
    for (const entry of list) {
      let slot = entry.group === null ? undefined : byKey.get(entry.group);
      if (!slot) {
        slot = [];
        slots.push(slot);
        if (entry.group !== null) byKey.set(entry.group, slot);
      }
      slot.push(entry);
    }
    for (const key of expanded) {
      if ((byKey.get(key)?.length ?? 0) >= 2) continue;
      // A group that shrinks forgets by itself: nobody collapsed it.
      expanded.delete(key);
      remember(key, false, null);
    }
    for (const [key, value] of remembered) {
      if (!value.expanded && !byKey.has(key)) { remembered.delete(key); memory = undefined; }
    }
    const kept = new Map<string, NotificationCenterGroup<Slot>>();
    const groups = slots.map((members) => {
      const key = members[0]!.group;
      const open = key !== null && expanded.has(key);
      const previous = key === null ? singles.get(members[0]!) : keyed.get(key);
      const group = previous && previous.expanded === open && previous.entries.length === members.length
        && members.every((entry, index) => previous.entries[index] === entry)
        ? previous : freeze({ key, entries: freeze(members), expanded: open });
      if (key === null) singles.set(members[0]!, group);
      else kept.set(key, group);
      return group;
    });
    keyed = kept;
    return groups;
  }

  const getSnapshot = (): NotificationCenterSnapshot<Slot> => {
    // Records change only inside a commit, and every commit publishes a new renderer snapshot.
    const next = k.rendererSnapshot;
    if (next === source) return snapshot;
    source = next;
    const kept: { readonly entry: NotificationCenterEntry<Slot>; readonly own: NotificationCenterEntry<Slot>; readonly arrival: Arrival }[] = [];
    for (const record of k.records.values()) {
      const arrival = arrivals.get(record);
      if (!arrival || !goesToCenter(record as RecordState<unknown>)) continue;
      const own = entryOf(record, arrival, true);
      kept.push({ entry: place(own), own, arrival });
    }
    // A record that has left the Toaster stays in the center whatever its content says now.
    for (const record of k.centerRecords.values()) {
      const arrival = arrivals.get(record)!;
      const own = entryOf(record, arrival, false);
      kept.push({ entry: place(own), own, arrival });
    }
    kept.sort((a, b) => b.arrival.time - a.arrival.time || b.arrival.order - a.arrival.order);
    const unseen = kept.filter(({ arrival }) => arrival.order > seen).length;
    const list = kept.map(({ entry }) => entry);
    const groups = gather(list);
    // An unchanged list keeps its array when only a group changed, and the other way round.
    const sameEntries = snapshot.entries.length === list.length && list.every((entry, index) => snapshot.entries[index] === entry);
    const sameGroups = snapshot.groups.length === groups.length && groups.every((group, index) => snapshot.groups[index] === group);
    if (snapshot.open !== open || snapshot.unseen !== unseen || !sameEntries || !sameGroups) {
      snapshot = freeze({ open, entries: sameEntries ? snapshot.entries : freeze(list),
        groups: sameGroups ? snapshot.groups : freeze(groups), unseen });
      if (!sameEntries) rows = kept.map(({ own, arrival }) => ({ entry: own as NotificationCenterEntry<unknown>, arrival }));
    }
    return snapshot;
  };

  function setOpen(next: boolean, by: ChangeSource): MutationResult {
    if (k.disposed) return reject('disposed');
    if (open === next) return UNCHANGED;
    return k.mutate((deliveries) => {
      if (next) { opening(by, deliveries); return; }
      open = false;
      openedBy = by;
      memory = undefined;
    });
  }

  /** Opens the center inside the caller's transaction, on behalf of `by`. */
  function opening(by: ChangeSource, deliveries: Delivery[]): void {
    open = true;
    openedBy = by;
    memory = undefined;
    seen = arrived;
    // Every group opens collapsed, by whoever opened the center; closing leaves them as they are
    // while the drawer leaves.
    for (const key of expanded) remember(key, false, by);
    expanded.clear();
    // Every live toast that goes to the center leaves the Toaster in this one commit, with its
    // form values, its action and its operation, whatever holds its time. The core moves the
    // Island, attention, an agent's request and focus off each, as when a toast's time runs out.
    for (const record of [...k.records.values()]) if (takes(record)) k.toCenter(record, by, deliveries);
  }

  /** Expands or collapses a group the snapshot shows with two entries or more, on behalf of `by`. */
  function setExpanded(key: string, value: boolean, by: ChangeSource): MutationResult {
    if (k.disposed) return reject('disposed');
    const group = getSnapshot().groups.find((item) => item.key === key);
    // A group that left or shrank to one entry is gone for whoever still shows it.
    if (!group || group.entries.length < 2) return reject('stale-handle');
    if (group.expanded === value) return UNCHANGED;
    return k.mutate(() => {
      if (value) expanded.add(key); else expanded.delete(key);
      remember(key, value, by);
    });
  }

  /**
   * Brings an entry in front of the person on behalf of `by`, in one commit: opens the center if
   * it is closed, and expands the entry's group if it has two entries or more. Never moves focus.
   */
  function reveal(handle: NotificationHandle, by: ChangeSource): MutationResult {
    if (k.disposed) return reject('disposed');
    const state = getSnapshot();
    const entry = state.entries.find((item) => item.handle === handle);
    if (!entry) return reject('stale-handle');
    const key = entry.group;
    const group = key === null ? undefined : state.groups.find((item) => item.key === key);
    // Opening collapses every group, so a group expanded in a closed center is expanded again.
    const expand = key !== null && group !== undefined && group.entries.length >= 2 && (!open || !group.expanded);
    if (open && !expand) return UNCHANGED;
    return k.mutate((deliveries) => {
      if (!open) opening(by, deliveries);
      if (!expand) return;
      expanded.add(key);
      remember(key, true, by);
    });
  }

  function add(input: unknown): AdmissionResult {
    if (k.disposed) return reject('disposed');
    const { issues, spec, time } = check(input);
    if (issues.length) {
      k.diagnostic({ code: 'invalid-input', source: 'center.add', message: 'Invalid notification specification' });
      return { ...reject('invalid-input'), issues };
    }
    return enter(spec as NotificationSpec<Slot>, time ?? Date.now(), 'app');
  }

  /** Admits a checked spec at `at`, as `add` does; `order` places a stored entry that comes back seen. */
  function enter(valid: NotificationSpec<Slot>, at: number, by: ChangeSource, order?: number): AdmissionResult {
    if (valid.id !== undefined && (k.records.has(valid.id) || k.centerRecords.has(valid.id))) return reject('id-conflict');
    // A full center takes a newer record in place of its oldest; one older than all it refuses.
    if (k.centerRecords.size >= CAPACITY && at < arrivals.get(oldest()!)!.time) return reject('capacity');
    stamp = at;
    returning = order;
    try { return k.admitToCenter(valid, by); } finally { stamp = undefined; returning = undefined; }
  }

  /** Closes what the center lists of the group with this key, live toasts that go to it included. */
  function clearGroup(key: string, reason: CloseReason, by: ChangeSource): ClearResult {
    if (k.disposed) return reject('disposed');
    const group = getSnapshot().groups.find((item) => item.key === key);
    const closing: RecordState<Slot>[] = [];
    for (const { handle } of group?.entries ?? []) {
      const record = k.centerRecords.get(handle.id) ?? k.records.get(handle.id);
      if (record?.handle === handle && listed(record)) closing.push(record);
    }
    if (closing.length) k.mutate((deliveries) => { for (const record of closing) k.remove(record, reason, deliveries, by); });
    return { status: 'cleared', count: closing.length };
  }

  function clear(reason: CloseReason, by: ChangeSource): ClearResult {
    if (k.disposed) return reject('disposed');
    dropStored();
    const closing = [...k.centerRecords.values(), ...[...k.records.values()].filter(takes)];
    if (closing.length) k.mutate((deliveries) => { for (const record of closing) k.remove(record, reason, deliveries, by); });
    return { status: 'cleared', count: closing.length };
  }

  const center = freeze<NotificationCenterController<Slot>>({
    getSnapshot,
    getServerSnapshot: () => SERVER,
    subscribe(listener) {
      if (typeof listener !== 'function') throw new TypeError('Listener must be a function');
      let notified = getSnapshot();
      return k.subscribe(() => {
        const next = getSnapshot();
        if (next === notified) return;
        notified = next;
        listener();
      });
    },
    open: () => setOpen(true, 'app'),
    close: () => setOpen(false, 'app'),
    add: (spec) => add(spec),
    clear: () => clear('clear', 'app'),
  });
  // The center's own interface. It reaches what the snapshot lists: a record that has left the
  // Toaster for the center, or a live toast that goes to it.
  const listed = (record: RecordState<Slot>) => k.centerRecords.get(record.handle.id) === record || takes(record);
  function withListed<Args extends unknown[], Result>(action: (record: RecordState<Slot>, ...args: Args) => Result) {
    return k.withRecord((record, ...args: Args) => listed(record) ? action(record, ...args) : reject('stale-handle'), true);
  }
  function withOperation<Args extends unknown[], Result>(action: (operation: OperationBinding, ...args: Args) => Result) {
    return withListed((record, expected: OperationAttemptToken, ...args: Args) => {
      const operation = record.operation;
      return !operation ? reject('no-operation') : operation.getSnapshot().token !== expected
        ? reject('stale-operation-token') : action(operation, ...args);
    });
  }

  // Drafts of the listed records' forms, rebuilt only after a commit (every commit publishes a new
  // renderer snapshot) and kept as the same array while none of them changes.
  const drafts = new WeakMap<RecordState<Slot>, FormDraft>();
  let forms: readonly FormDraft[] = EMPTY;
  let formsSource: unknown;
  const draftOf = (record: RecordState<Slot>): FormDraft | null => {
    const form = k.formOf(record);
    if (!form) return null;
    const previous = drafts.get(record);
    if (previous && previous.values === form.values && previous.errors === form.errors && previous.authors === form.authors) return previous;
    const draft = freeze({ handle: record.handle, values: form.values, errors: form.errors, authors: form.authors });
    drafts.set(record, draft);
    return draft;
  };
  const getForms = (): readonly FormDraft[] => {
    const next = k.rendererSnapshot;
    if (next === formsSource) return forms;
    formsSource = next;
    const kept: FormDraft[] = [];
    for (const { handle } of getSnapshot().entries) {
      const record = k.records.get(handle.id) ?? k.centerRecords.get(handle.id);
      const draft = record && draftOf(record);
      if (draft) kept.push(draft);
    }
    if (kept.length !== forms.length || kept.some((draft, index) => forms[index] !== draft)) forms = freeze(kept);
    return forms;
  };

  const port = freeze<CenterPort>({
    renderError: k.options.messages?.renderError ?? 'Content unavailable',
    subscribe(listener) {
      if (typeof listener !== 'function') throw new TypeError('Listener must be a function');
      let notified = getSnapshot();
      let drafted = getForms();
      return k.subscribe(() => {
        const next = getSnapshot();
        const nextForms = getForms();
        if (next === notified && nextForms === drafted) return;
        notified = next;
        drafted = nextForms;
        listener();
      });
    },
    forms: getForms,
    invokeAction: withListed((record) => {
      const result = invokeAction(k, record, 'user');
      // The attempt's token is for callers without a snapshot; the center reads it in its entry.
      return result.status === 'started' ? { status: 'started' as const } : result;
    }),
    setFormValue: withListed((record, name: string, value: string) => setFormValue(k, record, name, value)),
    retryOperation: withOperation((operation) => {
      const result = operation.retry('user');
      return result.status === 'started' ? { status: 'started' as const, token: result.attempt.token } : result;
    }),
    cancelOperation: withOperation((operation, reason?: unknown) => operation.cancel(reason, 'user')),
    dismiss: withListed((record, reason: CenterCloseReason) => {
      // The center's close reasons are a closed protocol, as the renderer's are.
      if (reason !== 'close-button' && reason !== 'swipe') return reject('invalid-input');
      k.close(record, reason, 'user');
      return APPLIED;
    }),
    setOpen: (next: boolean) => k.disposed ? reject('disposed') : typeof next !== 'boolean' ? reject('invalid-input') : setOpen(next, 'user'),
    setExpanded(key: string, value: boolean): MutationResult {
      if (k.disposed) return reject('disposed');
      if (typeof key !== 'string' || typeof value !== 'boolean') return reject('invalid-input');
      return setExpanded(key, value, 'user');
    },
    clearGroup(key: string): ClearResult {
      if (k.disposed) return reject('disposed');
      return typeof key === 'string' ? clearGroup(key, 'clear-button', 'user') : { status: 'cleared', count: 0 };
    },
    clearAll: () => clear('clear-button', 'user'),
    openedBy: () => openedBy,
    mountPanel() {
      // The mark changes only on the first panel and after the last one, each in a commit of its
      // own without events, so a reader of the core sees it as a change.
      if (++panels === 1 && !k.disposed) k.mutate(() => {});
      let held = true;
      return () => {
        if (!held) return;
        held = false;
        if (--panels === 0 && !k.disposed) k.mutate(() => {});
      };
    },
    reportDiagnostic(report: Diagnostic) {
      if (k.disposed) return reject('disposed');
      if (!report || typeof report.source !== 'string' || typeof report.message !== 'string' || !REPORTABLE.includes(report.code)) {
        return reject('invalid-input');
      }
      k.diagnostic(report);
      return APPLIED;
    },
  });

  centers.set(k as ControllerKernel<unknown>, center as NotificationCenterController<unknown>);
  inners.set(center, { setOpen, clear, port });
  // Read after every commit: `groupBy` runs and a shrunk group forgets it was expanded there.
  k.subscribe(() => { getSnapshot(); });
  /**
   * Brings back the entries of a stored document. Reports a document that is not one, entries left
   * out, and a `revive` that throws or gives what is not content, once each. `stopped` tells that
   * `clear()` or `dispose()` came in between, from `revive` or from a listener.
   */
  function bringBack(value: unknown, revive: ((stored: NotificationCenterStoredEntry) => unknown) | undefined, stopped: () => boolean): void {
    const decoded = decodeStored(value);
    if (decoded.problem !== undefined) {
      k.diagnostic({ code: 'invalid-input', source: 'center.persist', message: `Stored notifications ignored: ${decoded.problem}` });
      return;
    }
    let skipped = decoded.skipped;
    let threw = false;
    let invalid = false;
    const taken = (id: string) => k.records.has(id) || k.centerRecords.has(id);
    const coming: { readonly spec: NotificationSpec<Slot>; readonly time: number; readonly unseen: boolean; readonly id: string; readonly own: boolean }[] = [];
    for (const entry of decoded.entries) {
      if (stopped()) return;
      const own = !givenByController(entry.id);
      // A live notification with the app's id is the same notification: it wins.
      if (own && taken(entry.id)) continue;
      const stored = check(storedSpec(entry, true));
      if (stored.issues.length) {
        skipped += 1;
        continue;
      }
      let spec = stored.spec;
      if (revive) {
        const frozen = freeze({ ...entry, data: copyData(entry.data) });
        try {
          const result = revive(frozen);
          if (result === null) continue;
          if (result !== undefined) {
            const laid = revivedSpec(storedSpec(entry, true), result);
            const revived = laid && check(laid);
            if (revived && !revived.issues.length) spec = revived.spec;
            else if (!invalid) {
              invalid = true;
              k.diagnostic({ code: 'invalid-input', source: 'center.revive', message: 'Invalid revived notification content' });
            }
          }
        } catch (error) {
          if (!threw) {
            threw = true;
            k.failure('callback-error', 'center.revive', error);
          }
        }
      }
      coming.push({ spec: spec as NotificationSpec<Slot>, time: entry.time, unseen: entry.unseen, id: entry.id, own });
    }
    if (skipped) {
      k.diagnostic({ code: 'invalid-input', source: 'center.persist',
        message: `${skipped} stored ${skipped === 1 ? 'notification' : 'notifications'} skipped` });
    }
    // Newest first, as stored: only the newest the center can hold come back, oldest first.
    const kept = coming.slice(0, CAPACITY).reverse();
    // Entries that come back seen take places below every arrival, in their stored order.
    let below = -kept.filter((item) => !item.unseen).length;
    for (const item of kept) {
      if (stopped()) return;
      const order = item.unseen ? undefined : below++;
      let spec = item.spec;
      if (!item.own && taken(item.id)) {
        // The controller gave this id to a live notification: the stored one takes a new one.
        const copy: { -readonly [Key in keyof NotificationSpec<Slot>]?: NotificationSpec<Slot>[Key] } = { ...spec };
        delete copy.id;
        spec = copy as NotificationSpec<Slot>;
      }
      enter(spec, item.time, 'system', order);
    }
  }

  if (persist && inPage()) {
    // After `dispose()` nobody hears a diagnostic: a late promise of the storage reports nothing.
    const link = createStorageLink(persist.key, persist.storage, (error) => { if (!k.disposed) k.failure('callback-error', 'center.storage', error); });
    let reading = true;
    let dropped = false;
    dropStored = () => { if (reading) dropped = true; };
    // What is stored changes with the entries, or with the unseen count: seen only moves forward,
    // so an entry stops being unseen exactly when the count drops.
    let written = snapshot;
    const store = () => {
      written = getSnapshot();
      const taken = rows;
      const last = seen;
      link.schedule(() => encodeStored(taken.flatMap(({ entry, arrival }) => storedEntry(entry, arrival.order > last) ?? [])));
    };
    k.subscribe(() => {
      const next = getSnapshot();
      if (reading || k.disposed || (next.entries === written.entries && next.unseen === written.unseen)) return;
      store();
    });
    // The reading is over: what was read comes back unless `clear()` came first, then the center
    // writes once. After `dispose()` a late answer of the storage does nothing.
    const done = (read: StorageRead) => {
      if (k.disposed) return;
      if (!dropped && read && read.value !== null) bringBack(read.value, persist.revive, () => dropped || k.disposed);
      reading = false;
      dropStored = () => {};
      if (!k.disposed) store();
    };
    // Never inside this call or a render: the first snapshot a page reads is the empty one. A
    // storage that answers at once brings its entries back in this microtask; one that answers with
    // a promise, when it settles, and whatever the center admitted meanwhile stays.
    void Promise.resolve().then(() => {
      if (k.disposed) return;
      if (dropped) done(undefined);
      else link.read(done);
    });
  }
  return center;
}