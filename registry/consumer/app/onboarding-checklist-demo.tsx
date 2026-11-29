'use client';

import { useState } from 'react';
import { OnboardingChecklist } from '@/components/ui/onboarding/checklist';
import type { OnboardingStep } from '@/components/ui/onboarding/onboarding';

const TASKS: readonly OnboardingStep[] = [
  { id: 'create', target: '[data-checklist="create"]', task: 'Create a project', title: 'Create a project', body: 'Press the button to make your first project.' },
  { id: 'read', task: 'Read the basics', title: 'The basics', body: 'A task without a target stands in the centre; Done marks it.' },
];

// The installed checklist: a task with a target, a task without one, progress under its own storageKey.
export function OnboardingChecklistDemo() {
  const [projects, setProjects] = useState(0);
  return <section>
    <h2>Installed checklist</h2>
    <button type="button" data-checklist="create" onClick={() => setProjects((count) => count + 1)}>Create project</button>
    <output data-registry-checklist-projects>{projects}</output>
    <OnboardingChecklist steps={TASKS} defaultOpen storageKey="registry-checklist" />
  </section>;
}
