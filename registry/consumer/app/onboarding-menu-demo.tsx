'use client';

import { useRef, useState } from 'react';
import { Onboarding, type OnboardingFinish, type OnboardingStep } from '@/components/ui/onboarding/onboarding';

// A step that goes on by a press (`advanceOn: 'click'`) on a button whose own handler toggles a menu,
// and a next step whose `before` opens that menu. A browser runs microtasks, and so renders React,
// between the listeners of a real press: a tour that moved on inside its own listener would open the
// menu in `before` and let the button's handler close it again right after.
export function OnboardingMenuDemo() {
  const [open, setOpen] = useState(false);
  const [menu, setMenu] = useState(false);
  const [finish, setFinish] = useState<OnboardingFinish | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const exportItem = useRef<HTMLButtonElement>(null);
  const steps: OnboardingStep[] = [
    { id: 'file', target: trigger, title: 'The File menu', body: 'Press File to open it.', advanceOn: 'click', before: () => setMenu(false) },
    { id: 'export', target: exportItem, title: 'Export', body: 'Saves the project as a file.', placement: 'right', before: () => setMenu(true) },
  ];
  const close = (next: boolean) => {
    setOpen(next);
    if (!next) setMenu(false);
  };
  return <section>
    <h2>Installed onboarding: a step that goes on by a press</h2>
    <div style={{ position: 'relative', display: 'inline-block' }}>
      <button ref={trigger} type="button" aria-expanded={menu} aria-haspopup="menu" onClick={() => setMenu((value) => !value)}>File</button>
      {menu ? <div role="menu" aria-label="File" style={{ position: 'absolute', left: 0, top: '100%', display: 'grid', width: 140, padding: 4, border: '1px solid', background: 'Canvas' }}>
        <button type="button" role="menuitem" onClick={() => setMenu(false)}>New</button>
        <button ref={exportItem} type="button" role="menuitem" data-tour="menu-export" onClick={() => setMenu(false)}>Export</button>
        <button type="button" role="menuitem" onClick={() => setMenu(false)}>Close</button>
      </div> : null}
    </div>
    <div style={{ marginBlockStart: 144 }}>
      <button type="button" onClick={() => setOpen(true)}>Start menu tour</button>
      <output data-registry-onboarding-menu>{finish ? `${finish.reason} ${finish.step}` : 'not finished'}</output>
    </div>
    <Onboarding steps={steps} open={open} onOpenChange={close} onFinish={setFinish} />
  </section>;
}
