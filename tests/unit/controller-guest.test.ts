import { describe, expect, it, vi } from 'vitest';
import type { NotificationSpec } from '../../packages/toast/src/contracts/notifications.js';
import { getControllerKernel } from '../../packages/toast/src/core/controller.js';
import { createToasterPort } from '../../packages/toast/src/core/agent-port.js';
import { acknowledge, admit, attach, current, harness, record, type Core } from '../support/controller-harness.js';

const action = { kind: 'command' as const, label: 'Undo', run: vi.fn() };
const description = { kind: 'text' as const, text: 'Details' };
const spec = (id: string, extra: Partial<NotificationSpec<unknown>> = {}): NotificationSpec<unknown> =>
  ({ id, title: id, duration: null, ...extra });
const kernel = (controller: Core) => getControllerKernel<unknown>(controller);
const COLLAPSED = { open: false, reason: null, current: null, source: null };

describe('Island guest', () => {
  it('holds every auto-open while it is there, then lets the waiting one open after the attention delay', () => {
    const { controller, bridge, clock } = harness();
    attach(bridge);
    const k = kernel(controller);
    const owner = {};
    expect(k.occupy(owner, 'tour', 'app')).toEqual({ status: 'applied' });
    const initiator = admit(controller, spec('initiator', { action }));
    clock.advanceBy(10_000);
    expect(controller.getSnapshot().island).toEqual(COLLAPSED);
    expect(clock.pendingCount).toBe(0);
    expect(k.release(owner)).toEqual({ status: 'applied' });
    clock.advanceBy(599);
    expect(controller.getSnapshot().island.open).toBe(false);
    clock.advanceBy(1);
    expect(controller.getSnapshot().island).toEqual({ open: true, reason: 'attention', current: initiator, source: 'system' });
    expect(bridge.getSnapshot().focusRequest).toBeNull();
  });

  it("holds attention: 'open' as well", () => {
    const { controller, bridge, clock } = harness();
    attach(bridge);
    const k = kernel(controller);
    const owner = {};
    const loud = admit(controller, spec('loud', { attention: 'open' }));
    clock.advanceBy(300);
    k.occupy(owner, null, 'app');
    clock.advanceBy(5_000);
    expect(controller.getSnapshot().island.open).toBe(false);
    k.release(owner);
    clock.advanceBy(600);
    expect(controller.getSnapshot().island.current).toBe(loud);
  });

  it('waits for both the guest and a busy person, whichever ends last', () => {
    const { controller, bridge, clock } = harness();
    const lease = attach(bridge);
    const k = kernel(controller);
    const owner = {};
    const handle = admit(controller, spec('candidate', { description }));
    k.occupy(owner, 'tour', 'app');
    bridge.setPause(lease, { scope: 'host', reason: 'hover', active: true });
    k.release(owner);
    clock.advanceBy(5_000);
    expect(controller.getSnapshot().island.open).toBe(false);
    bridge.setPause(lease, { scope: 'host', reason: 'hover', active: false });
    clock.advanceBy(600);
    expect(controller.getSnapshot().island.current).toBe(handle);
  });

  it('takes the place of an open Island: the public snapshot reports it collapsed, the stack keeps its top', () => {
    const { controller, bridge, clock } = harness();
    const lease = attach(bridge);
    const k = kernel(controller);
    const older = admit(controller, spec('older', { attention: 'stack' }));
    const newer = admit(controller, spec('newer', { attention: 'stack' }));
    bridge.openIsland(lease, 'user', older);
    expect(current(controller)).toEqual([older]);
    const before = controller.getSnapshot();
    k.occupy({}, 'tour', 'app');
    const after = controller.getSnapshot();
    expect(after.revision).toBe(before.revision + 1);
    expect(after.island).toEqual(COLLAPSED);
    expect(after.stack).toEqual([newer, older]);
    // The collapsed stack presents its newest record, as without a guest.
    expect(current(controller)).toEqual([newer]);
    expect(Object.keys(after)).not.toContain('guest');
    expect(bridge.getSnapshot().guest).toEqual({ ref: 'tour' });
    expect(bridge.getSnapshot().island).toEqual(COLLAPSED);
    // Nothing opens the Island on a notification while the guest is there.
    expect(bridge.openIsland(lease, 'user', older)).toEqual({ status: 'rejected', reason: 'guest' });
    expect(bridge.openIsland(lease, 'user')).toEqual({ status: 'rejected', reason: 'guest' });
    expect(bridge.navigate(lease, older)).toEqual({ status: 'rejected', reason: 'island-closed' });
    clock.advanceBy(10_000);
    expect(controller.getSnapshot().island).toEqual(COLLAPSED);
  });

  it('closes the Island in the name of whoever placed the guest', () => {
    const { controller, bridge } = harness();
    const lease = attach(bridge);
    const k = kernel(controller);
    const port = createToasterPort<unknown>(controller);
    const commits: (string | null)[] = [];
    port.subscribe((commit) => { commits.push(commit.closedBy); });
    bridge.openIsland(lease, 'user', admit(controller, spec('a', { attention: 'stack' })));
    k.occupy({}, null, 'agent');
    expect(commits.at(-1)).toBe('agent');
  });

  it('belongs to its owner: another is refused, the owner changes its ref, and only the owner removes it', () => {
    const { controller, bridge } = harness();
    attach(bridge);
    const k = kernel(controller);
    const owner = {};
    const other = {};
    expect(k.release(owner)).toEqual({ status: 'unchanged' });
    expect(k.occupy(owner, 'tour', 'app')).toEqual({ status: 'applied' });
    expect(k.occupy(other, 'other', 'app')).toEqual({ status: 'rejected', reason: 'occupied' });
    expect(k.occupy(owner, 'tour', 'app')).toEqual({ status: 'unchanged' });
    const revision = controller.getSnapshot().revision;
    expect(k.occupy(owner, 'tour:2', 'app')).toEqual({ status: 'applied' });
    expect(controller.getSnapshot().revision).toBe(revision + 1);
    expect(bridge.getSnapshot().guest).toEqual({ ref: 'tour:2' });
    expect(k.occupy(owner, null, 'app')).toEqual({ status: 'applied' });
    expect(bridge.getSnapshot().guest).toEqual({ ref: null });
    expect(k.release(other)).toEqual({ status: 'rejected', reason: 'not-owner' });
    expect(bridge.getSnapshot().guest).not.toBeNull();
    expect(k.release(owner)).toEqual({ status: 'applied' });
    expect(bridge.getSnapshot().guest).toBeNull();
    expect(k.occupy(other, 'other', 'app')).toEqual({ status: 'applied' });
  });

  it('refuses an owner that is not an object and a ref that is not a string', () => {
    const { controller } = harness();
    const k = kernel(controller);
    expect(k.occupy(null as unknown as object, null, 'app')).toEqual({ status: 'rejected', reason: 'invalid-input' });
    expect(k.occupy('owner' as unknown as object, null, 'app')).toEqual({ status: 'rejected', reason: 'invalid-input' });
    expect(k.occupy({}, 7 as unknown as string, 'app')).toEqual({ status: 'rejected', reason: 'invalid-input' });
    expect(k.guest).toBeNull();
  });

  it('leaves notification budgets to their own rules', () => {
    const { controller, bridge, clock } = harness();
    const lease = attach(bridge);
    const k = kernel(controller);
    k.occupy({}, 'tour', 'app');
    const handle = admit(controller, { id: 'saved', title: 'Saved', attention: 'stack' });
    acknowledge(bridge, lease, handle);
    // The top of the collapsed stack spends its time, as without a guest.
    expect(record(controller, handle).pauseReasons).toEqual([]);
    clock.advanceBy(5_999);
    expect(controller.getSnapshot().stack).toEqual([handle]);
    clock.advanceBy(1);
    expect(controller.getSnapshot().stack).toEqual([]);
  });

  it("holds an agent's request to show a notification until the guest leaves", () => {
    const { controller, bridge, clock } = harness();
    attach(bridge);
    const k = kernel(controller);
    const port = createToasterPort<unknown>(controller);
    const owner = {};
    const handle = admit(controller, spec('ask', { attention: 'stack' }));
    k.occupy(owner, 'tour', 'app');
    expect(port.summon(handle)).toEqual({ status: 'waiting' });
    clock.advanceBy(5_000);
    expect(controller.getSnapshot().island.open).toBe(false);
    k.release(owner);
    clock.advanceBy(600);
    expect(controller.getSnapshot().island).toEqual({ open: true, reason: 'attention', current: handle, source: 'agent' });
  });

  it('refuses the port opening the Island on a notification while the guest is there', () => {
    const { controller, bridge } = harness();
    attach(bridge);
    const k = kernel(controller);
    const port = createToasterPort<unknown>(controller);
    const owner = {};
    const handle = admit(controller, spec('a', { attention: 'stack' }));
    k.occupy(owner, 'tour', 'app');
    expect(port.read().guest).toEqual({ ref: 'tour' });
    expect(port.read().busy).toBe(false);
    expect(port.open()).toEqual({ status: 'rejected', reason: 'guest' });
    expect(port.show(handle)).toEqual({ status: 'rejected', reason: 'guest' });
    k.release(owner);
    expect(port.read().guest).toBeNull();
    expect(port.show(handle)).toEqual({ status: 'applied' });
  });

  it('keeps the guest when the Toaster detaches and drops it on dispose', () => {
    const { controller, bridge } = harness();
    const lease = attach(bridge);
    const k = kernel(controller);
    const owner = {};
    k.occupy(owner, 'tour', 'app');
    bridge.detach(lease);
    expect(bridge.getSnapshot().guest).toEqual({ ref: 'tour' });
    controller.dispose();
    expect(k.guest).toBeNull();
    expect(bridge.getSnapshot().guest).toBeNull();
    expect(bridge.getServerSnapshot().guest).toBeNull();
    expect(k.occupy(owner, 'tour', 'app')).toEqual({ status: 'rejected', reason: 'disposed' });
    expect(k.release(owner)).toEqual({ status: 'rejected', reason: 'disposed' });
  });
});
