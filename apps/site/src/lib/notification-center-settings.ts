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

/** `<NotificationCenter />` with the props that differ from the defaults (`side="right"`, `backdrop="blur"`). */
export function notificationCenterCode({ side, backdrop }: CenterPreviewSettings): string {
  const props = ['center={center}'];
  if (side !== 'right') props.push(`side="${side}"`);
  if (backdrop !== 'blur') props.push(`backdrop="${backdrop}"`);
  return `<NotificationCenter ${props.join(' ')} />`;
}

/** Every code the controls can make, by `centerPreviewKey`. */
export function notificationCenterCodes(): Record<string, string> {
  const codes: Record<string, string> = {};
  for (const { value: side } of CENTER_SIDES) {
    for (const { value: backdrop } of CENTER_BACKDROPS) codes[centerPreviewKey({ side, backdrop })] = notificationCenterCode({ side, backdrop });
  }
  return codes;
}

/** The Preview in the Markdown for agents: where it lives, what its buttons send, a code it makes and what the controls set. */
export function notificationCenterPreviewMarkdown(url: string): string {
  return [
    `Live preview at ${url}: a bell button that opens the center over the page, with a badge counting what arrived while it was closed, and three buttons. Send a notification shows a toast with a description and a button, which goes to the center when it leaves the Toaster; Send a group shows three toasts with one \`group\`, a stack in the center that expands; From your backend calls \`center.add\` with a \`time\` 15 minutes ago, with no toast. The page keeps its center with \`persist\`, so the notifications are still there after a reload. Controls set the panel's side and backdrop. The code they make:`,
    `\`\`\`tsx\n${notificationCenterCode({ side: 'left', backdrop: 'tint' })}\n\`\`\``,
    [
      '- `side`: `right` (the default), `left`; physical, so the panel stays at that edge in RTL too.',
      '- `backdrop`: `blur` (the default: the page blurred under the panel), `tint` (a tone, no blur), `none` (nothing under the panel).',
    ].join('\n'),
    `A prop at its default is left out; with every default the code is \`${notificationCenterCode({ side: 'right', backdrop: 'blur' })}\`.`,
  ].join('\n\n');
}
