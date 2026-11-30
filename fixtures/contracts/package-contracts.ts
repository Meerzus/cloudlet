import type {
  AdmissionResult,
  CloudletProviderProps,
  CloudletProviderComponent,
  CreateCloudlet,
  NotificationController,
  NotificationData,
  NotificationHandle,
  NotificationSpec,
  ReactCloudletController,
  ToasterProps,
  ToasterComponent,
  UseCloudlet,
} from '@cloudlet/toast';
import { CloudletProvider, createCloudlet, Toaster, useCloudlet } from '@cloudlet/toast';
import { createElement, type ReactNode } from 'react';

// Compile the actual runtime factory against packed declarations, without source aliases.
const create: CreateCloudlet = createCloudlet;
const spec: NotificationSpec = { title: 'Saved', description: { kind: 'text', text: 'Complete' } };
const controller: ReactCloudletController = create();
const provider: CloudletProviderProps = { controller };
void provider;
const operation = controller.track(({ signal }) => {
  const nativeSignal: AbortSignal = signal;
  return fetch('/fixture', { signal: nativeSignal });
}, {
  pending: { title: 'Loading' },
  success: (response) => ({ title: String(response.status) }),
  error: { title: 'Failed' },
});
const businessResult: Promise<Response> = operation.result;
void businessResult;
const admission: AdmissionResult = controller.show(spec);
if (admission.status !== 'rejected') {
  const handle: NotificationHandle = admission.handle;
  controller.update(handle, { title: 'Updated' });
}
const toaster: ToasterProps = { attention: { delay: 600 }, offsets: { obstruction: { bottom: 24 } } };
void toaster;
const providerComponent: CloudletProviderComponent = CloudletProvider;
const toasterComponent: ToasterComponent = Toaster;
const controllerHook: UseCloudlet = useCloudlet;
const tree = createElement(CloudletProvider, { controller }, createElement(Toaster, toaster));
void [providerComponent, toasterComponent, controllerHook, tree];

// @ts-expect-error Toaster receives its controller only from CloudletProvider.
const directController: ToasterProps = { controller };
void directController;

// @ts-expect-error Opaque handles cannot be reconstructed by consumers.
const forgedHandle: NotificationHandle = { id: 'name', controller: 'owner', generation: 'generation' };
void forgedHandle;

// @ts-expect-error Internal controller/renderer types are not root public exports.
import type { HostLease } from '@cloudlet/toast';

const notifications: NotificationController<ReactNode> = createCloudlet();
notifications.show({ title: 'Ready', description: { kind: 'rich', content: 'Content', announcement: 'Content' } });
// @ts-expect-error The notification-only projection intentionally omits track.
notifications.track;
const finalFactory: CreateCloudlet = createCloudlet;
void finalFactory;
notifications.dispose();

// The experimental agent subpath resolves from the tarball and needs no bridge package.
import { toasterAgent, type ToasterAgent } from '@cloudlet/toast/agent';
const agentView: ToasterAgent = toasterAgent(createCloudlet(), { name: 'consumer' });
void agentView.snapshot();

// The notification center subpath resolves from the tarball too; its types infer the controller's slot.
import {
  NotificationCenter, createNotificationCenter, useNotificationCenter,
  type NotificationCenterComponent, type NotificationCenterController, type NotificationCenterEntry, type NotificationCenterGroup,
  type NotificationCenterLabels, type NotificationCenterOptions, type NotificationCenterPart,
  type NotificationCenterMotionConstants, type NotificationCenterMotionOverrides,
  type NotificationCenterProps, type NotificationCenterSpec, type UseNotificationCenter, type UseNotificationCenterResult,
  type NotificationCenterPersist, type NotificationCenterRevived, type NotificationCenterStorage, type NotificationCenterStoredEntry,
} from '@cloudlet/toast/center';
const center: NotificationCenterController<ReactNode> = createNotificationCenter(createCloudlet());
const backend: NotificationCenterSpec<ReactNode> = { id: 'invoice', title: 'Invoice paid', group: 'billing', time: 0, data: { invoice: 'INV-1' } };
void center.add(backend);
void center.getSnapshot().entries.map((entry) => [entry.group, entry.time, entry.toast, entry.data]);
// Groups come in the order they are shown; the app may gather entries by a key of its own.
const stacks: readonly NotificationCenterGroup<ReactNode>[] = center.getSnapshot().groups;
void stacks.map((group): [string | null, number, boolean] => [group.key, group.entries.length, group.expanded]);
const byKind: NotificationCenterOptions<ReactNode> = { groupBy: (entry: NotificationCenterEntry<ReactNode>) => entry.group ?? entry.kind };
void createNotificationCenter(createCloudlet(), byKind);
void createNotificationCenter(createCloudlet(), { groupBy: () => null });
// @ts-expect-error A group key is a string, null or undefined.
void createNotificationCenter(createCloudlet(), { groupBy: () => 1 });
// @ts-expect-error A center has no other settings.
void createNotificationCenter(createCloudlet(), { limit: 10 });
// A center keeps its entries under the app's key: in localStorage, sessionStorage or a storage
// shaped like localforage, whose methods are generic and return promises.
interface Forage {
  getItem<T>(key: string, callback?: (error: unknown, value: T | null) => void): Promise<T | null>;
  setItem<T>(key: string, value: T, callback?: (error: unknown, value: T) => void): Promise<T>;
  removeItem(key: string, callback?: (error: unknown) => void): Promise<void>;
}
declare const forage: Forage;
const storages: readonly NotificationCenterStorage[] = [localStorage, sessionStorage, forage, { getItem: () => null, setItem: () => {} }];
void storages;
const revive = (stored: NotificationCenterStoredEntry): NotificationCenterRevived<ReactNode> | null | undefined => {
  const fields: [string, number, string, boolean, string | undefined, boolean, NotificationData | null] =
    [stored.id, stored.time, stored.title, stored.rich, stored.group, stored.unseen, stored.data];
  void fields;
  if (stored.action?.kind === 'link') return { action: stored.action };
  if (stored.action?.kind === 'form') return null;
  return stored.action ? { action: { kind: 'command', label: stored.action.label, run: () => {} }, icon: 'bell' } : undefined;
};
const persisted: NotificationCenterPersist<ReactNode> = { key: 'acme:notifications', storage: sessionStorage, revive };
void createNotificationCenter(createCloudlet(), { persist: persisted });
void createNotificationCenter(createCloudlet(), { persist: { key: 'acme:notifications' } });
// @ts-expect-error The key is required.
void createNotificationCenter(createCloudlet(), { persist: { storage: localStorage } });
// @ts-expect-error A storage has getItem and setItem.
void createNotificationCenter(createCloudlet(), { persist: { key: 'acme', storage: { setItem: () => {} } } });
// @ts-expect-error A storage keeps strings.
void createNotificationCenter(createCloudlet(), { persist: { key: 'acme', storage: { getItem: () => 1, setItem: () => {} } } });
// @ts-expect-error revive gives back content, not a whole spec with a title.
void createNotificationCenter(createCloudlet(), { persist: { key: 'acme', revive: () => ({ title: 'Back' }) } });
// @ts-expect-error Expanding is the person's, not the app's: the center has no such method.
void center.expand('billing');
// @ts-expect-error A record added to the center takes no dedupe key.
void center.add({ title: 'Twice', dedupeKey: 'same' });
// @ts-expect-error The center flag belongs to show and track.
void center.add({ title: 'Flagged', center: true });
// @ts-expect-error The time is milliseconds since the epoch, not a date.
void center.add({ title: 'Dated', time: new Date() });

// The drawer and the hook come from the same subpath and take the center itself.
const drawer: NotificationCenterProps = {
  center, side: 'left', theme: 'dark', dir: 'rtl',
  labels: { title: 'Inbox', kind: (kind) => kind, time: (time, now) => `${Math.round((now - time) / 1000)}s` },
  classNames: { center: 'app-center', card: 'app-card', 'field-error': 'app-error' },
  motion: { timeScale: 0.5, overrides: { open: { stiffness: 900 }, lag: 0.08 } }, reducedMotion: true, nonce: 'n0nce',
};
const centerMotion: NotificationCenterMotionConstants['open'] = { stiffness: 320, damping: 36, mass: 1 };
// @ts-expect-error An override takes the center's own constants only.
const wrongMotion: NotificationCenterMotionOverrides = { shapeOpen: { stiffness: 900 } };
const drawerComponent: NotificationCenterComponent = NotificationCenter;
const drawerHook: UseNotificationCenter = useNotificationCenter;
const part: NotificationCenterPart = 'clear';
const labels: Partial<NotificationCenterLabels> = { empty: 'Nothing here' };
// Groups: a stack's labels, its parts and its motion numbers.
const stackLabels: Partial<NotificationCenterLabels> = {
  group: (key: string) => key.toUpperCase(), more: (label: string, count: number) => `${count} more in ${label}`,
  stack: (label: string, count: number) => `${label}: ${count}`, showLess: 'Fewer',
};
const stackParts: readonly NotificationCenterPart[] = ['group', 'group-header', 'group-title', 'show-less', 'group-list', 'edge', 'more'];
// Two-step clears: the group's, the stack's and the whole center's labels and parts.
const clearLabels: Partial<NotificationCenterLabels> = {
  clearGroup: 'Remove', clearGroupConfirm: (count: number) => `Remove ${count}`, clearStack: (label: string) => `Remove ${label}`,
  clearAll: 'Remove all', clearAllConfirm: (count: number) => `Remove ${count}`,
};
const clearParts: readonly NotificationCenterPart[] = ['clear-all', 'group-clear', 'stack-clear'];
// @ts-expect-error The count of `clearGroupConfirm` is a number.
const wrongConfirm: Partial<NotificationCenterLabels> = { clearGroupConfirm: (count: string) => count };
const stackMotion: NotificationCenterMotionOverrides = { stack: { step: 10 } };
const stackStep: number = ({} as NotificationCenterMotionConstants).stack.step;
// The stack's springs and numbers, partially, by the same contract.
const stackSprings: NotificationCenterMotionOverrides = { stack: { expand: { stiffness: 900 }, collapse: { damping: 45 }, reveal: 200, blur: 6, cascade: 0.06 } };
const stackExpand: number = ({} as NotificationCenterMotionConstants).stack.expand.stiffness;
// @ts-expect-error A spring's field is a number.
const wrongSpring: NotificationCenterMotionOverrides = { stack: { expand: { stiffness: '900' } } };
// @ts-expect-error The count of `more` is a number.
const wrongMore: Partial<NotificationCenterLabels> = { more: (label: string, count: string) => label + count };
// @ts-expect-error No such part.
const wrongPart: NotificationCenterPart = 'stack';
function Bell(): ReactNode {
  const state: UseNotificationCenterResult = useNotificationCenter(center);
  const unseen: number = state.unseen;
  return createElement('button', { type: 'button', ...state.triggerProps }, `Bell ${unseen}`);
}
void [createElement(NotificationCenter, drawer), createElement(Bell), drawerComponent, drawerHook, part, labels, centerMotion, wrongMotion,
  stackLabels, stackParts, stackMotion, stackStep, stackSprings, stackExpand, wrongSpring, wrongMore, wrongPart, clearLabels, clearParts, wrongConfirm];
// @ts-expect-error The drawer needs its center.
void createElement(NotificationCenter, {});
// @ts-expect-error The side is physical: left or right.
void createElement(NotificationCenter, { center, side: 'start' });
// @ts-expect-error A part outside the center's parts.
void ({ classNames: { pill: 'x' } } satisfies Partial<NotificationCenterProps>);
