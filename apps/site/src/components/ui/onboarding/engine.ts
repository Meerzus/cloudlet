'use client';

import { createContext, useContext, useEffect, useLayoutEffect, useReducer, useRef, useState } from 'react';
import { describeTarget, resolveTarget, targetProblem, targetShown, type OnboardingPlacement, type OnboardingTarget, type ResolveOptions } from './geometry';
import {
  completedAtOf,
  isFinished,
  isRemindDue,
  localStore,
  markDismissed,
  markFinished,
  markShown,
  readRecord,
  resolveRemind,
  writeRecord,
  type OnboardingRemind,
} from './storage';

// The tour's steps without a face: what the current step is, what it waits for, what the tour
// remembers and how it finished. The highlight (onboarding.tsx) draws it with a dimmed cutout and a
// pill; another surface can draw the same steps its own way through `useOnboardingEngine`.

export interface OnboardingStep {
  /** Unique within the list; `step`, `defaultStep` and `onStepChange` speak in ids. */
  readonly id: string;
  /**
   * What the step points at; without one the pill stands in the centre. A target that is not on the
   * page yet is waited for (see `timeout`); one that never shows leaves the step in the centre.
   */
  readonly target?: OnboardingTarget;
  readonly title: string;
  readonly body?: string;
  /**
   * The step's short line in a checklist ("Create a project"); without it the checklist shows
   * `title`. The tour does not read it.
   */
  readonly task?: string;
  /** Side of the target for the pill; `auto` (the default) picks the side where it fits. */
  readonly placement?: OnboardingPlacement;
  /**
   * Also go on when the person acts on the target: `'click'` on a press, an `OnboardingAdvance` on its
   * event. Next and → still go on as well, unless the step has `requireAction`.
   */
  readonly advanceOn?: 'click' | OnboardingAdvance;
  /**
   * The step goes on only when the person acts on its target: the pill has no Next, → does nothing,
   * and an agent's `next` is refused. It goes on by `advanceOn`, or by a press on the target without
   * one. A step without a target, or one whose target is not found, keeps Next.
   */
  readonly requireAction?: boolean;
  /**
   * More elements cut out of the dimming beside the target and kept live — the drop zones of a step
   * that asks the person to drag something there. Each takes the forms of `target`; one that is not
   * on the page is left out until it shows. With `overlay="dim"` the page outside the target and its
   * areas stays blocked. The cutouts follow them as they move, Tab reaches into them as into the
   * target, and `advanceOn` listens on them too, so a `drop` there goes on.
   */
  readonly areas?: readonly OnboardingTarget[];
  /**
   * How long, in ms, the step waits for a target that is not on the page (or not shown) when it
   * becomes current: the pill already shows the step with Next off, the cutout holds where it was,
   * and the target is picked up as soon as it appears. Past this the step shows in the centre, as a
   * step without a target; a target that shows up later is still taken at the next press, key or
   * transition on the page. `0` does not wait; `Infinity` waits as long as the step is current.
   * Default 5000. The time counts from when the step became current and covers `before` too.
   */
  readonly timeout?: number;
  /**
   * Gets the page ready for the step — open a menu, go to another page with the app's router —
   * called each time the step becomes current, however it got there (Next, Back, the keys, a press
   * on an `advanceOn` target, a controlled `step`, the tour opening on it). A returned promise is
   * waited for (the pill shows the step with Next off, as while waiting for the target), then the
   * target is waited for as usual, all within `timeout`. The signal aborts when the step stops being
   * current — another step, the tour closing however it closes, unmounting — or when `timeout` runs
   * out first; a promise that settles after that changes nothing. A throw or a rejection is warned
   * about in development and the step goes on to its target. Nothing needs to be returned: there is
   * no clean-up function.
   */
  readonly before?: (context: OnboardingBeforeContext) => void | Promise<void>;
}

/**
 * A step goes on when `event` happens on its target and `when`, if given, returns `true` for it.
 * Events from inside the target reach it by bubbling (`input`, `change`, `click`, `keydown`); those
 * that do not bubble, like `focus`, count only on the target itself. An app's own condition is its own
 * event on the target (`target.dispatchEvent(new CustomEvent('project-created', { bubbles: true }))`)
 * or a controlled `step`. A `when` that throws is a development warning, and the step stays.
 */
export interface OnboardingAdvance {
  /** The event's type, such as `'input'`, `'change'` or an app's own `'project-created'`. */
  readonly event: string;
  /** Whether this event moves the tour on; without it, any such event does. */
  readonly when?: (event: Event) => boolean;
}

/** What a step's `before` is given. */
export interface OnboardingBeforeContext {
  /** Aborts once the step is no longer current or its `timeout` runs out: stop, and leave the page as it is. */
  readonly signal: AbortSignal;
}

/** What the current step is waiting for before it shows. */
export interface OnboardingWait {
  /** Id of the waiting step. */
  readonly step: string;
  /** `before`: the promise the step's `before` returned has not settled yet. `target`: the step's target is not on the page yet. */
  readonly for: 'before' | 'target';
}

export interface OnboardingFinish {
  /** `completed`: Done (or → , or a press on an `advanceOn` target) on the last step. `skipped`: Skip or Esc. */
  readonly reason: 'completed' | 'skipped';
  /** Id of the step the tour was on. */
  readonly step: string;
}

export interface OnboardingLabels {
  readonly next: string;
  /** Replaces Next on the last step. */
  readonly done: string;
  /** A tour of one step shows no Back. */
  readonly back: string;
  readonly skip: string;
  /** The count in the pill; `{n}` is the step's place and `{total}` the number of steps: "2/5". A tour of one step shows none. */
  readonly counter: string;
  /** Spoken before the step's title and text when a step shows: "Step 2 of 5". A tour of one step speaks none. */
  readonly position: string;
  /** Spoken in place of the step's text while the step waits for its `before` or its target: "Step 2 of 5. Title. Loading…". */
  readonly waiting: string;
  /** The checkbox a `remind` tour shows once it has been completed: checked, the tour stops opening on its own. */
  readonly dontShowAgain: string;
}

export const DEFAULT_LABELS: OnboardingLabels = {
  next: 'Next',
  done: 'Done',
  back: 'Back',
  skip: 'Skip',
  counter: '{n}/{total}',
  position: 'Step {n} of {total}',
  waiting: 'Loading…',
  dontShowAgain: "Don't show again",
};

/**
 * The props every surface of the tour takes: the steps, whether the tour is open and on which step,
 * what it remembers and what it tells the app. `Onboarding` adds its look on top.
 */
export interface OnboardingTourProps {
  readonly steps: readonly OnboardingStep[];
  /** Whether the tour is shown (controlled). */
  readonly open?: boolean;
  /** Whether the tour opens on its own after mount (uncontrolled). */
  readonly defaultOpen?: boolean;
  /**
   * Called when the person closes the tour (Done, Skip, Esc), and with `true` when a `remind` tour
   * opens on its own after mount; not when the app closes it through `open`, nor for the opening at
   * mount, which is the `defaultOpen` state.
   */
  readonly onOpenChange?: (open: boolean) => void;
  /** Id of the current step (controlled). */
  readonly step?: string;
  /** Step the tour starts on (uncontrolled); the first step by default. */
  readonly defaultStep?: string;
  readonly onStepChange?: (id: string) => void;
  /** How the person closed the tour; not called when the app closes it through `open`. */
  readonly onFinish?: (finish: OnboardingFinish) => void;
  /**
   * The current step starts or stops waiting: called with what it waits for when it begins and when
   * that changes (from `before` to `target`), and with `null` once it shows — `before` settled and
   * its target is there, or its `timeout` ran out — or when the tour closes or moves to a step that
   * does not wait. Not called when the tour unmounts.
   */
  readonly onWaitChange?: (wait: OnboardingWait | null) => void;
  /**
   * localStorage key for "show once": the tour records its first show and how it finished, and a
   * `defaultOpen` tour that was completed or skipped stays closed. An explicit `open` always shows it.
   */
  readonly storageKey?: string;
  /**
   * Bring the tour back: instead of showing once, a `defaultOpen` tour with `storageKey` opens on its
   * own again once `every` (default `'6h'`) has passed since it last showed, until `for` (default
   * `'7d'`) has passed since it first showed. It checks at mount and when the person comes back to
   * the tab, and waits while focus is in a field or a modal dialog is open. Skip and Esc put it off
   * until next time. Once the tour has been completed, later shows carry a "Don't show again" checkbox
   * that stops the reminders however that show ends. Durations are ms or a number and a unit: `'90s'`, `'30m'`, `'6h'`, `'7d'`, `'2w'`.
   * Needs `storageKey`; a controlled `open` is never changed.
   */
  readonly remind?: OnboardingRemind;
  /**
   * The attribute a `{ testId }` target is found by: `data-testid` by default; `data-test`, `data-cy`
   * or `data-qa` to match the app's tests.
   */
  readonly testIdAttribute?: string | undefined;
}

// --- Steps and waits ------------------------------------------------------------------------------

/** A value the app may control; without control the component keeps its own. Shared with the checklist. */
export function useControllable<T>(controlled: T | undefined, initial: T, onChange?: (value: T) => void) {
  const [own, setOwn] = useState(initial);
  const isControlled = controlled !== undefined;
  const value = isControlled ? controlled : own;
  const set = (next: T) => {
    if (!isControlled) setOwn(next);
    onChange?.(next);
  };
  return [value, set, setOwn] as const;
}

/** Inputs that neither type nor take arrows. */
export const PRESS_INPUTS = new Set(['button', 'checkbox', 'color', 'file', 'hidden', 'image', 'reset', 'submit']);

/** A label with `{n}` and `{total}` filled in: "2/5", "Step 2 of 5". */
export const fill = (template: string, n: number, total: number) => template.replace('{n}', String(n)).replace('{total}', String(total));

/** "Step 2 of 5. Title. Body": parts joined by a full stop unless one already ends a sentence. */
export function announcement(position: string, title: string, body: string | undefined): string {
  return [position, title, body]
    .map((part) => part?.trim() ?? '')
    .filter(Boolean)
    .reduce((text, part) => (text ? `${text}${/[.!?…:]$/.test(text) ? '' : '.'} ${part}` : part), '');
}

/** How long a step waits for its target by default, in ms. */
const WAIT_TIMEOUT = 5000;
/** The longest delay `setTimeout` keeps; a longer wait runs without a timer. */
const MAX_DELAY = 2 ** 31 - 1;

/** The step's `timeout`: the default when it is not given, `0` (no wait) for a negative or NaN one. */
function waitLimit(step: OnboardingStep): number {
  const limit = step.timeout ?? WAIT_TIMEOUT;
  return Number.isNaN(limit) || limit < 0 ? 0 : limit;
}

/** The step's `areas` as a list, whether it was given one or (by mistake) a single target. */
export function areaList(step: OnboardingStep | undefined): readonly OnboardingTarget[] {
  const areas: unknown = step?.areas;
  if (areas === undefined || areas === null) return [];
  return Array.isArray(areas) ? (areas as readonly OnboardingTarget[]) : [areas as OnboardingTarget];
}

/** The step's areas that are on the page, in order, each once. */
export function resolveAreas(step: OnboardingStep | undefined, document: Document, options: ResolveOptions): readonly Element[] {
  const found: Element[] = [];
  for (const area of areaList(step)) {
    const element = resolveTarget(area, document, options);
    if (element && !found.includes(element)) found.push(element);
  }
  return found;
}

/** How the step goes on by the person's action: its `advanceOn`, or a press for a step that requires the action without one. */
function advanceOf(step: OnboardingStep): OnboardingStep['advanceOn'] {
  return step.advanceOn ?? (step.requireAction === true ? 'click' : undefined);
}

/** The step goes on by a press only because it requires the action without `advanceOn`: a press on its target, not on its areas. */
const pressOnTargetOnly = (step: OnboardingStep) => step.advanceOn === undefined && step.requireAction === true;

/**
 * Told when a tour finds its step's target after it stopped waiting for it, so the step is on its
 * target after all. The checklist provides it to learn that a task's show found its target late.
 */
export const OnboardingTargetFound = createContext<(() => void) | null>(null);

/** @internal The agent's late-target listener, keyed by its wait callback so no extra prop is needed. */
export const onboardingLateTargetListeners = new WeakMap<NonNullable<OnboardingTourProps['onWaitChange']>, (step: string) => void>();

/** The step's target, when it is on the page and shown. */
export function shownTarget(step: OnboardingStep, document: Document, options: ResolveOptions): Element | null {
  const element = resolveTarget(step.target, document, options);
  return element && targetShown(element) ? element : null;
}

/** Where the current step is with its target: still waiting for it, or done waiting after the timeout. */
interface WaitGate {
  readonly index: number;
  readonly state: 'waiting' | 'timed-out';
}

/** The current step's `before`: its signal aborts when the step stops being current. */
interface BeforeRun {
  readonly controller: AbortController;
  /** Whether the tour waits for the promise it returned (the step's `timeout` leaves time to). */
  readonly awaited: boolean;
}

function thenable(value: unknown): value is PromiseLike<unknown> {
  return (typeof value === 'object' || typeof value === 'function') && value !== null && typeof (value as PromiseLike<unknown>).then === 'function';
}

/** A `before` that threw or rejected: warned about in development, unless the tour had already aborted it. */
function warnBefore(step: OnboardingStep, signal: AbortSignal, error: unknown) {
  if (signal.aborted || process.env.NODE_ENV === 'production') return;
  console.warn(`Onboarding: before of step "${step.id}" failed; the step goes on to its ${step.target === undefined ? 'show' : 'target'}.`, error);
}

// --- Reminders ------------------------------------------------------------------------------------

/** Inputs that do not take typing: pressing or picking them is not being in the middle of something. */
const NOT_TYPED = new Set([...PRESS_INPUTS, 'radio', 'range']);

/** Focus is where the person types: a text input, a `textarea`, a `select` or an editable region. */
function typing(element: Element | null): boolean {
  if (!element) return false;
  if (element.closest('[contenteditable]:not([contenteditable="false"])')) return true;
  if (element instanceof HTMLTextAreaElement || element instanceof HTMLSelectElement) return true;
  return element instanceof HTMLInputElement && !NOT_TYPED.has(element.type);
}

/**
 * A modal dialog is open: a native one (or a fullscreen element), which `:modal` matches, or one a
 * library draws as `aria-modal="true"` on a plain element (Radix, so shadcn's Dialog, Sheet and Alert
 * Dialog) while it is rendered. A browser without `:modal` sees only the second kind.
 */
function modalOpen(document: Document): boolean {
  try {
    if (document.querySelector(':modal') !== null) return true;
  } catch {
    // No `:modal` in this browser.
  }
  for (const element of document.querySelectorAll('[aria-modal="true"]')) {
    if (typeof element.checkVisibility !== 'function' || element.checkVisibility()) return true;
  }
  return false;
}

/** The person is in the middle of something a tour must not jump over: typing in a field or inside a modal dialog. */
function busy(document: Document): boolean {
  return typing(document.activeElement) || modalOpen(document);
}

export interface OnboardingReminderOptions {
  /** Check and listen; `false` while the tour is open or the app controls it. */
  readonly enabled: boolean;
  /** Where the tour's record is; without it nothing happens. */
  readonly storageKey: string | undefined;
  /** The reminder schedule; without it nothing happens. */
  readonly remind: OnboardingRemind | undefined;
  /**
   * The tour should open now. `initial`: decided by the first check after mount, so it is the tour's
   * starting state rather than news; later ones come from a return to the tab or the end of a wait.
   */
  readonly onDue: (due: { readonly initial: boolean }) => void;
}

/**
 * When a tour with reminders should open on its own. The first time it is enabled it checks at once;
 * from then on, while enabled, it checks again each time the tab becomes visible. A check finds the
 * reminder due (`isRemindDue` on the stored record) and the person not busy — focus in a field or a
 * modal dialog open — and calls `onDue`. While busy it waits: the check runs again when focus leaves
 * the field (`focusout`), a dialog closes (`close`, caught on the way down) or the page changes (an
 * `aria-modal` dialog a library removes without either), as well as on the next return to the tab. There is no timer: the tour never jumps out in the middle of work.
 */
export function useOnboardingReminder({ enabled, storageKey, remind, onDue }: OnboardingReminderOptions): void {
  const schedule = remind !== undefined && storageKey !== undefined ? resolveRemind(remind) : null;
  const every = schedule?.every;
  const span = schedule?.for;
  const due = useRef(onDue);
  useLayoutEffect(() => {
    due.current = onDue;
  });
  /** The first enabled check has not run yet. */
  const first = useRef(true);
  /** Due, but the person was busy: the next focusout or dialog close checks again. */
  const waiting = useRef(false);

  useEffect(() => {
    if (!enabled || storageKey === undefined || every === undefined || span === undefined) return;
    const document = window.document;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // Focus has not landed yet while focusout runs, and a closing dialog hands focus back after it closes.
    const later = () => {
      if (!waiting.current) return;
      clearTimeout(timer);
      timer = setTimeout(() => check(false), 0);
    };
    // While it waits: an `aria-modal` dialog a library removes or hides sends no `close`, and focus it
    // held may leave without a `focusout`, so a change to the page checks again too.
    const observer = typeof MutationObserver === 'function' ? new MutationObserver(later) : null;
    const watch = () => observer?.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['aria-modal', 'open', 'hidden', 'style', 'class'] });
    const check = (initial: boolean) => {
      waiting.current = false;
      observer?.disconnect();
      if (!isRemindDue(readRecord(localStore(), storageKey), { every, for: span }, Date.now())) return;
      if (busy(document)) {
        waiting.current = true;
        watch();
        return;
      }
      due.current({ initial });
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') check(false);
    };
    document.addEventListener('visibilitychange', onVisibility);
    document.addEventListener('focusout', later);
    // `close` does not bubble; a capturing listener on the document still sees every dialog's.
    document.addEventListener('close', later, true);
    if (first.current) {
      first.current = false;
      check(true);
    } else if (waiting.current) {
      watch();
    }
    return () => {
      clearTimeout(timer);
      observer?.disconnect();
      document.removeEventListener('visibilitychange', onVisibility);
      document.removeEventListener('focusout', later);
      document.removeEventListener('close', later, true);
    };
  }, [enabled, storageKey, every, span]);
}

/**
 * Development warnings for targets that can never point at anything — an empty or broken selector,
 * an `{ id }` or `{ testId }` without a value, a value of no known form — in a step's `target` or
 * `areas`, and for a `testIdAttribute` that is not an attribute name. Each one once per component.
 * Shared with the checklist.
 */
export function useTargetWarnings(steps: readonly OnboardingStep[], testIdAttribute: string | undefined): void {
  const warned = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (process.env.NODE_ENV === 'production' || typeof document === 'undefined') return;
    warned.current ??= new Set();
    const warn = (message: string) => {
      if (warned.current!.has(message)) return;
      warned.current!.add(message);
      console.warn(message);
    };
    if (testIdAttribute !== undefined && !/^[A-Za-z_][\w.:-]*$/.test(testIdAttribute)) {
      warn(`Onboarding: testIdAttribute ${JSON.stringify(testIdAttribute)} is not an attribute name; { testId } targets find nothing.`);
    }
    for (const step of steps) {
      const problem = targetProblem(step.target, document);
      if (problem) warn(`Onboarding: the target of step "${step.id}" is ${problem}; the step can never point at it.`);
      areaList(step).forEach((area, at) => {
        const trouble = targetProblem(area === undefined ? null : area, document);
        if (trouble) warn(`Onboarding: area ${at + 1} of step "${step.id}" is ${trouble}; it is left out.`);
      });
    }
  });
}

// --- Engine ---------------------------------------------------------------------------------------

/**
 * What draws the tour, as the engine sees it: the highlight's dimmed cutout and pill, or a guest in
 * the Toaster's Island. The engine decides which step is current, what it waits for and when the tour
 * opens and closes; the surface puts that on the screen and keeps focus where it belongs. A new
 * object each render is fine: the engine always calls the latest one.
 */
export interface OnboardingSurface {
  /** The document the tour's targets are found in; `null` while the surface has nothing on the page. */
  readonly document: Document | null;
  /** A step is on the screen: the tour has opened and is not closing. */
  readonly active: boolean;
  /**
   * Re-places the current step when it changes, as if it were placed anew: its target is resolved
   * again and its `advanceOn` listeners move. The highlight passes its `overlay`.
   */
  readonly layoutKey?: unknown;
  /**
   * The surface's own layer is on the page (the tour shows or is closing): set it up. The returned
   * function takes it down. Runs before the engine places the step in the same commit.
   */
  attach(): (() => void) | undefined;
  /** Whether a node is part of the surface itself: changes there are not news about the page. */
  contains(node: Node): boolean;
  /** The tour opens on `target` (`null`: in the centre), or holds while the step `waiting`. */
  open(target: Element | null, waiting: boolean): void;
  /** Shows the current step on `target` (`null`: in the centre); `changed` when another step was shown before. */
  show(target: Element | null, changed: boolean): void;
  /** Shows the current step waiting for its `before` or its target; `changed` as for `show`. */
  hold(changed: boolean): void;
  /** Another step became current while the tour showed and has been shown or held; `previous` is the previous step's target. */
  moved(previous: Element | null): void;
  /** The step still waits: a previous target that left the page closes the cutout where it is. */
  recheck(): void;
  /**
   * The tour closes: `completed` and `skipped` when the person finished it, `null` when the app closed
   * it through `open`. `target` is the step's target as it was. Call `done` once the surface has
   * settled: the layer goes away and an uncontrolled tour starts over next time.
   */
  close(reason: OnboardingFinish['reason'] | null, target: Element | null, done: () => void): void;
  /** The current step's areas as the surface follows them on the page; `advanceOn` listens on them too. */
  areas(): readonly Element[];
}

/** What `useOnboardingEngine` gives a surface to draw and drive. */
export interface OnboardingEngine {
  /** The tour is open (controlled or not), whether or not it has mounted yet. */
  readonly open: boolean;
  /** The tour shows a step: mounted, open and with steps. */
  readonly showing: boolean;
  /** The surface stays on the page: the tour shows, or is closing until the surface calls `done`. */
  readonly present: boolean;
  readonly steps: readonly OnboardingStep[];
  /** The current step; `undefined` only for a tour without steps. */
  readonly step: OnboardingStep | undefined;
  /** Its place in `steps`, from 0. */
  readonly index: number;
  readonly last: boolean;
  /** What the current step waits for, while it waits and the tour shows. */
  readonly wait: OnboardingWait | null;
  /** The current step waits (`wait` is set): Next is off. */
  readonly pending: boolean;
  /** The step goes on only by the person's action on its target: no Next, → does nothing. */
  readonly waits: boolean;
  /** "Don't show again": `offered` for this show of a `remind` tour once it was completed before; `checked` as recorded. */
  readonly optOut: { readonly offered: boolean; readonly checked: boolean };
  readonly toggleOptOut: (checked: boolean) => void;
  /** The element the current step points at, as resolved when it showed or found later. */
  readonly target: { readonly current: Element | null };
  readonly next: () => void;
  readonly back: () => void;
  /** Goes to the step with this id while the tour is open; an unknown id does nothing. */
  readonly go: (id: string) => void;
  /** The person finished the tour: records it, calls `onFinish` and closes. */
  readonly finish: (reason: OnboardingFinish['reason']) => void;
  /** Finds the current step's target on the page again (one the page replaced). */
  readonly relocate: () => Element | null;
  /** The current step's areas on the page, each once, in order. */
  readonly resolveAreas: () => readonly Element[];
  /** The surface follows another target or set of areas now: `advanceOn` listeners move to them. */
  readonly elementsChanged: (element: Element | null) => void;
  /** The step's target, not found when the step showed, is on the page after all. */
  readonly found: (element: Element) => void;
}

/** Where the current step is with its target: still waiting for it, or done waiting after the timeout. */
interface WaitGate {
  readonly index: number;
  readonly state: 'waiting' | 'timed-out';
}

/** The current step's `before`: its signal aborts when the step stops being current. */
interface BeforeRun {
  readonly controller: AbortController;
  /** Whether the tour waits for the promise it returned (the step's `timeout` leaves time to). */
  readonly awaited: boolean;
}

/**
 * The tour's steps without a face: the current step (controlled or not), Next, Back and `go`, the
 * waits of a step (`before`, its target, `timeout`, `advanceOn` and `requireAction`), the memory of
 * `storageKey` and `remind`, and how the tour finished. A surface draws what it says and calls back
 * as the page changes; the engine calls the surface to open, place, hold and close the step.
 */
export function useOnboardingEngine(options: OnboardingTourProps, surface: OnboardingSurface): OnboardingEngine {
  const { steps, open: openProp, defaultOpen = false, onOpenChange, step: stepProp, defaultStep, onStepChange, onFinish, onWaitChange, storageKey, remind, testIdAttribute } = options;
  const finding: ResolveOptions = { testIdAttribute };
  const initialStep = defaultStep ?? steps[0]?.id ?? '';
  /** The tour opens on its own when a reminder is due rather than once: it starts closed and asks the schedule. */
  const reminds = openProp === undefined && defaultOpen && storageKey !== undefined && remind !== undefined;
  const [open, setOpen, setOwnOpen] = useControllable(openProp, defaultOpen && !reminds, onOpenChange);
  const [stepId, setStepId, setOwnStep] = useControllable(stepProp, initialStep, onStepChange);
  const found = steps.findIndex((item) => item.id === stepId);
  const index = found === -1 ? 0 : found;
  const step = steps[index];
  const last = index === steps.length - 1;

  // Nothing renders on the server or in the hydration pass; the tour decides after mount. A tour
  // that would open on its own stays closed when its record says it was already finished; one with
  // `remind` is opened by the reminder below instead.
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    if (!reminds && storageKey !== undefined && openProp === undefined && defaultOpen && isFinished(readRecord(localStore(), storageKey))) setOwnOpen(false);
    setMounted(true);
    // Decided once, at mount.
  }, []);

  // Reminders: due at mount, the tour simply starts open; later it opens as the app would open it,
  // reporting `onOpenChange(true)`, and an uncontrolled step starts over.
  useOnboardingReminder({
    enabled: reminds && !open,
    storageKey,
    remind,
    onDue: ({ initial }) => {
      if (initial) {
        setOwnOpen(true);
        return;
      }
      if (stepProp === undefined) setOwnStep(initialStep);
      setOpen(true);
    },
  });

  const remindEvery = remind?.every;
  const remindFor = remind?.for;
  const remindGiven = remind !== undefined;
  const keyGiven = storageKey !== undefined;
  useEffect(() => {
    if (process.env.NODE_ENV === 'production' || !remindGiven) return;
    if (!keyGiven) {
      console.warn('Onboarding: remind needs storageKey to remember when the tour showed; without it the tour does not remind.');
      return;
    }
    const given: OnboardingRemind = { ...(remindEvery === undefined ? {} : { every: remindEvery }), ...(remindFor === undefined ? {} : { for: remindFor }) };
    for (const field of resolveRemind(given).invalid) {
      console.warn(`Onboarding: remind.${field} (${JSON.stringify(given[field])}) is not a positive duration such as '6h' or '7d'; the default is used.`);
    }
  }, [remindGiven, keyGiven, remindEvery, remindFor]);
  useTargetWarnings(steps, testIdAttribute);
  const showing = mounted && open && step !== undefined;
  // The surface stays while it closes: `exiting` holds it until the surface has settled.
  const [wasShowing, setWasShowing] = useState(showing);
  const [exiting, setExiting] = useState(false);
  if (showing !== wasShowing) {
    setWasShowing(showing);
    if (!showing) setExiting(true);
  }
  const present = showing || exiting;

  // "Don't show again": offered for the whole show when, as the show opens, the record says the tour
  // was completed before (a completion in this show offers it next time); checked if the person
  // already asked. Decided in the render that opens the show, so the surface's first measure has the row.
  const [optOut, setOptOut] = useState<{ readonly offered: boolean; readonly checked: boolean }>({ offered: false, checked: false });
  const [optOutFor, setOptOutFor] = useState(false);
  if (showing !== optOutFor) {
    setOptOutFor(showing);
    if (showing) {
      const record = remind !== undefined && storageKey !== undefined ? readRecord(localStore(), storageKey) : null;
      setOptOut({ offered: completedAtOf(record) !== undefined, checked: record?.dismissedAt !== undefined });
    }
  }
  const toggleOptOut = (checked: boolean) => {
    setOptOut((current) => ({ ...current, checked }));
    if (storageKey === undefined) return;
    const store = localStore();
    writeRecord(store, storageKey, markDismissed(readRecord(store, storageKey), checked, Date.now()));
  };
  /** The step's target was not found: a step that waits for a press on it keeps Next instead. */
  const [missing, setMissing] = useState(false);
  /**
   * The current step waits for its `before` to settle or its target to appear; `generation` tells one
   * wait from the next, so a quick Next through waiting steps restarts the watch for the last one.
   */
  const [wait, setWait] = useState<{ readonly step: string; readonly generation: number; readonly for: OnboardingWait['for'] } | null>(null);
  const pending = showing && wait !== null;
  // A step that requires the person to act on its target has no Next; one without a target, or whose
  // target was not found, has nothing to act on and keeps it.
  const waits = step?.requireAction === true && step.target !== undefined && !missing;

  /** Bumped when the surface follows another target or another set of areas: the `advanceOn` listeners move. */
  const [links, relink] = useReducer((count: number) => count + 1, 0);
  /** The element the current step points at, as resolved when it showed. */
  const target = useRef<Element | null>(null);
  /** How the person closed the tour; the app closing it through `open` leaves it null. */
  const closing = useRef<OnboardingFinish['reason'] | null>(null);
  /** The surface was told to close this show: a later commit while it closes (a controlled `step` reset) does not close it again. */
  const closeStarted = useRef(false);
  const shownIndex = useRef<number | null>(null);
  /** The current step's wait for its target, kept across re-runs of the step effect that are not a step change. */
  const gate = useRef<WaitGate | null>(null);
  const generation = useRef(0);
  /** What the current wait is on, read synchronously by the watch: `before` until its promise settles. */
  const waitFor = useRef<OnboardingWait['for']>('target');
  /** The current step's `before`, aborted when the step stops being current. */
  const run = useRef<BeforeRun | null>(null);
  /** Id of the step shown at `shownIndex`: a new list with another step there is a new step. */
  const shownId = useRef<string | null>(null);
  const latest = useRef({ steps, step, stepControlled: stepProp !== undefined, initialStep, onWaitChange, finding, surface });
  latest.current = { steps, step, stepControlled: stepProp !== undefined, initialStep, onWaitChange, finding, surface };
  /** The checklist's ear for a target found late (`OnboardingTargetFound`). */
  const onFoundLate = useContext(OnboardingTargetFound);
  const foundReport = useRef(onFoundLate);
  foundReport.current = onFoundLate;
  const layoutKey = surface.layoutKey;

  // The surface's lifetime: set up when it comes on the page, before the step is placed.
  useLayoutEffect(() => {
    if (!present) return;
    const detach = latest.current.surface.attach();
    if (!detach) return;
    return () => {
      detach();
      shownIndex.current = null;
    };
  }, [present]);

  // The step's `before` settled while the step is still current and waiting for it: the target is
  // waited for next, or the step shows (on its target, or in the centre without one).
  const ready = (current: OnboardingStep, controller: AbortController) => {
    const face = latest.current.surface;
    const document = face.document;
    if (controller.signal.aborted || run.current?.controller !== controller || waitFor.current !== 'before' || !document) return;
    const found = shownTarget(current, document, latest.current.finding);
    if (current.target !== undefined && !found) {
      waitFor.current = 'target';
      setWait((now) => (now ? { ...now, for: 'target' } : now));
      return;
    }
    gate.current = null;
    target.current = found;
    face.show(found, false);
    setWait(null);
  };

  // A step became current: the previous step's `before` is aborted and this step's is called. True
  // when the tour waits for the promise it returned; a `before` without one (or with `timeout: 0`)
  // is not waited for, and its signal still aborts when the step goes.
  const prepare = (current: OnboardingStep): boolean => {
    run.current?.controller.abort();
    run.current = null;
    if (!current.before) return false;
    const controller = new AbortController();
    const { signal } = controller;
    let result: unknown;
    try {
      result = current.before({ signal });
    } catch (error) {
      warnBefore(current, signal, error);
    }
    const promised = thenable(result);
    const awaited = promised && waitLimit(current) > 0;
    run.current = { controller, awaited };
    if (promised) {
      Promise.resolve(result).then(
        () => {
          if (awaited) ready(current, controller);
        },
        (error: unknown) => {
          warnBefore(current, signal, error);
          if (awaited) ready(current, controller);
        },
      );
    }
    return awaited;
  };

  // Open, change step, close.
  const stepKey = step?.id;
  const placement = step?.placement ?? 'auto';
  useLayoutEffect(() => {
    const face = latest.current.surface;
    const document = face.document;
    if (!showing) {
      if (!present || closeStarted.current) return;
      closeStarted.current = true;
      const reason = closing.current;
      closing.current = null;
      shownIndex.current = null;
      gate.current = null;
      run.current?.controller.abort();
      run.current = null;
      setWait(null);
      const was = target.current;
      target.current = null;
      const done = () => {
        setExiting(false);
        // An uncontrolled tour starts over next time.
        if (!latest.current.stepControlled) setOwnStep(latest.current.initialStep);
      };
      // No surface on the page (its step went away with the steps): nothing to animate, the close settles now.
      if (document) face.close(reason, was, done);
      else done();
      return;
    }
    closeStarted.current = false;
    if (!document) return;
    const current = latest.current.step;
    if (!current) return;
    // The same step again (the placement or the surface's layout changed): a wait goes on, a
    // timed-out one stays in the centre, and its `before` is not called again.
    const same = face.active && shownIndex.current === index && shownId.current === current.id;
    const kept = gate.current;
    if (same && kept?.index === index) {
      if (kept.state === 'waiting') face.hold(false);
      else face.show(null, false);
      return;
    }
    gate.current = null;
    // A step that became current: the previous step's `before` is over, this step's runs now.
    const preparing = same ? false : prepare(current);
    const resolved = preparing ? null : shownTarget(current, document, latest.current.finding);
    // A target that is not on the page yet is waited for (the watch below); with no time to wait the step shows in the centre now.
    const waiting = preparing || (current.target !== undefined && resolved === null && waitLimit(current) > 0);
    const lost = current.target !== undefined && resolved === null && !waiting;
    if (lost && process.env.NODE_ENV !== 'production') {
      console.warn(`Onboarding: the target of step "${current.id}" (${describeTarget(current.target!, latest.current.finding)}) is not on the page; the step shows in the centre.`);
    }
    setMissing(lost);
    if (waiting) {
      gate.current = { index, state: 'waiting' };
      generation.current += 1;
      waitFor.current = preparing ? 'before' : 'target';
      setWait({ step: current.id, generation: generation.current, for: waitFor.current });
    } else {
      setWait(null);
    }
    const previous = target.current;
    target.current = resolved;
    if (!face.active) {
      face.open(resolved, waiting);
    } else {
      const changed = shownIndex.current !== null && shownIndex.current !== index;
      if (waiting) face.hold(changed);
      else face.show(resolved, changed);
      face.moved(previous);
    }
    shownIndex.current = index;
    shownId.current = current.id;
  }, [showing, present, index, stepKey, placement, layoutKey]);

  // A step waiting for its target watches the page: after each change (a mutation outside the
  // surface, the end of a transition or an animation, a resize) it looks again on the next frame —
  // nothing runs while the page is still. The target showing up is shown, from wherever the surface
  // is; the timeout shows the step in the centre, and the step stops waiting either way.
  const waitGeneration = showing && wait !== null ? wait.generation : null;
  useEffect(() => {
    const face = latest.current.surface;
    const document = face.document;
    const current = latest.current.step;
    if (waitGeneration === null || !document || !current) return;
    const view = document.defaultView;
    const at = index;
    const limit = waitLimit(current);
    let done = false;
    let cancel: (() => void) | null = null;
    // `preparing`: the timeout ran out before `before` settled; its signal aborts, and a target
    // already on the page is still shown.
    const settle = (found: Element | null, preparing = false) => {
      done = true;
      gate.current = found ? null : { index: at, state: 'timed-out' };
      target.current = found;
      if (!found && current.target !== undefined) setMissing(true);
      if (!found && process.env.NODE_ENV !== 'production') {
        console.warn(
          preparing
            ? `Onboarding: before of step "${current.id}" did not finish within ${limit} ms; its signal is aborted and the step shows${current.target === undefined ? '' : ' in the centre'}.`
            : `Onboarding: the target of step "${current.id}" (${describeTarget(current.target!, latest.current.finding)}) did not appear within ${limit} ms; the step shows in the centre.`,
        );
      }
      latest.current.surface.show(found, false);
      setWait(null);
    };
    const check = () => {
      cancel = null;
      if (done) return;
      // While `before` runs the target is not looked for yet; a previous target leaving still closes the cutout where it is.
      const found = waitFor.current === 'before' ? null : shownTarget(current, document, latest.current.finding);
      if (found) settle(found);
      else latest.current.surface.recheck();
    };
    const expire = () => {
      if (done) return;
      const preparing = waitFor.current === 'before';
      if (preparing) run.current?.controller.abort();
      settle(current.target === undefined ? null : shownTarget(current, document, latest.current.finding), preparing);
    };
    const schedule = () => {
      if (done || cancel) return;
      if (typeof requestAnimationFrame === 'function') {
        const frame = requestAnimationFrame(check);
        cancel = () => cancelAnimationFrame(frame);
      } else {
        const timer = setTimeout(check, 16);
        cancel = () => clearTimeout(timer);
      }
    };
    // The surface's own frames (the cutout's path, the pill) are not news about the page.
    const observer = typeof MutationObserver === 'function' ? new MutationObserver((records) => records.some((record) => !latest.current.surface.contains(record.target)) && schedule()) : null;
    observer?.observe(document.documentElement, { childList: true, subtree: true, attributes: true, characterData: true });
    document.addEventListener('transitionend', schedule, true);
    document.addEventListener('animationend', schedule, true);
    view?.addEventListener('resize', schedule);
    const timer = Number.isFinite(limit) && limit <= MAX_DELAY ? setTimeout(expire, limit) : undefined;
    // The app's own effects may have put the target in place since the step showed.
    schedule();
    return () => {
      done = true;
      cancel?.();
      clearTimeout(timer);
      observer?.disconnect();
      document.removeEventListener('transitionend', schedule, true);
      document.removeEventListener('animationend', schedule, true);
      view?.removeEventListener('resize', schedule);
    };
    // A new wait each generation; `index` belongs to it.
  }, [waitGeneration]);

  // Tell the app when the step starts and stops waiting and what for: once per change, so a close or a
  // step change after a wait reports `null` once and a quick Next from one waiting step to another
  // reports the new one.
  const waiting: OnboardingWait | null = pending ? { step: wait.step, for: wait.for } : null;
  const waitingKey = waiting ? `${waiting.for} ${waiting.step}` : null;
  const reportedWait = useRef<string | null>(null);
  useEffect(() => {
    if (reportedWait.current === waitingKey) return;
    reportedWait.current = waitingKey;
    latest.current.onWaitChange?.(waiting);
    // `waitingKey` is `waiting` as a string.
  }, [waitingKey]);

  // The step's `before` ends with the tour.
  useLayoutEffect(
    () => () => {
      run.current?.controller.abort();
      run.current = null;
    },
    [],
  );

  // Memory: every show is written when the tour shows (the first one stays), the outcome when it finishes.
  useEffect(() => {
    if (!showing || storageKey === undefined) return;
    const store = localStore();
    writeRecord(store, storageKey, markShown(readRecord(store, storageKey), Date.now()));
  }, [showing, storageKey]);

  const finish = (reason: OnboardingFinish['reason']) => {
    if (!open || !step) return;
    closing.current = reason;
    if (storageKey !== undefined) {
      const store = localStore();
      writeRecord(store, storageKey, markFinished(readRecord(store, storageKey), reason, Date.now()));
    }
    onFinish?.({ reason, step: step.id });
    setOpen(false);
  };
  const next = () => {
    if (!open || pending) return;
    const following = steps[index + 1];
    if (following) setStepId(following.id);
    else finish('completed');
  };
  const back = () => {
    const previous = steps[index - 1];
    if (open && previous) setStepId(previous.id);
  };
  const go = (id: string) => {
    if (open && steps.some((item) => item.id === id)) setStepId(id);
  };
  const act = useRef(next);
  act.current = next;

  // A step with `advanceOn`: a press on its target or one of its areas, or its `advanceOn` event there
  // that `when` lets through, goes on — next to Next, unless the step requires the action (the page's
  // own handlers run as usual). A step with `requireAction` and no `advanceOn` goes on by a press on
  // its target alone: the areas are where things are dropped, not what the step asks for. Listens
  // once the target is there: a step still waiting for it has none yet; the listeners move when the
  // page replaces the target or an area appears. `when` is read when the event comes, so a new
  // function on every render does not re-attach the listener. The tour moves on once the event has
  // reached every listener: a browser renders between listeners of a real press, so moving on at
  // once would run the next step's `before` before the app's own handler — a File button that
  // toggles its menu would close the menu that `before` just opened.
  const advance = step ? advanceOf(step) : undefined;
  const advanceEvent = advance === undefined ? undefined : advance === 'click' ? 'click' : advance.event;
  const waitsKey = advance !== undefined && (step?.target === undefined || !missing) ? stepKey : undefined;
  const targetOnly = step !== undefined && pressOnTargetOnly(step);
  const when = useRef(advance);
  when.current = advance;
  useEffect(() => {
    const elements = [...new Set([target.current, ...(targetOnly ? [] : latest.current.surface.areas())])].filter((element): element is Element => element !== null);
    if (!showing || pending || waitsKey === undefined || advanceEvent === undefined || elements.length === 0) return;
    const onEvent = (event: Event) => {
      const rule = when.current;
      if (typeof rule === 'object' && rule.when) {
        let pass: boolean;
        try {
          pass = rule.when(event) === true;
        } catch (error) {
          if (process.env.NODE_ENV !== 'production') {
            console.warn(`Onboarding: the advanceOn "when" of step "${waitsKey}" threw, so the step stays.`, error);
          }
          return;
        }
        if (!pass) return;
      }
      if (moving === undefined) {
        moving = setTimeout(() => {
          // A controlled step the app keeps where it is: a later event may ask again.
          moving = undefined;
          act.current();
        }, 0);
      }
    };
    let moving: ReturnType<typeof setTimeout> | undefined;
    // One event reaches a target inside an area twice; `moving` makes it one step on.
    for (const element of elements) element.addEventListener(advanceEvent, onEvent);
    return () => {
      clearTimeout(moving);
      for (const element of elements) element.removeEventListener(advanceEvent, onEvent);
    };
    // A placement or layout change resolves the target again (the step effect above), and `links`
    // counts the surface following another target or set of areas: the listeners move to them.
  }, [showing, pending, waitsKey, advanceEvent, targetOnly, placement, layoutKey, links]);

  return {
    open,
    showing,
    present,
    steps,
    step,
    index,
    last,
    wait: waiting,
    pending,
    waits,
    optOut,
    toggleOptOut,
    target,
    next,
    back,
    go,
    finish,
    relocate: () => {
      const document = latest.current.surface.document;
      return document ? resolveTarget(latest.current.step?.target, document, latest.current.finding) : null;
    },
    resolveAreas: () => {
      const document = latest.current.surface.document;
      return document ? resolveAreas(latest.current.step, document, latest.current.finding) : [];
    },
    elementsChanged: (element) => {
      // The listeners of `advanceOn` move to the elements the surface follows now.
      if (target.current !== null && element !== null) target.current = element;
      relink();
    },
    found: (element) => {
      // The step shown without its target (in the centre) is on it now, as a waiting step that gets
      // its target: `advanceOn` listens there, Tab reaches it, a step with `requireAction` loses Next.
      target.current = element;
      gate.current = null;
      setMissing(false);
      relink();
      const { step, onWaitChange } = latest.current;
      if (step && onWaitChange) onboardingLateTargetListeners.get(onWaitChange)?.(step.id);
      foundReport.current?.();
    },
  };
}
