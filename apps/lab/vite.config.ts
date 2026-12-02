import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

export default defineConfig({
  // The site's `@/` imports, for the stands that borrow its components (the color picker morph).
  resolve: { alias: { '@': fileURLToPath(new URL('../site/src', import.meta.url)) } },
  build: {
    rolldownOptions: {
      onwarn(warning, defaultHandler) {
        // The harness is a browser-only app. The package build and guards
        // preserve and verify the real client boundary before consumption; the
        // site's components keep theirs for Next. Here the directive means nothing.
        if (warning.code === 'MODULE_LEVEL_DIRECTIVE' && warning.message.includes('use client')
          && (/\/packages\/toast\/dist\/[^/]+\.js$/u.test(warning.id ?? '')
            || warning.id?.includes('/apps/site/src/components/')
            || warning.id?.includes('/node_modules/framer-motion/'))) return;
        defaultHandler(warning);
      },
    },
  },
});
