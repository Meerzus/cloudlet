import type { NotificationCenterController, NotificationCenterEntry, NotificationCenterGroup } from './contracts/center.js';
import type { CloudletController } from './contracts/controller.js';
import type { ChangeSource } from './contracts/events.js';
import type { NotificationHandle } from './contracts/identity.js';
import type { FormErrors } from './contracts/internal.js';
import type { CommandAction, FormAction, FormFieldKind, FormInputMode, NotificationContent, NotificationKind, Priority } from './contracts/notifications.js';
import type { CancellationSignal, OperationSnapshot, OperationStatus } from './contracts/operations.js';
import type { ActionSnapshot, NotificationLocation, NotificationSnapshot, PauseReason } from './contracts/snapshots.js';
import {
  createToasterPort, type CenterReading, type CenterSteps, type FormReading, type PortCommit, type ToasterPort, type ToasterReading,
} from './core/agent-port.js';

// The Toaster's side of the agent bridge. Its protocol types are declared here structurally:
// this package never imports the bridge package, not even its types.

/**
 * One record of an agent snapshot, as the bridge reads it.
 *
 * @experimental The protocol may change before the bridge reaches 1.0.
 */
export type AgentEntryShape = {
  readonly ref: string;
  readonly component: string;
  readonly actions: readonly string[];
  readonly [key: string]: unknown;
};

/**
 * A cancellation signal as the bridge hands it out; an `AbortSignal` at runtime.
 *
 * @experimental The protocol may change before the bridge reaches 1.0.
 */
export interface AgentSignalShape {
  readonly aborted: boolean;
  readonly reason: unknown;
  readonly throwIfAborted: () => void;
  readonly addEventListener: (type: 'abort', listener: () => void, options?: { readonly once?: boolean }) => void;
  readonly removeEventListener: (type: 'abort', listener: () => void) => void;
}

/**
 * A value a step may return to the agent.
 *
 * @experimental The protocol may change before the bridge reaches 1.0.
 */
export type AgentValueShape = string | number | boolean | null | readonly AgentValueShape[] | { readonly [key: string]: AgentValueShape };

/**
 * What a step may do: on its own, with approval, or never.
 *
 * @experimental The protocol may change before the bridge reaches 1.0.
 */
export type AgentPermissionShape = 'allow' | 'confirm' | 'deny';

/**
 * A step as the bridge hands it to a component.
 *
 * @experimental The protocol may change before the bridge reaches 1.0.
 */
export interface AgentStepCallShape {
  readonly ref: string;
  readonly action: string;
  readonly args: readonly unknown[];
}

/**
 * How a person names what a step acts on, for the bridge's messages.
 *
 * @experimental The protocol may change before the bridge reaches 1.0.
 */
export interface AgentStepNamesShape {
  readonly target: string;
  readonly within?: string;
}

/**
 * A component's answer to the bridge's `check`.
 *
 * @experimental The protocol may change before the bridge reaches 1.0.
 */
export type AgentStepCheckShape =
  | { readonly available: true; readonly permission: AgentPermissionShape; readonly names?: AgentStepNamesShape }
  | { readonly available: false; readonly message?: string };

/**
 * What the bridge's `run` receives besides the step.
 *
 * @experimental The protocol may change before the bridge reaches 1.0.
 */
export interface AgentRunContextShape {
  readonly signal: AgentSignalShape;
  readonly approved: 'allow' | 'confirm';
}

/**
 * A component's answer to the bridge's `run`.
 *
 * @experimental The protocol may change before the bridge reaches 1.0.
 */
export type AgentRunOutcomeShape =
  | { readonly status: 'done'; readonly result?: AgentValueShape; readonly gone?: boolean }
  | { readonly status: 'failed'; readonly message: string }
  | { readonly status: 'unavailable'; readonly message?: string }
  | { readonly status: 'stale' };

/**
 * A component's answer to the bridge's `summon`.
 *
 * @experimental The protocol may change before the bridge reaches 1.0.
 */
export type AgentSummonOutcomeShape = boolean | { readonly reached: boolean; readonly note: string };

/**
 * One change a component reports to the bridge's subscribers: what changed on which record and who
 * changed it.
 *
 * @experimental The protocol may change before the bridge reaches 1.0.
 */
export interface AgentChangeShape {
  readonly ref: string;
  readonly component: string;
  readonly label?: string;
  readonly key: string;
  readonly value: AgentValueShape;
  readonly previous: AgentValueShape;
  readonly reason?: string;
  readonly source: 'user' | 'agent' | 'app' | 'system';
}

/**
 * What a component's verbs do, by kind of record: each verb with a line or two for an agent.
 *
 * @experimental The protocol may change before the bridge reaches 1.0.
 */
export interface AgentVerbsShape {
  readonly [component: string]: { readonly [verb: string]: string };
}

/**
 * What a component hands to the bridge's `connect`. `check` and `run` come together, `summon` is
 * optional, and a read-only component leaves all three out.
 *
 * @experimental The protocol may change before the bridge reaches 1.0.
 */
export interface AgentComponentShape<Entry extends AgentEntryShape = AgentEntryShape> {
  readonly protocol: 1;
  readonly name: string;
  snapshot(): readonly Entry[];
  subscribe(listener: (changes?: readonly AgentChangeShape[]) => void): () => void;
  readonly check?: (step: AgentStepCallShape) => AgentStepCheckShape;
  readonly run?: (step: AgentStepCallShape, context: AgentRunContextShape) => AgentRunOutcomeShape | PromiseLike<AgentRunOutcomeShape>;
  readonly summon?: (step: AgentStepCallShape) => AgentSummonOutcomeShape;
  readonly verbs?: AgentVerbsShape;
}

/**
 * The Toaster's own record: the Island, the count and the overflow.
 *
 * @experimental The protocol may change before the bridge reaches 1.0.
 */
export type ToasterEntry = {
  readonly ref: string;
  readonly component: 'toaster';
  /** `open`, `close`, `clear`, `acknowledge`, by state. */
  readonly actions: readonly string[];
  readonly island: {
    readonly open: boolean;
    /** `ref` of the notification the open Island shows; null while closed. */
    readonly current: string | null;
  };
  readonly count: number;
  readonly overflow: { readonly count: number; readonly pending: boolean };
  /** A mounted `Toaster` renders this controller. */
  readonly mounted: boolean;
};

/**
 * A form field as a reader sees it. Its value, default and placeholder stay inside Cloudlet.
 *
 * @experimental The protocol may change before the bridge reaches 1.0.
 */
export type FormFieldEntry = {
  readonly name: string;
  readonly label: string;
  readonly kind: FormFieldKind;
  readonly required: boolean;
  /** null when the field sets no limit. */
  readonly maxLength: number | null;
  /** null when the field sets no input mode. */
  readonly inputMode: FormInputMode | null;
  /** The field holds non-blank text. */
  readonly filled: boolean;
  /**
   * Who wrote the value last: `app` (the field's default), `user` (the person) or `agent`; null
   * while nobody has and there is no default. An agent can't `fill` a field the person wrote.
   */
  readonly filledBy: 'app' | 'user' | 'agent' | null;
  /**
   * Why the last submit stopped at this field, if it did: the built-in message for a required or
   * too long field, and a fixed phrase when the form's own `validate` did not accept it, because
   * that text may quote what the person typed.
   */
  readonly error: string | null;
};

/**
 * A notification's primary action.
 *
 * @experimental The protocol may change before the bridge reaches 1.0.
 */
export type ActionEntry = {
  readonly kind: 'command' | 'link' | 'form';
  /** The label the application gave the action. */
  readonly label: string;
  readonly status: 'idle' | 'pending' | 'failed';
  /**
   * Why the last attempt failed; null unless `status` is `failed`. For a form it is always
   * `Action failed`: the app's own text may quote what the person typed.
   */
  readonly message: string | null;
  /**
   * What the app lets an agent do with a command or a form: `allow`, `confirm` (a person approves)
   * or `deny`. `confirm` when the app set nothing; absent for a link.
   */
  readonly agent?: 'allow' | 'confirm' | 'deny';
  /** Only for a link. */
  readonly href?: string;
  /** Only for a form. */
  readonly fields?: readonly FormFieldEntry[];
  /**
   * Set when the last submit stopped on the form as a whole; only for a form. A fixed phrase when
   * the form's own `validate` said so, for the same reason as a field's `error`.
   */
  readonly error?: string | null;
};

/**
 * A notification's operation, without its attempt token.
 *
 * @experimental The protocol may change before the bridge reaches 1.0.
 */
export type OperationEntry = {
  readonly status: OperationStatus;
  readonly attempt: number;
  readonly canCancel: boolean;
  readonly canRetry: boolean;
  readonly cancelRequested: boolean;
};

/**
 * One notification, in presentation order.
 *
 * @experimental The protocol may change before the bridge reaches 1.0.
 */
export type NotificationEntry = {
  readonly ref: string;
  readonly component: 'notification';
  /** `dismiss`, `show` (with a mounted `Toaster`), `press`, `fill`, `submit`, `cancel`, `retry`, by state. */
  readonly actions: readonly string[];
  /** The title. */
  readonly label: string;
  /** The description as text; for rich content, its announcement. */
  readonly text: string | null;
  readonly kind: NotificationKind;
  readonly priority: Priority;
  readonly occurrences: number;
  readonly location: NotificationLocation;
  readonly remainingMs: number | null;
  readonly pauseReasons: readonly PauseReason[];
  readonly progress: { readonly kind: 'indeterminate' | 'determinate'; readonly value: number | null; readonly label: string | null } | null;
  readonly draft: boolean;
  readonly operation: OperationEntry | null;
  readonly action: ActionEntry | null;
};

/** @experimental The protocol may change before the bridge reaches 1.0. */
export type ToasterAgentEntry = ToasterEntry | NotificationEntry;

/**
 * Where a notification stands in the notification center: in the `center` key of a toast's record
 * when the adapter is given a center.
 *
 * @experimental The protocol may change before the bridge reaches 1.0.
 */
export type CenterPlace = {
  /** `ref` of its group's record; null for a notification that stands alone. */
  readonly group: string | null;
  /** When it reached the center, or the `time` given to `add`: ISO 8601 in UTC. */
  readonly time: string;
  /** It arrived while the center was closed, since the center was last opened. */
  readonly unseen: boolean;
};

/**
 * The notification center's own record, `<name>:center`.
 *
 * @experimental The protocol may change before the bridge reaches 1.0.
 */
export type CenterEntry = {
  readonly ref: string;
  readonly component: 'center';
  readonly actions: readonly string[];
  /** The center is open: notifications that go to it skip the Toaster. */
  readonly open: boolean;
  /** A `NotificationCenter` panel is mounted for the center. */
  readonly mounted: boolean;
  /** Notifications in the center, live toasts that go to it included. */
  readonly count: number;
  /** Notifications that arrived while the center was closed, since it was last opened. */
  readonly unseen: number;
};

/**
 * A group of the notification center, `<name>:group:<n>`: only notifications that share a group
 * key have one; a notification without a key stands alone.
 *
 * @experimental The protocol may change before the bridge reaches 1.0.
 */
export type CenterGroupEntry = {
  readonly ref: string;
  readonly component: 'center-group';
  readonly actions: readonly string[];
  /** The group key as the app gave it. */
  readonly label: string;
  readonly count: number;
  readonly unseen: number;
  /** The group's stack is expanded; a group of one is never expanded. */
  readonly expanded: boolean;
  /** `ref` of its notifications, newest first, live toasts included. */
  readonly entries: readonly string[];
};

/**
 * A notification whose toast has left the Toaster for the notification center. It keeps the `ref`
 * it had as a toast.
 *
 * @experimental The protocol may change before the bridge reaches 1.0.
 */
export type CenterNotificationEntry = {
  readonly ref: string;
  readonly component: 'center-notification';
  readonly actions: readonly string[];
  /** The title. */
  readonly label: string;
  /** The description as text; for rich content, its announcement. */
  readonly text: string | null;
  readonly kind: NotificationKind;
  readonly priority: Priority;
  readonly occurrences: number;
  readonly progress: { readonly kind: 'indeterminate' | 'determinate'; readonly value: number | null; readonly label: string | null } | null;
  readonly draft: boolean;
  readonly operation: OperationEntry | null;
  readonly action: ActionEntry | null;
  /** When it reached the center, or the `time` given to `add`: ISO 8601 in UTC. */
  readonly time: string;
  /** It arrived while the center was closed, since the center was last opened. */
  readonly unseen: boolean;
  /** `ref` of its group's record; null for a notification that stands alone. */
  readonly group: string | null;
};

/**
 * A record of {@link ToasterCenterAgent}: the Toaster's records, each toast with its place in the
 * center, and the center's own records.
 *
 * @experimental The protocol may change before the bridge reaches 1.0.
 */
export type ToasterCenterAgentEntry =
  | ToasterEntry
  | (NotificationEntry & {
    /** Where the toast stands in the center; null for one that does not go to the center. */
    readonly center: CenterPlace | null;
  })
  | CenterEntry
  | CenterGroupEntry
  | CenterNotificationEntry;

/**
 * What {@link toasterAgent} returns: pass it to the bridge's `connect`.
 *
 * @experimental The protocol may change before the bridge reaches 1.0.
 */
export interface ToasterAgent extends AgentComponentShape<ToasterAgentEntry> {
  /** The same frozen array until the controller changes; empty after `dispose`. */
  snapshot(): readonly ToasterAgentEntry[];
  /**
   * Calls `listener` after every change of the controller with what changed and who changed it.
   * On a notification's record: `present` (`true` when it appears, `false` when it closes, with
   * the close reason in `reason`), `content` (the app updated it; both values are null), `action`
   * (`idle`, `pending`, `failed`), `operation` (`pending`, `cancel-requested`, `fulfilled`,
   * `rejected`, `cancelled`) and `field:<name>` (who wrote the form field last: `app`, `user`,
   * `agent` or null; only when the author changes, and never the text). On the Toaster's record:
   * `island` (the `ref` of the notification it shows, or null) and `overflow` (the missed count
   * after it was acknowledged). `label` is the notification's title. The array is empty when the
   * snapshot changed with no author, such as a pause. A toast that leaves for a notification center
   * leaves this snapshot: `present` turns `false` with the reason `center`, by whoever moved it (the
   * system when its time ran out, whoever opened the center otherwise), and nothing more is said of
   * it. Each listener that throws reaches the controller's diagnostics, and the others still hear
   * the change.
   */
  subscribe(listener: (changes?: readonly AgentChangeShape[]) => void): () => void;
  /** Whether a step is available now and the class it needs; no side effects. */
  readonly check: (step: AgentStepCallShape) => AgentStepCheckShape;
  /** Reads the controller again and runs the step, unless it changed since it was approved. */
  readonly run: (step: AgentStepCallShape, context: AgentRunContextShape) => AgentRunOutcomeShape | PromiseLike<AgentRunOutcomeShape>;
  /**
   * Opens the Island on the step's notification for a person, at once or once they stop using the
   * Toaster, without moving focus, and says which in `note`.
   */
  readonly summon: (step: AgentStepCallShape) => AgentSummonOutcomeShape;
  /** What each verb of the `toaster` and `notification` records does, for an agent. */
  readonly verbs: AgentVerbsShape;
}

/**
 * What {@link toasterAgent} returns when given a notification center: the Toaster's component,
 * with the center in its snapshot.
 *
 * @experimental The protocol may change before the bridge reaches 1.0.
 */
export interface ToasterCenterAgent extends AgentComponentShape<ToasterCenterAgentEntry> {
  /**
   * The same frozen array until the controller or the center changes; empty after `dispose`. The
   * Toaster's record and its notifications come first, as without a center, each toast with its
   * place in the center (`center`); then the center's record, and its groups in the order they are
   * shown: a group's record followed by its notifications that have left the Toaster, and a
   * notification without a group on its own. A live toast stands only among the Toaster's
   * notifications; its group lists its `ref`.
   */
  snapshot(): readonly ToasterCenterAgentEntry[];
  /**
   * As {@link ToasterAgent.subscribe}, with the center's records. A notification's keys are the
   * same on both of its records, `notification` and `center-notification`: `present`, `content`,
   * `action`, `operation` and `field:<name>`. A toast that leaves for the center keeps its `ref`
   * and is `place` (`'toaster'` to `'center'`) instead of closing, by the system when its time ran
   * out and by whoever opened the center otherwise; one that arrives straight in the center (from
   * `add`, from storage, or while the center is open) is `present`. On the center's record, `open`
   * (who opened or closed it); on a group's record, `expanded` (who expanded or collapsed it;
   * opening the center collapses every group as whoever opened it; a group that shrinks to one
   * notification forgets it without a record). The unseen count, the counts and which
   * notifications a group holds give no records: they follow from `present`, `place` and `open`.
   */
  subscribe(listener: (changes?: readonly AgentChangeShape[]) => void): () => void;
  /** As {@link ToasterAgent.check}, with the steps of the center's records. */
  readonly check: (step: AgentStepCallShape) => AgentStepCheckShape;
  /** As {@link ToasterAgent.run}: the controller and the center are read again before the step runs. */
  readonly run: (step: AgentStepCallShape, context: AgentRunContextShape) => AgentRunOutcomeShape | PromiseLike<AgentRunOutcomeShape>;
  /**
   * As {@link ToasterAgent.summon} for a toast. For a step on the center's records it opens the
   * center instead: on the notification, with its group expanded, or for the group or the whole
   * center; at once, or after the attention delay once the person stops using the Toaster. Without
   * a mounted `NotificationCenter` it reaches nobody and says so in `note`.
   */
  readonly summon: (step: AgentStepCallShape) => AgentSummonOutcomeShape;
  /** What each verb of the `toaster`, `notification`, `center`, `center-group` and `center-notification` records does, for an agent. */
  readonly verbs: AgentVerbsShape;
}

/** @experimental The protocol may change before the bridge reaches 1.0. */
export interface ToasterAgentOptions {
  /** The component's name and the prefix of its refs; matches `[a-z][a-z0-9-]*`. Default `toaster`. */
  readonly name?: string;
}

const freeze = Object.freeze;
const EMPTY: readonly never[] = freeze([]);
const quote = JSON.stringify;
const TOASTER_VERBS: ReadonlySet<string> = new Set(['open', 'close', 'clear', 'acknowledge']);
const NOTIFICATION_VERBS: ReadonlySet<string> = new Set(['dismiss', 'show', 'press', 'fill', 'submit', 'cancel', 'retry']);
// For an agent that has never seen this code: arguments in order, what the step does, when it
// needs a person. One entry for every verb a record can list.
const VERBS: AgentVerbsShape = freeze({
  toaster: freeze({
    open: 'No arguments. Opens the Island on the notification it shows first. Needs a mounted Toaster; refused while the person is using it.',
    close: 'No arguments. Closes the open Island; refused while it holds a form the person or an agent started filling.',
    clear: 'No arguments. Closes every notification at once.',
    acknowledge: 'No arguments. Marks the notifications that did not fit as seen: overflow.pending turns false.',
  }),
  notification: freeze({
    dismiss: 'No arguments. Closes this notification; its record leaves the snapshot.',
    show: 'No arguments. Opens the Island on this notification. Needs a mounted Toaster; refused while the person is using it.',
    press: 'No arguments. Runs the command action (action.kind "command") and waits for it: success closes the notification, result "pending" means it is still working. Under action.agent "confirm" it may need a person to approve. A link action has no verb: the bridge never opens it; its address is action.href.',
    fill: 'args [field name, text]: the field\'s name from action.fields[].name, not its label, and a string. Writes the field as the agent; never over text the person typed.',
    submit: 'No arguments. Sends the form action (action.kind "form") and waits for it: success closes the notification, result "pending" means it is still working. Under action.agent "confirm" it may need a person to approve. A refusal names the fields that were not accepted.',
    cancel: 'No arguments. Asks the running operation to stop; result "requested".',
    retry: 'No arguments. Starts the failed operation again; result "started".',
  }),
});
const CENTER_VERBS: ReadonlySet<string> = new Set(['open', 'close', 'clear']);
const GROUP_VERBS: ReadonlySet<string> = new Set(['expand', 'collapse', 'clear']);
const CENTER_NOTIFICATION_VERBS: ReadonlySet<string> = new Set(['dismiss', 'show', 'press', 'fill', 'submit', 'cancel', 'retry']);
// Clearing a group or the whole center is a person's step; an agent reads that where it would
// try to get around it.
const PERSON_CLEARS = "Clearing a group or the whole center is a person's step: dismissing its notifications one by one does not get around it.";
// The same verbs, with the center's records, for the adapter given a center.
const CENTER_VERB_TEXTS: AgentVerbsShape = freeze({
  ...VERBS,
  // The Toaster's clear reaches its toasts only: a model asked to clear everything must not take it
  // for the center's.
  toaster: freeze({
    ...VERBS.toaster,
    clear: "No arguments. Closes every toast the Toaster shows, those that would go to the notification center included; the notifications already in the center stay. Clearing the center is \"clear\" on the center's record, a person's step.",
  }),
  center: freeze({
    open: 'No arguments. Opens the notification center: every group opens collapsed, and toasts that go to the center leave the Toaster for it. Needs a mounted NotificationCenter; refused while the person is using the Toaster.',
    close: 'No arguments. Closes the notification center; refused while one of its forms holds text the person typed.',
    clear: `No arguments. Closes every notification in the center, live toasts that go to it included. Needs a person: it runs only when the app approves it, otherwise the center opens for the person to clear it. If a notification comes or goes before it runs, nothing is cleared. Refused while one of its forms holds text the person typed. ${PERSON_CLEARS}`,
  }),
  'center-group': freeze({
    expand: `No arguments. Expands the group's stack in the open center, so each of its notifications shows; a group of one does not expand. ${PERSON_CLEARS}`,
    collapse: "No arguments. Collapses the group's stack in the open center back to its newest notification.",
    clear: `No arguments. Closes every notification of the group, live toasts that go to it included; its record leaves the snapshot. Needs a person: it runs only when the app approves it, otherwise the center opens on the group for the person to clear it. If a notification joins or leaves the group before it runs, nothing is cleared. Refused while one of its forms holds text the person typed. ${PERSON_CLEARS}`,
  }),
  'center-notification': freeze({
    dismiss: `No arguments. Clears this notification from the center, as its close button does; its record leaves the snapshot. Refused when the person typed in its form. ${PERSON_CLEARS}`,
    show: "No arguments. Opens the center and expands this notification's group, without moving focus. Needs a mounted NotificationCenter; refused while the person is using the Toaster.",
    press: 'No arguments. Runs the command action (action.kind "command") and waits for it: success closes the notification, result "pending" means it is still working. Under action.agent "confirm" it needs a person unless the app approves it: the center opens on this notification for them. Never under "deny". A link action has no verb: the bridge never opens it; its address is action.href.',
    fill: VERBS.notification!.fill!,
    submit: 'No arguments. Sends the form action (action.kind "form") and waits for it: success closes the notification, result "pending" means it is still working. Under action.agent "confirm" it needs a person unless the app approves it: the center opens on this notification for them. Never under "deny". A refusal names the fields that were not accepted.',
    cancel: VERBS.notification!.cancel!,
    retry: VERBS.notification!.retry!,
  }),
});
const STRICTNESS = { allow: 0, confirm: 1, deny: 2 } as const;
// The furthest a `Date` reaches either way; a center's `add` takes any finite time.
const FURTHEST = 8.64e15;
const iso = (time: number): string => new Date(Math.max(-FURTHEST, Math.min(FURTHEST, time))).toISOString();
const DONE: AgentRunOutcomeShape = freeze({ status: 'done' });
const STARTED: AgentRunOutcomeShape = freeze({ status: 'done', result: 'started' });
const GONE: AgentRunOutcomeShape = freeze({ status: 'done', gone: true });
const STALE: AgentRunOutcomeShape = freeze({ status: 'stale' });
const UNAVAILABLE: AgentRunOutcomeShape = freeze({ status: 'unavailable' });

// A form's `validate` and `errorMessage` see what the person typed and may quote it, so their
// text stays with the person in the Island: an agent reads these instead.
const FORM_REJECTED = "Not accepted by the form's own check";
const FORM_FAILED = 'Action failed';

// Refusals the adapter words itself; the bridge words the rest from the record's `actions`.
// Labels and titles come from the app, so they are quoted.
const texts = {
  noScreen: (action: string) => `No Toaster is on screen: ${quote(action)} needs one.`,
  noArguments: (step: AgentStepCallShape) => `${quote(step.action)} on ${quote(step.ref)} takes no arguments.`,
  fillArguments: (step: AgentStepCallShape) => `${quote(step.action)} on ${quote(step.ref)} takes a field name and a value.`,
  noField: (step: AgentStepCallShape, name: string, names: readonly string[]) =>
    `No field ${quote(name)} on ${quote(step.ref)}. Fields: ${names.map((item) => quote(item)).join(', ')}.`,
  notText: (field: string) => `The value for ${quote(field)} must be a string.`,
  tooLong: (field: string, limit: number) => `${quote(field)} takes at most ${limit} characters.`,
  personTyped: (field: string) => `The person typed in ${quote(field)}. An agent can't overwrite it.`,
  notSent: (label: string, messages: string) => `${quote(label)} was not sent. ${messages}`,
  running: (label: string) => `${quote(label)} is already running.`,
  failed: (label: string, message: string) => `${quote(label)} failed: ${message}`,
  finished: 'This operation has already finished.',
  cancelRequested: 'Cancelling this operation was already requested.',
  notCancellable: "This operation can't be cancelled.",
  stillRunning: "This operation is still running, so it can't be retried yet.",
  notRetryable: "This operation can't be retried.",
  busy: 'The person is using the Island. Try again later.',
  islandOpen: 'The Island is open on it.',
  islandLater: 'The Island will open on it once they stop using it.',
  noToaster: 'No Toaster is on screen, so tell them what it does.',
  noCenter: (action: string) => `No notification center is on screen: ${quote(action)} needs one.`,
  centerClosed: (action: string) => `The notification center is closed: ${quote(action)} needs it open. "show" on one of the group's notifications opens it there.`,
  groupOfOne: (label: string) => `The group ${quote(label)} holds one notification, so it does not expand.`,
  centerTyping: 'The person is typing in a form in the notification center. Try again later.',
  personWrote: (field: string) => `The person typed in ${quote(field)}. Dismissing the notification would lose it.`,
  personWroteIn: (title: string) => `The person typed in the form of ${quote(title)}. Clearing it would lose that.`,
  centerOn: 'The notification center is open on it.',
  centerOnLater: 'The notification center will open on it once they stop using the Toaster.',
  groupOn: (label: string) => `The notification center is open on the group ${quote(label)}.`,
  groupOnLater: (label: string) => `The notification center will open on the group ${quote(label)} once they stop using the Toaster.`,
  centerShown: 'The notification center is open.',
  centerLater: 'The notification center will open once they stop using the Toaster.',
  noCenterShown: 'No notification center is on screen, so tell them what it does.',
  noCenterToClear: 'No notification center is on screen, so tell them what to clear.',
};

/** A step as the adapter sees it right now: refused, or allowed under a class with a way to run it. */
type Plan =
  | { readonly available: false; readonly message?: string }
  | {
    readonly available: true;
    readonly permission: AgentPermissionShape;
    readonly names?: AgentStepNamesShape;
    /**
     * What an approval is for: the action object a press or a submit would run, or the refs a
     * clear would close. A step whose subject changed after its check is stale.
     */
    readonly subject?: unknown;
    readonly perform: (context: AgentRunContextShape) => AgentRunOutcomeShape | Promise<AgentRunOutcomeShape>;
  };

const NO_AUTHORS: FormReading['authors'] = new Map();

/** What a change record calls an operation's state. */
const operationOf = (operation: OperationSnapshot | null) => operation
  ? { token: operation.token, value: operation.status === 'pending' && operation.cancelRequested ? 'cancel-requested' : operation.status }
  : null;
const NOT_AVAILABLE: Plan = freeze({ available: false });
const refuse = (message: string): Plan => freeze({ available: false, message });
const allowed = (perform: () => AgentRunOutcomeShape): Plan => freeze({ available: true, permission: 'allow', perform });
type PortResult = { readonly status: string; readonly reason?: string };
/** A port refusal after the plan said yes: the state changed in between, so the step is unavailable. */
const outcome = (result: PortResult, done: AgentRunOutcomeShape, words: Readonly<Record<string, string>> = {}): AgentRunOutcomeShape => {
  if (result.status !== 'rejected') return done;
  const message = result.reason === undefined ? undefined : words[result.reason];
  return message === undefined ? UNAVAILABLE : freeze({ status: 'unavailable', message });
};

/**
 * Lets an agent read and drive a controller through the kit's agent bridge:
 * `agent.connect(toasterAgent(controller))`. It touches no DOM, starts no timers, never takes the
 * host from a `Toaster` and never moves focus. Form values never reach the snapshot.
 *
 * Steps: `open`, `close`, `clear` and `acknowledge` on the Toaster record; `show`, `dismiss`,
 * `press`, `fill`, `submit`, `cancel` and `retry` on a notification. `open` and `show` need a
 * mounted `Toaster`. `press` and `submit` follow the action's `agent` marker; every other step is
 * allowed unless the bridge's `allow` says no. `fill` (`args: [name, value]`) writes a form field
 * as the agent, never over what the person typed, and makes a draft as typing does; the snapshot
 * says who wrote each field (`filledBy`), never what. A press or submit that needs a person opens
 * the Island on its notification for them: at once, or after the attention delay once they stop
 * using the Toaster. While they use it (hover, focus, a gesture, a draft in the open Island, the
 * agent's own included), `open` and `show` are refused, and so is `close` over a draft.
 *
 * Given `center`, the notification center of the same controller, the snapshot shows the center
 * too: its record (`<name>:center`), a record for each group with a key (`<name>:group:<n>`) and a
 * `center-notification` record for each notification that has left the Toaster for it; a toast's
 * record says where it stands in the center (`center`). A notification keeps one `ref` for its
 * whole life: the toast's record and, once the toast has left, its record in the center. Neither
 * the notifications' `data` nor a form's values reach the snapshot.
 *
 * The center's steps, each taken as the agent and allowed unless the bridge's `allow` says no:
 * `open` and `close` on the center's record; `expand` and `collapse` on a group of two
 * notifications or more, in the open center; `dismiss`, `show`, `fill`, `cancel` and `retry` on a
 * `center-notification`. `open` and `show` need a mounted `NotificationCenter` and are refused while
 * the person is using the Toaster; `show` opens the center and expands the notification's group,
 * without moving focus. `close` is refused while a form in the center holds text the person typed,
 * and `dismiss` (as the card's close button, whatever action or operation runs) while its own form
 * does; `fill` never writes over the person's text.
 *
 * The center's steps that need a person: `press` and `submit` on a `center-notification` follow the
 * action's `agent` marker, as on a toast. `clear` on the center's record and on a group's record
 * closes what the center lists there, live toasts that go to it included, for the reason `clear`,
 * and always needs the app's approval (`confirm`); it is stale when a notification joined or left
 * after its check, and refused while a form there holds text the person typed. A step that needs a
 * person opens the center for them, without moving focus: on the notification, with its group
 * expanded, for a press or a submit, and open for a clear; while they use the Toaster, after the
 * same wait as the Island, and the newest request, for the Island or the center, wins. Without a
 * mounted `NotificationCenter` nothing opens and `summon` says so. `verbs` says that dismissing
 * notifications one by one does not get around clearing a group or the whole center.
 *
 * @throws TypeError for a controller that this copy of `@cloudlet/toast` did not create, and for a
 * `center` that is not the notification center of that controller.
 * @experimental The protocol may change before the bridge reaches 1.0.
 */
export function toasterAgent<Slot, Signal extends CancellationSignal>(
  controller: Omit<CloudletController<Slot, Signal>, 'track'>,
  options: ToasterAgentOptions & {
    /** The notification center `createNotificationCenter` connected to `controller`. */
    readonly center: NotificationCenterController<Slot>;
  },
): ToasterCenterAgent;
export function toasterAgent<Slot, Signal extends CancellationSignal>(
  controller: Omit<CloudletController<Slot, Signal>, 'track'>,
  options?: ToasterAgentOptions,
): ToasterAgent;
export function toasterAgent<Slot, Signal extends CancellationSignal>(
  controller: Omit<CloudletController<Slot, Signal>, 'track'>,
  options?: ToasterAgentOptions & { readonly center?: NotificationCenterController<Slot> },
): ToasterAgent | ToasterCenterAgent {
  const name = options?.name ?? 'toaster';
  const port = createToasterPort<Slot>(controller, options?.center);
  // A number per handle, so a closed notification's ref is never handed to another one.
  const refs = new WeakMap<NotificationHandle, string>();
  let issued = 0;
  const refOf = (handle: NotificationHandle): string => {
    let ref = refs.get(handle);
    if (ref === undefined) refs.set(handle, ref = `${name}:${++issued}`);
    return ref;
  };
  // What the last change records said about each open notification, kept while someone listens.
  type Known = {
    label: string | undefined;
    action: 'idle' | 'pending' | 'failed';
    operation: { readonly token: string; value: string } | null;
    authors: FormReading['authors'];
    /** A toast of the Toaster, or a record that has left it for the center. */
    place: 'toaster' | 'center';
  };
  const known = new Map<NotificationHandle, Known>();
  let islandRef: string | null = null;
  // What the last records said of the center: open or not, and the keys of the expanded groups.
  let centerOpen = false;
  const expandedKeys = new Set<string>();
  // The revision `known` was read at; a commit up to it is already in there.
  let seeded = 0;
  // Each subscriber with the revision it read on subscribing: a commit up to it brings it nothing.
  type Listener = { readonly call: (changes?: readonly AgentChangeShape[]) => void; readonly from: number };
  const listeners = new Set<Listener>();
  let stop: (() => void) | undefined;
  const withCenter = options?.center !== undefined;
  // A number per group key, in the order the snapshot first lists the key; never given to another key.
  const groupRefs = new Map<string, string>();
  const groupRefOf = (key: string): string => {
    let ref = groupRefs.get(key);
    if (ref === undefined) groupRefs.set(key, ref = `${name}:group:${groupRefs.size + 1}`);
    return ref;
  };
  let source: ToasterReading<Slot> | undefined;
  let entries: readonly (ToasterAgentEntry | ToasterCenterAgentEntry)[] = EMPTY;
  // The notifications of the current snapshot by ref, for steps.
  let targets: ReadonlyMap<string, { readonly item: NotificationSnapshot<Slot>; readonly entry: NotificationEntry }> = new Map();
  // The center's records of the current snapshot by ref, for steps: its own, its groups' and those of
  // the notifications that have left the Toaster for it.
  let centerTarget: CenterEntry | null = null;
  let groupTargets = new Map<string, { readonly key: string; readonly entry: CenterGroupEntry }>();
  let centerTargets = new Map<string, { readonly item: NotificationCenterEntry<Slot>; readonly entry: CenterNotificationEntry }>();

  const snapshot = (): readonly (ToasterAgentEntry | ToasterCenterAgentEntry)[] => {
    const reading = port.read();
    if (reading === source) return entries;
    source = reading;
    const state = reading.controller;
    centerTarget = null;
    groupTargets = new Map();
    centerTargets = new Map();
    if (state.disposed) { targets = new Map(); return entries = EMPTY; }
    const byHandle = new Map(state.notifications.map((item) => [item.handle, item] as const));
    const island = state.island;
    const count = state.stack.length;
    const center = reading.center;
    // Group refs are issued in the order the center shows its groups, before any record names one.
    if (center) for (const group of center.snapshot.groups) if (group.key !== null) groupRefOf(group.key);
    const places = center ? placesOf(center) : undefined;
    const found = new Map<string, { readonly item: NotificationSnapshot<Slot>; readonly entry: NotificationEntry }>();
    // Refs are issued in presentation order, so the top notification gets the lower number.
    const notifications = state.stack.map((handle) => {
      const item = byHandle.get(handle)!;
      const own = notification(item, refOf(handle), island.open && island.current === handle, reading.mounted, reading.forms.get(handle));
      found.set(own.ref, { item, entry: own });
      return places ? freeze({ ...own, center: places.get(handle) ?? null }) : own;
    });
    targets = found;
    const toaster: ToasterEntry = freeze({
      ref: name, component: 'toaster' as const,
      actions: freeze([
        ...(!island.open && count > 0 && reading.mounted ? ['open'] : []),
        ...(island.open ? ['close'] : []),
        ...(count > 0 ? ['clear'] : []),
        ...(state.overflow.pending ? ['acknowledge'] : []),
      ]),
      island: freeze({ open: island.open, current: island.current ? refOf(island.current) : null }),
      count,
      overflow: freeze({ count: state.overflow.count, pending: state.overflow.pending }),
      mounted: reading.mounted,
    });
    return entries = freeze([toaster, ...notifications, ...(center ? centerEntries(center, places!) : EMPTY)]);
  };

  /** Where each entry of the center stands, by handle. */
  const placesOf = (center: CenterReading<Slot>): ReadonlyMap<NotificationHandle, CenterPlace> => new Map(center.snapshot.entries.map((entry) =>
    [entry.handle, freeze({ group: entry.group === null ? null : groupRefOf(entry.group), time: iso(entry.time), unseen: center.unseen.has(entry.handle) })] as const));

  /** The center's record, then its groups as they are shown, each with its notifications that have left the Toaster. */
  const centerEntries = (center: CenterReading<Slot>, places: ReadonlyMap<NotificationHandle, CenterPlace>): readonly (CenterEntry | CenterGroupEntry | CenterNotificationEntry)[] => {
    const { snapshot: state } = center;
    const { open } = state;
    const own: CenterEntry = centerTarget = freeze({
      ref: `${name}:center`, component: 'center' as const,
      actions: freeze([...(!open && center.mounted ? ['open'] : []), ...(open ? ['close'] : []), ...(state.entries.length ? ['clear'] : [])]),
      open, mounted: center.mounted, count: state.entries.length, unseen: state.unseen,
    });
    const records: (CenterEntry | CenterGroupEntry | CenterNotificationEntry)[] = [own];
    for (const group of state.groups) {
      const { key } = group;
      if (key !== null) {
        const entry = groupEntry(group, key, center);
        groupTargets.set(entry.ref, { key, entry });
        records.push(entry);
      }
      // A notification shows in the open center on its own, in a group of one or in an expanded one.
      const shown = open && (key === null || group.entries.length < 2 || group.expanded);
      for (const item of group.entries) {
        // A live toast stands among the Toaster's notifications; its group lists its ref.
        if (item.toast) continue;
        const entry = centerNotification(item, refOf(item.handle), places.get(item.handle)!, center, shown);
        centerTargets.set(entry.ref, { item, entry });
        records.push(entry);
      }
    }
    return records;
  };

  const groupEntry = (group: NotificationCenterGroup<Slot>, key: string, center: CenterReading<Slot>): CenterGroupEntry => freeze({
    ref: groupRefOf(key), component: 'center-group' as const,
    // Expanding and collapsing in the open center only: opening collapses every group.
    actions: freeze([...(!center.snapshot.open ? [] : group.expanded ? ['collapse'] : group.entries.length > 1 ? ['expand'] : []), 'clear']),
    label: key, count: group.entries.length,
    unseen: group.entries.filter((entry) => center.unseen.has(entry.handle)).length,
    expanded: group.expanded,
    entries: freeze(group.entries.map((entry) => refOf(entry.handle))),
  });

  /** Reads the step against the controller as it is now; `check` and `run` both start here. */
  const plan = (step: AgentStepCallShape): Plan => {
    const current = snapshot();
    const mounted = source?.mounted ?? false;
    const { action } = step;
    if (step.ref === name && current.length) {
      if (!TOASTER_VERBS.has(action)) return NOT_AVAILABLE;
      if (step.args.length) return refuse(texts.noArguments(step));
      if (action === 'open' && !mounted) return refuse(texts.noScreen(action));
      if (!current[0]!.actions.includes(action)) return NOT_AVAILABLE;
      // A busy person is not interrupted; only a draft stops `close`, which a person's Escape would collapse.
      if (action === 'open' && source!.busy) return refuse(texts.busy);
      if (action === 'close' && holdsDraft()) return refuse(texts.busy);
      switch (action) {
        case 'open': return allowed(() => outcome(port.open(), DONE, { 'no-host': texts.noScreen(action), busy: texts.busy }));
        case 'close': return allowed(() => outcome(port.close(), DONE, { busy: texts.busy }));
        case 'clear': return allowed(() => outcome(port.clear(), DONE));
        default: return allowed(() => outcome(port.acknowledge(), DONE));
      }
    }
    const center = source?.center;
    const steps = port.center;
    if (center && steps) {
      if (step.ref === centerTarget?.ref) return centerPlan(step, center, steps, centerTarget);
      const group = groupTargets.get(step.ref);
      if (group) return groupPlan(step, center, steps, group.key, group.entry);
      const listed = centerTargets.get(step.ref);
      if (listed) return listedPlan(step, center, steps, listed.item, listed.entry);
    }
    const target = targets.get(step.ref);
    if (!target || !NOTIFICATION_VERBS.has(action)) return NOT_AVAILABLE;
    const { item, entry } = target;
    if (action === 'fill') return fillPlan(step, item, source!.forms.get(item.handle), port.fill);
    if (step.args.length) return refuse(texts.noArguments(step));
    const { handle } = item;
    switch (action) {
      case 'show':
        if (!mounted) return refuse(texts.noScreen(action));
        break;
      case 'press': {
        const command = item.content.action;
        return command?.kind === 'command' ? pressPlan(item, command, port.press) : NOT_AVAILABLE;
      }
      case 'submit': {
        const form = item.content.action;
        return form?.kind === 'form' ? pressPlan(item, form, port.press) : NOT_AVAILABLE;
      }
      case 'cancel':
      case 'retry': {
        const refusal = operationRefusal(action, item.operation);
        if (refusal) return refusal;
        break;
      }
    }
    if (!entry.actions.includes(action)) return NOT_AVAILABLE;
    if (action === 'show' && source!.busy) return refuse(texts.busy);
    switch (action) {
      case 'show': return allowed(() => outcome(port.show(handle), DONE, { 'no-host': texts.noScreen(action), busy: texts.busy }));
      case 'dismiss': return allowed(() => outcome(port.dismiss(handle), GONE));
      case 'cancel': return allowed(() => cancelled(port.cancel(handle)));
      default: return allowed(() => retried(port.retry(handle)));
    }
  };

  /** Why a cancel or a retry can't be taken on this operation; undefined when it can. */
  const operationRefusal = (action: 'cancel' | 'retry', operation: OperationSnapshot | null): Plan | undefined => {
    if (!operation) return NOT_AVAILABLE;
    if (action === 'cancel') {
      if (operation.status !== 'pending') return refuse(texts.finished);
      if (operation.cancelRequested) return refuse(texts.cancelRequested);
      if (!operation.canCancel) return refuse(texts.notCancellable);
    } else {
      if (operation.status === 'pending') return refuse(texts.stillRunning);
      if (!operation.canRetry) return refuse(texts.notRetryable);
    }
    return undefined;
  };
  const cancelled = (result: ReturnType<ToasterPort<Slot>['cancel']>): AgentRunOutcomeShape => result.status === 'requested'
    ? freeze({ status: 'done', result: 'requested' })
    : outcome(result.status === 'unchanged' ? { status: 'rejected', reason: result.reason } : result, DONE, {
      settled: texts.finished, 'already-requested': texts.cancelRequested, 'not-cancellable': texts.notCancellable,
    });
  const retried = (result: ReturnType<ToasterPort<Slot>['retry']>): AgentRunOutcomeShape => outcome(result, STARTED, {
    'already-pending': texts.stillRunning, 'not-retryable': texts.notRetryable,
  });

  /** The center's own record: `open` and `close`. */
  const centerPlan = (step: AgentStepCallShape, center: CenterReading<Slot>, steps: CenterSteps, entry: CenterEntry): Plan => {
    const { action } = step;
    if (!CENTER_VERBS.has(action)) return NOT_AVAILABLE;
    if (step.args.length) return refuse(texts.noArguments(step));
    if (action === 'open' && !center.mounted) return refuse(texts.noCenter(action));
    if (!entry.actions.includes(action)) return NOT_AVAILABLE;
    if (action === 'clear') return clearPlan(center, center.snapshot.entries, () => outcome(steps.clear(null), DONE));
    // A person busy with the Toaster is not interrupted; one typing in the center is not shut out.
    if (action === 'open' && source!.busy) return refuse(texts.busy);
    if (action === 'close' && typing(center)) return refuse(texts.centerTyping);
    return action === 'open'
      ? allowed(() => outcome(steps.open(), DONE, { 'no-panel': texts.noCenter(action), busy: texts.busy }))
      : allowed(() => outcome(steps.close(), DONE, { busy: texts.centerTyping }));
  };

  /** A form in the center holds text the person typed. */
  const typing = (center: CenterReading<Slot>): boolean =>
    [...center.drafts].some((handle) => [...(center.forms.get(handle)?.authors.values() ?? [])].includes('user'));

  /** A group's record: `expand` and `collapse`, in the open center. */
  const groupPlan = (step: AgentStepCallShape, center: CenterReading<Slot>, steps: CenterSteps, key: string, entry: CenterGroupEntry): Plan => {
    const { action } = step;
    if (!GROUP_VERBS.has(action)) return NOT_AVAILABLE;
    if (step.args.length) return refuse(texts.noArguments(step));
    if (action === 'clear') {
      const group = center.snapshot.groups.find((item) => item.key === key);
      return clearPlan(center, group?.entries ?? EMPTY, () => outcome(steps.clear(key), GONE));
    }
    if (!center.snapshot.open) return refuse(texts.centerClosed(action));
    if (action === 'expand' && entry.count < 2) return refuse(texts.groupOfOne(entry.label));
    if (!entry.actions.includes(action)) return NOT_AVAILABLE;
    return allowed(() => outcome(steps.expand(key, action === 'expand'), DONE));
  };

  /** A notification that has left the Toaster for the center. */
  const listedPlan = (step: AgentStepCallShape, center: CenterReading<Slot>, steps: CenterSteps, item: NotificationCenterEntry<Slot>, entry: CenterNotificationEntry): Plan => {
    const { action } = step;
    if (!CENTER_NOTIFICATION_VERBS.has(action)) return NOT_AVAILABLE;
    const { handle } = item;
    const form = center.forms.get(handle);
    if (action === 'fill') return fillPlan(step, item, form, steps.fill);
    if (step.args.length) return refuse(texts.noArguments(step));
    if (action === 'show' && !center.mounted) return refuse(texts.noCenter(action));
    if (action === 'press' || action === 'submit') {
      const own = item.content.action;
      return own?.kind === (action === 'press' ? 'command' : 'form') ? pressPlan(item, own as CommandAction | FormAction, steps.press) : NOT_AVAILABLE;
    }
    if (action === 'cancel' || action === 'retry') {
      const refusal = operationRefusal(action, item.operation);
      if (refusal) return refusal;
    }
    if (!entry.actions.includes(action)) return NOT_AVAILABLE;
    switch (action) {
      case 'show':
        if (source!.busy) return refuse(texts.busy);
        return allowed(() => outcome(steps.show(handle), DONE, { 'no-panel': texts.noCenter(action), busy: texts.busy }));
      case 'dismiss': {
        // As the card's close button, whatever runs, but never over what the person typed.
        const own = item.content.action;
        const typed = own?.kind === 'form' ? own.fields.find((field) => form?.authors.get(field.name) === 'user') : undefined;
        if (typed) return refuse(texts.personWrote(typed.label));
        return allowed(() => outcome(steps.dismiss(handle), GONE));
      }
      case 'cancel': return allowed(() => cancelled(steps.cancel(handle)));
      default: return allowed(() => retried(steps.retry(handle)));
    }
  };

  /**
   * Clearing a group or the whole center: a person's step the app may approve. The approval is for
   * the notifications the check saw, so their refs are its subject; never over what the person typed.
   */
  const clearPlan = (center: CenterReading<Slot>, closing: readonly NotificationCenterEntry<Slot>[], perform: () => AgentRunOutcomeShape): Plan => {
    for (const item of closing) {
      if ([...(center.forms.get(item.handle)?.authors.values() ?? [])].includes('user')) return refuse(texts.personWroteIn(item.content.title));
    }
    return freeze({ available: true, permission: 'confirm', subject: closing.map((item) => refOf(item.handle)).join(' '), perform });
  };

  /** The open Island shows a notification whose form holds a draft. */
  const holdsDraft = (): boolean => {
    const state = source!.controller;
    const current = state.island.current;
    return current !== null && state.notifications.some((item) => item.handle === current && item.draft);
  };

  // An agent's value goes in like a person's keystrokes, except over what the person typed. The
  // step's text names the field, never a value.
  const fillPlan = (step: AgentStepCallShape, item: ActionSource<Slot> & { readonly handle: NotificationHandle }, reading: FormReading | undefined,
    write: ToasterPort<Slot>['fill']): Plan => {
    const form = item.content.action;
    if (form?.kind !== 'form') return NOT_AVAILABLE;
    const [name, value] = step.args;
    if (step.args.length !== 2 || typeof name !== 'string') return refuse(texts.fillArguments(step));
    const field = form.fields.find((candidate) => candidate.name === name);
    if (!field) return refuse(texts.noField(step, name, form.fields.map((candidate) => candidate.name)));
    if (typeof value !== 'string') return refuse(texts.notText(field.label));
    const words = {
      'already-pending': texts.running(form.label),
      'too-long': texts.tooLong(field.label, field.maxLength ?? 0),
      'person-typed': texts.personTyped(field.label),
    };
    if (item.action.status === 'pending') return refuse(words['already-pending']);
    if (field.maxLength !== undefined && value.length > field.maxLength) return refuse(words['too-long']);
    if (reading?.authors.get(name) === 'user') return refuse(words['person-typed']);
    return allowed(() => outcome(write(item.handle, name, value), DONE, words));
  };

  /** A command's press or a form's submit: both follow the action's marker and wait for its run. */
  const pressPlan = (item: ActionSource<Slot> & { readonly handle: NotificationHandle }, action: CommandAction | FormAction, press: ToasterPort<Slot>['press']): Plan => {
    const { label } = action;
    const permission = action.agent ?? 'confirm';
    const names = freeze({ target: label, within: item.content.title });
    // A denied press never runs, so it is reported before its state.
    if (permission !== 'deny' && item.action.status === 'pending') return refuse(texts.running(label));
    return freeze({
      available: true, permission, names, subject: action,
      async perform({ signal, approved }: AgentRunContextShape): Promise<AgentRunOutcomeShape> {
        const started = press(item.handle, approved, signal);
        if (!(started instanceof Promise)) {
          return started.reason === 'stale' ? STALE : outcome(started, DONE, { 'already-pending': texts.running(label) });
        }
        const ended = await started;
        if (ended.status === 'done') return GONE;
        if (ended.status === 'replaced') return STALE;
        if (ended.status === 'failed') return freeze({ status: 'failed', message: texts.failed(label, action.kind === 'form' ? FORM_FAILED : ended.message) });
        if (ended.status === 'invalid') return freeze({ status: 'failed', message: texts.notSent(label, describe(action as FormAction, ended.errors)) });
        return freeze({ status: 'done', result: 'pending', ...(ended.gone ? { gone: true } : {}) });
      },
    });
  };

  // What a checked press or submit would have run, by step object: the bridge approves a step by
  // its ref and verb, so the action it named to the app or the person is held here until it runs.
  const checked = new WeakMap<AgentStepCallShape, unknown>();

  const check = (step: AgentStepCallShape): AgentStepCheckShape => {
    const verdict = plan(step);
    if (!verdict.available) return verdict;
    if (verdict.subject) checked.set(step, verdict.subject);
    return freeze({ available: true, permission: verdict.permission, ...(verdict.names ? { names: verdict.names } : {}) });
  };

  // The bridge approved the step under `approved`; the controller is read again before anything runs.
  const run = (step: AgentStepCallShape, context: AgentRunContextShape): AgentRunOutcomeShape | Promise<AgentRunOutcomeShape> => {
    const verdict = plan(step);
    if (!verdict.available) return verdict.message === undefined ? UNAVAILABLE : freeze({ status: 'unavailable', message: verdict.message });
    if (STRICTNESS[verdict.permission] > STRICTNESS[context.approved]) return STALE;
    // The app replaced the action while the step waited: the approval was for the other one.
    const subject = checked.get(step);
    if (subject !== undefined && subject !== verdict.subject) return STALE;
    return verdict.perform(context);
  };

  // A step only a person may take: the Island opens on its notification for them, through the
  // attention queue, so a person busy with the Toaster is not interrupted.
  const summon = (step: AgentStepCallShape): AgentSummonOutcomeShape => {
    snapshot();
    const steps = port.center;
    if (steps) {
      // The center opens for the person: on a notification that has left the Toaster for it (its
      // group expanded), or for a step on a group or the whole center.
      const listed = centerTargets.get(step.ref);
      const group = groupTargets.get(step.ref);
      if (listed || group || step.ref === centerTarget?.ref) {
        const result = steps.summon(listed ? listed.item.handle : null);
        if (result.status === 'rejected') return result.reason === 'no-panel' ? freeze({ reached: false, note: listed ? texts.noCenterShown : texts.noCenterToClear }) : false;
        const later = result.status === 'waiting';
        const note = listed ? later ? texts.centerOnLater : texts.centerOn
          : group ? later ? texts.groupOnLater(group.entry.label) : texts.groupOn(group.entry.label)
            : later ? texts.centerLater : texts.centerShown;
        return freeze({ reached: true, note });
      }
    }
    const target = targets.get(step.ref);
    if (!target) return false;
    const result = port.summon(target.item.handle);
    if (result.status === 'rejected') return result.reason === 'no-host' ? freeze({ reached: false, note: texts.noToaster }) : false;
    return freeze({ reached: true, note: result.status === 'waiting' ? texts.islandLater : texts.islandOpen });
  };

  /**
   * The records of one committed change: the center opened or closed and its groups expanded or
   * collapsed, the toasts that left for the center, its events in order, then what only the state
   * shows (an action back to idle, a field's new author, the Island). A form's values are never
   * read here.
   */
  const collect = (commit: PortCommit<Slot>): readonly AgentChangeShape[] => {
    // The commit's own state, not the latest: a listener before this one may have committed again.
    const state = commit.controller;
    // Subscribed while this commit was still queued: what it did was read then.
    if (state.revision <= seeded) return EMPTY;
    const { events } = commit;
    const live = new Map(state.notifications.map((item) => [item.handle, item] as const));
    const center = commit.center;
    /** What the commit left of a notification, as a toast or in the center. */
    const readOf = (handle: NotificationHandle) => {
      const item = live.get(handle);
      if (item) return { content: item.content, action: item.action, authors: commit.authors.get(handle) ?? NO_AUTHORS };
      return center?.records.get(handle);
    };
    for (const [handle, entry] of known) {
      const item = readOf(handle);
      if (item) entry.label = item.content.title;
    }
    const changes: AgentChangeShape[] = [];
    // Who changed a notification's content in this commit: the author of what follows from it.
    const touched = new Map<NotificationHandle, ChangeSource>();
    const push = (handle: NotificationHandle, key: string, value: AgentValueShape, previous: AgentValueShape, by: ChangeSource, reason?: string): void => {
      const entry = known.get(handle);
      const label = entry?.label;
      changes.push(freeze({
        ref: refOf(handle), component: entry?.place === 'center' ? 'center-notification' : 'notification',
        ...(label === undefined ? {} : { label }), key, value, previous, ...(reason === undefined ? {} : { reason }), source: by,
      }));
    };
    if (center) {
      const { memory } = center;
      if (memory.open !== centerOpen) {
        changes.push(freeze({ ref: `${name}:center`, component: 'center', key: 'open', value: memory.open, previous: centerOpen, source: memory.openedBy ?? 'system' }));
        centerOpen = memory.open;
      }
      for (const [key, group] of memory.groups) {
        if (group.expanded === expandedKeys.has(key)) continue;
        if (group.expanded) expandedKeys.add(key); else expandedKeys.delete(key);
        // A group that shrank forgot by itself: its records already said who closed or moved what.
        if (group.by === null) continue;
        changes.push(freeze({
          ref: groupRefOf(key), component: 'center-group', label: key, key: 'expanded', value: group.expanded, previous: !group.expanded, source: group.by,
        }));
      }
      for (const key of expandedKeys) if (!memory.groups.has(key)) expandedKeys.delete(key);
    }
    for (const move of commit.moved) {
      const entry = known.get(move.handle);
      if (!entry) continue;
      if (withCenter) {
        entry.place = 'center';
        push(move.handle, 'place', 'center', 'toaster', move.source);
      } else {
        // Without the center the notification leaves this component's snapshot.
        push(move.handle, 'present', false, true, move.source, 'center');
        known.delete(move.handle);
      }
    }
    for (const event of events) {
      switch (event.type) {
        case 'admitted': {
          // Admitted straight into the center: no toast. Without the center it is not this component's.
          const toast = live.has(event.handle);
          if (!toast && !withCenter) break;
          // The number is issued here, so a notification closed before anyone reads still has one.
          refOf(event.handle);
          const item = readOf(event.handle);
          known.set(event.handle, {
            label: item?.content.title, action: 'idle', operation: null,
            authors: item?.authors ?? NO_AUTHORS, place: toast ? 'toaster' : 'center',
          });
          push(event.handle, 'present', true, false, event.source);
          break;
        }
        case 'closed':
          if (!known.has(event.handle)) break;
          push(event.handle, 'present', false, true, event.source, event.reason);
          known.delete(event.handle);
          break;
        case 'updated':
          if (!known.has(event.handle)) break;
          touched.set(event.handle, event.source);
          push(event.handle, 'content', null, null, event.source);
          break;
        case 'action-started':
        case 'action-failed': {
          const entry = known.get(event.handle);
          if (!entry) break;
          const next = event.type === 'action-started' ? 'pending' : 'failed';
          push(event.handle, 'action', next, entry.action, event.source);
          entry.action = next;
          break;
        }
        case 'operation-started': {
          const entry = event.handle && known.get(event.handle);
          if (!entry) break;
          touched.set(event.handle!, event.source);
          push(event.handle!, 'operation', 'pending', entry.operation?.value ?? null, event.source);
          entry.operation = { token: event.token, value: 'pending' };
          break;
        }
        case 'cancellation-requested':
        case 'operation-settled': {
          const entry = event.handle && known.get(event.handle);
          // An attempt that a newer one replaced no longer speaks for the notification.
          if (!entry || entry.operation?.token !== event.token) break;
          if (event.type === 'operation-settled') touched.set(event.handle!, event.source);
          const next = event.type === 'operation-settled' ? event.status : 'cancel-requested';
          push(event.handle!, 'operation', next, entry.operation.value, event.source);
          entry.operation.value = next;
          break;
        }
        case 'overflow-acknowledged':
          changes.push(freeze({ ref: name, component: 'toaster', key: 'overflow', value: 0, previous: event.count, source: event.source }));
          break;
      }
    }
    for (const [handle, entry] of known) {
      // A notification missing here closed in a later commit; its own records follow.
      const item = readOf(handle);
      if (!item) continue;
      const by = touched.get(handle);
      if (item.action.status === 'idle' && entry.action !== 'idle') {
        push(handle, 'action', 'idle', entry.action, by ?? 'system');
        entry.action = 'idle';
      }
      const authors = item.authors;
      if (authors !== entry.authors) {
        // In the form's own order; a field of the form that was replaced comes after them.
        const action = item.content.action;
        const names = action?.kind === 'form' ? action.fields.map((field) => field.name) : [];
        for (const field of new Set([...names, ...entry.authors.keys(), ...authors.keys()])) {
          const next = authors.get(field) ?? null;
          const previous = entry.authors.get(field) ?? null;
          // A new author is the source; a field emptied with its form was replaced by the app.
          if (next !== previous) push(handle, `field:${field}`, next, previous, next ?? by ?? 'app');
        }
        entry.authors = authors;
      }
    }
    const current = state.island.current ? refOf(state.island.current) : null;
    if (current !== islandRef) {
      changes.push(freeze({
        ref: name, component: 'toaster', key: 'island', value: current, previous: islandRef,
        source: state.island.source ?? commit.closedBy ?? 'system',
      }));
      islandRef = current;
    }
    return freeze(changes);
  };

  const subscribe = (listener: (changes?: readonly AgentChangeShape[]) => void): (() => void) => {
    // The same function may subscribe twice; each subscription is removed on its own.
    let own: Listener;
    if (!listeners.size) {
      // Refs of what is already there are issued as a snapshot does, top first.
      snapshot();
      const reading = port.read();
      const state = reading.controller;
      known.clear();
      expandedKeys.clear();
      for (const item of state.notifications) {
        known.set(item.handle, {
          label: item.content.title, action: item.action.status, operation: operationOf(item.operation),
          authors: reading.forms.get(item.handle)?.authors ?? NO_AUTHORS, place: 'toaster',
        });
      }
      const center = reading.center;
      if (center) {
        for (const entry of center.snapshot.entries) {
          // A live toast is known as the toast it is.
          if (entry.toast) continue;
          known.set(entry.handle, {
            label: entry.content.title, action: entry.action.status, operation: operationOf(entry.operation),
            authors: center.forms.get(entry.handle)?.authors ?? NO_AUTHORS, place: 'center',
          });
        }
        centerOpen = center.memory.open;
        for (const [key, group] of center.memory.groups) if (group.expanded) expandedKeys.add(key);
      }
      islandRef = state.island.current ? refOf(state.island.current) : null;
      seeded = state.revision;
      own = { call: listener, from: seeded };
      stop = port.subscribe((commit) => {
        const changes = collect(commit);
        const revision = commit.controller.revision;
        // Every listener hears the change, and each error goes on to the controller's diagnostics.
        for (const each of [...listeners]) {
          if (!listeners.has(each)) continue;
          // One that subscribed while this commit was queued read what it did on subscribing.
          try { each.call(revision <= each.from ? EMPTY : changes); } catch (error) { port.report(error); }
        }
      });
    } else {
      own = { call: listener, from: port.read().controller.revision };
    }
    listeners.add(own);
    return () => {
      if (!listeners.delete(own) || listeners.size) return;
      stop?.();
      stop = undefined;
      known.clear();
    };
  };

  // One object for both overloads: with a center its snapshot holds the center's records too.
  return freeze({ protocol: 1 as const, name, snapshot, subscribe, check, run, summon, verbs: withCenter ? CENTER_VERB_TEXTS : VERBS }) as ToasterAgent | ToasterCenterAgent;
}

/**
 * Why a form was not sent, by field label and never with a value: the built-in messages as the
 * person sees them, and for the app's own `validate` only which fields it did not accept.
 */
function describe(form: FormAction, errors: FormErrors): string {
  if (errors.broken) return `${FORM_FAILED}.`;
  if (errors.authored) {
    // Own keys only, as below.
    const labels = form.fields.flatMap((field) => Object.hasOwn(errors.fields, field.name) ? [quote(field.label)] : []);
    return `The form's own check did not accept ${labels.length ? labels.join(', ') : 'it'}.`;
  }
  const sentence = (message: string) => /[.!?]$/.test(message.trim()) ? message.trim() : `${message.trim()}.`;
  return [
    // Own keys only: a field named `constructor` must not read `Object.prototype`.
    ...form.fields.flatMap((field) => Object.hasOwn(errors.fields, field.name) ? [`${quote(field.label)}: ${sentence(errors.fields[field.name]!)}`] : []),
    ...(errors.form ? [sentence(errors.form)] : []),
  ].join(' ');
}

function notification<Slot>(item: NotificationSnapshot<Slot>, ref: string, shown: boolean, mounted: boolean, form: FormReading | undefined): NotificationEntry {
  const { content } = item;
  const description = content.description;
  const progress = content.progress;
  const operation = item.operation;
  const action = actionEntry(item, form);
  // `deny` stops pressing and submitting only: a person can still submit what an agent filled.
  const ready = item.action.status !== 'pending';
  const may = ready && action?.agent !== 'deny';
  return freeze({
    ref, component: 'notification' as const,
    actions: freeze([
      'dismiss',
      ...(!shown && mounted ? ['show'] : []),
      ...(action?.kind === 'command' && may ? ['press'] : []),
      ...(action?.kind === 'form' && ready ? ['fill'] : []),
      ...(action?.kind === 'form' && may ? ['submit'] : []),
      ...(operation?.canCancel ? ['cancel'] : []),
      ...(operation?.canRetry ? ['retry'] : []),
    ]),
    label: content.title,
    text: description ? description.kind === 'text' ? description.text : description.announcement : null,
    kind: item.kind,
    priority: item.priority,
    occurrences: item.occurrences,
    location: item.location,
    remainingMs: item.remainingMs,
    pauseReasons: freeze([...item.pauseReasons]),
    progress: progress ? freeze({
      kind: progress.kind,
      value: progress.kind === 'determinate' ? progress.value : null,
      label: progress.label ?? null,
    }) : null,
    draft: item.draft,
    operation: operation ? freeze({
      status: operation.status, attempt: operation.attempt, canCancel: operation.canCancel,
      canRetry: operation.canRetry, cancelRequested: operation.cancelRequested,
    }) : null,
    action,
  });
}

function centerNotification<Slot>(entry: NotificationCenterEntry<Slot>, ref: string, place: CenterPlace, center: CenterReading<Slot>, shown: boolean): CenterNotificationEntry {
  const { content } = entry;
  const description = content.description;
  const progress = content.progress;
  const operation = entry.operation;
  const action = actionEntry(entry, center.forms.get(entry.handle));
  // As on a toast: `deny` stops pressing and submitting only.
  const ready = entry.action.status !== 'pending';
  const may = ready && action?.agent !== 'deny';
  return freeze({
    ref, component: 'center-notification' as const,
    actions: freeze([
      'dismiss',
      ...(!shown && center.mounted ? ['show'] : []),
      ...(action?.kind === 'command' && may ? ['press'] : []),
      ...(action?.kind === 'form' && ready ? ['fill'] : []),
      ...(action?.kind === 'form' && may ? ['submit'] : []),
      ...(operation?.canCancel ? ['cancel'] : []),
      ...(operation?.canRetry ? ['retry'] : []),
    ]),
    label: content.title,
    text: description ? description.kind === 'text' ? description.text : description.announcement : null,
    kind: entry.kind,
    priority: entry.priority,
    occurrences: entry.occurrences,
    progress: progress ? freeze({
      kind: progress.kind,
      value: progress.kind === 'determinate' ? progress.value : null,
      label: progress.label ?? null,
    }) : null,
    draft: center.drafts.has(entry.handle),
    operation: operation ? freeze({
      status: operation.status, attempt: operation.attempt, canCancel: operation.canCancel,
      canRetry: operation.canRetry, cancelRequested: operation.cancelRequested,
    }) : null,
    action,
    time: place.time,
    unseen: place.unseen,
    group: place.group,
  });
}

/** What an action entry reads of a toast or of an entry of the center. */
interface ActionSource<Slot> {
  readonly content: Readonly<NotificationContent<Slot>>;
  readonly action: ActionSnapshot;
}

function actionEntry<Slot>(item: ActionSource<Slot>, form: FormReading | undefined): ActionEntry | null {
  const action = item.content.action;
  if (!action) return null;
  const state = item.action;
  const common = {
    kind: action.kind, label: action.label, status: state.status,
    message: state.status !== 'failed' ? null : action.kind === 'form' ? FORM_FAILED : state.message,
  };
  if (action.kind === 'link') return freeze({ ...common, href: action.href });
  if (action.kind === 'command') return freeze({ ...common, agent: action.agent ?? 'confirm' });
  const errors = form?.errors;
  return freeze({
    ...common,
    agent: action.agent ?? 'confirm',
    fields: freeze(action.fields.map((field) => freeze({
      name: field.name, label: field.label, kind: field.kind, required: field.required ?? false,
      maxLength: field.maxLength ?? null, inputMode: field.inputMode ?? null,
      filled: form?.filled.has(field.name) ?? false,
      filledBy: form?.authors.get(field.name) ?? null,
      // Own keys only: a field named `constructor` must not read `Object.prototype`.
      error: errors && Object.hasOwn(errors.fields, field.name) ? errors.authored ? FORM_REJECTED : errors.fields[field.name]! : null,
    }))),
    error: errors?.form ? errors.broken ? FORM_FAILED : errors.authored ? FORM_REJECTED : errors.form : null,
  });
}
