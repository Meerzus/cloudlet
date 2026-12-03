import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { cp, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn, spawnSync } from 'node:child_process';
import { chromium, firefox, webkit } from '@playwright/test';
import { defaultCandidateTarball, packageTarballFilename, readPackedManifest } from './local-candidate.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const option = (name) => { const index = process.argv.indexOf(name); return index >= 0 ? resolve(root, process.argv[index + 1]) : undefined; };
const evidencePath = resolve(root, 'artifacts/integration/registry');
await mkdir(evidencePath, { recursive: true });
const readJSON = async (path) => JSON.parse(await readFile(path, 'utf8'));
// The loopback npm registry serves both candidate archives: the Toaster that `shadcn add toaster`
// installs and the bridge the consumer installs next to the color adapters.
const candidate = async (key, name, directory, tarball) => {
  const bytes = await readFile(tarball);
  const manifest = readPackedManifest(tarball);
  assert.equal(manifest.name, name);
  assert.equal(manifest.version, (await readJSON(resolve(root, directory, 'package.json'))).version, 'Repack the current candidates before registry verification');
  assert.equal(manifest.private, undefined);
  return {
    key, tarball, bytes, manifest,
    metadataPath: `/${name}`,
    archivePath: `/npm/${packageTarballFilename(manifest)}`,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    integrity: `sha512-${createHash('sha512').update(bytes).digest('base64')}`,
  };
};
const toast = await candidate('toast', '@cloudlet/toast', 'packages/toast', option('--tarball') ?? await defaultCandidateTarball(root, 'toast'));
const bridge = await candidate('agent', '@cloudlet/agent', 'packages/agent', option('--agent-tarball') ?? await defaultCandidateTarball(root, 'agent'));
const candidates = [toast, bridge];
const { tarball, manifest: packageManifest, archivePath, sha256: tarSha256, integrity } = toast;
const temporary = await mkdtemp(join(tmpdir(), 'cloudlet-registry-'));
const consumer = join(temporary, 'consumer');
const userNpmrc = join(temporary, 'user.npmrc');
await writeFile(userNpmrc, 'registry=https://registry.npmjs.org/\n');
const env = {
  ...process.env,
  CI: '1', NEXT_TELEMETRY_DISABLED: '1',
  npm_config_userconfig: userNpmrc,
  npm_config_cache: join(temporary, 'npm-cache'),
  npm_config_registry: 'https://registry.npmjs.org/',
  npm_config_audit: 'false', npm_config_fund: 'false',
};
// Fixtures never inherit NODE_PATH, which could hide missing consumer dependencies.
delete env.NODE_PATH;
const commands = [];
const run = async (command, args, cwd, label) => {
  console.log(`registry: ${label}`);
  const child = spawn(command, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  child.stdout.on('data', (chunk) => { output += chunk; });
  child.stderr.on('data', (chunk) => { output += chunk; });
  const code = await new Promise((resolveExit, reject) => { child.on('error', reject); child.on('exit', resolveExit); });
  const log = resolve(evidencePath, `${label}.log`);
  await writeFile(log, `$ ${command} ${args.join(' ')}\ncwd=${cwd}\n${output}`);
  commands.push({ label, command, args, exitCode: code, log });
  assert.equal(code, 0, `${label} failed; see ${log}\n${output.slice(-6000)}`);
  return output;
};
const requests = [];
let origin;
const registryServer = createServer(async (request, response) => {
  const path = decodeURIComponent(new URL(request.url, origin).pathname);
  requests.push({ method: request.method, path });
  const metadata = candidates.find((item) => item.metadataPath === path);
  if (metadata) {
    const { manifest } = metadata;
    const version = {
      ...manifest,
      dist: {
        tarball: `${origin}${metadata.archivePath}`,
        integrity: metadata.integrity,
        shasum: createHash('sha1').update(metadata.bytes).digest('hex'),
      },
    };
    response.setHeader('Content-Type', 'application/json');
    response.end(JSON.stringify({ name: manifest.name, 'dist-tags': { latest: manifest.version }, versions: { [manifest.version]: version } }));
    return;
  }
  const archive = candidates.find((item) => item.archivePath === path);
  if (archive) {
    response.setHeader('Content-Type', 'application/octet-stream');
    response.end(archive.bytes);
    return;
  }
  if (['/r/toaster.json', '/r/color-picker.json', '/r/color-palette.json', '/r/onboarding.json', '/r/onboarding-island.json', '/r/notification-center.json', '/r/registry.json'].includes(path)) {
    response.setHeader('Content-Type', 'application/json');
    response.end(await readFile(resolve(root, `registry${path}`)));
    return;
  }
  response.statusCode = 404;
  response.end('Not found');
});
let nextServer;
let nextLog = '';
let failure;
const report = {
  node: process.version,
  npm: spawnSync('npm', ['--version'], { encoding: 'utf8' }).stdout.trim(),
  tarball, tarSha256, integrity,
  agentTarball: bridge.tarball, agentTarSha256: bridge.sha256, agentIntegrity: bridge.integrity,
  consumer,
  shadcn: (await readJSON(resolve(root, 'registry/tooling/node_modules/shadcn/package.json'))).version,
  checks: {}, browsers: [], commands,
};
try {
  await run(process.execPath, [resolve(root, 'scripts/registry-build.mjs')], root, 'build');
  await cp(resolve(root, 'registry/consumer'), consumer, {
    recursive: true,
    filter: (source) => !source.includes('/node_modules') && !source.includes('/.next'),
  });
  await new Promise((resolveListen, reject) => { registryServer.once('error', reject); registryServer.listen(0, '127.0.0.1', resolveListen); });
  origin = `http://127.0.0.1:${registryServer.address().port}`;
  await writeFile(join(consumer, '.npmrc'), `registry=https://registry.npmjs.org/\n@cloudlet:registry=${origin}/\nsave-exact=true\n`);
  await run('npm', ['ci', '--ignore-scripts', '--no-audit', '--no-fund'], consumer, 'consumer-ci');
  const consumerNode = spawnSync('node', ['--version'], { cwd: consumer, env, encoding: 'utf8' }).stdout.trim();
  const consumerNpm = spawnSync('npm', ['--version'], { cwd: consumer, env, encoding: 'utf8' }).stdout.trim();
  assert.equal(consumerNode, process.version, 'Consumer Node must match the configured workspace toolchain');
  assert.equal(consumerNpm, report.npm, 'Consumer npm must match the configured workspace toolchain');
  report.consumerToolchain = { node: consumerNode, npm: consumerNpm };
  assert(!(await readJSON(join(consumer, 'package.json'))).dependencies['@cloudlet/toast']);
  await assert.rejects(realpath(join(consumer, 'node_modules/@cloudlet/toast')));
  report.checks.cleanWithoutRuntime = 'passed';
  await run(process.execPath, [resolve(root, 'registry/tooling/node_modules/shadcn/dist/index.js'), 'add', `${origin}/r/toaster.json`, '--yes', '--overwrite', '--cwd', consumer], consumer, 'shadcn-add');
  const installedManifest = await readJSON(join(consumer, 'node_modules/@cloudlet/toast/package.json'));
  const installedLock = await readJSON(join(consumer, 'package-lock.json'));
  const dependency = installedLock.packages['node_modules/@cloudlet/toast'];
  assert.equal(installedManifest.version, packageManifest.version);
  assert.equal(dependency.integrity, integrity);
  assert.equal(dependency.resolved, `${origin}${archivePath}`);
  assert(requests.some((request) => request.path === archivePath));
  assert(!(await realpath(join(consumer, 'node_modules/@cloudlet/toast'))).startsWith(root));
  assert.equal((await readJSON(join(consumer, 'package.json'))).dependencies['@cloudlet/toast'], packageManifest.version);
  const installedWrapper = await readFile(join(consumer, 'components/ui/toaster.tsx'), 'utf8');
  const installedCss = await readFile(join(consumer, 'components/ui/toaster.css'), 'utf8');
  assert(installedWrapper.startsWith('"use client"'));
  assert(installedWrapper.includes('"@cloudlet/toast/styles.css"'));
  assert(installedWrapper.includes('"./toaster.css"'));
  assert(installedCss.includes('var(--popover'));
  assert.deepEqual((await readJSON(join(consumer, 'tsconfig.json'))).compilerOptions.paths, { '@/*': ['./*'] });
  report.checks.runtimeInstalledFromExactTarballByShadcn = 'passed';
  report.checks.publicImportsAndClientDirective = 'passed';
  report.checks.aliasesAndCss = 'passed';
  // The notification center beside the Toaster: three files under the ui alias, the Toaster's files
  // as they were, and no change to package.json (the toaster item brought @cloudlet/toast at the
  // version the center asks for).
  const dependenciesBeforeCenter = (await readJSON(join(consumer, 'package.json'))).dependencies;
  await assert.rejects(readFile(join(consumer, 'components/ui/notification-center.tsx'), 'utf8'));
  await run(process.execPath, [resolve(root, 'registry/tooling/node_modules/shadcn/dist/index.js'), 'add', `${origin}/r/notification-center.json`, '--yes', '--overwrite', '--cwd', consumer], consumer, 'shadcn-add-notification-center');
  assert.deepEqual((await readJSON(join(consumer, 'package.json'))).dependencies, dependenciesBeforeCenter);
  assert.equal((await readJSON(join(consumer, 'package-lock.json'))).packages['node_modules/@cloudlet/toast'].integrity, integrity);
  assert.equal(await readFile(join(consumer, 'components/ui/toaster.tsx'), 'utf8'), installedWrapper);
  assert.equal(await readFile(join(consumer, 'components/ui/toaster.css'), 'utf8'), installedCss);
  const installedCenter = await readFile(join(consumer, 'components/ui/notification-center.tsx'), 'utf8');
  const installedCenterCss = await readFile(join(consumer, 'components/ui/notification-center.css'), 'utf8');
  const installedCenterButton = await readFile(join(consumer, 'components/ui/notification-center-button.tsx'), 'utf8');
  assert(installedCenterButton.startsWith("'use client'"));
  assert(installedCenter.includes("from './notification-center-button';"));
  assert(installedCenter.startsWith("'use client'"));
  assert(installedCenter.includes("} from '@cloudlet/toast/center';"));
  assert(installedCenter.includes("import '@cloudlet/toast/styles.css';\nimport './notification-center.css';"));
  assert(!installedCenter.includes('@cloudlet/agent'));
  assert(!/from '@cloudlet\/toast'/.test(installedCenter) && !/from '@cloudlet\/toast'/.test(installedCenterButton));
  assert(installedCenterCss.includes('var(--popover') && installedCenterCss.includes('var(--ring'));
  report.checks.notificationCenterInstalledBesideToaster = 'passed';
  // The color palette, which brings the color picker as its registry dependency `@cloudlet/color-picker`:
  // the consumer points the @cloudlet namespace (in the shadcn directory: cloudlet.dev) at this server.
  const componentsJson = await readJSON(join(consumer, 'components.json'));
  await writeFile(join(consumer, 'components.json'), JSON.stringify({ ...componentsJson, registries: { '@cloudlet': `${origin}/r/{name}.json` } }, null, 2) + '\n');
  const dependenciesBeforePalette = (await readJSON(join(consumer, 'package.json'))).dependencies;
  await assert.rejects(readFile(join(consumer, 'components/ui/color-picker/color-picker.tsx'), 'utf8'));
  const requestsBeforePalette = requests.length;
  await run(process.execPath, [resolve(root, 'registry/tooling/node_modules/shadcn/dist/index.js'), 'add', `${origin}/r/color-palette.json`, '--yes', '--overwrite', '--cwd', consumer], consumer, 'shadcn-add-color-palette');
  assert(requests.slice(requestsBeforePalette).some((request) => request.path === '/r/color-picker.json'), 'the palette must fetch the picker as its dependency');
  assert.deepEqual((await readJSON(join(consumer, 'package.json'))).dependencies, dependenciesBeforePalette);
  const installedPalette = await readFile(join(consumer, 'components/ui/color-palette/color-palette.tsx'), 'utf8');
  await readFile(join(consumer, 'components/ui/color-palette/color-palette.css'), 'utf8');
  assert(installedPalette.startsWith("'use client'"));
  assert(installedPalette.includes("import './color-palette.css';"));
  assert(installedPalette.includes("from '@/components/ui/color-picker/color-picker'"));
  report.checks.colorPaletteInstalledWithPickerDependency = 'passed';
  // The color picker came with it: six source files, no dependencies, its own CSS import, the consumer's lib alias.
  const installedPicker = await readFile(join(consumer, 'components/ui/color-picker/color-picker.tsx'), 'utf8');
  for (const file of ['color-picker.css', 'color.ts', 'morph.ts']) await readFile(join(consumer, 'components/ui/color-picker', file), 'utf8');
  assert((await readFile(join(consumer, 'lib/spring.ts'), 'utf8')).includes('export function springRetarget'));
  assert(installedPicker.startsWith("'use client'"));
  assert(installedPicker.includes("import './color-picker.css';"));
  assert(installedPicker.includes("from '@/lib/spring'"));
  report.checks.colorPickerInstalledWithoutDependencies = 'passed';
  // The tour: source files under the ui alias, lib/spring under the lib alias (already there, identical),
  // no change to package.json.
  const dependenciesBeforeOnboarding = (await readJSON(join(consumer, 'package.json'))).dependencies;
  await assert.rejects(readFile(join(consumer, 'components/ui/onboarding/onboarding.tsx'), 'utf8'));
  await run(process.execPath, [resolve(root, 'registry/tooling/node_modules/shadcn/dist/index.js'), 'add', `${origin}/r/onboarding.json`, '--yes', '--overwrite', '--cwd', consumer], consumer, 'shadcn-add-onboarding');
  assert.deepEqual((await readJSON(join(consumer, 'package.json'))).dependencies, dependenciesBeforeOnboarding);
  const installedTour = await readFile(join(consumer, 'components/ui/onboarding/onboarding.tsx'), 'utf8');
  for (const file of ['engine.ts', 'onboarding.css', 'geometry.ts', 'spring-channel.ts', 'storage.ts']) await readFile(join(consumer, 'components/ui/onboarding', file), 'utf8');
  assert(installedTour.startsWith("'use client'"));
  assert(installedTour.includes("import './onboarding.css';"));
  assert(installedTour.includes("from '@/lib/spring'"));
  assert(!installedTour.includes('onboarding-agent'));
  assert((await readFile(join(consumer, 'components/ui/onboarding/spring-channel.ts'), 'utf8')).includes("from '@/lib/spring'"));
  assert((await readFile(join(consumer, 'lib/spring.ts'), 'utf8')).includes('export function springRetarget'));
  report.checks.onboardingInstalledWithoutDependencies = 'passed';
  // The checklist came with the same item: its component imports its own CSS, the tour and the
  // consumer's lib alias, never an adapter; the tour does not import the checklist.
  const installedChecklist = await readFile(join(consumer, 'components/ui/onboarding/checklist.tsx'), 'utf8');
  await readFile(join(consumer, 'components/ui/onboarding/checklist.css'), 'utf8');
  assert(installedChecklist.startsWith("'use client'"));
  assert(installedChecklist.includes("import './checklist.css';"));
  assert(installedChecklist.includes("from './onboarding'"));
  assert(installedChecklist.includes("from '@/lib/spring'"));
  assert(!/-agent['"]/.test(installedChecklist));
  assert(!installedTour.includes('./checklist'));
  report.checks.onboardingChecklistInstalled = 'passed';
  // The tour in the Island: its files beside the tour's folder, the tour through `@cloudlet/onboarding`
  // (the namespace points at this server), and no change to package.json — the toaster item brought
  // @cloudlet/toast at the version the item asks for. The tour's files stay as they were.
  const dependenciesBeforeIsland = (await readJSON(join(consumer, 'package.json'))).dependencies;
  await assert.rejects(readFile(join(consumer, 'components/ui/onboarding-island/onboarding-island.tsx'), 'utf8'));
  const requestsBeforeIsland = requests.length;
  await run(process.execPath, [resolve(root, 'registry/tooling/node_modules/shadcn/dist/index.js'), 'add', `${origin}/r/onboarding-island.json`, '--yes', '--overwrite', '--cwd', consumer], consumer, 'shadcn-add-onboarding-island');
  assert(requests.slice(requestsBeforeIsland).some((request) => request.path === '/r/onboarding.json'), 'the Island tour must fetch the tour as its dependency');
  assert.deepEqual((await readJSON(join(consumer, 'package.json'))).dependencies, dependenciesBeforeIsland);
  assert.equal((await readJSON(join(consumer, 'package-lock.json'))).packages['node_modules/@cloudlet/toast'].integrity, integrity);
  assert.equal(await readFile(join(consumer, 'components/ui/onboarding/onboarding.tsx'), 'utf8'), installedTour);
  assert.equal(await readFile(join(consumer, 'components/ui/onboarding/checklist.tsx'), 'utf8'), installedChecklist);
  const installedIsland = await readFile(join(consumer, 'components/ui/onboarding-island/onboarding-island.tsx'), 'utf8');
  for (const file of ['onboarding-island.css', 'thread.ts']) await readFile(join(consumer, 'components/ui/onboarding-island', file), 'utf8');
  assert(installedIsland.startsWith("'use client'"));
  assert(installedIsland.includes("import './onboarding-island.css';"));
  assert(installedIsland.includes("} from '@cloudlet/toast/guide';"));
  assert(installedIsland.includes("} from '../onboarding/engine';"));
  assert(!/from '\.\.\/onboarding\/onboarding'|-agent['"]/.test(installedIsland), 'the Island tour imports neither the highlight nor an adapter');
  report.checks.onboardingIslandInstalledWithTourDependency = 'passed';
  // The picker, the palette, the tour and the checklist bring their agent bridge adapters. The adapters mirror the bridge's protocol instead of
  // importing @cloudlet/agent, so the consumer has no such package and still typechecks
  // (tsconfig includes every installed file, the adapters among them).
  const installedAdapters = await Promise.all(['color-picker/color-picker-agent.ts', 'color-palette/color-palette-agent.ts', 'onboarding/onboarding-agent.ts', 'onboarding/checklist-agent.ts', 'onboarding-island/onboarding-island-agent.ts'].map((file) => readFile(join(consumer, 'components/ui', file), 'utf8')));
  for (const adapter of installedAdapters) {
    assert(adapter.startsWith("'use client'"));
    assert(!/^(?:import|export) [^'"]*?from ['"]@cloudlet\/agent/m.test(adapter));
  }
  assert(installedAdapters[1].includes("from '@/components/ui/color-picker/color-picker-agent'"));
  assert(installedAdapters[3].includes("from './onboarding-agent'"));
  assert(installedAdapters[4].includes("from '../onboarding/onboarding-agent'"));
  assert(!(await readJSON(join(consumer, 'package.json'))).dependencies['@cloudlet/agent']);
  await assert.rejects(realpath(join(consumer, 'node_modules/@cloudlet/agent')));
  await run('npm', ['run', 'typecheck'], consumer, 'consumer-types-without-bridge');
  report.checks.agentAdaptersWithoutBridgePackage = 'passed';
  // The notification center's page builds too before the bridge exists: nothing it imports needs it.
  await run('npm', ['run', 'build'], consumer, 'consumer-build-without-bridge');
  report.checks.notificationCenterBuildsWithoutBridge = 'passed';
  // Then the app installs the bridge from its archive and adds a route that connects the installed
  // picker and palette to it through their adapters (registry/consumer-bridge, copied over the consumer).
  const requestsBeforeBridge = requests.length;
  await run('npm', ['install', `${bridge.manifest.name}@${bridge.manifest.version}`, '--save-exact', '--ignore-scripts', '--no-audit', '--no-fund'], consumer, 'consumer-install-bridge');
  const bridgeLock = (await readJSON(join(consumer, 'package-lock.json'))).packages['node_modules/@cloudlet/agent'];
  assert.equal((await readJSON(join(consumer, 'node_modules/@cloudlet/agent/package.json'))).version, bridge.manifest.version);
  assert.equal(bridgeLock.integrity, bridge.integrity);
  assert.equal(bridgeLock.resolved, `${origin}${bridge.archivePath}`);
  assert(requests.slice(requestsBeforeBridge).some((request) => request.path === bridge.archivePath));
  assert(!(await realpath(join(consumer, 'node_modules/@cloudlet/agent'))).startsWith(root));
  assert.equal((await readJSON(join(consumer, 'package.json'))).dependencies['@cloudlet/agent'], bridge.manifest.version);
  assert.equal((await readJSON(join(consumer, 'package.json'))).dependencies['@cloudlet/toast'], packageManifest.version);
  await cp(resolve(root, 'registry/consumer-bridge'), consumer, { recursive: true });
  report.checks.bridgeInstalledFromExactTarball = 'passed';
  report.versions = Object.fromEntries(await Promise.all(['next', 'react', 'react-dom', 'typescript', 'tailwindcss'].map(async (name) => [name, (await readJSON(join(consumer, 'node_modules', name, 'package.json'))).version])));
  await run('npm', ['run', 'build'], consumer, 'consumer-build');
  await run('npm', ['run', 'typecheck'], consumer, 'consumer-types');
  report.checks.productionBuild = 'passed';
  report.checks.types = 'passed';
  const reservePort = createServer();
  await new Promise((resolveListen) => { reservePort.listen(0, '127.0.0.1', resolveListen); });
  const nextPort = reservePort.address().port;
  await new Promise((resolveClose) => { reservePort.close(resolveClose); });
  const baseURL = `http://127.0.0.1:${nextPort}`;
  nextServer = spawn(process.execPath, [join(consumer, 'node_modules/next/dist/bin/next'), 'start', '--hostname', '127.0.0.1', '--port', String(nextPort)], { cwd: consumer, env, stdio: ['ignore', 'pipe', 'pipe'] });
  nextServer.stdout.on('data', (chunk) => { nextLog += chunk; });
  nextServer.stderr.on('data', (chunk) => { nextLog += chunk; });
  let html;
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    try { const response = await fetch(baseURL); if (response.ok) { html = await response.text(); break; } } catch {}
    await new Promise((resolveWait) => { setTimeout(resolveWait, 200); });
  }
  assert(html, `production server did not start: ${nextLog}`);
  assert(html.includes('Server rendered without a controller singleton.'));
  assert(!html.includes('class="cloudlet-host'));
  assert(html.includes('aria-label="Pick accent"'));
  // On the server the bell is closed and without a count, and the panel renders nothing: the first
  // client frame matches this HTML.
  const centerHtml = await (await fetch(`${baseURL}/notification-center`)).text();
  const serverBell = centerHtml.match(/<button[^>]*data-slot="notification-center-button"[^>]*>/)?.[0];
  assert(serverBell, 'the server renders the bell');
  for (const attribute of ['aria-label="Notifications"', 'aria-expanded="false"', 'aria-haspopup="dialog"']) assert(serverBell.includes(attribute), `${attribute} in ${serverBell}`);
  assert(!serverBell.includes('disabled'));
  assert(!serverBell.includes('aria-controls'));
  assert(centerHtml.includes('class="notification-center-button-icon"'));
  assert(!centerHtml.includes('notification-center-button-badge'));
  assert(!centerHtml.includes('cloudlet-center'));
  report.checks.productionSSR = 'passed';
  for (const [name, engine] of Object.entries({ chromium, firefox, webkit })) {
    const browser = await engine.launch({ headless: true });
    try {
      const page = await browser.newPage();
      const errors = [];
      page.on('pageerror', (error) => { errors.push(error.message); });
      page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
      await page.goto(baseURL);
      const browserReactVersion = await page.locator('[data-registry-react-version]').getAttribute('data-registry-react-version');
      assert(browserReactVersion, 'Consumer must report the React version observed in its client bundle');
      // The collapsed pill names the record admitted before the provider mounted (hydration done).
      await page.locator('.cloudlet-pill[aria-label="Before provider mount"]').waitFor();
      const host = page.locator('.cloudlet-host');
      assert.equal(await host.count(), 1);
      assert.equal(await host.getAttribute('data-theme'), 'light');
      // The shell path takes the bridged shadcn tokens.
      const path = host.locator('.cloudlet-bg path').first();
      await page.waitForFunction(() => getComputedStyle(document.querySelector('.cloudlet-bg path')).fill === 'rgb(240, 247, 255)');
      const light = await path.evaluate((element) => getComputedStyle(element).fill);
      await page.getByRole('button', { name: 'Toggle theme', exact: true }).click();
      await page.waitForFunction(() => getComputedStyle(document.querySelector('.cloudlet-bg path')).fill === 'rgb(32, 43, 59)');
      assert.equal(await host.getAttribute('data-theme'), 'dark');
      const dark = await path.evaluate((element) => getComputedStyle(element).fill);
      await page.getByRole('button', { name: 'Notify', exact: true }).click();
      await page.locator('.cloudlet-pill[aria-label="Installed wrapper action, 2 notifications"]').waitFor();
      // Open the Island from the pill, close the current slide: the older record becomes current.
      await page.locator('.cloudlet-pill').click();
      await page.getByRole('region', { name: 'Current notifications', exact: true }).getByRole('heading', { name: 'Installed wrapper action', exact: true }).waitFor();
      await page.getByRole('button', { name: 'Close notification', exact: true }).click();
      await page.getByRole('region', { name: 'Current notifications', exact: true }).getByRole('heading', { name: 'Before provider mount', exact: true }).waitFor();
      await page.waitForFunction(() => {
        const shell = document.querySelector('.cloudlet-stack > .cloudlet-shell');
        const snapshots = document.querySelectorAll('.cloudlet-exit, .cloudlet-slide-out, .cloudlet-chrome-out, .cloudlet-heading-out, .cloudlet-body-out');
        return shell && getComputedStyle(shell).opacity === '1' && [...snapshots].every((element) => element.childElementCount === 0);
      });
      // The installed color picker (the page is dark by now): opens with focus in the area, reads the
      // shadcn tokens, moves on the keyboard, closes on Escape back to its swatch; the inline panel feeds a form.
      const swatch = page.getByRole('button', { name: 'Pick accent', exact: true });
      await swatch.click();
      const picker = page.getByRole('dialog', { name: 'Accent picker', exact: true });
      await picker.waitFor();
      await page.waitForFunction(() => document.activeElement?.classList.contains('color-picker-area'));
      assert.equal(await picker.getByRole('textbox', { name: 'Color value', exact: true }).inputValue(), '#245cdb');
      const pickerBackground = await picker.evaluate((element) => getComputedStyle(element).backgroundColor);
      assert.equal(pickerBackground, 'rgb(17, 19, 24)');
      await picker.getByRole('slider', { name: 'Hue', exact: true }).press('ArrowRight');
      await page.waitForFunction(() => document.querySelector('[data-registry-color]')?.textContent !== '#245cdb');
      const picked = await page.locator('[data-registry-color]').textContent();
      assert.match(picked, /^#[\da-f]{6}$/);
      // The evidence shows the settled panel, not a frame of the morph.
      await page.waitForFunction(() => document.querySelector('.color-picker').getAnimations({ subtree: true }).every((animation) => animation.playState !== 'running'));
      const fieldBackground = await picker.getByRole('textbox', { name: 'Color value', exact: true }).evaluate((element) => getComputedStyle(element).backgroundColor);
      await page.screenshot({ path: resolve(evidencePath, `${name}-color-picker.png`), fullPage: true });
      await page.keyboard.press('Escape');
      await picker.waitFor({ state: 'detached' });
      assert(await swatch.evaluate((element) => element === document.activeElement));
      const inline = page.getByRole('form', { name: 'Inline picker form', exact: true });
      const field = inline.locator('input[type="hidden"][name="accent"]');
      const inlineBefore = await field.inputValue();
      assert.match(inlineBefore, /^oklch\(/);
      await inline.getByRole('slider', { name: 'Inline opacity', exact: true }).press('ArrowLeft');
      await page.waitForFunction((before) => document.querySelector('input[name="accent"]').value !== before, inlineBefore);
      const inlineAfter = await field.inputValue();
      assert.match(inlineAfter, /^oklch\(.+ \/ 0\.\d+\)$/);
      // The installed palette: one Tab stop, the add button opens the new color's picker, Escape returns to
      // its swatch, Delete removes it and hands the focus on; one hidden input per color travels with the form.
      const palette = page.getByRole('group', { name: 'Accent palette', exact: true });
      const paletteSwatches = palette.getByRole('button', { name: /^Color \d of \d, / });
      assert.equal(await paletteSwatches.count(), 2);
      assert.equal(await palette.locator('[tabindex="0"]').count(), 1);
      await palette.getByRole('button', { name: 'Add color', exact: true }).click();
      const palettePicker = page.getByRole('dialog', { name: 'Palette picker', exact: true });
      await palettePicker.waitFor();
      await page.waitForFunction(() => document.activeElement?.classList.contains('color-picker-area'));
      await page.waitForFunction(() => document.querySelector('[data-registry-palette]')?.textContent?.split(' ').length === 3);
      await page.waitForFunction(() => document.querySelector('[aria-label="Accent palette"]').getAnimations({ subtree: true }).every((animation) => animation.playState !== 'running'));
      await page.screenshot({ path: resolve(evidencePath, `${name}-color-palette.png`), fullPage: true });
      await page.keyboard.press('Escape');
      await palettePicker.waitFor({ state: 'detached' });
      const third = paletteSwatches.nth(2);
      assert(await third.evaluate((element) => element === document.activeElement));
      const paletteAdded = await page.locator('[data-registry-palette]').textContent();
      assert.equal(await page.locator('form[aria-label="Palette form"] input[type="hidden"][name="palette"]').count(), 3);
      await page.keyboard.press('Delete');
      await page.waitForFunction(() => document.querySelector('[data-registry-palette]')?.textContent?.split(' ').length === 2);
      assert(await paletteSwatches.nth(1).evaluate((element) => element === document.activeElement));
      await page.keyboard.press('ArrowLeft');
      assert(await paletteSwatches.nth(0).evaluate((element) => element === document.activeElement));
      const paletteAfter = await page.locator('[data-registry-palette]').textContent();
      assert.equal(paletteAfter, '#ff6a3d #2f8f9d');
      assert.equal(await page.locator('form[aria-label="Palette form"] input[type="hidden"][name="palette"]').count(), 2);
      // The installed tour: it opens from its button into the top layer with focus in the pill and "1/3",
      // Next shows "2/3", a press on the dimmed page beside the target changes nothing, Esc skips and
      // the focus returns to the button that opened it.
      const tourButton = page.getByRole('button', { name: 'Start tour', exact: true });
      await tourButton.scrollIntoViewIfNeeded();
      // Opened by a mouse press: WebKit does not focus the pressed button, and the tour still gives the
      // focus back to it.
      await tourButton.click();
      const tourPill = page.getByRole('dialog', { name: 'Start here', exact: true });
      await tourPill.waitFor();
      const tourCount = page.locator('.onboarding-sizer > .onboarding-text .onboarding-count');
      await page.waitForFunction(() => document.querySelector('.onboarding-sizer > .onboarding-text .onboarding-count')?.textContent === '1/3');
      assert(await page.locator('.onboarding').evaluate((element) => !('popover' in HTMLElement.prototype) || element.matches(':popover-open')));
      await page.waitForFunction(() => document.querySelector('.onboarding-pill')?.contains(document.activeElement));
      await tourPill.getByRole('button', { name: 'Next', exact: true }).click();
      await page.getByRole('dialog', { name: 'Your notes', exact: true }).waitFor();
      await page.waitForFunction(() => document.querySelector('.onboarding-sizer > .onboarding-text .onboarding-count')?.textContent === '2/3');
      // The evidence shows the settled cutout and pill: the ring stands around the step's target, the
      // blur swap has left, nothing in the layer animates and the ring's path and the pill hold for a few
      // frames (the cutout starts moving a moment after the text, so stillness alone is not enough).
      // page.evaluate awaits the promise (waitForFunction with an interval would take the promise itself as truthy).
      const settledTour = (target) => page.evaluate((selector) => new Promise((resolveSettled) => {
        const layer = document.querySelector('.onboarding');
        const ring = document.querySelector('.onboarding-ring');
        const pill = document.querySelector('.onboarding-pill');
        const goal = document.querySelector(selector)?.getBoundingClientRect();
        if (!layer || !ring || !pill || !goal) { resolveSettled(false); return; }
        const box = ring.getBoundingClientRect();
        const around = box.left <= goal.left && box.top <= goal.top && box.right >= goal.right && box.bottom >= goal.bottom && box.width - goal.width < 24 && box.height - goal.height < 24;
        const quiet = document.querySelector('.onboarding-leaving')?.childElementCount === 0 && layer.getAnimations({ subtree: true }).every((animation) => animation.playState !== 'running');
        if (!around || !quiet) { resolveSettled(false); return; }
        const read = () => `${ring.getAttribute('d')}|${pill.style.transform}|${pill.style.width}|${pill.style.height}`;
        const first = read();
        let frames = 0;
        const tick = () => { if (read() !== first) { resolveSettled(false); return; } if (++frames >= 10) { resolveSettled(true); return; } requestAnimationFrame(tick); };
        requestAnimationFrame(tick);
      }), target);
      const settleTour = async (target) => {
        const deadline = Date.now() + 10000;
        while (!(await settledTour(target))) {
          assert(Date.now() < deadline, `the tour did not settle on ${target}`);
          await page.waitForTimeout(100);
        }
      };
      await settleTour('[data-tour="notes"]');
      const viewport = page.viewportSize();
      await page.mouse.click(8, viewport.height - 8);
      await settleTour('[data-tour="notes"]');
      assert.equal(await tourCount.textContent(), '2/3');
      assert.equal(await page.locator('[data-registry-onboarding]').textContent(), 'not finished');
      const tourColors = await page.locator('.onboarding-pill').evaluate((element) => ({ background: getComputedStyle(element).backgroundColor, color: getComputedStyle(element).color }));
      await page.screenshot({ path: resolve(evidencePath, `${name}-onboarding.png`) });
      await page.keyboard.press('Escape');
      await page.locator('.onboarding').waitFor({ state: 'detached' });
      assert.equal(await page.locator('[data-registry-onboarding]').textContent(), 'skipped notes');
      assert(await tourButton.evaluate((element) => element === document.activeElement));
      assert.deepEqual(errors, []);
      await page.screenshot({ path: resolve(evidencePath, `${name}-dark.png`), fullPage: true });
      // A step that goes on by a real press (registry/consumer/app/onboarding-menu-demo.tsx): File's own
      // handler toggles its menu and the next step's `before` opens it. A browser renders between the
      // listeners of a real press (jsdom does not), so a tour that moved on inside its own listener
      // would have the menu opened by `before` and closed by File's handler right after. The tour must
      // move on once the press has reached File's handler: the menu stays open, the cutout on Export.
      const menuStart = page.getByRole('button', { name: 'Start menu tour', exact: true });
      await menuStart.scrollIntoViewIfNeeded();
      await menuStart.click();
      await page.getByRole('dialog', { name: 'The File menu', exact: true }).waitFor();
      await settleTour('button[aria-haspopup="menu"]');
      const fileButton = page.locator('button[aria-haspopup="menu"]');
      assert.equal(await fileButton.getAttribute('aria-expanded'), 'false');
      await fileButton.click();
      await page.getByRole('dialog', { name: 'Export', exact: true }).waitFor();
      await settleTour('[data-tour="menu-export"]');
      assert.equal(await fileButton.getAttribute('aria-expanded'), 'true', 'the menu that the next step opened stays open after the press on File');
      assert(await page.locator('[data-tour="menu-export"]').isVisible());
      assert.equal(await tourCount.textContent(), '2/2');
      await page.screenshot({ path: resolve(evidencePath, `${name}-onboarding-menu.png`) });
      await page.keyboard.press('Escape');
      await page.locator('.onboarding').waitFor({ state: 'detached' });
      assert.equal(await page.locator('[data-registry-onboarding-menu]').textContent(), 'skipped export');
      assert.equal(await fileButton.getAttribute('aria-expanded'), 'false');
      assert.deepEqual(errors, []);
      // The tour across pages (registry/consumer/app/onboarding-pages.tsx): mounted in the root layout,
      // its second step changes the page with router.push in before; Next takes the person to
      // /onboarding-pages and the tour goes on there with "2/3" on the new page's target.
      const pagesButton = page.getByRole('button', { name: 'Start pages tour', exact: true });
      await pagesButton.scrollIntoViewIfNeeded();
      await pagesButton.click();
      const pagesPill = page.getByRole('dialog', { name: 'A tour across pages', exact: true });
      await pagesPill.waitFor();
      await page.waitForFunction(() => document.querySelector('.onboarding-sizer > .onboarding-text .onboarding-count')?.textContent === '1/3');
      await settleTour('[data-tour="pages-start"]');
      await pagesPill.getByRole('button', { name: 'Next', exact: true }).click();
      await page.waitForURL(`${baseURL}/onboarding-pages`);
      await page.getByRole('dialog', { name: 'Your report', exact: true }).waitFor();
      await page.waitForFunction(() => document.querySelector('.onboarding-sizer > .onboarding-text .onboarding-count')?.textContent === '2/3');
      await settleTour('[data-tour="pages-report"]');
      assert(await page.locator('.onboarding').evaluate((element) => !element.hasAttribute('data-pending')));
      assert.equal(await page.locator('[data-registry-onboarding-pages]').textContent(), 'not finished');
      assert.deepEqual(errors, []);
      await page.screenshot({ path: resolve(evidencePath, `${name}-onboarding-pages.png`) });
      await page.keyboard.press('Escape');
      await page.locator('.onboarding').waitFor({ state: 'detached' });
      assert.equal(await page.locator('[data-registry-onboarding-pages]').textContent(), 'skipped report');
      assert.equal(new URL(page.url()).pathname, '/onboarding-pages');
      assert.deepEqual(errors, []);
      // The bridge route: the installed adapters put the picker and the palette into the snapshot of
      // the bridge installed from its archive, and steps through the bridge change what they show.
      await page.goto(`${baseURL}/bridge`);
      await page.waitForFunction(() => window.cloudletAgent?.snapshot().length === 4);
      const bridgeSnapshot = await page.evaluate(() => {
        const changes = [];
        window.cloudletAgent.subscribe((batch) => { changes.push(...batch); });
        window.registryBridgeChanges = changes;
        return window.cloudletAgent.snapshot();
      });
      const pickerEntry = bridgeSnapshot.find((entry) => entry.ref === 'accent');
      assert.deepEqual({ ...pickerEntry, formats: [...pickerEntry.formats], actions: [...pickerEntry.actions] }, { ref: 'accent', component: 'color-picker', actions: ['set'], label: 'Accent color', value: '#245cdb', format: 'hex', formats: ['hex', 'rgb', 'hsl', 'oklch'], alpha: false });
      const paletteEntry = bridgeSnapshot.find((entry) => entry.ref === 'palette');
      assert.equal(paletteEntry.component, 'color-palette');
      assert.deepEqual([...paletteEntry.colors], ['#ff6a3d', '#2f8f9d']);
      const pickerStep = await page.evaluate(() => window.cloudletAgent.act({ steps: [{ ref: 'accent', action: 'set', args: ['rgb(255 0 0)'] }] }));
      assert.deepEqual(pickerStep, { ok: true, steps: [{ step: 0, ref: 'accent', result: '#ff0000' }] });
      await page.waitForFunction(() => document.querySelector('[data-bridge-color]')?.textContent === '#ff0000');
      const paletteStep = await page.evaluate(() => window.cloudletAgent.act({ steps: [{ ref: 'palette', action: 'add', args: ['#00ff00'] }] }));
      assert.deepEqual(paletteStep, { ok: true, steps: [{ step: 0, ref: 'palette', result: ['#ff6a3d', '#2f8f9d', '#00ff00'] }] });
      await page.waitForFunction(() => document.querySelector('[data-bridge-palette]')?.textContent === '#ff6a3d #2f8f9d #00ff00');
      const bridgeAfter = await page.evaluate(() => ({
        picker: window.cloudletAgent.snapshot().find((entry) => entry.ref === 'accent').value,
        palette: [...window.cloudletAgent.snapshot().find((entry) => entry.ref === 'palette').colors],
        changes: window.registryBridgeChanges.map(({ ref, key, value, previous, source }) => ({ ref, key, value, previous, source })),
      }));
      assert.equal(bridgeAfter.picker, '#ff0000');
      assert.deepEqual(bridgeAfter.palette, ['#ff6a3d', '#2f8f9d', '#00ff00']);
      assert.deepEqual(bridgeAfter.changes.map(({ ref, source }) => ({ ref, source })), [{ ref: 'accent', source: 'agent' }, { ref: 'palette', source: 'agent' }]);
      // The tour through its adapter: its record in the snapshot, `start` through `act` opens it on the
      // page, and the bridge hears the change with the source `agent`.
      const tourEntry = bridgeSnapshot.find((entry) => entry.ref === 'onboarding');
      assert.deepEqual({ ...tourEntry, actions: [...tourEntry.actions], steps: tourEntry.steps.map((entry) => ({ ...entry })) }, {
        ref: 'onboarding', component: 'onboarding', actions: ['start'], label: 'Bridge tour', open: false, step: null,
        steps: [{ id: 'colors', title: 'Your colors', body: 'The accent and the palette live here.', waitsForPerson: false }, { id: 'finish', title: 'That is all', body: null, waitsForPerson: false }],
        remind: null,
        waiting: null,
      });
      const changesBeforeTour = await page.evaluate(() => window.registryBridgeChanges.length);
      const tourStep = await page.evaluate(() => window.cloudletAgent.act({ steps: [{ ref: 'onboarding', action: 'start' }] }));
      assert.deepEqual(tourStep, { ok: true, steps: [{ step: 0, ref: 'onboarding', result: { open: true, step: 'colors' } }] });
      await page.getByRole('dialog', { name: 'Your colors', exact: true }).waitFor();
      await page.waitForFunction(() => document.querySelector('[data-bridge-tour-open]')?.textContent === 'true');
      const tourAfter = await page.evaluate((from) => {
        const entry = window.cloudletAgent.snapshot().find((item) => item.ref === 'onboarding');
        return { open: entry.open, step: entry.step, actions: [...entry.actions], changes: window.registryBridgeChanges.slice(from).map(({ ref, key, value, previous, source }) => ({ ref, key, value, previous, source })) };
      }, changesBeforeTour);
      assert.deepEqual({ open: tourAfter.open, step: tourAfter.step }, { open: true, step: 'colors' });
      // An open tour on its first step offers what moves it: no back.
      assert.deepEqual(tourAfter.actions, ['next', 'go', 'close']);
      assert(tourAfter.changes.length > 0 && tourAfter.changes.every((change) => change.ref === 'onboarding' && change.source === 'agent'), JSON.stringify(tourAfter.changes));
      assert(tourAfter.changes.some((change) => change.key === 'open' && change.value === true));
      // The checklist through its adapter: its record in the snapshot (open on its own, folded, nothing
      // done), `expand` through `act` opens the panel on the page, and the bridge hears it from `agent`.
      const checklistEntry = await page.evaluate(() => {
        const entry = window.cloudletAgent.snapshot().find((item) => item.ref === 'checklist');
        return entry && { ...entry, actions: [...entry.actions], tasks: entry.tasks.map((task) => ({ ...task })) };
      });
      assert.deepEqual(checklistEntry, {
        ref: 'checklist', component: 'onboarding-checklist', actions: ['expand', 'show'], label: 'Bridge checklist', open: true, expanded: false, active: null, done: 0, total: 2,
        tasks: [{ id: 'colors', task: 'Pick your colors', title: 'Your colors', body: null, done: false }, { id: 'read', task: 'Read the basics', title: 'Read the basics', body: 'Done marks it.', done: false }],
      });
      const changesBeforeChecklist = await page.evaluate(() => window.registryBridgeChanges.length);
      const checklistStep = await page.evaluate(() => window.cloudletAgent.act({ steps: [{ ref: 'checklist', action: 'expand' }] }));
      assert.deepEqual(checklistStep, { ok: true, steps: [{ step: 0, ref: 'checklist', result: { expanded: true, active: null, done: 0 } }] });
      await page.waitForFunction(() => document.querySelector('.onboarding-checklist-pill')?.getAttribute('aria-expanded') === 'true');
      const checklistChanges = await page.evaluate((from) => window.registryBridgeChanges.slice(from).filter((change) => change.ref === 'checklist').map(({ ref, key, value, previous, source }) => ({ ref, key, value, previous, source })), changesBeforeChecklist);
      assert.deepEqual(checklistChanges, [{ ref: 'checklist', key: 'expanded', value: true, previous: false, source: 'agent' }]);
      assert.deepEqual(errors, []);
      await page.screenshot({ path: resolve(evidencePath, `${name}-bridge.png`), fullPage: true });
      // The installed checklist (registry/consumer/app/onboarding-checklist-demo.tsx): the pill grows
      // into the list, a press on a task folds it and rings the task's target with the page live, a
      // press on the target marks it ("1/2") and the list comes back with focus on the next task, and
      // after a reload the record keeps it done and the list open as the person left it.
      await page.goto(baseURL);
      const checklistPill = page.getByRole('button', { name: 'Get started, 0 of 2 done', exact: true });
      await checklistPill.waitFor();
      assert.equal(await page.locator('.onboarding-checklist-count').textContent(), '0/2');
      await checklistPill.click();
      await page.waitForFunction(() => document.querySelector('.onboarding-checklist-pill')?.getAttribute('aria-expanded') === 'true');
      const checklistPanel = page.getByRole('region', { name: 'Get started', exact: true });
      await checklistPanel.getByRole('button', { name: 'Create a project', exact: true }).click();
      await page.getByRole('dialog', { name: 'Create a project', exact: true }).waitFor();
      await page.waitForFunction(() => document.querySelector('.onboarding-checklist-pill')?.getAttribute('aria-expanded') === 'false');
      await settleTour('[data-checklist="create"]');
      await page.screenshot({ path: resolve(evidencePath, `${name}-checklist-show.png`) });
      await page.locator('[data-checklist="create"]').click();
      await page.locator('.onboarding').waitFor({ state: 'detached' });
      await page.getByRole('button', { name: 'Get started, 1 of 2 done', exact: true }).waitFor();
      await page.waitForFunction(() => document.querySelector('.onboarding-checklist-count')?.textContent === '1/2');
      assert.equal(await page.locator('[data-registry-checklist-projects]').textContent(), '1');
      await page.waitForFunction(() => document.querySelector('.onboarding-checklist-pill')?.getAttribute('aria-expanded') === 'true');
      await page.waitForFunction(() => document.activeElement?.matches('.onboarding-checklist-task[data-next]') && document.activeElement.textContent.includes('Read the basics'));
      await page.reload();
      await page.waitForFunction(() => document.querySelector('.onboarding-checklist-count')?.textContent === '1/2');
      await page.waitForFunction(() => document.querySelector('.onboarding-checklist-pill')?.getAttribute('aria-expanded') === 'true');
      const doneTask = checklistPanel.getByRole('button', { name: 'Create a project, done', exact: true });
      assert.equal(await doneTask.getAttribute('aria-disabled'), 'true');
      assert.equal(await checklistPanel.getByRole('button', { name: 'Read the basics', exact: true }).getAttribute('aria-disabled'), null);
      await page.waitForFunction(() => document.querySelector('.onboarding-checklist').getAnimations({ subtree: true }).every((animation) => animation.playState !== 'running'));
      assert.deepEqual(errors, []);
      await page.screenshot({ path: resolve(evidencePath, `${name}-checklist.png`) });
      // The installed tour in the Island (registry/consumer/app/onboarding-island): a press opens it in the
      // Island of the page's Toaster with focus in it and "1/3", a ring settles on the target, Next moves
      // the ring to the next target, the page under it stays pressable and a notification sent mid-tour
      // waits, Esc skips, the layer leaves and the notification shows in the Island.
      await page.goto(`${baseURL}/onboarding-island`);
      const islandStart = page.getByRole('button', { name: 'Start Island tour', exact: true });
      await page.waitForFunction(() => document.querySelector('[data-island-tour="start"]')?.disabled === false);
      await islandStart.click();
      const islandGuide = page.getByRole('region', { name: 'Island tour', exact: true });
      await islandGuide.waitFor();
      const islandCounter = islandGuide.locator('.cloudlet-guide-counter');
      await page.waitForFunction(() => document.querySelector('.cloudlet-guide .cloudlet-guide-counter')?.textContent === '1/3');
      await page.waitForFunction(() => document.querySelector('.cloudlet-guide')?.contains(document.activeElement));
      // At rest: the layer is open with the ring lit around the step's target, nothing in it animates and
      // the ring's and the thread's paths hold for a few frames.
      const settledIsland = (target) => page.evaluate((selector) => new Promise((resolveSettled) => {
        const layer = document.querySelector('.onboarding-island');
        const ring = document.querySelector('.onboarding-island-ring');
        const thread = document.querySelector('.onboarding-island-thread');
        const goal = document.querySelector(selector)?.getBoundingClientRect();
        if (!layer || !ring || !goal || layer.dataset.state !== 'open' || !layer.hasAttribute('data-lit') || layer.hasAttribute('data-away')) { resolveSettled(false); return; }
        const box = ring.getBoundingClientRect();
        const around = box.left <= goal.left && box.top <= goal.top && box.right >= goal.right && box.bottom >= goal.bottom && box.width - goal.width < 24 && box.height - goal.height < 24;
        if (!around || layer.getAnimations({ subtree: true }).some((animation) => animation.playState === 'running')) { resolveSettled(false); return; }
        const read = () => `${ring.getAttribute('d')}|${thread?.getAttribute('d')}`;
        const first = read();
        let frames = 0;
        const tick = () => { if (read() !== first) { resolveSettled(false); return; } if (++frames >= 10) { resolveSettled(true); return; } requestAnimationFrame(tick); };
        requestAnimationFrame(tick);
      }), target);
      const settleIsland = async (target) => {
        const deadline = Date.now() + 10000;
        while (!(await settledIsland(target))) {
          assert(Date.now() < deadline, `the Island tour did not settle on ${target}`);
          await page.waitForTimeout(100);
        }
      };
      await settleIsland('[data-island-tour="start"]');
      await islandGuide.getByRole('button', { name: 'Next', exact: true }).click();
      await page.waitForFunction(() => document.querySelector('.cloudlet-guide .cloudlet-guide-counter')?.textContent === '2/3');
      await settleIsland('[data-island-tour="notes"]');
      await page.getByRole('button', { name: 'Send a notification', exact: true }).click();
      // The notification waits: the tour keeps the Island on its step and the pill stays folded away
      // (the host keeps its element, zero wide, until the Island is free).
      await page.waitForTimeout(400);
      assert.equal(await islandCounter.textContent(), '2/3');
      assert(await page.evaluate(() => [...document.querySelectorAll('.cloudlet-host .cloudlet-pill')].every((pill) => pill.getBoundingClientRect().width < 1)), 'the pill shows while the tour holds the Island');
      assert.equal(await page.locator('[data-registry-onboarding-island]').textContent(), 'not finished');
      await settleIsland('[data-island-tour="notes"]');
      const islandRing = await page.locator('.onboarding-island-ring').evaluate((element) => getComputedStyle(element).stroke);
      await page.screenshot({ path: resolve(evidencePath, `${name}-onboarding-island.png`) });
      await islandGuide.getByRole('button', { name: 'Next', exact: true }).focus();
      await page.keyboard.press('Escape');
      await islandGuide.waitFor({ state: 'detached' });
      await page.locator('.onboarding-island').waitFor({ state: 'detached' });
      assert.equal(await page.locator('[data-registry-onboarding-island]').textContent(), 'skipped notes');
      await page.waitForFunction(() => [...document.querySelectorAll('.cloudlet-host .cloudlet-pill[aria-label="Sent during the tour"]')].some((pill) => pill.getBoundingClientRect().width > 40));
      assert.deepEqual(errors, []);
      await page.screenshot({ path: resolve(evidencePath, `${name}-onboarding-island-after.png`) });
      // The installed notification center (registry/consumer/app/notification-center) over the page's
      // own list: a notification the app receives counts 1 unread on the bell, the bell opens the
      // panel with it and the app marks it read (the count goes), Escape closes it with the focus on
      // the bell, and the Toaster never shows it.
      await page.goto(`${baseURL}/notification-center`);
      const bell = page.locator('[data-slot="notification-center-button"]');
      const bellState = () => bell.evaluate((element) => ({ label: element.getAttribute('aria-label'), expanded: element.getAttribute('aria-expanded'), badge: element.querySelector('.notification-center-button-count')?.textContent ?? null }));
      assert.deepEqual(await bellState(), { label: 'Notifications', expanded: 'false', badge: null });
      // A click before hydration does nothing: press again until the app has the notification.
      const receive = page.getByRole('button', { name: 'Receive a notification', exact: true });
      const receiveDeadline = Date.now() + 10000;
      while ((await bell.getAttribute('aria-label')) !== 'Notifications, 1 unread') {
        assert(Date.now() < receiveDeadline, 'the notification never reached the bell');
        await receive.click();
        await page.waitForTimeout(100);
      }
      const centerAdded = await bellState();
      assert.deepEqual(centerAdded, { label: 'Notifications, 1 unread', expanded: 'false', badge: '1' });
      assert.equal(await page.locator('.cloudlet-pill').count(), 0);
      // The panel slides in on a spring: at rest, its first card (or empty line) stands where the
      // column puts it and holds there for a few frames.
      // page.evaluate awaits the promise, as for the tour above.
      const settledCenter = () => page.evaluate(() => new Promise((resolveSettled) => {
        const shift = () => {
          const root = document.querySelector('[data-cloudlet-center]');
          const stack = root?.querySelector('.cloudlet-center-stack');
          const first = root?.querySelector('.cloudlet-center-list > li, .cloudlet-center-empty');
          if (!stack || !first) return null;
          return Math.round(first.getBoundingClientRect().left - stack.getBoundingClientRect().left - parseFloat(getComputedStyle(stack).paddingLeft));
        };
        // Where the first card stands on the screen: it holds still once the whole panel is at rest.
        const place = () => { const box = document.querySelector('[data-cloudlet-center] .cloudlet-center-list > li, [data-cloudlet-center] .cloudlet-center-empty')?.getBoundingClientRect(); return box ? `${box.left}|${box.top}|${box.width}` : null; };
        const first = place();
        let frames = 0;
        const tick = () => { if (shift() !== 0 || place() !== first) { resolveSettled(false); return; } if (++frames >= 10) { resolveSettled(true); return; } requestAnimationFrame(tick); };
        requestAnimationFrame(tick);
      }));
      const settleCenter = async () => {
        const deadline = Date.now() + 10000;
        while (!(await settledCenter())) {
          assert(Date.now() < deadline, 'the notification center did not settle');
          await page.waitForTimeout(100);
        }
      };
      await bell.click();
      const centerDialog = page.getByRole('dialog', { name: 'Notifications', exact: true });
      await centerDialog.waitFor();
      await page.waitForFunction(() => document.activeElement?.matches('[data-cloudlet-center] h2'));
      assert.equal(await page.evaluate(() => document.activeElement.textContent), 'Notifications');
      await centerDialog.getByRole('heading', { name: 'Invoice paid', exact: true }).waitFor();
      await page.waitForFunction(() => document.querySelector('[data-slot="notification-center-button"]')?.getAttribute('aria-label') === 'Notifications');
      const centerOpened = await bellState();
      assert.deepEqual(centerOpened, { label: 'Notifications', expanded: 'true', badge: null });
      assert.equal(await bell.getAttribute('aria-controls'), await page.locator('[data-cloudlet-center]').getAttribute('id'));
      await page.keyboard.press('Escape');
      await centerDialog.waitFor({ state: 'hidden' });
      await page.waitForFunction(() => document.activeElement?.matches('[data-slot="notification-center-button"]'));
      assert.equal(await bell.getAttribute('aria-expanded'), 'false');
      await bell.click();
      await centerDialog.getByRole('heading', { name: 'Invoice paid', exact: true }).waitFor();
      // The evidence shows the settled panel with the notification.
      await settleCenter();
      await page.screenshot({ path: resolve(evidencePath, `${name}-notification-center.png`) });
      await page.keyboard.press('Escape');
      await centerDialog.waitFor({ state: 'hidden' });
      await page.waitForFunction(() => document.activeElement?.matches('[data-slot="notification-center-button"]'));
      assert.deepEqual(errors, []);
      report.browsers.push({ name, version: browser.version(), browserReactVersion, status: 'passed', beforeMount: 'passed', hydrationErrors: errors, explicitRuntimeCss: 'passed', light, dark, wrapperContext: 'passed', settledTransition: 'passed', colorPicker: { pickerBackground, fieldBackground, picked, inlineBefore, inlineAfter }, colorPalette: { added: paletteAdded, after: paletteAfter }, bridge: { snapshot: bridgeSnapshot, pickerStep, paletteStep, after: bridgeAfter, tourStep, tourAfter, checklistEntry, checklistStep, checklistChanges }, notificationCenter: { added: centerAdded, opened: centerOpened, readOnOpen: 'passed', focusBackOnEscape: 'passed' }, onboarding: { colors: tourColors, finish: 'skipped notes', advanceOnPress: { menu: 'open', cutout: 'Export', finish: 'skipped export' }, acrossPages: { url: '/onboarding-pages', count: '2/3', finish: 'skipped report' }, checklist: { marked: '1/2', afterReload: '1/2' } }, onboardingIsland: { ring: islandRing, finish: 'skipped notes', notificationWaited: 'passed' } });
      await page.close();
    } finally { await browser.close(); }
  }
  report.checks.browserThemeHydration = 'passed';
  report.checks.colorPickerInBrowsers = 'passed';
  report.checks.colorPaletteInBrowsers = 'passed';
  report.checks.colorAdaptersOnBridgeInBrowsers = 'passed';
  report.checks.onboardingInBrowsers = 'passed';
  report.checks.onboardingAcrossPages = 'passed';
  report.checks.onboardingAdapterOnBridgeInBrowsers = 'passed';
  report.checks.onboardingChecklistInBrowsers = 'passed';
  report.checks.onboardingChecklistAdapterOnBridgeInBrowsers = 'passed';
  report.checks.onboardingIslandInBrowsers = 'passed';
  report.checks.notificationCenterInBrowsers = 'passed';
  await cp(join(consumer, 'package-lock.json'), resolve(evidencePath, 'installed-package-lock.json'));
  await cp(join(consumer, 'package.json'), resolve(evidencePath, 'installed-package.json'));
  await cp(join(consumer, 'components'), resolve(evidencePath, 'installed-components'), { recursive: true });
  await cp(join(consumer, 'lib'), resolve(evidencePath, 'installed-lib'), { recursive: true });
} catch (error) {
  failure = error;
  report.error = error.stack;
} finally {
  if (nextServer) {
    nextServer.kill('SIGTERM');
    await new Promise((resolveExit) => { if (nextServer.exitCode !== null) resolveExit(); else nextServer.once('exit', resolveExit); });
  }
  await new Promise((resolveClose) => { registryServer.close(resolveClose); });
  await writeFile(resolve(evidencePath, 'next-start.log'), nextLog);
  report.registryRequests = requests;
  report.status = failure ? 'failed' : 'passed';
  await writeFile(resolve(evidencePath, 'check.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify({ status: report.status, tarSha256, agentTarSha256: bridge.sha256, checks: report.checks, browsers: report.browsers, consumer, evidence: resolve(evidencePath, 'check.json') }, null, 2));
  if (!failure && !process.argv.includes('--keep')) await rm(temporary, { recursive: true, force: true });
}
if (failure) throw failure;
