import type { NotificationKind } from '@cloudlet/toast';

/**
 * The kinds' glyphs, as the package draws them (16 px, stroked; loading is its spinner): the one place the
 * site keeps them, for the kit's plain stack and the landing's flights (the puppets draw their own, held to the package's by their test). The package does not
 * export its own, so a unit test holds these equal to the package's.
 */
export const TOAST_GLYPHS: Record<Exclude<NotificationKind, 'loading'>, string> = {
  success: 'M4.5 8.5 7 11l4.5-5.5',
  error: 'm5.5 5.5 5 5m0-5-5 5',
  info: 'M8 7.5V11M8 5h.01',
  warning: 'M8 4.75V8.5M8 11.25h.01',
};
