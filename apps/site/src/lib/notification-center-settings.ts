import type { NotificationCenterProps } from '@cloudlet/toast/center';

/**
 * The notification center's Preview: the controls of the panel's side and backdrop, and the
 * `<NotificationCenter />` code they make, for the Preview and the Markdown of its page.
 */

export type CenterSide = NonNullable<NotificationCenterProps['side']>;
export type CenterBackdrop = NonNullable<NotificationCenterProps['backdrop']>;

/** The panel's edge, the default first. */
export const CENTER_SIDES: readonly { value: CenterSide; label: string }[] = [
  { value: 'right', label: 'Right' },
  { value: 'left', label: 'Left' },
];
/** What lies under the panel, the default first. */
export const CENTER_BACKDROPS: readonly { value: CenterBackdrop; label: string }[] = [
  { value: 'blur', label: 'Blur' },
  { value: 'tint', label: 'Tint' },
  { value: 'none', label: 'None' },
];

export interface CenterPreviewSettings {
  readonly side: CenterSide;
  readonly backdrop: CenterBackdrop;
}

export const centerPreviewKey = ({ side, backdrop }: CenterPreviewSettings) => `${side}-${backdrop}`;

/** The props every code has: the app's list and its callbacks. */
const LIST_PROPS = ['center={center}', 'notifications={notifications}', 'onDismiss={dismiss}', 'onClear={clear}', 'onRead={markRead}'];

/** `<NotificationCenter />` over the app's list, with the props that differ from the defaults (`side="right"`, `backdrop="blur"`). */
export function notificationCenterCode({ side, backdrop }: CenterPreviewSettings): string {
  const props = [...LIST_PROPS];
  if (side !== 'right') props.push(`side="${side}"`);
  if (backdrop !== 'blur') props.push(`backdrop="${backdrop}"`);
  return `<NotificationCenter\n${props.map((prop) => `  ${prop}\n`).join('')}/>`;
}

/** Every code the controls can make, by `centerPreviewKey`. */
export function notificationCenterCodes(): Record<string, string> {
  const codes: Record<string, string> = {};
  for (const { value: side } of CENTER_SIDES) {
    for (const { value: backdrop } of CENTER_BACKDROPS) codes[centerPreviewKey({ side, backdrop })] = notificationCenterCode({ side, backdrop });
  }
  return codes;
}

/** The Preview in the Markdown for agents: where it lives, what its buttons do, a code it makes and what the controls set. */
export function notificationCenterPreviewMarkdown(url: string): string {
  return [
    `Live preview at ${url}: a bell button with a badge of unread notifications, and three buttons that change the Preview's own list, as an app changes its own. Send a notification adds one unread notification with a Remind me action, as a socket message would; Send a group adds three with one \`group\`, a stack in the panel that expands; Load from the server adds two older ones a moment later, as a REST answer would. The panel's clear buttons, swipes and Clear all call \`onDismiss\` and \`onClear\`, which take the notifications out of the list, and the unread ones the open panel shows go to \`onRead\`, which marks them read. Controls set the panel's side and backdrop. The code they make:`,
    `\`\`\`tsx\n${notificationCenterCode({ side: 'left', backdrop: 'tint' })}\n\`\`\``,
    [
      '- `side`: `right` (the default), `left`; physical, so the panel stays at that edge in RTL too.',
      '- `backdrop`: `blur` (the default: the page blurred under the panel), `tint` (a tone, no blur), `none` (nothing under the panel).',
    ].join('\n'),
    'A prop at its default is left out; with every default the code has only the list and its callbacks.',
  ].join('\n\n');
}
