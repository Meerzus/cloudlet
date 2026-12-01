# shadcn registry

Cloudlet has five shadcn-compatible items. `toaster` installs two application-owned files: a thin `"use client"` Provider/Toaster adapter and a CSS theme bridge. The only notification runtime is `@cloudlet/toast`; the item does not copy its controller, renderer, store, or Motion implementation. The npm library has no Tailwind or shadcn dependency. `color-picker` is a whole component with no dependencies; see [Color picker](#color-picker) below. `color-palette` brings the picker as its registry dependency, and `onboarding` is a product tour with no dependencies; see [Onboarding](#onboarding). `notification-center` is a bell button and a themed panel for the notification center that ships in `@cloudlet/toast` at `@cloudlet/toast/center`; it depends on that package like `toaster` does and leaves the Toaster's files alone; see [Notification center](#notification-center).

The catalog is served from the site at `https://cloudlet.dev/r/toaster.json` (`apps/site/public/r`, copied by `registry:build`) and requests `@cloudlet/toast@1.5.0` from npm. The test below supplies that exact dependency through a temporary loopback npm test registry backed by the actual npm-pack tarball.

The catalog is [registry/registry.json](registry.json), the editable wrapper is [registry/cloudlet/toaster.tsx](cloudlet/toaster.tsx), and the stylesheet is [registry/cloudlet/toaster.css](cloudlet/toaster.css). `registry/r/` contains the built catalog/item JSON that the site serves. Schema snapshots in `registry/schema/` were fetched on 2026-10-16 from the official [catalog schema](https://ui.shadcn.com/schema/registry.json) and [item schema](https://ui.shadcn.com/schema/registry-item.json). The build validates both with Ajv 8.20.0 and the pinned shadcn 4.21.5 CLI. This follows the official [registry setup](https://ui.shadcn.com/docs/registry/getting-started) and [item dependency format](https://ui.shadcn.com/docs/registry/registry-item-json).

Run from the workspace root with Node 24.17.0 / npm 11.12.1:

```sh
npm ci --prefix registry/tooling --ignore-scripts --no-audit --no-fund
node scripts/registry-build.mjs
npm run build
node scripts/pack.mjs
node scripts/registry-check.mjs --tarball artifacts/integration/cloudlet-toast-1.5.0.tgz --agent-tarball artifacts/integration/cloudlet-agent-0.1.0.tgz
```

`registry-check` creates a fresh consumer and npm cache outside the workspace, installs its committed base lockfile, confirms that `@cloudlet/toast` is absent, then runs the real pinned command `shadcn add http://127.0.0.1:<port>/r/toaster.json --yes --overwrite --cwd <consumer>`. Only the `@cloudlet` npm scope is routed to the loopback registry; all ordinary dependencies come from public npm without private credentials. The item dependency is not rewritten to a nonexistent public release. The test verifies the downloaded tarball's SHA-512 integrity, the install HTTP request, the installed lockfile's resolved URL, and a physical consumer installation rather than a workspace link. A fresh cache ensures a previous install cannot hide a missing tarball.

The clean Next App Router consumer installs React 19.3.1 / React DOM 19.3.1, Next 16.4.6, TypeScript 7.0.2 and Tailwind CSS 4.3.3 (consumer tooling only). Next App Router can use its framework-compiled React runtime; the fixture separately records the browser-observed `React.version` in every browser result instead of treating the installed npm version as proof of that runtime. The item installs into the consumer's `@/components/ui` alias, and the test checks that the only alias remains `@/*` for local application files. No alias points to Cloudlet source. The test builds production Next, typechecks installed declarations, checks server HTML before hydration, and drives the installed wrapper in Chromium/Firefox/WebKit to check the pre-provider notification in the collapsed pill, light/dark token colours on the shell path, a context action that opens the Island and closes its current slide, CSS inclusion and hydration errors. Versions, exact commands and the SHA-256 of both archives (`tarSha256`, `agentTarSha256`) are recorded in `artifacts/integration/registry/check.json`; logs, generated files, installed package/lock and screenshots are adjacent. Pass `--keep` to retain the isolated directory for debugging. This current-browser test does not establish minimum browser versions, physical devices or assistive-technology compatibility.

The wrapper takes a controller owned by a client component. It deliberately does not create or dispose one. The controller may be `null` until that owner creates it: the children render meanwhile, also on the server, and the Toaster attaches once the controller exists. Keep the controller inside the client boundary; it is not serializable and must not be passed from a Server Component. A client owner can use an effect so Strict Mode cleanup disposes precisely the instance created by that effect:

```tsx
"use client";

import { useEffect, useState } from "react";
import {
  createCloudlet,
  useOptionalCloudlet,
  type ReactCloudletController,
} from "@cloudlet/toast";
import { Toaster } from "@/components/ui/toaster";

function SaveButton() {
  const controller = useOptionalCloudlet();
  return (
    <button
      disabled={!controller}
      onClick={() => controller?.show({ title: "Saved", kind: "success" })}
    >
      Notify
    </button>
  );
}

export function NotificationOwner() {
  const [controller, setController] = useState<ReactCloudletController | null>(null);
  useEffect(() => {
    const instance = createCloudlet();
    setController(instance);
    return () => instance.dispose();
  }, []);
  // null on the server and in the first client render: the button renders, the Toaster waits.
  return <Toaster controller={controller}><SaveButton /></Toaster>;
}
```

Mount one Toaster per controller. Separate owners create separate controllers; the item adds no singleton. Rendering Toaster on the server emits no host or notification HTML. Initial client HTML matches server output, and notifications created before Toaster mounts appear after attachment. Existing applications can instead pass their own stable controller and lifecycle owner. See the [documentation](https://cloudlet.dev/docs/components/toaster) for the stack, timing, handles, operations and disposal.

The wrapper explicitly imports `@cloudlet/toast/styles.css` followed by `./toaster.css`; retain that order. For Next Pages Router, where global CSS must be imported from the custom App, move those two imports into `pages/_app.tsx` in the same order and remove them from the copied wrapper. The installed item is application-owned source; this import-location adaptation is required for Pages and is separate from the App Router registry fixture.

The local CSS bridge maps modern shadcn full-color custom properties (`--popover`, `--popover-foreground`, `--muted-foreground`, `--border`, `--ring`, `--accent`, `--font-sans`) to scoped Cloudlet tokens. Define light tokens on `:root` and dark tokens on your existing `.dark` root. Pass the matching `theme="light"`/`theme="dark"` to Toaster to keep native `color-scheme` consistent; the wrapper does not install a theme provider. Older HSL-channel-only themes must wrap their values with `hsl(...)` when adapting the bridge. Tokens must be inherited by the portal container: a wrapper around your React children will not theme the default body portal. The bridge leaves forced-color media styling to the library and does not change Cloudlet's success/loading accent. Its selectors target Cloudlet hosts only.

All public Toaster options pass through unchanged, including `position`, `theme`, `dir`, `container`, `offsets`, `nonce`, `labels`, `announcements`, `attention`, `classNames` and `motion`. For strict CSP, keep CSS external and pass the request nonce to `nonce` for Cloudlet's geometry stylesheet. This adapter adds no inline style attribute or style block of its own; the library's production CSP fixture covers the morph, slides, swipes and progress under the enforced policy. Follow the documentation's SSR & Next.js and Content Security Policy guides when integrating Next's own script/style nonces.

The wrapper and local CSS are original MIT-licensed project code. They include no copied third-party controller/renderer code. The pinned shadcn/Ajv/Tailwind/Next packages are verification tools and consumer dependencies; they are not shipped inside the npm library or copied into its runtime. The official JSON schema snapshots retain the upstream MIT notice in `registry/schema/LICENSE.shadcn-ui` and are sourced from the MIT-licensed [shadcn/ui repository](https://github.com/shadcn-ui/ui), and their original content is retained.

## Color picker

`https://cloudlet.dev/r/color-picker.json` installs the site's own color picker as source: `components/ui/color-picker/color-picker.tsx`, `color-picker.css`, `color.ts` (parsing and conversions), `morph.ts` (the swatch-to-panel springs), `color-picker-agent.ts` (`useColorPickerAgent`, which connects the picker to the Cloudlet agent bridge and costs nothing until you import it) and `lib/spring.ts`. The item lists the files at their paths in `apps/site`, so the site and the registry ship one source; rerun `registry:build` after editing them (`tests/unit/site-registry.test.ts` fails while `registry/r/color-picker.json` is stale). It has no npm dependencies besides React.

```tsx
"use client";

import { useState } from "react";
import { ColorPicker } from "@/components/ui/color-picker/color-picker";

export function AccentField() {
  const [accent, setAccent] = useState("oklch(62% 0.19 255)");
  // The swatch opens the picker; `name` sends the value with a native form.
  return (
    <ColorPicker
      color={accent}
      onChange={setAccent}
      defaultFormat="oklch"
      name="accent"
      labels={{ open: "Pick accent" }}
    />
  );
}
```

`color-picker.tsx` imports its own `color-picker.css`. The stylesheet reads the shadcn tokens `--background`, `--foreground`, `--border`, `--ring` and, optionally, `--muted`, and resets its buttons itself, so it does not rely on Tailwind's preflight. The panel is not portalled: it inherits the theme of its subtree and works inside an iframe, but an ancestor with `overflow: hidden` clips it. The swatch opens without the morph under `prefers-reduced-motion: reduce` and inside any ancestor with `data-reduced-motion`, for apps with their own reduce-motion setting.

`registry-check` installs the item after `toaster` into the same clean consumer and checks that `package.json` dependencies do not change, that the files land under the consumer's `ui` and `lib` aliases, and that the strict consumer (no `noUncheckedIndexedAccess`) builds and typechecks. The picker's and the palette's agent adapters land too, and the consumer typechecks them without `@cloudlet/agent` installed; `registry:build` fails if a component imports its adapter or any item file imports `@cloudlet/agent`. The loopback registry serves the `@cloudlet/agent` archive as well: the consumer then installs it with `npm install` (the test checks the lockfile's integrity and resolved URL against that archive) and gets the `/bridge` route from [registry/consumer-bridge](consumer-bridge), which connects the installed picker and palette to `createAgent()` through `useColorPickerAgent` and `useColorPaletteAgent`. After the production build and typecheck, each browser reads both records from the agent snapshot, runs `set` on the picker and `add` on the palette through `act`, sees the new values on the page and in the snapshot, and hears both changes with the source `agent`. In Chromium, Firefox and WebKit it then opens the picker from its server-rendered swatch, checks focus in the area, the dark `--background` on the panel, a hue step on the keyboard and Escape back to the swatch, and changes the opacity of an inline `ColorPickerPanel` whose hidden `name` input carries an `oklch(… / …)` value. shadcn strips the first comment of every installed file, so credits belong beside the code they describe, not in a file header.

## Onboarding

`https://cloudlet.dev/r/onboarding.json` installs the site's product tour as source: `components/ui/onboarding/onboarding.tsx` (the component, `'use client'`, which imports its own `onboarding.css`), `geometry.ts` (the cutout's path and the pill's placement), `spring-channel.ts`, `storage.ts` (the `storageKey` record), `onboarding-agent.ts` (`useOnboardingAgent`, which connects the tour to the Cloudlet agent bridge and costs nothing until you import it) and the same `lib/spring.ts` as the picker. It has no npm or registry dependencies besides React. The tour renders in a portal in `body`, in the top layer where `popover` is supported, so `.dark` and `data-reduced-motion` count on `body` or `html`, not on a wrapper in the app's tree. The pill is dark in both themes and reads `--onboarding-*` variables; the shadcn `--ring` colors the ring when `overlay="none"`. `registry:build` fails if the component imports its adapter, or if any of its files imports `@cloudlet/agent` or the color picker.

`registry-check` installs the item into the same consumer and checks that `package.json` does not change, that the files land under the `ui` and `lib` aliases, and that the consumer typechecks without `@cloudlet/agent` and builds. In Chromium, Firefox and WebKit it opens the tour from its button ([registry/consumer/app/onboarding-demo.tsx](consumer/app/onboarding-demo.tsx)), checks the layer in the top layer, focus in the pill and "1/3", presses Next for "2/3", presses the dimmed page beside the target and sees nothing change, waits for the springs to settle before the screenshot, then presses Escape and checks the `skipped` finish and the focus back on the button. A second tour, mounted in the root layout ([registry/consumer/app/onboarding-pages.tsx](consumer/app/onboarding-pages.tsx)), crosses pages: its second step calls `router.push('/onboarding-pages')` in `before`, and the test presses Next on the home page, sees the address change, the pill on "2/3" and the settled cutout on the new page's target, with no console errors. The component itself never imports `next/*`. On `/bridge` the tour joins the picker and the palette through `useOnboardingAgent`: the test reads its record in the snapshot, runs `start` through `act`, sees the tour open on the page and hears the change with the source `agent`.

## Notification center

`https://cloudlet.dev/r/notification-center.json` installs two of the site's files as source: `components/ui/notification-center.tsx` (`'use client'`) and `components/ui/notification-center.css`. The first gives `NotificationCenter`, the panel of `@cloudlet/toast/center` with every prop as it is and a `center` that may be `null`, and `NotificationCenterButton`, a bell button with a badge of the notifications that arrived while the center was closed (`99+` above 99; the exact count is in the button's accessible name, "Notifications, 3 new"). All of the center's behavior stays in the package. The item requests `@cloudlet/toast` at the same version as `toaster` and has no registry dependencies: with `toaster` installed, `package.json` does not change and `toaster.tsx` and `toaster.css` stay as they are.

Neither file creates the center. Create it in the client component that owns your controller, right after the controller, since notifications admitted before never reach the center; it lives as long as the controller, so disposing the controller is enough. Until the center exists, `NotificationCenter` renders nothing and `NotificationCenterButton` is the same button, disabled, closed and without a count, so the server's HTML and the first client frame agree:

```tsx
"use client";

import { useEffect, useState, type ReactNode } from "react";
import { createCloudlet, type ReactCloudletController } from "@cloudlet/toast";
import { createNotificationCenter, type NotificationCenterController } from "@cloudlet/toast/center";
import { Toaster } from "@/components/ui/toaster";
import { NotificationCenter, NotificationCenterButton } from "@/components/ui/notification-center";

type Owner = {
  controller: ReactCloudletController;
  center: NotificationCenterController<ReactNode>;
};

export function NotificationOwner({ children }: { children: ReactNode }) {
  const [owner, setOwner] = useState<Owner | null>(null);
  useEffect(() => {
    const controller = createCloudlet();
    // Right after the controller: notifications admitted before never reach the center.
    setOwner({ controller, center: createNotificationCenter(controller) });
    return () => controller.dispose();
  }, []);
  const center = owner?.center ?? null;
  return (
    <Toaster controller={owner?.controller ?? null}>
      <NotificationCenterButton center={center} />
      {children}
      <NotificationCenter center={center} />
    </Toaster>
  );
}
```

A toast with a description, an action or an operation moves to the center when its time in the Toaster is up, or straight away while the center is open; `center.add` puts a notification there without a toast, such as one your server kept.

The wrapper imports `@cloudlet/toast/styles.css` followed by `./notification-center.css`; retain that order. For Next Pages Router, move both imports into `pages/_app.tsx` in the same order, as with the Toaster. The bridge maps `--popover`, `--popover-foreground`, `--muted-foreground`, `--border`, `--ring`, `--accent` and `--font-sans` to the panel's tokens; the bell is shadcn's ghost icon button on `--accent`, `--accent-foreground` and `--ring`, and draws itself without Tailwind's preflight. The panel renders in a portal in `body`, so define the tokens on `:root` and your `.dark` root, and pass the matching `theme` to `NotificationCenter` as to the Toaster.

`registry-check` installs the item right after `toaster` and checks that `package.json` and the locked `@cloudlet/toast` do not change, that the Toaster's two files are exactly as before, that the files land under the `ui` alias and import only `@cloudlet/toast/center` and the styles (neither the root entry nor `@cloudlet/agent`), and that the consumer typechecks and builds before `@cloudlet/agent` is installed. The server HTML of [registry/consumer/app/notification-center](consumer/app/notification-center/notification-center-demo.tsx) holds the disabled bell and no panel. In Chromium, Firefox and WebKit the test waits for the bell to enable, adds a notification with `center.add` and reads "Notifications, 1 new" with the badge `1` and no toast, opens the panel from the bell (a dialog named "Notifications" with the focus on its heading, the notification in it, and the count gone), presses Escape and checks the focus back on the bell, then shows a toast with a description and opens the center again: the toast leaves the Toaster for the panel. The page has no console or hydration errors, and the screenshot shows the settled panel. See the [documentation](https://cloudlet.dev/docs/components/notification-center).
