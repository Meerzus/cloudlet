/** Package-private contracts; never exported from the package entrypoint. */
import type { ClearResult, CloudletController, ControllerOptions, FocusTarget, MutationResult } from './controller.js';
import type { ChangeSource, Diagnostic, SemanticEvent } from './events.js';
import type { ActionAttemptToken, HandleRejection, NotificationHandle, OperationAttemptToken, Unsubscribe } from './identity.js';
import type { CloseReason } from './notifications.js';
import type { CancellationSignal } from './operations.js';
import type { ControllerSnapshot, IslandReason } from './snapshots.js';

declare const leaseBrand: unique symbol;
declare const presentationBrand: unique symbol;
declare const focusBrand: unique symbol;

export type HostLease = string & { readonly [leaseBrand]: never };
export type PresentationToken = string & { readonly [presentationBrand]: never };
export type FocusRequestToken = string & { readonly [focusBrand]: never };

export interface MonotonicClock {
  readonly now: () => number;
  /** Absolute deadline; never invokes callback synchronously. Cancellation is idempotent. */
  readonly schedule: (deadline: number, callback: () => void) => Unsubscribe;
}

export interface CancellationSource<Signal extends CancellationSignal = CancellationSignal> {
  readonly signal: Signal;
  readonly abort: (reason?: unknown) => void;
}

export interface ControllerDependencies<Signal extends CancellationSignal = CancellationSignal> {
  readonly clock: MonotonicClock;
  readonly createCancellation: () => CancellationSource<Signal>;
}

export type CreateCloudletCore = <Slot = never, Signal extends CancellationSignal = CancellationSignal>(options: ControllerOptions | undefined, dependencies: ControllerDependencies<Signal>) => CloudletController<Slot, Signal>;

/** Stable package-private lookup for controllers minted by this package instance. */
export type GetRendererBridge = <Slot, Signal extends CancellationSignal>(controller: CloudletController<Slot, Signal>) => RendererBridge<Slot>;

/** Per-attachment settings; omitted fields fall back to ControllerOptions. */
export interface HostOptions {
  /** Finite nonnegative milliseconds; overrides ControllerOptions.attentionDelay while attached. */
  readonly attentionDelay?: number;
}

/** The single presented record (`location: 'current'`) and its presentation token. */
export interface RendererPresentation {
  readonly handle: NotificationHandle;
  /** Null without an active host. */
  readonly token: PresentationToken | null;
  readonly readable: boolean;
}

export interface FocusRequest {
  readonly token: FocusRequestToken;
  readonly target: FocusTarget;
}

export type OperationAnnouncementPhase = 'started' | 'fulfilled' | 'rejected' | 'cancelled' | 'cancel-requested';

export interface NotificationAnnouncementLedger {
  readonly handle: NotificationHandle;
  readonly queued: boolean;
  readonly firstPresentation: boolean;
  readonly occurrences: number;
  readonly action: { readonly token: ActionAttemptToken; readonly status: 'pending' | 'failed' } | null;
  readonly operation: {
    readonly token: OperationAttemptToken;
    readonly phases: readonly OperationAnnouncementPhase[];
  } | null;
}

export interface AnnouncementLedgerSnapshot {
  readonly notifications: readonly NotificationAnnouncementLedger[];
  readonly overflowCount: number;
}

export type AnnouncementAcknowledgement =
  | { readonly kind: 'queued' | 'first-presentation'; readonly handle: NotificationHandle }
  | { readonly kind: 'occurrences'; readonly handle: NotificationHandle; readonly count: number }
  | { readonly kind: 'action'; readonly handle: NotificationHandle; readonly token: ActionAttemptToken; readonly status: 'pending' | 'failed' }
  | { readonly kind: 'operation'; readonly handle: NotificationHandle; readonly token: OperationAttemptToken; readonly phase: OperationAnnouncementPhase }
  | { readonly kind: 'overflow'; readonly count: number };

/** Messages from the last submit: `form` under the form, `fields` under each field. */
export interface FormErrors {
  readonly form: string | null;
  readonly fields: Readonly<Record<string, string>>;
  /**
   * The messages are what the app's `validate` returned, so they may quote what the person typed;
   * absent for the built-in messages, which never hold a value.
   */
  readonly authored?: true;
  /**
   * `validate` threw or answered nonsense: `form` is the app's configured failure message, which
   * stays with the person.
   */
  readonly broken?: true;
}

/** The values a form action holds for one record; only the renderer sees them. */
export interface FormDraft {
  readonly handle: NotificationHandle;
  readonly values: Readonly<Record<string, string>>;
  readonly errors: FormErrors;
  /** Who wrote each field last (own keys only); a field nobody wrote and without a default has none. */
  readonly authors: Readonly<Record<string, 'app' | 'user' | 'agent'>>;
}

export interface RendererSnapshot<Slot = never> extends ControllerSnapshot<Slot> {
  readonly presentation: RendererPresentation | null;
  readonly focusRequest: FocusRequest | null;
  readonly announcements: AnnouncementLedgerSnapshot;
  /** One entry per record with a form action, in notification order. */
  readonly forms: readonly FormDraft[];
}

export type AttachResult =
  | { readonly status: 'attached'; readonly lease: HostLease }
  | { readonly status: 'rejected'; readonly reason: 'disposed' | 'host-exists' | 'invalid-input' };

export type BridgeRejection = HandleRejection | 'disposed' | 'stale-lease' | 'not-current' | 'stale-presentation' | 'stale-operation-token' | 'stale-focus-request' | 'invalid-input' | 'empty' | 'island-closed';
export type BridgeResult =
  | { readonly status: 'applied' }
  | { readonly status: 'unchanged' }
  | { readonly status: 'rejected'; readonly reason: BridgeRejection };

export type PauseChange =
  | { readonly scope: 'host'; readonly reason: 'hover' | 'focus' | 'document-hidden' | 'window-blur'; readonly active: boolean }
  /** Island navigation (swipe/drag) is reported as `gesture` on the current record. */
  | { readonly scope: 'notification'; readonly handle: NotificationHandle; readonly reason: 'gesture' | 'content-transition'; readonly active: boolean };

export type RendererCloseReason = Extract<CloseReason, 'close-button' | 'swipe' | 'navigation'>;

export type ActionResult =
  | { readonly status: 'started' }
  /** A form failed `required`, `maxLength` or `validate`; the messages are in the record's draft. */
  | { readonly status: 'invalid'; readonly errors: FormErrors }
  /** `action-replaced`: the form's own `validate` put another action on the record; neither runs. */
  | { readonly status: 'rejected'; readonly reason: BridgeRejection | 'no-command' | 'already-pending' | 'action-replaced' };

export type RetryOperationResult =
  | { readonly status: 'started'; readonly token: OperationAttemptToken }
  | { readonly status: 'rejected'; readonly reason: BridgeRejection | 'not-retryable' | 'already-pending' | 'no-operation' };

export type CancelOperationResult =
  | { readonly status: 'requested' }
  | { readonly status: 'unchanged'; readonly reason: 'already-requested' | 'settled' }
  | { readonly status: 'rejected'; readonly reason: BridgeRejection | 'not-cancellable' | 'no-operation' };

export interface RendererBridge<Slot = never> {
  /** Immutable presentation fallback; user options remain controller-owned. */
  readonly renderError: string;
  /** A rejected portal has no lease. This reports without acquiring host ownership. */
  readonly reportInvalidContainer: (message: string, error?: unknown) => void;
  readonly attach: (options?: HostOptions) => AttachResult;
  readonly detach: (lease: HostLease) => BridgeResult;
  readonly getSnapshot: () => RendererSnapshot<Slot>;
  readonly getServerSnapshot: () => RendererSnapshot<Slot>;
  readonly subscribe: (listener: () => void) => Unsubscribe;
  readonly onEvent: (listener: (event: SemanticEvent) => void) => Unsubscribe;
  /** Without handle current becomes the top record. When already open only current changes. */
  readonly openIsland: (lease: HostLease, reason: IslandReason, handle?: NotificationHandle) => BridgeResult;
  readonly collapseIsland: (lease: HostLease) => BridgeResult;
  /** Overrides ControllerOptions.autoDismiss while attached; undefined restores it. */
  readonly setAutoDismiss: (lease: HostLease, value?: boolean) => BridgeResult;
  readonly navigate: (lease: HostLease, handle: NotificationHandle) => BridgeResult;
  readonly setPause: (lease: HostLease, change: PauseChange) => BridgeResult;
  readonly setFocused: (lease: HostLease, handle: NotificationHandle | null) => BridgeResult;
  readonly beginPresentation: (lease: HostLease, handle: NotificationHandle, previous: PresentationToken) =>
    | { readonly status: 'started'; readonly token: PresentationToken }
    | { readonly status: 'rejected'; readonly reason: BridgeRejection };
  readonly acknowledgePresentation: (lease: HostLease, handle: NotificationHandle, token: PresentationToken) => BridgeResult;
  readonly acknowledgeFocus: (lease: HostLease, token: FocusRequestToken, outcome: 'focused' | 'unavailable') => BridgeResult;
  readonly acknowledgeOverflow: (lease: HostLease) => BridgeResult;
  readonly acknowledgeAnnouncements: (lease: HostLease, acknowledgements: readonly AnnouncementAcknowledgement[]) => BridgeResult;
  readonly dismiss: (lease: HostLease, handle: NotificationHandle, reason: RendererCloseReason) => MutationResult | { readonly status: 'rejected'; readonly reason: 'stale-lease' };
  /** The open Island's clear button: removes every record (`reason: 'clear-button'`) and acknowledges the missed count. */
  readonly clearAll: (lease: HostLease) =>
    | { readonly status: 'cleared'; readonly count: number }
    | { readonly status: 'rejected'; readonly reason: 'disposed' | 'stale-lease' | 'island-closed' };
  /** Runs a command, or validates and submits a form. */
  readonly invokeAction: (lease: HostLease, handle: NotificationHandle) => ActionResult;
  readonly setFormValue: (lease: HostLease, handle: NotificationHandle, name: string, value: string) =>
    BridgeResult | { readonly status: 'rejected'; readonly reason: 'no-form' | 'already-pending' };
  readonly retryOperation: (lease: HostLease, handle: NotificationHandle, expected: OperationAttemptToken) => RetryOperationResult;
  readonly cancelOperation: (lease: HostLease, handle: NotificationHandle, expected: OperationAttemptToken, reason?: unknown) => CancelOperationResult;
  readonly reportDiagnostic: (lease: HostLease, diagnostic: Diagnostic) => BridgeResult;
}

/**
 * What the parts of a card can do with its record, without a host lease: run its action or submit
 * its form, write a field, retry or cancel its operation, report a slot diagnostic. The Toaster
 * builds it from its bridge and lease; the notification center's port is one.
 */
export interface CardActions {
  /** Immutable presentation fallback for a slot that failed. */
  readonly renderError: string;
  /** Runs a command, or validates and submits a form. */
  readonly invokeAction: (handle: NotificationHandle) => ActionResult;
  readonly setFormValue: (handle: NotificationHandle, name: string, value: string) =>
    BridgeResult | { readonly status: 'rejected'; readonly reason: 'no-form' | 'already-pending' };
  readonly retryOperation: (handle: NotificationHandle, expected: OperationAttemptToken) => RetryOperationResult;
  readonly cancelOperation: (handle: NotificationHandle, expected: OperationAttemptToken, reason?: unknown) => CancelOperationResult;
  readonly reportDiagnostic: (diagnostic: Diagnostic) => BridgeResult;
}

/** How a person clears one record of the notification center: its close button or a swipe. */
export type CenterCloseReason = Extract<CloseReason, 'close-button' | 'swipe'>;

/**
 * The notification center's own interface into the core: what its cards do, always on behalf of
 * the person (`source: 'user'`). It reaches exactly the records the center lists: those that have
 * left the Toaster for the center and live toasts that go to it; any other handle is
 * `stale-handle`. It holds no host lease and touches nothing of the Toaster's host.
 */
export interface CenterPort extends CardActions {
  /** Calls the listener when the center's snapshot or a draft of one of its forms changes. */
  readonly subscribe: (listener: () => void) => Unsubscribe;
  /**
   * One draft per listed record with a form action, in the center's order; the same array while
   * no draft changes. The server has none.
   */
  readonly forms: () => readonly FormDraft[];
  /** Clears one listed record: one `closed` with the reason and `source: 'user'`. */
  readonly dismiss: (handle: NotificationHandle, reason: CenterCloseReason) => MutationResult;
  /** Opens or closes the center as the person. */
  readonly setOpen: (open: boolean) => MutationResult;
  /**
   * Who opened or closed the center last; null before the first time. The panel moves focus to its
   * heading when it opens, except when an agent opened it: an agent never moves the person's focus.
   */
  readonly openedBy: () => ChangeSource | null;
  /**
   * Expands or collapses a group of the snapshot as the person: one commit without events, the
   * snapshot's `expanded` changed. A key no group of two entries or more has is `stale-handle` (the
   * group left or shrank to one), a key that is not a string or a flag that is not a boolean
   * `invalid-input`, the state it already has `unchanged`.
   */
  readonly setExpanded: (key: string, expanded: boolean) => MutationResult;
  /**
   * Clears every entry of a group of the snapshot, live toasts included, in one commit: `closed`
   * with `clear-button` from `user` for each. A key no group has clears nothing (`count: 0`).
   */
  readonly clearGroup: (key: string) => ClearResult;
  /** Clears the whole center as the person: `closed` with `clear-button` from `user` for each. */
  readonly clearAll: () => ClearResult;
  /**
   * Marks a mounted `NotificationCenter` panel until the returned function is called (once; again
   * does nothing). The center counts as mounted while one mark or more is held; the first mark and
   * the end of the last each publish a commit without events. Nothing a person sees changes.
   */
  readonly mountPanel: () => Unsubscribe;
}
