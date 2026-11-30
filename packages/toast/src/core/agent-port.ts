import type { ChangeSource } from '../contracts/events.js';
import type { NotificationHandle } from '../contracts/identity.js';
import type { NotificationCenterSnapshot } from '../contracts/center.js';
import type { FormDraft, FormErrors, RendererSnapshot } from '../contracts/internal.js';
import type { CancellationSignal, CancelResult } from '../contracts/operations.js';
import type { NotificationContent } from '../contracts/notifications.js';
import type { ActionSnapshot, ControllerSnapshot } from '../contracts/snapshots.js';
import { fillFormValue, invokeAction } from './actions.js';
import {
  APPLIED, UNCHANGED, getControllerKernel, reject, type CenterMemory, type CenterMove, type CenterReader, type ControllerKernel, type EventPayload, type FieldAuthor,
  type RecordState,
} from './controller.js';

// The agent adapter's way into a controller. Only the `agent` entry imports it, so the root entry
// and the renderer chunk never carry it. It hands out no lease: a step that needs a screen only
// checks that a `Toaster` holds one, and no step asks for focus. Form values reach the adapter only
// as "holds text" and who wrote them: `forms` is reduced here, and `controller` is typed as the
// public snapshot, although at runtime it is the renderer's object with its form drafts.

const freeze = Object.freeze;

/** What a reader may know about a form: which fields hold text, who wrote them, the last submit's messages. */
export interface FormReading {
  /** Names of the fields whose value has non-blank text, the same test `required` uses. */
  readonly filled: ReadonlySet<string>;
  /** Who wrote each field last; a field nobody wrote and without a default is missing. */
  readonly authors: ReadonlyMap<string, FieldAuthor>;
  readonly errors: FormErrors;
}

export interface ToasterReading<Slot> {
  readonly controller: ControllerSnapshot<Slot>;
  /** A `Toaster` holds the controller's host lease. */
  readonly mounted: boolean;
  /** A person is on the Toaster: hover, focus, a gesture, or a draft in the open Island. */
  readonly busy: boolean;
  /** One entry per record with a form action. */
  readonly forms: ReadonlyMap<NotificationHandle, FormReading>;
  /** The center the port was given, as it is now; null without one. */
  readonly center: CenterReading<Slot> | null;
}

/** What a reader may know about a notification center: its snapshot without form values, and its panel. */
export interface CenterReading<Slot> {
  readonly snapshot: NotificationCenterSnapshot<Slot>;
  /** A `NotificationCenter` panel is mounted. */
  readonly mounted: boolean;
  /** Entries that arrived while the center was closed, since it was last opened. */
  readonly unseen: ReadonlySet<NotificationHandle>;
  /** One entry per listed record with a form action. */
  readonly forms: ReadonlyMap<NotificationHandle, FormReading>;
  /** Listed records whose form holds values other than its defaults. */
  readonly drafts: ReadonlySet<NotificationHandle>;
  /** Who opened the center and who expanded each group. */
  readonly memory: CenterMemory;
}

/** A record in the center as a commit left it. */
export interface CenterRecordReading<Slot> {
  readonly content: Readonly<NotificationContent<Slot>>;
  readonly action: ActionSnapshot;
  /** Who wrote each field of its form last; never a value. */
  readonly authors: ReadonlyMap<string, FieldAuthor>;
}

/** The center as a commit left it. */
export interface CenterCommitReading<Slot> {
  readonly memory: CenterMemory;
  /** The records that have left the Toaster for the center, by handle. */
  readonly records: ReadonlyMap<NotificationHandle, CenterRecordReading<Slot>>;
}

/** An event as the commit queued it: its type, source and fields, before it is stamped and delivered. */
export type PortEvent = EventPayload;

/**
 * One committed change: its events and the state it left. A listener of an earlier commit may have
 * committed again, so `read()` can be ahead of this state.
 */
export interface PortCommit<Slot> {
  readonly events: readonly PortEvent[];
  readonly controller: ControllerSnapshot<Slot>;
  /** Who wrote each field of each form last; never a value. */
  readonly authors: ReadonlyMap<NotificationHandle, ReadonlyMap<string, FieldAuthor>>;
  /** Who closed the Island last; null before the first close. */
  readonly closedBy: ChangeSource | null;
  /** Toasts that left the Toaster for the center in this commit, in order, and who moved each. */
  readonly moved: readonly CenterMove[];
  /** The center as this commit left it; null for a port without a center. */
  readonly center: CenterCommitReading<Slot> | null;
}

/** The grant a step was approved under; a marker stricter than it stops the step. */
export type StepGrant = 'allow' | 'confirm';

type Rejection<Reason extends string> = { readonly status: 'rejected'; readonly reason: Reason };
type HandleReason = 'disposed' | 'invalid-handle' | 'foreign-controller' | 'stale-handle';
type Changed = { readonly status: 'applied' | 'unchanged' };

/** How a pressed command or a submitted form ended, as far as the step waited for it. */
export type PressOutcome =
  /** The action succeeded and closed its notification. */
  | { readonly status: 'done' }
  /** The action failed; `message` is what the person sees. */
  | { readonly status: 'failed'; readonly message: string }
  /** The form did not pass its checks and was not sent; the person sees the same messages. */
  | { readonly status: 'invalid'; readonly errors: FormErrors }
  /** The form's `validate` replaced the action it was checking; neither ran. */
  | { readonly status: 'replaced' }
  /** The step stopped waiting: the notification closed otherwise, the action was replaced, or the signal ended the wait. */
  | { readonly status: 'pending'; readonly gone: boolean };

export interface ToasterPort<Slot> {
  /** The same object until the controller publishes again. */
  readonly read: () => ToasterReading<Slot>;
  /**
   * Calls `listener` after every committed change with that commit's events and state, so a reader
   * learns what happened and who did it together with the new state. The controller delivers the
   * events themselves only after its state listeners.
   */
  readonly subscribe: (listener: (commit: PortCommit<Slot>) => void) => () => void;
  /** Hands an error of the reader's own listeners to the controller's diagnostics, one each. */
  readonly report: (error: unknown) => void;
  /** Opens the Island on the top notification, unless a person is busy with the Toaster. */
  readonly open: () => Changed | Rejection<'disposed' | 'no-host' | 'empty' | 'busy'>;
  /** Collapses the Island, unless it holds a draft. */
  readonly close: () => Changed | Rejection<'disposed' | 'busy'>;
  /** Opens the Island on the notification or moves the open one to it, unless a person is busy. */
  readonly show: (handle: NotificationHandle) => Changed | Rejection<HandleReason | 'no-host' | 'busy'>;
  /**
   * Brings the notification in front of the person for a step only they may take: opens the Island
   * on it now, or once they stop interacting (`waiting`). Never moves focus.
   */
  readonly summon: (handle: NotificationHandle) => { readonly status: 'shown' | 'waiting' | 'unchanged' } | Rejection<HandleReason | 'no-host'>;
  readonly dismiss: (handle: NotificationHandle) => Changed | Rejection<HandleReason>;
  readonly clear: () => { readonly status: 'cleared'; readonly count: number } | Rejection<'disposed'>;
  readonly acknowledge: () => Changed | Rejection<'disposed'>;
  readonly cancel: (handle: NotificationHandle) => CancelResult | Rejection<HandleReason | 'no-operation'>;
  readonly retry: (handle: NotificationHandle) => { readonly status: 'started' } | Rejection<HandleReason | 'no-operation' | 'not-retryable' | 'already-pending'>;
  /** Writes a form field as an agent, never over what the person typed. */
  readonly fill: (handle: NotificationHandle, name: string, value: string)
    => Changed | Rejection<HandleReason | 'no-form' | 'invalid-input' | 'already-pending' | 'too-long' | 'person-typed'>;
  /**
   * Starts the command or submits the form, and waits until it settles, its notification closes or
   * `signal` aborts; a toast that leaves for the center meanwhile is waited for there.
   */
  readonly press: (handle: NotificationHandle, grant: StepGrant, signal: CancellationSignal)
    => Promise<PressOutcome> | Rejection<HandleReason | 'no-command' | 'already-pending' | 'stale'>;
  /** The agent's steps in the center the port was given; null without one. */
  readonly center: CenterSteps | null;
}

/**
 * An agent's steps in a notification center, each on behalf of `agent`. A step on a notification
 * reaches only one that has left the Toaster for the center; a live toast is the Toaster's.
 */
export interface CenterSteps {
  /** Opens the center, unless no panel is mounted or a person is busy with the Toaster. */
  readonly open: () => Changed | Rejection<'disposed' | 'no-panel' | 'busy'>;
  /** Closes the center, unless one of its forms holds what the person typed. */
  readonly close: () => Changed | Rejection<'disposed' | 'busy'>;
  /** Expands or collapses a group of two notifications or more; any other key is stale. */
  readonly expand: (key: string, value: boolean) => Changed | Rejection<'disposed' | 'stale-handle'>;
  /**
   * Opens the center, if closed, and expands the notification's group, unless no panel is mounted
   * or a person is busy with the Toaster. Never moves focus.
   */
  readonly show: (handle: NotificationHandle) => Changed | Rejection<HandleReason | 'no-panel' | 'busy'>;
  /** Closes the notification for the reason `programmatic`. */
  readonly dismiss: (handle: NotificationHandle) => Changed | Rejection<HandleReason>;
  readonly cancel: ToasterPort<unknown>['cancel'];
  readonly retry: ToasterPort<unknown>['retry'];
  readonly fill: ToasterPort<unknown>['fill'];
  /** As the Toaster's `press`, for a notification that has left the Toaster for the center. */
  readonly press: ToasterPort<unknown>['press'];
  /**
   * Closes, for the reason `clear`, what the center lists of the group with this key, or with null
   * everything it lists, live toasts that go to it included.
   */
  readonly clear: (key: string | null) => { readonly status: 'cleared'; readonly count: number } | Rejection<'disposed'>;
  /**
   * Brings the notification (or, with null, the center itself) in front of the person for a step
   * only they may take: opens the center on it and expands its group now, or once they stop using
   * the Toaster (`waiting`). Never moves focus.
   */
  readonly summon: (handle: NotificationHandle | null) => { readonly status: 'shown' | 'waiting' | 'unchanged' } | Rejection<HandleReason | 'no-panel'>;
}

const STRICTNESS = { allow: 0, confirm: 1, deny: 2 } as const;

/** A form's draft reduced to what a reader may know: never a value. */
const reduce = (form: FormDraft): FormReading => freeze({
  filled: new Set(Object.keys(form.values).filter((name) => form.values[name]!.trim() !== '')),
  authors: new Map(Object.entries(form.authors)),
  errors: form.errors,
});

/**
 * Throws a TypeError for a controller this package instance did not create, and for a `center`
 * that is not the notification center connected to that controller. The center is read through
 * the core's hook, so this module never loads the center's own modules.
 */
export function createToasterPort<Slot>(controller: object, center?: object): ToasterPort<Slot> {
  const k = getControllerKernel<Slot>(controller);
  const hook = center === undefined ? null : k.center;
  if (center !== undefined && hook?.reader.owner !== center) {
    throw new TypeError('Notification center was not created for this controller by this Cloudlet package instance');
  }
  const reader = hook?.reader ?? null;
  let source: RendererSnapshot<Slot> | undefined;
  let mounted = false;
  let reading: ToasterReading<Slot> | undefined;

  const readCenter = (): CenterReading<Slot> | null => {
    if (!reader) return null;
    const snapshot = reader.snapshot();
    const unseen = new Set<NotificationHandle>();
    for (const entry of snapshot.entries) if (reader.unseen(entry.handle)) unseen.add(entry.handle);
    const forms = new Map<NotificationHandle, FormReading>();
    const drafts = new Set<NotificationHandle>();
    for (const form of reader.forms()) {
      forms.set(form.handle, reduce(form));
      const record = k.records.get(form.handle.id) ?? k.centerRecords.get(form.handle.id);
      if (record?.handle === form.handle && k.dirty(record)) drafts.add(form.handle);
    }
    return freeze({ snapshot, mounted: reader.mounted(), unseen, forms, drafts, memory: reader.memory() });
  };

  const read = (): ToasterReading<Slot> => {
    // Every change of the lease, of what `interacting` reads and of the center (its panel mark
    // included) publishes a new renderer snapshot.
    const next = k.rendererSnapshot;
    const lease = k.lease !== null;
    if (reading && next === source && lease === mounted) return reading;
    source = next;
    mounted = lease;
    const forms = new Map<NotificationHandle, FormReading>();
    for (const form of next.forms) forms.set(form.handle, reduce(form));
    reading = freeze({ controller: next, mounted, busy: k.interacting(), forms, center: readCenter() });
    return reading;
  };

  const withRecord = k.withRecord;
  const cancel = (record: RecordState<Slot>) => record.operation ? record.operation.cancel(undefined, 'agent') : reject('no-operation');
  const retry = (record: RecordState<Slot>) => {
    if (!record.operation) return reject('no-operation');
    const result = record.operation.retry('agent');
    return result.status === 'started' ? freeze({ status: 'started' as const }) : reject(result.reason);
  };
  const fill = (record: RecordState<Slot>, name: string, value: string) => fillFormValue(k, record, name, value);

  const centerSteps = (center: CenterReader<Slot>): CenterSteps => {
    // A record that has left the Toaster for the center; a live toast that goes there is the Toaster's.
    const inCenter = <Args extends unknown[], Result>(action: (record: RecordState<Slot>, ...args: Args) => Result) =>
      withRecord((record: RecordState<Slot>, ...args: Args) => k.centerRecords.get(record.handle.id) === record ? action(record, ...args) : reject('stale-handle'), true);
    // A form in the center holds text the person typed: closing the drawer would interrupt them.
    const summonRecord = inCenter((record) => {
      if (!center.mounted()) return reject('no-panel');
      return freeze({ status: k.summonCenter(record, () => center.reveal(record.handle, 'agent')) });
    });
    const typing = () => [...k.centerRecords.values()].some((record) => {
      const form = k.formOf(record);
      return form !== null && k.dirty(record) && Object.values(form.authors).includes('user');
    });
    return freeze<CenterSteps>({
      open() {
        if (k.disposed) return reject('disposed');
        if (!center.mounted()) return reject('no-panel');
        if (center.snapshot().open) return UNCHANGED;
        if (k.interacting()) return reject('busy');
        return center.setOpen(true, 'agent') as Changed;
      },
      close() {
        if (k.disposed) return reject('disposed');
        if (!center.snapshot().open) return UNCHANGED;
        if (typing()) return reject('busy');
        return center.setOpen(false, 'agent') as Changed;
      },
      expand: (key, value) => center.setExpanded(key, value, 'agent') as Changed | Rejection<'disposed' | 'stale-handle'>,
      show: inCenter((record) => {
        if (!center.mounted()) return reject('no-panel');
        if (k.interacting()) return reject('busy');
        return center.reveal(record.handle, 'agent') as Changed | Rejection<'stale-handle'>;
      }),
      dismiss: inCenter((record) => {
        k.close(record, 'programmatic', 'agent');
        return APPLIED;
      }),
      cancel: inCenter(cancel),
      retry: inCenter(retry),
      fill: inCenter(fill),
      press: inCenter((record, grant: StepGrant, signal: CancellationSignal) => press(k, record, grant, signal)),
      clear: (key) => center.clear(key, 'agent') as { readonly status: 'cleared'; readonly count: number } | Rejection<'disposed'>,
      summon(handle) {
        if (handle === null) {
          if (k.disposed) return reject('disposed');
          if (!center.mounted()) return reject('no-panel');
          return freeze({ status: k.summonCenter(null, () => center.setOpen(true, 'agent')) });
        }
        return summonRecord(handle);
      },
    });
  };

  return freeze<ToasterPort<Slot>>({
    read,
    subscribe(listener) {
      // While a reader of the center listens, each commit keeps the center as it left it.
      const unwatch = reader ? k.watchCenter() : undefined;
      const stop = k.subscribe(() => {
        const commit = k.announced;
        if (!commit) return;
        const center = commit.center;
        listener({
          events: commit.deliveries.filter((delivery): delivery is PortEvent => !('callback' in delivery)),
          controller: commit.snapshot,
          authors: new Map(commit.snapshot.forms.map((form) => [form.handle, new Map(Object.entries(form.authors))])),
          closedBy: commit.closedBy,
          moved: commit.moved,
          center: reader && center ? freeze({
            memory: center.memory,
            records: new Map(center.records.map((view) => [view.handle, freeze({
              content: view.content, action: view.action, authors: new Map(Object.entries(view.authors ?? {})),
            })] as const)),
          }) : null,
        });
      });
      return () => { stop(); unwatch?.(); };
    },
    report: (error) => { k.failure('listener-error', 'subscribe', error); },
    open() {
      if (k.disposed) return reject('disposed');
      if (k.lease === null) return reject('no-host');
      const record = k.newest();
      if (!record) return reject('empty');
      if (k.island) return UNCHANGED;
      if (k.interacting()) return reject('busy');
      return k.mutate(() => { k.island = { reason: 'attention', current: record, source: 'agent' }; });
    },
    close() {
      if (k.disposed) return reject('disposed');
      if (!k.island) return UNCHANGED;
      // A person's Escape collapses an Island with a draft; an agent is not that person.
      if (k.dirty(k.island.current)) return reject('busy');
      return k.mutate(() => { k.collapse('agent'); });
    },
    show: withRecord((record) => {
      if (k.lease === null) return reject('no-host');
      if (k.island?.current === record) return UNCHANGED;
      if (k.interacting()) return reject('busy');
      // Showing is navigation, as in the renderer: reaching the pending auto-open's record fulfils
      // it, and any other pending auto-open restarts its delay.
      return k.mutate(() => k.reach(record, 'agent'));
    }),
    summon: withRecord((record) => k.lease === null ? reject('no-host') : freeze({ status: k.summon(record) })),
    dismiss: (handle) => k.dismiss(handle, 'programmatic', 'agent'),
    clear: () => k.clear('clear', 'agent'),
    acknowledge: () => k.acknowledgeOverflow('agent'),
    // The current attempt's own capability: no token leaves the port.
    cancel: withRecord(cancel),
    retry: withRecord(retry),
    fill: withRecord(fill),
    press: withRecord((record, grant: StepGrant, signal: CancellationSignal) => press(k, record, grant, signal)),
    center: reader ? centerSteps(reader) : null,
  });
}

function press<Slot>(k: ControllerKernel<Slot>, record: RecordState<Slot>, grant: StepGrant, signal: CancellationSignal) {
  const action = record.content.action;
  if (!action || action.kind === 'link') return reject('no-command');
  // The marker is read from the record's content right before the action runs: one the app made
  // stricter after the step was approved stops it.
  if (STRICTNESS[action.agent ?? 'confirm'] > STRICTNESS[grant]) return reject('stale');
  if (record.action.status === 'pending') return reject('already-pending');
  // A wait that has already ended starts nothing.
  if (signal.aborted) return Promise.resolve<PressOutcome>(freeze({ status: 'pending', gone: false }));
  const handle = record.handle;
  return new Promise<PressOutcome>((resolve) => {
    let settled = false;
    let token: string | undefined;
    const finish = (outcome: PressOutcome): void => {
      if (settled) return;
      settled = true;
      stopState();
      stopEvents();
      signal.removeEventListener('abort', abort);
      resolve(freeze(outcome));
    };
    // A toast that left the Toaster for the center meanwhile is still open there.
    const abort = (): void => { finish({ status: 'pending', gone: !k.holds(record) }); };
    // Only the closing event says why the notification closed; state listeners run before it.
    const stopEvents = k.onEvent((event) => {
      if (event.type === 'closed' && event.handle === handle) {
        finish(event.reason === 'action-success' ? { status: 'done' } : { status: 'pending', gone: true });
      }
    });
    const stopState = k.subscribe(() => {
      if (token === undefined || !k.holds(record)) return;
      const state = record.action;
      if (state.status === 'failed' && state.token === token) finish({ status: 'failed', message: state.message });
      else if (state.status === 'idle' || state.token !== token) finish({ status: 'pending', gone: false });
    });
    signal.addEventListener('abort', abort, { once: true });
    // Listeners first: the command may close or replace its notification synchronously.
    const started = invokeAction(k, record, 'agent');
    if (started.status === 'invalid') { finish({ status: 'invalid', errors: started.errors }); return; }
    if (started.status !== 'started') {
      finish(started.reason === 'action-replaced' ? { status: 'replaced' } : { status: 'pending', gone: !k.holds(record) });
      return;
    }
    if (settled) return;
    // This press's own attempt: a listener of `action-started` may already have begun another one.
    token = started.token;
    const state = record.action;
    if (state.status === 'failed' && state.token === token) finish({ status: 'failed', message: state.message });
    else if (state.status === 'idle' || state.token !== token) finish({ status: 'pending', gone: false });
    else if (signal.aborted) abort();
  });
}
