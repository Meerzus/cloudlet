import { describe, expect, it } from 'vitest';
import { glyphs } from '../../packages/toast/src/react/card';
import { TOAST_GLYPHS } from '../../apps/site/src/lib/toast-glyphs';

describe("the site's toast glyphs", () => {
  it("are the package's, path for path: the package exports none, so the landing keeps one copy and this holds it equal", () => {
    expect(TOAST_GLYPHS).toEqual(glyphs);
  });
});
