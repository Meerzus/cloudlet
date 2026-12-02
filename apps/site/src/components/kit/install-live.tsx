'use client';

import { Check, Copy, Play } from 'lucide-react';
import { lazy, Suspense, useEffect, useMemo, useRef, useState, type ReactNode, type Ref } from 'react';
import { usePageNotifications } from '@/components/site/notifications';
import { useCopied } from '@/components/site/use-copied';
import { useTheme } from '@/components/site/theme';
import { ColorPalette } from '@/components/ui/color-palette/color-palette';
import { ColorPicker } from '@/components/ui/color-picker/color-picker';
import { useNotificationCenter } from '@cloudlet/toast/center';
import type { NotificationItem } from '@/components/ui/notification-center';
import { NotificationCenterButton } from '@/components/ui/notification-center-button';
import type { OnboardingStep } from '@/components/ui/onboarding/onboarding';
import { highlight } from '@/lib/highlight';
import {
  importLine,
  INSTALL_SNIPPETS,
  quoted,
  runValues,
  SNIPPET_KINDS,
  SNIPPET_START,
  SNIPPET_STEPS,
  snippetCode,
  usageLines,
  type SnippetValues,
} from '@/lib/install-code';
import { COMPONENTS, registryUrlCommand, type RegistryItem } from '@/lib/site';
import { CommandButton, InstallCommand } from './install-command';
import { sendToast } from './toast-flight';

/** What a screen reader hears after the center's Run: the bell's badge says it only to the eye. */
function addedMessage(unread: number): string {
  return unread > 0 ? `Added to the notification center, ${unread} unread` : 'Added to the notification center';
}

/*
 * The tour and the center's panel show nothing until Start tour or the bell opens them, so they are
 * chunks of their own: loaded when the block nears the screen (APPROACH), or at once on a press
 * that came before that, and not with the page's first scripts.
 */
const loadOnboarding = () => import('@/components/ui/onboarding/onboarding');
const loadCenter = () => import('@/components/ui/notification-center');
const Onboarding = lazy(() => loadOnboarding().then((module) => ({ default: module.Onboarding })));
const NotificationCenter = lazy(() => loadCenter().then((module) => ({ default: module.NotificationCenter })));
/** How far below (or above) the window the block starts loading them: one window's height. */
const APPROACH = '100% 0px';

/** A notification the snippet's Run adds: an id of its own, now, unread. */
let nextNote = 0;
const note = (title: string): NotificationItem => ({ id: `snippet-${++nextNote}`, title, time: Date.now(), read: false });

/** Code as the site's code blocks highlight it. */
function Src({ children }: { children: string }) {
  const tokens = useMemo(() => highlight(children), [children]);
  return (
    <>
      {tokens.map((token, index) =>
        token.kind === 'plain' ? token.text : (
          <span key={index} className={`tok-${token.kind}`}>
            {token.text}
          </span>
        ),
      )}
    </>
  );
}

/** One line of code; `live` sits after it — the real component the line renders, or Run. */
function Line({ children, live, lineRef }: { children: ReactNode; live?: ReactNode; lineRef?: Ref<HTMLSpanElement> }) {
  return (
    <span ref={lineRef} className="ki-line">
      <span className="ki-src">{children}</span>
      {live ? <span className="ki-live">{live}</span> : null}
    </span>
  );
}

/**
 * The install section's live part: the command with the switch of the kit's components, the same
 * item by its address, and the lines that use the item — which run here. In the Toaster's code the
 * title is editable and Run (or Enter in the title) sends the notification out of the `<Toaster />`
 * line into the page's Island; after `<ColorPicker />` is the real picker, after `<ColorPalette />` the
 * real palette, and the code's values follow them; after `<Onboarding />`, Start tour runs the tour the
 * code describes over this very block. In the notification center's code the bell after
 * `<NotificationCenterButton />` opens the center over the snippet's own list, and Run (or Enter in
 * the title) adds the line's notification to that list, as the code does. Nothing runs by itself.
 */
export function InstallLive() {
  const [item, setItem] = useState<RegistryItem>('toaster');
  const [values, setValues] = useState<SnippetValues>(SNIPPET_START);
  const [runs, setRuns] = useState(0);
  const [copied, copy] = useCopied({ toast: true });
  const controller = usePageNotifications();
  // The item's name and what it adds come in by blur only after a switch, not on the first render.
  const [switched, setSwitched] = useState(false);
  const swap = switched ? 'kit-swap' : undefined;
  const toasterLine = useRef<HTMLSpanElement>(null);
  const codeBlock = useRef<HTMLElement>(null);
  const [touring, setTouring] = useState(false);
  // The tour's and the center's chunks: wanted once the block nears the screen or one of them is opened.
  const root = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    const element = root.current;
    if (!element || typeof IntersectionObserver === 'undefined') {
      setNear(true);
      return;
    }
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      setNear(true);
      observer.disconnect();
    }, { rootMargin: APPROACH });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  // The snippet's steps, with the selector of its first step standing for this block.
  const tourSteps = useMemo<OnboardingStep[]>(
    () => SNIPPET_STEPS.map((step) => ('target' in step ? { ...step, target: () => codeBlock.current } : { ...step })),
    [],
  );
  const set = (change: Partial<SnippetValues>) => setValues((current) => ({ ...current, ...change }));
  /** Only spaces would hide the placeholder while Run and Copy use the starting text: on blur and on Enter it shows again. */
  const clearBlank = (key: 'title' | 'note') => {
    if (values[key] && !values[key].trim()) set({ [key]: '' });
  };
  const name = COMPONENTS.find((component) => component.id === item)?.name ?? item;
  const { resolved } = useTheme();
  // The snippet's center: its own list, as the code keeps it; the page's Toaster never sees it.
  const center = useNotificationCenter();
  const [notes, setNotes] = useState<NotificationItem[]>([]);
  const unread = notes.filter((entry) => entry.read === false).length;
  const [added, setAdded] = useState('');
  const { setOpen } = center;

  // Leaving the segment closes its center: the bell that would take focus back is out of reach.
  useEffect(() => {
    if (item !== 'notification-center') setOpen(false);
  }, [item, setOpen]);

  const run = () => {
    if (!controller) return;
    const spec = { title: runValues(values).title, kind: values.kind };
    setRuns((count) => count + 1);
    sendToast(toasterLine.current?.querySelector('.ki-src'), spec.title, spec.kind, () => controller.show(spec));
  };

  const add = () => {
    setNotes((list) => [note(runValues(values).note), ...list]);
    setAdded(addedMessage(unread + 1));
  };

  const imports = (of: RegistryItem) =>
    INSTALL_SNIPPETS[of].imports.map((entry) => (
      <Line key={entry.from}>
        <Src>{importLine(entry)}</Src>
      </Line>
    ));

  const snippets: Record<RegistryItem, ReactNode> = {
    toaster: (
      <>
        {imports('toaster')}
        <span className="ki-gap" />
        <Line>
          <Src>{'const controller = createCloudlet();'}</Src>
        </Line>
        <Line lineRef={toasterLine}>
          <span key={runs} className={runs > 0 ? 'ki-flash' : undefined}>
            <Src>{'<Toaster controller={controller} />'}</Src>
          </span>
        </Line>
        <Line
          live={
            <button type="button" className="ki-run" onClick={run} disabled={!controller}>
              <Play className="ki-run-icon" aria-hidden="true" />
              Run
            </button>
          }
        >
          <Src>{'controller.show({ title: '}</Src>
          <span className="tok-string">
            &quot;
            <input
              className="ki-edit"
              value={values.title}
              placeholder={SNIPPET_START.title}
              size={Math.max(1, (values.title.trim() ? values.title : SNIPPET_START.title).length)}
              maxLength={40}
              spellCheck={false}
              autoComplete="off"
              enterKeyHint="send"
              aria-label="Notification title. Enter runs the code"
              onChange={(event) => set({ title: event.target.value })}
              onBlur={() => clearBlank('title')}
              onKeyDown={(event) => {
                if (event.key !== 'Enter') return;
                clearBlank('title');
                run();
              }}
            />
            &quot;
          </span>
          <Src>{', kind: '}</Src>
          <button
            type="button"
            className="ki-edit ki-edit-kind tok-string"
            aria-label={`Kind: ${values.kind}. Change`}
            onClick={() => set({ kind: SNIPPET_KINDS[(SNIPPET_KINDS.indexOf(values.kind) + 1) % SNIPPET_KINDS.length]! })}
          >
            {quoted(values.kind)}
          </button>
          <Src>{' });'}</Src>
        </Line>
      </>
    ),
    'color-picker': (
      <>
        {imports('color-picker')}
        <span className="ki-gap" />
        <Line>
          <Src>{`const [accent, setAccent] = useState(${quoted(values.accent)});`}</Src>
        </Line>
        <Line live={<ColorPicker color={values.accent} onChange={(accent) => set({ accent })} labels={{ open: 'Change accent' }} />}>
          <Src>{'<ColorPicker color={accent} onChange={setAccent} />'}</Src>
        </Line>
      </>
    ),
    'color-palette': (
      <>
        {imports('color-palette')}
        <span className="ki-gap" />
        <Line>
          <Src>{`const [colors, setColors] = useState([${values.colors.map(quoted).join(', ')}]);`}</Src>
        </Line>
        <Line live={<ColorPalette colors={[...values.colors]} onChange={(colors) => set({ colors })} labels={{ group: 'Palette colors' }} />}>
          <Src>{'<ColorPalette colors={colors} onChange={setColors} />'}</Src>
        </Line>
      </>
    ),
    onboarding: (() => {
      const [state, steps, tour] = usageLines('onboarding', values);
      return (
        <>
          {imports('onboarding')}
          <span className="ki-gap" />
          <Line>
            <Src>{state!}</Src>
          </Line>
          <Line>
            <Src>{steps!}</Src>
          </Line>
          <Line
            live={
              <button type="button" className="ki-run" onPointerEnter={() => void loadOnboarding()} onFocus={() => void loadOnboarding()} onClick={() => setTouring(true)}>
                <Play className="ki-run-icon" aria-hidden="true" />
                Start tour
              </button>
            }
          >
            <Src>{tour!}</Src>
          </Line>
        </>
      );
    })(),
    'notification-center': (() => {
      const [hook, state, count, bell, panel] = usageLines('notification-center', values);
      return (
        <>
          {imports('notification-center')}
          <span className="ki-gap" />
          <Line>
            <Src>{hook!}</Src>
          </Line>
          <Line>
            <Src>{state!}</Src>
          </Line>
          <Line>
            <Src>{count!}</Src>
          </Line>
          <Line live={<NotificationCenterButton center={center} count={unread} className="ki-bell" onPointerEnter={() => void loadCenter()} onFocus={() => void loadCenter()} />}>
            <Src>{bell!}</Src>
          </Line>
          <Line>
            <Src>{panel!}</Src>
          </Line>
          <Line
            live={
              <button type="button" className="ki-run" onClick={add}>
                <Play className="ki-run-icon" aria-hidden="true" />
                Run
              </button>
            }
          >
            <Src>{'setItems((list) => [{ id: crypto.randomUUID(), title: '}</Src>
            <span className="tok-string">
              &quot;
              <input
                className="ki-edit"
                value={values.note}
                placeholder={SNIPPET_START.note}
                size={Math.max(1, (values.note.trim() ? values.note : SNIPPET_START.note).length)}
                maxLength={40}
                spellCheck={false}
                autoComplete="off"
                enterKeyHint="send"
                aria-label="Title of the notification for the center. Enter runs the code"
                onChange={(event) => set({ note: event.target.value })}
                onBlur={() => clearBlank('note')}
                onKeyDown={(event) => {
                  if (event.key !== 'Enter') return;
                  clearBlank('note');
                  add();
                }}
              />
              &quot;
            </span>
            <Src>{', time: Date.now(), read: false }, ...list]);'}</Src>
          </Line>
        </>
      );
    })(),
  };

  const later = near || touring || center.open;

  return (
    <div ref={root} className="ki-grid">
      <div className="ki-commands">
        <InstallCommand
          item={item}
          onItemChange={(next) => {
            setItem(next);
            setSwitched(true);
          }}
        />
        <p key={item} className={swap ? `ki-adds ${swap}` : 'ki-adds'}>
          {INSTALL_SNIPPETS[item].adds}
        </p>
        <div className="ki-fallback">
          <p className="ki-note">
            If your CLI does not know the <code>@cloudlet</code> namespace, give it the item’s address:
          </p>
          <CommandButton command={registryUrlCommand(item)} className="ki-url" />
        </div>
      </div>

      <figure ref={codeBlock} className="ki-code" aria-labelledby="ki-code-label">
        <figcaption className="ki-code-bar">
          <span id="ki-code-label" className="ki-code-label">
            Then, in your code — <span key={item} className={swap}>{name}</span>
          </span>
          <button type="button" className="ki-code-copy" onClick={() => void copy(snippetCode(item, runValues(values)))} aria-label={`Copy the ${name} code`}>
            {copied ? <Check className="ki-code-copy-icon" aria-hidden="true" /> : <Copy className="ki-code-copy-icon" aria-hidden="true" />}
            Copy
          </button>
        </figcaption>
        <div className="ki-snippets">
          {COMPONENTS.map((component) => (
            <pre key={component.id} className="ki-snippet" data-active={component.id === item ? '' : undefined} inert={component.id !== item}>
              <code>{snippets[component.id]}</code>
            </pre>
          ))}
        </div>
      </figure>
      {later ? (
        <>
          <Suspense fallback={null}>
            <Onboarding steps={tourSteps} open={touring} onOpenChange={setTouring} />
          </Suspense>
          <Suspense fallback={null}>
            <NotificationCenter
              center={center}
              notifications={notes}
              theme={resolved}
              onDismiss={(id) => setNotes((list) => list.filter((entry) => entry.id !== id))}
              onClear={(ids) => setNotes((list) => list.filter((entry) => !ids.includes(entry.id)))}
              onRead={(ids) => setNotes((list) => list.map((entry) => (ids.includes(entry.id) ? { ...entry, read: true } : entry)))}
            />
          </Suspense>
        </>
      ) : null}
      <span role="status" className="ki-status">
        {added}
      </span>
    </div>
  );
}
