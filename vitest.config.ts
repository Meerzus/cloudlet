import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

/** The site's `@/` imports (apps/site/tsconfig.json), for tests that render its components. */
const site = fileURLToPath(new URL('./apps/site/src', import.meta.url));
/** Site components import the package by name; tests take its source, so a fresh clone needs no build. */
const toast = fileURLToPath(new URL('./packages/toast/src/index.ts', import.meta.url));
/** Its agent adapter, the `@cloudlet/toast/agent` subpath the docs demo connects. */
const toastAgent = fileURLToPath(new URL('./packages/toast/src/agent.ts', import.meta.url));
/** The notification center, the `@cloudlet/toast/center` subpath, likewise in both projects. */
const toastCenter = { find: /^@cloudlet\/toast\/center$/, replacement: fileURLToPath(new URL('./packages/toast/src/center.ts', import.meta.url)) };
/** The Island guide, the `@cloudlet/toast/guide` subpath, likewise in both projects. */
const toastGuide = { find: /^@cloudlet\/toast\/guide$/, replacement: fileURLToPath(new URL('./packages/toast/src/guide.ts', import.meta.url)) };
/** The package's stylesheet, which the site's registry wrappers import; from source, so tests need no build. */
const toastStyles = { find: /^@cloudlet\/toast\/styles\.css$/, replacement: fileURLToPath(new URL('./packages/toast/src/styles.css', import.meta.url)) };
/** The agent bridge, likewise from source in both projects. */
const agent = { find: /^@cloudlet\/agent$/, replacement: fileURLToPath(new URL('./packages/agent/src/index.ts', import.meta.url)) };

export default defineConfig({
  test: {
    projects: [
      { resolve: { alias: [{ find: /^@cloudlet\/toast$/, replacement: toast }, toastCenter, toastGuide, toastStyles, agent, { find: '@', replacement: site }] }, test: { name: 'unit', environment: 'node', include: ['tests/unit/**/*.test.ts'] } },
      { resolve: { alias: [{ find: /^@cloudlet\/toast$/, replacement: toast }, { find: /^@cloudlet\/toast\/agent$/, replacement: toastAgent }, toastCenter, toastGuide, toastStyles, agent, { find: '@', replacement: site }] }, test: {
        name: 'react', environment: 'jsdom', include: ['tests/react/**/*.test.tsx'],
        setupFiles: ['tests/setup/react.ts'],
      } },
    ],
    clearMocks: true,
    restoreMocks: true,
  },
});
