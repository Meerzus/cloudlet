'use client';

import { useEffect, useState } from 'react';
import { createAgent, type Agent } from '@cloudlet/agent';
import { ColorPicker } from '@/components/ui/color-picker/color-picker';
import { useColorPickerAgent } from '@/components/ui/color-picker/color-picker-agent';
import { ColorPalette } from '@/components/ui/color-palette/color-palette';
import { useColorPaletteAgent } from '@/components/ui/color-palette/color-palette-agent';
import { Onboarding, type OnboardingStep } from '@/components/ui/onboarding/onboarding';
import { useOnboardingAgent } from '@/components/ui/onboarding/onboarding-agent';
import { OnboardingChecklist } from '@/components/ui/onboarding/checklist';
import { useOnboardingChecklistAgent } from '@/components/ui/onboarding/checklist-agent';

const TOUR: readonly OnboardingStep[] = [
  { id: 'colors', target: '[data-bridge-tour="colors"]', title: 'Your colors', body: 'The accent and the palette live here.' },
  { id: 'finish', title: 'That is all' },
];

const TASKS: readonly OnboardingStep[] = [
  { id: 'colors', target: '[data-bridge-tour="colors"]', task: 'Pick your colors', title: 'Your colors' },
  { id: 'read', title: 'Read the basics', body: 'Done marks it.' },
];

declare global { interface Window { cloudletAgent?: Agent } }

// The installed adapters connect the installed picker, palette, tour and checklist to the bridge from its own archive;
// the page hands the agent to the test through window, as an app would hand it to a model.
export function BridgeDemo() {
  const [agent] = useState(createAgent);
  const [color, setColor] = useState('#245cdb');
  const [colors, setColors] = useState(['#ff6a3d', '#2f8f9d']);
  const picker = useColorPickerAgent(agent, { color, onChange: setColor, labels: { open: 'Bridge accent', panel: 'Bridge accent picker' } }, { name: 'accent', label: 'Accent color' });
  const palette = useColorPaletteAgent(agent, { colors, onChange: setColors, labels: { group: 'Bridge palette' } }, { name: 'palette' });
  const [tourOpen, setTourOpen] = useState(false);
  const tour = useOnboardingAgent(agent, { steps: TOUR, open: tourOpen, onOpenChange: setTourOpen }, { label: 'Bridge tour' });
  const checklist = useOnboardingChecklistAgent(agent, { steps: TASKS, defaultOpen: true, storageKey: 'bridge-checklist' }, { label: 'Bridge checklist' });
  useEffect(() => {
    window.cloudletAgent = agent;
    return () => { delete window.cloudletAgent; };
  }, [agent]);
  return <section data-bridge-tour="colors">
    <div><ColorPicker {...picker} /> <output data-bridge-color>{color}</output></div>
    <ColorPalette {...palette} />
    <output data-bridge-palette>{colors.join(' ')}</output>
    <output data-bridge-tour-open>{String(tourOpen)}</output>
    <Onboarding {...tour} />
    <OnboardingChecklist {...checklist} />
  </section>;
}
