import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const rootEntry = fileURLToPath(new URL('./src/index.ts', import.meta.url));
const centerEntry = fileURLToPath(new URL('./src/center.ts', import.meta.url));
const guideEntry = fileURLToPath(new URL('./src/guide.ts', import.meta.url));
/** Entries whose React values pass through a client facade, by the facade's import path. */
const facades = new Map([[rootEntry, './react.js'], [centerEntry, './center-react.js'], [guideEntry, './guide-react.js']]);
/** The facades keep their `'use client'` directive. */
const clientFacades = ['/src/react.ts', '/src/center-react.ts', '/src/guide-react.ts'];

export default defineConfig({
  plugins: [{
    name: 'cloudlet-client-boundary',
    apply: 'build',
    enforce: 'pre',
    resolveId(source, importer) {
      // Keep the root's, the center's and the guide's client facade references literal. Even preserveModules
      // otherwise redirects these exports to their hook implementation module.
      if (importer && facades.get(importer) === source) return { id: source, external: true };
    },
  }],
  build: {
    target: ['chrome111', 'edge111', 'firefox114', 'safari16.4'],
    sourcemap: true,
    cssCodeSplit: true,
    minify: true,
    lib: {
      entry: {
        index: rootEntry,
        react: fileURLToPath(new URL('./src/react.ts', import.meta.url)),
        agent: fileURLToPath(new URL('./src/agent.ts', import.meta.url)),
        center: centerEntry,
        'center-react': fileURLToPath(new URL('./src/center-react.ts', import.meta.url)),
        guide: guideEntry,
        'guide-react': fileURLToPath(new URL('./src/guide-react.ts', import.meta.url)),
        styles: fileURLToPath(new URL('./src/styles.css', import.meta.url)),
      },
      formats: ['es'],
      fileName: (_format, entryName) => `${entryName}.js`,
      cssFileName: 'styles',
    },
    rolldownOptions: {
      // Only the peers stay external: an accidental runtime dependency would be bundled and
      // caught by check-package (source maps may point at packed Cloudlet sources only).
      external: /^(react|react-dom)(\/.*)?$/,
      output: {
        preserveModules: true,
        preserveModulesRoot: fileURLToPath(new URL('./src', import.meta.url)),
      },
      onwarn(warning, defaultHandler) {
        // These exact entries' directives survive in preserveModules output.
        // check-package verifies both directives and the root and center import paths.
        if (warning.code === 'MODULE_LEVEL_DIRECTIVE' && warning.message.includes('use client') && clientFacades.some(path => warning.id?.endsWith(path))) return;
        defaultHandler(warning);
      },
      // Preserve the actual import graph as well as the client directive:
      // the public root must reach React values through react.js.
    },
  },
});
