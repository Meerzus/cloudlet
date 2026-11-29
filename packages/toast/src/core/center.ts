import type { NotificationCenterController, NotificationCenterEntry, NotificationCenterSnapshot } from '../contracts/center.js';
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

/** The center's rule: the spec's flag, else a description, an action or an operation. */
const goesToCenter = (record: RecordState<unknown>) =>
  record.center ?? (!!record.content.description || !!record.content.action || record.operation !== null);

/** Throws a TypeError for a controller this package instance did not create. */
export function createNotificationCenter<Slot>(controller: object): NotificationCenterController<Slot> {
  const k = getControllerKernel<Slot>(controller);
  const existing = centers.get(k as ControllerKernel<unknown>);
  if (existing) return existing as NotificationCenterController<Slot>;

  const arrivals = new WeakMap<RecordState<Slot>, Arrival>();
  const entries = new WeakMap<RecordState<Slot>, NotificationCenterEntry<Slot>>();
  let arrived = 0;
  // Arrivals after this one are unseen; opening the center moves it.
  let seen = 0;
  let source: unknown;
  let snapshot: NotificationCenterSnapshot<Slot> = SERVER;

  k.center = freeze({
    admitted(record: RecordState<Slot>) {
      arrivals.set(record, { time: Date.now(), order: ++arrived });
    },
    // Records admitted before the center connected never reach it.
    takes: (record: RecordState<Slot>) => arrivals.has(record) && goesToCenter(record as RecordState<unknown>),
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
    const same = snapshot.entries.length === kept.length && snapshot.unseen === unseen
      && kept.every(({ entry }, index) => snapshot.entries[index] === entry);
    if (!same) snapshot = freeze({ open: false, entries: freeze(kept.map(({ entry }) => entry)), unseen });
    return snapshot;
  };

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
    // Opening, closing, adding and clearing arrive with the center's later changes; until then
    // they change nothing.
    open: () => k.disposed ? reject('disposed') : UNCHANGED,
    close: () => k.disposed ? reject('disposed') : UNCHANGED,
    add: () => k.disposed ? reject('disposed') : reject('invalid-input'),
    clear: () => k.disposed ? reject('disposed') : { status: 'cleared', count: 0 },
  });
  centers.set(k as ControllerKernel<unknown>, center as NotificationCenterController<unknown>);
  return center;
}
