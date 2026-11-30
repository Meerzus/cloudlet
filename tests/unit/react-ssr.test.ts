import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => vi.restoreAllMocks());

describe('React entry without a DOM', () => {
  it('imports, constructs and server-renders a stable empty host without browser access or timers', async () => {
    expect('window' in globalThis).toBe(false);
    expect('document' in globalThis).toBe(false);
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const timer = vi.spyOn(globalThis, 'setTimeout');
    const api = await import('../../packages/toast/src/index.js');
    const controller = api.createCloudlet();
    const server = controller.getServerSnapshot();
    controller.show({ title: 'Queued before SSR' });
    const resolveContainer = vi.fn(() => { throw new Error('The container resolver must wait for mount'); });
    const tree = createElement(api.CloudletProvider, { controller }, createElement(api.Toaster, { container: resolveContainer }));
    expect(renderToString(tree)).toBe('');
    expect(renderToString(tree)).toBe('');
    expect(controller.getServerSnapshot()).toBe(server);
    expect(server.notifications).toEqual([]);
    expect(controller.getSnapshot().notifications).toHaveLength(1);
    expect(resolveContainer).not.toHaveBeenCalled();
    expect(timer).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
    controller.dispose();
  });
});

describe('notification center with persist without a DOM', () => {
  it('server-renders the button, the panel, open or closed, and the Toaster without calling any storage', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    // A server that has a localStorage of its own: the center must not look at it either.
    const local = vi.fn(() => undefined);
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, get: local });
    try {
      const api = await import('../../packages/toast/src/index.js');
      const centers = await import('@cloudlet/toast/center');
      const storage = {
        getItem: vi.fn(() => '{"version":1,"entries":[]}'),
        setItem: vi.fn(),
        removeItem: vi.fn(),
      };
      const controller = api.createCloudlet();
      const center = centers.createNotificationCenter(controller, { persist: { key: 'acme:notifications', storage } });
      const other = api.createCloudlet();
      const byDefault = centers.createNotificationCenter(other, { persist: { key: 'acme:notifications' } });
      function Bell() {
        const { unseen, triggerProps } = centers.useNotificationCenter(center);
        return createElement('button', { type: 'button', ...triggerProps }, `Bell ${unseen}`);
      }
      const tree = createElement(api.CloudletProvider, { controller },
        createElement(Bell), createElement(centers.NotificationCenter, { center }), createElement(api.Toaster));
      center.add({ title: 'Added on the server' });
      byDefault.add({ title: 'Added on the server' });
      const closed = renderToString(tree);
      expect(closed).toBe('<button type="button" aria-expanded="false" aria-haspopup="dialog">Bell 0</button>');
      center.open();
      expect(renderToString(tree)).toBe(closed);
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      expect(center.getSnapshot().entries).toHaveLength(1);
      expect(storage.getItem).not.toHaveBeenCalled();
      expect(storage.setItem).not.toHaveBeenCalled();
      expect(storage.removeItem).not.toHaveBeenCalled();
      expect(local).not.toHaveBeenCalled();
      expect(error).not.toHaveBeenCalled();
      controller.dispose();
      other.dispose();
    } finally {
      Reflect.deleteProperty(globalThis, 'localStorage');
    }
  });
});
