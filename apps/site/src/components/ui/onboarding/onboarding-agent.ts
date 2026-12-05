'use client';

import { useEffect, useLayoutEffect, useReducer, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { describeTarget, resolveTarget, targetShown, type ResolveOptions } from './geometry';
import { onboardingLateTargetListeners, useOnboardingReminder, type OnboardingFinish, type OnboardingStep, type OnboardingTourProps, type OnboardingWait } from './engine';
import { isFinished, localStore, markFinished, nextShowAt, readRecord, remindEndsAt, resolveRemind, watchRecord, writeRecord } from './storage';

// The Onboarding tour's side of the agent bridge (@cloudlet/agent). The tour never imports this
// file, so a page that does not call the hook ships none of it. The protocol and the connection are
// declared here structurally, as in the Color picker's adapter: this file compiles in a project
// without the bridge package, and installing the tour does not install the picker. The checklist's
// adapter (checklist-agent.ts) takes the protocol and the connection from here, so a tour and a
// checklist on one agent share who started a change.

// --- Protocol -----------------------------------------------------------------------------------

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
 * The bridge as the hooks take it: an agent made by `createAgent()` fits as is. Create it once,
 * outside render: a new object on every render connects the component again on every commit.
 *
 * @experimental The protocol may change before the bridge reaches 1.0.
 */
export interface AgentConnectorShape {
  readonly connect: (component: AgentComponentShape) => () => void;
}

/** Who made a change, as a change record names it; shared with the checklist's adapter. */
export type ChangeSourceShape = AgentChangeShape['source'];

// --- Connection ---------------------------------------------------------------------------------

/**
 * Runs `write` and commits every React update it scheduled before returning, so a step reads what
 * the component shows after it. The bridge calls `run` from a queued promise, never while React
 * renders or commits, where `flushSync` could not flush. An app that sets the value later (after a
 * server answers, or in a transition) is seen as not having taken it.
 */
export function commitNow(write: () => void): void {
  flushSync(write);
}

/**
 * Who starts the change the next commit shows, for every tour adapter on the same agent: a
 * component whose value changed in the commit that carries a person's or an agent's change names
 * the same author, even when the app hands the value to it through shared state. `mark` is called
 * right where the change starts and schedules a render of the adapter's component in the same
 * batch, so the commit that carries the change is the one that reads the mark. `settle` reads it
 * in that commit's layout effects; the mark is forgotten after the commit, whether or not a value
 * changed, so neither a mark the app ignored nor a value the app passes on in a later commit is
 * named after it. Adapters on different agents, or without one, never share a mark.
 */
export interface ChangeAuthor {
  readonly mark: (source: MarkSource) => void;
  /** The marked author of this commit, or `app` when nobody marked it. */
  readonly settle: () => ChangeSourceShape;
}

/** Who may mark a change: a person, an agent, or the tour itself (a reminder that opens it). */
type MarkSource = Exclude<ChangeSourceShape, 'app'>;

/** A mark and whether a commit has read it yet: only a read mark is forgotten. */
interface Mark {
  readonly source: MarkSource;
  read: boolean;
}

/** Where the adapters on one agent keep their mark. */
interface MarkSlot {
  current: Mark | null;
}

const marks = new WeakMap<AgentConnectorShape, MarkSlot>();

function slotOf(agent: AgentConnectorShape): MarkSlot {
  let slot = marks.get(agent);
  if (!slot) {
    slot = { current: null };
    marks.set(agent, slot);
  }
  return slot;
}

// Each adapter reads the mark in its own layout effect, in whatever order React runs them, so no
// read may forget it. It is forgotten in the passive effects of the commit that read it: the
// adapter that marked always renders in that commit, and React runs a commit's passive effects
// before it commits again, whichever microtasks come first. A mark set after the commit and before
// its passive effects has not been read yet, so it stays for the commit it belongs to.
export function useChangeAuthor(agent: AgentConnectorShape | null | undefined): ChangeAuthor {
  const [, rerender] = useReducer((count: number) => count + 1, 0);
  const [own] = useState((): MarkSlot => ({ current: null }));
  const slot = agent ? slotOf(agent) : own;
  // The slot of the committed render: steps and handlers mark there.
  const committed = useRef(slot);
  const [state] = useState(() => {
    let last: Mark | null = null;
    // An adapter that is not mounted renders no commit to read its mark, so it marks nothing: a
    // change it hears after unmounting (an eyedropper that answers late) would name a neighbor's.
    let mounted = false;
    const author: ChangeAuthor = freeze({
      mark(source: MarkSource) {
        if (!mounted) return;
        last = { source, read: false };
        committed.current.current = last;
        rerender();
      },
      settle() {
        const mark = committed.current.current;
        if (!mark) return 'app';
        mark.read = true;
        return mark.source;
      },
    });
    return {
      author,
      enter() {
        mounted = true;
        return () => {
          mounted = false;
          // Unmounted in the commit that carries its own mark: that commit was the mark's, read or not.
          if (last && committed.current.current === last) last.read = true;
        };
      },
      forget() {
        const held = committed.current;
        if (held.current?.read) held.current = null;
      },
    };
  });
  // Declared before the adapter's port, so `settle` reads this commit's slot.
  useLayoutEffect(() => { committed.current = slot; });
  useLayoutEffect(state.enter, [state]);
  useEffect(() => {
    state.forget();
    return state.forget;
  });
  return state.author;
}

/** What an adapter answers the bridge with: stable functions that read its committed state. */
export interface AgentPortMethods {
  readonly snapshot: () => readonly AgentEntryShape[];
  readonly check: (step: AgentStepCallShape) => AgentStepCheckShape;
  readonly run: (step: AgentStepCallShape, context: AgentRunContextShape) => AgentRunOutcomeShape | PromiseLike<AgentRunOutcomeShape>;
  /** What each verb of the adapter's records does, for an agent; the bridge copies it on connecting. */
  readonly verbs: AgentVerbsShape;
}

/**
 * Connects an adapter to `agent` as the component `name` while the calling component is mounted,
 * and again when either changes; nothing happens while `agent` is null or undefined. On every
 * commit, before connecting, it calls `commit`: the adapter reads what this commit shows and
 * returns `null` when the snapshot did not change, or the change records of this commit (an empty
 * array when nobody changed a value). The bridge then hears them in the same commit.
 *
 * Declared as one hook so the order holds: the adapter's state of a commit is in place before the
 * bridge first reads the snapshot. `methods` must be the same object for the component's life.
 *
 * @throws TypeError from `connect` for a name already connected: give a second component its own.
 */
export function useAgentPort(
  agent: AgentConnectorShape | null | undefined,
  name: string,
  methods: AgentPortMethods,
  commit: () => readonly AgentChangeShape[] | null,
): void {
  const [listeners] = useState(() => new Set<(changes?: readonly AgentChangeShape[]) => void>());
  useLayoutEffect(() => {
    const changes = commit();
    if (!changes) return;
    for (const listener of [...listeners]) {
      if (!listeners.has(listener)) continue;
      // A listener's error must not break React's commit or keep the others from hearing it.
      try { listener(changes); } catch (error) { queueMicrotask(() => { throw error; }); }
    }
  });
  useLayoutEffect(() => {
    if (!agent) return undefined;
    // The same function may subscribe twice; each subscription is removed on its own.
    const subscribe = (listener: (changes?: readonly AgentChangeShape[]) => void): (() => void) => {
      const own = (changes?: readonly AgentChangeShape[]): void => { listener(changes); };
      listeners.add(own);
      return () => { listeners.delete(own); };
    };
    return agent.connect(freeze({ protocol: 1 as const, name, snapshot: methods.snapshot, subscribe, check: methods.check, run: methods.run, verbs: methods.verbs }));
  }, [agent, name, methods, listeners]);
}


// --- Onboarding ---------------------------------------------------------------------------------

/** The tour's verbs: `start` while it is closed; `next`, `back`, `go` and `close` while it is open. */
export type OnboardingAction = 'start' | 'next' | 'back' | 'go' | 'close';

/** One step of the tour as the agent reads it: a map of the app's features. */
export type OnboardingEntryStep = {
  readonly id: string;
  readonly title: string;
  /** The step's text; `null` when it has none. */
  readonly body: string | null;
  /**
   * The step goes on only when the person acts on its target (`requireAction`: a press, or its
   * `advanceOn` event there), whether or not the target is on the page yet: no step of an agent
   * moves past it. A step with `advanceOn` alone does not wait: Next goes on too. The one exception
   * is the current step shown without its target after its `timeout` ran out — the tour gives it
   * Next, and so does the agent.
   */
  readonly waitsForPerson: boolean;
};

/**
 * What the current step waits for before it shows, as the tour reports it: its `before` to finish
 * or its target to appear on the page. The tour already shows the step's text, with Next off; the
 * step shows when the wait is over, or in the centre once its `timeout` runs out.
 *
 * @experimental The protocol may change before the bridge reaches 1.0.
 */
export type OnboardingEntryWaiting = {
  /** Id of the waiting step: the current one. */
  readonly step: string;
  /** `before`: the step's `before` has not finished (a menu opening, another page loading). `target`: its target is not on the page yet. */
  readonly for: 'before' | 'target';
  /** How the target reads, such as `selector "#billing"`; `null` for a step without one. */
  readonly target: string | null;
};

/**
 * When a tour with `remind` shows next, as its record says when the agent reads it. Times are ISO
 * strings. A tour the app opens itself (controlled `open`, or no `defaultOpen`) shows only when the
 * app opens it; the times are still when the schedule would bring it back.
 *
 * @experimental The protocol may change before the bridge reaches 1.0.
 */
export type OnboardingEntryRemind = {
  /**
   * When the tour opens on its own next — at mount or when the person comes back to the tab after
   * that time; a time already past means it is due. Before it has ever shown, the time it was first
   * read. `null` when it will not open on its own again: the person checked "Don't show again", or
   * the reminders have ended.
   */
  readonly nextAt: string | null;
  /** When the reminders end: `for` after the first show; `null` before the tour has ever shown. */
  readonly endsAt: string | null;
  /** The person checked "Don't show again". Only the person can: no step of an agent sets it. */
  readonly dismissed: boolean;
};

/**
 * The tour's record in the agent snapshot.
 *
 * @experimental The protocol may change before the bridge reaches 1.0.
 */
export type OnboardingEntry = {
  /** The tour's name in the bridge: `onboarding` unless the app named it. */
  readonly ref: string;
  readonly component: 'onboarding';
  /** Closed: `start`. Open: `next` unless the step waits for the person or is `waiting`, `back` past the first step, `go`, `close`. */
  readonly actions: readonly OnboardingAction[];
  /** How a person names the tour: the `label` option, else "Tour". */
  readonly label: string;
  /** Whether the tour is shown. */
  readonly open: boolean;
  /** Id of the step the tour shows; `null` while it is closed. */
  readonly step: string | null;
  /** Every step in order, whether or not the tour is open. */
  readonly steps: readonly OnboardingEntryStep[];
  /** The reminders of a tour with `remind` and `storageKey`; `null` without them. */
  readonly remind: OnboardingEntryRemind | null;
  /** What the current step waits for before it shows; `null` when it shows, and while the tour is closed. */
  readonly waiting: OnboardingEntryWaiting | null;
};

/** @experimental The protocol may change before the bridge reaches 1.0. */
export interface OnboardingAgentOptions {
  /** The tour's name in the bridge, `[a-z][a-z0-9-]*`; default `onboarding`. A second tour on one agent needs its own. */
  readonly name?: string;
  /** How the agent's messages name the tour; default "Tour". */
  readonly label?: string;
}

const freeze = Object.freeze;
const quote = JSON.stringify;
const EMPTY: readonly never[] = freeze([]);
const UNAVAILABLE: AgentRunOutcomeShape = freeze({ status: 'unavailable' });

const WAITS = 'A step whose waitsForPerson is true goes on only when the person acts on its target, even one on another page: no step moves forward past it.';
/** The tour's verbs for an agent; exported for the tests. */
export const ONBOARDING_VERBS: AgentVerbsShape = freeze({
  onboarding: freeze({
    start: `args [] or [id]: the id of one of steps. Opens the closed tour at that step, else where it starts (the first step unless the app chose another). ${WAITS} The result is { open, step } after it.`,
    next: 'args []: shows the step after the current one; on the last step it finishes the tour as completed and closes it. Not available while the current step waits for the person, or while it is waiting (the record\'s waiting: its before has not finished or its target is not on the page yet; it shows when that is done). The result is { open, step } after it.',
    back: 'args []: shows the step before the current one, past the first step. The result is { open, step } after it.',
    go: `args [id]: the id of one of steps. Shows that step, earlier or later; a step with before gets the page ready itself (opens a menu, goes to another page), and the record's waiting says so until it shows. ${WAITS} The result is { open, step } after it.`,
    close: 'args []: closes the open tour as skipped, the way the person\'s Skip does: a tour with remind comes back at remind.nextAt. Only the person can stop the reminders, with "Don\'t show again". The result is { open, step } after it.',
  }),
});

const list = (steps: readonly OnboardingEntryStep[]) => steps.map((step) => quote(step.id)).join(', ');
/** Messages of the tour's refusals; labels and ids come from the app, values from the agent, so all are quoted. */
const texts = freeze({
  takes: (step: AgentStepCallShape, what: string) => `${quote(step.action)} on ${quote(step.ref)} takes ${what}.`,
  empty: (label: string) => `${quote(label)} has no steps.`,
  closed: (label: string) => `${quote(label)} is closed. Open it with "start" first.`,
  alreadyOpen: (label: string, at: string) => `${quote(label)} is already open at step ${quote(at)}. Use "go" to show another step.`,
  noStep: (id: string, label: string, steps: readonly OnboardingEntryStep[]) => `There is no step ${quote(id)} in ${quote(label)}. Its steps: ${list(steps)}.`,
  first: (label: string, at: string) => `${quote(label)} is at its first step, ${quote(at)}: there is no step before it.`,
  waits: (label: string, at: string) =>
    `Step ${quote(at)} of ${quote(label)} waits for the person to act on what it points at; the tour goes on when they do. Wait for them, go back, or close the tour.`,
  passes: (step: AgentStepCallShape, id: string, label: string, waiting: string) =>
    `${quote(step.action)} to step ${quote(id)} would move past step ${quote(waiting)} of ${quote(label)}, which waits for the person to act on what it points at. Show ${quote(waiting)} and let them do it.`,
  waitingTarget: (label: string, at: string, target: string) =>
    `Step ${quote(at)} of ${quote(label)} is waiting for its target, ${target}; it shows when that appears. Wait, go back, or close the tour.`,
  waitingBefore: (label: string, at: string) =>
    `Step ${quote(at)} of ${quote(label)} is getting ready: its before has not finished; it shows when that is done. Wait, go back, or close the tour.`,
  notOpened: (label: string) => `The app did not open ${quote(label)}: it is still closed.`,
  notMoved: (id: string, label: string, at: string) => `The app did not show step ${quote(id)} of ${quote(label)}: it still shows step ${quote(at)}.`,
  notClosed: (label: string, at: string) => `The app did not close ${quote(label)}: it still shows step ${quote(at)}.`,
});

/**
 * The props the hook reads and hands back: the tour's own, and how it leaves. Both presentations fit,
 * `Onboarding` and `OnboardingIsland`, so the hook imports neither and pulls in no presentation.
 */
type OnboardingAgentProps = OnboardingTourProps & { readonly exit?: 'collapse' | 'complete' | undefined };

const DEFAULT_NAME = 'onboarding';
const DEFAULT_LABEL = 'Tour';

/** The step's target, when it is on the page and shown, as the tour looks for it. */
function targetOnPage(step: OnboardingStep, options: ResolveOptions): boolean {
  if (typeof document === 'undefined') return false;
  const element = resolveTarget(step.target, document, options);
  return element !== null && targetShown(element);
}

/** The step does not wait for its target at all (`timeout` 0, negative or NaN), as the tour reads it. */
const noTime = (step: OnboardingStep) => step.timeout !== undefined && (Number.isNaN(step.timeout) || step.timeout <= 0);

/**
 * Whether a step waits for the person: it goes on only by a press or another event on its target
 * (`requireAction`; a step with `advanceOn` alone also goes on by Next). Whether its target is on
 * the page now does not matter — a step on another page gets there through `before` — except for the current step that shows without its target: after its
 * `timeout` ran out (`missed`), or with no time to wait. The tour gives that one Next.
 */
function waitsForPerson(step: OnboardingStep, current: boolean, missed: string | null, options: ResolveOptions): boolean {
  if (step.requireAction !== true || step.target === undefined) return false;
  if (!current) return true;
  return missed !== step.id && !(noTime(step) && !targetOnPage(step, options));
}

const sameSteps = (a: readonly OnboardingEntryStep[], b: readonly OnboardingEntryStep[]) =>
  a.length === b.length && a.every((step, index) => {
    const other = b[index];
    return other !== undefined && step.id === other.id && step.title === other.title && step.body === other.body && step.waitsForPerson === other.waitsForPerson;
  });
const sameWaiting = (a: OnboardingEntryWaiting | null, b: OnboardingEntryWaiting | null) =>
  a === b || (a !== null && b !== null && a.step === b.step && a.for === b.for && a.target === b.target);
const sameActions = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((item, index) => item === b[index]);
/** Same reminders; before the tour has ever shown (no `endsAt`) the time it was first read stands. */
const sameRemind = (a: OnboardingEntryRemind | null, b: OnboardingEntryRemind | null) =>
  a === b || (a !== null && b !== null && a.dismissed === b.dismissed && a.endsAt === b.endsAt && (a.nextAt === b.nextAt || a.endsAt === null));
/** The latest time a `Date` holds; a schedule past it (`for: 1e16`) reads as that day rather than throwing. */
const LATEST = 8.64e15;
const iso = (time: number | null) => (time === null ? null : new Date(Math.min(time, LATEST)).toISOString());

/** What a step answers with: where the tour stands after it. */
const standing = (entry: OnboardingEntry): AgentValueShape => freeze({ open: entry.open, step: entry.step });

interface Committed {
  readonly entry: OnboardingEntry;
  readonly entries: readonly OnboardingEntry[];
  /** Where `start` without an id opens the tour. */
  readonly start: string;
  /** Hand a new step or open state to whoever owns it, as the committed render's props say. */
  readonly writeStep: (id: string) => void;
  readonly writeOpen: (open: boolean) => void;
  /** Closes the tour the way the person's Done or Skip does: memory, `onFinish`, then `open`. */
  readonly finish: (reason: OnboardingFinish['reason'], at: string) => void;
}

/**
 * Connects an `Onboarding` tour to the agent bridge through its props:
 *
 * ```tsx
 * const tour = useOnboardingAgent(agent, { steps, defaultOpen: true, storageKey: 'tour' });
 * <Onboarding {...tour} />
 * ```
 *
 * The tour appears in `agent.snapshot()` as one record (`OnboardingEntry`): whether it is open, the
 * step it shows, and every step's id, title and text, so the agent can read it as a map of the app.
 * It takes the steps `start [id?]`, `next`, `back`, `go [id]` and `close`, all allowed by default;
 * each answers with `{ open, step }` after it. No step moves forward past a step that waits for the
 * person to act on its target (`requireAction`), even one on another page: `next` on it, and `go` or
 * `start` beyond it, answer with an error — unless the tour shows it without its target after its
 * `timeout`, with Next. While the current step waits for its `before` or its target, the record's
 * `waiting` says which and `next` answers with an error; `back`, `go` and `close` work, and `go` or
 * `start` to a step with `before` runs it, so an agent can take the person across pages. Waiting
 * changes the snapshot but reaches `agent.subscribe` as no change of its own. `next` on the last
 * step finishes the tour as `completed` and `close` as `skipped`, the way Done and Skip do: the tour's `storageKey` record
 * and `onFinish` hear them, then `onOpenChange(false)`, and the tour leaves as it would after them
 * (the hook sets its `exit`): a completed tour opens the cutout past the screen.
 *
 * Each change reaches `agent.subscribe` under the keys `open` and `step` (`null` while closed) with
 * who started it: `user` through the tour, `agent` through a step, `app` when the app changed the
 * props itself; closing by Done, Skip, Esc, `next` or `close` carries the reason (`completed` or
 * `skipped`). A tour without `open` (or `step`) is uncontrolled: the hook holds it, keeps the
 * `storageKey` rule of a `defaultOpen` tour and the return to the first step after closing, and
 * hands the tour controlled props. With `remind` as well, such a tour opens on its own as the tour
 * itself would — at mount or when the person comes back to the tab, once a reminder is due and they
 * are not typing in a field or inside a modal dialog — and the change reaches `agent.subscribe` from
 * `system`; after mount it calls `onOpenChange(true)` and starts over at the first step. The record's
 * `remind` says when it shows next, when the reminders end and whether the person checked "Don't
 * show again"; the agent's `close` only puts the tour off until then, and no step checks the box.
 * With `agent` null or undefined the props come back as they are and nothing connects; keep the
 * same agent for the component's life.
 *
 * A step answers by what the tour shows once React has committed the app's update: where it stands,
 * or "The app did not…" when nothing changed.
 *
 * @experimental The protocol may change before the bridge reaches 1.0.
 */
export function useOnboardingAgent<Props extends OnboardingAgentProps>(
  agent: AgentConnectorShape | null | undefined,
  props: Props,
  options: OnboardingAgentOptions = {},
): Props {
  const { steps, open, defaultOpen = false, onOpenChange, step, defaultStep, onStepChange, onFinish, storageKey, remind, testIdAttribute } = props;
  /** How the tour finds its targets: the agent reads them the same way. */
  const finding: ResolveOptions = { testIdAttribute };
  const initialStep = defaultStep ?? steps[0]?.id ?? '';
  /** The hook holds a tour that reminds: it opens when a reminder is due, as the tour itself does. */
  const reminds = open === undefined && defaultOpen && storageKey !== undefined && remind !== undefined;
  // The tour's own rule: a `defaultOpen` tour whose record says it finished stays closed. The tour
  // renders nothing before it mounts, so a server that saw no storage cannot disagree with it. A tour
  // that reminds starts closed and asks the reminder after mount, which also waits while the person
  // is busy.
  const [ownOpen, setOwnOpen] = useState(() => defaultOpen && !reminds && !(storageKey !== undefined && isFinished(readRecord(localStore(), storageKey))));
  const [ownStep, setOwnStep] = useState(initialStep);
  // An uncontrolled tour starts over when it opens again; until then it keeps the step it closed
  // on, so the closing pill does not change its text.
  const [restart, setRestart] = useState(false);
  const givenOpen = open ?? ownOpen;
  // How the agent's last `next` or `close` finished the tour: the tour leaves the way Done or Skip
  // would, not as an app's close. Cleared when the tour opens again.
  const [ended, setEnded] = useState<OnboardingFinish['reason'] | null>(null);
  const [seenOpen, setSeenOpen] = useState(givenOpen);
  if (seenOpen !== givenOpen) {
    setSeenOpen(givenOpen);
    if (givenOpen) setEnded(null);
    if (step === undefined) {
      if (!givenOpen) setRestart(true);
      else if (restart) {
        setOwnStep(initialStep);
        setRestart(false);
      }
    }
  }
  const givenStep = step ?? (restart && givenOpen ? initialStep : ownStep);
  const startStep = step ?? (restart ? initialStep : ownStep);

  // What the current step waits for, as the tour reports it through `onWaitChange`; and the current
  // step the tour showed without its target once the wait ran out, which gets Next back.
  const [wait, setWait] = useState<OnboardingWait | null>(null);
  const lastWait = useRef<OnboardingWait | null>(null);
  const missed = useRef<string | null>(null);

  const author = useChangeAuthor(agent);
  const committed = useRef<Committed | null>(null);
  /** Why the tour is closing, from a person's Done or Skip or an agent's step; read by the commit that closes it. */
  const reason = useRef<OnboardingFinish['reason'] | null>(null);

  const name = options.name ?? DEFAULT_NAME;
  const label = options.label ?? DEFAULT_LABEL;
  const writeStep = (id: string): void => {
    if (step === undefined) {
      setOwnStep(id);
      setRestart(false);
    }
    onStepChange?.(id);
  };
  const writeOpen = (next: boolean): void => {
    if (open === undefined) setOwnOpen(next);
    onOpenChange?.(next);
  };
  const readRemind = (): OnboardingEntryRemind | null => {
    if (remind === undefined || storageKey === undefined) return null;
    const record = readRecord(localStore(), storageKey);
    const schedule = resolveRemind(remind);
    return freeze({
      nextAt: iso(nextShowAt(record, schedule, Date.now())),
      endsAt: iso(remindEndsAt(record, schedule)),
      dismissed: record?.dismissedAt !== undefined,
    });
  };
  const finish = (why: OnboardingFinish['reason'], at: string): void => {
    if (storageKey !== undefined) {
      const store = localStore();
      writeRecord(store, storageKey, markFinished(readRecord(store, storageKey), why, Date.now()));
    }
    reason.current = why;
    setEnded(why);
    onFinish?.({ reason: why, step: at });
    writeOpen(false);
  };

  const [methods] = useState((): AgentPortMethods => {
    type Plan =
      | { readonly ok: false; readonly message?: string }
      | { readonly ok: true; readonly state: Committed; readonly apply: (() => void) | null; readonly fail: (now: OnboardingEntry) => string };
    const plan = (call: AgentStepCallShape): Plan => {
      const state = committed.current;
      if (!state || call.ref !== state.entry.ref) return { ok: false };
      const { entry } = state;
      const { label, steps: all } = entry;
      const { action, args } = call;
      const indexOf = (id: string) => all.findIndex((item) => item.id === id);
      /** The first step from `from` up to `to` (not included) that waits for the person. */
      const blocker = (from: number, to: number) => all.slice(Math.max(from, 0), to).find((item) => item.waitsForPerson);
      const wanted = (): string | Plan => {
        const [id] = args;
        if (typeof id !== 'string') return { ok: false, message: texts.takes(call, 'the id of a step') };
        return indexOf(id) === -1 ? { ok: false, message: texts.noStep(id, label, all) } : id;
      };
      if (action === 'start') {
        if (args.length > 1) return { ok: false, message: texts.takes(call, 'nothing or the id of a step') };
        if (all.length === 0) return { ok: false, message: texts.empty(label) };
        if (entry.open) return { ok: false, message: texts.alreadyOpen(label, entry.step ?? '') };
        let id = state.start;
        if (args.length === 1) {
          const given = wanted();
          if (typeof given !== 'string') return given;
          const from = Math.max(indexOf(state.start), 0);
          const waiting = blocker(from, indexOf(given));
          if (waiting) return { ok: false, message: texts.passes(call, given, label, waiting.id) };
          id = given;
        }
        // The step shown when the tour opens: an unknown start reads as the first step, as the tour does.
        const shown = indexOf(id) === -1 ? all[0]!.id : id;
        return {
          ok: true, state,
          apply: () => {
            if (shown !== state.start) state.writeStep(shown);
            state.writeOpen(true);
          },
          fail: (now) => (now.open ? texts.notMoved(shown, now.label, now.step ?? '') : texts.notOpened(now.label)),
        };
      }
      if (action !== 'next' && action !== 'back' && action !== 'go' && action !== 'close') return { ok: false };
      if (!entry.open || entry.step === null) return { ok: false, message: texts.closed(label) };
      const at = entry.step;
      const index = indexOf(at);
      const moveTo = (id: string): Plan => ({
        ok: true, state, apply: id === at ? null : () => state.writeStep(id),
        fail: (now) => (now.open ? texts.notMoved(id, now.label, now.step ?? '') : texts.notOpened(now.label)),
      });
      const close = (why: OnboardingFinish['reason']): Plan => ({
        ok: true, state, apply: () => state.finish(why, at), fail: (now) => texts.notClosed(now.label, now.step ?? at),
      });
      if (action === 'close') {
        if (args.length > 0) return { ok: false, message: texts.takes(call, 'nothing') };
        return close('skipped');
      }
      if (action === 'next') {
        if (args.length > 0) return { ok: false, message: texts.takes(call, 'nothing') };
        const { waiting } = entry;
        if (waiting) {
          return { ok: false, message: waiting.for === 'before' || waiting.target === null ? texts.waitingBefore(label, at) : texts.waitingTarget(label, at, waiting.target) };
        }
        if (all[index]?.waitsForPerson) return { ok: false, message: texts.waits(label, at) };
        const following = all[index + 1];
        return following ? moveTo(following.id) : close('completed');
      }
      if (action === 'back') {
        if (args.length > 0) return { ok: false, message: texts.takes(call, 'nothing') };
        const previous = all[index - 1];
        return previous ? moveTo(previous.id) : { ok: false, message: texts.first(label, at) };
      }
      if (args.length !== 1) return { ok: false, message: texts.takes(call, 'the id of a step') };
      const id = wanted();
      if (typeof id !== 'string') return id;
      const waiting = blocker(index, indexOf(id));
      if (waiting) return { ok: false, message: texts.passes(call, id, label, waiting.id) };
      return moveTo(id);
    };
    return freeze({
      snapshot: () => committed.current?.entries ?? EMPTY,
      verbs: ONBOARDING_VERBS,
      check(call: AgentStepCallShape): AgentStepCheckShape {
        const verdict = plan(call);
        if (!verdict.ok) return freeze(verdict.message === undefined ? { available: false as const } : { available: false as const, message: verdict.message });
        return freeze({ available: true as const, permission: 'allow' as const, names: freeze({ target: verdict.state.entry.label }) });
      },
      // Read again from the committed state: props may have changed while the step waited.
      run(call: AgentStepCallShape): AgentRunOutcomeShape {
        const verdict = plan(call);
        if (!verdict.ok) return verdict.message === undefined ? UNAVAILABLE : freeze({ status: 'unavailable', message: verdict.message });
        const before = verdict.state.entry;
        if (!verdict.apply) return freeze({ status: 'done', result: standing(before) });
        const apply = verdict.apply;
        commitNow(() => {
          author.mark('agent');
          apply();
        });
        const now = committed.current;
        // The app unmounted the tour in answer to the step.
        if (!now) return freeze({ status: 'done', gone: true });
        return now.entry.open === before.open && now.entry.step === before.step
          ? freeze({ status: 'failed', message: verdict.fail(now.entry) })
          : freeze({ status: 'done', result: standing(now.entry) });
      },
    });
  });

  // Reads this commit's props: what the tour shows now, the record and, if it changed, who changed
  // it. Never the latest props: a later render may not have committed yet.
  const commit = (): readonly AgentChangeShape[] | null => {
    if (!agent) {
      committed.current = null;
      reason.current = null;
      author.settle();
      return null;
    }
    const why = reason.current;
    reason.current = null;
    const source = author.settle();
    const before = committed.current;
    const old = before?.entry;
    const isOpen = givenOpen && steps.length > 0;
    // A step id the tour does not know shows its first step, as the tour itself does.
    const currentStep = isOpen ? (steps.find((item) => item.id === givenStep) ?? steps[0]!) : null;
    // The step that missed its target is no longer current: it waits again when it comes back.
    if (missed.current !== null && missed.current !== currentStep?.id) missed.current = null;
    const shownSteps: OnboardingEntryStep[] = steps.map((item) => ({
      id: item.id, title: item.title, body: item.body ?? null, waitsForPerson: waitsForPerson(item, item === currentStep, missed.current, finding),
    }));
    const current = currentStep ? shownSteps[steps.indexOf(currentStep)]! : null;
    const freshWaiting: OnboardingEntryWaiting | null = currentStep && wait && wait.step === currentStep.id
      ? { step: wait.step, for: wait.for, target: currentStep.target === undefined ? null : describeTarget(currentStep.target, finding) }
      : null;
    const keptWaiting = old && sameWaiting(old.waiting, freshWaiting) ? old.waiting : freshWaiting && freeze(freshWaiting);
    const actions: OnboardingAction[] = [];
    if (!current) actions.push('start');
    else {
      const index = shownSteps.indexOf(current);
      if (!current.waitsForPerson && !keptWaiting) actions.push('next');
      if (index > 0) actions.push('back');
      actions.push('go', 'close');
    }
    const atStep = current?.id ?? null;
    const keptSteps = old && sameSteps(old.steps, shownSteps) ? old.steps : freeze(shownSteps.map((item) => freeze(item)));
    const fresh = readRemind();
    const keptRemind = old && sameRemind(old.remind, fresh) ? old.remind : fresh;
    const entry: OnboardingEntry = old && old.ref === name && old.label === label && old.open === isOpen && old.step === atStep
      && old.steps === keptSteps && sameActions(old.actions, actions) && old.remind === keptRemind && old.waiting === keptWaiting
      ? old
      : freeze({ ref: name, component: 'onboarding', actions: freeze(actions), label, open: isOpen, step: atStep, steps: keptSteps, remind: keptRemind, waiting: keptWaiting });
    committed.current = {
      entry, entries: before && entry === old ? before.entries : freeze([entry]), start: startStep, writeStep, writeOpen, finish,
    };
    // The first commit is announced by connecting.
    if (!old || entry === old) return null;
    const changes: AgentChangeShape[] = [];
    if (entry.open !== old.open) {
      const record = { ref: name, component: 'onboarding', label, key: 'open', value: entry.open, previous: old.open, source };
      changes.push(freeze(!entry.open && why !== null ? { ...record, reason: why } : record));
    }
    if (entry.step !== old.step) changes.push(freeze({ ref: name, component: 'onboarding', label, key: 'step', value: entry.step, previous: old.step, source }));
    return changes.length > 0 ? freeze(changes) : EMPTY;
  };

  useAgentPort(agent, name, methods, commit);
  // The record changes without a render of this hook — the tour writes each show and the person's
  // "Don't show again", another tab may write it — so each write renders it again: the commit reads
  // `remind` anew and tells the agent the snapshot may have changed.
  const [, refreshSnapshot] = useReducer((count: number) => count + 1, 0);
  const watched = agent && remind !== undefined ? storageKey : undefined;
  useEffect(() => (watched === undefined ? undefined : watchRecord(watched, refreshSnapshot)), [watched]);
  // Time passes without a write: a return to the tab, when the tour checks its reminder, reads `remind` anew too.
  useEffect(() => {
    if (watched === undefined) return undefined;
    const onVisibility = () => {
      if (document.visibilityState === 'visible') refreshSnapshot();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [watched]);
  // Reminders: due at mount, the tour simply starts open (no `onOpenChange`, as `defaultOpen`); later
  // it opens as the app would open it, and starts over at the first step. Either way the tour opened
  // itself, so the agent hears it from `system`.
  // Without an agent the props go back as they are and the tour reminds on its own.
  useOnboardingReminder({
    enabled: Boolean(agent) && reminds && !givenOpen,
    storageKey,
    remind,
    onDue: ({ initial }) => {
      author.mark('system');
      if (initial) setOwnOpen(true);
      else writeOpen(true);
    },
  });
  // Unmounted (or, under StrictMode, about to mount again): a step in flight finds no tour.
  useLayoutEffect(() => () => { committed.current = null; }, []);

  if (!agent) return props;

  const handleOpenChange = (next: boolean): void => {
    author.mark('user');
    writeOpen(next);
  };
  const handleStepChange = (id: string): void => {
    author.mark('user');
    writeStep(id);
  };
  const handleFinish = (finished: OnboardingFinish): void => {
    reason.current = finished.reason;
    onFinish?.(finished);
  };
  // The tour calls it after the commit that changed the step, so the committed step is already the
  // one it shows: a wait that ends on that same step with no target there ran out of time.
  const handleWaitChange = (next: OnboardingWait | null): void => {
    const previous = lastWait.current;
    lastWait.current = next;
    if (next) missed.current = null;
    else if (previous && committed.current?.entry.step === previous.step) {
      const shown = steps.find((item) => item.id === previous.step);
      if (shown && shown.target !== undefined && !targetOnPage(shown, finding)) missed.current = previous.step;
    }
    setWait(next);
    props.onWaitChange?.(next);
  };
  onboardingLateTargetListeners.set(handleWaitChange, (id) => {
    if (committed.current?.entry.step !== id) return;
    missed.current = null;
    refreshSnapshot();
  });

  const exit = ended === null ? props.exit : ended === 'completed' ? 'complete' : 'collapse';
  return { ...props, open: givenOpen, step: givenStep, exit, onOpenChange: handleOpenChange, onStepChange: handleStepChange, onFinish: handleFinish, onWaitChange: handleWaitChange };
}
