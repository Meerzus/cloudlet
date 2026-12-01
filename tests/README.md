# Tests

## Unit and React (Vitest)

- `tests/contracts/` — compile-only positive and negative examples of the public and the closed
  contract; part of `npm run typecheck`.
- `tests/unit/` — the DOM-free controller (identity, admission, dedupe, the cap, the stack and
  `current`, `attention` on injected time, timers, snapshots, events, cleanup, seeded generated
  sequences), operations and actions with their races, the shell sampler and transition plan, swipe
  physics, SSR, and the website's data (Get started, FAQ, indexing, READMEs).
- `tests/react/` — jsdom and Testing Library on the public API: Provider and leases, Strict Mode, the
  queue before mount, the stack and the Island, focus, gestures, `classNames`, progress,
  announcements, the lazy renderer. jsdom proves state, focus and leases, not physics or speech.
- `tests/support/` — manual clock, deferred promises, the controller harness and the motion mock.

```sh
npm test
npm test -- --project unit
npm test -- --project react
```

## Browser (Playwright: Chromium, Firefox, WebKit)

`npm run test:e2e` builds the library and the production laboratory and serves them with
`scripts/serve-csp.mjs` on `127.0.0.1:4173`: external CSS, a nonce, `style-src-attr 'none'`. Every
spec runs the shared audit in `tests/e2e/shell-audit.ts`: no CSP violations or page errors, no style
attributes in the host, at most one inert snapshot per layer, focus never left in a hidden branch.

| Spec | Route | What it checks |
|---|---|---|
| `harness.spec.ts` | `/` | Production entry, auto-open, clear, axe |
| `island.spec.ts` | `/` | The shell: open, slide, close, a still shell while sliding, slow motion, reduced motion |
| `stack.spec.ts` | `?fixture=mobile` | Arrival, tails and badge, hover, swipe to dismiss, timers, overflow |
| `slider.spec.ts` | `?fixture=slider`, `?fixture=attention` | Roles and names, keys, dots, swipes, trackpad, RTL, `attention` on `page.clock` |
| `css-zoom.spec.ts` | `?fixture=slider&cssZoom=…` | Under a CSS `zoom` on the page (1, 1.5, 0.75, nested, and 1.5 without `currentCSSZoom`): the shell matches its content, the heading morph starts in place, swipes and the trackpad follow the finger |
| `accessibility.spec.ts` | `?fixture=accessibility` | Focus order, live regions, 320 px with 200 % text, forced colours, reduced motion, axe |
| `mobile.spec.ts` | `?fixture=mobile` | Positions, safe areas, VisualViewport, the bottom edge, touch, cancellations, portals, emulated devices |
| `surface.spec.ts` | `?surface` | Width and font changes, loading → success/error in place, dark theme, resource release |
| `center.spec.ts` | `?fixture=center` | The notification center over the page's own list: "REST fetch" lists older notifications newest first, a socket message arrives at the top of the open center and is announced, the unread badge and `onRead` marking what the open center shows, actions in the callback log (Undo removes its notification), dismiss and clear answered at once, after the "server" (a swiped card springs back, then leaves) or never (the cards stay), the empty line when the page empties its list, and toasts that never reach the center |
| `center-drawer.spec.ts` | `?fixture=center` | The NotificationCenter drawer: the bell opens it at the right or left edge; Escape, a press outside and a trackpad stream or mouse drag towards the edge close it (short of the threshold it comes back); a stream away from the edge asks the page to dismiss a card and the cards below glide up (FLIP sampled per frame); the clear button on hover and keyboard focus; actions in the callback log; arrivals in the open center; reduced motion from the system and the prop; dialog role, name and the card's accessibility tree; a finger through CDP touch (Chromium) |
| `center-groups.spec.ts` | `?fixture=center` | The drawer's groups: three notifications of one group stand as a stack (top card, two edges lower and narrower, "Deploys · 2 more"); a click expands it under its heading and "Show less" or the name collapses it; a second click mid-way turns the motion back without a jump (sampled per frame); cards without a group stand alone; an arrival in a collapsed stack becomes its top card; two-step Clear of a group, of the stack's cross and Clear all, disarmed by time and by focus leaving; keyboard expand, collapse and focus after a cleared group; the group's accessibility tree; reduced motion from the system and the prop |
| `center-backdrop.spec.ts` | `?fixture=center` | The center's backdrop: `blur` draws five masked blur layers (one in WebKit) in boxes no wider than their bands, radii doubling towards the edge, under the tone; `tint` the tone alone, `none` nothing; the left side mirrored and the layer switch; over a striped page, from a video frame decoded in the browser, blurred most at the edge and sharp past the band without a line, and after the page scrolls the current page under the blur; the tone in a 375 px window, under `data-reduced-transparency` (before opening and live) and `backdrop="tint"`, and under an emulated `prefers-reduced-transparency` (Chromium); forced colours (Chromium); per frame, the layers standing still while the drawer opens, follows a swipe and the page scrolls, their opacity following the drawer and hidden at 0; reduced motion fading the column and the layers with one value, never the root; `scrollTint` fading the blur out while the page scrolls and back after, the list's own scroll not counting |
| `lab.spec.ts` | `/`, fixtures | The laboratory: scenario, motion panel, generators, two controllers, stress and cleanup |

```sh
npm run test:e2e -- tests/e2e/slider.spec.ts --project=chromium
```

Reports go to `playwright-report/`, failure traces to `test-results/`. Device presets, the mocked
VisualViewport, CDP touch and `emulateMedia` are emulation: screen readers, physical phones, real
high contrast and the minimum browser versions are checked by hand.

## Frame bench (a measurement, not a test)

`node scripts/center-bench.mjs [--profile intel-proxy|native|all] [--runs 3] [--out artifacts/center-bench]`,
after `npm run build && npm run build:lab`: the notification center's opening, closing (Escape and a
swipe), the page scrolled under it and its own list scrolled, for each backdrop look, in headless
Chromium with and without an Intel-like handicap (no GPU, CPU ×4, 1440×900 at 2×). It counts frames
with the laboratory's Frame meter, never fails and is not part of CI or `npm run check`; the budget's
verdict is the laboratory's "Measure" on a real Intel laptop. `apps/site/scripts/scroll-bench.mjs` is
the same kind of measurement for the website.

## Package, consumers, registry

- `npm run check` — typecheck, unit and React tests, build, the tarball guards for `@cloudlet/toast`, `@cloudlet/agent`
  and both together (`check:package`; `--tarball` and `--agent-tarball` take ready archives).
- `npm run test:consumers` — the packed Toaster archive installed into Vite React 18.2/19 and Next
  App/Pages under a strict CSP (`fixtures/integration`); Vite React 19 also installs the bridge archive
  and drives its mounted Toaster through `@cloudlet/agent`.
- `npm run test:managers` — both packed archives installed with npm, pnpm, yarn (node_modules and
  Plug'n'Play) and bun, then imported with the stylesheet resolved through `exports` and a Toaster
  read and dismissed through the bridge (`--tarball` and `--agent-tarball` take ready archives).
- `npm run test:registry` — `shadcn add` from a loopback registry into a Next consumer, in three engines; the consumer then installs the bridge archive and drives the installed color adapters through it.
- `npm run check:docs` — every TS/TSX example of the READMEs and the documentation compiles.
- `npm run release:verify` — the whole chain from a clean install, with input fingerprints, into
  `artifacts/release/toast-<version>+agent-<version>/<timestamp>/`; both archives are packed, checked
  and repacked byte for byte.
- `npm run smoke:published -- --tag next` — after a release, not in CI: both packages from the real
  npm registry in a clean project under `artifacts/smoke-published/`, the bridge reads and dismisses a
  Toaster notification, the dist-tags point to the expected versions, `npm audit signatures` and the
  SLSA provenance of each package pass, and with `--evidence <dir>` the registry shasum equals
  `<key>-evidence.json`. `--toast-only` checks the Toaster alone. Options are in the script's header.
