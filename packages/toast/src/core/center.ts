import type { NotificationCenterController, NotificationCenterEntry, NotificationCenterSnapshot } from '../contracts/center.js';
import type { MutationResult } from '../contracts/controller.js';
import type { ChangeSource } from '../contracts/events.js';
import type { NotificationContent, NotificationSpec } from '../contracts/notifications.js';
import type { RecordState } from './controller.js';
import { UNCHANGED, getControllerKernel, reject, type ControllerKernel } from './controller.js';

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

const freeze = Object.freeze;
const EMPTY: readonly never[] = freeze([]);
const SERVER: NotificationCenterSnapshot<never> = freeze({ open: false, entries: EMPTY, unseen: 0 });
/** Time on screen of a toast that goes to the center, when its spec gives none. */
const TOAST_DURATION = 8000;

/** When a record reached the center: its wall-clock time and its place in arrival order. */
interface Arrival {
  readonly time: number;
  readonly order: number;
}

// One center per kernel, so a second call on the same controller returns the first center.
const centers = new WeakMap<ControllerKernel<unknown>, NotificationCenterController<unknown>>();
// Opening and closing with a named source, for the center's own interface.
const openers = new WeakMap<object, (open: boolean, source: ChangeSource) => MutationResult>();

/** The center's rule: the spec's flag, else a description, an action or an operation. */
const rule = (flag: boolean | undefined, content: Pick<NotificationContent<unknown>, 'description' | 'action'>, operation: boolean) =>
  flag ?? (!!content.description || !!content.action || operation);
const goesToCenter = (record: RecordState<unknown>) => rule(record.center, record.content, record.operation !== null);

/**
 * Opens or closes a center on behalf of `source` (the person, for the center's own interface).
 * The public `open()` and `close()` act for the app.
 */
export function setCenterOpen(center: NotificationCenterController<unknown>, open: boolean, source: ChangeSource): MutationResult {
  const set = openers.get(center);
  if (!set) throw new TypeError('Notification center was not created by this Cloudlet package instance');
  return set(open, source);
}

/** Throws a TypeError for a controller this package instance did not create. */
export function createNotificationCenter<Slot>(controller: object): NotificationCenterController<Slot> {
  const k = getControllerKernel<Slot>(controller);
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

  const takes = (record: RecordState<Slot>) => arrivals.has(record) && goesToCenter(record as RecordState<unknown>);
  k.center = freeze({
    admitted(record: RecordState<Slot>) {
      arrivals.set(record, { time: Date.now(), order: ++arrived });
      if (open) seen = arrived;
    },
    receives: (spec: NotificationSpec<Slot>, operation: boolean) => open && rule(spec.center, spec, operation),
    // Records admitted before the center connected never reach it.
    takes,
    duration: TOAST_DURATION,
  });

  const entryOf = (record: RecordState<Slot>, arrival: Arrival, toast: boolean): NotificationCenterEntry<Slot> => {
    const operation = record.operation?.getSnapshot() ?? null;
    const group = record.group ?? null;
    const previous = entries.get(record);
    if (previous && previous.kind === record.kind && previous.content === record.content && previous.priority === record.priority
        && previous.occurrences === record.occurrences && previous.operation === operation && previous.action === record.action
        && previous.toast === toast) return previous;
    const entry = freeze({ handle: record.handle, kind: record.kind, content: record.content, priority: record.priority,
      occurrences: record.occurrences, operation, action: record.action, group, time: arrival.time, toast });
    entries.set(record, entry);
    return entry;
  };

  const getSnapshot = (): NotificationCenterSnapshot<Slot> => {
    // Records change only inside a commit, and every commit publishes a new renderer snapshot.
    const next = k.rendererSnapshot;
    if (next === source) return snapshot;
    source = next;
    const kept: { readonly entry: NotificationCenterEntry<Slot>; readonly arrival: Arrival }[] = [];
    for (const record of k.records.values()) {
      const arrival = arrivals.get(record);
      if (arrival && goesToCenter(record as RecordState<unknown>)) kept.push({ entry: entryOf(record, arrival, true), arrival });
    }
    // A record that has left the Toaster stays in the center whatever its content says now.
    for (const record of k.centerRecords.values()) {
      const arrival = arrivals.get(record)!;
      kept.push({ entry: entryOf(record, arrival, false), arrival });
    }
    kept.sort((a, b) => b.arrival.time - a.arrival.time || b.arrival.order - a.arrival.order);
    const unseen = kept.filter(({ arrival }) => arrival.order > seen).length;
    const same = snapshot.open === open && snapshot.entries.length === kept.length && snapshot.unseen === unseen
      && kept.every(({ entry }, index) => snapshot.entries[index] === entry);
    if (!same) snapshot = freeze({ open, entries: freeze(kept.map(({ entry }) => entry)), unseen });
    return snapshot;
  };

  function setOpen(next: boolean, by: ChangeSource): MutationResult {
    if (k.disposed) return reject('disposed');
    if (open === next) return UNCHANGED;
    return k.mutate(() => {
      open = next;
      if (!next) return;
      seen = arrived;
      // Every live toast that goes to the center leaves the Toaster in this one commit, with its
      // form values, its action and its operation, whatever holds its time. The core moves the
      // Island, attention, an agent's request and focus off each, as when a toast's time runs out.
      for (const record of [...k.records.values()]) if (takes(record)) k.toCenter(record, by);
    });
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
    // Adding and clearing arrive with the center's later changes; until then they change nothing.
    add: () => k.disposed ? reject('disposed') : reject('invalid-input'),
    clear: () => k.disposed ? reject('disposed') : { status: 'cleared', count: 0 },
  });
  centers.set(k as ControllerKernel<unknown>, center as NotificationCenterController<unknown>);
  openers.set(center, setOpen);
  return center;
}
