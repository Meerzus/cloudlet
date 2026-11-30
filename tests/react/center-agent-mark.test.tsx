import { act, cleanup, render } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createNotificationCenter, NotificationCenter } from '@cloudlet/toast/center';
import { toasterAgent, type CenterEntry } from '../../packages/toast/src/agent.js';
import { createCloudlet, type ReactCloudletController } from '../../packages/toast/src/index.js';

const controllers: ReactCloudletController[] = [];
afterEach(() => {
  cleanup();
  controllers.splice(0).forEach((instance) => instance.dispose());
  vi.restoreAllMocks();
});

function setup() {
  const instance = createCloudlet();
  controllers.push(instance);
  const center = createNotificationCenter(instance);
  const agent = toasterAgent(instance, { center });
  const mounted = () => (agent.snapshot().find((entry) => entry.component === 'center') as CenterEntry).mounted;
  return { instance, center, agent, mounted };
}

describe('the panel mark of the notification center', () => {
  it('marks a mounted panel under StrictMode and unmarks it when it unmounts', () => {
    const errors = vi.spyOn(console, 'error');
    const t = setup();
    expect(t.mounted()).toBe(false);
    const view = render(<StrictMode><NotificationCenter center={t.center} /></StrictMode>);
    // StrictMode runs the effect twice; the mark still counts one panel.
    expect(t.mounted()).toBe(true);
    // A closed center renders nothing: the mark changes nothing a person sees.
    expect(view.container).toBeEmptyDOMElement();
    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
    view.unmount();
    expect(t.mounted()).toBe(false);
    expect(errors).not.toHaveBeenCalled();
  });

  it('counts two panels: the center stays mounted until the last one leaves', () => {
    const t = setup();
    const first = render(<NotificationCenter center={t.center} />);
    const second = render(<NotificationCenter center={t.center} />);
    expect(t.mounted()).toBe(true);
    first.unmount();
    expect(t.mounted()).toBe(true);
    second.unmount();
    expect(t.mounted()).toBe(false);
  });

  it('publishes the mark as a change, so a listener of the adapter hears it', () => {
    const t = setup();
    const heard = vi.fn();
    const stop = t.agent.subscribe(heard);
    const before = t.agent.snapshot();
    const view = render(<NotificationCenter center={t.center} />);
    expect(heard).toHaveBeenCalledTimes(1);
    expect(t.agent.snapshot()).not.toBe(before);
    act(() => { view.unmount(); });
    expect(heard).toHaveBeenCalledTimes(2);
    stop();
  });
});
