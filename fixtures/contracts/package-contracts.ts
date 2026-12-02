import type {
  AdmissionResult,
  CloudletProviderProps,
  CloudletProviderComponent,
  CreateCloudlet,
  NotificationController,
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

// The notification center subpath resolves from the tarball too: it shows the app's own array.
import {
  NotificationCenter, useNotificationCenter,
  type NotificationCenterComponent, type NotificationCenterLabels, type NotificationCenterPart,
  type NotificationCenterMotionConstants, type NotificationCenterMotionOverrides, type NotificationCenterOpenOptions,
  type NotificationCenterProps, type NotificationItem, type NotificationParts, type UseNotificationCenter, type UseNotificationCenterResult,
} from '@cloudlet/toast/center';
const items: readonly NotificationItem[] = [
  { id: 'invoice', title: 'Invoice paid', time: Date.now(), group: 'billing', kind: 'success', read: false, data: { invoice: 'INV-1' } },
  { id: 'deploy', title: createElement('strong', null, 'Deploy'), description: 'Ready', time: new Date(), actions: [{ id: 'open', label: 'Open' }] },
];
// @ts-expect-error An item needs its id and time.
const missing: NotificationItem = { title: 'No id' };
// @ts-expect-error An action has an id and a label.
const wrongAction: NotificationItem = { id: 'x', title: 'X', time: 0, actions: [{ label: 'Open' }] };
const renderCard = (item: NotificationItem, parts: NotificationParts): ReactNode => createElement('div', null, parts.icon, parts.title, parts.time, item.id);
const drawer: NotificationCenterProps = {
  notifications: items, side: 'left', theme: 'dark', dir: 'rtl',
  onDismiss: (id: string) => void id, onClear: (ids: readonly string[]) => void ids, onAction: (id: string, actionId: string) => void [id, actionId],
  onRead: (ids: readonly string[]) => void ids, renderNotification: renderCard,
  labels: { title: 'Inbox', kind: (kind) => kind, unread: 'New', time: (time, now) => `${Math.round((now - time) / 1000)}s` },
  classNames: { center: 'app-center', card: 'app-card', unread: 'app-dot' },
  motion: { timeScale: 0.5, overrides: { open: { stiffness: 900 }, lag: 0.08, stack: { expand: { stiffness: 900 } } } }, reducedMotion: true, nonce: 'n0nce',
  backdrop: 'tint', open: true, onOpenChange: (open: boolean) => void open,
};
const openOptions: NotificationCenterOpenOptions = { defaultOpen: true };
const centerMotion: NotificationCenterMotionConstants['open'] = { stiffness: 320, damping: 36, mass: 1 };
// @ts-expect-error An override takes the center's own constants only.
const wrongMotion: NotificationCenterMotionOverrides = { shapeOpen: { stiffness: 900 } };
const drawerComponent: NotificationCenterComponent = NotificationCenter;
const drawerHook: UseNotificationCenter = useNotificationCenter;
const part: NotificationCenterPart = 'stack-clear';
// @ts-expect-error No such part.
const wrongPart: NotificationCenterPart = 'field-error';
const centerLabels: Partial<NotificationCenterLabels> = { clearAllConfirm: (count: number) => `Remove ${count}` };
// @ts-expect-error The count of `clearGroupConfirm` is a number.
const wrongConfirm: Partial<NotificationCenterLabels> = { clearGroupConfirm: (count: string) => count };
function Bell(): ReactNode {
  const state: UseNotificationCenterResult = useNotificationCenter(openOptions);
  const unread: number = items.filter((item) => item.read === false).length;
  return createElement('div', null,
    createElement('button', { type: 'button', ...state.triggerProps }, `Bell ${unread}`),
    createElement(NotificationCenter, { center: state, notifications: items, onDismiss: () => state.setOpen(false) }));
}
void [createElement(NotificationCenter, drawer), createElement(Bell), drawerComponent, drawerHook, part, wrongPart, centerLabels, wrongConfirm,
  centerMotion, wrongMotion, missing, wrongAction];
// @ts-expect-error The drawer needs the app's notifications.
void createElement(NotificationCenter, {});
// @ts-expect-error The side is physical: left or right.
void createElement(NotificationCenter, { notifications: items, side: 'start' });

// The Island guide subpath resolves from the tarball too: app content held in the Toaster's Island.
import {
  useIslandGuide,
  type IslandGuideAction, type IslandGuideActionRole, type IslandGuideContent, type IslandGuideFrame, type IslandGuideResult,
  type IslandGuideShowOptions, type UseIslandGuide, type UseIslandGuideResult,
} from '@cloudlet/toast/guide';
const guideHook: UseIslandGuide = useIslandGuide;
const guideRole: IslandGuideActionRole = 'next';
const guideNext: IslandGuideAction = { id: 'next', label: 'Next', variant: 'primary', role: guideRole };
const guideStep: IslandGuideContent = {
  title: 'Create a project', body: 'Projects keep your files together.', counter: '1/3', pending: false, label: 'Product tour',
  actions: [{ id: 'skip', label: 'Skip', variant: 'quiet' }, { id: 'back', label: 'Back', disabled: true, role: 'back' }, guideNext],
  onAction: (id: string) => void id, onDismiss: () => undefined,
};
// @ts-expect-error A button is primary, quiet or default.
const guideLoud: IslandGuideAction = { id: 'x', label: 'X', variant: 'loud' };
// @ts-expect-error A step has its actions, even none.
const guideBare: IslandGuideContent = { title: 'No actions' };
// @ts-expect-error The arrow keys know a back and a next button only.
const guideSkipRole: IslandGuideAction = { id: 'skip', label: 'Skip', role: 'skip' };
const guideFocus: IslandGuideShowOptions = { focus: true };
const guidePart: ToasterProps['classNames'] = { guide: 'app-guide', 'guide-counter': 'app-counter', 'guide-action': 'app-button' };
function Tour(): ReactNode {
  const guide: UseIslandGuideResult = useIslandGuide(controller);
  const result: IslandGuideResult = guide.show(guideStep, guideFocus);
  const frame: IslandGuideFrame | null = guide.frame;
  const reason: string | null = result.status === 'shown' ? null : result.reason;
  return createElement('p', null, String(guide.active), frame?.width ?? 0, reason);
}
void [guideHook, guideLoud, guideBare, guideSkipRole, guidePart, createElement(Tour)];
