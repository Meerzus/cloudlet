'use client';

import { useState } from 'react';
import { Onboarding, type OnboardingFinish, type OnboardingStep } from '@/components/ui/onboarding/onboarding';

const STEPS: readonly OnboardingStep[] = [
  { id: 'start', target: '[data-tour="start"]', title: 'Start here', body: 'This button opens the tour.' },
  { id: 'notes', target: '[data-tour="notes"]', title: 'Your notes', body: 'Everything you write lands in this box.' },
  { id: 'done', title: 'All set', body: 'A step without a target stands in the centre.' },
];

export function OnboardingDemo() {
  const [open, setOpen] = useState(false);
  const [finish, setFinish] = useState<OnboardingFinish | null>(null);
  return <section>
    <h2>Installed onboarding</h2>
    <button type="button" data-tour="start" onClick={() => setOpen(true)}>Start tour</button>
    <p data-tour="notes" style={{ display: 'inline-block', marginInlineStart: 48, padding: 12, border: '1px solid' }}>Notes</p>
    <output data-registry-onboarding>{finish ? `${finish.reason} ${finish.step}` : 'not finished'}</output>
    <Onboarding steps={STEPS} open={open} onOpenChange={setOpen} onFinish={setFinish} />
  </section>;
}
