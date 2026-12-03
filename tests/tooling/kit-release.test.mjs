import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import test from 'node:test';
import { kitReleaseNotes, parseKitTag, versionsReleasedOn } from '../../scripts/kit-release.mjs';

const root = resolve(import.meta.dirname, '../..');
const script = resolve(root, 'scripts/kit-release.mjs');
const workflow = await readFile(resolve(root, '.github/workflows/kit-release.yml'), 'utf8');

const SITE = [
  '# Changelog — cloudlet.dev',
  '',
  '## Unreleased',
  '',
  '- Not out yet.',
  '',
  '## 2026-12-02',
  '',
  '### Website',
  '',
  '- A lighter start page.',
  '',
  '## 2026-12-01',
  '',
  '### Color picker',
  '',
  '- One fix.',
].join('\n');

const TOAST = ['# Changelog', '', '## 1.6.0 — 2026-12-02', '', 'Six.', '', '## 1.5.0 — 2026-12-01', '', 'Five.'].join('\n');
const AGENT = ['# Changelog', '', '## Unreleased', '', '- Soon.', '', '## 0.1.0 — 2026-11-29', '', 'First.'].join('\n');
const packages = [
  { key: 'toast', name: '@cloudlet/toast', changelog: TOAST },
  { key: 'agent', name: '@cloudlet/agent', changelog: AGENT },
];

test('a kit tag names the day and the title of its release', () => {
  assert.deepEqual(parseKitTag('kit-v2026.12.02'), { date: '2026-12-02', title: 'Cloudlet — 2026-12-02' });
});

test('a tag of another form or of a day that does not exist is refused', () => {
  for (const tag of ['kit-2026.12.02', 'kit-v2026-12-02', 'kit-v2026.12.2', 'kit-v1.0.0', 'toast-v1.6.0', 'kit-v2026.12.02-rc.1']) {
    assert.throws(() => parseKitTag(tag), /kit release tags are kit-vYYYY\.MM\.DD/u, tag);
  }
  assert.throws(() => parseKitTag('kit-v2026.02.30'), /not a day of the calendar/u);
  assert.throws(() => parseKitTag('kit-v2026.13.01'), /not a day of the calendar/u);
});

test('finds the versions a changelog dates on the day, prereleases included', () => {
  assert.deepEqual(versionsReleasedOn(TOAST, '2026-12-02'), ['1.6.0']);
  assert.deepEqual(versionsReleasedOn(AGENT, '2026-12-02'), []);
  assert.deepEqual(versionsReleasedOn('## 1.0.0-rc.3 — 2026-10-25\n\n## 1.0.0-rc.2 — 2026-10-25\n', '2026-10-25'), ['1.0.0-rc.3', '1.0.0-rc.2']);
});

test('the notes link the npm packages of the day above the site section', () => {
  assert.equal(
    kitReleaseNotes({ siteChangelog: SITE, packages, date: '2026-12-02', repository: 'Meerzus/cloudlet' }),
    [
      '### npm packages',
      '',
      '- [`@cloudlet/toast` 1.6.0](https://github.com/Meerzus/cloudlet/releases/tag/toast-v1.6.0)',
      '',
      '### Website',
      '',
      '- A lighter start page.',
      '',
    ].join('\n'),
  );
});

test('a day without an npm release is the site section alone', () => {
  const quiet = packages.map((entry) => ({ ...entry, changelog: '# Changelog\n' }));
  assert.equal(
    kitReleaseNotes({ siteChangelog: SITE, packages: quiet, date: '2026-12-01', repository: 'Meerzus/cloudlet' }),
    '### Color picker\n\n- One fix.\n',
  );
});

test('a day without a section in the site changelog fails and names the file', () => {
  assert.throws(
    () => kitReleaseNotes({ siteChangelog: SITE, packages, date: '2026-12-03', repository: 'Meerzus/cloudlet' }),
    /apps\/site\/CHANGELOG\.md: CHANGELOG\.md has no "## 2026-12-03" section/u,
  );
});

test('the command prints the notes of a real day and its title, and fails for a wrong tag', () => {
  // A day whose releases are all in: today's section can still gain a version.
  const notes = spawnSync(process.execPath, [script, 'kit-v2026.12.01'], { encoding: 'utf8', env: { ...process.env, GITHUB_REPOSITORY: '' } });
  assert.equal(notes.status, 0, notes.stderr);
  assert.match(notes.stdout, /^### npm packages\n\n- \[`@cloudlet\/toast` 1\.5\.0\]\(https:\/\/github\.com\/Meerzus\/cloudlet\/releases\/tag\/toast-v1\.5\.0\)\n\n### Website\n/u);
  assert.doesNotMatch(notes.stdout, /^## /mu);

  const title = spawnSync(process.execPath, [script, 'kit-v2026.12.01', '--title'], { encoding: 'utf8' });
  assert.equal(title.stdout, 'Cloudlet — 2026-12-01\n');

  const wrong = spawnSync(process.execPath, [script, 'toast-v1.6.0'], { encoding: 'utf8' });
  assert.equal(wrong.status, 1);
  assert.equal(wrong.stdout, '');
  assert.match(wrong.stderr, /kit release tags are kit-vYYYY\.MM\.DD/u);
});

// The workflow cannot run outside GitHub; these checks hold its invariants as plain text.
test('only kit tags trigger the workflow, and it never publishes a package', () => {
  const triggers = [...workflow.matchAll(/^ {4}tags: (.+)$/gmu)].map(([, value]) => value);
  assert.deepEqual(triggers, ["['kit-v*']"]);
  assert.doesNotMatch(workflow, /^\s+branches:/mu);
  assert.doesNotMatch(workflow, /npm (?:publish|ci|install)|id-token|environment:/u);
});

test('the notes are read before the release, and the commit must be on prod', () => {
  const notes = workflow.indexOf('node scripts/kit-release.mjs "$GITHUB_REF_NAME" > release-notes.md');
  const prod = workflow.indexOf('git merge-base --is-ancestor "$GITHUB_SHA" origin/prod');
  const release = workflow.indexOf('gh release create "$GITHUB_REF_NAME" --verify-tag --latest');
  assert.ok(notes > 0 && prod > notes && release > prod);
  assert.match(workflow, /^ {4}permissions:\n {6}contents: write$/mu);
  assert.match(workflow, /^permissions:\n {2}contents: read$/mu);
});
