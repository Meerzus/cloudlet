import type { ComponentType } from 'react';
import { withSiteTheme } from '../center-examples';
import { BrandForm } from './color-palette/form';
import { OklchPalette } from './color-palette/oklch';
import { TranslucentPalette } from './color-palette/opacity';
import { ControlledCenter } from './notification-center/controlled';
import { GroupedJournal } from './notification-center/groups';
import { ReadState } from './notification-center/read';
import { MessageCards } from './notification-center/render';
import { RestInbox } from './notification-center/rest';
import { LiveFeed } from './notification-center/socket';
import { CenteredSteps } from './onboarding/centered';
import { Checklist } from './onboarding/checklist';
import { ControlledStep } from './onboarding/controlled';
import { DragTour } from './onboarding/drag';
import { IslandTour } from './onboarding/island';
import { MenuTour } from './onboarding/menu';
import { RingTour } from './onboarding/no-overlay';
import { Remind } from './onboarding/remind';
import { ShowOnce } from './onboarding/show-once';
import { WaitingTour } from './onboarding/waiting';
import { SavedFormat } from './color-picker/format';
import { SpanishPicker } from './color-picker/labels';
import { HexOnly } from './color-picker/one-format';
import { WithOpacity } from './color-picker/opacity';
import { InlinePanel } from './color-picker/panel';
import { AccentVariable } from './color-picker/swatch';
import { ShortcutHint } from './toaster/hint';

/**
 * The live examples of the docs by name: `<component>/<file>` is the file next to this one that
 * `<Example name="…" />` renders and shows as code. A file without an entry here, or an entry
 * without a file, fails the build and tests/unit/site-docs-examples.test.ts. Each notification
 * center example keeps its own list and renders its own panel; a wrapper passes it the site's theme.
 */
export const EXAMPLES: Readonly<Record<string, ComponentType>> = {
  'color-palette/form': BrandForm,
  'color-palette/oklch': OklchPalette,
  'color-palette/opacity': TranslucentPalette,
  'color-picker/format': SavedFormat,
  'color-picker/labels': SpanishPicker,
  'color-picker/one-format': HexOnly,
  'color-picker/opacity': WithOpacity,
  'color-picker/panel': InlinePanel,
  'color-picker/swatch': AccentVariable,
  'notification-center/controlled': withSiteTheme(ControlledCenter),
  'notification-center/groups': withSiteTheme(GroupedJournal),
  'notification-center/read': withSiteTheme(ReadState),
  'notification-center/render': withSiteTheme(MessageCards),
  'notification-center/rest': withSiteTheme(RestInbox),
  'notification-center/socket': withSiteTheme(LiveFeed),
  'onboarding/centered': CenteredSteps,
  'onboarding/checklist': Checklist,
  'onboarding/controlled': ControlledStep,
  'onboarding/drag': DragTour,
  'onboarding/island': IslandTour,
  'onboarding/menu': MenuTour,
  'onboarding/no-overlay': RingTour,
  'onboarding/remind': Remind,
  'onboarding/show-once': ShowOnce,
  'onboarding/waiting': WaitingTour,
  'toaster/hint': ShortcutHint,
};
