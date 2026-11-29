'use client';

import { createContext, useContext, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { Onboarding, type OnboardingFinish, type OnboardingStep } from '@/components/ui/onboarding/onboarding';

/**
 * A tour across pages: mounted in the root layout above the routes, so its state lives through a change
 * of page. The steps change the page themselves with the app's router in before; the component knows
 * nothing about routes.
 */
const StartContext = createContext<(() => void) | null>(null);

export function OnboardingPages({ children }: { children: ReactNode }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [finish, setFinish] = useState<OnboardingFinish | null>(null);
  const steps: readonly OnboardingStep[] = [
    {
      id: 'home', target: '[data-tour="pages-start"]', title: 'A tour across pages', body: 'The next step is on another page.',
      before: () => { if (window.location.pathname !== '/') router.push('/'); },
    },
    {
      id: 'report', target: '[data-tour="pages-report"]', title: 'Your report', body: 'The tour went on here after the page changed.',
      before: () => { if (window.location.pathname !== '/onboarding-pages') router.push('/onboarding-pages'); },
    },
    { id: 'export', target: '[data-tour="pages-export"]', title: 'Export it', body: 'Still on the same page.' },
  ];
  return <StartContext.Provider value={() => setOpen(true)}>
    {children}
    <output data-registry-onboarding-pages hidden>{finish ? `${finish.reason} ${finish.step}` : 'not finished'}</output>
    <Onboarding steps={steps} open={open} onOpenChange={setOpen} onFinish={setFinish} />
  </StartContext.Provider>;
}

export function OnboardingPagesStart() {
  const start = useContext(StartContext);
  return <button type="button" data-tour="pages-start" disabled={!start} onClick={() => start?.()}>Start pages tour</button>;
}
