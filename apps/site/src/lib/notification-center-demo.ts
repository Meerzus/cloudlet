import type { NotificationItem } from '@cloudlet/toast/center';

/**
 * What the notification center's Preview puts in its own list: one notification as a socket would
 * send it, a group of three, and a page of older ones as a server would answer. The Preview keeps
 * the list in its state, as an app does; nothing is stored.
 */

/** The group of the three notifications "Send a group" adds; the panel shows its key over the stack. */
export const DEMO_GROUP = 'Summer skies';

const PHOTOS = ['sunrise.jpg', 'cumulus.jpg', 'rainbow.jpg'] as const;
const MINUTE = 60_000;
/** How long the simulated server takes to answer. */
export const SERVER_DELAY_MS = 600;

/** One notification as a socket sends it: unread, now. `n` keeps the ids unique. */
export function demoNotification(n: number, now = Date.now()): NotificationItem {
  return {
    id: `preview-${n}`,
    title: 'Rain on the way',
    description: 'Showers reach the coast around 4 pm.',
    kind: 'info',
    time: now,
    read: false,
    actions: [{ id: 'remind', label: 'Remind me' }],
  };
}

/** Three notifications of one group: one stack in the panel that opens into three. */
export function demoGroup(n: number, now = Date.now()): NotificationItem[] {
  return PHOTOS.map((photo, index) => ({
    id: `preview-${n}-${index}`,
    title: `${photo} is in the cloud`,
    description: 'Added to your album.',
    kind: 'success',
    group: DEMO_GROUP,
    time: now - index,
    read: false,
  }));
}

/** A page of older notifications, as your server would answer `GET /notifications`. */
export function demoServerPage(n: number, now = Date.now()): NotificationItem[] {
  return [
    { id: `server-${n}-1`, title: 'Storm warning lifted', description: 'The front moved out to sea.', kind: 'success', time: now - 15 * MINUTE },
    { id: `server-${n}-2`, title: 'Weekly outlook', description: 'Mostly sunny, a cloud or two.', time: now - 26 * 60 * MINUTE },
  ];
}
