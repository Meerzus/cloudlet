import { describe, expect, it } from 'vitest';
import { createNotificationCenter } from '@cloudlet/toast/center';
import type { NotificationData } from '../../packages/toast/src/contracts/notifications.js';
import { getControllerKernel } from '../../packages/toast/src/core/controller.js';
import { copyData, validatePatch, validateSpec, validateTrackOptions } from '../../packages/toast/src/core/validation.js';
import { admit, harness, record } from '../support/controller-harness.js';

const paths = (value: unknown) => validateSpec({ title: 'Saved', data: value }).map(({ path, message }) => `${path}: ${message}`);
const track = { pending: { title: 'Working' }, success: { title: 'Done' }, error: { title: 'Failed' } };

describe('notification data', () => {
  it('accepts JSON values made of plain data', () => {
    for (const value of [
      null, true, false, 0, -1.5, 1e21, '', 'mail', [], {}, [1, 'two', null, [false]],
      { kind: 'invite', id: 42, nested: { list: [{ ok: true }] } }, Object.assign(Object.create(null) as object, { a: 1 }),
      'x'.repeat(4094),
    ]) expect(paths(value), JSON.stringify(value)?.slice(0, 40)).toEqual([]);
    // A value shared twice is not a cycle.
    const shared = { a: 1 };
    expect(paths({ left: shared, right: [shared] })).toEqual([]);
  });

  it('rejects anything else with a path under data', () => {
    expect(paths(Number.NaN)).toEqual(['data: Expected a finite number']);
    expect(paths({ a: [1, Infinity] })).toEqual(['data.a.1: Expected a finite number']);
    expect(paths({ run: () => 1 })).toEqual(['data.run: Expected a JSON value']);
    expect(paths({ big: 1n })).toEqual(['data.big: Expected a JSON value']);
    expect(paths({ when: new Date(0) })).toEqual(['data.when: Expected a plain object or array']);
    expect(paths(new Map())).toEqual(['data: Expected a plain object or array']);
    expect(paths({ gone: undefined })).toEqual(['data.gone: Expected a JSON value']);
    expect(paths([1, , 3])).toEqual(['data.1: Expected a JSON value']);
    expect(paths(Object.assign([1], { extra: 2 }))).toEqual(['data.extra: Unknown field']);
    expect(paths({ [Symbol('s')]: 1 })).toEqual(['data.Symbol(s): Unknown field']);
    const accessor = Object.defineProperty({}, 'value', { get: () => 1, enumerable: true });
    expect(paths({ inner: accessor })).toEqual(['data.inner.value: Expected a data property']);
    // `undefined` in the field itself is an omitted optional field passed as undefined.
    expect(validateSpec({ title: 'Saved', data: undefined })).toEqual([
      { path: 'data', message: 'Omit optional fields instead of passing undefined' },
    ]);
  });

  it('rejects cycles', () => {
    const loop: Record<string, unknown> = { a: 1 };
    loop.self = loop;
    expect(paths(loop)).toEqual(['data.self: Circular reference']);
    const list: unknown[] = [];
    list.push({ back: list });
    expect(paths({ list })).toEqual(['data.list.0.back: Circular reference']);
  });

  it('rejects data longer than 4096 characters as JSON, escapes and shared values included', () => {
    expect(JSON.stringify('x'.repeat(4094))).toHaveLength(4096);
    expect(paths('x'.repeat(4095))).toEqual(['data: Longer than 4096 characters as JSON']);
    expect(paths({ text: 'x'.repeat(4096) })).toEqual(['data: Longer than 4096 characters as JSON']);
    // Each quote is written as two characters.
    expect(paths('"'.repeat(2048))).toEqual(['data: Longer than 4096 characters as JSON']);
    expect(paths(new Array(5000).fill(0))).toEqual(['data: Longer than 4096 characters as JSON']);
    // A value shared many times over is not written out to be measured.
    let wide: unknown = 'x'.repeat(1000);
    for (let level = 0; level < 40; level += 1) wide = [wide, wide];
    expect(paths(wide)).toEqual(['data: Longer than 4096 characters as JSON']);
  });

  it('is a field of track options and of no patch', () => {
    expect(validateTrackOptions({ ...track, data: { job: 7 } }, false)).toEqual([]);
    expect(validateTrackOptions({ ...track, data: { job: Number.NaN } }, false).map(({ path }) => path)).toEqual(['data.job']);
    expect(validatePatch({ data: 1 })).toContainEqual({ path: 'data', message: 'Unknown field' });
  });

  it('copies through JSON and freezes the copy all the way down', () => {
    const value = { list: [{ id: 1 }], zero: -0 };
    const copy = copyData(value) as { list: { id: number }[]; zero: number };
    expect(copy).toEqual({ list: [{ id: 1 }], zero: 0 });
    expect(copy).not.toBe(value);
    expect(Object.isFrozen(copy) && Object.isFrozen(copy.list) && Object.isFrozen(copy.list[0])).toBe(true);
    expect(Object.isFrozen(value)).toBe(false);
  });

  it('shows the copy as entry.data for show, track and center.add, and null without it', () => {
    const { controller } = harness();
    const center = createNotificationCenter(controller);
    const sent = { thread: 'inbox', ids: [1, 2] };
    admit(controller, { id: 'mail', title: 'Mail', center: true, data: sent });
    admit(controller, { id: 'plain', title: 'Plain', center: true });
    controller.track(Promise.withResolvers<void>().promise, { ...track, id: 'job', data: { job: 7 } });
    const added = center.add({ id: 'invite', title: 'Invite', data: 'invite:9' });
    expect(added.status).toBe('created');
    // The app changes its object after the notification is admitted.
    sent.thread = 'spam';
    sent.ids.push(3);
    const data = Object.fromEntries(center.getSnapshot().entries.map((entry) => [entry.handle.id, entry.data]));
    expect(data).toEqual({ mail: { thread: 'inbox', ids: [1, 2] }, plain: null, job: { job: 7 }, invite: 'invite:9' });
    expect(Object.isFrozen(data.mail) && Object.isFrozen((data.mail as { ids: number[] }).ids)).toBe(true);
    expect(getControllerKernel<unknown>(controller).records.get('mail')?.data).toBe(data.mail);
  });

  it('rejects invalid data at show, track and center.add', () => {
    const { controller } = harness();
    const center = createNotificationCenter(controller);
    const loop: Record<string, unknown> = {};
    loop.loop = loop;
    expect(controller.show({ title: 'Mail', data: loop as NotificationData })).toMatchObject({
      status: 'rejected', reason: 'invalid-input', issues: [{ path: 'data.loop', message: 'Circular reference' }],
    });
    expect(controller.track(Promise.resolve(), { ...track, data: 'x'.repeat(5000) }).admission).toMatchObject({
      status: 'rejected', reason: 'invalid-input', issues: [{ path: 'data', message: 'Longer than 4096 characters as JSON' }],
    });
    expect(center.add({ title: 'Invite', data: { at: new Date() } as never })).toMatchObject({
      status: 'rejected', reason: 'invalid-input', issues: [{ path: 'data.at', message: 'Expected a plain object or array' }],
    });
    expect(center.getSnapshot().entries).toEqual([]);
  });

  it('stays out of the Toaster snapshot and cannot be changed by update', () => {
    const { controller } = harness();
    const handle = admit(controller, { id: 'mail', title: 'Mail', data: { thread: 'inbox' } });
    expect(Object.keys(record(controller, handle))).not.toContain('data');
    expect(controller.update(handle, { data: { thread: 'spam' } } as never)).toMatchObject({ status: 'rejected', reason: 'invalid-input' });
    expect(getControllerKernel<unknown>(controller).records.get('mail')?.data).toEqual({ thread: 'inbox' });
  });
});
