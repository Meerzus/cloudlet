import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { copyFile, readFile, mkdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(resolve(root, 'registry/tooling/package.json'));
const Ajv = require('ajv');
const readJSON = async (path) => JSON.parse(await readFile(resolve(root, path), 'utf8'));
const itemSchema = await readJSON('registry/schema/registry-item.json');
const catalogSchema = await readJSON('registry/schema/registry.json');
const ajv = new Ajv({ allErrors: true, strict: false });
ajv.addMetaSchema({ ...require('ajv/dist/refs/json-schema-draft-07.json'), $id: 'https://json-schema.org/draft-07/schema#' });
ajv.addSchema(itemSchema, 'https://ui.shadcn.com/schema/registry-item.json');
const validateCatalog = ajv.compile(catalogSchema);
const validateItem = ajv.getSchema('https://ui.shadcn.com/schema/registry-item.json');
const source = await readJSON('registry/registry.json');
const candidate = await readJSON('packages/toast/package.json');
assert(validateCatalog(source), JSON.stringify(validateCatalog.errors));
assert.deepEqual(source.items.map((entry) => entry.name), ['toaster', 'color-picker', 'color-palette', 'onboarding', 'onboarding-island', 'notification-center']);
assert.deepEqual(source.items[0].dependencies, [`${candidate.name}@${candidate.version}`]);
assert.equal(source.items[1].dependencies, undefined);
// The palette brings the picker through the @cloudlet namespace (the shadcn directory), no npm dependencies.
assert.equal(source.items[2].dependencies, undefined);
assert.deepEqual(source.items[2].registryDependencies, ['@cloudlet/color-picker']);
// The tour: source files only, no npm or registry dependencies.
assert.equal(source.items[3].dependencies, undefined);
assert.equal(source.items[3].registryDependencies, undefined);
// The tour in the Island: the Toaster's package at the same version (the guide subpath) and the tour
// through the @cloudlet namespace. Not the toaster item: any mounted Toaster of the package carries it.
assert.deepEqual(source.items[4].dependencies, [`${candidate.name}@${candidate.version}`]);
assert.deepEqual(source.items[4].registryDependencies, ['@cloudlet/onboarding']);
// The notification center's wrapper: the same package and version as the Toaster's, no registry dependencies.
assert.deepEqual(source.items[5].dependencies, [`${candidate.name}@${candidate.version}`]);
assert.equal(source.items[5].registryDependencies, undefined);
const result = spawnSync(process.execPath, [resolve(root, 'registry/tooling/node_modules/shadcn/dist/index.js'), 'build', 'registry/registry.json', '--output', 'registry/r'], { cwd: root, stdio: 'inherit' });
assert.equal(result.status, 0, 'shadcn build failed');
const item = await readJSON('registry/r/toaster.json');
assert(validateItem(item), JSON.stringify(validateItem.errors));
assert.equal(item.files.length, 2);
const wrapper = item.files.find((file) => file.path.endsWith('.tsx'));
const css = item.files.find((file) => file.path.endsWith('.css'));
assert(wrapper.content.startsWith('"use client";'));
assert(wrapper.content.includes('import "@cloudlet/toast/styles.css"'));
assert(wrapper.content.includes('import "./toaster.css"'));
assert(!/createCloudlet|packages\/toast|src\/|singleton/.test(wrapper.content));
assert(css.content.includes('var(--popover'));
// Static import and re-export specifiers of a source file (multi-line imports included).
const importsOf = (file) => [...file.content.matchAll(/^(?:import|export) [^'"]*?from ['"]([^'"]+)['"]|^import ['"]([^'"]+)['"]/gm)].map((match) => match[1] ?? match[2]);
const assertImports = (file, allowed) => {
  const specifiers = importsOf(file);
  // No item file reaches for the bridge package: an adapter only mirrors its protocol, so a project
  // without @cloudlet/agent still installs and builds every item.
  assert(!specifiers.some((specifier) => specifier.startsWith('@cloudlet/agent')), `${file.path} imports @cloudlet/agent`);
  assert(specifiers.every((specifier) => allowed.includes(specifier)), `${file.path}: ${specifiers}`);
};
// The color picker ships the site's own files. Its component files may import only React, their
// siblings and lib/spring — not the adapter, so a component that imports it fails the build. The
// adapter may import React, react-dom (flushSync), ./color and types from the component.
const picker = await readJSON('registry/r/color-picker.json');
assert(validateItem(picker), JSON.stringify(validateItem.errors));
assert.deepEqual(picker.files.map((file) => [file.path.split('/').pop(), file.type]), [['color-picker.tsx', 'registry:ui'], ['color-picker.css', 'registry:ui'], ['color.ts', 'registry:ui'], ['morph.ts', 'registry:ui'], ['color-picker-agent.ts', 'registry:ui'], ['spring.ts', 'registry:lib']]);
const component = picker.files[0].content;
assert(component.startsWith("'use client';"));
assert(component.includes("import './color-picker.css';"));
const pickerAdapter = picker.files[4];
assert(pickerAdapter.content.startsWith("'use client';"));
assertImports(pickerAdapter, ['react', 'react-dom', './color', './color-picker']);
for (const file of picker.files.filter((entry) => !entry.path.endsWith('.css') && entry !== pickerAdapter)) {
  assertImports(file, ['react', '@/lib/spring', './color', './morph', './color-picker.css']);
}
assert(picker.files[1].content.includes('var(--ring'));
// The palette: its component, stylesheet and adapter. The component may import React, the picker's
// modules, lib/spring and its CSS, not its adapter; the adapter may import React, the picker's adapter
// and color module, and types from the palette.
const palette = await readJSON('registry/r/color-palette.json');
assert(validateItem(palette), JSON.stringify(validateItem.errors));
assert.deepEqual(palette.files.map((file) => [file.path.split('/').pop(), file.type]), [['color-palette.tsx', 'registry:ui'], ['color-palette.css', 'registry:ui'], ['color-palette-agent.ts', 'registry:ui']]);
assert.deepEqual(palette.registryDependencies, ['@cloudlet/color-picker']);
const paletteComponent = palette.files[0].content;
assert(paletteComponent.startsWith("'use client';"));
assert(paletteComponent.includes("import './color-palette.css';"));
assertImports(palette.files[0], ['react', '@/lib/spring', '@/components/ui/color-picker/color-picker', '@/components/ui/color-picker/color', '@/components/ui/color-picker/morph', './color-palette.css']);
const paletteAdapter = palette.files[2];
assert(paletteAdapter.content.startsWith("'use client';"));
assertImports(paletteAdapter, ['react', '@/components/ui/color-picker/color-picker-agent', '@/components/ui/color-picker/color', './color-palette']);
assert(palette.files[1].content.includes('var(--ring'));
// The tour and the checklist ship the site's own files. The tour's files may import React, react-dom
// (the portal), lib/spring, their siblings and its CSS; the checklist may import the same and the tour
// (it shows a task with a one-step Onboarding) and its own CSS — neither imports an adapter, so a
// component that does fails the build. The tour's adapter may import React, react-dom (flushSync),
// ./geometry, ./storage and types from the tour; the checklist's adapter may import React, types from
// the checklist, the tour's adapter (the bridge plumbing both share) and ./storage. None reaches for
// @cloudlet/agent or the color picker.
const onboarding = await readJSON('registry/r/onboarding.json');
assert(validateItem(onboarding), JSON.stringify(validateItem.errors));
assert.deepEqual(onboarding.files.map((file) => [file.path.split('/').pop(), file.type]), [['onboarding.tsx', 'registry:ui'], ['engine.ts', 'registry:ui'], ['onboarding.css', 'registry:ui'], ['geometry.ts', 'registry:ui'], ['spring-channel.ts', 'registry:ui'], ['storage.ts', 'registry:ui'], ['checklist.tsx', 'registry:ui'], ['checklist.css', 'registry:ui'], ['onboarding-agent.ts', 'registry:ui'], ['checklist-agent.ts', 'registry:ui'], ['spring.ts', 'registry:lib']]);
assert.equal(onboarding.dependencies, undefined);
assert.equal(onboarding.registryDependencies, undefined);
const onboardingFile = (name) => onboarding.files.find((file) => file.path.endsWith(`/${name}`));
const tour = onboardingFile('onboarding.tsx').content;
assert(tour.startsWith("'use client';"));
assert(tour.includes("import './onboarding.css';"));
const checklist = onboardingFile('checklist.tsx');
assert(checklist.content.startsWith("'use client';"));
assert(checklist.content.includes("import './checklist.css';"));
assertImports(checklist, ['react', 'react-dom', '@/lib/spring', './geometry', './onboarding', './spring-channel', './storage', './checklist.css']);
const onboardingAdapter = onboardingFile('onboarding-agent.ts');
assert(onboardingAdapter.content.startsWith("'use client';"));
assertImports(onboardingAdapter, ['react', 'react-dom', './engine', './geometry', './storage']);
const checklistAdapter = onboardingFile('checklist-agent.ts');
assert(checklistAdapter.content.startsWith("'use client';"));
assertImports(checklistAdapter, ['react', 'react-dom', './checklist', './onboarding-agent', './storage']);
for (const file of ['onboarding.tsx', 'engine.ts', 'geometry.ts', 'spring-channel.ts', 'storage.ts'].map(onboardingFile)) {
  assertImports(file, ['react', 'react-dom', '@/lib/spring', './engine', './geometry', './spring-channel', './storage', './onboarding.css']);
}
assert(onboarding.files.every((file) => !/color-picker/.test(importsOf(file).join(' '))));
assert(onboardingFile('onboarding.css').content.includes('var(--ring'));
// The tour in the Island ships the site's own files beside the tour's folder. The component may import
// React, react-dom (the portal), the package's root entry (the controller from context) and guide
// subpath, a type from lib/spring, the tour's engine, geometry and spring channel, its thread and its CSS
// — never the highlight (onboarding.tsx and its CSS) or an adapter. The adapter may import the tour's
// adapter and types from the component. Neither reaches for @cloudlet/agent or the color picker.
const island = await readJSON('registry/r/onboarding-island.json');
assert(validateItem(island), JSON.stringify(validateItem.errors));
assert.deepEqual(island.files.map((file) => [file.path.split('/').pop(), file.type]), [['onboarding-island.tsx', 'registry:ui'], ['onboarding-island.css', 'registry:ui'], ['thread.ts', 'registry:ui'], ['onboarding-island-agent.ts', 'registry:ui']]);
assert.deepEqual(island.dependencies, [`${candidate.name}@${candidate.version}`]);
assert.deepEqual(island.registryDependencies, ['@cloudlet/onboarding']);
const islandFile = (name) => island.files.find((file) => file.path.endsWith(`/${name}`));
const islandComponent = islandFile('onboarding-island.tsx');
assert(islandComponent.content.startsWith("'use client';"));
assert(islandComponent.content.includes("import './onboarding-island.css';"));
assertImports(islandComponent, ['@cloudlet/toast', '@cloudlet/toast/guide', 'react', 'react-dom', '@/lib/spring', '../onboarding/engine', '../onboarding/geometry', '../onboarding/spring-channel', './thread', './onboarding-island.css']);
assertImports(islandFile('thread.ts'), ['../onboarding/geometry']);
const islandAdapter = islandFile('onboarding-island-agent.ts');
assert(islandAdapter.content.startsWith("'use client';"));
assertImports(islandAdapter, ['../onboarding/onboarding-agent', './onboarding-island']);
// Every sibling the item reaches for ships in the onboarding item it depends on.
for (const file of island.files) for (const specifier of importsOf(file).filter((entry) => entry.startsWith('../onboarding/'))) assert(onboardingFile(`${specifier.slice('../onboarding/'.length)}.ts`), `${file.path}: ${specifier}`);
for (const file of island.files) assert(file.content === (await readFile(resolve(root, file.path), 'utf8')), `${file.path} differs from the site's file`);
assert(islandFile('onboarding-island.css').content.includes('--onboarding-island-ring'));
// The notification center's wrapper, its bell and their stylesheet. The wrapper may import the package's
// center entry, the package's styles, its own CSS and the bell; the bell React (types only), the
// center's types and the CSS: never the root entry's controller, the Toaster's wrapper or @cloudlet/agent.
const center = await readJSON('registry/r/notification-center.json');
assert(validateItem(center), JSON.stringify(validateItem.errors));
assert.deepEqual(center.files.map((file) => [file.path.split('/').pop(), file.type]), [['notification-center.tsx', 'registry:ui'], ['notification-center-button.tsx', 'registry:ui'], ['notification-center.css', 'registry:ui']]);
assert.deepEqual(center.dependencies, [`${candidate.name}@${candidate.version}`]);
assert.equal(center.registryDependencies, undefined);
const centerWrapper = center.files[0];
assert(centerWrapper.content.startsWith("'use client';"));
assert(centerWrapper.content.includes("import '@cloudlet/toast/styles.css';"));
assert(centerWrapper.content.includes("import './notification-center.css';"));
assert(!/createCloudlet|packages\/toast|src\//.test(centerWrapper.content));
assertImports(centerWrapper, ['@cloudlet/toast/center', '@cloudlet/toast/styles.css', './notification-center.css', './notification-center-button']);
// The bell apart from the panel: only the hook's result (a type) and its CSS, so it never brings the panel's code.
const centerButton = center.files[1];
assert(centerButton.content.startsWith("'use client';"));
assert(centerButton.content.includes("import type { UseNotificationCenterResult } from '@cloudlet/toast/center';"));
assert(!/^import \{[^}]*\} from '@cloudlet\/toast\/center'/mu.test(centerButton.content), 'the bell imports no value of the center');
assertImports(centerButton, ['react', '@cloudlet/toast/center', './notification-center.css']);
for (const file of center.files) assert(file.content === (await readFile(resolve(root, file.path), 'utf8')), `${file.path} differs from the site's file`);
assert(center.files[2].content.includes('var(--ring'));
assert(center.files[2].content.includes('var(--popover'));
// The catalog lists items without their source: the CLI reads `content` from `/r/<item>.json`, and the
// shadcn registry index rejects a catalog whose files carry `content`.
const catalog = { ...source, items: [item, picker, palette, onboarding, island, center].map((entry) => ({ ...entry, files: entry.files.map(({ content, ...file }) => file) })) };
assert(validateCatalog(catalog), JSON.stringify(validateCatalog.errors));
assert(catalog.items.every((entry) => entry.files.every((file) => !('content' in file))));
await writeFile(resolve(root, 'registry/r/registry.json'), JSON.stringify(catalog, null, 2) + '\n');
// The site serves the built catalog at `/r/*.json`; tests/unit/site-registry.test.ts keeps the copies equal.
await mkdir(resolve(root, 'apps/site/public/r'), { recursive: true });
for (const name of ['registry.json', 'toaster.json', 'color-picker.json', 'color-palette.json', 'onboarding.json', 'onboarding-island.json', 'notification-center.json']) await copyFile(resolve(root, `registry/r/${name}`), resolve(root, `apps/site/public/r/${name}`));
const evidence = {
  date: '2026-10-16',
  shadcn: (await readJSON('registry/tooling/node_modules/shadcn/package.json')).version,
  ajv: require('ajv/package.json').version,
  schemas: Object.fromEntries(await Promise.all(['registry', 'registry-item'].map(async (name) => [
    `https://ui.shadcn.com/schema/${name}.json`,
    createHash('sha256').update(await readFile(resolve(root, `registry/schema/${name}.json`))).digest('hex'),
  ]))),
  checks: { officialCatalogSchema: 'passed', officialItemSchema: 'passed', shadcnBuild: 'passed', clientDirective: 'passed', publicRuntimeOnly: 'passed', explicitCssImports: 'passed', colorPickerFiles: 'passed', colorPickerImports: 'passed', colorPaletteFiles: 'passed', colorPaletteImports: 'passed', colorPickerAdapterImports: 'passed', colorPaletteAdapterImports: 'passed', onboardingFiles: 'passed', onboardingImports: 'passed', onboardingAdapterImports: 'passed', onboardingChecklistImports: 'passed', onboardingChecklistAdapterImports: 'passed', onboardingIslandFiles: 'passed', onboardingIslandImports: 'passed', onboardingIslandAdapterImports: 'passed', onboardingIslandDependencies: 'passed', notificationCenterFiles: 'passed', notificationCenterImports: 'passed', notificationCenterDependency: 'passed', noAgentPackageImports: 'passed' },
};
await mkdir(resolve(root, 'artifacts/integration/registry'), { recursive: true });
await writeFile(resolve(root, 'artifacts/integration/registry/build.json'), JSON.stringify(evidence, null, 2) + '\n');
console.log(JSON.stringify(evidence, null, 2));
