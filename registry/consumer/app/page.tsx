import { ColorPaletteDemo } from './color-palette-demo';
import { ColorPickerDemo } from './color-picker-demo';
import { OnboardingDemo } from './onboarding-demo';
import { OnboardingChecklistDemo } from './onboarding-checklist-demo';
import { OnboardingMenuDemo } from './onboarding-menu-demo';
import { OnboardingPagesStart } from './onboarding-pages';
import { RegistryDemo } from './registry-demo';

export default function Page() {
  return <main><h1>Cloudlet registry consumer</h1><p data-testid="ssr">Server rendered without a controller singleton.</p><RegistryDemo /><ColorPickerDemo /><ColorPaletteDemo /><OnboardingDemo /><OnboardingMenuDemo /><OnboardingChecklistDemo /><section><h2>Tour across pages</h2><OnboardingPagesStart /></section></main>;
}
