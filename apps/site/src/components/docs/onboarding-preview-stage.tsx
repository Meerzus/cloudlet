'use client';

import { Plus, Search, Settings } from 'lucide-react';
import { useState } from 'react';
import { Segmented } from '@/components/site/segmented';
import { Onboarding, type OnboardingFinish } from '@/components/ui/onboarding/onboarding';
import { tableCode, type CodeTable } from '@/lib/code-table';
import { DOCS_UI } from '@/lib/docs-ui-strings';
import { ADVANCES, OVERLAYS, previewKey, previewSteps, type OnboardingAdvance, type OnboardingOverlay } from '@/lib/onboarding-settings';
import { PreviewShell } from './preview-shell';

const STRINGS = DOCS_UI.onboardingPreview;
const PROJECTS = ['Website redesign', 'Spring launch', 'Mobile app'] as const;

/**
 * The Preview of the onboarding page on the shared shell: a small app whose header the tour walks
 * (its elements carry the ids the steps select, so the code shown is the tour that runs), Start
 * tour, what `onFinish` last said, and the controls of the overlay and of the first step.
 */
export function OnboardingPreviewStage({ codes }: { codes: CodeTable }) {
  const [overlay, setOverlay] = useState<OnboardingOverlay>('dim');
  const [advance, setAdvance] = useState<OnboardingAdvance>('next');
  const [open, setOpen] = useState(false);
  const [finish, setFinish] = useState<OnboardingFinish | null>(null);
  return (
    <PreviewShell
      className="docs-demo-open docs-onboarding-preview"
      stage={
        <>
          <div role="group" aria-label={STRINGS.app} className="docs-tour-app">
            <div className="docs-tour-bar">
              <span className="docs-tour-logo" aria-hidden="true" />
              <label id="tour-search" className="docs-tour-search">
                <Search className="size-3.5 shrink-0" aria-hidden="true" />
                <input type="search" placeholder={STRINGS.search} aria-label={STRINGS.search} />
              </label>
              <button id="tour-new-project" type="button" className="docs-tour-primary">
                <Plus className="size-3.5" aria-hidden="true" />
                <span>{STRINGS.newProject}</span>
              </button>
              <button id="tour-settings" type="button" className="docs-tour-icon" aria-label={STRINGS.appSettings}>
                <Settings className="size-4" aria-hidden="true" />
              </button>
            </div>
            <ul className="docs-tour-list">
              {PROJECTS.map((project) => (
                <li key={project}>
                  <span className="docs-tour-dot" aria-hidden="true" />
                  {project}
                </li>
              ))}
            </ul>
          </div>
          <button type="button" className="docs-demo-trigger" onClick={() => setOpen(true)}>
            {STRINGS.start}
          </button>
          {/* Not a live region: the tour announces its own steps. */}
          <output className="docs-preview-value" aria-label={STRINGS.finish} aria-live="off">
            {finish ? `onFinish({ reason: "${finish.reason}", step: "${finish.step}" })` : ' '}
          </output>
          <Onboarding steps={previewSteps(advance)} open={open} onOpenChange={setOpen} onFinish={setFinish} overlay={overlay} />
        </>
      }
      settings={STRINGS.settings}
      controls={
        <>
          <Segmented legend={STRINGS.overlay} options={OVERLAYS} value={overlay} onChange={setOverlay} />
          <Segmented legend={STRINGS.advance} options={ADVANCES} value={advance} onChange={setAdvance} />
        </>
      }
      codeTitle={STRINGS.codeTitle}
      code={tableCode(codes, previewKey({ overlay, advance }))}
    />
  );
}
