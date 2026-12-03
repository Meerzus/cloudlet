'use client';

import { useEffect, useState } from 'react';
import { createCloudlet, useOptionalCloudlet, type ReactCloudletController } from '@cloudlet/toast';
import { Toaster } from '@/components/ui/toaster';
import { OnboardingIsland, type OnboardingFinish, type OnboardingStep } from '@/components/ui/onboarding-island/onboarding-island';

const STEPS: readonly OnboardingStep[] = [
  { id: 'start', target: '[data-island-tour="start"]', title: 'Start here', body: 'This button opens the tour in the Island.' },
  { id: 'notes', target: '[data-island-tour="notes"]', title: 'Your notes', body: 'The page stays bright and pressable.' },
  { id: 'done', title: 'All set', body: 'A step without a target has no ring.' },
];

/** The tour and the page under it: OnboardingIsland takes the controller of the Toaster around it. */
function Tour() {
  const controller = useOptionalCloudlet();
  const [open, setOpen] = useState(false);
  const [finish, setFinish] = useState<OnboardingFinish | null>(null);
  return <>
    <button type="button" data-island-tour="start" disabled={!controller} onClick={() => setOpen(true)}>Start Island tour</button>
    <p data-island-tour="notes" style={{ display: 'inline-block', marginInlineStart: 48, padding: 12, border: '1px solid' }}>Notes</p>
    {/* Lives longer than the tour: it waits while the tour holds the Island and shows after it. */}
    <button type="button" disabled={!controller} onClick={() => { controller?.show({ title: 'Sent during the tour', duration: null }); }}>Send a notification</button>
    <output data-registry-onboarding-island>{finish ? `${finish.reason} ${finish.step}` : 'not finished'}</output>
    <OnboardingIsland steps={STEPS} open={open} onOpenChange={setOpen} onFinish={setFinish} labels={{ tour: 'Island tour' }} />
  </>;
}

export function OnboardingIslandDemo() {
  const [controller, setController] = useState<ReactCloudletController | null>(null);
  useEffect(() => {
    const owner = createCloudlet({ autoDismiss: false });
    setController(owner);
    return () => { owner.dispose(); };
  }, []);
  return <Toaster controller={controller} theme="light"><Tour /></Toaster>;
}
