import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAgent, type ActResult } from '@cloudlet/agent';
import { NotificationCenter, createNotificationCenter, useNotificationCenter } from '@cloudlet/toast/center';
import type { NotificationCenterController } from '@cloudlet/toast/center';
import type { ReactNode } from 'react';
import { toasterAgent } from '../../packages/toast/src/agent.js';
import { createCloudlet, type ReactCloudletController } from '../../packages/toast/src/index.js';

// The panel moves focus to its heading when a person or the app opens it; when an agent opens it
// (open, show, or a step that needs a person), focus stays where the person left it.

type Center = NotificationCenterController<ReactNode>;
const controllers: ReactCloudletController[] = [];
const text = (value: string) => ({ kind: 'text' as const, text: value });

function setup() {
  const controller = createCloudlet();
  controllers.push(controller);
  const center = createNotificationCenter(controller);
  const agent = createAgent();
  agent.connect(toasterAgent(controller, { center }));
  center.add({ title: 'Deploy started', description: text('build 483'), group: 'Deploys' });
  center.add({ title: 'Deploy finished', description: text('build 483 is live'), group: 'Deploys' });
  center.add({ title: 'File moved to trash', description: text('report.pdf'), action: { kind: 'command', label: 'Restore', run: () => {} } });
  const ref = (label: string) => agent.snapshot().find((entry) => 'label' in entry && entry.label === label)!.ref;
  const step = async (target: string, action: string) => {
    let result: ActResult | undefined;
    await act(async () => { result = await agent.act({ steps: [{ ref: target, action }] }); });
    return result!;
  };
  return { center, agent, ref, step };
}
function Bell({ center }: { center: Center }) {
  const { triggerProps } = useNotificationCenter(center);
  return <button type="button" {...triggerProps}>Bell</button>;
}
function App({ center }: { center: Center }) {
  return <><button type="button">Elsewhere</button><Bell center={center} /><NotificationCenter center={center} /></>;
}
const elsewhere = () => screen.getByRole('button', { name: 'Elsewhere' });
const panel = () => screen.getByRole('dialog', { name: 'Notifications' });
const heading = () => within(panel()).getByRole('heading', { level: 2, name: 'Notifications' });

beforeEach(() => vi.spyOn(document, 'hasFocus').mockReturnValue(true));
afterEach(() => {
  cleanup();
  controllers.splice(0).forEach((instance) => instance.dispose());
  vi.restoreAllMocks();
});

describe('NotificationCenter opened by an agent', () => {
  it('keeps focus where it was when an agent opens the center, and takes it when the person opens it', async () => {
    const t = setup();
    render(<App center={t.center} />);
    elsewhere().focus();
    expect((await t.step('toaster:center', 'open')).ok).toBe(true);
    expect(panel()).toBeInTheDocument();
    expect(elsewhere()).toHaveFocus();
    expect((await t.step('toaster:center', 'close')).ok).toBe(true);
    expect(t.center.getSnapshot().open).toBe(false);
    expect(elsewhere()).toHaveFocus();

    await userEvent.setup().click(screen.getByRole('button', { name: 'Bell' }));
    expect(heading()).toHaveFocus();
  });

  it('keeps focus when show opens the center on a notification of a group', async () => {
    const t = setup();
    render(<App center={t.center} />);
    elsewhere().focus();
    expect((await t.step(t.ref('Deploy started'), 'show')).ok).toBe(true);
    expect(t.center.getSnapshot().groups.find((group) => group.key === 'Deploys')?.expanded).toBe(true);
    expect(panel()).toBeInTheDocument();
    expect(elsewhere()).toHaveFocus();
  });

  it('keeps focus when a step that needs a person opens the center for them', async () => {
    const t = setup();
    render(<App center={t.center} />);
    elsewhere().focus();
    const pressed = await t.step(t.ref('File moved to trash'), 'press');
    expect(pressed.ok).toBe(false);
    expect(pressed.ok ? '' : pressed.error.message).toMatch(/^Needs a person: /u);
    expect(panel()).toBeInTheDocument();
    expect(elsewhere()).toHaveFocus();

    act(() => { t.center.close(); });
    elsewhere().focus();
    const cleared = await t.step('toaster:center', 'clear');
    expect(cleared.ok ? '' : cleared.error.message).toMatch(/^Needs a person: /u);
    expect(panel()).toBeInTheDocument();
    expect(elsewhere()).toHaveFocus();
  });

  it('still takes focus when the app opens the center', () => {
    const t = setup();
    render(<App center={t.center} />);
    elsewhere().focus();
    act(() => { t.center.open(); });
    expect(heading()).toHaveFocus();
  });
});
