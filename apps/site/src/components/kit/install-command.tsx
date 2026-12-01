'use client';

import { Check, Copy } from 'lucide-react';
import { useEffect, useState, type ReactNode, type RefObject } from 'react';
import { useCopy } from '@/components/site/notifications';
import { SEGMENT_STYLE, useSegmentIndicator } from '@/components/site/use-segment-indicator';
import { pageStill } from '@/lib/reduced-motion';
import { COMPONENTS, REGISTRY_NAMESPACE, registryCommand, type RegistryItem } from '@/lib/site';
import { cn } from '@/lib/utils';

/** How long the copy button shows its check after a copy. */
const COPIED_FOR = 1600;

export interface InstallCommandProps {
  /** The component the command installs first; Toaster unless a scene installs its own. */
  readonly initial?: RegistryItem;
  /** The component shown, when the parent holds it (the install section's code follows it); `initial` otherwise. */
  readonly item?: RegistryItem;
  /** Called with the component the switch picks; with `item`, the parent sets it. */
  readonly onItemChange?: (item: RegistryItem) => void;
  /** The switch of the kit's components above the command; off, the command stays on `initial`. */
  readonly switcher?: boolean;
  /** `center` centers the switch over the command (Star on GitHub); `start` lines both up on the left. */
  readonly align?: 'start' | 'center';
  readonly className?: string;
}

/**
 * The kit's install command, `npx shadcn@latest add @cloudlet/<item>`, with a switch of its
 * components. The switch follows COMPONENTS, so a new component is one more segment and nothing
 * else; where the row is wider than its column it scrolls sideways, fading at the edge that hides a
 * segment, and a chosen segment comes to its middle. A press copies the command and the page's
 * Toaster confirms; the item's name and the copy icon change by blur. On a phone the command wraps
 * at its spaces instead of being cut.
 */
export function InstallCommand({ initial = 'toaster', item: held, onItemChange, switcher = true, align = 'start', className }: InstallCommandProps) {
  const [own, setOwn] = useState<RegistryItem>(initial);
  const item = held ?? own;
  // The item's name comes in by blur only after a switch, not on the first render.
  const [switched, setSwitched] = useState(false);
  const active = COMPONENTS.findIndex((component) => component.id === item);
  const segments = useSegmentIndicator(active);
  useSegmentScroll(segments.group, active);
  const command = registryCommand(item);
  const prefix = command.slice(0, command.length - `${REGISTRY_NAMESPACE}/${item}`.length);

  return (
    <div className={cn('kit-install', align === 'center' && 'kit-install-center', className)}>
      {switcher ? (
        <div ref={segments.group} role="group" aria-label="Component to install" className="kit-install-items" style={SEGMENT_STYLE}>
          <span ref={segments.indicator} aria-hidden="true" className="segment-indicator kit-install-indicator" />
          {COMPONENTS.map((component) => (
            <button
              key={component.id}
              type="button"
              data-segment=""
              aria-pressed={component.id === item}
              onClick={() => {
                setOwn(component.id);
                onItemChange?.(component.id);
                setSwitched(true);
              }}
            >
              {component.name}
            </button>
          ))}
        </div>
      ) : null}
      <CommandButton command={command}>
        {prefix}
        <span key={item} className={cn('kit-install-item', switched && 'kit-swap')}>{`${REGISTRY_NAMESPACE}/${item}`}</span>
      </CommandButton>
    </div>
  );
}

/**
 * A switch wider than its column scrolls: the edges that hide a segment fade (`data-more-start`,
 * `data-more-end`), and the active segment is brought to the middle, smoothly unless motion is
 * reduced. Only the switch scrolls, never the page.
 */
function useSegmentScroll(group: RefObject<HTMLDivElement | null>, active: number) {
  useEffect(() => {
    const root = group.current;
    if (!root) return;
    const edges = () => {
      root.toggleAttribute('data-more-start', root.scrollLeft > 1);
      root.toggleAttribute('data-more-end', root.scrollLeft + root.clientWidth < root.scrollWidth - 1);
    };
    edges();
    root.addEventListener('scroll', edges, { passive: true });
    // The row's own size stops at its column; the segments' (fonts landing) change what overflows.
    const observer = new ResizeObserver(edges);
    observer.observe(root);
    for (const segment of root.querySelectorAll('[data-segment]')) observer.observe(segment);
    return () => {
      root.removeEventListener('scroll', edges);
      observer.disconnect();
    };
  }, [group]);

  useEffect(() => {
    const root = group.current;
    const target = root?.querySelectorAll<HTMLElement>('[data-segment]')[active];
    if (!root || !target || root.scrollWidth <= root.clientWidth) return;
    root.scrollTo({ left: target.offsetLeft + target.offsetWidth / 2 - root.clientWidth / 2, behavior: pageStill() ? 'auto' : 'smooth' });
  }, [group, active]);
}

/**
 * One command on a pill that copies it: `$`, the command (or `children`, the same text with parts
 * marked), and a copy icon that turns into a check by blur. The page's Toaster confirms the copy.
 */
export function CommandButton({ command, children, className }: { command: string; children?: ReactNode; className?: string }) {
  const [copied, setCopied] = useState(false);
  const copy = useCopy();

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), COPIED_FOR);
    return () => window.clearTimeout(timer);
  }, [copied]);

  return (
    <button
      type="button"
      className={cn('kit-install-command', className)}
      data-copied={copied ? '' : undefined}
      onClick={async () => setCopied(await copy(command))}
      aria-label={`Copy command: ${command}`}
    >
      <span aria-hidden="true" className="kit-install-prompt">
        $
      </span>
      <span aria-hidden="true" className="kit-install-text">
        {children ?? command}
      </span>
      <span aria-hidden="true" className="kit-install-copy">
        <Copy className="kit-install-icon" data-icon="copy" />
        <Check className="kit-install-icon" data-icon="check" />
      </span>
    </button>
  );
}
