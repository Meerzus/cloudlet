import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { releaseNotes } from './release-notes.mjs';
import { PACKAGES } from './release-target.mjs';

/** The changelog of the website and of the registry items, relative to the repository root. */
export const KIT_CHANGELOG = 'apps/site/CHANGELOG.md';

const TAG = /^kit-v(\d{4})\.(\d{2})\.(\d{2})$/u;

/**
 * What a kit tag releases: `{ date, title }`. The kit has no version: registry items are installed
 * as source, so a release of the whole kit is named after the day it reached cloudlet.dev, the
 * same day that names the section of the site's changelog. `kit-v2026.12.02` is that day's tag,
 * `2026-12-02` its `date`. Throws for a tag of another form and for a day that does not exist.
 */
export function parseKitTag(tag) {
  const match = TAG.exec(String(tag));
  if (!match) throw new Error(`kit release tags are kit-vYYYY.MM.DD; got "${tag}"`);
  const date = match.slice(1).join('-');
  const day = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(day.getTime()) || day.toISOString().slice(0, 10) !== date) {
    throw new Error(`Tag ${tag} names ${date}, which is not a day of the calendar`);
  }
  return { date, title: `Cloudlet — ${date}` };
}

/** The versions a package's changelog dates on `date`, newest first, as the changelog lists them. */
export function versionsReleasedOn(changelog, date) {
  return [...changelog.matchAll(/^## (\d+\.\d+\.\d+(?:-rc\.\d+)?) — (\d{4}-\d{2}-\d{2})\s*$/gmu)]
    .filter(([, , released]) => released === date)
    .map(([, version]) => version);
}

/**
 * The body of the kit's GitHub Release for one day: the npm packages released that day, each linked
 * to its own release, then that day's section of the site's changelog (the website and the registry
 * items). `packages` is `[{ key, name, changelog }]` with the text of each package's changelog.
 * Throws when the site's changelog has no section for the day.
 */
export function kitReleaseNotes({ siteChangelog, packages, date, repository }) {
  let section;
  try {
    section = releaseNotes(siteChangelog, date);
  } catch (error) {
    throw new Error(`${KIT_CHANGELOG}: ${error.message}`, { cause: error });
  }
  const released = packages.flatMap(({ key, name, changelog }) =>
    versionsReleasedOn(changelog, date).map(
      (version) => `- [\`${name}\` ${version}](https://github.com/${repository}/releases/tag/${key}-v${version})`,
    ),
  );
  if (released.length === 0) return section;
  return `### npm packages\n\n${released.join('\n')}\n\n${section}`;
}

/** The notes of the day a kit tag names, read from the changelogs under `root`. */
export async function kitReleaseNotesForTag(tag, { root, repository }) {
  const { date } = parseKitTag(tag);
  const siteChangelog = await readFile(resolve(root, KIT_CHANGELOG), 'utf8');
  const packages = await Promise.all(
    PACKAGES.map(async ({ key, name, dir }) => ({
      key,
      name,
      changelog: await readFile(resolve(root, dir, 'CHANGELOG.md'), 'utf8'),
    })),
  );
  return kitReleaseNotes({ siteChangelog, packages, date, repository });
}

/**
 * `node scripts/kit-release.mjs kit-v2026.12.02` prints the notes of that day's kit release;
 * with `--title` it prints the release's title instead. Fails for a tag of another form and for a
 * day without a section in the site's changelog. The kit-release workflow runs both.
 */
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const [tag, flag] = process.argv.slice(2);
  try {
    if (!tag || (flag !== undefined && flag !== '--title')) {
      throw new Error('Usage: node scripts/kit-release.mjs <kit-vYYYY.MM.DD> [--title]');
    }
    if (flag === '--title') {
      process.stdout.write(`${parseKitTag(tag).title}\n`);
    } else {
      const repository = process.env.GITHUB_REPOSITORY || 'Meerzus/cloudlet';
      process.stdout.write(await kitReleaseNotesForTag(tag, { root, repository }));
    }
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  }
}
