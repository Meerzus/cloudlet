import type { ClearResult, CloudletController, ControllerOptions, FocusTarget, MutationResult } from '../contracts/controller.js';
import type { ChangeSource, Diagnostic, SemanticEvent } from '../contracts/events.js';
import type { ActionAttemptToken, ControllerIdentity, Generation, HandleRejection, NotificationHandle, OperationAttemptToken, Unsubscribe } from '../contracts/identity.js';
import type { NotificationCenterSnapshot } from '../contracts/center.js';
import type {
  FocusRequest, FocusRequestToken, ControllerDependencies, FormDraft, FormErrors, HostLease, OperationAnnouncementPhase, PresentationToken,
  RendererSnapshot,
} from '../contracts/internal.js';
import type { AdmissionResult, CloseReason, FormAction, NotificationContent, NotificationData, NotificationKind, NotificationPatch, NotificationSpec, OperationAdmissionResult, Priority } from '../contracts/notifications.js';
import type { AttemptStartResult, CancellationSignal, CancelResult, OperationAttempt, OperationContext, OperationHandle, OperationSnapshot, OperationSource, OperationStatus, TrackOptions } from '../contracts/operations.js';
import type { ActionSnapshot, ControllerSnapshot, IslandReason, IslandSnapshot, PauseReason } from '../contracts/snapshots.js';
import { copyContent, copyData, patchContent, validateContent, validateOptions, validatePatch, validateSpec, validateTrackOptions } from './validation.js';

export interface OperationBinding {
  readonly getSnapshot: () => OperationSnapshot;
  /** `source` is who asked: the renderer for a person, the agent port for an agent. */
  readonly retry: (source: ChangeSource) => AttemptStartResult<unknown>;
  readonly cancel: (reason: unknown, source: ChangeSource) => CancelResult;
  readonly detach: () => Delivery;
}

// The controller stamps identity, order and time; whoever queues an event names its source.
export type EventPayload = SemanticEvent extends infer E ? E extends SemanticEvent ? Omit<E, 'controller' | 'sequence' | 'at'> : never : never;
export type Delivery = EventPayload | { readonly callback: () => void; readonly source: string; readonly handle?: NotificationHandle };

export interface RecordState<Slot> {
  readonly handle: NotificationHandle;
  readonly dedupeKey: string | undefined;
  readonly onClose: NotificationSpec<Slot>['onClose'];
  /** Group key and center flag from the spec; the notification center reads them, nothing else does. */
  readonly group: string | undefined;
  readonly center: boolean | undefined;
  /** A frozen copy of the spec's `data`, for the notification center. */
  readonly data: NotificationData | undefined;
  content: Readonly<NotificationContent<Slot>>;
  kind: NotificationKind;
  priority: Priority;
  occurrences: number;
  remaining: number | null;
  activeSince: number | null;
  presentation: PresentationToken | null;
  readable: boolean;
  everPresented: boolean;
  readonly pauses: Set<PauseReason>;
  queuedAnnounced: boolean;
  firstAnnounced: boolean;
  occurrencesAnnounced: number;
  operation: OperationBinding | null;
  readonly operationAnnounced: Set<OperationAnnouncementPhase>;
  action: ActionSnapshot;
  actionAnnounced?: { readonly token: ActionAttemptToken; readonly status: 'pending' | 'failed' };
  /** Values of the form action the record holds; a new action object starts from its defaults. */
  form: FormState | null;
}

/** Who wrote a field's value last: its default, the person or an agent. */
export type FieldAuthor = 'app' | 'user' | 'agent';

export interface FormState {
  readonly action: FormAction;
  values: Readonly<Record<string, string>>;
  errors: FormErrors;
  /** Own keys only; a field nobody wrote and without a default has none. */
  authors: Readonly<Record<string, FieldAuthor>>;
}

/** Open Island state; `null` is the collapsed stack. */
export interface IslandState<Slot> {
  readonly reason: IslandReason;
  current: RecordState<Slot>;
  /** Who opened the Island or changed its slide last. */
  source: ChangeSource;
}

export interface AttentionCandidate<Slot> {
  readonly record: RecordState<Slot>;
  due: number;
  /** Expired during user interaction or without a host; restarts the delay afterwards. */
  waiting: boolean;
}

/** What an agent asked the person to look at: the Island on a record, or the notification center. */
interface AgentRequest<Slot> {
  /** The record it is about; null for the center itself or one of its groups. */
  readonly record: RecordState<Slot> | null;
  /** Brings the center in front of the person; null for a request of the Island. */
  readonly bring: (() => MutationResult) | null;
  due: number;
  waiting: boolean;
}

/** One committed change as it was when it was made. */
export interface Announcement<Slot> {
  /** What the commit queued, events and callbacks alike. */
  readonly deliveries: readonly Delivery[];
  readonly snapshot: RendererSnapshot<Slot>;
  /** Who closed the Island last, as of this commit; null before the first close. */
  readonly closedBy: ChangeSource | null;
  /** Records whose toast left the Toaster for the center in this commit, in order, and who moved each. */
  readonly moved: readonly CenterMove[];
  /** The center as this commit left it, while a reader watches it (`watchCenter`); null otherwise. */
  readonly center: CenterCommit<Slot> | null;
}

/** A record whose toast left the Toaster for the center, and who moved it. */
export interface CenterMove {
  readonly handle: NotificationHandle;
  readonly source: ChangeSource;
}

/** A record in the center as a commit left it: never a form value. */
export interface CenterRecordView<Slot> {
  readonly handle: NotificationHandle;
  readonly content: Readonly<NotificationContent<Slot>>;
  readonly action: ActionSnapshot;
  /** Who wrote each field of its form last; null without a form. */
  readonly authors: Readonly<Record<string, FieldAuthor>> | null;
}

/** What a commit left of the center for a reader: who changed what it shows, and its records. */
export interface CenterCommit<Slot> {
  readonly memory: CenterMemory;
  /** The records that have left the Toaster for the center. */
  readonly records: readonly CenterRecordView<Slot>[];
}

/** A group's expanded state as the center remembers it. */
export interface GroupMemory {
  readonly expanded: boolean;
  /** Who expanded or collapsed it last; null when the group forgot it by itself, by shrinking or leaving. */
  readonly by: ChangeSource | null;
}

/**
 * Who last changed what the center shows, as the center remembers it: the same object until one
 * of them changes. The public snapshot and the events carry no source for these.
 */
export interface CenterMemory {
  readonly open: boolean;
  /** Who opened or closed the center last; null before the first time. */
  readonly openedBy: ChangeSource | null;
  /** By group key; a key that is not here is collapsed and was never changed by anyone. */
  readonly groups: ReadonlyMap<string, GroupMemory>;
}

/**
 * What the core tells a connected notification center (core/center.ts) and asks of it. The center
 * keeps its own state; the core reports each record it admits, inside the admitting transaction,
 * asks whether a record's toast leaves for the center when its time runs out, and whether a new
 * notification skips the Toaster because the center is open.
 */
export interface CenterHook<Slot> {
  /** Called once per record, before its budget is set and before it is published. */
  readonly admitted: (record: RecordState<Slot>) => void;
  /**
   * The center is open and the notification goes to it: it is admitted straight into the center,
   * without a toast. `operation` is true for a tracked operation.
   */
  readonly receives: (spec: NotificationSpec<Slot>, operation: boolean) => boolean;
  /** The record goes to the center by the center's rule, as its content is now. */
  readonly takes: (record: RecordState<Slot>) => boolean;
  /** Time on screen of a toast that goes to the center when its spec gives none. */
  readonly duration: number;
  /**
   * Asked each time a record enters the center: the record to close because the center holds more
   * than it keeps, or null.
   */
  readonly excess: () => RecordState<Slot> | null;
  /**
   * What the agent adapter reads of the center, and the steps it takes there. The agent port
   * (core/agent-port.ts) reaches the center only through these, so the agent entry never loads the
   * center's modules.
   */
  readonly reader: CenterReader<Slot>;
}

/** The center as the agent port reads and drives it, through the core. */
export interface CenterReader<Slot> {
  /** The center's public object: a center handed to the agent adapter is checked against it. */
  readonly owner: object;
  /** The center's snapshot, the same object `getSnapshot()` gives. */
  readonly snapshot: () => NotificationCenterSnapshot<Slot>;
  /** One draft per listed record with a form action, as the center's own interface reads them. */
  readonly forms: () => readonly FormDraft[];
  /** The entry with this handle arrived while the center was closed, since it was last opened. */
  readonly unseen: (handle: NotificationHandle) => boolean;
  /** A `NotificationCenter` panel is mounted for the center. */
  readonly mounted: () => boolean;
  /** Who opened the center and who expanded each group, as of now. */
  readonly memory: () => CenterMemory;
  /** Opens or closes the center on behalf of `by`, as its own `open` and `close` do for the app. */
  readonly setOpen: (open: boolean, by: ChangeSource) => MutationResult;
  /** Expands or collapses a group of two entries or more on behalf of `by`; any other key is stale. */
  readonly setExpanded: (key: string, value: boolean, by: ChangeSource) => MutationResult;
  /** Opens the center and expands the entry's group, in one commit on behalf of `by`; never moves focus. */
  readonly reveal: (handle: NotificationHandle, by: ChangeSource) => MutationResult;
  /**
   * Closes, for the reason `clear` and on behalf of `by`, what the center lists of the group with
   * this key, live toasts that go to it included; with null, everything the center lists, as its
   * own `clear()` does.
   */
  readonly clear: (key: string | null, by: ChangeSource) => ClearResult;
}

export const ATTENTION_DELAY = 600;

const freeze = Object.freeze;

// Weak registries authenticate capabilities without retaining disposed controllers.
const handles = new WeakSet<object>();
const kernels = new WeakMap<object, ControllerKernel<unknown>>();
let nextController = 0;
const EMPTY: readonly never[] = freeze([]);
const COLLAPSED: IslandSnapshot = freeze({ open: false, reason: null, current: null, source: null });
const SERVER: ControllerSnapshot<never> = freeze({
  controller: null, revision: 0, disposed: false, notifications: EMPTY, stack: EMPTY,
  island: COLLAPSED, overflow: freeze({ count: 0, pending: false }),
});
export const RENDERER_SERVER: RendererSnapshot<never> = freeze({
  ...SERVER, presentation: null, focusRequest: null, forms: EMPTY,
  announcements: freeze({ notifications: EMPTY, overflowCount: 0 }),
});
const IDLE = freeze({ status: 'idle' as const });
export const NO_FORM_ERRORS: FormErrors = freeze({ form: null, fields: freeze({}) });
export const APPLIED = freeze({ status: 'applied' as const });
export const UNCHANGED = freeze({ status: 'unchanged' as const });
export const reject = <Reason extends string>(reason: Reason) => ({ status: 'rejected' as const, reason });

type Rejected<Reason extends string> = { status: 'rejected'; reason: Reason };

/**
 * Controller state and transactions the renderer bridge (core/bridge.ts) and the shared action
 * functions (core/actions.ts) need. Both travel outside the start bundle, which carries only this
 * accessor object.
 */
export interface ControllerKernel<Slot> {
  readonly options: ReturnType<typeof validateOptions>;
  readonly clock: ControllerDependencies<CancellationSignal>['clock'];
  readonly records: Map<string, RecordState<Slot>>;
  /**
   * Records whose toast has left the Toaster for the center: still open, with the same handle, but
   * nothing of the Toaster sees them. Empty while no center is connected.
   */
  readonly centerRecords: ReadonlyMap<string, RecordState<Slot>>;
  readonly globalPauses: Set<PauseReason>;
  readonly subscribe: CloudletController<Slot, CancellationSignal>['subscribe'];
  readonly onEvent: CloudletController<Slot, CancellationSignal>['onEvent'];
  readonly disposed: boolean;
  readonly presented: RecordState<Slot> | null;
  readonly rendererSnapshot: RendererSnapshot<Slot>;
  readonly overflow: number;
  lease: HostLease | null;
  lastLease: HostLease | null;
  hostDelay: number | undefined;
  hostAutoDismiss: boolean | undefined;
  island: IslandState<Slot> | null;
  /** The connected notification center; null until one connects, and it never disconnects. */
  center: CenterHook<Slot> | null;
  /** Closes the Island and remembers who closed it. */
  readonly collapse: (source: ChangeSource) => void;
  /**
   * The commit being announced to `subscribe` listeners; null outside such a call. A listener may
   * have committed again since, so the current snapshot can be ahead of this one. The events
   * themselves are delivered after the listeners.
   */
  readonly announced: Announcement<Slot> | null;
  /**
   * A reader starts watching the center: until it calls the function returned, each commit's
   * announcement carries the center as the commit left it (`center`).
   */
  readonly watchCenter: () => () => void;
  attention: AttentionCandidate<Slot> | null;
  /** A person is on the Toaster: hover, focus, a gesture, or a draft in the open Island. */
  readonly interacting: () => boolean;
  /** The record's form holds values other than its defaults. */
  readonly dirty: (record: RecordState<Slot>) => boolean;
  /** Opens the Island on the record or moves the open one to it, as navigation does. */
  readonly reach: (record: RecordState<Slot>, source: ChangeSource) => void;
  /**
   * Brings the record in front of the person without moving focus: at once, or after the attention
   * delay once they stop interacting. Callers check that a host is attached.
   */
  readonly summon: (record: RecordState<Slot>) => 'shown' | 'waiting' | 'unchanged';
  /**
   * The same request for the notification center: `bring` opens it (on `record`, when there is
   * one) at once, or after the attention delay once the person stops interacting with the Toaster.
   * It takes the place of a pending request of the Island and the other way round, and it is dropped
   * when `record` closes or no panel of the center is mounted any more. Callers check that a panel
   * is mounted.
   */
  readonly summonCenter: (record: RecordState<Slot> | null, bring: () => MutationResult) => 'shown' | 'waiting' | 'unchanged';
  focusRequest: FocusRequest | null;
  focused: NotificationHandle | null;
  overflowAnnounced: number;
  readonly token: () => string;
  readonly diagnostic: (diagnostic: Diagnostic) => void;
  readonly failure: (code: Diagnostic['code'], source: string, error: unknown, handle?: NotificationHandle) => void;
  readonly mutate: (apply: (deliveries: Delivery[]) => void, final?: boolean) => typeof APPLIED;
  readonly commit: (deliveries?: readonly Delivery[], now?: number, final?: boolean) => void;
  readonly settle: () => number;
  readonly assign: (record: RecordState<Slot>) => void;
  readonly newest: () => RecordState<Slot> | null;
  readonly formOf: (record: RecordState<Slot>) => FormState | null;
  /** With `anywhere`, a record in the center is found too; the renderer and the agent port pass none. */
  readonly handleError: (handle: NotificationHandle, anywhere?: boolean) => HandleRejection | 'disposed' | undefined;
  /** With `anywhere`, the action reaches a record in the center too (the center's own interface). */
  readonly withRecord: <Args extends unknown[], Result>(action: (record: RecordState<Slot>, ...args: Args) => Result, anywhere?: boolean)
    => (handle: NotificationHandle, ...args: Args) => Result | Rejected<HandleRejection | 'disposed'>;
  readonly autoDismissing: (host: boolean | undefined) => boolean;
  readonly setHostAutoDismiss: (value: boolean | undefined) => void;
  // Every entry names who acts. There is no "current source" to inherit: a listener that calls
  // back in passes its own.
  readonly dismiss: (handle: NotificationHandle, reason: CloseReason, source: ChangeSource) => typeof APPLIED | Rejected<HandleRejection | 'disposed'>;
  /** The record is open: in the Toaster or in the center. */
  readonly holds: (record: RecordState<Slot>) => boolean;
  /** Closes an open record wherever it is, in its own transaction. */
  readonly close: (record: RecordState<Slot>, reason: CloseReason, source: ChangeSource) => void;
  /**
   * Moves a Toaster record to the center inside the caller's transaction: it leaves everything the
   * Toaster sees, as a closed record would, without closing. `source` is who moved it.
   */
  readonly toCenter: (record: RecordState<Slot>, source: ChangeSource, deliveries: Delivery[]) => void;
  /** Closes an open record wherever it is, inside the caller's transaction. */
  readonly remove: (record: RecordState<Slot>, reason: CloseReason, deliveries: Delivery[], source: ChangeSource) => void;
  /**
   * Admits a validated spec straight into the center, whether it is open or not: no toast and no
   * place in the Toaster's capacity. The center checks its own capacity first. `source` is who
   * admits it: the app's `add`, or the system bringing a stored entry back.
   */
  readonly admitToCenter: (spec: NotificationSpec<Slot>, source: ChangeSource) => AdmissionResult;
  readonly acknowledgeOverflow: (source: ChangeSource) => typeof APPLIED | typeof UNCHANGED | Rejected<'disposed'>;
  readonly clear: (reason: 'clear' | 'clear-button', source: ChangeSource) => ClearResult;
  readonly reportRendererLoadError: (error: unknown) => void;
}

export function getControllerKernel<Slot>(controller: object): ControllerKernel<Slot> {
  const kernel = kernels.get(controller);
  if (!kernel) throw new TypeError('Controller was not created by this Cloudlet package instance');
  // The registry stores the kernel together with its controller's opaque Slot type.
  return kernel as ControllerKernel<Slot>;
}

/** The sole owner of notification state, the stack/Island, budgets, attention and host leases. */
export function createCloudletCore<Slot = never, Signal extends CancellationSignal = CancellationSignal>(
  inputOptions: ControllerOptions | undefined,
  dependencies: ControllerDependencies<Signal>,
): CloudletController<Slot, Signal> {
  const options = validateOptions(inputOptions);
  if (!dependencies?.clock || typeof dependencies.clock.now !== 'function' || typeof dependencies.clock.schedule !== 'function') {
    throw new TypeError('Cloudlet requires a monotonic clock');
  }
  const clock = dependencies.clock;
  if (typeof dependencies.createCancellation !== 'function') throw new TypeError('Cloudlet requires a cancellation source factory');
  const identity = `cloudlet-${++nextController}` as ControllerIdentity;
  const records = new Map<string, RecordState<Slot>>();
  // Records that left the Toaster for the center. Every Toaster loop reads `records` only.
  const centerRecords = new Map<string, RecordState<Slot>>();
  const listeners = new Set<() => void>();
  const eventListeners = new Set<(event: SemanticEvent) => void>();
  const operationSubscriptions = new Map<Set<() => void>, Delivery>();
  const globalPauses = new Set<PauseReason>();
  const batches: (() => void)[] = [];
  let focused: NotificationHandle | null = null;
  let focusRequest: FocusRequest | null = null;
  let lease: HostLease | null = null;
  let lastLease: HostLease | null = null;
  let serial = 0;
  let autoId = 0;
  let revision = 0;
  let eventSequence = 0;
  let island: IslandState<Slot> | null = null;
  let islandClosedBy: ChangeSource | null = null;
  let announced: Announcement<Slot> | null = null;
  // Moves to the center since the last commit; the commit takes them.
  let moves: CenterMove[] = [];
  let centerWatchers = 0;
  // The presented record: Island current when open, otherwise the newest record.
  let presented: RecordState<Slot> | null = null;
  let hostDelay: number | undefined;
  /** `Toaster autoDismiss`: overrides ControllerOptions.autoDismiss while defined and attached. */
  let hostAutoDismiss: boolean | undefined;
  let attention: AttentionCandidate<Slot> | null = null;
  let center: CenterHook<Slot> | null = null;
  let cancelAttention: Unsubscribe | null = null;
  let attentionEpoch = 0;
  // A record an agent asked the person to look at while they were busy. It is kept apart from the
  // auto-open candidate, so neither replaces the other, and it goes first.
  let summoned: AgentRequest<Slot> | null = null;
  let cancelSummon: Unsubscribe | null = null;
  let summonEpoch = 0;
  let overflow = 0;
  let overflowAnnounced = 0;
  let disposed = false;
  let delivering = false;
  let cancelTimer: Unsubscribe | null = null;
  let timerEpoch = 0;
  let snapshot: ControllerSnapshot<Slot>;
  let rendererSnapshot: RendererSnapshot<Slot>;

  const token = () => `${identity}:${++serial}`;
  // Map insertion order is admission order; the stack shows newest first.
  const stackOrder = () => [...records.values()].reverse();
  const newest = (): RecordState<Slot> | null => stackOrder()[0] ?? null;
  // A settled factory can always retry; only an unsuccessful attempt offers retry as an action.
  const retryable = (record: RecordState<Slot>) => {
    const operation = record.operation?.getSnapshot();
    return !!operation?.canRetry && operation.status !== 'fulfilled';
  };
  const requiresAction = (record: RecordState<Slot>) => !!record.content.action
    || retryable(record) || record.content.attention === 'open';
  const wantsAttention = (record: RecordState<Slot>) => {
    const rule = record.content.attention ?? 'auto';
    return rule === 'open' || (rule === 'auto' && (requiresAction(record) || !!record.content.description));
  };
  /** The record's form state, started from the field defaults whenever its form action object changes. */
  const formOf = (record: RecordState<Slot>): FormState | null => {
    const action = record.content.action;
    if (action?.kind !== 'form') return record.form = null;
    if (record.form?.action !== action) {
      // `Object.fromEntries` defines own keys, so a field named `__proto__` stays a field.
      record.form = { action, errors: NO_FORM_ERRORS,
        values: freeze(Object.fromEntries(action.fields.map((field) => [field.name, field.defaultValue ?? '']))),
        authors: freeze(Object.fromEntries(action.fields.flatMap((field): [string, FieldAuthor][] => field.defaultValue ? [[field.name, 'app']] : []))) };
    }
    return record.form;
  };
  const dirty = (record: RecordState<Slot>) => {
    const form = formOf(record);
    return !!form && form.action.fields.some((field) =>
      (Object.hasOwn(form.values, field.name) ? form.values[field.name] : '') !== (field.defaultValue ?? ''));
  };
  // A draft in the open Island holds it like a hand on it: attention never switches it away.
  const interacting = () => globalPauses.has('hover') || globalPauses.has('focus')
    || [...records.values()].some((record) => record.pauses.has('gesture')) || (!!island && dirty(island.current));
  const pauses = (record: RecordState<Slot>): PauseReason[] => {
    const current = record === presented;
    return [
      ...(!current ? ['inactive' as const] : []),
      ...(lease === null ? ['no-host' as const] : []),
      ...(current && !record.readable ? ['presentation-pending' as const] : []),
      // An Island opened by the user, or a slide that asks for action, keeps its time. A toast that
      // goes to the center keeps it only in an Island the person opened: it leaves for the center,
      // where its action still waits, and would never leave otherwise.
      ...(current && island && (island.reason === 'user' || (requiresAction(record) && !center?.takes(record))) ? ['island' as const] : []),
      ...(record.action.status === 'pending' ? ['action-pending' as const] : []),
      ...(dirty(record) ? ['draft' as const] : []),
      ...globalPauses, ...record.pauses,
    ];
  };
  /** A Toaster record by id, or with `anywhere` also one that has left for the center. */
  const find = (id: string, anywhere: boolean) => records.get(id) ?? (anywhere ? centerRecords.get(id) : undefined);
  // The renderer and the agent port pass no `anywhere`: a record in the center is gone for them.
  const handleError = (handle: NotificationHandle, anywhere = false): HandleRejection | 'disposed' | undefined => {
    if (disposed) return 'disposed';
    if (typeof handle !== 'object' || handle === null || !handles.has(handle)) return 'invalid-handle';
    if (handle.controller !== identity) return 'foreign-controller';
    if (find(handle.id, anywhere)?.handle !== handle) return 'stale-handle';
    return undefined;
  };

  // Capability validation always precedes method-specific validation/mutation.
  function withRecord<Args extends unknown[], Result>(action: (record: RecordState<Slot>, ...args: Args) => Result, anywhere = false) {
    return (handle: NotificationHandle, ...args: Args) => {
      const error = handleError(handle, anywhere);
      return error ? reject(error) : action(find(handle.id, anywhere)!, ...args);
    };
  }

  function diagnostic(diagnosticValue: Diagnostic): void {
    const value = freeze({ ...diagnosticValue });
    enqueue([{ type: 'diagnostic', source: 'system', diagnostic: value }]);
  }
  function failure(code: Diagnostic['code'], source: string, error: unknown, handle?: NotificationHandle): void {
    diagnostic({ code, source, message: `${source} failed`, error, ...(handle ? { handle } : {}) });
  }
  function notifyListeners(set: Set<() => void>, source: string): void {
    for (const listener of [...set]) {
      if (!set.has(listener)) continue;
      try { listener(); } catch (error) {
        failure('listener-error', source, error);
      }
    }
  }
  function announce(deliveries: readonly Delivery[]): Announcement<Slot> {
    const moved = moves.length ? freeze(moves) : EMPTY;
    moves = [];
    return { deliveries, snapshot: rendererSnapshot, closedBy: islandClosedBy, moved, center: center && centerWatchers ? watched(center) : null };
  }
  function watched(hook: CenterHook<Slot>): CenterCommit<Slot> {
    const views: CenterRecordView<Slot>[] = [];
    for (const record of centerRecords.values()) {
      views.push(freeze({ handle: record.handle, content: record.content, action: record.action, authors: record.form?.authors ?? null }));
    }
    return freeze({ memory: hook.reader.memory(), records: freeze(views) });
  }
  function enqueue(deliveries: readonly Delivery[], notify = false, at = clock.now(), final = false, release = false): void {
    // Taken now: by the time a queued batch runs, a listener may have committed again.
    const announcement = notify ? announce(deliveries) : null;
    batches.push(() => {
      if (announcement) {
        announced = announcement;
        notifyListeners(listeners, 'subscribe');
        announced = null;
      }
      for (const delivery of deliveries) {
        if ('callback' in delivery) {
          try { delivery.callback(); } catch (error) {
            failure('callback-error', delivery.source, error, delivery.handle);
          }
          continue;
        }
        const event: SemanticEvent = freeze({ ...delivery, controller: identity, sequence: ++eventSequence,
          at: release ? clock.now() : at });
        for (const listener of [...eventListeners]) {
          if (!eventListeners.has(listener)) continue;
          try { listener(event); } catch (error) {
            if (event.type !== 'diagnostic') failure('listener-error', 'onEvent', error);
          }
        }
        if (event.type === 'diagnostic') {
          try { options.onDiagnostic?.(event.diagnostic); } catch { /* No recursive diagnostics. */ }
        }
      }
      // Close-callback diagnostics are queued before disposal releases observers.
      if (final) enqueue([{ type: 'disposed', source: 'system' }], false, at, false, true);
      if (release) {
        listeners.clear(); eventListeners.clear();
        for (const set of operationSubscriptions.keys()) set.clear();
        operationSubscriptions.clear();
      }
    });
    if (delivering) return;
    delivering = true;
    try {
      let batch: (() => void) | undefined;
      while ((batch = batches.shift())) batch();
    } finally { delivering = false; }
  }
  function settle(): number {
    const now = clock.now();
    for (const record of records.values()) {
      if (record.activeSince !== null && record.remaining !== null) {
        record.remaining = Math.max(0, record.remaining - Math.max(0, now - record.activeSince));
        record.activeSince = now;
      }
    }
    return now;
  }
  function stopTimer(): void {
    ++timerEpoch;
    cancelTimer?.();
    cancelTimer = null;
  }
  function schedule(now: number): void {
    stopTimer();
    let deadline = Infinity;
    for (const record of records.values()) {
      const active = record.remaining !== null && pauses(record).length === 0 && !disposed;
      record.activeSince = active ? now : null;
      if (active) deadline = Math.min(deadline, now + record.remaining!);
    }
    if (!Number.isFinite(deadline)) return;
    const epoch = timerEpoch;
    cancelTimer = clock.schedule(deadline, () => {
      if (disposed || epoch !== timerEpoch) return;
      const at = settle();
      const due = [...records.values()].filter((record) => record.activeSince !== null && record.remaining === 0);
      const deliveries: Delivery[] = [];
      // A toast that goes to the center leaves for it instead of closing.
      for (const record of due) {
        if (center?.takes(record)) toCenter(record, 'system', deliveries);
        else remove(record, 'timeout', deliveries, 'system');
      }
      // An early delivery only rearms; a late delivery closes exactly the due generations.
      if (due.length) commit(deliveries, at);
      else schedule(at);
    });
  }
  function publish(): void {
    const current = [...records.values()];
    const notifications = freeze(current.map((record) => freeze({
      handle: record.handle, kind: record.kind, content: record.content, priority: record.priority,
      occurrences: record.occurrences, location: record === presented ? 'current' as const : 'stack' as const,
      remainingMs: record.remaining, pauseReasons: freeze(pauses(record)), operation: record.operation?.getSnapshot() ?? null, action: record.action,
      draft: dirty(record),
    })));
    snapshot = freeze({ controller: identity, revision, disposed, notifications,
      stack: freeze(stackOrder().map((record) => record.handle)),
      island: island ? freeze({ open: true, reason: island.reason, current: island.current.handle, source: island.source }) : COLLAPSED,
      overflow: freeze({ count: overflow, pending: overflow > 0 }),
    });
    rendererSnapshot = freeze({ ...snapshot,
      presentation: presented ? freeze({ handle: presented.handle, token: presented.presentation, readable: presented.readable }) : null,
      focusRequest,
      forms: freeze(current.flatMap((record) => {
        const form = formOf(record);
        return form ? [freeze({ handle: record.handle, values: form.values, errors: form.errors, authors: form.authors })] : [];
      })),
      announcements: freeze({ overflowCount: overflowAnnounced,
        notifications: freeze(current.map((record) => freeze({
          handle: record.handle, queued: record.queuedAnnounced, firstPresentation: record.firstAnnounced,
          occurrences: record.occurrencesAnnounced, action: record.actionAnnounced ?? null, operation: record.operation ? freeze({
            token: record.operation.getSnapshot().token, phases: freeze([...record.operationAnnounced]),
          }) : null,
        }))),
      }),
    });
  }
  function commit(deliveries: readonly Delivery[] = [], now = clock.now(), final = false): void {
    present();
    schedule(now);
    armSummon(now);
    armAttention(now);
    ++revision;
    publish();
    enqueue(deliveries, true, now, final);
  }
  // Every state mutation settles the old budget, publishes once, then delivers.
  // The presented record is derived inside that transaction, before subscribers can reenter.
  function mutate(apply: (deliveries: Delivery[]) => void, final = false) {
    const now = settle();
    const deliveries: Delivery[] = [];
    apply(deliveries);
    commit(deliveries, now, final);
    return APPLIED;
  }
  function assign(record: RecordState<Slot>): void {
    record.readable = false;
    record.presentation = lease === null ? null : token() as PresentationToken;
  }
  function retire(record: RecordState<Slot>): void {
    record.presentation = null;
    record.readable = false;
    record.pauses.clear();
    if (focused === record.handle) focused = null;
    if (focusRequest?.target.kind === 'notification' && focusRequest.target.handle === record.handle) focusRequest = null;
  }
  /** A change of the presented record mints a new presentation token; its predecessor keeps its budget. */
  function present(): void {
    const next = island ? island.current : newest();
    if (next === presented) return;
    if (presented) retire(presented);
    presented = next;
    if (next) assign(next);
  }
  function stopAttention(): void {
    ++attentionEpoch;
    cancelAttention?.();
    cancelAttention = null;
  }
  /** Newest candidate wins: a new nomination replaces the pending one. */
  function nominate(record: RecordState<Slot>, now: number): void {
    if (wantsAttention(record)) attention = { record, due: now + (hostDelay ?? options.attentionDelay ?? ATTENTION_DELAY), waiting: false };
  }
  function armAttention(now: number): void {
    stopAttention();
    const candidate = attention;
    if (!candidate || disposed) return;
    // Without a host nothing has landed yet: wait without allocating a timer.
    if (lease === null) { candidate.waiting = true; return; }
    if (candidate.waiting) {
      if (interacting()) return;
      candidate.waiting = false;
      candidate.due = now + (hostDelay ?? options.attentionDelay ?? ATTENTION_DELAY);
    }
    const epoch = attentionEpoch;
    cancelAttention = clock.schedule(candidate.due, () => {
      if (disposed || epoch !== attentionEpoch || attention !== candidate) return;
      const at = clock.now();
      if (at < candidate.due) { armAttention(at); return; }
      cancelAttention = null;
      // Expiry during hover/focus/gesture waits; the next release restarts the delay. An agent's
      // pending request goes first: reaching its record restarts the delay as well.
      if (interacting() || summoned) { candidate.waiting = true; return; }
      attention = null;
      const record = candidate.record;
      if (!wantsAttention(record) || island?.current === record) return;
      mutate(() => {
        if (island) { island.current = record; island.source = 'system'; }
        else island = { reason: 'attention', current: record, source: 'system' };
      });
    });
  }
  const delay = () => hostDelay ?? options.attentionDelay ?? ATTENTION_DELAY;
  /** Navigation: reaching the pending auto-open's record fulfils it, any other restarts its delay. */
  function reach(record: RecordState<Slot>, source: ChangeSource): void {
    if (island) { island.current = record; island.source = source; }
    else island = { reason: 'attention', current: record, source };
    if (attention?.record === record) attention = null;
    else if (attention) { attention.waiting = false; attention.due = clock.now() + delay(); }
  }
  function stopSummon(): void {
    ++summonEpoch;
    cancelSummon?.();
    cancelSummon = null;
  }
  function summon(record: RecordState<Slot>): 'shown' | 'waiting' | 'unchanged' {
    // The newest request wins, as among auto-open candidates.
    const replaced = summoned !== null;
    summoned = null;
    stopSummon();
    if (island?.current === record) {
      // An auto-open held back for the replaced request may go ahead.
      if (replaced) armAttention(clock.now());
      return 'unchanged';
    }
    // A busy person is never interrupted: the request waits for the end of the interaction.
    if (interacting()) {
      summoned = { record, bring: null, due: 0, waiting: true };
      return 'waiting';
    }
    // Only an agent asks for a person; without its step the Island would not have opened.
    mutate(() => reach(record, 'agent'));
    return 'shown';
  }
  function summonCenter(record: RecordState<Slot> | null, bring: () => MutationResult): 'shown' | 'waiting' | 'unchanged' {
    const replaced = summoned !== null;
    summoned = null;
    stopSummon();
    // The same wait as the Island's: a person busy with the Toaster is not interrupted.
    if (interacting()) {
      summoned = { record, bring, due: 0, waiting: true };
      return 'waiting';
    }
    if (bring().status === 'applied') return 'shown';
    if (replaced) armAttention(clock.now());
    return 'unchanged';
  }
  /** The attention automaton's waiting rule, for an agent's request. */
  function armSummon(now: number): void {
    stopSummon();
    const request = summoned;
    if (!request) return;
    // Without a host, or a panel for the center, nobody can see it any more: the request is dropped.
    if (disposed || (request.bring ? !center?.reader.mounted() : lease === null)) { summoned = null; return; }
    if (request.waiting) {
      if (interacting()) return;
      request.waiting = false;
      request.due = now + delay();
    }
    const epoch = summonEpoch;
    cancelSummon = clock.schedule(request.due, () => {
      if (disposed || epoch !== summonEpoch || summoned !== request) return;
      const at = clock.now();
      if (at < request.due) { armSummon(at); return; }
      cancelSummon = null;
      if (interacting()) { request.waiting = true; return; }
      summoned = null;
      if (request.bring) { if (request.bring().status !== 'applied') armAttention(at); }
      else if (island?.current === request.record) armAttention(at);
      else mutate(() => reach(request.record!, 'agent'));
    });
  }
  const autoDismissing = (host: boolean | undefined) => (host ?? options.autoDismiss) !== false;
  /** Off stops every budget; on starts each one in full. */
  function setHostAutoDismiss(value: boolean | undefined): void {
    const changed = autoDismissing(value) !== autoDismissing(hostAutoDismiss);
    hostAutoDismiss = value;
    if (!changed) return;
    for (const record of records.values()) record.remaining = budget(record);
  }
  function budget(record: RecordState<Slot>): number | null {
    if (!autoDismissing(hostAutoDismiss)) return null;
    if (record.content.duration !== undefined) return record.content.duration;
    // A pending operation keeps its toast until it settles, as it does without a center.
    if (record.kind !== 'loading' && center?.takes(record)) return center.duration;
    return (record.kind === 'info' || record.kind === 'success') && !record.content.action ? 6000 : null;
  }
  /** Takes a Toaster record out of the stack, the Island, attention and an agent's request. */
  function leave(record: RecordState<Slot>, source: ChangeSource): void {
    if (island?.current === record) {
      // The next older slide, else the next newer one, else the Island closes.
      const order = stackOrder();
      const index = order.indexOf(record);
      const next = order[index + 1] ?? order[index - 1];
      // The Island moved on because this record left: whoever made it leave moved it.
      if (next) { island.current = next; island.source = source; } else collapse(source);
    }
    if (attention?.record === record) attention = null;
    if (summoned?.record === record) summoned = null;
    records.delete(record.handle.id);
  }
  /** The toast leaves for the center: no close, no event; the record stays open there. */
  function toCenter(record: RecordState<Slot>, source: ChangeSource, deliveries: Delivery[]): void {
    leave(record, source);
    retire(record);
    record.remaining = record.activeSince = null;
    centerRecords.set(record.handle.id, record);
    moves.push(freeze({ handle: record.handle, source }));
    evict(deliveries);
  }
  /** A center over its capacity closes its oldest record, which may be the one that just came. */
  function evict(deliveries: Delivery[]): void {
    const excess = center?.excess();
    if (excess) remove(excess, 'clear', deliveries, 'system');
  }
  function remove(record: RecordState<Slot>, reason: CloseReason, deliveries: Delivery[], source: ChangeSource): void {
    if (centerRecords.get(record.handle.id) === record) {
      centerRecords.delete(record.handle.id);
      if (summoned?.record === record) summoned = null;
    } else leave(record, source);
    if (record.operation) deliveries.push(record.operation.detach());
    deliveries.push({ type: 'closed', source, handle: record.handle, reason });
    if (record.onClose) {
      const onClose = record.onClose;
      const notice = freeze({ handle: record.handle, reason, source });
      deliveries.push({ callback: () => onClose(notice), source: 'onClose', handle: record.handle });
    }
  }
  function collapse(source: ChangeSource): void {
    island = null;
    islandClosedBy = source;
  }
  const close = (record: RecordState<Slot>, reason: CloseReason, source: ChangeSource) =>
    mutate((deliveries) => remove(record, reason, deliveries, source));
  // The renderer's and the agent's close: a record in the center is not theirs to close.
  const dismiss = withRecord(close);
  // The app's close reaches a record in the center too.
  const dismissAnywhere = withRecord(close, true);
  const holds = (record: RecordState<Slot>) => find(record.handle.id, true) === record;
  function forgetOverflow(deliveries: Delivery[], source: ChangeSource) {
    deliveries.push({ type: 'overflow-acknowledged', source, count: overflow });
    overflow = overflowAnnounced = 0;
    if (focusRequest?.target.kind === 'overflow') focusRequest = null;
  }
  function acknowledgeOverflow(source: ChangeSource) {
    if (disposed) return reject('disposed');
    if (!overflow) return UNCHANGED;
    return mutate((deliveries) => forgetOverflow(deliveries, source));
  }
  /** `clear()`, or the Island's clear button, which also acknowledges the missed count: nothing is left. */
  function clear(reason: 'clear' | 'clear-button', source: ChangeSource): ClearResult {
    if (disposed) return reject('disposed');
    const count = records.size;
    const acknowledge = reason === 'clear-button' && overflow > 0;
    if (count || acknowledge) {
      mutate((deliveries) => {
        for (const record of records.values()) remove(record, reason, deliveries, source);
        if (acknowledge) forgetOverflow(deliveries, source);
      });
    }
    return { status: 'cleared', count };
  }
  function subscribe<T>(set: Set<T>, listener: T): Unsubscribe {
    if (typeof listener !== 'function') throw new TypeError('Listener must be a function');
    if (disposed) return () => {};
    set.add(listener);
    return () => { set.delete(listener); };
  }
  function admit(spec: NotificationSpec<Slot>): AdmissionResult {
    if (disposed) return reject('disposed');
    const issues = validateSpec(spec);
    if (issues.length) {
      diagnostic({ code: 'invalid-input', source: 'show', message: 'Invalid notification specification' });
      return { ...reject('invalid-input'), issues };
    }
    return insert(spec);
  }
  // `toCenterNow` is the center's own `add`: the record goes straight to the center, open or not.
  function insert(spec: NotificationSpec<Slot>, initialize?: (record: RecordState<Slot>) => void, toCenterNow = false,
    source: ChangeSource = 'app'): AdmissionResult {
    if (spec.id !== undefined && (records.has(spec.id) || centerRecords.has(spec.id))) return reject('id-conflict');
    const existing = spec.dedupeKey === undefined ? undefined : [...records.values()].find((record) => record.dedupeKey === spec.dedupeKey);
    if (existing) {
      let occurrences = existing.occurrences;
      mutate((deliveries) => {
        occurrences = existing.occurrences = Math.min(Number.MAX_SAFE_INTEGER, occurrences + 1);
        deliveries.push({ type: 'deduplicated', source: 'app', handle: existing.handle, occurrences });
      });
      return { status: 'deduplicated', handle: existing.handle, occurrences };
    }
    // While the center is open, a notification that goes to it skips the Toaster altogether: no
    // toast, no presentation, no attention, nothing for the Toaster to announce, and no place in
    // its capacity. Only `track` passes `initialize`, which binds the operation.
    const direct = toCenterNow || center?.receives(spec, initialize !== undefined) === true;
    if (!direct && records.size >= 100) {
      mutate((deliveries) => {
        overflow = Math.min(Number.MAX_SAFE_INTEGER, overflow + 1);
        const overflowValue = freeze({ count: overflow, pending: true });
        deliveries.push({ type: 'overflow', source: 'app', count: overflow });
        if (options.onOverflow) deliveries.push({ callback: () => options.onOverflow!(overflowValue), source: 'onOverflow' });
      });
      return reject('capacity');
    }
    const now = settle();
    let id = spec.id;
    if (id === undefined) { do { id = `${identity}:notification-${++autoId}`; } while (records.has(id) || centerRecords.has(id)); }
    const handle = freeze({ id, controller: identity, generation: token() as Generation }) as NotificationHandle;
    handles.add(handle);
    const record: RecordState<Slot> = {
      handle: handle,
      dedupeKey: spec.dedupeKey,
      onClose: spec.onClose,
      group: spec.group,
      center: spec.center,
      data: spec.data === undefined ? undefined : copyData(spec.data),
      content: copyContent(spec),
      kind: spec.kind ?? 'info',
      priority: spec.priority ?? 'normal',
      occurrences: 1,
      remaining: null,
      activeSince: null,
      presentation: null,
      readable: false,
      everPresented: false,
      pauses: new Set(),
      queuedAnnounced: false,
      firstAnnounced: false,
      occurrencesAnnounced: 0,
      operation: null,
      operationAnnounced: new Set(),
      action: IDLE,
      form: null,
    };
    // The center learns of the record first: its budget depends on whether the center takes it.
    center?.admitted(record);
    if (direct) {
      centerRecords.set(id, record);
      initialize?.(record);
    } else {
      record.remaining = budget(record);
      records.set(id, record);
      initialize?.(record);
      nominate(record, now);
    }
    const deliveries: Delivery[] = [{ type: 'admitted', source, handle }];
    if (record.operation) {
      const operation = record.operation.getSnapshot();
      deliveries.push({ type: 'operation-started', source: 'app', handle, token: operation.token, attempt: operation.attempt });
    }
    if (direct) evict(deliveries);
    commit(deliveries, now);
    return { status: 'created', handle };
  }
  function emit(deliveries: readonly Delivery[]): void {
    if (disposed) return;
    enqueue(deliveries);
  }
  function replaceContent(record: RecordState<Slot>, content: Readonly<NotificationContent<Slot>>, kind: NotificationKind): void {
    record.content = content;
    record.kind = kind;
    record.remaining = kind === 'loading' ? null : budget(record);
    // A replacement owns a new action context; old completions cannot close it.
    record.action = IDLE;
    if (record === presented) assign(record);
    // A runner phase (terminal result or new attempt) is evaluated like an admission; a record in
    // the center is not the Toaster's to bring forward.
    if (records.get(record.handle.id) === record) nominate(record, clock.now());
    if (focusRequest?.target.kind === 'notification' && focusRequest.target.handle === record.handle &&
        focusRequest.target.control === 'action' && !content.action) focusRequest = null;
  }
  function track<T>(source: OperationSource<T, Signal>, input: TrackOptions<T, Slot, Signal>): OperationHandle<T> {
    const factory = typeof source === 'function' ? source : null;
    let sourceThen: PromiseLike<T>['then'] | undefined;
    if (!factory && (source === null || typeof source !== 'object' || typeof (sourceThen = source.then) !== 'function')) {
      throw new TypeError('Operation source must be a factory or thenable');
    }
    const issues = validateTrackOptions(input, factory !== null);
    // Invalid presentation options cannot suppress a valid business source. Read
    // only data properties here; validation never executes option accessors.
    const field = (key: keyof TrackOptions<T, Slot, Signal>): unknown => input && typeof input === 'object'
      ? Object.getOwnPropertyDescriptor(input, key)?.value : undefined;
    const cancelValue = field('cancel');
    const cancelCallback = !factory && typeof cancelValue === 'function' ? cancelValue as (reason: unknown) => void : null;
    const classifierValue = field('isCancellation');
    const classifier = typeof classifierValue === 'function' ? classifierValue as NonNullable<TrackOptions<T, Slot, Signal>['isCancellation']> : null;
    const config = issues.length ? null : freeze({ ...input,
      pending: copyContent(input.pending),
      success: typeof input.success === 'function' ? input.success : copyContent(input.success),
      error: typeof input.error === 'function' ? input.error : copyContent(input.error),
      ...(input.cancelled === undefined ? {} : { cancelled: typeof input.cancelled === 'function' ? input.cancelled : copyContent(input.cancelled) }),
    });
    const subscribers = new Set<() => void>();
    let notification: NotificationHandle | null = null;
    let attached = false;
    let snapshotValue: OperationSnapshot;
    let attemptNumber = 0;
    type Attempt = {
      readonly public: OperationAttempt<T>;
      readonly context: OperationContext<Signal>;
      readonly abort: (reason?: unknown) => void;
      readonly resolve: (value: T | PromiseLike<T>) => void;
      readonly reject: (reason: unknown) => void;
      status: OperationStatus;
      cancelRequested: boolean;
    };
    function createAttempt(): Attempt {
      const cancellation = dependencies.createCancellation();
      const context = freeze({ signal: cancellation.signal, token: token() as OperationAttemptToken, attempt: ++attemptNumber });
      let resolve!: Attempt['resolve'];
      let fail!: Attempt['reject'];
      const result = new Promise<T>((fulfill, rejectResult) => { resolve = fulfill; fail = rejectResult; });
      const attempt: Attempt = {
        public: freeze({ token: context.token, attempt: context.attempt, result }), context,
        abort: cancellation.abort, resolve, reject: fail, status: 'pending', cancelRequested: false,
      };
      // Observe both branches without altering the public promise's value/reason.
      // The derived internal chain is handled as well, even if a platform port fails.
      void result.then((value) => finish(attempt, 'fulfilled', value), (error: unknown) => finish(attempt, 'rejected', error))
        .catch((error: unknown) => {
          if (!disposed) failure('callback-error', 'operation-settlement', error);
        });
      return attempt;
    }
    const first = createAttempt();
    let current = first;
    function getSnapshot(): OperationSnapshot {
      const next = {
        token: current.context.token, attempt: current.context.attempt, status: current.status,
        cancelRequested: current.cancelRequested,
        canCancel: !disposed && current.status === 'pending' && !current.cancelRequested && (!!factory || !!cancelCallback),
        canRetry: !disposed && !!factory && current.status !== 'pending',
        notification: attached && !disposed ? notification : null,
      };
      if (!snapshotValue || Object.keys(next).some((key) => next[key as keyof OperationSnapshot] !== snapshotValue[key as keyof OperationSnapshot])) {
        snapshotValue = freeze(next);
      }
      return snapshotValue;
    }
    const notify: Delivery = { source: 'operation.subscribe',
      callback: () => notifyListeners(subscribers, 'operation.subscribe') };
    function live(attempt: Attempt): RecordState<Slot> | undefined {
      if (disposed || current !== attempt || !attached || !notification) return undefined;
      // A record in the center is live: its operation goes on there.
      const record = find(notification.id, true);
      return record?.handle === notification && record.operation === binding ? record : undefined;
    }
    function run(attempt: Attempt): void {
      // Validate and assimilate the same then method once, preserving its receiver.
      // Reading a user accessor again could replace the business outcome.
      try { attempt.resolve(factory ? factory(attempt.context) : { then: sourceThen!.bind(source) }); }
      catch (error) { attempt.reject(error); }
    }
    function deliver(deliveries: Delivery[], apply?: () => void): void {
      if (apply) {
        const now = settle();
        apply();
        commit(deliveries, now);
      } else emit(deliveries);
    }
    function finish(attempt: Attempt, initialStatus: 'fulfilled' | 'rejected', value: unknown): void {
      attempt.status = initialStatus;
      if (initialStatus === 'rejected') {
        try {
          const cancelled = classifier ? classifier(value, attempt.context) === true
            : attempt.cancelRequested && value !== null && typeof value === 'object' && 'name' in value && value.name === 'AbortError';
          if (cancelled) attempt.status = 'cancelled';
        } catch (error) {
          if (!disposed) failure('cancellation-error', 'isCancellation', error);
        }
      }
      let content: Readonly<NotificationContent<Slot>> | undefined;
      if (live(attempt) && config) {
        const status = attempt.status;
        const fallback = status === 'fulfilled' ? options.messages?.operationSuccess ?? 'Completed'
          : status === 'cancelled' ? options.messages?.operationCancelled ?? 'Cancelled'
            : options.messages?.operationError ?? 'Something went wrong';
        try {
          const mapper = status === 'fulfilled' ? config.success : status === 'cancelled' ? config.cancelled : config.error;
          const mapped = typeof mapper === 'function' ? mapper(value as T) : mapper ?? { title: fallback };
          if (validateContent(mapped).length) throw new TypeError('Invalid terminal notification content');
          content = copyContent(mapped);
        } catch (error) {
          content = freeze({ title: fallback, announcementPriority: 'polite' });
          if (!disposed) failure('mapper-error', `track.${status}`, error, notification ?? undefined);
        }
      }
      // User mappers, classifiers and diagnostic listeners are reentrant.
      const record = live(attempt);
      const uiApplied = !!record && !!content;
      const deliveries: Delivery[] = [
        ...(current === attempt ? [notify] : []),
        // The outcome belongs to nobody, whoever started or retried the attempt.
        { type: 'operation-settled', source: 'system', handle: notification, token: attempt.context.token, status: attempt.status, uiApplied },
      ];
      deliver(deliveries, record && content ? () => replaceContent(record, content,
        attempt.status === 'fulfilled' ? 'success' : attempt.status === 'cancelled' ? 'warning' : 'error') : undefined);
    }
    function requestCancellation(attempt: Attempt, reason: unknown, by: ChangeSource): void {
      attempt.cancelRequested = true;
      const record = live(attempt);
      const deliveries: Delivery[] = [notify, { type: 'cancellation-requested', source: by, handle: notification, token: attempt.context.token }];
      deliver(deliveries, record ? () => {
        record.content = patchContent(record.content, { title: options.messages?.cancellationRequested ?? 'Cancellation requested' });
      } : undefined);
      try {
        attempt.abort(reason);
        cancelCallback?.(reason);
      } catch (error) {
        if (!disposed) failure('cancellation-error', 'cancel', error, notification ?? undefined);
      }
    }
    function cancellationReason(): Error {
      const error = new Error('Cancellation requested');
      error.name = 'AbortError';
      return error;
    }
    function cancel(reason: unknown = cancellationReason(), by: ChangeSource): CancelResult {
      if (disposed) return reject('disposed');
      if (current.status !== 'pending') return { status: 'unchanged', reason: 'settled' };
      if (!factory && !cancelCallback) return reject('not-cancellable');
      if (current.cancelRequested) return { status: 'unchanged', reason: 'already-requested' };
      requestCancellation(current, reason, by);
      return { status: 'requested' };
    }
    function start(restart: boolean, by: ChangeSource): AttemptStartResult<T> {
      if (disposed) return reject('disposed');
      if (!factory) return reject('not-retryable');
      if (current.status === 'pending' && !restart) return reject('already-pending');
      const previous = current;
      const next = createAttempt();
      current = next; // Invalidate old ownership before any observer or abort callback.
      const record = live(next);
      const deliveries: Delivery[] = [notify, { type: 'operation-started', source: by, handle: notification, token: next.context.token, attempt: next.context.attempt }];
      deliver(deliveries, record && config ? () => {
        record.operationAnnounced.clear();
        replaceContent(record, config.pending, 'loading');
      } : undefined);
      // Only `restart()` finds the previous attempt pending, and only the app holds the handle.
      if (previous.status === 'pending' && !previous.cancelRequested) requestCancellation(previous, cancellationReason(), by);
      run(next);
      return { status: 'started', attempt: next.public };
    }
    const binding: OperationBinding = {
      getSnapshot, retry: (by) => start(false, by), cancel,
      detach: () => { attached = false; return notify; },
    };
    let admission: OperationAdmissionResult;
    if (disposed) admission = reject('disposed');
    else if (!config) {
      admission = { ...reject('invalid-input'), issues };
      diagnostic({ code: 'invalid-input', source: 'track', message: 'Invalid operation options' });
    } else {
      const admitted = insert({ ...config.pending, ...config, kind: 'loading' }, (record) => {
        notification = record.handle;
        attached = true;
        record.operation = binding;
      });
      // No dedupe key can reach this path (validated TrackOptions).
      if (admitted.status === 'deduplicated') throw new Error('Tracked operation cannot be deduplicated');
      admission = admitted;
    }
    if (admission.status === 'rejected') emit([{ type: 'operation-started', source: 'app', handle: null, token: first.context.token, attempt: 1 }]);
    run(first);
    return freeze({ ...first.public, admission: freeze(admission), getSnapshot,
      subscribe(listener: () => void) {
        const unsubscribe = subscribe(subscribers, listener);
        if (subscribers.size) operationSubscriptions.set(subscribers, notify);
        return () => { unsubscribe(); if (!subscribers.size) operationSubscriptions.delete(subscribers); };
      },
      cancel: (reason?: unknown) => cancel(reason, 'app'), retry: () => start(false, 'app'), restart: () => start(true, 'app'),
    });
  }

  const controller = freeze<CloudletController<Slot, Signal>>({
    show: (spec) => admit(spec),
    track,
    update: withRecord((record, patch: NotificationPatch<Slot>) => {
      const handle = record.handle;
      const issues = validatePatch(patch);
      if (issues.length) {
        diagnostic({ code: 'invalid-input', source: 'update', message: 'Invalid notification patch', handle });
        return { ...reject('invalid-input'), issues };
      }
      if (record.action.status === 'pending' && Object.prototype.hasOwnProperty.call(patch, 'action')) return reject('action-pending');
      if (record.operation && (Object.prototype.hasOwnProperty.call(patch, 'kind') ||
          (record.operation.getSnapshot().status === 'pending' && Object.prototype.hasOwnProperty.call(patch, 'duration')))) return reject('operation-owned');
      const content = patchContent(record.content, patch);
      const kind = patch.kind ?? record.kind;
      const priority = patch.priority ?? record.priority;
      const durationChanged = Object.prototype.hasOwnProperty.call(patch, 'duration');
      if (content === record.content && kind === record.kind && priority === record.priority && !durationChanged &&
          !(Object.prototype.hasOwnProperty.call(patch, 'action') && record.action.status === 'failed')) return UNCHANGED;
      return mutate((deliveries) => {
        const previousBudget = budget(record);
        record.content = content;
        if (Object.prototype.hasOwnProperty.call(patch, 'action')) record.action = IDLE;
        record.kind = kind;
        record.priority = priority;
        const nextBudget = budget(record);
        if (durationChanged || previousBudget !== nextBudget) record.remaining = nextBudget;
        if (focusRequest?.target.kind === 'notification' && focusRequest.target.handle === handle && focusRequest.target.control === 'action' && !content.action) focusRequest = null;
        if (attention?.record === record && !wantsAttention(record)) attention = null;
        deliveries.push({ type: 'updated', source: 'app', handle });
      });
    }, true),
    getHandle: (id) => !disposed && typeof id === 'string' ? find(id, true)?.handle : undefined,
    dismiss: (handle) => dismissAnywhere(handle, 'programmatic', 'app'),
    clear: () => clear('clear', 'app'),
    requestFocus(target: FocusTarget = { kind: 'anchor' }) {
      if (disposed) return reject('disposed');
      if (target?.kind === 'notification') {
        const error = handleError(target.handle, true);
        if (error) return reject(error);
      }
      if (!lease) return reject('no-host');
      if (!target || !['anchor', 'notification', 'overflow'].includes(target.kind)) return reject('unavailable');
      if (target.kind === 'notification') {
        // A record in the center is never presented.
        const record = find(target.handle.id, true)!;
        if (record !== presented) return reject('not-visible');
        if (target.control !== undefined && !['action', 'close'].includes(target.control)) return reject('unavailable');
        if (target.control === 'action' && !record.content.action) return reject('unavailable');
        // Card controls exist only inside the open Island; the collapsed pill has none.
        if (target.control !== undefined && !island) return reject('not-visible');
      }
      if (target.kind === 'overflow' && !overflow) return reject('unavailable');
      mutate(() => {
        const copied: FocusTarget = target.kind === 'notification'
          ? freeze({ kind: target.kind, handle: target.handle, ...(target.control ? { control: target.control } : {}) })
          : freeze({ kind: target.kind });
        focusRequest = freeze({ token: token() as FocusRequestToken, target: copied });
      });
      return { status: 'requested' };
    },
    acknowledgeOverflow: () => acknowledgeOverflow('app'),
    getSnapshot: () => snapshot,
    getServerSnapshot: () => SERVER,
    subscribe: (listener) => subscribe(listeners, listener),
    onEvent: (listener) => subscribe(eventListeners, listener),
    dispose() {
      if (disposed) return;
      mutate((deliveries) => {
        disposed = true;
        for (const record of records.values()) remove(record, 'dispose', deliveries, 'system');
        for (const record of centerRecords.values()) remove(record, 'dispose', deliveries, 'system');
        // Detached/admission-rejected handles also lose their capabilities.
        for (const notify of operationSubscriptions.values()) if (!deliveries.includes(notify)) deliveries.push(notify);
        lease = lastLease = null;
        if (island) collapse('system');
        attention = null;
        stopAttention();
        summoned = null;
        stopSummon();
        focusRequest = null;
        globalPauses.clear();
        overflow = overflowAnnounced = 0;
      }, true);
    },
  });

  publish();
  kernels.set(controller, freeze<ControllerKernel<Slot>>({
    options, clock, records, centerRecords, globalPauses, subscribe: controller.subscribe, onEvent: controller.onEvent,
    get disposed() { return disposed; },
    get presented() { return presented; },
    get rendererSnapshot() { return rendererSnapshot; },
    get overflow() { return overflow; },
    get lease() { return lease; }, set lease(value) { lease = value; },
    get lastLease() { return lastLease; }, set lastLease(value) { lastLease = value; },
    get hostDelay() { return hostDelay; }, set hostDelay(value) { hostDelay = value; },
    get hostAutoDismiss() { return hostAutoDismiss; }, set hostAutoDismiss(value) { hostAutoDismiss = value; },
    get island() { return island; }, set island(value) { island = value; },
    get center() { return center; }, set center(value) { center = value; },
    get announced() { return announced; },
    watchCenter() {
      ++centerWatchers;
      let held = true;
      return () => { if (held) { held = false; --centerWatchers; } };
    },
    collapse,
    get attention() { return attention; }, set attention(value) { attention = value; },
    get focusRequest() { return focusRequest; }, set focusRequest(value) { focusRequest = value; },
    get focused() { return focused; }, set focused(value) { focused = value; },
    get overflowAnnounced() { return overflowAnnounced; }, set overflowAnnounced(value) { overflowAnnounced = value; },
    interacting, dirty, reach, summon, summonCenter,
    token, diagnostic, failure, mutate, commit, settle, assign, newest, formOf, handleError, withRecord,
    autoDismissing, setHostAutoDismiss, dismiss, holds, close, toCenter, remove,
    admitToCenter: (spec, source) => insert(spec, undefined, true, source), acknowledgeOverflow, clear,
    reportRendererLoadError(error) {
      if (!disposed) diagnostic({ code: 'renderer-load-error', source: 'Toaster', message: 'Toaster renderer failed to load', error });
    },
  }) as ControllerKernel<unknown>);
  return controller;
}
