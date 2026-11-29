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

  it('goes quiet for what the open center takes: the pill and the open Island leave without a word, new ones stay out, "Saved" shows', () => {
    const errors = vi.spyOn(console, 'error');
    const instance = createCloudlet();
    controllers.push(instance);
    const center = createNotificationCenter(instance);
    render(<CloudletProvider controller={instance}><Toaster /></CloudletProvider>);
    const polite = document.querySelector('[data-cloudlet-announcer="polite"]')!;
    const assertive = document.querySelector('[data-cloudlet-announcer="assertive"]')!;
    // The live regions repeat titles; only the toast itself counts here.
    const shown = (text: string) => screen.queryAllByText(text).filter((element) => !element.closest('[data-cloudlet-announcer]'));
    act(() => { instance.show({ id: 'mail', title: 'New mail', description: { kind: 'text', text: 'From Ann' } }); });
    advance(1_000);
    expect(shown('New mail')[0]).toBeVisible();
    expect(instance.getSnapshot().island.open).toBe(true);
    const writes = [vi.spyOn(polite, 'replaceChildren'), vi.spyOn(assertive, 'replaceChildren')];

    act(() => { center.open(); });
    advance(1_000);
    expect(shown('New mail')).toEqual([]);
    expect(document.querySelector('[data-cloudlet-pill]')).toBeNull();
    expect(instance.getSnapshot().island.open).toBe(false);
    act(() => { instance.show({ title: 'Invoice paid', description: { kind: 'text', text: 'Thanks' } }); });
    advance(10_000);
    expect(shown('Invoice paid')).toEqual([]);
    for (const write of writes) expect(write).not.toHaveBeenCalled();
    expect(center.getSnapshot().entries.map((entry) => [entry.content.title, entry.toast])).toEqual([['Invoice paid', false], ['New mail', false]]);

    act(() => { instance.show({ title: 'Saved' }); });
    advance(1_000);
    expect(shown('Saved')[0]).toBeVisible();
    expect(polite.textContent).toBe('Saved');
    expect(errors).not.toHaveBeenCalled();
  });
});
