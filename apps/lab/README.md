# Cloudlet laboratory

A local consumer of `@cloudlet/toast` that uses only its public API: the stand where the motion was
tuned and the isolated fixtures the browser tests run on.

## Running

From the workspace root, Node 24.17.0 / npm 11.12.1:

```sh
npm run build
npm run dev
```

Open the Vite address from the terminal (usually `http://127.0.0.1:5173`). The laboratory takes the
packages from `packages/toast/dist` and `packages/agent/dist`: rebuild them after changing a package.

```sh
npm run build:lab   # a separate production consumer, after the library build
npx playwright test tests/e2e/lab.spec.ts tests/e2e/island.spec.ts tests/e2e/agent-panel.spec.ts --project=chromium
```

## The main page `/`

- **Header:** `timeScale` 1 / 0.5 / 0.25 / 0.1 for both Toasters.
- **Scenario:** three notifications → open the Island → close the current one → collapse, with a log
  of transitions (`data-state`, reason, current).
- **Generators:** `attention` auto / open / stack with a description, an action, a retry, progress or
  nothing; loading → success/error through `track`; overflow to 101 and acknowledge.
- **Motion panel:** every motion constant as `motion.overrides`, live; reset, copy and paste JSON
  (`{ timeScale, motion, changed }`, the shape of `CloudletMotionConstants`), kept in the browser.
- **Agent:** one `createAgent()` from `@cloudlet/agent` reads both controllers (`toasterAgent` from
  `@cloudlet/toast/agent`, the second named `secondary`): a summary line and the live snapshot as
  JSON, exactly what an agent gets. Form values never appear in it.
- **Scenario agent:** Run puts three notifications on the main controller and hands the agent's
  `callTool` to a script (`src/scenario-agent.ts`) that sees only the tools: it reads
  `cloudlet_snapshot`, picks refs by labels and walks press "Undo", dismiss, open the Island, cancel,
  set the picker and add to the palette. The log shows every call; the last line says how it ended.
- **WebMCP:** the tools are registered with `registerTools` behind a second gate of their own
  ("WebMCP allow", by default the agent's `allow` decides); "Expose to WebMCP" removes and returns
  them. Without WebMCP nothing happens. `window.__cloudletLab.callTool` is the same agent's
  `callTool`, for end-to-end tests (laboratory only).
- **Environment, identity and time, operations, capacity and stress, observation, a second
  controller, full reset:** the rest of the public API, each with its expected result on screen.

The laboratory's own controls never collapse the Island: they sit outside the host's outside-press
rule on purpose.

## Fixtures

Query routes work on Vite and on the production CSP server without an SPA fallback.

| Route | Checks |
|---|---|
| `?fixture=attention` | Deterministic auto-open (`delay`, `theme`, `dir`, `position`, `timeScale`) |
| `?fixture=slider` | `count` notifications (1–12) with the Island open |
| `&cssZoom=1.5`, `0.75`, `nested` | A CSS `zoom` on the page for `slider`, `attention`, `mobile`, `accessibility` and `?surface` (`nested`: 2 on `<html>` × 0.75 on `<body>`) |
| `?fixture=no-reset` | Native UA defaults, no global reset |
| `?fixture=hostile` | Global element selectors the shell must not inherit |
| `?fixture=long-text` | Russian (a Cyrillic sample), Arabic and a long URL in one stack; RTL |
| `?fixture=zoom` | Root text at 200 % for rem and reflow |
| `?fixture=portal` | A same-document HTML portal |
| `?fixture=inset` | A bottom navigation bar, an obstruction and a native input |
| `?fixture=visual` | The look: `theme`, `page`, `dir`, `position`, `scenario=mix\|progress\|kinds\|overflow` |
| `?surface` | The shell under container width, font and theme changes; `window.surfaceFixture` |
| `?fixture=accessibility` | Keyboard, roles and names, localization, announcements; `window.accessibilityFixture` |
| `?fixture=mobile` | Viewport, safe area, portals, swipes; `window.mobileFixture` |
| `?fixture=center` | The notification center: its own controller with `createNotificationCenter`, toasts of each kind with a group ("Command · error" fails its action with a mapped message), "From backend" (an hour old; "Load again" shows `id-conflict`), "Fill 20" (a month of records, some with an action or a form) and "Fill 20 · groups" (the same with three "Deploys" and two "mail" as stacks), "Deploys ×3" (three notifications of the group "Deploys" 0.4 s apart), "Center open", the unseen count, Clear per entry and Clear all, the entries as text and the close events; the `NotificationCenter` drawer on a bell (`useNotificationCenter`, unseen badge); Display — side, theme (the page follows it), direction, emulated reduced motion, the `reducedMotion` prop and `data-reduced-motion` on `<html>`, Group by — `key` (the spec's group) or `kind` (`groupBy: entry => entry.kind`; a change starts over with a new controller and center), kept in the address (`side`, `theme`, `dir`, `motion`, `reduced=1`, `ancestor=1`, `groupBy=kind`); Persist — the center's `persist` under `cloudlet-lab:center`, Off / On, Storage Local (localStorage, the center's default) / Custom (every call answered with a promise 150 ms later, over sessionStorage under `cloudlet-lab:center:custom`), Revive (the laboratory's `revive` gives the toasts' buttons and forms back by their `data`, `{ demo: 'undo' \| 'undo-fails' \| 'reply' }`), a change starts over with a new controller and center, kept in the address (`persist=1`, `storage=custom`, `revive=0`); "Link" (a toast with a link to the section), "Forget storage" and "Spoil storage" (remove the key or write text that is not a stored document, in the chosen storage, without touching the center), "Stored" (entries and bytes under the key in both storages, read straight from them, and the custom storage's reads, writes and calls in flight), "Diagnostics" (the controller's last six, by `onDiagnostic`: code, source, message) and the stored text; Backdrop — the center's `backdrop` Blur / Tint / None, Layers Auto / Progressive / Single (`motion.overrides.backdrop.layers`: the center's own count, the layer knob, one), the tone alone while the page scrolls, `data-reduced-transparency` on `<html>` and Page Plain / Busy (a page four screens or more of coloured stripes, spots, lines of text and 64 px headings, following the theme), kept in the address (`backdrop=tint\|none`, `layers=progressive\|single`, `scrollTint=1`, `transparency=1`, `page=busy`, `meter=1`); Frame meter — the frames of the last motion in the corner away from the center (p95, the worst, those over 34 ms), counted only while the center, its list or the page moves and asleep at rest; Measure — "Fill 20", then opening, a page scroll under the open center (`scrollBy` every frame, 3 s down and back up) and closing for Progressive, Single, both with the scroll tint, Tint and None, three runs each on the busy page, as a table of medians with the budget (p95 ≤ 20 ms, under 1 % over 34 ms) and "Copy JSON" with the window, the pixel ratio and the user agent; with knobs for the four tokens (written on the center's root only) and the layer count, the presets Default (the package), Bench, Lean and Single (the bench's tones, text below 4.5:1) and the numbers in force to copy as CSS and JSON, kept in the tab (sessionStorage); Center motion — every number of the drawer's motion as `motion.overrides`, the presets Bench, Island and Soft, `timeScale`, a "Stack" section with a knob for every number of `stack` and its own presets Bench, Island and Soft, and the numbers in force as text, kept in the tab (sessionStorage) |
| `?fixture=center&agent=1` | The same page with an "Agent" section: its own `createAgent()` with the allow switch (No callback / Always true / Always false / Ask, with Approve and Deny) reads the controller and its center through `toasterAgent(controller, { center })` and reconnects when Group by or Persist start the page over; the snapshot as a list (the Toaster, toasts with their place in the center, the center — open, panel, entries, unseen — groups — key, count, expanded — and the notifications in the center — kind, title, description, time, unseen, action with its `agent` marker, fields only as filled and by whom) and as JSON; presets for the center's verbs (`open`, `close`, `clear` of the center, `expand`, `collapse`, `clear` of a group, `show`, `dismiss`, `fill`, `press`, `submit`, `cancel`, `retry`) with refs from the snapshot, the results with "Needs a person"; the `subscribe` records (ref, key, before → after, reason, source); "Agent scene" clears the Toaster and the center and puts in, without timers, the group "Deploys" (Deploy started, Health checks passed, Deploy finished), "Message archived" ("Undo", `agent: 'allow'`), "File moved to trash" ("Restore", no marker), "Workspace deletion requested" ("Delete now", `agent: 'deny'`), the form "Anna asks" ("Send", field `reply`), "Storage almost full" and the live toast "Upload finished" (`duration: null`); "Pressed" counts each run of those four (`data-undo`, `data-restore`, `data-delete`, `data-send`); `window.__cloudletLab.callTool` is the section's agent |

This is browser UI in an app window: hardware Dynamic Island, Web Push, real keyboards and safe
areas, physical phones, screen readers and the minimum browser versions are outside what it proves.
