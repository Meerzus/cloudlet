import type { ChangeSource } from './events.js';
import type { ActionAttemptToken, InputIssue, NotificationHandle } from './identity.js';

export type NotificationKind = 'info' | 'success' | 'loading' | 'warning' | 'error';
export type Priority = 'normal' | 'high';
export type AnnouncementPriority = 'polite' | 'assertive' | 'off';
export type Duration = number | null;
/** Auto-open rule: `auto` opens for an action, a retryable operation or a description; `open` always; `stack` never. */
export type Attention = 'auto' | 'open' | 'stack';

/** Core treats Slot as opaque and never traverses or freezes its payload. */
export type Description<Slot = never> =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'rich'; readonly content: Slot; readonly announcement: string };

export type Progress =
  | { readonly kind: 'indeterminate'; readonly label?: string }
  | { readonly kind: 'determinate'; readonly value: number; readonly label?: string };

export interface ActionContext {
  readonly handle: NotificationHandle;
  readonly token: ActionAttemptToken;
}

export interface CommandAction {
  readonly kind: 'command';
  readonly label: string;
  readonly run: (context: ActionContext) => unknown;
  readonly errorMessage?: (error: unknown) => string;
  /**
   * What an agent may do with this command through `@cloudlet/toast/agent`: `allow` lets it press;
   * `confirm` needs a person to approve each press; `deny` never lets an agent press, whatever the
   * app approves. A person can always press it. Omitted = `confirm`.
   */
  readonly agent?: 'allow' | 'confirm' | 'deny';
}

export interface NavigationAction {
  readonly kind: 'link';
  readonly label: string;
  readonly href: string;
  readonly target?: '_self' | '_blank' | '_parent' | '_top';
  readonly rel?: string;
}

export type FormFieldKind = 'text' | 'textarea';
export type FormInputMode = 'text' | 'email' | 'numeric' | 'decimal' | 'tel' | 'url' | 'search';

/** One field of a form action. `label` is read by screen readers; the placeholder falls back to it. */
export interface FormField<Name extends string = string> {
  readonly name: Name;
  readonly kind: FormFieldKind;
  readonly label: string;
  readonly placeholder?: string;
  readonly defaultValue?: string;
  readonly required?: boolean;
  readonly maxLength?: number;
  readonly autoComplete?: string;
  readonly inputMode?: FormInputMode;
}

/** Field values as typed, without trimming. */
export type FormValues<Name extends string = string> = Readonly<Record<Name, string>>;

export interface FormContext<Name extends string = string> extends ActionContext {
  readonly values: FormValues<Name>;
}

/** `true` accepts; a string is a message under the form; an object holds messages under fields. */
export type FormValidation<Name extends string = string> = true | string | Readonly<Partial<Record<Name, string>>>;

/** A form in the Island: one to three fields and a submit button with command semantics. */
export interface FormAction<Name extends string = string> {
  readonly kind: 'form';
  readonly fields: readonly FormField<Name>[];
  /** The submit button's accessible name, like the label of a command. */
  readonly label: string;
  // Methods, not function properties: a form typed with its field names stays assignable to `FormAction`.
  run(context: FormContext<Name>): unknown;
  errorMessage?(error: unknown): string;
  /** Runs on submit after `required` and `maxLength`. */
  validate?(values: FormValues<Name>): FormValidation<Name>;
  /**
   * What an agent may do with this form through `@cloudlet/toast/agent`: `allow` lets it submit;
   * `confirm` needs a person to approve each submit; `deny` never lets an agent submit, whatever the
   * app approves. None of them stops an agent from filling the fields, and a person can always
   * submit. Omitted = `confirm`.
   */
  readonly agent?: 'allow' | 'confirm' | 'deny';
}

export type PrimaryAction<Name extends string = string> = CommandAction | NavigationAction | FormAction<Name>;

export interface NotificationContent<Slot = never, Name extends string = string> {
  readonly title: string;
  readonly description?: Description<Slot>;
  readonly icon?: Slot;
  readonly progress?: Progress;
  readonly action?: PrimaryAction<Name>;
  readonly announcementPriority?: AnnouncementPriority;
  /** Omitted = policy default; null = persistent; number = readable milliseconds. */
  readonly duration?: Duration;
  /** Omitted = `auto`. */
  readonly attention?: Attention;
}

export type CloseReason =
  | 'timeout'
  | 'programmatic'
  | 'close-button'
  | 'swipe'
  | 'action-success'
  | 'navigation'
  | 'clear'
  | 'clear-button'
  | 'dispose';

export interface CloseNotice {
  readonly handle: NotificationHandle;
  readonly reason: CloseReason;
  /** Who closed the notification; the same value the `closed` event carries. */
  readonly source: ChangeSource;
}

/**
 * A JSON value: `null`, a boolean, a finite number, a string, an array of JSON values or a plain
 * object of them.
 */
export type NotificationData =
  | null
  | boolean
  | number
  | string
  | readonly NotificationData[]
  | { readonly [key: string]: NotificationData };

export interface NotificationSpec<Slot = never, Name extends string = string> extends NotificationContent<Slot, Name> {
  readonly id?: string;
  readonly kind?: NotificationKind;
  readonly priority?: Priority;
  readonly dedupeKey?: string;
  /** Key of the group the notification joins in the notification center; without it the notification stands alone. */
  readonly group?: string;
  /** `true` sends the notification to the center, `false` keeps it out; omitted, the center's rule decides. */
  readonly center?: boolean;
  /**
   * The app's own data about the notification, as JSON: what it needs to recognise the notification
   * later, such as which button to give it back after a reload, or which record of its own it stands
   * for. Copied and frozen when the notification is admitted; no patch changes it. At most 4096
   * characters as `JSON.stringify` writes it; anything else, a cycle or an accessor included, is
   * `invalid-input` with a path under `data`. The notification center shows it as `entry.data`.
   */
  readonly data?: NotificationData;
  readonly onClose?: (notice: CloseNotice) => void;
}

/** Omitted preserves; null removes optional content. IDs, dedupe keys and data are immutable. */
export interface NotificationPatch<Slot = never, Name extends string = string> {
  readonly title?: string;
  readonly kind?: NotificationKind;
  readonly description?: Description<Slot> | null;
  readonly icon?: Slot | null;
  readonly progress?: Progress | null;
  readonly action?: PrimaryAction<Name> | null;
  readonly priority?: Priority;
  readonly announcementPriority?: AnnouncementPriority;
  readonly duration?: Duration;
  readonly attention?: Attention;
}

export type AdmissionRejection = 'disposed' | 'invalid-input' | 'id-conflict' | 'capacity';

export type AdmissionResult =
  | { readonly status: 'created'; readonly handle: NotificationHandle }
  | { readonly status: 'deduplicated'; readonly handle: NotificationHandle; readonly occurrences: number }
  | { readonly status: 'rejected'; readonly reason: AdmissionRejection; readonly issues?: readonly InputIssue[] };

/** Track never participates in deduplication. */
export type OperationAdmissionResult = Exclude<AdmissionResult, { readonly status: 'deduplicated' }>;

export interface OverflowSnapshot {
  readonly count: number;
  readonly pending: boolean;
}
