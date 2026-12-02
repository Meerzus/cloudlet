import { useEffect, useRef, useState } from 'react';
import { Toaster, useCloudlet } from '@cloudlet/toast';
import type { ToasterProps } from '@cloudlet/toast';
import { useIslandGuide } from '@cloudlet/toast/guide';
import type { IslandGuideContent, IslandGuideFrame } from '@cloudlet/toast/guide';
import { nonce, pick, positions } from './fixture-kit.js';

const steps = [
  { title: 'Create a project', body: 'Projects keep your files, people and history together.' },
  { title: 'Invite a teammate', body: 'Share the project by email. Everyone you invite can comment and edit; you can change that later in Settings.' },
  { title: 'Ship it', body: 'Publish when you are ready.' },
] as const;

export interface GuideFixtureApi {
  /** Shows step `n` (0-based) as a tour would: Skip · Back · Next, or Done on the last. Focus stays where it is. */
  step: (n: number) => void;
  /** Starts the tour as a person's press would: step 1 with focus in the guide (`show(…, { focus: true })`). */
  start: () => void;
  /** The tour's last word: one title, no buttons (compact). */
  final: () => void;
  pending: (waiting: boolean) => void;
  notify: () => void;
  hide: () => void;
  position: (position: NonNullable<ToasterProps['position']>) => void;
  reduced: (reduced: boolean) => void;
  /** Live frames from `subscribeFrame`, with the time each arrived. */
  frames: () => readonly { t: number; frame: IslandGuideFrame | null }[];
  clearFrames: () => void;
  /** The hook's resting frame and whether it holds the Island. */
  state: () => { active: boolean; frame: IslandGuideFrame | null };
}

declare global {
  interface Window { guideFixture?: GuideFixtureApi; }
}

/**
 * `?fixture=guide`: the Island guide (`@cloudlet/toast/guide`) in the real Toaster — steps shown
 * quickly one after another, a compact last word, a waiting step, notifications arriving meanwhile, a
 * new `position` and reduced motion. A thin outline follows `subscribeFrame`, so the live frame can
 * be compared with the drawn shape. `&reduced=1`, `&position=…`, `&timeScale=…`.
 */
export function GuideFixture() {
  const params = new URLSearchParams(location.search);
  const controller = useCloudlet();
  const guide = useIslandGuide();
  const [position, setPosition] = useState<NonNullable<ToasterProps['position']>>(pick(params.get('position'), positions, 'top-center'));
  const [reduced, setReduced] = useState(params.get('reduced') === '1');
  const timeScale = Number(params.get('timeScale') ?? '1') || 1;
  const [current, setCurrent] = useState<number | 'final' | null>(null);
  const [waiting, setWaiting] = useState(false);
  const probe = useRef<HTMLDivElement>(null);
  const frames = useRef<{ t: number; frame: IslandGuideFrame | null }[]>([]);
  const notices = useRef(0);
  /** The next show asks for focus: the tour was started by a press. */
  const focusNext = useRef(false);
  const latest = useRef(guide);
  latest.current = guide;

  const content = (index: number | 'final', pending: boolean): IslandGuideContent => index === 'final'
    ? { title: "You're all set", actions: [], label: 'Lab tour' }
    : {
        ...steps[index]!, counter: `${index + 1}/${steps.length}`, pending, label: 'Lab tour',
        actions: [
          { id: 'skip', label: 'Skip', variant: 'quiet' },
          { id: 'back', label: 'Back', disabled: index === 0, role: 'back' },
          { id: 'next', label: index === steps.length - 1 ? 'Done' : 'Next', variant: 'primary', role: 'next' },
        ],
        onAction: id => {
          if (id === 'skip') { setCurrent(null); return; }
          if (id === 'back') setCurrent(Math.max(0, index - 1));
          else setCurrent(index === steps.length - 1 ? 'final' : index + 1);
        },
        onDismiss: () => setCurrent(null),
      };

  // The guide follows the state: a show per change, hide when it ends; the last word folds after 1.3 s.
  useEffect(() => {
    if (current === null) { guide.hide(); return; }
    guide.show(content(current, waiting), { focus: focusNext.current });
    focusNext.current = false;
    if (current !== 'final') return;
    const timer = setTimeout(() => setCurrent(null), reduced ? 600 : 1300);
    return () => clearTimeout(timer);
  }, [current, waiting]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => guide.subscribeFrame(frame => {
    frames.current.push({ t: performance.now(), frame });
    const node = probe.current;
    if (!node) return;
    node.hidden = !frame;
    if (frame) {
      node.style.transform = `translate(${frame.x}px, ${frame.y}px)`;
      node.style.width = `${frame.width}px`;
      node.style.height = `${frame.height}px`;
    }
  }), [guide.subscribeFrame]); // eslint-disable-line react-hooks/exhaustive-deps

  const start = () => {
    focusNext.current = true;
    setCurrent(0);
  };

  const notify = () => {
    notices.current += 1;
    controller.show({ title: `Notification ${notices.current}`, duration: null, attention: 'open' });
  };

  useEffect(() => {
    window.guideFixture = {
      step: n => setCurrent(n),
      start,
      final: () => setCurrent('final'),
      pending: setWaiting,
      notify,
      hide: () => setCurrent(null),
      position: setPosition,
      reduced: setReduced,
      frames: () => frames.current,
      clearFrames: () => { frames.current = []; },
      state: () => ({ active: latest.current.active, frame: latest.current.frame }),
    };
    return () => { delete window.guideFixture; };
  }); // eslint-disable-line react-hooks/exhaustive-deps

  return <main>
    <p className="eyebrow">Laboratory · fixture</p>
    <h1>Island guide</h1>
    <p className="note">Steps morph the Island; quick presses continue the motion from where it is. With notifications in the
      stack the pill opens into the guide and the guide folds back into it.</p>
    <section className="controls" aria-label="Guide">
      <button type="button" onClick={start}>Start tour</button>
      {steps.map((_, index) => <button key={index} type="button" onClick={() => setCurrent(index)}>Show step {index + 1}</button>)}
      <button type="button" onClick={() => setCurrent('final')}>You’re all set</button>
      <button type="button" aria-pressed={waiting} onClick={() => setWaiting(value => !value)}>Pending</button>
      <button type="button" onClick={notify}>Send a notification</button>
      <button type="button" onClick={() => setCurrent(null)}>Hide</button>
    </section>
    <section className="controls" aria-label="Environment">
      {/* Buttons, not a <select>: WebKit's menu list breaks the laboratory's `style-src-attr 'none'`. */}
      {positions.map(value => <button key={value} type="button" aria-pressed={position === value} onClick={() => setPosition(value)}>{value}</button>)}
      <button type="button" aria-pressed={reduced} onClick={() => setReduced(value => !value)}>Reduced motion</button>
    </section>
    <output>{guide.active ? `Holding the Island · resting frame ${guide.frame ? `${Math.round(guide.frame.width)}×${Math.round(guide.frame.height)}` : 'none'}` : 'The Island is free'}</output>
    <div ref={probe} className="guide-frame-probe" aria-hidden="true" hidden />
    <Toaster position={position} reducedMotion={reduced} motion={{ timeScale }} {...(nonce() ? { nonce: nonce()! } : {})} />
  </main>;
}
