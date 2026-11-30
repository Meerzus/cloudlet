import { Component, Suspense, useEffect, useId, useRef, useState } from 'react';
import type { ComponentPropsWithRef, KeyboardEvent as ReactKeyboardEvent, ReactNode } from 'react';
import type { CardActions, FormDraft } from '../contracts/internal.js';
import type { NotificationHandle } from '../contracts/identity.js';
import type { FormAction, FormField, NotificationKind } from '../contracts/notifications.js';
import type { NotificationSnapshot } from '../contracts/snapshots.js';
import type { CloudletLabels, CloudletPart } from '../react.js';

export const defaultLabels: CloudletLabels = {
  region: 'Notifications', island: 'Current notifications', carousel: 'carousel', slide: 'slide',
  close: 'Close notification', retry: 'Retry',
  cancel: 'Request cancellation', cancellationRequested: 'Cancellation requested',
  acknowledgeOverflow: 'Acknowledge missed notifications', clearAll: 'Clear all', clearAllConfirm: count => `Clear ${count}`,
  collapse: 'Press Escape to collapse',
  stackSummary: (title, count, missed) => [title, ...(count > 1 ? [`${count} notifications`] : []),
    ...(missed > 0 ? [`${missed} missed`] : [])].join(', '),
  page: (index, total) => `${index} of ${total}`,
  overflowCount: count => `${count} missed notifications`,
  draft: 'Draft',
};

interface SlotProps {
  readonly content: ReactNode;
  readonly actions: CardActions;
  readonly handle: NotificationHandle;
  /** The diagnostic `source` of a failed slot: `Toaster.slot` in the Island. */
  readonly source: string;
  readonly rejectFocus: (previous: EventTarget | null) => void;
}

class SlotBoundary extends Component<SlotProps, { failed: boolean; content: ReactNode }> {
  override state = { failed: false, content: this.props.content };
  static getDerivedStateFromError() { return { failed: true }; }
  static getDerivedStateFromProps(props: SlotProps, state: { content: ReactNode }) {
    return props.content === state.content ? null : { failed: false, content: props.content };
  }
  override componentDidCatch(error: unknown) {
    this.props.actions.reportDiagnostic({ code: 'slot-error', source: this.props.source,
      message: 'A rich slot could not be rendered', handle: this.props.handle, error });
  }
  override render() {
    return this.state.failed ? this.props.actions.renderError
      : <Suspense fallback={this.props.actions.renderError}><CheckedSlot {...this.props} /></Suspense>;
  }
}

function CheckedSlot({ content, actions, handle, source, rejectFocus }: SlotProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [invalidContent, setInvalidContent] = useState<{ content: ReactNode } | null>(null);
  const invalid = invalidContent?.content === content;
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    let reported = false;
    const check = () => {
      if (reported || !element.querySelector('a[href],button,input,select,textarea,summary,iframe,[tabindex],[contenteditable]:not([contenteditable="false"]),audio[controls],video[controls]')) return;
      reported = true;
      setInvalidContent({ content });
      actions.reportDiagnostic({ code: 'slot-error', source,
        message: 'Rich slots must be non-interactive; use the notification action', handle });
    };
    check();
    const Observer = element.ownerDocument.defaultView?.MutationObserver;
    const observer = Observer ? new Observer(check) : null;
    observer?.observe(element, { childList: true, subtree: true, attributes: true });
    return () => observer?.disconnect();
  }, [content, actions, handle, source]);
  return <div ref={ref} className="cloudlet-slot" onFocusCapture={event => rejectFocus(event.relatedTarget)}>
    {invalid ? actions.renderError : content}
  </div>;
}

function control(name: string, children: ReactNode, onClick: () => void, props?: ComponentPropsWithRef<'button'>) {
  return <button type="button" data-cloudlet-control={name} {...props} onClick={onClick}>{children}</button>;
}

export function glyph(path: string) {
  return <svg aria-hidden="true" viewBox="0 0 16 16"><path d={path} /></svg>;
}

/** How the determinate progress ring reaches its value: the host's tween, or at once. */
export type RingMode = 'tweened' | 'static';

/** The parts of a card, shared by the Island and the notification center. */
export type CardPart = 'icon' | 'title' | 'body' | 'description' | 'actions' | 'action' | 'form' | 'field' | 'field-error';

/** What a card shows: the fields the Toaster's snapshot and a notification center entry both have. */
export type CardNotification = Pick<NotificationSnapshot<ReactNode>, 'handle' | 'kind' | 'content' | 'operation' | 'action'>;

/** Adds the application's `classNames` part to an own `cloudlet-*` class, never replacing it. */
export type PartClass<Part extends string = CloudletPart> = (part: Part, own: string) => string;
export function partClasses<Part extends string = CloudletPart>(classNames: Partial<Record<Part, string>> | undefined): PartClass<Part> {
  return (part, own) => {
    const extra = classNames?.[part];
    return typeof extra === 'string' && extra.trim() ? `${own} ${extra.trim()}` : own;
  };
}

/** 16 px stroke glyphs drawn in the status colour. */
const glyphs: Record<Exclude<NotificationKind, 'loading'>, string> = {
  success: 'M4.5 8.5 7 11l4.5-5.5',
  error: 'm5.5 5.5 5 5m0-5-5 5',
  info: 'M8 7.5V11M8 5h.01',
  warning: 'M8 4.75V8.5M8 11.25h.01',
};

/**
 * The status icon: a 24 px tinted circle with a glyph, the loading spinner or the
 * notification's own icon, and the 2 px progress ring around it (pill and Island
 * share these nodes). With progress the icon is the accessible progressbar. The
 * determinate arc is owned by the host sampler (one RAF per host, 240 ms tween);
 * `ring: 'static'` draws the value at once for a card without that sampler, and
 * `preview` draws it at once for the inert swipe neighbour, which is no progressbar.
 */
export function StatusIcon({ notification, slot, part, preview = false, ring = 'tweened' }: {
  notification: CardNotification; slot: (value: ReactNode) => ReactNode; part: PartClass<CardPart>; preview?: boolean;
  ring?: RingMode | undefined;
}) {
  const { content, kind } = notification;
  const { progress } = content;
  const determinate = progress?.kind === 'determinate';
  return <div className={part('icon', 'cloudlet-icon')} data-kind={kind}
    {...(progress && !preview ? { role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': 100,
      'aria-valuenow': determinate ? Math.round(progress.value * 100) : undefined, 'aria-label': progress.label ?? content.title }
      : { 'aria-hidden': 'true' })}>
    {content.icon !== undefined
      ? <span className="cloudlet-glyph" aria-hidden="true">{slot(content.icon)}</span>
      // With progress the ring is the activity indicator of a loading record.
      : kind === 'loading' ? !progress && <svg aria-hidden="true" viewBox="0 0 16 16" className="cloudlet-glyph cloudlet-spinner">
        <circle cx="8" cy="8" r="5.5" strokeDasharray="22 13" /></svg>
        : <svg aria-hidden="true" viewBox="0 0 16 16" className="cloudlet-glyph"><path d={glyphs[kind]} /></svg>}
    {progress && <svg aria-hidden="true" viewBox="0 0 32 32" className="cloudlet-ring" data-progress={progress.kind}>
      <circle className="cloudlet-ring-track" cx="16" cy="16" r="15" />
      <circle className="cloudlet-progress-fill" cx="16" cy="16" r="15" pathLength="100" transform="rotate(-90 16 16)"
        strokeDasharray={!determinate ? '25 75' : preview || ring === 'static' ? `${Math.round(progress.value * 10000) / 100} 100` : '0 100'} />
    </svg>}
  </div>;
}

export function slotRenderer(actions: CardActions, handle: NotificationHandle,
  rejectSlotFocus: (previous: EventTarget | null) => void, source = 'Toaster.slot') {
  return (value: ReactNode) => <SlotBoundary content={value} actions={actions} handle={handle} source={source} rejectFocus={rejectSlotFocus} />;
}

/**
 * Status icon and title: the same DOM nodes in the pill and in the Island header,
 * so opening never re-creates them and the title can receive focus in place.
 */
export function Heading({ notification, slot, part, titleId, level: Title = 'h2', ring }: {
  notification: CardNotification; slot: (value: ReactNode) => ReactNode; part: PartClass<CardPart>;
  /** Omitted for the inert neighbour preview: no id, focus target, data hook or live progress. */
  titleId?: string;
  /** The title's heading element: `h2` in the Island, `h3` under the center's own heading. */
  level?: 'h2' | 'h3';
  ring?: RingMode | undefined;
}) {
  const title = part('title', 'cloudlet-title');
  return <div className="cloudlet-heading">
    <StatusIcon notification={notification} slot={slot} part={part} preview={titleId === undefined} ring={ring} />
    {titleId === undefined ? <Title className={title}>{notification.content.title}</Title>
      : <Title id={titleId} tabIndex={-1} data-cloudlet-title="" className={title}>{notification.content.title}</Title>}
  </div>;
}

/** Rich content of the inert neighbour preview: rendered as is, never checked or reported twice. */
export const previewSlot = (value: ReactNode) => <div className="cloudlet-slot">{value}</div>;

/** A settled factory can always retry through the API; only an unsuccessful attempt offers the button. */
type Operation = CardNotification['operation'];
const retryable = (operation: Operation): operation is NonNullable<Operation> => !!operation?.canRetry && operation.status !== 'fulfilled';

/**
 * The neighbour shown only while a finger drags the Island content:
 * the same layout as a live slide, but every control is a lookalike without
 * handlers, ids, links or tab stops. The caller puts it in an `inert` container.
 */
export function SlidePreview({ notification, labels, part }: { notification: CardNotification; labels: CloudletLabels; part: PartClass<CardPart> }) {
  const { content, operation, kind } = notification;
  const action = part('action', 'cloudlet-action');
  const lookalike = (children: ReactNode, primary = false) =>
    <button type="button" tabIndex={-1} className={primary ? `${action} cloudlet-primary` : action}>{children}</button>;
  // Only the body slides: the preview shows the neighbour's body under the live heading.
  return <div className="cloudlet-slide" data-kind={kind}>
    <div className={part('body', 'cloudlet-body')} data-kind={kind}>
      {content.description && <div className={part('description', 'cloudlet-description')}>
        {content.description.kind === 'text' ? <p>{content.description.text}</p> : previewSlot(content.description.content)}
      </div>}
      <div className={part('actions', 'cloudlet-actions')}>
        {content.action?.kind === 'command' && lookalike(content.action.label, true)}
        {content.action?.kind === 'link' && <a className={`${action} cloudlet-primary`}>{content.action.label}</a>}
        {retryable(operation) && lookalike(labels.retry)}
        {operation?.canCancel && lookalike(operation.cancelRequested ? labels.cancellationRequested : labels.cancel)}
      </div>
      {notification.action.status === 'failed' && <p className="cloudlet-action-error">{notification.action.message}</p>}
    </div>
  </div>;
}

/** Island slide body: description, progress, actions and the action error. */
export function Body({ notification, form, actions, labels, navigate, slot, part, titleId }: {
  notification: CardNotification; form: FormDraft | undefined; actions: CardActions;
  labels: Pick<CloudletLabels, 'retry' | 'cancel' | 'cancellationRequested'>; navigate: (handle: NotificationHandle) => void; slot: (value: ReactNode) => ReactNode; part: PartClass<CardPart>; titleId: string;
}) {
  const { handle, content, operation, action, kind } = notification;
  // The primary action is tinted with the status; retry and cancel stay neutral.
  const neutral = part('action', 'cloudlet-action');
  const primary = `${neutral} cloudlet-primary`;
  const id = useId();
  const command = content.action;
  const activateLink = (event: MouseEvent) => {
    // Observe cancellation after portal/application ancestors have handled activation.
    queueMicrotask(() => { if (!event.defaultPrevented) navigate(handle); });
  };
  return <div className={part('body', 'cloudlet-body')} data-kind={kind}>
    {content.description && <div className={part('description', 'cloudlet-description')}>
      {content.description.kind === 'text' && <p>{content.description.text}</p>}
      {content.description.kind === 'rich' && slot(content.description.content)}
    </div>}
    {command?.kind === 'form' && form && <Form key={formKey(command)} action={command} draft={form} notification={notification}
      actions={actions} part={part} titleId={titleId} actionErrorId={`${id}-action-error`} />}
    <div className={part('actions', 'cloudlet-actions')}>
      {command?.kind === 'command' && control('action', command.label, () => {
        if (action.status !== 'pending') actions.invokeAction(handle);
      }, { className: primary, 'aria-disabled': action.status === 'pending', 'aria-busy': action.status === 'pending',
        'aria-describedby': action.status === 'failed' ? `${id}-action-error` : undefined })}
      {command?.kind === 'link' && <a data-cloudlet-control="action" className={primary} href={command.href} target={command.target}
        rel={command.target === '_blank' ? [...new Set(`${command.rel ?? ''} noopener`.trim().split(/\s+/u))].join(' ') : command.rel}
        onClick={event => activateLink(event.nativeEvent)}
        onAuxClick={event => { if (event.button === 1) activateLink(event.nativeEvent); }}>{command.label}</a>}
      {retryable(operation) && control('retry', labels.retry, () => actions.retryOperation(handle, operation.token), { className: neutral })}
      {operation?.canCancel && control('cancel', operation.cancelRequested ? labels.cancellationRequested : labels.cancel, () => {
        if (!operation.cancelRequested) actions.cancelOperation(handle, operation.token);
      }, { className: neutral, 'aria-disabled': operation.cancelRequested })}
    </div>
    {action.status === 'failed' && <p id={`${id}-action-error`} className="cloudlet-action-error">{action.message}</p>}
  </div>;
}

// A new form action object starts a new draft in the controller, so its fields remount with the new defaults.
const formKeys = new WeakMap<FormAction, number>();
let nextFormKey = 0;
function formKey(action: FormAction): number {
  let key = formKeys.get(action);
  if (key === undefined) formKeys.set(action, key = ++nextFormKey);
  return key;
}

const TEXTAREA_ROWS = [3, 6] as const;

/** Rows instead of a height: a strict CSP forbids style attributes, and rows grow with the text. */
function fitRows(element: HTMLTextAreaElement): void {
  element.rows = TEXTAREA_ROWS[0];
  while (element.scrollHeight > element.clientHeight && element.rows < TEXTAREA_ROWS[1]) element.rows += 1;
}

/**
 * Look A: each field is a filled pill; the round submit button sits beside the last one. The fields
 * are uncontrolled: their text lives in the controller's draft and seeds them on mount, so typing
 * never waits for a snapshot round trip.
 */
function Form({ action, draft, notification, actions, part, titleId, actionErrorId }: {
  action: FormAction; draft: FormDraft; notification: CardNotification; actions: CardActions;
  part: PartClass<CardPart>; titleId: string; actionErrorId: string;
}) {
  const id = useId();
  const fields = useRef(new Map<string, HTMLInputElement | HTMLTextAreaElement>());
  const pending = notification.action.status === 'pending';
  const failed = notification.action.status === 'failed';
  const formError = draft.errors.form;
  const submit = () => {
    if (pending) return;
    const result = actions.invokeAction(notification.handle);
    if (result.status !== 'invalid') return;
    const first = action.fields.find(field => Object.hasOwn(result.errors.fields, field.name));
    if (first) fields.current.get(first.name)?.focus();
  };
  const field = (field: FormField, index: number, last: boolean) => {
    const fieldId = `${id}-${index}`;
    // Own keys only: a field named `constructor` must not read `Object.prototype`.
    const error = Object.hasOwn(draft.errors.fields, field.name) ? draft.errors.fields[field.name] : undefined;
    const props = {
      id: fieldId, name: field.name, className: part('field', 'cloudlet-field'), defaultValue: Object.hasOwn(draft.values, field.name) ? draft.values[field.name] : '',
      placeholder: field.placeholder ?? field.label, required: field.required, maxLength: field.maxLength,
      autoComplete: field.autoComplete, inputMode: field.inputMode, readOnly: pending,
      'aria-invalid': error === undefined ? undefined : true, 'aria-describedby': error === undefined ? undefined : `${fieldId}-error`,
    };
    const change = (element: HTMLInputElement | HTMLTextAreaElement) => actions.setFormValue(notification.handle, field.name, element.value);
    return <div key={field.name} className="cloudlet-form-row">
      <label htmlFor={fieldId} className="cloudlet-live">{field.label}</label>
      {field.kind === 'text'
        ? <input type="text" {...props} ref={element => { if (element) fields.current.set(field.name, element); }}
          onChange={event => change(event.currentTarget)} />
        : <textarea {...props} rows={TEXTAREA_ROWS[0]} ref={element => {
          if (!element) return;
          fields.current.set(field.name, element);
          fitRows(element);
        }} onChange={event => { change(event.currentTarget); fitRows(event.currentTarget); }}
          onKeyDown={(event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
            // Enter starts a new line in a textarea; ⌘ or Ctrl with Enter sends.
            if (event.key !== 'Enter' || !(event.metaKey || event.ctrlKey) || event.nativeEvent.isComposing) return;
            event.preventDefault();
            submit();
          }} />}
      {last && <button type="submit" data-cloudlet-control="action" className={part('action', 'cloudlet-action cloudlet-submit')}
        aria-label={action.label} aria-disabled={pending} aria-busy={pending}
        aria-describedby={failed ? actionErrorId : formError ? `${id}-error` : undefined}>
        {pending ? <svg aria-hidden="true" viewBox="0 0 16 16" className="cloudlet-spinner"><circle cx="8" cy="8" r="5.5" strokeDasharray="22 13" /></svg>
          : glyph('M8 13V3m0 0L3.5 7.5M8 3l4.5 4.5')}
      </button>}
      {error !== undefined && <p id={`${fieldId}-error`} className={part('field-error', 'cloudlet-field-error')}>{error}</p>}
    </div>;
  };
  return <form className={part('form', 'cloudlet-form')} noValidate aria-labelledby={titleId}
    onSubmit={event => { event.preventDefault(); submit(); }}>
    {action.fields.map((item, index) => field(item, index, index === action.fields.length - 1))}
    {formError && <p id={`${id}-error`} className="cloudlet-action-error">{formError}</p>}
  </form>;
}

export function closeButton(labels: CloudletLabels, part: PartClass, onClick: () => void) {
  return control('close', glyph('m4.5 4.5 7 7m0-7-7 7'), onClick, { 'aria-label': labels.close, className: part('close', 'cloudlet-close') });
}
