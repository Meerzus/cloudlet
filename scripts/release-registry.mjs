import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { readPackedManifest } from './local-candidate.mjs';

export const REGISTRY = 'https://registry.npmjs.org';

/** The `dist.shasum` and `dist.integrity` npm records for an archive, computed from its bytes. */
export function archiveDigests(archive) {
  return {
    shasum: createHash('sha1').update(archive).digest('hex'),
    integrity: `sha512-${createHash('sha512').update(archive).digest('base64')}`,
  };
}

/**
 * Whether `name@version` is already on the registry with exactly this archive. A re-run of the
 * release after `npm publish` succeeded and a later step failed must not publish again (npm refuses
 * a version twice), so it skips the publish and goes on to the GitHub Release. Returns `false` when
 * the package or the version is not on the registry; throws when the version is there with another
 * archive, or when the registry cannot be read — publishing blind is never the fallback.
 *
 * The packument is read without credentials: the release job's .npmrc points at a token that may be
 * a placeholder, and a public package needs none.
 */
export async function isPublished({ name, version, shasum, integrity }, { fetch = globalThis.fetch, registry = REGISTRY } = {}) {
  const url = `${registry}/${name.replace('/', '%2f')}`;
  const response = await fetch(url, { headers: { accept: 'application/json' } });
  if (response.status === 404) return false;
  if (!response.ok) throw new Error(`${url} answered ${response.status}; cannot tell whether ${name}@${version} is published`);
  const dist = (await response.json()).versions?.[version]?.dist;
  if (!dist) return false;
  if (dist.shasum !== shasum || (dist.integrity && dist.integrity !== integrity)) {
    throw new Error(`${name}@${version} is already on the registry with another archive (shasum ${dist.shasum}, this archive ${shasum})`);
  }
  return true;
}

/**
 * `node scripts/release-registry.mjs <archive> >> "$GITHUB_OUTPUT"` prints `published=true` when the
 * archive's name and version are already on the registry with the same shasum and integrity, and
 * `published=false` when the version is not there yet. It fails for a different archive under the
 * same version and when the registry cannot be read.
 */
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [archivePath] = process.argv.slice(2);
  try {
    if (!archivePath) throw new Error('Usage: node scripts/release-registry.mjs <archive.tgz>');
    const { name, version } = readPackedManifest(archivePath);
    const published = await isPublished({ name, version, ...archiveDigests(await readFile(archivePath)) });
    process.stderr.write(published
      ? `${name}@${version} is already on the registry with this archive; the publish is skipped.\n`
      : `${name}@${version} is not on the registry yet.\n`);
    process.stdout.write(`published=${published}\n`);
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  }
}
