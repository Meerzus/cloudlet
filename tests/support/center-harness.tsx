import { act, screen, within } from '@testing-library/react';
import { useSyncExternalStore } from 'react';
import type { ReactNode } from 'react';
import { NotificationCenter, useNotificationCenter } from '@cloudlet/toast/center';
import type { NotificationCenterOpenOptions, NotificationCenterProps, NotificationItem, UseNotificationCenterResult } from '@cloudlet/toast/center';

/**
 * The app side of a notification center in tests: a list of notifications kept outside React, as a
 * REST or WebSocket client would keep it, a bell on `useNotificationCenter` with the unread count,
 * and `NotificationCenter` with callbacks that update the list (unless `keep` says the app keeps
 * what it is asked to remove) and record every call.
 */
export interface CenterHarness {
  readonly items: () => readonly NotificationItem[];
  /** Adds notifications; one without a time gets a time a millisecond after the previous one, so the last added is the newest. */
  readonly add: (...items: (Omit<NotificationItem, 'time'> & { time?: Date | number })[]) => void;
  readonly remove: (...ids: string[]) => void;
  readonly set: (items: readonly NotificationItem[]) => void;
  /** Opens or closes through the hook's `setOpen`, as the app (no button). */
  readonly open: () => void;
  readonly close: () => void;
  readonly isOpen: () => boolean;
  readonly calls: {
    readonly dismiss: string[];
    readonly clear: (readonly string[])[];
    readonly action: [string, string][];
    readonly read: (readonly string[])[];
  };
  /** The bell and the panel; extra props go to `NotificationCenter` and win over the harness's callbacks. */
  readonly App: (props: HarnessProps & { readonly options?: NotificationCenterOpenOptions; readonly children?: ReactNode }) => ReactNode;
  /** The panel alone on the hook's state, for a page whose buttons come from elsewhere. */
  readonly state: () => UseNotificationCenterResult | null;
}

/** `NotificationCenter`'s props, each of which a test may set to `undefined` to leave the harness's callback out. */
export type HarnessProps = { readonly [K in Exclude<keyof NotificationCenterProps, 'notifications' | 'center'>]?: NotificationCenterProps[K] | undefined };

let clock = 0;

export function createCenterHarness(initial: readonly NotificationItem[] = [], keep = false): CenterHarness {
  let items: readonly NotificationItem[] = initial;
  const listeners = new Set<() => void>();
  const publish = (next: readonly NotificationItem[]) => { items = next; for (const listener of listeners) listener(); };
  const subscribe = (listener: () => void) => { listeners.add(listener); return () => listeners.delete(listener); };
  const get = () => items;
  let state: UseNotificationCenterResult | null = null;
  const calls: CenterHarness['calls'] = { dismiss: [], clear: [], action: [], read: [] };
  const remove = (ids: readonly string[]) => publish(items.filter(item => !ids.includes(item.id)));

  function App({ options, children, ...props }: HarnessProps & { readonly options?: NotificationCenterOpenOptions; readonly children?: ReactNode }) {
    const list = useSyncExternalStore(subscribe, get, get);
    const center = useNotificationCenter(options);
    state = center;
    const unread = list.filter(item => item.read === false).length;
    return <>
      <button type="button" {...center.triggerProps} data-open={center.open}>Bell {unread}</button>
      {children}
      <NotificationCenter center={center} notifications={list}
        onDismiss={id => { calls.dismiss.push(id); if (!keep) remove([id]); }}
        onClear={ids => { calls.clear.push(ids); if (!keep) remove(ids); }}
        onAction={(id, actionId) => { calls.action.push([id, actionId]); }}
        onRead={ids => { calls.read.push(ids); if (!keep) publish(items.map(item => ids.includes(item.id) ? { ...item, read: true } : item)); }}
        {...(props as Partial<NotificationCenterProps>)} />
    </>;
  }
  return {
    items: get,
    add: (...added) => act(() => {
      publish([...items, ...added.map(item => ({ ...item, time: item.time ?? Date.now() + ++clock }))]);
    }),
    remove: (...ids) => act(() => remove(ids)),
    set: next => act(() => publish(next)),
    open: () => act(() => state!.setOpen(true)),
    close: () => act(() => state!.setOpen(false)),
    isOpen: () => state?.open ?? false,
    calls,
    App,
    state: () => state,
  };
}

export const bell = () => screen.getByRole('button', { name: /^Bell/u });
export const panel = () => screen.getByRole('dialog', { name: 'Notifications' });
export const cards = () => within(panel()).queryAllByRole('listitem');
export const titles = () => cards().map(card => within(card).getByRole('heading', { level: 3 }).textContent);
/** The panel's own CSSOM rules as `selector → declarations`, scope stripped (the root's own rule is `:root`). */
export function rules(): Record<string, string> {
  const sheet = document.querySelector<HTMLStyleElement>('style[data-cloudlet-center-motion]')?.sheet;
  const result: Record<string, string> = {};
  for (const rule of sheet?.cssRules ?? []) {
    const style = rule as CSSStyleRule;
    result[style.selectorText.replace(/^#cloudlet-center-[\w-]+\s*/u, '') || ':root'] = style.style.cssText;
  }
  return result;
}
