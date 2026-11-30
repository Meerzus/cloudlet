import { codeTable } from '@/lib/code-tokens';
import { notificationCenterCodes } from '@/lib/notification-center-settings';
import { NotificationCenterPreviewStage } from './notification-center-preview-stage';

/** `<NotificationCenterPreview />` in a page: the server half, every code the controls can make coloured at build time. */
export async function NotificationCenterPreview() {
  return <NotificationCenterPreviewStage codes={await codeTable(notificationCenterCodes())} />;
}
