import type { ComponentType } from 'react';
import { withPageCenter, withSiteTheme } from '../center-examples';
import { BrandForm } from './color-palette/form';
import { OklchPalette } from './color-palette/oklch';
import { TranslucentPalette } from './color-palette/opacity';
import { FromYourBackend } from './notification-center/backend';
import { OwnButton } from './notification-center/button';
import { Connected } from './notification-center/connect';
import { FormInNotification } from './notification-center/form';
import { GroupedForecasts } from './notification-center/groups';
import { KeepAcrossReloads } from './notification-center/keep';
import { CenteredSteps } from './onboarding/centered';
import { Checklist } from './onboarding/checklist';
import { ControlledStep } from './onboarding/controlled';
import { DragTour } from './onboarding/drag';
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

/**
 * The live examples of the docs by name: `<component>/<file>` is the file next to this one that
 * `<Example name="…" />` renders and shows as code. A file without an entry here, or an entry
 * without a file, fails the build and tests/unit/site-docs-examples.test.ts. The notification
 * center's examples run on the page's own controller and center, which a wrapper passes them.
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
  'notification-center/backend': withPageCenter(FromYourBackend),
  'notification-center/button': withSiteTheme(OwnButton),
  'notification-center/connect': withPageCenter(Connected),
  'notification-center/form': withPageCenter(FormInNotification),
  'notification-center/groups': withPageCenter(GroupedForecasts),
  'notification-center/keep': withPageCenter(KeepAcrossReloads),
  'onboarding/centered': CenteredSteps,
  'onboarding/checklist': Checklist,
  'onboarding/controlled': ControlledStep,
  'onboarding/drag': DragTour,
  'onboarding/menu': MenuTour,
  'onboarding/no-overlay': RingTour,
  'onboarding/remind': Remind,
  'onboarding/show-once': ShowOnce,
  'onboarding/waiting': WaitingTour,
};
