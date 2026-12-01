'use client';

import { useEffect, useLayoutEffect, useReducer, useRef, useState } from 'react';
import type { OnboardingChecklistFinish, OnboardingChecklistProps } from './checklist';
import {
  commitNow, useAgentPort, useChangeAuthor, type AgentChangeShape, type AgentConnectorShape, type AgentPortMethods, type AgentRunOutcomeShape,
  type AgentStepCallShape, type AgentStepCheckShape, type AgentValueShape, type AgentVerbsShape, type ChangeSourceShape,
} from './onboarding-agent';
import { checklistProgress, isChecklistFinished, localStore, readChecklistRecord, watchRecord, withDone, writeChecklistRecord } from './storage';

// The Onboarding checklist's side of the agent bridge (@cloudlet/agent). The checklist never imports
// this file, so a page that does not call the hook ships none of it. The protocol and the connection
// come from the tour's adapter, in the same item: a tour and a checklist on one agent share who
// started a change.

/** The checklist's verbs: `expand` or `collapse` while it is open, `show` while a task is not done, `hide` while a task is shown. */
export type OnboardingChecklistAction = 'expand' | 'collapse' | 'show' | 'hide';

/** One task of the checklist as the agent reads it, in the order of the steps. */
export type OnboardingChecklistEntryTask = {
  readonly id: string;
  /** The task's line in the list: the step's `task`, else its `title`. */
  readonly task: string;
  /** What the task's show says: the step's title and text (`null` when it has none). */
  readonly title: string;
  readonly body: string | null;
  /** Done by the person acting on it in its show, or by the app. No step of an agent marks a task. */
  readonly done: boolean;
};

/**
 * The checklist's record in the agent snapshot.
 *
 * @experimental The protocol may change before the bridge reaches 1.0.
 */
export type OnboardingChecklistEntry = {
  /** The checklist's name in the bridge: `checklist` unless the app named it. */
  readonly ref: string;
  readonly component: 'onboarding-checklist';
  /** Closed: none. Open: `collapse` or `expand`, `show` while a task is not done, `hide` while one is shown. */
  readonly actions: readonly OnboardingChecklistAction[];
  /** How a person names the checklist: the `label` option, else "Checklist". */
  readonly label: string;
  /** Whether the checklist is on the screen. Only the app opens it; the person or the app puts it away. */
  readonly open: boolean;
  /** Whether the panel with the list is open rather than the pill; `false` while the checklist is closed. */
  readonly expanded: boolean;
  /** Id of the task shown now; `null` when none is (and while the checklist is closed). */
  readonly active: string | null;
  /** How many tasks are done. */
  readonly done: number;
  /** How many tasks there are. */
  readonly total: number;
  /** Every task in order, whether or not the checklist is open. */
  readonly tasks: readonly OnboardingChecklistEntryTask[];
};

/** @experimental The protocol may change before the bridge reaches 1.0. */
export interface OnboardingChecklistAgentOptions {
  /** The checklist's name in the bridge, `[a-z][a-z0-9-]*`; default `checklist`. A second checklist on one agent needs its own. */
  readonly name?: string;
  /** How the agent's messages name the checklist; default "Checklist". */
  readonly label?: string;
}

const freeze = Object.freeze;
const quote = JSON.stringify;
const EMPTY: readonly never[] = freeze([]);
const UNAVAILABLE: AgentRunOutcomeShape = freeze({ status: 'unavailable' });

const RESULT = 'The result is { expanded, active, done } after it (done: how many tasks are done).';
const PERSON = 'No step marks a task done or puts the checklist away: a task gets done only when the person acts on what it shows or presses Done in a show that has one (or the app marks it), and only the person or the app dismisses the checklist.';
/** The checklist's verbs for an agent; exported for the tests. */
export const ONBOARDING_CHECKLIST_VERBS: AgentVerbsShape = freeze({
  'onboarding-checklist': freeze({
    expand: `args []: opens the panel with the list, while the checklist is open and folded into its pill; a task shown at the time stops showing, as when the person presses the pill. ${RESULT}`,
    collapse: `args []: folds the open panel back into the pill. ${RESULT}`,
    show: `args [id]: the id of one of tasks that is not done. Shows that task the way the person's press on it does: the panel folds and the page points at what the task is about; when the show ends, the panel opens again if it was open (unless the app keeps it folded). ${PERSON} ${RESULT}`,
    hide: `args []: ends the shown task's show without marking it, as the person's Close does. ${RESULT}`,
  }),
});

const list = (tasks: readonly OnboardingChecklistEntryTask[]) => tasks.map((task) => quote(task.id)).join(', ');
/** Messages of the checklist's refusals; labels and ids come from the app, values from the agent, so all are quoted. */
const texts = freeze({
  takes: (step: AgentStepCallShape, what: string) => `${quote(step.action)} on ${quote(step.ref)} takes ${what}.`,
  closed: (label: string) => `${quote(label)} is closed. Only the app opens it.`,
  alreadyExpanded: (label: string) => `${quote(label)} is already expanded.`,
  alreadyCollapsed: (label: string) => `${quote(label)} is already folded into its pill.`,
  noTask: (id: string, label: string, tasks: readonly OnboardingChecklistEntryTask[]) =>
    `There is no task ${quote(id)} in ${quote(label)}.${tasks.length > 0 ? ` Its tasks: ${list(tasks)}.` : ''}`,
  alreadyDone: (id: string, label: string) => `Task ${quote(id)} of ${quote(label)} is already done.`,
  allDone: (label: string) => `Every task of ${quote(label)} is done.`,
  noShow: (label: string) => `${quote(label)} shows no task now.`,
  notExpanded: (label: string) => `The app did not expand ${quote(label)}: it is still folded.`,
  notCollapsed: (label: string) => `The app did not fold ${quote(label)}: it is still expanded.`,
  notShown: (id: string, label: string, active: string | null) =>
    `The app did not show task ${quote(id)} of ${quote(label)}: ${active === null ? 'it shows no task' : `it still shows task ${quote(active)}`}.`,
  notHidden: (label: string, active: string) => `The app did not end the show: ${quote(label)} still shows task ${quote(active)}.`,
});

const DEFAULT_NAME = 'checklist';
const DEFAULT_LABEL = 'Checklist';

const sameIds = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((id, at) => id === b[at]);
const sameTasks = (a: readonly OnboardingChecklistEntryTask[], b: readonly OnboardingChecklistEntryTask[]) =>
  a.length === b.length && a.every((task, at) => {
    const other = b[at];
    return other !== undefined && task.id === other.id && task.task === other.task && task.title === other.title && task.body === other.body && task.done === other.done;
  });

/** What a step answers with: where the checklist stands after it. */
const standing = (entry: OnboardingChecklistEntry): AgentValueShape => freeze({ expanded: entry.expanded, active: entry.active, done: entry.done });

interface Committed {
  readonly entry: OnboardingChecklistEntry;
  readonly entries: readonly OnboardingChecklistEntry[];
  /** Hand a new value to whoever owns it, as the committed render's props say. */
  readonly writeExpanded: (expanded: boolean) => void;
  readonly writeActive: (active: string | null) => void;
}

/**
 * Connects an `OnboardingChecklist` to the agent bridge through its props:
 *
 * ```tsx
 * const checklist = useOnboardingChecklistAgent(agent, { steps, defaultOpen: true, storageKey: 'get-started' });
 * <OnboardingChecklist {...checklist} />
 * ```
 *
 * The checklist appears in `agent.snapshot()` as one record (`OnboardingChecklistEntry`): whether it
 * is open and expanded, the task shown, the progress, and every task's id, line, title, text and
 * whether it is done. It takes the steps `expand`, `collapse`, `show [id]` and `hide`, all allowed by
 * default; each answers with `{ expanded, active, done }` after it. `show` shows a task the way the
 * person's press on it does — the panel folds and the task's show opens, and the panel opens again
 * when the show ends if it was open (`afterTask`) — and `hide` ends the show without marking it. No step marks a task done or puts the checklist away: a task gets done only
 * when the person acts on its target in its show (or presses Done on a task without one, or on one whose step says `requireAction: false`), or when
 * the app marks it; only the person (Dismiss) or the app closes the checklist, and only the app opens
 * it.
 *
 * Each change reaches `agent.subscribe` under the keys `open`, `expanded`, `active` and `done` (how
 * many tasks are done) with who started it: `user` through the checklist, `agent` through a step,
 * `app` when the app changed the props itself (or another tab wrote the record), `system` for the
 * "All set" beat and the leave after it. A fold that a task's show starts carries the author of the
 * show, and the list opened again as a show ends carries the author of the end. Closing carries the reason (`completed` or `dismissed`). A checklist without `open`,
 * `expanded`, `active` or `done` is uncontrolled in it: the hook holds it, keeps the `storageKey`
 * rules (a finished `defaultOpen` checklist stays closed; done tasks are read from the record, written
 * to it, and read again whenever the record is written, in this tab or another), starts every show
 * with the panel as the person last left it (else `defaultExpanded`) and no task, and hands the
 * checklist controlled props. With `agent` null or
 * undefined the props come back as they are and nothing connects; keep the same agent for the
 * component's life.
 *
 * A step answers by what the checklist shows once React has committed the app's update: where it
 * stands, or "The app did not…" when nothing changed.
 *
 * @experimental The protocol may change before the bridge reaches 1.0.
 */
export function useOnboardingChecklistAgent<Props extends OnboardingChecklistProps>(
  agent: AgentConnectorShape | null | undefined,
  props: Props,
  options: OnboardingChecklistAgentOptions = {},
): Props {
  const {
    steps, open, defaultOpen = false, onOpenChange, expanded, defaultExpanded = false, onExpandedChange, active, onActiveChange, done, defaultDone,
    onDoneChange, onFinish, storageKey,
  } = props;
  // The checklist's own rules for what it holds itself. It renders nothing before it mounts, so a
  // server that saw no storage cannot disagree with what is read here.
  const [ownOpen, setOwnOpen] = useState(() => defaultOpen && !(storageKey !== undefined && isChecklistFinished(readChecklistRecord(localStore(), storageKey))));
  // The panel as the person last left it, else `defaultExpanded`.
  const keptExpanded = () => (storageKey === undefined ? undefined : readChecklistRecord(localStore(), storageKey)?.expanded) ?? defaultExpanded;
  const [ownExpanded, setOwnExpanded] = useState(keptExpanded);
  const [ownActive, setOwnActive] = useState<string | null>(null);
  const [ownDone, setOwnDone] = useState<readonly string[]>(() => {
    const record = storageKey === undefined ? null : readChecklistRecord(localStore(), storageKey);
    return record ? record.done : (defaultDone ?? EMPTY);
  });
  const givenOpen = open ?? ownOpen;
  // Every show starts with the default panel; a closed checklist shows no task.
  const [seenOpen, setSeenOpen] = useState(givenOpen);
  if (seenOpen !== givenOpen) {
    setSeenOpen(givenOpen);
    if (givenOpen && expanded === undefined) setOwnExpanded(keptExpanded());
    if (!givenOpen && active === undefined) setOwnActive(null);
  }
  const givenExpanded = expanded ?? ownExpanded;
  const givenActive = active !== undefined ? active : ownActive;
  const givenDone = done ?? ownDone;

  const isOpen = givenOpen && steps.length > 0;
  const progress = checklistProgress(steps, givenDone);
  const doneSet = new Set(progress.done);
  // The task the checklist shows: one it has, not done, while it is open.
  const shownActive = isOpen && givenActive !== null && !doneSet.has(givenActive) && steps.some((step) => step.id === givenActive) ? givenActive : null;
  const rendered = useRef(shownActive);
  rendered.current = shownActive;

  const author = useChangeAuthor(agent);
  const committed = useRef<Committed | null>(null);
  /** How the checklist is finishing, from its `onFinish`; read by the commit that closes it. */
  const reason = useRef<OnboardingChecklistFinish['reason'] | null>(null);
  /**
   * The checklist folded its panel for a task's show it opened in the same commit, or opened it again
   * for a show that ended in it: the change belongs to whoever started or ended the show. `asked`
   * until that commit names the author, then the author until the commit that carries the change.
   */
  const fold = useRef<'asked' | ChangeSourceShape | null>(null);
  /** The "All set" beat runs: its expand and fold come from the checklist itself. */
  const beat = useRef(false);

  const name = options.name ?? DEFAULT_NAME;
  const label = options.label ?? DEFAULT_LABEL;
  const writeOpen = (next: boolean): void => {
    if (open === undefined) setOwnOpen(next);
    onOpenChange?.(next);
  };
  const writeExpanded = (next: boolean): void => {
    if (expanded === undefined) setOwnExpanded(next);
    onExpandedChange?.(next);
  };
  const writeActive = (next: string | null): void => {
    if (active === undefined) setOwnActive(next);
    onActiveChange?.(next);
  };
  const writeDone = (next: readonly string[]): void => {
    if (done === undefined) {
      setOwnDone(next);
      if (storageKey !== undefined) {
        const store = localStore();
        writeChecklistRecord(store, storageKey, withDone(readChecklistRecord(store, storageKey), next));
      }
    }
    onDoneChange?.(next);
  };

  const [methods] = useState((): AgentPortMethods => {
    type Plan =
      | { readonly ok: false; readonly message?: string }
      | { readonly ok: true; readonly state: Committed; readonly apply: (() => void) | null; readonly took: (now: OnboardingChecklistEntry) => string | null };
    const plan = (call: AgentStepCallShape): Plan => {
      const state = committed.current;
      if (!state || call.ref !== state.entry.ref) return { ok: false };
      const { entry } = state;
      const { label, tasks } = entry;
      const { action, args } = call;
      if (action !== 'expand' && action !== 'collapse' && action !== 'show' && action !== 'hide') return { ok: false };
      if (action === 'show' ? args.length !== 1 : args.length > 0) return { ok: false, message: texts.takes(call, action === 'show' ? 'the id of a task' : 'nothing') };
      if (!entry.open) return { ok: false, message: texts.closed(label) };
      if (action === 'expand') {
        if (entry.expanded) return { ok: false, message: texts.alreadyExpanded(label) };
        return {
          ok: true, state,
          apply: () => {
            // The list asked for during a show ends the show, as the person's press on the pill does.
            if (entry.active !== null) state.writeActive(null);
            state.writeExpanded(true);
          },
          took: (now) => {
            if (!now.expanded) return texts.notExpanded(now.label);
            // The app opened the list but kept its task shown: the show did not end.
            return entry.active !== null && now.active !== null ? texts.notHidden(now.label, now.active) : null;
          },
        };
      }
      if (action === 'collapse') {
        if (!entry.expanded) return { ok: false, message: texts.alreadyCollapsed(label) };
        return { ok: true, state, apply: () => state.writeExpanded(false), took: (now) => (now.expanded ? texts.notCollapsed(now.label) : null) };
      }
      if (action === 'hide') {
        const shown = entry.active;
        if (shown === null) return { ok: false, message: texts.noShow(label) };
        return { ok: true, state, apply: () => state.writeActive(null), took: (now) => (now.active === null ? null : texts.notHidden(now.label, now.active)) };
      }
      const [id] = args;
      if (typeof id !== 'string') return { ok: false, message: texts.takes(call, 'the id of a task') };
      const task = tasks.find((item) => item.id === id);
      if (!task) return { ok: false, message: texts.noTask(id, label, tasks) };
      if (task.done) return { ok: false, message: entry.done === entry.total ? texts.allDone(label) : texts.alreadyDone(id, label) };
      return {
        ok: true, state, apply: entry.active === id ? null : () => state.writeActive(id),
        took: (now) => (now.active === id ? null : texts.notShown(id, now.label, now.active)),
      };
    };
    return freeze({
      snapshot: () => committed.current?.entries ?? EMPTY,
      verbs: ONBOARDING_CHECKLIST_VERBS,
      check(call: AgentStepCallShape): AgentStepCheckShape {
        const verdict = plan(call);
        if (!verdict.ok) return freeze(verdict.message === undefined ? { available: false as const } : { available: false as const, message: verdict.message });
        return freeze({ available: true as const, permission: 'allow' as const, names: freeze({ target: verdict.state.entry.label }) });
      },
      // Read again from the committed state: props may have changed while the step waited.
      run(call: AgentStepCallShape): AgentRunOutcomeShape {
        const verdict = plan(call);
        if (!verdict.ok) return verdict.message === undefined ? UNAVAILABLE : freeze({ status: 'unavailable', message: verdict.message });
        if (!verdict.apply) return freeze({ status: 'done', result: standing(verdict.state.entry) });
        const apply = verdict.apply;
        commitNow(() => {
          author.mark('agent');
          apply();
        });
        const now = committed.current;
        // The app unmounted the checklist in answer to the step.
        if (!now) return freeze({ status: 'done', gone: true });
        const message = verdict.took(now.entry);
        return message === null ? freeze({ status: 'done', result: standing(now.entry) }) : freeze({ status: 'failed', message });
      },
    });
  });

  // Reads this commit's props: what the checklist shows now and, if it changed, who changed it.
  // Never the latest props: a later render may not have committed yet.
  const commit = (): readonly AgentChangeShape[] | null => {
    if (!agent) {
      committed.current = null;
      reason.current = null;
      fold.current = null;
      author.settle();
      return null;
    }
    const why = reason.current;
    reason.current = null;
    const source = author.settle();
    const before = committed.current;
    const old = before?.entry;
    const tasks: OnboardingChecklistEntryTask[] = steps.map((step) => ({
      id: step.id, task: step.task ?? step.title, title: step.title, body: step.body ?? null, done: doneSet.has(step.id),
    }));
    const keptTasks = old && sameTasks(old.tasks, tasks) ? old.tasks : freeze(tasks.map((task) => freeze(task)));
    const isExpanded = isOpen && givenExpanded;
    const actions: OnboardingChecklistAction[] = [];
    if (isOpen) {
      actions.push(isExpanded ? 'collapse' : 'expand');
      if (progress.done.length < progress.total) actions.push('show');
      if (shownActive !== null) actions.push('hide');
    }
    const doneCount = progress.done.length;
    const entry: OnboardingChecklistEntry = old && old.ref === name && old.label === label && old.open === isOpen && old.expanded === isExpanded
      && old.active === shownActive && old.done === doneCount && old.total === progress.total && old.tasks === keptTasks && sameIds(old.actions, actions)
      ? old
      : freeze({
        ref: name, component: 'onboarding-checklist', actions: freeze(actions), label, open: isOpen, expanded: isExpanded, active: shownActive,
        done: doneCount, total: progress.total, tasks: keptTasks,
      });
    committed.current = { entry, entries: before && entry === old ? before.entries : freeze([entry]), writeExpanded, writeActive };
    // The fold a show asked for: this commit names the show's author; the next one carries the fold.
    const folding = fold.current;
    fold.current = folding === 'asked' ? source : null;
    // The last task done while the checklist shows starts the "All set" beat; it lasts until it closes.
    if (!isOpen) beat.current = false;
    else if (old && old.open && old.done < old.total && doneCount === progress.total && progress.total > 0) beat.current = true;
    // The first commit is announced by connecting.
    if (!old || entry === old) return null;
    const record = (key: string, value: AgentValueShape, previous: AgentValueShape, by: ChangeSourceShape) =>
      ({ ref: name, component: 'onboarding-checklist', label, key, value, previous, source: by });
    const changes: AgentChangeShape[] = [];
    if (entry.open !== old.open) {
      const by = !entry.open && why === 'completed' ? 'system' : source;
      changes.push(freeze(!entry.open && why !== null ? { ...record('open', entry.open, old.open, by), reason: why } : record('open', entry.open, old.open, by)));
    }
    if (entry.expanded !== old.expanded) {
      const by = folding !== null && folding !== 'asked' ? folding : source;
      changes.push(freeze(record('expanded', entry.expanded, old.expanded, by)));
    }
    if (entry.active !== old.active) changes.push(freeze(record('active', entry.active, old.active, source)));
    if (entry.done !== old.done) changes.push(freeze(record('done', entry.done, old.done, source)));
    return changes.length > 0 ? freeze(changes) : EMPTY;
  };

  useAgentPort(agent, name, methods, commit);
  // Done tasks held here live in the record too: whatever writes it — the checklist's own outcome,
  // another tab — is read again, and a list that changed reaches the agent from the app.
  const [, recordWritten] = useReducer((count: number) => count + 1, 0);
  const watched = agent && done === undefined ? storageKey : undefined;
  useEffect(() => {
    if (watched === undefined) return undefined;
    return watchRecord(watched, () => {
      const record = readChecklistRecord(localStore(), watched);
      if (record) setOwnDone((now) => (sameIds(now, record.done) ? now : record.done));
      recordWritten();
    });
  }, [watched]);
  // Done tasks held here are written as the checklist writes its own: the first list too (`defaultDone`
  // with no record yet), not only the tasks done later.
  useEffect(() => {
    if (!agent || done !== undefined || storageKey === undefined) return;
    const store = localStore();
    const record = readChecklistRecord(store, storageKey);
    if (sameIds(record?.done ?? EMPTY, ownDone)) return;
    writeChecklistRecord(store, storageKey, withDone(record, ownDone));
  }, [agent, ownDone, done, storageKey]);
  // Unmounted (or, under StrictMode, about to mount again): a step in flight finds no checklist.
  useLayoutEffect(() => () => { committed.current = null; }, []);

  if (!agent) return props;

  const handleOpenChange = (next: boolean): void => {
    // The leave after "All set" is the checklist's own; Dismiss is the person's.
    author.mark(!next && reason.current === 'completed' ? 'system' : 'user');
    writeOpen(next);
  };
  const handleExpandedChange = (next: boolean): void => {
    // A fold for a show the checklist opened in this commit, or the list opened again for a show that
    // ended in it (the hook has not read the commit yet), belongs to whoever started or ended the
    // show; the commit names them.
    if (rendered.current !== (committed.current?.entry.active ?? null)) fold.current = 'asked';
    else author.mark(beat.current ? 'system' : 'user');
    writeExpanded(next);
  };
  const handleActiveChange = (next: string | null): void => {
    // A show the checklist ends because its task is done elsewhere or gone is no change of its own.
    if (next !== null || rendered.current !== null) author.mark('user');
    writeActive(next);
  };
  const handleDoneChange = (next: readonly string[]): void => {
    author.mark('user');
    writeDone(next);
  };
  const handleFinish = (finished: OnboardingChecklistFinish): void => {
    reason.current = finished.reason;
    onFinish?.(finished);
  };

  return {
    ...props,
    open: givenOpen, expanded: givenExpanded, active: givenActive, done: givenDone,
    onOpenChange: handleOpenChange, onExpandedChange: handleExpandedChange, onActiveChange: handleActiveChange, onDoneChange: handleDoneChange, onFinish: handleFinish,
  };
}
