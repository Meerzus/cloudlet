'use client';

import { createCloudlet } from '@cloudlet/toast';
import { createNotificationCenter, type NotificationCenterController } from '@cloudlet/toast/center';
import { Check, Copy, Play } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode, type Ref } from 'react';
import { useCopy, usePageNotifications } from '@/components/site/notifications';
import { useTheme } from '@/components/site/theme';
import { ColorPalette } from '@/components/ui/color-palette/color-palette';
import { ColorPicker } from '@/components/ui/color-picker/color-picker';
import { NotificationCenter, NotificationCenterButton } from '@/components/ui/notification-center';
import { Onboarding, type OnboardingStep } from '@/components/ui/onboarding/onboarding';
import { highlight } from '@/lib/highlight';
import { pageStill } from '@/lib/reduced-motion';
import {
  importLine,
  INSTALL_SNIPPETS,
  quoted,
  SNIPPET_KINDS,
  SNIPPET_START,
  SNIPPET_STEPS,
  snippetCode,
  usageLines,
  type SnippetValues,
} from '@/lib/install-code';
import { COMPONENTS, registryUrlCommand, type RegistryItem } from '@/lib/site';
import { CommandButton, InstallCommand } from './install-command';
import { flyToast } from './toast-flight';

/** How long the code's Copy shows its check. */
const COPIED_FOR = 1600;

/** The center the snippet's lines create: on a controller of its own, never the page's. */
type SnippetCenter = NotificationCenterController<ReactNode>;

/**
 * The notification center the snippet describes, created the first time its segment is chosen: a
 * controller of its own with a center connected right after it, disposed with the section. The
 * page's Toaster and its controller never see it, and nothing is kept in the browser's storage.
 */
function useSnippetCenter(wanted: boolean): SnippetCenter | null {
  const [center, setCenter] = useState<SnippetCenter | null>(null);
  useEffect(() => {
    if (!wanted) return;
    const controller = createCloudlet();
    setCenter(createNotificationCenter(controller));
    return () => {
      controller.dispose();
      setCenter(null);
    };
  }, [wanted]);
  return center;
}

/** What a screen reader hears after the center's Run: the bell's badge says it only to the eye. */
function addedMessage(unseen: number): string {
  return unseen > 0 ? `Added to the notification center, ${unseen} new` : 'Added to the notification center';
}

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
 * `<NotificationCenterButton />` opens a center of the snippet's own, and Run (or Enter in the title)
 * adds the line's notification to it without a toast. Nothing runs by itself.
 */
export function InstallLive() {
  const [item, setItem] = useState<RegistryItem>('toaster');
  const [values, setValues] = useState<SnippetValues>(SNIPPET_START);
  const [runs, setRuns] = useState(0);
  const [copied, setCopied] = useState(false);
  const controller = usePageNotifications();
  const copy = useCopy();
  const toasterLine = useRef<HTMLSpanElement>(null);
  const codeBlock = useRef<HTMLElement>(null);
  const [touring, setTouring] = useState(false);
  // The snippet's steps, with the selector of its first step standing for this block.
  const tourSteps = useMemo<OnboardingStep[]>(
    () => SNIPPET_STEPS.map((step) => ('target' in step ? { ...step, target: () => codeBlock.current } : { ...step })),
    [],
  );
  const set = (change: Partial<SnippetValues>) => setValues((current) => ({ ...current, ...change }));
  const name = COMPONENTS.find((component) => component.id === item)?.name ?? item;
  const { resolved } = useTheme();
  // The center comes with its segment's first choice and stays for the section's life.
  const [centerWanted, setCenterWanted] = useState(false);
  const center = useSnippetCenter(centerWanted);
  const [added, setAdded] = useState('');

  // Leaving the segment closes its center: the bell that would take focus back is out of reach.
  useEffect(() => {
    if (item !== 'notification-center') center?.close();
  }, [item, center]);

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), COPIED_FOR);
    return () => window.clearTimeout(timer);
  }, [copied]);

  const run = () => {
    if (!controller) return;
    const spec = { title: values.title.trim() || SNIPPET_START.title, kind: values.kind };
    setRuns((count) => count + 1);
    const line = toasterLine.current?.querySelector('.ki-src');
    const still = pageStill() || typeof document.body.animate !== 'function';
    if (still || !line) {
      controller.show(spec);
      return;
    }
    flyToast(line.getBoundingClientRect(), spec.title, spec.kind, () => controller.show(spec));
  };

  const add = () => {
    if (!center) return;
    center.add({ title: values.note.trim() || SNIPPET_START.note });
    setAdded(addedMessage(center.getSnapshot().unseen));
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
              size={Math.max(1, values.title.length)}
              maxLength={40}
              spellCheck={false}
              autoComplete="off"
              enterKeyHint="send"
              aria-label="Notification title. Enter runs the code"
              onChange={(event) => set({ title: event.target.value })}
              onKeyDown={(event) => {
                if (event.key === 'Enter') run();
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
              <button type="button" className="ki-run" onClick={() => setTouring(true)}>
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
      const [owner, connect, bell, panel] = usageLines('notification-center', values);
      return (
        <>
          {imports('notification-center')}
          <span className="ki-gap" />
          <Line>
            <Src>{owner!}</Src>
          </Line>
          <Line>
            <Src>{connect!}</Src>
          </Line>
          <Line live={<NotificationCenterButton center={center} className="ki-bell" />}>
            <Src>{bell!}</Src>
          </Line>
          <Line>
            <Src>{panel!}</Src>
          </Line>
          <Line
            live={
              <button type="button" className="ki-run" onClick={add} disabled={!center}>
                <Play className="ki-run-icon" aria-hidden="true" />
                Run
              </button>
            }
          >
            <Src>{'center.add({ title: '}</Src>
            <span className="tok-string">
              &quot;
              <input
                className="ki-edit"
                value={values.note}
                size={Math.max(1, values.note.length)}
                maxLength={40}
                spellCheck={false}
                autoComplete="off"
                enterKeyHint="send"
                aria-label="Title of the notification for the center. Enter runs the code"
                onChange={(event) => set({ note: event.target.value })}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') add();
                }}
              />
              &quot;
            </span>
            <Src>{' });'}</Src>
          </Line>
        </>
      );
    })(),
  };

  return (
    <div className="ki-grid">
      <div className="ki-commands">
        <InstallCommand
          item={item}
          onItemChange={(next) => {
            setItem(next);
            if (next === 'notification-center') setCenterWanted(true);
          }}
        />
        <p key={item} className="ki-adds kit-swap">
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
            Then, in your code — <span key={item} className="kit-swap">{name}</span>
          </span>
          <button type="button" className="ki-code-copy" onClick={async () => setCopied(await copy(snippetCode(item, values)))} aria-label={`Copy the ${name} code`}>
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
      <Onboarding steps={tourSteps} open={touring} onOpenChange={setTouring} />
      <NotificationCenter center={center} theme={resolved} />
      <span role="status" className="ki-status">
        {added}
      </span>
    </div>
  );
}
