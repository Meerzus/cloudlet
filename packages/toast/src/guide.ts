// The Island guide's entry. It carries no client directive itself: the hook comes through the
// client facade `guide-react.ts`, as the root's React exports come through `react.ts`, so the
// subpath can be imported on the server. The root entry never imports this one, so an app without a
// guide does not load its code.
//
// A guide is app content that holds the Toaster's Island in place of notifications, such as the
// steps of a tour: the app gives data (title, text, buttons) and gets callbacks back; the Toaster
// draws it in its own theme. Notifications wait in the stack while it is there.

export { useIslandGuide } from './guide-react.js';
export type {
  IslandGuideAction,
  IslandGuideActionRole,
  IslandGuideActionVariant,
  IslandGuideContent,
  IslandGuideFrame,
  IslandGuideResult,
  IslandGuideShowOptions,
  UseIslandGuide,
  UseIslandGuideResult,
} from './guide-react.js';
