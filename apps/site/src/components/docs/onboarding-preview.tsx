import { codeTable } from '@/lib/code-tokens';
import { onboardingCodes } from '@/lib/onboarding-settings';
import { OnboardingPreviewStage } from './onboarding-preview-stage';

/** `<OnboardingPreview />` in a page: the server half, every code the controls can make coloured at build time. */
export async function OnboardingPreview() {
  return <OnboardingPreviewStage codes={await codeTable(onboardingCodes())} />;
}
