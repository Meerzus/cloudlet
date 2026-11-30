import type { CommandAction, NotificationData, ReactCloudletController } from '@cloudlet/toast';
import type { NotificationCenterController, NotificationCenterPersist } from '@cloudlet/toast/center';
import type { ReactNode } from 'react';
import { reviveDelivery } from '@/components/docs/examples/notification-center/keep';

/**
 * What the notification center's page sends to its center: the Preview's three buttons and the
 * storage that keeps their notifications across reloads. Only these demo texts reach the visitor's
 * storage, under a key of the docs.
 */

/** The center of the docs' page controller. */
export type PageCenter = NotificationCenterController<ReactNode>;

/** The docs' own key: the demo's notifications, never anything of the visitor's. */
export const DOCS_CENTER_KEY = 'cloudlet-docs:notifications';

/** The group of the three notifications "Send a group" sends; the panel shows its key over the stack. */
export const DEMO_GROUP = 'Summer skies';

const FORECAST: NotificationData = { demo: 'forecast' };
const PHOTOS = ['sunrise.jpg', 'cumulus.jpg', 'rainbow.jpg'] as const;
/** How long ago the server's notification happened: its time in the center. */
const BACKEND_AGE_MS = 15 * 60_000;

/** The forecast's button; storage keeps only its label, so `revive` gives the command back. */
function remindMe(controller: ReactCloudletController): CommandAction {
  return {
    kind: 'command',
    label: 'Remind me',
    run: () => {
      controller.show({ title: 'Reminder set for 3:45 pm', kind: 'success' });
    },
  };
}

/** A toast with a description and a button: it goes to the center when it leaves the Toaster. */
export function sendNotification(controller: ReactCloudletController) {
  controller.show({
    title: 'Rain on the way',
    description: { kind: 'text', text: 'Showers reach the coast around 4 pm.' },
    action: remindMe(controller),
    data: FORECAST,
  });
}

/** Three toasts of one group: one stack in the center that opens into three. */
export function sendGroup(controller: ReactCloudletController) {
  for (const photo of PHOTOS) {
    controller.show({
      title: `${photo} is in the cloud`,
      description: { kind: 'text', text: 'Added to your album.' },
      kind: 'success',
      group: DEMO_GROUP,
    });
  }
}

/** A notification your server kept while the person was away: straight to the center, no toast. */
export function sendFromBackend(center: PageCenter, now = Date.now()) {
  center.add({
    title: 'Storm warning lifted',
    description: { kind: 'text', text: 'Your server sent this while you were away.' },
    kind: 'success',
    time: now - BACKEND_AGE_MS,
  });
}

const isForecast = (data: NotificationData | null) =>
  typeof data === 'object' && data !== null && !Array.isArray(data) && (data as { readonly [key: string]: NotificationData })['demo'] === 'forecast';

/**
 * The page center's storage: the docs' key; the forecast's button back by its `data`, and the
 * button of the live example that keeps a notification across reloads by the revive its file shows.
 */
export function docsCenterPersist(controller: ReactCloudletController): NotificationCenterPersist<ReactNode> {
  return {
    key: DOCS_CENTER_KEY,
    revive: (stored) => (isForecast(stored.data) ? { action: remindMe(controller) } : reviveDelivery(controller, stored)),
  };
}
