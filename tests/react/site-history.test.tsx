import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HashEntries } from '../../apps/site/src/components/site/hash-entries';
import { SceneStage, TRAVERSAL_WAIT } from '../../apps/site/src/components/site/scene-transition';

const router = vi.hoisted(() => ({ replace: vi.fn(), push: vi.fn(), pathname: '/color-picker' }));
vi.mock('next/navigation', () => ({ useRouter: () => router, usePathname: () => router.pathname }));

const origin = window.location.origin;

/** The Navigation API as far as the stage reads it: an EventTarget with the current entry. */
class FakeNavigation extends EventTarget {
  currentEntry = { key: 'landing', url: `${origin}/color-picker` };
}

/** A `navigate` event of a move through history to `url`. */
function traverse(url: string, key: string) {
  return Object.assign(new Event('navigate', { cancelable: true }), {
    navigationType: 'traverse',
    canIntercept: true,
    destination: { url: `${origin}${url}`, key },
    intercept: vi.fn(),
    scroll: vi.fn(),
  });
}

let navigation: FakeNavigation;
/** The router's own popstate listener, registered after the stage's, on the bubbling side. */
const routerPopstate = vi.fn();

beforeEach(() => {
  router.replace.mockReset();
  router.pathname = '/color-picker';
  routerPopstate.mockReset();
  navigation = new FakeNavigation();
  vi.stubGlobal('navigation', navigation);
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} }));
  (document as { startViewTransition?: unknown }).startViewTransition = () => ({});
  window.history.replaceState({ app: true }, '', '/color-picker');
  window.addEventListener('popstate', routerPopstate);
});
afterEach(() => {
  cleanup();
  window.removeEventListener('popstate', routerPopstate);
  delete (document as { startViewTransition?: unknown }).startViewTransition;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('back and forward between the kit page and a landing', () => {
  it('holds the scroll, swaps the page with the scene types itself and puts the scroll the page was left at back on commit', async () => {
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    const scrollY = vi.spyOn(window, 'scrollY', 'get');
    // On the kit page, scrolled to the scene's link, the visitor presses it.
    navigation.currentEntry = { key: 'kit', url: `${origin}/` };
    scrollY.mockReturnValue(1234);
    const view = render(
      <SceneStage>
        <a href="/color-picker">Open Color picker</a>
      </SceneStage>,
    );
    view.getByText('Open Color picker').addEventListener('click', (event) => event.preventDefault());
    act(() => view.getByText('Open Color picker').click());
    // Now on the landing, scrolled elsewhere: Back.
    navigation.currentEntry = { key: 'landing', url: `${origin}/color-picker` };
    scrollY.mockReturnValue(700);
    const event = traverse('/', 'kit');
    act(() => void navigation.dispatchEvent(event));
    expect(event.intercept).toHaveBeenCalledWith(expect.objectContaining({ scroll: 'manual', focusReset: 'manual' }));
    const { handler } = event.intercept.mock.calls[0]![0] as { handler: () => Promise<void> };
    let settled = false;
    void handler().then(() => (settled = true));

    // The browser's popstate: the stage takes the move from the router and replaces with the address it moved to.
    window.history.replaceState({ app: true }, '', '/');
    act(() => void window.dispatchEvent(new PopStateEvent('popstate', { state: { app: true } })));
    expect(routerPopstate).not.toHaveBeenCalled();
    expect(router.replace).toHaveBeenCalledWith('/', { scroll: false });
    expect(scrollTo).not.toHaveBeenCalled();

    // The kit page commits: its scroll is back before the new picture, and the interception ends.
    router.pathname = '/';
    view.rerender(
      <SceneStage>
        <a href="/color-picker">Open Color picker</a>
      </SceneStage>,
    );
    expect(scrollTo).toHaveBeenCalledWith({ top: 1234, behavior: 'instant' });
    await act(async () => {});
    expect(settled).toBe(true);
    expect(event.scroll).not.toHaveBeenCalled();
  });

  it('lets the browser restore a scroll it never saw being left, and never waits for ever', async () => {
    vi.useFakeTimers();
    render(<SceneStage>page</SceneStage>);
    const event = traverse('/', 'unknown');
    act(() => void navigation.dispatchEvent(event));
    expect(event.intercept).toHaveBeenCalled();
    // No popstate, no commit: after the wait the browser restores the scroll itself.
    await act(async () => vi.advanceTimersByTime(TRAVERSAL_WAIT));
    expect(event.scroll).toHaveBeenCalledTimes(1);
  });

  it('leaves every other move to the router: other pages, reduced motion, no Navigation API', () => {
    render(<SceneStage>page</SceneStage>);
    navigation.currentEntry = { key: 'docs', url: `${origin}/docs` };
    const other = traverse('/docs/components/toaster', 'toaster');
    act(() => void navigation.dispatchEvent(other));
    expect(other.intercept).not.toHaveBeenCalled();
    act(() => void window.dispatchEvent(new PopStateEvent('popstate', { state: { app: true } })));
    expect(routerPopstate).toHaveBeenCalledTimes(1);
    expect(router.replace).not.toHaveBeenCalled();

    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('reduce'), media: query, addEventListener() {}, removeEventListener() {} }));
    navigation.currentEntry = { key: 'landing', url: `${origin}/color-picker` };
    const reduced = traverse('/', 'kit');
    act(() => void navigation.dispatchEvent(reduced));
    expect(reduced.intercept).not.toHaveBeenCalled();
  });

  it('works without the Navigation API: the router moves through history as before', () => {
    vi.stubGlobal('navigation', undefined);
    render(<SceneStage>page</SceneStage>);
    act(() => void window.dispatchEvent(new PopStateEvent('popstate', { state: { app: true } })));
    expect(routerPopstate).toHaveBeenCalledTimes(1);
    expect(router.replace).not.toHaveBeenCalled();
  });
});

describe('history entries the router did not write', () => {
  it('hands a hash entry without state to the router, once, keeping the scroll', () => {
    render(<HashEntries />);
    window.history.pushState(null, '', '/docs/components/toaster#usage');
    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate', { state: null }));
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    });
    expect(router.replace).toHaveBeenCalledTimes(1);
    expect(router.replace).toHaveBeenCalledWith('/docs/components/toaster#usage', { scroll: false });
  });

  it("leaves the router's own entries alone", () => {
    render(<HashEntries />);
    window.history.replaceState({ app: true }, '', '/docs/components/toaster#usage');
    act(() => void window.dispatchEvent(new HashChangeEvent('hashchange')));
    act(() => void window.dispatchEvent(new PopStateEvent('popstate', { state: { app: true } })));
    expect(router.replace).not.toHaveBeenCalled();
  });
});
