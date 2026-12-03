import { OnboardingIslandDemo } from './onboarding-island-demo';

export const metadata = { title: 'Cloudlet registry onboarding in the Island', robots: { index: false, follow: false } };

// A page of its own: one Toaster per controller, and the home page's Toaster stays alone there.
export default function Page() {
  return <main><h1>Installed onboarding in the Island</h1><OnboardingIslandDemo /></main>;
}
