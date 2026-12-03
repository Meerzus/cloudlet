import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { REGISTRY_ITEM_URL, SITE_URL } from '../../apps/site/src/lib/site';

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

/**
 * The shadcn registry served by the site: `registry:build` writes
 * `registry/r/*.json` and copies them to `apps/site/public/r/`, so `${SITE_URL}/r/toaster.json`
 * is exactly the built item.
 */
describe('site registry (/r)', () => {
  it('serves the built catalog and item unchanged', () => {
    for (const name of ['registry.json', 'toaster.json', 'color-picker.json', 'color-palette.json', 'onboarding.json', 'onboarding-island.json', 'notification-center.json']) {
      expect(JSON.parse(read(`apps/site/public/r/${name}`)), name).toEqual(JSON.parse(read(`registry/r/${name}`)));
    }
  });

  it('keeps the source out of the catalog, as the shadcn registry index requires', () => {
    const catalog = JSON.parse(read('registry/r/registry.json')) as { items: { name: string; files: object[] }[] };
    expect(catalog.items.map((entry) => entry.name)).toEqual(['toaster', 'color-picker', 'color-palette', 'onboarding', 'onboarding-island', 'notification-center']);
    for (const entry of catalog.items) for (const file of entry.files) expect(file, entry.name).not.toHaveProperty('content');
    for (const name of ['toaster', 'color-picker', 'color-palette', 'onboarding', 'onboarding-island', 'notification-center']) {
      const item = JSON.parse(read(`registry/r/${name}.json`)) as { files: { content?: string }[] };
      expect(item.files.every((file) => typeof file.content === 'string' && file.content.length > 0), name).toBe(true);
    }
  });

  it("serves the color picker, the palette, the tour, the tour in the Island and the center's wrapper exactly as the site runs them (rerun registry:build after editing them)", () => {
    for (const name of ['color-picker', 'color-palette', 'onboarding', 'onboarding-island', 'notification-center']) {
      const item = JSON.parse(read(`registry/r/${name}.json`)) as { files: { path: string; content: string }[] };
      for (const file of item.files) expect(file.content, file.path).toBe(read(file.path));
    }
  });

  it("asks for the Toaster's package at the same version for the center's wrapper and the tour in the Island", () => {
    const toast = JSON.parse(read('packages/toast/package.json')) as { name: string; version: string };
    for (const name of ['toaster', 'notification-center', 'onboarding-island']) {
      const item = JSON.parse(read(`registry/r/${name}.json`)) as { dependencies?: string[]; registryDependencies?: string[] };
      expect(item.dependencies, name).toEqual([`${toast.name}@${toast.version}`]);
      // The tour in the Island brings the tour, not the toaster item: any mounted Toaster carries it.
      expect(item.registryDependencies, name).toEqual(name === 'onboarding-island' ? ['@cloudlet/onboarding'] : undefined);
    }
  });

  it('is the item the install command names', () => {
    expect(REGISTRY_ITEM_URL).toBe(`${SITE_URL}/r/toaster.json`);
    // The registry serves the whole kit, so its homepage is the kit's page, not one component's landing.
    expect(JSON.parse(read('registry/registry.json')).homepage).toBe(SITE_URL);
  });
});
