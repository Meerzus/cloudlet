import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createNotificationCenter } from '@cloudlet/toast/center';
import { CloudletProvider, Toaster, createCloudlet, type ReactCloudletController, type SemanticEvent } from '../../packages/toast/src/index.js';

const controllers: ReactCloudletController[] = [];
function advance(milliseconds: number) {
  act(() => vi.advanceTimersByTime(milliseconds));
}

beforeEach(() => {
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  vi.useFakeTimers({ toFake: ['performance', 'setTimeout', 'clearTimeout', 'Date'] });
});
afterEach(() => {
  cleanup();
  controllers.splice(0).forEach((instance) => instance.dispose());
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('Toaster with a notification center', () => {
  it('lets a toast that leaves for the center go like a closed one and shows the next', () => {
    const errors = vi.spyOn(console, 'error');
    const instance = createCloudlet();
    controllers.push(instance);
    const center = createNotificationCenter(instance);
    const events: SemanticEvent[] = [];
    instance.onEvent((event) => events.push(event));
    render(<CloudletProvider controller={instance}><Toaster /></CloudletProvider>);
    act(() => {
      instance.show({ id: 'older', title: 'Older', duration: null });
      instance.show({ id: 'mail', title: 'New mail', description: { kind: 'text', text: 'From Ann' } });
    });
    advance(300);
    expect(screen.getByText('New mail')).toBeVisible();
    // The description opens the Island by itself; that Island does not hold the toast's time.
    advance(8_000);
    advance(1_000);
    expect(screen.queryByText('New mail')).not.toBeInTheDocument();
    // The card and the live region both carry the title.
    expect(screen.getAllByText('Older')[0]).toBeVisible();
    expect(instance.getSnapshot().stack).toEqual([instance.getHandle('older')]);
    expect(center.getSnapshot().entries).toMatchObject([{ content: { title: 'New mail' }, toast: false }]);
    expect(events.some((event) => event.type === 'closed')).toBe(false);
    // Closing the record in the center leaves the Toaster as it is.
    const handle = instance.getHandle('mail')!;
    act(() => { instance.dismiss(handle); });
    advance(1_000);
    expect(screen.getAllByText('Older')[0]).toBeVisible();
    expect(center.getSnapshot().entries).toEqual([]);
    expect(errors).not.toHaveBeenCalled();
  });
});
