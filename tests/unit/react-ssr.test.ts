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

describe('notification center without a DOM', () => {
  it('server-renders the button and nothing of the panel, open or closed, controlled or not', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const centers = await import('@cloudlet/toast/center');
    const notifications = [{ id: 'a', title: 'Added on the server', time: 0, read: false }];
    function App({ open }: { open?: boolean }) {
      const center = centers.useNotificationCenter(open === undefined ? undefined : { open, onOpenChange: () => {} });
      return createElement('div', null,
        createElement('button', { type: 'button', ...center.triggerProps }, 'Bell 1'),
        createElement(centers.NotificationCenter, { center, notifications }));
    }
    expect(renderToString(createElement(App))).toBe('<div><button type="button" aria-expanded="false" aria-haspopup="dialog">Bell 1</button></div>');
    expect(renderToString(createElement(App, { open: true })))
      .toMatch(/^<div><button type="button" aria-expanded="true" aria-controls="cloudlet-center-[\w-]+" aria-haspopup="dialog">Bell 1<\/button><\/div>$/u);
    expect(renderToString(createElement(centers.NotificationCenter, { notifications, defaultOpen: true }))).toBe('');
    expect(error).not.toHaveBeenCalled();
  });
});

describe('Island guide without a DOM', () => {
  it('server-renders the hook as holding nothing', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { useIslandGuide } = await import('@cloudlet/toast/guide');
    const { CloudletProvider, createCloudlet } = await import('../../packages/toast/src/index.js');
    const controller = createCloudlet();
    function Tour() {
      const guide = useIslandGuide();
      return createElement('p', null, `${guide.active} ${guide.frame}`);
    }
    expect(renderToString(createElement(CloudletProvider, { controller }, createElement(Tour)))).toBe('<p>false null</p>');
    expect(renderToString(createElement(Tour))).toBe('<p>false null</p>');
    expect(error).not.toHaveBeenCalled();
    controller.dispose();
  });
});
