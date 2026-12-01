'use client';

import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { springEasing, type SpringConfig } from '@/lib/spring';
import { resolveTarget, targetShown, type ResolveOptions } from './geometry';
import { MOTION, Onboarding, OnboardingTargetFound, prefersStill, snapshot, useControllable, useTargetWarnings, type OnboardingFinish, type OnboardingStep, type OnboardingWait } from './onboarding';
import { SPRING_STEP, SpringChannel } from './spring-channel';
import {
  checklistProgress,
  isChecklistFinished,
  localStore,
  markChecklistFinished,
  readChecklistRecord,
  withDone,
  withExpanded,
  withoutChecklistOutcome,
  writeChecklistRecord,
  type OnboardingChecklistOutcome,
} from './storage';
import './checklist.css';

export type { OnboardingChecklistOutcome } from './storage';

/** The corner of the viewport the checklist stands in. */
export type OnboardingChecklistPosition = 'bottom-right' | 'bottom-left' | 'top-right' | 'top-left';

/**
 * Where the checklist goes when a task's show ends (done, Close, Esc): `list` opens the panel again
 * when it was open as the show started, with focus on the next task; `pill` stays folded.
 */
export type OnboardingChecklistAfterTask = 'list' | 'pill';

export interface OnboardingChecklistFinish {
  /** `completed`: every task is done (after the "All set" beat). `dismissed`: Dismiss in the panel. */
  readonly reason: OnboardingChecklistOutcome;
}

export interface OnboardingChecklistLabels {
  /** The pill's caption and the panel's heading: "Get started". */
  readonly title: string;
  /** The count in the pill; `{n}` is the number of tasks done and `{total}` the number of tasks: "2/5". */
  readonly counter: string;
  /** The count beside the panel's heading and in what a screen reader hears: "2 of 5". */
  readonly progress: string;
  /** The panel's button that folds it back into the pill. */
  readonly collapse: string;
  /** The panel's button that puts the checklist away (`onFinish({ reason: 'dismissed' })`). */
  readonly dismiss: string;
  /** The pill's caption once every task is done, also spoken then. */
  readonly allSet: string;
  /** Spoken after a done task's name: "Create a project, done"; and in the pill's name: "Get started, 2 of 5 done". */
  readonly done: string;
  /** The button that ends a task's show without marking it (the tour's Skip). */
  readonly close: string;
  /** Spoken when a task gets done; `{task}` is its line, `{n}` and `{total}` the progress: "Create a project: done. 2 of 5." */
  readonly taskDone: string;
}

export const DEFAULT_CHECKLIST_LABELS: OnboardingChecklistLabels = {
  title: 'Get started',
  counter: '{n}/{total}',
  progress: '{n} of {total}',
  collapse: 'Collapse',
  dismiss: 'Dismiss',
  allSet: 'All set',
  done: 'done',
  close: 'Close',
  taskDone: '{task}: done. {n} of {total}.',
};

export interface OnboardingChecklistProps {
  /** The tasks: the tour's steps; a step's `task` is its line in the list (its `title` without one). */
  readonly steps: readonly OnboardingStep[];
  /** Whether the checklist is on the screen (controlled). */
  readonly open?: boolean;
  /**
   * Whether it shows on its own after mount (uncontrolled). With `storageKey`, a checklist that was
   * completed or dismissed before stays closed; an explicit `open` always shows it.
   */
  readonly defaultOpen?: boolean;
  /** Called with `false` when it leaves on its own: Dismiss, or every task done. Not when the app closes it through `open`. */
  readonly onOpenChange?: (open: boolean) => void;
  /** Whether the panel with the list is open, rather than the pill (controlled). */
  readonly expanded?: boolean;
  /**
   * Whether the panel starts open (uncontrolled); each new show starts so. With `storageKey`, the way
   * the person last left it (opened or folded) wins.
   */
  readonly defaultExpanded?: boolean;
  /**
   * Called when the person opens or folds the panel (the pill, Collapse, Esc), when a task's show
   * folds it and `afterTask` opens it again, and during the "All set" beat.
   */
  readonly onExpandedChange?: (expanded: boolean) => void;
  /**
   * Where it goes when a task's show ends — the task done, Close or Esc: `list` (default) opens the
   * panel again when it was open as the show started, with the next task marked and focused, so the
   * person goes on with Enter; `pill` stays folded into the pill.
   */
  readonly afterTask?: OnboardingChecklistAfterTask;
  /**
   * Id of the task shown now, `null` for none (controlled). Setting it shows the task as a press on it
   * would; a task that is done, or not in the list, does not show.
   */
  readonly active?: string | null;
  /**
   * Called with a task's id when the person presses a task that is not done, and with `null` when its
   * show ends: the target acted on, Close, Esc, pressing the pill, or the task done elsewhere.
   */
  readonly onActiveChange?: (active: string | null) => void;
  /** Ids of the tasks done (controlled); ids the list does not have are not counted. */
  readonly done?: readonly string[];
  /** Ids of the tasks done at first (uncontrolled); the memory under `storageKey` wins when it has a record. */
  readonly defaultDone?: readonly string[];
  /** Called with the new list when a task gets done in its show (the target acted on, or Done for a task without a target). */
  readonly onDoneChange?: (done: readonly string[]) => void;
  /** How the checklist finished: after the "All set" beat, or Dismiss. Not called when the app closes it through `open`. */
  readonly onFinish?: (finish: OnboardingChecklistFinish) => void;
  /**
   * localStorage key of the checklist's own record (not the tour's key): an uncontrolled `done` is
   * read from it after mount and written to it, and how it finished is kept, so a `defaultOpen`
   * checklist that finished stays closed. Whether the person left the panel open or folded is kept
   * too and read for an uncontrolled `expanded`. With a controlled `done` only how it finished and
   * the panel are written. Start over with a new key (`"get-started-v2"`).
   */
  readonly storageKey?: string;
  /** The corner it stands in; `bottom-right` by default. The distance from the edges is `--onboarding-checklist-offset` (12 px) plus the safe area. */
  readonly position?: OnboardingChecklistPosition;
  /** How a task's show points at its target: `none` (default) rings it and leaves the page live, `dim` darkens the page around it. */
  readonly overlay?: 'dim' | 'none';
  readonly labels?: Partial<OnboardingChecklistLabels>;
  /** Moves without growth, like the system's reduced motion or a `data-reduced-motion` ancestor of `<body>`. */
  readonly reducedMotion?: boolean;
  /** The attribute a `{ testId }` target is found by, as in the tour: `data-testid` by default. */
  readonly testIdAttribute?: string | undefined;
  /** Class on the checklist; set `--onboarding-*` and `--onboarding-checklist-*` variables through it. */
  readonly className?: string;
}

// --- Motion ---------------------------------------------------------------------------------------

/** The checklist grows into view and shrinks away on the tour's shape springs, as CSS easings. */
const GROW = springEasing(MOTION.shapeOpen);
const SHRINK = springEasing(MOTION.shapeClose);
/** The progress ring fills on the slide spring. */
const FILL = springEasing(MOTION.slide);
/** The opacity of the arrival and the leave, in ms. */
const FADE = 220;

/**
 * The "All set" beat, in ms from the last task done: the panel opens with every check, folds back,
 * and the checklist leaves. Reduced motion keeps the beat but shortens it.
 */
const BEAT = { expand: 400, collapse: 1700, leave: 2900 } as const;
const BEAT_STILL = { expand: 200, collapse: 1400, leave: 2200 } as const;

/** The live region speaks this long after the change, so quick changes speak once and the region exists before it changes. */
const ANNOUNCE_DELAY = 150;

/** Longest frame the springs integrate at once (a backgrounded tab must not teleport them). */
const MAX_FRAME = 0.064;

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
const px = (value: number) => `${Math.round(value * 100) / 100}px`;

interface Size {
  readonly width: number;
  readonly height: number;
}

/**
 * The checklist's shape: one box whose width and height move on springs between the pill's size and
 * the panel's, from the current value and speed, so a quick second press picks the movement up where
 * it is. The box is anchored in its corner, so it grows out of it. The first aim places it at once;
 * reduced motion always does.
 */
class Shell {
  private element: HTMLElement | null = null;
  private readonly width = new SpringChannel(0, MOTION.shapeOpen);
  private readonly height = new SpringChannel(0, MOTION.shapeOpen);
  private still = false;
  private placed = false;
  private frame = 0;
  private last = 0;
  private carry = 0;
  private readonly written = { width: '', height: '' };

  attach(element: HTMLElement) {
    this.element = element;
  }

  detach() {
    if (this.frame) cancelAnimationFrame(this.frame);
    this.frame = 0;
    this.element = null;
    this.placed = false;
    this.written.width = this.written.height = '';
  }

  setStill(still: boolean) {
    this.still = still || typeof requestAnimationFrame !== 'function';
    if (this.still) this.finish();
  }

  aim(size: Size, config: SpringConfig) {
    if (!this.element) return;
    if (!this.placed || this.still) {
      this.placed = true;
      this.width.jump(size.width);
      this.height.jump(size.height);
      this.render();
      return;
    }
    if (size.width === this.width.target && size.height === this.height.target) return;
    this.width.retarget(size.width, config);
    this.height.retarget(size.height, config);
    if (!this.frame) {
      this.last = now();
      this.carry = 0;
      this.frame = requestAnimationFrame(this.tick);
    }
  }

  private finish() {
    if (this.frame) cancelAnimationFrame(this.frame);
    this.frame = 0;
    this.width.jump(this.width.target);
    this.height.jump(this.height.target);
    this.render();
  }

  private readonly tick = (time: number) => {
    this.frame = 0;
    if (!this.element) return;
    const elapsed = Math.min(MAX_FRAME, Math.max(0, (time - this.last) / 1000));
    this.last = time;
    const steps = Math.floor((elapsed + this.carry) / SPRING_STEP + 1e-6);
    this.carry = elapsed + this.carry - steps * SPRING_STEP;
    const moving = [this.width.advance(steps * SPRING_STEP), this.height.advance(steps * SPRING_STEP)].some(Boolean);
    this.render();
    if (moving) this.frame = requestAnimationFrame(this.tick);
  };

  private render() {
    const element = this.element;
    if (!element) return;
    const width = px(Math.max(0, this.width.value));
    const height = px(Math.max(0, this.height.value));
    if (width !== this.written.width) {
      element.style.width = width;
      this.written.width = width;
    }
    if (height !== this.written.height) {
      element.style.height = height;
      this.written.height = height;
    }
  }
}

/**
 * Swaps text through a 6 px blur, as the tour's pill does: the inert copy of the text before the
 * change blurs out over the live text that blurs in. A swap that interrupts a swap starts the
 * outgoing copy from what is on screen.
 */
function useBlurSwap(key: string, present: boolean, still: () => boolean) {
  const text = useRef<HTMLSpanElement>(null);
  const leaving = useRef<HTMLSpanElement>(null);
  const copy = useRef<HTMLElement | null>(null);
  const shownKey = useRef<string | null>(null);
  const running = useRef<Animation | null>(null);
  useLayoutEffect(() => {
    const live = text.current;
    const out = leaving.current;
    const previous = copy.current;
    const was = shownKey.current;
    shownKey.current = present ? key : null;
    if (!present || was === null || was === key || !live || !out || !previous || still() || typeof live.animate !== 'function') return;
    const shown = parseFloat(live.ownerDocument.defaultView?.getComputedStyle(live).opacity ?? '1');
    const from = Number.isFinite(shown) ? shown : 1;
    running.current?.cancel();
    out.replaceChildren(previous);
    previous
      .animate({ opacity: [from, 0], filter: [`blur(${MOTION.blur * (1 - from)}px)`, `blur(${MOTION.blur}px)`] }, { duration: MOTION.blurOut, easing: 'ease-in', fill: 'forwards' })
      .finished.then(() => previous.remove(), () => {});
    running.current = live.animate({ opacity: [0, 1], filter: [`blur(${MOTION.blur}px)`, 'blur(0px)'] }, { duration: MOTION.blurIn, easing: 'ease-out', fill: 'backwards' });
  }, [key, present]);
  // A fresh copy after every commit: the next change blurs it out.
  useLayoutEffect(() => {
    copy.current = present && text.current ? snapshot(text.current) : null;
  });
  return { text, leaving };
}

// --- Helpers --------------------------------------------------------------------------------------

const fill = (template: string, values: Record<string, string | number>) => template.replace(/\{(\w+)\}/g, (match, name: string) => (name in values ? String(values[name]) : match));

/** Parts joined by a full stop unless one already ends a sentence. */
function sentences(parts: readonly string[]): string {
  return parts
    .map((part) => part.trim())
    .filter(Boolean)
    .reduce((text, part) => (text ? `${text}${/[.!?…:]$/.test(text) ? '' : '.'} ${part}` : part), '');
}

const sameIds = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((id, at) => id === b[at]);

/** Can take focus now: connected, enabled, not inert. */
function canFocus(element: Element | null): element is HTMLElement {
  return element instanceof HTMLElement && element.isConnected && (element as HTMLButtonElement).disabled !== true && element.closest('[inert]') === null;
}

const focusLost = (document: Document) => {
  const active = document.activeElement;
  return !active || active === document.body || active === document.documentElement;
};

const NO_DONE: readonly string[] = [];

/** The step's target is on the page and shown, as the tour looks for it. */
function targetThere(step: OnboardingStep, document: Document, options: ResolveOptions): boolean {
  const element = resolveTarget(step.target, document, options);
  return element !== null && targetShown(element);
}

/** The step's `timeout` leaves no time to wait (the tour's rule): a missing target shows in the centre at once. */
function waitsNot(step: OnboardingStep): boolean {
  const limit = step.timeout ?? 1;
  return Number.isNaN(limit) || limit <= 0;
}

/**
 * A task with a target is done by acting on it — its `advanceOn`, or a press on the target without
 * one — and, unless the step says `requireAction: false`, only so: its show has no Done, so a task is
 * not marked done without being done. With `requireAction: false` the show's Done marks it too.
 */
function asShown(step: OnboardingStep): OnboardingStep {
  if (step.target === undefined) return step;
  const requireAction = step.requireAction ?? true;
  // A step that requires the action goes on by a press on its target without `advanceOn` (not on its areas).
  if (step.advanceOn !== undefined || requireAction) return { ...step, requireAction };
  return { ...step, advanceOn: 'click', requireAction };
}

/** The first task not done after `after` in the list, going round; the first not done without `after`. */
function nextTask(steps: readonly OnboardingStep[], done: ReadonlySet<string>, after: string | null): string | null {
  const from = after === null ? -1 : steps.findIndex((step) => step.id === after);
  for (let offset = 1; offset <= steps.length; offset += 1) {
    const step = steps[(from + offset + steps.length) % steps.length];
    if (step && !done.has(step.id)) return step.id;
  }
  return null;
}

/** The task the checklist's tour shows: `open` until the show leaves, `exit` how it leaves when the checklist closes it. */
interface Show {
  readonly step: OnboardingStep;
  readonly open: boolean;
  readonly exit: 'collapse' | 'complete';
}

// --- Component ------------------------------------------------------------------------------------

/**
 * A "get started" checklist on the tour's steps. In its corner a dark pill shows a progress ring,
 * "Get started" and "2/5"; pressing it grows the pill into a panel with the list of tasks, Collapse
 * and Dismiss, and folding it shrinks the same shape back. The width and height move on the tour's
 * springs and quick presses pick the movement up where it is; the rows appear one after another, a
 * done task's check draws as a line, the count and the caption change through a blur and the ring
 * fills. When every task is done the caption turns to "All set", the panel opens with every check,
 * folds back and the checklist leaves; Dismiss puts it away at once. Under reduced motion (system,
 * `reducedMotion`, or `data-reduced-motion` on `<body>` or `<html>`) nothing grows: the panel and the
 * pill swap with a short fade and checks appear at once.
 *
 * The pill is a button with `aria-expanded` and the progress in its name ("Get started, 2 of 5
 * done"); pressing it moves focus into the panel, a region named by its heading. Tasks are buttons;
 * a done task stays in the list with `aria-disabled` and "done" in its name. Esc in the panel and
 * Collapse fold it and return focus to the pill. A live region speaks a task getting done ("Create a
 * project: done. 2 of 5.") and "All set".
 *
 * Pressing a task that is not done (or setting `active`) folds the panel and shows the task with the
 * tour's `Onboarding` of that one step, grown out of the pill: a ring on its target (`overlay="dim"`
 * darkens the page around it) and a pill with the step's title and text. The step's `before`, its
 * wait for the target and its `advanceOn` work as in the tour. Acting on the target — pressing it, or
 * the step's own `advanceOn` event — marks the task done, and only that: the show has no Done unless
 * the step says `requireAction: false`, when its Done marks the task too. A task without a target
 * stands in the centre and its Done marks it; a target that was not found leaves the pill in the
 * centre with Close alone, and nothing is marked. Close and Esc end the show. When the show ends the
 * panel opens again if it was open as the show started (`afterTask="list"`, the default): the new
 * check draws, the next task not done is marked and takes focus, so Enter goes on to it. With
 * `afterTask="pill"`, or a show started while it was folded, it stays folded and focus is on the pill.
 * The panel folds only for a show or by the person's hand (the pill, Collapse, Esc); with
 * `storageKey` the way the person left it is kept across reloads.
 *
 * Renders into `<body>` with `position: fixed`, below the tour's layer, nothing on the server. With
 * `storageKey` it remembers what was done and how it finished. Styles: checklist.css, imported here
 * (`--onboarding-*`, `--onboarding-checklist-*`).
 */
export function OnboardingChecklist({
  steps,
  open: openProp,
  defaultOpen = false,
  onOpenChange,
  expanded: expandedProp,
  defaultExpanded = false,
  onExpandedChange,
  afterTask = 'list',
  active: activeProp,
  onActiveChange,
  done: doneProp,
  defaultDone = NO_DONE,
  onDoneChange,
  onFinish,
  storageKey,
  position = 'bottom-right',
  overlay = 'none',
  labels: partial,
  reducedMotion = false,
  testIdAttribute,
  className,
}: OnboardingChecklistProps) {
  const labels = { ...DEFAULT_CHECKLIST_LABELS, ...partial };
  useTargetWarnings(steps, testIdAttribute);
  const [open, setOpen, setOwnOpen] = useControllable(openProp, defaultOpen, onOpenChange);
  const [expanded, setExpanded, setOwnExpanded] = useControllable(expandedProp, defaultExpanded, onExpandedChange);
  const [active, setActive, setOwnActive] = useControllable<string | null>(activeProp, null, onActiveChange);
  const [done, setDone, setOwnDone] = useControllable(doneProp, defaultDone, onDoneChange);
  const doneControlled = doneProp !== undefined;
  const progress = checklistProgress(steps, done);
  const doneSet = new Set(progress.done);

  // Nothing renders on the server or in the hydration pass. After mount an uncontrolled `done` comes
  // from the record, and a `defaultOpen` checklist that finished stays closed.
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    if (storageKey !== undefined) {
      const record = readChecklistRecord(localStore(), storageKey);
      if (record && !doneControlled) setOwnDone(record.done);
      if (record?.expanded !== undefined && expandedProp === undefined) setOwnExpanded(record.expanded);
      if (openProp === undefined && defaultOpen && isChecklistFinished(record)) setOwnOpen(false);
    }
    setMounted(true);
    // Decided once, at mount.
  }, []);

  // Memory: an uncontrolled `done` is written as it changes (from the render after mount on, which
  // already has the record's list); a controlled one is the app's to keep.
  useEffect(() => {
    if (!mounted || doneControlled || storageKey === undefined) return;
    const store = localStore();
    const record = readChecklistRecord(store, storageKey);
    if (sameIds(record?.done ?? NO_DONE, done)) return;
    writeChecklistRecord(store, storageKey, withDone(record, done));
  }, [mounted, done, doneControlled, storageKey]);

  const showing = mounted && open && steps.length > 0;
  // The layer stays while it leaves: `exiting` holds it until the leave has run.
  const [wasShowing, setWasShowing] = useState(showing);
  const [exiting, setExiting] = useState(false);
  if (showing !== wasShowing) {
    setWasShowing(showing);
    if (!showing) setExiting(true);
  }
  const present = showing || exiting;

  const ids = useId();
  const panelId = `${ids}-panel`;
  const headingId = `${ids}-heading`;
  const root = useRef<HTMLDivElement>(null);
  const pill = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLElement>(null);
  const live = useRef<HTMLDivElement>(null);
  const shell = useRef<Shell | null>(null);
  shell.current ??= new Shell();
  /** Where focus goes when the checklist leaves with focus inside: the element it came from. */
  const returnTo = useRef<HTMLElement | null>(null);
  /** The person asked to move focus with the next expand or collapse (the pill, Collapse, Esc). */
  const focusIntent = useRef(false);
  const still = useRef(true);
  const latest = useRef({ reducedMotion, expandedControlled: expandedProp !== undefined, activeControlled: activeProp !== undefined, defaultExpanded, storageKey, afterTask });
  latest.current = { reducedMotion, expandedControlled: expandedProp !== undefined, activeControlled: activeProp !== undefined, defaultExpanded, storageKey, afterTask };
  /** The task to focus when the panel opens again after a show (the next task not done). */
  const focusTask = useRef<string | null>(null);

  const caption = progress.all ? labels.allSet : labels.title;
  const counter = fill(labels.counter, { n: progress.done.length, total: progress.total });
  const progressText = fill(labels.progress, { n: progress.done.length, total: progress.total });
  const pillText = useBlurSwap(`${caption}\n${counter}`, present, () => still.current);
  const countText = useBlurSwap(progressText, present, () => still.current);

  // The layer's lifetime: attach the shell and follow reduced motion live.
  useLayoutEffect(() => {
    const element = root.current;
    const s = shell.current;
    if (!present || !element || !s) return;
    s.attach(element);
    const refresh = () => {
      still.current = prefersStill(element, latest.current.reducedMotion);
      element.dataset.motion = still.current ? 'reduced' : 'full';
      s.setStill(still.current);
    };
    refresh();
    const query = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    query?.addEventListener?.('change', refresh);
    const observer = typeof MutationObserver === 'function' ? new MutationObserver(refresh) : null;
    const document = element.ownerDocument;
    for (const node of [document.documentElement, document.body]) observer?.observe(node, { attributes: true, attributeFilter: ['data-reduced-motion'] });
    return () => {
      query?.removeEventListener?.('change', refresh);
      observer?.disconnect();
      s.detach();
    };
  }, [present]);

  useLayoutEffect(() => {
    const element = root.current;
    if (!present || !element) return;
    still.current = prefersStill(element, reducedMotion);
    element.dataset.motion = still.current ? 'reduced' : 'full';
    shell.current?.setStill(still.current);
  }, [present, reducedMotion]);

  // The shape follows the pill's or the panel's natural size: after every commit (the caption, the
  // list, the panel opening) and whenever either is resized (fonts, the viewport capping the panel).
  const expandedNow = useRef(expanded);
  expandedNow.current = expanded;
  const measure = () => {
    const s = shell.current;
    const source = expandedNow.current ? panel.current : pill.current;
    if (!s || !source) return;
    s.aim({ width: source.offsetWidth, height: source.offsetHeight }, expandedNow.current ? MOTION.shapeOpen : MOTION.shapeClose);
  };
  useLayoutEffect(() => {
    if (present) measure();
  });
  useEffect(() => {
    if (!present || typeof ResizeObserver !== 'function') return;
    const observer = new ResizeObserver(() => measure());
    for (const element of [pill.current, panel.current]) if (element) observer.observe(element);
    return () => observer.disconnect();
  }, [present]);

  // Arrive and leave. The arrival grows from the corner: the first frame is placed transparent, then
  // the state flips. Leaving shrinks back into the corner; the layer goes once the leave has run, and
  // focus inside goes back where it came from. Showing again during the leave turns it around.
  const leaveTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // An uncontrolled panel and task start over with the next show.
  const startOver = () => {
    const { storageKey: key, defaultExpanded: initial } = latest.current;
    const kept = key === undefined ? undefined : readChecklistRecord(localStore(), key)?.expanded;
    if (!latest.current.expandedControlled) setOwnExpanded(kept ?? initial);
    if (!latest.current.activeControlled) setOwnActive(null);
  };
  useLayoutEffect(() => {
    const element = root.current;
    if (!element) return;
    if (showing) {
      // Shown again during the leave: the leave turns around, and the new show still starts over.
      if (leaveTimer.current !== undefined) {
        clearTimeout(leaveTimer.current);
        leaveTimer.current = undefined;
        startOver();
      }
      if (element.dataset.state === 'enter') void element.offsetWidth;
      element.dataset.state = 'open';
      return;
    }
    if (!present) return;
    const document = element.ownerDocument;
    if (element.contains(document.activeElement)) {
      const back = returnTo.current;
      if (canFocus(back) && !element.contains(back)) back.focus({ preventScroll: true });
      else (document.activeElement as HTMLElement | null)?.blur?.();
    }
    element.dataset.state = 'leaving';
    clearTimeout(leaveTimer.current);
    leaveTimer.current = setTimeout(
      () => {
        leaveTimer.current = undefined;
        setExiting(false);
        startOver();
      },
      still.current ? MOTION.reduced : Math.max(SHRINK.duration, FADE),
    );
  }, [showing, present]);
  useEffect(() => () => clearTimeout(leaveTimer.current), []);

  // Focus with the panel: the person's press on the pill moves it into the panel; folding the panel
  // with focus inside (Collapse, Esc, or the app) brings it back to the pill. The "All set" beat moves
  // nothing.
  useLayoutEffect(() => {
    const element = root.current;
    const intent = focusIntent.current;
    focusIntent.current = false;
    if (!present || !element) return;
    const document = element.ownerDocument;
    const activeElement = document.activeElement;
    const task = focusTask.current;
    focusTask.current = null;
    if (expanded) {
      // Focus on the pill would be lost as it turns inert. Back from a show it lands on the next task.
      if (intent || (activeElement !== null && activeElement === pill.current) || (task !== null && focusLost(document))) {
        const next = task === null ? undefined : Array.from(panel.current?.querySelectorAll<HTMLElement>('[data-task]') ?? []).find((row) => row.dataset.task === task);
        (next ?? panel.current)?.focus({ preventScroll: true });
      }
      return;
    }
    if ((activeElement !== null && panel.current?.contains(activeElement)) || (intent && focusLost(document))) pill.current?.focus({ preventScroll: true });
  }, [expanded]);
  // An intent the app did not follow (a controlled `expanded` left as it was) does not carry over to a later change.
  useLayoutEffect(() => {
    focusIntent.current = false;
    focusTask.current = null;
  });

  // The live region: a task getting done, and "All set" once every task is. Changes before the
  // checklist shows, and the list it shows with, are not news.
  const speak = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const seen = useRef<ReadonlySet<string> | null>(null);
  const doneKey = progress.done.join('\n');
  useEffect(() => {
    const before = seen.current;
    seen.current = showing ? new Set(progress.done) : null;
    const region = live.current;
    if (!showing || before === null || !region) return;
    const added = progress.done.filter((id) => !before.has(id));
    if (added.length === 0) return;
    const task = added.length === 1 ? steps.find((step) => step.id === added[0]) : undefined;
    const line = task
      ? fill(labels.taskDone, { task: task.task ?? task.title, n: progress.done.length, total: progress.total })
      : `${progressText}${/[.!?…]$/.test(progressText.trim()) ? '' : '.'}`;
    const text = progress.all ? sentences([line, labels.allSet]) : line;
    region.textContent = '';
    clearTimeout(speak.current);
    speak.current = setTimeout(() => {
      region.textContent = text;
    }, ANNOUNCE_DELAY);
  }, [showing, doneKey]);
  useEffect(() => () => clearTimeout(speak.current), []);

  // Leaving on its own: how it finished goes to the record (with a controlled `done`, only that) and
  // to the app.
  const beat = useRef<ReturnType<typeof setTimeout>[]>([]);
  const finishing = useRef(false);
  const finish = (reason: OnboardingChecklistOutcome) => {
    if (!open) return;
    for (const timer of beat.current) clearTimeout(timer);
    beat.current = [];
    // Dismissed during the "All set" beat: it is still complete.
    const outcome = finishing.current ? 'completed' : reason;
    finishing.current = false;
    if (storageKey !== undefined && outcome === 'dismissed') {
      const store = localStore();
      writeChecklistRecord(store, storageKey, markChecklistFinished(readChecklistRecord(store, storageKey), outcome, Date.now()));
    }
    onFinish?.({ reason: outcome });
    setOpen(false);
  };
  const act = useRef({ finish, setExpanded, setActive });
  act.current = { finish, setExpanded, setActive };

  // The last task done while it shows: the caption turns to "All set" (the blur swap), the panel
  // opens with every check, folds back, and the checklist leaves as completed. The record keeps the
  // outcome from the start of the beat, so a reload during it stays finished.
  const wasAll = useRef<boolean | null>(null);
  useEffect(() => {
    const before = wasAll.current;
    wasAll.current = showing ? progress.all : null;
    if (!showing) {
      for (const timer of beat.current) clearTimeout(timer);
      beat.current = [];
      finishing.current = false;
      return;
    }
    if (!progress.all) {
      // A task undone during the beat (a controlled `done` lost an id, or the list gained a task):
      // the beat stops, and the outcome it wrote at its start goes, so the checklist is not finished.
      if (finishing.current) {
        for (const timer of beat.current) clearTimeout(timer);
        beat.current = [];
        finishing.current = false;
        if (storageKey !== undefined) {
          const store = localStore();
          writeChecklistRecord(store, storageKey, withoutChecklistOutcome(readChecklistRecord(store, storageKey)));
        }
      }
      return;
    }
    if (before !== false) return;
    finishing.current = true;
    if (storageKey !== undefined) {
      const store = localStore();
      writeChecklistRecord(store, storageKey, markChecklistFinished(readChecklistRecord(store, storageKey), 'completed', Date.now()));
    }
    const times = still.current ? BEAT_STILL : BEAT;
    beat.current = [
      setTimeout(() => act.current.setExpanded(true), times.expand),
      setTimeout(() => act.current.setExpanded(false), times.collapse),
      setTimeout(() => act.current.finish('completed'), times.leave),
    ];
  }, [showing, progress.all]);
  useEffect(() => () => beat.current.forEach((timer) => clearTimeout(timer)), []);

  // A task's show. The active task — pressed, or set by the app — folds the panel, then the next
  // commit puts focus on the pill and opens the tour with that one step, so the show grows out of the
  // pill and its close brings focus back there. Acting on the target (the tour's `completed`) marks
  // the task done, as does Done where the step allows it; Close, Esc and Skip only end the show. A
  // task with a target that was not found (the tour stopped waiting without it) is not marked: its
  // pill has no Done, and → closes it.
  const [show, setShow] = useState<Show | null>(null);
  const [arming, setArming] = useState<string | null>(null);
  /** The shown task's target was not found: the tour's `completed` does not mark it, and its pill shows no Done. */
  const lost = useRef(false);
  const [lostShown, setLostShown] = useState(false);
  const markLost = (value: boolean) => {
    lost.current = value;
    setLostShown(value);
  };
  /** The task whose show the person ended: the change of `active` it asked for is not asked again. */
  const released = useRef<string | null>(null);
  /** The panel was open as the show started: `afterTask="list"` opens it again when the show ends. */
  const resume = useRef(false);
  /** The task last shown: the next task is the first not done after it. */
  const [lastShown, setLastShown] = useState<string | null>(null);
  const activeKey = showing && active !== null && !doneSet.has(active) && steps.some((step) => step.id === active) ? active : null;
  const current = useRef({ steps, show, active, showing, doneSet, testIdAttribute });
  current.current = { steps, show, active, showing, doneSet, testIdAttribute };
  const shownBefore = useRef<string | null>(null);
  useLayoutEffect(() => {
    const was = shownBefore.current;
    shownBefore.current = activeKey;
    if (activeKey === null) {
      setArming(null);
      // The app or the agent ended the show, or its task got done elsewhere (it leaves as done).
      setShow((now) => (now?.open ? { ...now, open: false, exit: current.current.doneSet.has(now.step.id) ? 'complete' : 'collapse' } : now));
      const { active: asked, showing: on, steps: list, doneSet: finished } = current.current;
      if (on && asked !== null && asked !== released.current) act.current.setActive(null);
      released.current = null;
      const back = resume.current;
      resume.current = false;
      if (was === null || !on) return;
      setLastShown(was);
      // Back to the list, unless every task is done: the "All set" beat opens it on its own.
      const allDone = list.length > 0 && list.every((step) => finished.has(step.id));
      if (back && latest.current.afterTask === 'list' && !allDone && !expandedNow.current) {
        focusTask.current = nextTask(list, finished, was);
        act.current.setExpanded(true);
      }
      return;
    }
    released.current = null;
    // A show that follows another keeps what the first one found.
    if (was === null) resume.current = expandedNow.current;
    if (expandedNow.current) act.current.setExpanded(false);
    setArming(activeKey);
  }, [activeKey]);
  // After the fold (the focus effect above has moved focus from the panel to the pill): the show opens.
  useLayoutEffect(() => {
    if (arming === null) return;
    setArming(null);
    const step = current.current.steps.find((item) => item.id === arming);
    if (!step) return;
    const own = pill.current;
    if (canFocus(own) && own.ownerDocument.activeElement !== own) own.focus({ preventScroll: true });
    markLost(false);
    setShow({ step, open: true, exit: 'collapse' });
  }, [arming]);
  // A target the tour does not wait for (`timeout: 0`) and that is not there: the step stands in the centre at once.
  const showId = show?.open ? show.step.id : null;
  useLayoutEffect(() => {
    const step = current.current.show?.step;
    if (showId === null || !step || step.target === undefined || !waitsNot(step)) return;
    if (!targetThere(step, document, { testIdAttribute: current.current.testIdAttribute })) markLost(true);
  }, [showId]);
  const onShowWait = (wait: OnboardingWait | null) => {
    const now = current.current.show;
    // The wait ended: the target came, or the timeout ran out without it.
    if (wait !== null || !now?.open || now.step.target === undefined) return;
    markLost(!targetThere(now.step, document, { testIdAttribute: current.current.testIdAttribute }));
  };
  // The show stopped waiting without its target, and the tour found it later after all: acting on it marks the task again.
  const onShowFound = () => {
    if (current.current.show?.open) markLost(false);
  };
  const onShowFinish = ({ reason, step: id }: OnboardingFinish) => {
    setShow((now) => (now ? { ...now, open: false } : now));
    released.current = id;
    if (reason === 'completed' && !lost.current && !done.includes(id)) setDone([...done, id]);
    setActive(null);
  };

  const shownStep = show ? (steps.find((step) => step.id === show.step.id) ?? show.step) : null;
  const tourSteps = useMemo(() => (shownStep ? [asShown(shownStep)] : []), [shownStep]);
  // Mounted with the checklist, so a show opens in the commit that asks for it.
  const tour = (
    <OnboardingTargetFound.Provider value={onShowFound}>
      <Onboarding
        steps={tourSteps}
        open={show?.open ?? false}
        onFinish={onShowFinish}
        onWaitChange={onShowWait}
        overlay={overlay}
        exit={show?.exit ?? 'collapse'}
        labels={{ skip: labels.close }}
        reducedMotion={reducedMotion}
        testIdAttribute={testIdAttribute}
        className={`onboarding-checklist-show${shownStep?.target === undefined ? '' : ' onboarding-checklist-show-aimed'}${shownStep?.target !== undefined && lostShown ? ' onboarding-checklist-show-lost' : ''}${className ? ` ${className}` : ''}`}
      />
    </OnboardingTargetFound.Provider>
  );

  if (!present || typeof document === 'undefined') return tour;

  // The person's own choice of the panel is kept in the record, whoever holds `expanded`.
  const remember = (value: boolean) => {
    if (storageKey === undefined) return;
    const store = localStore();
    writeChecklistRecord(store, storageKey, withExpanded(readChecklistRecord(store, storageKey), value));
  };
  const expand = () => {
    focusIntent.current = true;
    // The list asked for during a show ends the show; the list opens now, not once more after it.
    resume.current = false;
    if (active !== null) setActive(null);
    if (!expanded) setExpanded(true);
    remember(true);
  };
  const collapse = () => {
    focusIntent.current = true;
    if (expanded) setExpanded(false);
    remember(false);
  };
  const press = (step: OnboardingStep) => {
    if (doneSet.has(step.id) || step.id === active) return;
    setActive(step.id);
  };
  const ratio = progress.total > 0 ? progress.done.length / progress.total : 0;
  // The task to go on with: marked in the list, and focused when the panel opens again after a show.
  const next = progress.all ? null : nextTask(steps, doneSet, lastShown);
  const style = {
    '--onboarding-checklist-grow': GROW.easing,
    '--onboarding-checklist-grow-duration': `${GROW.duration}ms`,
    '--onboarding-checklist-shrink': SHRINK.easing,
    '--onboarding-checklist-shrink-duration': `${SHRINK.duration}ms`,
    '--onboarding-checklist-fill': FILL.easing,
    '--onboarding-checklist-fill-duration': `${FILL.duration}ms`,
    '--onboarding-checklist-fade': `${FADE}ms`,
  } as CSSProperties;

  const layer = createPortal(
    <div
      ref={root}
      className={`onboarding-checklist${className ? ` ${className}` : ''}`}
      data-position={position}
      data-expanded={expanded ? '' : undefined}
      data-all={progress.all ? '' : undefined}
      data-state="enter"
      style={style}
      inert={!showing}
      onFocus={(event) => {
        const from = event.relatedTarget;
        if (from instanceof HTMLElement && !event.currentTarget.contains(from)) returnTo.current = from;
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || event.defaultPrevented || !expanded || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        event.preventDefault();
        collapse();
      }}
    >
      <button
        ref={pill}
        type="button"
        className="onboarding-checklist-pill"
        aria-expanded={expanded}
        aria-controls={panelId}
        aria-label={`${caption}, ${progressText} ${labels.done}`}
        inert={expanded}
        onClick={expand}
      >
        <svg className="onboarding-checklist-ring" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
          <circle className="onboarding-checklist-ring-track" cx="8" cy="8" r="6" />
          <circle className="onboarding-checklist-ring-fill" cx="8" cy="8" r="6" pathLength={1} transform="rotate(-90 8 8)" style={{ strokeDashoffset: String(1 - ratio) }} data-empty={ratio === 0 ? '' : undefined} />
        </svg>
        <span className="onboarding-checklist-slot">
          <span ref={pillText.text} className="onboarding-checklist-label">
            <span className="onboarding-checklist-caption">{caption}</span>
            <span className="onboarding-checklist-count">{counter}</span>
          </span>
          <span ref={pillText.leaving} className="onboarding-checklist-leaving" aria-hidden="true" inert />
        </span>
      </button>
      <section ref={panel} id={panelId} className="onboarding-checklist-panel" aria-labelledby={headingId} tabIndex={-1} inert={!expanded}>
        <div className="onboarding-checklist-head">
          <h2 id={headingId} className="onboarding-checklist-heading">{labels.title}</h2>
          <span className="onboarding-checklist-slot">
            <span ref={countText.text} className="onboarding-checklist-progress">{progressText}</span>
            <span ref={countText.leaving} className="onboarding-checklist-leaving" aria-hidden="true" inert />
          </span>
        </div>
        <ul className="onboarding-checklist-list">
          {steps.map((step, index) => {
            const isDone = doneSet.has(step.id);
            const line = step.task ?? step.title;
            return (
              <li key={step.id}>
                <button
                  type="button"
                  className="onboarding-checklist-task"
                  // "done" in the name itself: a hidden span of its own is set apart by a space ("Create a project , done").
                  aria-label={isDone ? `${line}, ${labels.done}` : undefined}
                  aria-disabled={isDone ? true : undefined}
                  data-task={step.id}
                  data-done={isDone ? '' : undefined}
                  data-active={step.id === active ? '' : undefined}
                  data-next={step.id === next ? '' : undefined}
                  style={{ '--i': index } as CSSProperties}
                  onClick={() => press(step)}
                >
                  <svg className="onboarding-checklist-check" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
                    <circle cx="8" cy="8" r="6.4" />
                    <path pathLength={1} d="M5 8.3l2.1 2.1L11.2 6" />
                  </svg>
                  <span className="onboarding-checklist-task-text">{line}</span>
                  {isDone ? null : (
                    <span className="onboarding-checklist-go" aria-hidden="true">
                      →
                    </span>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
        <div className="onboarding-checklist-foot">
          <button type="button" className="onboarding-checklist-button" onClick={collapse}>
            {labels.collapse}
          </button>
          <button type="button" className="onboarding-checklist-button" onClick={() => finish('dismissed')}>
            {labels.dismiss}
          </button>
        </div>
      </section>
      {/* Speaks a task getting done and "All set"; filled a moment after the change (see ANNOUNCE_DELAY). */}
      <div ref={live} className="onboarding-checklist-announcer" aria-live="polite" aria-atomic="true" />
    </div>,
    document.body,
  );
  return (
    <>
      {layer}
      {tour}
    </>
  );
}
