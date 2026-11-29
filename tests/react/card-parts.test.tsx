import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createCloudlet } from '../../packages/toast/src/index.js';
import type { ReactCloudletController } from '../../packages/toast/src/index.js';
import type { CardActions, FormDraft } from '../../packages/toast/src/contracts/internal.js';
import type { NotificationSpec } from '../../packages/toast/src/contracts/notifications.js';
import { Body, Heading, defaultLabels, partClasses, slotRenderer } from '../../packages/toast/src/react/card.js';

// The card's parts outside the Island: they act through CardActions alone, with no bridge or lease.
const controllers: ReactCloudletController[] = [];
afterEach(() => {
  cleanup();
  controllers.splice(0).forEach(controller => controller.dispose());
});

function snapshotOf(spec: NotificationSpec<never>) {
  const controller = createCloudlet();
  controllers.push(controller);
  const result = controller.show(spec);
  if (result.status !== 'created') throw new Error(`Expected creation, received ${result.status}`);
  return controller.getSnapshot().notifications.find(item => item.handle === result.handle)!;
}

function fakeActions(): CardActions & { [K in Exclude<keyof CardActions, 'renderError'>]: ReturnType<typeof vi.fn> } {
  return {
    renderError: 'Content unavailable',
    invokeAction: vi.fn(() => ({ status: 'started' as const })),
    setFormValue: vi.fn(() => ({ status: 'applied' as const })),
    retryOperation: vi.fn(() => ({ status: 'rejected' as const, reason: 'no-operation' as const })),
    cancelOperation: vi.fn(() => ({ status: 'requested' as const })),
    reportDiagnostic: vi.fn(() => ({ status: 'applied' as const })),
  };
}

const part = partClasses(undefined);
const plain = (value: unknown) => value as never;

describe('card parts with card actions', () => {
  it('titles a card with h2 by default and h3 when asked', () => {
    const notification = snapshotOf({ title: 'Saved', duration: null });
    const { rerender } = render(<Heading notification={notification} slot={plain} part={part} titleId="t" />);
    expect(screen.getByRole('heading', { level: 2, name: 'Saved' })).toHaveAttribute('id', 't');
    rerender(<Heading notification={notification} slot={plain} part={part} titleId="t" level="h3" />);
    expect(screen.getByRole('heading', { level: 3, name: 'Saved' })).toHaveAttribute('tabindex', '-1');
    expect(screen.queryByRole('heading', { level: 2 })).toBeNull();
  });

  it('draws a static ring at once and stays a live progressbar', () => {
    const notification = snapshotOf({ title: 'Uploading', kind: 'loading', duration: null, progress: { kind: 'determinate', value: 0.42 } });
    const { container, rerender } = render(<Heading notification={notification} slot={plain} part={part} titleId="t" ring="static" />);
    expect(screen.getByRole('progressbar', { name: 'Uploading' })).toHaveAttribute('aria-valuenow', '42');
    expect(container.querySelector('.cloudlet-progress-fill')).toHaveAttribute('stroke-dasharray', '42 100');
    // The Island's ring waits for the host tween.
    rerender(<Heading notification={notification} slot={plain} part={part} titleId="t" />);
    expect(container.querySelector('.cloudlet-progress-fill')).toHaveAttribute('stroke-dasharray', '0 100');
  });

  it('runs the action and writes and submits the form through card actions', () => {
    const actions = fakeActions();
    const command = snapshotOf({ title: 'Deleted', duration: null, action: { kind: 'command', label: 'Undo', run: vi.fn() } });
    const navigate = vi.fn();
    const { unmount } = render(<Body notification={command} form={undefined} actions={actions} labels={defaultLabels}
      navigate={navigate} slot={plain} part={part} titleId="t" />);
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(actions.invokeAction).toHaveBeenCalledWith(command.handle);
    unmount();

    const form = snapshotOf({ title: 'Reply', duration: null,
      action: { kind: 'form', label: 'Send', run: vi.fn(), fields: [{ name: 'reply', kind: 'text', label: 'Reply' }] } });
    const draft: FormDraft = { handle: form.handle, values: { reply: '' }, errors: { form: null, fields: {} }, authors: {} };
    render(<Body notification={form} form={draft} actions={actions} labels={defaultLabels}
      navigate={navigate} slot={plain} part={part} titleId="t" />);
    fireEvent.change(screen.getByRole('textbox', { name: 'Reply' }), { target: { value: 'Hi' } });
    expect(actions.setFormValue).toHaveBeenCalledWith(form.handle, 'reply', 'Hi');
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(actions.invokeAction).toHaveBeenLastCalledWith(form.handle);
  });

  it('reports a failed slot with the source it is given', () => {
    const actions = fakeActions();
    const notification = snapshotOf({ title: 'Rich', duration: null });
    const Broken = () => { throw new Error('boom'); };
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const slot = slotRenderer(actions, notification.handle, () => {}, 'NotificationCenter.slot');
    render(<>{slot(<Broken />)}</>);
    expect(screen.getByText('Content unavailable')).toBeInTheDocument();
    expect(actions.reportDiagnostic).toHaveBeenCalledWith(expect.objectContaining({
      code: 'slot-error', source: 'NotificationCenter.slot', handle: notification.handle,
    }));
  });
});
