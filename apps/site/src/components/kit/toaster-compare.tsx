'use client';

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { ScreenSkeleton } from '@/components/frame/frame-skeleton';
import { DeviceShell } from '@/components/hero/device-shell';
import { useMotion } from '@/components/site/motion';
import { useTheme } from '@/components/site/theme';
import {
  COMPARE_FIRST_STEP,
  COMPARE_SIDES,
  COMPARE_STEPS,
  browserClock,
  fitPhones,
  playStep,
  type CompareEvent,
  type CompareStepId,
  type CompareTarget,
  type PhoneFit,
} from '@/lib/compare-scene';
import {
  createFrameLink,
  frameUrl,
  isTrustedMessage,
  parseFrameMessage,
  postToFrame,
  type ParentMessage,
} from '@/lib/frame-protocol';
import { switchedStill, watchStill } from '@/lib/reduced-motion';
import { PRESS_STYLE } from './kit-press';
import { PlainStack, usePlainStack } from './plain-stack';

/** Below this the phones stand one above the other, each showing its lower part. */
const STACKED_QUERY = '(width < 40rem)';
/** Side by side, the phones take at most this share of the window's height. */
const HEIGHT_SHARE = 0.72;
const HEIGHT_LIMIT = 760;
/** The frame (and its JavaScript) loads when the scene is this close to the screen. */
const NEAR = '10% 0px';
/** Share of the phones on screen before the scene plays its first step by itself. */
const FIRST_VISIBLE = 0.6;
/**
 * Where the first-view observer reports: every 5 %, and exactly at the share of the phones that fills 60 % of the
 * screen when they are taller than it (`height` and `screen` in px), so a screen too short for the next 5 % step
 * still sees it. Measured again whenever the phones are fitted anew.
 */
export function firstViewThresholds(height: number, screen: number): number[] {
  const steps = Array.from({ length: 21 }, (_, index) => index / 20);
  const fill = height > 0 && screen > 0 ? (FIRST_VISIBLE * screen) / height : FIRST_VISIBLE;
  return fill < FIRST_VISIBLE ? [...steps, fill].sort((a, b) => a - b) : steps;
}

/**
 * A vertical wheel the screen forwarded: replayed as a wheel on the page, so Lenis smooths it like a
 * wheel anywhere else; without Lenis (touch, reduced motion) the page scrolls natively.
 */
function scrollPage(wheel: { deltaX: number; deltaY: number; deltaMode: number }, lenis: unknown) {
  if (lenis) {
    window.dispatchEvent(new WheelEvent('wheel', { ...wheel, cancelable: true }));
    return;
  }
  const unit = wheel.deltaMode === 1 ? 16 : wheel.deltaMode === 2 ? window.innerHeight : 1;
  window.scrollBy({ top: wheel.deltaY * unit, left: 0, behavior: 'instant' });
}

function toFrame(event: CompareEvent): ParentMessage {
  switch (event.type) {
    case 'show':
      return { type: 'toast-show', id: event.id, toast: event.toast };
    case 'update':
      return { type: 'toast-update', id: event.id, toast: event.toast };
    case 'dismiss':
      return { type: 'toast-dismiss', id: event.id };
  }
}

/**
 * Two identical phones: a plain stack of toasts on the left, the real Toaster on the right (the
 * `/toaster/frame` screen in an iframe, its own document, so its fixed host measures a real
 * viewport), and one row of buttons that sends every press to both at the same moment. The frame
 * loads as the scene approaches; nothing runs until a press, except one step the first time the
 * phones are on screen.
 */
export function ToasterCompare() {
  const { resolved } = useTheme();
  const { lenis } = useMotion();
  const plain = usePlainStack();

  const phones = useRef<HTMLDivElement>(null);
  const iframe = useRef<HTMLIFrameElement>(null);
  const [src, setSrc] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [fit, setFit] = useState<(PhoneFit & { stacked: boolean }) | null>(null);

  const link = useMemo(() => (typeof window === 'undefined' ? null : createFrameLink(window.location.origin)), []);
  const ready = useRef(false);
  /** Steps asked for before the real Toaster reported in, in the order they came; `first` marks the first-view step. */
  const pending = useRef<{ id: CompareStepId; first: boolean }[]>([]);
  /** The visitor has pressed a button: the first-view step no longer plays by itself. */
  const pressed = useRef(false);
  const runs = useRef(0);
  const cancels = useRef<(() => void)[]>([]);
  const state = useRef({ resolved, lenis });
  useEffect(() => {
    state.current = { resolved, lenis };
  });

  const frameTarget = useMemo<CompareTarget>(() => ({ apply: (event) => link?.send(toFrame(event)) }), [link]);

  /** One step: both sides at once, and only once the real Toaster is there to receive it; until then every press waits its turn. */
  const play = useCallback(
    (id: CompareStepId, first = false) => {
      const step = COMPARE_STEPS.find((candidate) => candidate.id === id);
      if (!step) return;
      if (!ready.current) {
        pending.current.push({ id, first });
        return;
      }
      runs.current += 1;
      cancels.current.push(playStep(step, `r${runs.current}`, [plain.target, frameTarget], browserClock));
    },
    [plain.target, frameTarget],
  );
  const press = useCallback(
    (id: CompareStepId) => {
      pressed.current = true;
      // A press replaces the first-view step if that is still waiting for the frame; earlier presses keep their turn.
      pending.current = pending.current.filter((entry) => !entry.first);
      play(id);
    },
    [play],
  );

  useEffect(
    () => () => {
      for (const cancel of cancels.current) cancel();
    },
    [],
  );

  // Fit the phones to the column and the window; resizes only, never per frame.
  useLayoutEffect(() => {
    const element = phones.current;
    if (!element) return;
    const stacked = window.matchMedia(STACKED_QUERY);
    const measure = () => {
      const maxHeight = Math.min(window.innerHeight * HEIGHT_SHARE, HEIGHT_LIMIT);
      const next = fitPhones({ width: element.clientWidth, maxHeight, stacked: stacked.matches });
      setFit((current) =>
        current && current.scale === next.scale && current.shown === next.shown && current.stacked === stacked.matches
          ? current
          : { ...next, stacked: stacked.matches },
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    window.addEventListener('resize', measure);
    stacked.addEventListener('change', measure);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', measure);
      stacked.removeEventListener('change', measure);
    };
  }, []);

  // The frame loads as the scene comes near, with the page's theme of that moment; later themes are messages.
  useEffect(() => {
    const element = phones.current;
    if (!element) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry?.isIntersecting) return;
        observer.disconnect();
        setSrc(frameUrl('phone', state.current.resolved));
      },
      { rootMargin: NEAR },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // The first time the phones are on screen (and the tab is in front), one step plays by itself; a new fit or a
  // resized window (its height alone moves the share that fills the screen) watches again at its own thresholds.
  const firstSeen = useRef(false);
  useEffect(() => {
    const element = phones.current;
    if (!element || firstSeen.current) return;
    let observer: IntersectionObserver | null = null;
    const watch = () => {
      observer?.disconnect();
      if (firstSeen.current) return;
      const current = new IntersectionObserver(
        ([entry]) => {
          // A replaced observer may still deliver an entry queued before its disconnect: only the current one counts, once.
          if (firstSeen.current || observer !== current) return;
          // The first callback reports any overlap at all: the step waits for the share (of the phones, or of
          // the screen when the stacked phones are taller than it can ever show), and gives way to a press.
          if (!entry?.isIntersecting || document.visibilityState !== 'visible') return;
          const screen = entry.rootBounds?.height ?? window.innerHeight;
          // Half a pixel of slack: the report at the exact threshold may land a fraction short of it.
          if (entry.intersectionRatio < FIRST_VISIBLE && entry.intersectionRect.height < FIRST_VISIBLE * screen - 0.5) return;
          current.disconnect();
          firstSeen.current = true;
          window.removeEventListener('resize', watch);
          if (!pressed.current) play(COMPARE_FIRST_STEP, true);
        },
        { threshold: firstViewThresholds(element.getBoundingClientRect().height, window.innerHeight) },
      );
      current.observe(element);
      observer = current;
    };
    watch();
    window.addEventListener('resize', watch);
    return () => {
      observer?.disconnect();
      // A new fit runs this effect again: what this run's observer may still deliver no longer counts.
      observer = null;
      window.removeEventListener('resize', watch);
    };
  }, [play, fit]);

  // Replies from the frame: only our origin and only from the iframe we created.
  useEffect(() => {
    if (!link) return;
    const origin = window.location.origin;
    const onMessage = (event: MessageEvent) => {
      const source = iframe.current?.contentWindow ?? null;
      if (!isTrustedMessage(event, source, origin) || !source) return;
      const message = parseFrameMessage(event.data);
      if (message?.type === 'ready') {
        postToFrame(source, { type: 'set-theme', theme: state.current.resolved }, origin);
        postToFrame(source, { type: 'set-reduced-motion', reduced: switchedStill() }, origin);
        link.connect(source);
        ready.current = true;
        const waiting = pending.current;
        pending.current = [];
        for (const { id } of waiting) play(id);
      }
      if (message?.type === 'wheel') scrollPage(message, state.current.lenis);
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [link, play]);

  useEffect(() => {
    link?.send({ type: 'set-theme', theme: resolved });
  }, [link, resolved]);

  // The page's own switch only (the frame reads the system preference itself). Before \`ready\` nothing
  // is queued: the frame gets the switch's value of that moment when it reports in.
  useEffect(() => {
    if (!link) return;
    let last = switchedStill();
    return watchStill(() => {
      const reduced = switchedStill();
      if (reduced === last) return;
      last = reduced;
      if (link.connected) link.send({ type: 'set-reduced-motion', reduced });
    });
  }, [link]);

  const style = fit ? ({ '--kt-scale': fit.scale, '--kt-shown': fit.shown } as CSSProperties) : undefined;

  return (
    <div className="kt-compare" style={PRESS_STYLE}>
      <div role="group" aria-label="Send to both phones" className="kt-controls">
        {COMPARE_STEPS.map((step) => (
          <button key={step.id} type="button" className="kt-control kit-press" onClick={() => press(step.id)}>
            {step.label}
          </button>
        ))}
      </div>
      <div
        ref={phones}
        className="kt-phones"
        style={style}
        data-fit={fit ? '' : undefined}
        data-stacked={fit?.stacked ? '' : undefined}
      >
        <figure className="kt-side">
          <figcaption className="kt-caption">
            <span className="kt-caption-label">{COMPARE_SIDES.plain.label}</span>
            <span className="kt-caption-note">{COMPARE_SIDES.plain.note}</span>
          </figcaption>
          <div className="kt-slot">
            <div className="kt-device">
              <DeviceShell shell="phone" finish={resolved}>
                <ScreenSkeleton kind="mobile" />
                <PlainStack items={plain.items} />
              </DeviceShell>
            </div>
          </div>
          <p role="status" className="sr-only">
            {plain.said ? `${COMPARE_SIDES.plain.label}: ${plain.said}` : ''}
          </p>
        </figure>
        <figure className="kt-side" data-side="toaster">
          <figcaption className="kt-caption">
            <span className="kt-caption-label">{COMPARE_SIDES.toaster.label}</span>
            <span className="kt-caption-note">{COMPARE_SIDES.toaster.note}</span>
          </figcaption>
          <div className="kt-slot">
            <div className="kt-device">
              <DeviceShell shell="phone" finish={resolved}>
                <ScreenSkeleton kind="mobile" />
                {src ? (
                  <iframe
                    ref={iframe}
                    src={src}
                    title="Toaster, live on a phone"
                    className="kt-frame"
                    data-visible={loaded ? '' : undefined}
                    onLoad={() => setLoaded(true)}
                    width={402}
                    height={874}
                  />
                ) : null}
              </DeviceShell>
            </div>
          </div>
        </figure>
      </div>
    </div>
  );
}
