/**
 * The onboarding tour's Preview: the steps it walks through the small app on its stage, the controls
 * of its props and the code they make. The stage's elements carry the ids the steps select, so the
 * code shown is the tour that runs.
 */

export type OnboardingOverlay = 'dim' | 'none';
export type OnboardingAdvance = 'next' | 'click';

export const OVERLAYS: readonly { value: OnboardingOverlay; label: string }[] = [
  { value: 'dim', label: 'Dim' },
  { value: 'none', label: 'None' },
];
export const ADVANCES: readonly { value: OnboardingAdvance; label: string }[] = [
  { value: 'next', label: 'Next' },
  { value: 'click', label: 'Press target' },
];

/** The Preview's steps: three on the app's header, the last without a target. */
export const PREVIEW_STEPS = [
  { id: 'new-project', target: '#tour-new-project', title: 'Create a project', body: 'Every project starts here.' },
  { id: 'search', target: '#tour-search', title: 'Find anything', body: 'Search projects, people and settings.' },
  { id: 'settings', target: '#tour-settings', title: 'Make it yours', body: 'Theme, notifications and your team.' },
  { id: 'done', title: 'All set', body: 'Start the tour again any time.' },
] as const;

export interface OnboardingPreviewSettings {
  readonly overlay: OnboardingOverlay;
  readonly advance: OnboardingAdvance;
}

export const previewKey = ({ overlay, advance }: OnboardingPreviewSettings) => `${overlay}-${advance}`;

const quoted = (value: string) => JSON.stringify(value);

/** The steps of the Preview as the props take them; `click` makes the first step wait for a press on its target. */
export function previewSteps(advance: OnboardingAdvance) {
  return PREVIEW_STEPS.map((step, index) => (index === 0 && advance === 'click' ? { ...step, advanceOn: 'click' as const } : step));
}

/** The code of one combination of the controls; a prop at its default is left out. */
export function onboardingCode(settings: OnboardingPreviewSettings): string {
  const steps = previewSteps(settings.advance).map((step) => {
    const fields = [`id: ${quoted(step.id)}`];
    if ('target' in step) fields.push(`target: ${quoted(step.target)}`);
    fields.push(`title: ${quoted(step.title)}`, `body: ${quoted(step.body)}`);
    if ('advanceOn' in step) fields.push(`advanceOn: ${quoted(step.advanceOn)}`);
    return `  { ${fields.join(', ')} },`;
  });
  const overlay = settings.overlay === 'dim' ? '' : ` overlay=${quoted(settings.overlay)}`;
  return [
    '"use client";',
    '',
    'import { useState } from "react";',
    'import { Onboarding, type OnboardingStep } from "@/components/ui/onboarding/onboarding";',
    '',
    'const steps: OnboardingStep[] = [',
    ...steps,
    '];',
    '',
    'export function ProductTour() {',
    '  const [open, setOpen] = useState(false);',
    '  return (',
    '    <>',
    '      <button type="button" onClick={() => setOpen(true)}>Start tour</button>',
    `      <Onboarding steps={steps} open={open} onOpenChange={setOpen}${overlay} />`,
    '    </>',
    '  );',
    '}',
  ].join('\n');
}

/** Every code the controls can make, by `previewKey`. */
export function onboardingCodes(): Record<string, string> {
  const codes: Record<string, string> = {};
  for (const { value: overlay } of OVERLAYS) for (const { value: advance } of ADVANCES) codes[previewKey({ overlay, advance })] = onboardingCode({ overlay, advance });
  return codes;
}

/** The Preview in the Markdown for agents: where it lives, a code it makes and what the controls set. */
export function onboardingPreviewMarkdown(url: string): string {
  return [
    `Live preview at ${url}: a small app (a header with New project, a search field and Settings) and a Start tour button; the tour walks its header in three steps and ends on a step without a target, in the centre. Controls set the overlay and how the first step goes on. The code they make:`,
    `\`\`\`tsx\n${onboardingCode({ overlay: 'none', advance: 'click' })}\n\`\`\``,
    [
      '- `overlay`: `dim` (the default) darkens the page around the cutout; `none` leaves it bright and pressable, with a ring on the target.',
      '- First step: Next (the default) or `advanceOn: "click"`, where the pill has no Next and a press on New project goes on.',
    ].join('\n'),
    'With every default the tour is `<Onboarding steps={steps} open={open} onOpenChange={setOpen} />`.',
  ].join('\n\n');
}
