import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { REGISTRY, archiveDigests, isPublished } from '../../scripts/release-registry.mjs';

const archive = Buffer.from('a packed archive');
const digests = archiveDigests(archive);
const target = { name: '@cloudlet/toast', version: '1.5.0', ...digests };

/** A fetch that answers one packument URL and records what it was asked. */
function registry(status, body) {
  const calls = [];
  const fetch = async (url, init) => {
    calls.push({ url, init });
    return { status, ok: status >= 200 && status < 300, json: async () => body };
  };
  return { fetch, calls };
}

test('the digests are the ones npm records in dist', () => {
  assert.equal(digests.shasum, createHash('sha1').update(archive).digest('hex'));
  assert.equal(digests.integrity, `sha512-${createHash('sha512').update(archive).digest('base64')}`);
});

test('reads the scoped packument from the public registry without credentials', async () => {
  const { fetch, calls } = registry(404, {});
  await isPublished(target, { fetch });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, `${REGISTRY}/@cloudlet%2ftoast`);
  assert.deepEqual(Object.keys(calls[0].init.headers), ['accept']);
});

test('a package that is not on the registry is not published', async () => {
  assert.equal(await isPublished(target, registry(404, {})), false);
});

test('a version that is not on the registry is not published', async () => {
  const body = { versions: { '1.4.0': { dist: { shasum: 'other', integrity: 'sha512-other' } } } };
  assert.equal(await isPublished(target, registry(200, body)), false);
});

test('the same archive under that version is published', async () => {
  const body = { versions: { '1.5.0': { dist: { ...digests } } } };
  assert.equal(await isPublished(target, registry(200, body)), true);
});

test('another archive under that version fails instead of being skipped or published over', async () => {
  for (const dist of [{ shasum: 'other', integrity: digests.integrity }, { shasum: digests.shasum, integrity: 'sha512-other' }]) {
    await assert.rejects(isPublished(target, registry(200, { versions: { '1.5.0': { dist } } })), /already on the registry with another archive/u);
  }
});

test('a registry that cannot be read fails instead of publishing blind', async () => {
  for (const status of [401, 500, 503]) {
    await assert.rejects(isPublished(target, registry(status, {})), new RegExp(`answered ${status}`, 'u'));
  }
});
