# Changelog — cloudlet.dev

Changes to the website and to the shadcn registry items that have no npm package. Registry items are
installed as source, so they have no versions: a section is named after the day it reached
cloudlet.dev, and the tag `kit-vYYYY.MM.DD` on `prod` makes it the GitHub Release of the kit for that
day. The history of the npm packages is in their own changelogs:
[`@cloudlet/toast`](../../packages/toast/CHANGELOG.md), [`@cloudlet/agent`](../../packages/agent/CHANGELOG.md).

## 2026-12-03

### Toaster

- The `toaster`, `notification-center` and `onboarding-island` items install `@cloudlet/toast@1.7.0`,
  which adds the `@cloudlet/toast/guide` subpath the Island tour is built on; what changed in the
  package is in [its changelog](../../packages/toast/CHANGELOG.md).

### Website

- The Onboarding docs have a section on the tour in the Island, `/docs/components/onboarding#island`:
  a live example where the page stays bright and pressable under the tour and a button sends a
  notification in the middle of it, the item's installation, its props and labels, and how the
  agent sees a tour that holds the Island.
- A new Toaster page, `/docs/components/toaster/guide`, documents `@cloudlet/toast/guide`: your own
  content in the Island with `useIslandGuide`, what `show` answers, notifications that wait while it
  is there, focus, F6 and the arrow keys, and following the Island's frame; with a live hint.
- The agents reference lists the Toaster record's `guest`, set while a tour holds the Island.
- Installation lists the `onboarding-island` item.

### Onboarding

- New registry item `onboarding-island` (`npx shadcn@latest add @cloudlet/onboarding-island`):
  `OnboardingIsland` shows the tour's steps in the Island of a mounted Toaster instead of the dark
  pill. The page stays bright, scrolls and takes presses; a ring springs from target to target and a
  thin thread runs from the Island to it, bending towards the pointer. It takes the props of
  `Onboarding` except `overlay`, plus `controller`, and `labels.tour` names the Island for screen
  readers while the tour holds it. A tour opened by a press moves focus into the Island; Tab and F6
  reach it, ← → and Esc work there. Notifications sent during the tour wait in the stack, and those
  still there open after it (give one `duration: null` to outlive the tour). The item brings `onboarding` and depends on `@cloudlet/toast`; it does not bring
  `toaster`, so your own Toaster file stays as it is.
- `useOnboardingIslandAgent` in the same item connects that tour to the experimental agent bridge
  with the same record, verbs and rules as the highlight's; the Toaster's record says the Island is
  taken by the tour, `guest: { ref }` with the tour record's `ref` (passed as the new `guestRef`
  prop), and refuses to open notifications until it ends. Screen readers keep naming the Island by
  `labels.tour`.
- The `onboarding` item has a new file, `engine.ts`: the steps without a face (the current step, its
  waits, the memory and how the tour finished), shared by the highlight and the Island.
  `onboarding-agent.ts` now imports it instead of `onboarding.tsx`, so the agent adapter no longer
  pulls in the highlight and its CSS. Nothing changes in how `Onboarding` behaves; installing the
  item again adds the file.

## 2026-12-02

### Website

- The site's description (in search results and link previews) names the whole kit: the
  notification center and the product tour as well as notifications, the color picker and the palette.
- `/` starts with less JavaScript: the install section's tour and notification center panel load
  when the section nears the screen (or on a press that comes earlier), not with the page's first
  scripts. They showed nothing before Start tour or the bell anyway.
- The install section's component switch on `/` and the device switch on `/toaster` show the active
  choice readably from the first frame: until the sliding highlight is in place (before the page's
  script runs, or without it), the active segment carries the highlight itself instead of showing a
  light label on the light row.
- On `/`, the Toaster scene ("Same toasts. Softer landing.") says that Toaster shows the
  notifications one at a time, each for its full time, so after Send three its phone empties later
  than the plain stack: in the text above the phones and in the Toaster phone's caption.
- The Toaster docs' Preview inherits the package's flight to a new edge: changing Position or Side
  moves the stack there on a spring instead of jumping.
- On `/color-picker` the page's paint no longer jumps when, while you drag the page color, its
  lightness passes another palette color's: two colors of nearly the same lightness now trade places
  on the paint smoothly, blending as they pass, instead of swapping in one frame.
- The paint on `/` and `/color-picker` comes back after the laptop sleeps or the GPU resets: while
  its WebGL context is lost the page shows its flat color, and once the browser gives the context
  back the paint is drawn again without a reload. Leaving either page now releases its context at
  once. Without WebGL 2, a section's still paint is worked out only while it is near the window and
  no longer again for every resize elsewhere on the page.
- In the install section on `/`, an emptied title shows the starting one ("Saved") faded in its
  field, and Run sends and Copy copies that same title, instead of sending "Saved" while the code
  showed and copied `""`; the same for the notification center's line. The component's name over the
  code no longer blurs in when the page loads, only after a switch.
- A notification sent from the hero or the install section in a background tab is no longer lost
  when its flight ends before the hand-off.
- After a hash typed into the address bar (or set by a script), going on through the docs and then
  Back shows the page of the address again, instead of leaving the last page on screen under it.
- Back and Forward between `/` and a component's landing keep their morph through framework updates:
  the site now plays them itself on the Navigation API and holds the browser's scroll until the new
  page is in. Browsers without the Navigation API move through history without the morph. Turning
  on reduced motion after pressing an "Open …" link now also stops that transition.
- In the Toaster scene on `/`, buttons pressed before the live phone has loaded are all kept and
  play in the order they were pressed once it is ready (before, only the last one survived), and
  the first step it plays by itself no longer replaces a press or plays on top of one; it also waits
  until most of the phones are on screen, not for the first sliver. The plain stack's icons now draw
  the same glyphs as the Toaster's.

### Color picker and Color palette

- The picker reads shadcn's `--radius`: the panel's corners are a step above it, the value field
  and the format switch at it, the area and the buttons a step below, as shadcn's own components
  take theirs; the swatch, the sliders and their handles stay round. A theme with another radius
  reaches the picker without editing its CSS, and one without `--radius` keeps the old corners.
- The checked format is a `--primary` pill with `--primary-foreground` text, like a primary button,
  and the copy check turns `--primary`; a theme without them keeps the neutral background pill. The
  theme presets on `/` now set a primary and a radius too, so switching them reaches the picker's
  corners and its checked format.
- The sliders' pressable bands no longer overlap: hue takes presses from the area's edge down to
  the middle of the gap above opacity, opacity from there down to the format switch, each at least
  24 px tall. A press on the lower half of the hue slider no longer changes the opacity, and the
  bottom rows of the area, the darkest colors, belong to the area instead of the hue.
- A panel that crosses the viewport's edge on both sides, from a swatch in the middle of a narrow
  screen, moves along the edge until it is inside instead of hanging past it and scrolling the page
  sideways; its swatch moves back by as much, so the panel still grows out of the swatch pressed.
  The palette's fourth color opens fully on a phone.
- The palette's `onChange` gets a second argument, a `ColorPaletteChange`: which color was set,
  added or removed, by its index, or `format` when all of them were rewritten; the agent adapter
  passes it on for steps too. The palette docs' Preview uses it, so after two colors that read the
  same in the current format, removing the first and switching the format back no longer gives the
  remaining one the removed color's digits.
- Swatches keep their identity when the app shortens or reorders the list itself: an agent's
  `remove` (or any removal from outside) takes the removed color's swatch with it, so a picker a
  person has open stays on the color it was opened for, instead of the last swatch being dropped
  and the open picker landing on the next color.

### Notification center

- The bell is its own file, `components/ui/notification-center-button.tsx`, which
  `components/ui/notification-center.tsx` re-exports, so existing imports stay as they are. It
  imports nothing of the panel: a page can show the bell at once and load the panel later.
- The `toaster` and `notification-center` items install `@cloudlet/toast@1.6.0`, whose stack flies
  to a new edge instead of jumping there.

## 2026-12-01

### Website

- The docs have a Notification center page, `/docs/components/notification-center`, after Onboarding
  in the sidebar. The center shows the app's own notifications from any source and never mixes them
  with toasts. Its Preview keeps its own list: "Send a notification", "Send a group" and "Load from
  the server" add to it, the bell counts what is unread, and Side and Backdrop change the panel and
  the code under it. Installation covers npm and the registry item; Usage shows the array and its
  callbacks; each feature has a sentence or two and its live example right under it: notifications
  from a REST API, from a WebSocket, groups, read state and the badge, custom cards with
  `renderNotification`, and controlled open; short sections cover your own button, swipes, the
  backdrop, SSR and Next.js, CSP and styling; the API Reference covers `@cloudlet/toast/center` and
  the registry item, with its tables as cards on phones. The page, its Preview and its examples are
  in its Markdown copy and in `llms-full.txt`.
- Notification center joins the kit's lists: the Components panel in the header, the footers, the
  docs' Introduction and the kit's Installation (the table, "With npm" and Next steps).
- On `/` the install switch has a Notification center segment: its command, a short snippet of an
  app that keeps its notifications in state and, behind its `<NotificationCenterButton />`, a live
  bell over the snippet's own list; Run adds the line's notification to that list, the badge counts
  it unread and the bell opens the center, which marks it read, while the page's Toaster is left
  alone. With five segments the switch scrolls sideways, its edge fading, when it is wider than its
  column, and the chosen segment moves to the middle.
- The docs search lists pages whose title holds every word of the query first, and keeps at most
  five matching sections of a page, so a page that only mentions a word often no longer pushes the
  page about it out of the results: "agent" finds Agents, `createAgent` and `toasterAgent` at the
  top.
- On the narrowest phones (320 px) the kit's page no longer scrolls sideways: the install switch
  keeps its four components in one row, and the onboarding item's address and import path wrap
  inside their cards instead of stretching them.
- The unpressed names in the install switch keep 4.5:1 over the hero's paint in every palette: the
  switch's backing is a little denser.

### Toaster

- The `toaster` item installs `@cloudlet/toast@1.5.0`, which adds the notification center, smoother
  trackpad swipes and the Island's fix for CSS `zoom` (1.4.1, never published to npm); what changed
  in the package is in [its changelog](../../packages/toast/CHANGELOG.md).

### Color picker and Color palette

- A color whose hue does not reduce to a finite number, such as `hsl(1e309 100% 50%)`, `hsl(1e308turn
  100% 50%)` or an `oklch()` with an infinite hue or chroma, no longer parses: the picker's value field
  treats it like any other text it cannot read, instead of sending `#NaNNaNNaN` to `onChange`, and the
  palette keeps such a string as written. Ordinary colors parse as before.

### Notification center

- A new item, `notification-center` (`npx shadcn@latest add @cloudlet/notification-center`), adds two
  files: `components/ui/notification-center.tsx` with `NotificationCenter`, the package's panel with
  every prop as it is, `useNotificationCenter`, and `NotificationCenterButton`, a ghost icon button
  with a bell and a badge of the `count` the app gives it (`99+` above 99; the accessible name keeps
  the exact count, "Notifications, 3 unread"); and `components/ui/notification-center.css`, which
  maps your shadcn tokens (`--popover`, `--border`, `--accent`, `--ring`) onto the center's and
  styles the button. The item depends on `@cloudlet/toast` at the version the `toaster` item
  installs and on no other registry item; it leaves the `toaster` item's files and your
  `package.json` as they are when both are installed.

### Onboarding

- New registry item `onboarding` (`npx shadcn@latest add @cloudlet/onboarding`): a product tour that
  dims the page around a cutout springing from target to target as one shape, with a dark pill
  beside it that carries the step's title, text, count and Back, Next, Done and Skip. Steps are data
  (a selector, a ref or a function for the target, or none for a step in the centre); `open`,
  `step`, `onOpenChange` and `onFinish` with the reason; → ← and Esc, focus kept in the pill and
  returned after, each step announced; `advanceOn: "click"` for a step that goes on when the target
  is pressed; `overlay="none"` for a ring on a bright page; `storageKey` to show a tour once.
  Reduced motion, forced colors and reduced transparency have calm equivalents. Nothing goes into
  `package.json`.
- `useOnboardingAgent` in the same item connects the tour to the experimental agent bridge: the
  snapshot reads whether it is open, the step it shows and every step's title and text; the verbs
  `start`, `next`, `back`, `go` and `close` never move past a step that waits for the person.
- The docs have its page, `/docs/components/onboarding`, with a live Preview over a small app and
  examples without dimming, with a controlled step, shown once and with steps in the centre.
  Onboarding joins the header's Components panel, the footers, the docs' Introduction and
  Installation, `llms.txt`, and the switch of the install section and the FAQ on the kit's page.
- A target sitting right below a sticky header, its centre in view but the cutout's edge under the
  header (or inside the page's `scroll-padding-top`), scrolls into the middle like one out of view;
  a target inside the sticky header itself does not scroll.
- `exit` says how the tour leaves when the app closes it through `open`: `collapse` (the default)
  folds it back like Skip, `complete` opens the cutout past the screen like Done. The agent's `next`
  on the last step now leaves that way too, instead of folding the tour back.
- Focus goes back where it belongs in more cases: to the button pressed to open the tour where the
  browser does not focus a pressed button (Safari), and to the opener when the app unmounts an open
  tour. Tab inside a target follows the browser's order: positive `tabindex` first, one radio
  button of a group.
- The record under `storageKey` remembers more: `lastShownAt`, written every time the tour shows,
  and `completedAt`, the first time it was completed, which a later Skip keeps. It stays
  `version: 1`, and a record written before reads as it is. Showing a tour once works as before.
- `remind` brings a tour back: `<Onboarding defaultOpen storageKey="tour" remind={{ every: '6h',
  for: '7d' }} />` opens on its own again once `every` has passed since it last showed, until `for`
  has passed since it first showed. It checks at mount and when the person comes back to the tab,
  and waits while focus is in a field or a modal dialog is open; Skip and Esc put it off until next
  time. Opening on its own after mount calls `onOpenChange(true)`. A controlled `open` is never
  changed, and without `remind` the tour still shows once.
- A `remind` tour that has been completed shows a "Don't show again" checkbox on every step of its
  later shows, on its own line above the buttons. Checking it stops the reminders at once, however
  that show ends; unchecking it brings them back. It comes first in the pill's Tab order, Space
  toggles it, ← → still step and Esc still skips. Its text is `labels.dontShowAgain`.
- `useOnboardingAgent` follows `remind`: an uncontrolled tour it holds opens on its own when a
  reminder is due, as the tour does, and the agent hears that opening from `system`. The record in
  the snapshot gains `remind` — `nextAt`, `endsAt` and `dismissed` (`null` without `remind` or
  `storageKey`) — read again whenever the tour's record is written, also from another tab. The
  agent's `close` puts the tour off until `nextAt`; only the person checks "Don't show again".
- The Onboarding page describes reminders: `remind` with its durations and defaults, when the tour
  checks and waits, Don't show again, the record's new fields and the version-in-the-key recipe,
  `remind` in the agent's snapshot, and the Props, Labels and keyboard references. A new Remind
  example has a +6 h button that moves the record's times back, so a reminder, the checkbox and the
  end of the week can be tried without waiting.
- A step whose target is not on the page yet waits for it instead of jumping to the centre: the pill
  already shows the step with Next turned off (Back, Skip, Esc and ← still work), the cutout stays on
  the previous target — or, when that has gone too, closes into a point where it was — and when the
  target appears the cutout flies to it from there. The step's `timeout` (5000 ms by default, `0` to
  not wait) bounds the wait; past it the step shows in the centre as before, with a development
  warning and Next back on a step with `advanceOn`. While it waits the tour's layer carries
  `data-pending`, and `onWaitChange` reports `{ step, for: 'target' }` when the wait starts and
  `null` when it ends. A target that leaves the page while its step shows closes the cutout where it
  was, not in the screen's corner, and under reduced motion the pill lands beside the new cutout
  rather than the previous one.
- A step can get the page ready itself: its `before({ signal })` is called each time the step becomes
  current, however it got there, to open a menu or go to another page with the app's router. The
  tour waits for the promise it returns — the pill shows the step with Next off, `onWaitChange`
  reports `{ step, for: 'before' }` — and then for the target as usual, all within the step's
  `timeout`, which counts from the start of the step. The signal aborts when the step stops being
  current (Next, Back, Skip, Esc, the app closing the tour, unmounting) or the timeout runs out, and
  a promise that settles after that changes nothing. A throw or a rejection is a development warning
  and the step goes on to its target; a rejection caused by the aborted signal is not. A `before`
  that returns nothing, with its target already there, shows the step at once. New type
  `OnboardingBeforeContext`.
- A waiting step looks and sounds like one: the count in the pill pulses softly (still and dimmed
  under reduced motion, in the system's grey in forced colours) and eases back to full when the step
  shows, the pill is `aria-busy`, and the live region says "Step 3 of 5. Title. Loading…" until the
  step shows, then the whole step as before. A step that shows within the announcement's delay is
  spoken whole, with no loading words first. New label `labels.waiting` (`"Loading…"`).
- A step can go on by any event on its target, not only a press: `advanceOn: { event, when }` moves
  the tour on when `event` happens on the target, or bubbles up to it from inside, and `when`, if
  given, returns `true` for it — typing the right value in a field (`'input'`), picking an option
  (`'change'`) or the app's own event dispatched on the target (`new CustomEvent('project-created')`).
  Such a step waits for the person like one with `'click'`: no Next, → does nothing, and the agent
  bridge does not step past it. A `when` that throws is a development warning and the step stays.
  New type `OnboardingAdvance`.
- The agent bridge sees a step that waits: the tour's record has `waiting` — the step, whether it
  waits for its `before` or for its target, and the target as a selector — and `null` once the step
  shows; `next` on a waiting step answers that it is waiting for its target, or getting ready, and
  the snapshot lists no `next` meanwhile. `back`, `go` and `close` work as before, and `go` or `start`
  to a step with `before` runs it, so an agent can take the person across pages. A step with
  `advanceOn` now waits for the person even while its target is on another page, so an agent no
  longer steps past it there; the current step shown without its target after its `timeout` gets
  `next` back, as it gets Next. Waiting reaches subscribers as no change of its own; the app's own
  `onWaitChange` is still called. New type `OnboardingEntryWaiting`.
- The Onboarding page describes waiting steps and tours across pages: a step waiting for its target,
  `timeout` and what happens when it runs out, `before({ signal })` with a menu that opens and a
  request that stops, `advanceOn: { event, when }` with a field, a choice and an app's own event,
  `onWaitChange` and `data-pending`; a recipe for a tour across pages in the Next.js App Router (the
  tour in the root layout, `router.push` in `before`) and in a plain React app; the record's
  `waiting` and the new `waitsForPerson` rule in the Agent section; `before`, `timeout`, the object
  `advanceOn`, `onWaitChange` and `labels.waiting` in the references, and what a screen reader hears
  while a step waits. Two new examples: Menu, where pressing File opens a menu and the next step
  lands on its item, and Waiting, with a target that appears a moment later and one that never does.
- A step with `advanceOn` moves on once the event has reached the page's own handlers, not in the
  middle of them: with a real press the next step's `before` ran before the target's own `onClick`,
  so a File button that toggles its menu closed the menu that `before` had just opened, and the next
  step waited out its `timeout` in the centre. The registry item carries the change.
- Groundwork for a "get started" checklist built from the same steps as the tour: a step takes
  `task`, a short line for the checklist (the tour does not read it), and the item's `storage.ts`
  keeps a checklist record of its own (the tasks done, and whether it was completed or dismissed)
  that is read as strictly as the tour's, ignores ids the current list no longer has, and tells
  watchers of its key about each write. The tour's record is unchanged. The registry item carries the
  change.
- A tour of one step shows no "1/1" count and no Back in its pill, and a screen reader hears its title
  and text without "Step 1 of 1": there is nowhere for them to lead. Skip, Done (or the wait for a
  press on the target), the "Don't show again" checkbox and the wait for a target are as before; →
  and Done complete the tour, ← does nothing. Tours of two or more steps are unchanged. The registry
  item carries the change.
- The checklist itself, `OnboardingChecklist` in the item's new `checklist.tsx` and `checklist.css`:
  a dark pill in a corner of the screen with a progress ring, "Get started" and "2/5" grows into a
  panel with the list of tasks, Collapse and Dismiss, and folds back into the same shape on the
  tour's springs, picking a quick second press up where it is; the rows appear one after another, a
  done task's check draws as a line, the count and the caption change through a blur and the ring
  fills. Progress comes from a controlled `done` or, with `storageKey`, from the checklist's own
  record; when every task is done the caption turns to "All set", the panel opens with every check,
  folds back and the checklist leaves, and Dismiss puts it away at once (`onFinish` says which); one
  that finished does not come back with `defaultOpen`, while an explicit `open` shows it. `open`,
  `expanded`, `active` and `done` are each controlled or not; `position` takes the four corners. The
  pill is a button with `aria-expanded` and the progress in its name, Esc and Collapse fold the panel
  and return focus to it, a done task stays in the list with `aria-disabled` and "done", and a live
  region speaks each task getting done and "All set"; reduced motion swaps the pill and the panel with
  a short fade. Pressing a task only reports it so far. The tour's file exports its motion numbers
  and three helpers the checklist shares. The checklist is not in the registry item yet.
- A checklist task now shows what it is about: pressing a task that is not done (or setting `active`)
  folds the panel and shows the task with the tour's `Onboarding` of that one step, grown out of the
  pill — a ring on its target with the page left live (`overlay="dim"` darkens the page around it)
  and a pill with the step's title and text. Acting on the target marks the task done: a press on it,
  or the step's own `advanceOn` event; the check, the count and the ring update, the live region says
  "Create a project: done. 2 of 5.", and the last task goes on into "All set". A task without a target
  stands in the centre and its Done marks it; a target that is not found leaves the pill in the centre
  with Close alone, and nothing is marked. Close and Esc end the show without marking, and focus comes
  back to the pill. The step's `before` and its wait for the target work as in the tour, so a task can
  lead to another page. `onActiveChange` reports `null` when a show ends, and `onDoneChange` the list
  with the task marked.
- The checklist joins the experimental agent bridge through `useOnboardingChecklistAgent` in the
  item's new `checklist-agent.ts` (the checklist does not import it): an agent reads whether the
  checklist is open and expanded, the task shown, the progress and every task's line, title, text and
  whether it is done; it expands and collapses the list, shows a task the way a press on it does and
  ends the show. No step marks a task done or puts the checklist away — only the person acting on the
  task, or the app, does. `agent.subscribe` hears `open`, `expanded`, `active` and `done` with who
  changed them (the person, the agent, the app, or the checklist itself for the "All set" beat). The
  tour's adapter exports the bridge plumbing both share; the registry item carries that change, the
  checklist's adapter is not in it yet.
- `npx shadcn add @cloudlet/onboarding` now installs the checklist too: `checklist.tsx`,
  `checklist.css` and `checklist-agent.ts` join the item next to the tour, still with no dependencies.
  The registry's build checks that the checklist imports only React, `lib/spring`, the tour and its
  sibling files, and never an adapter; a clean Next.js app installs the item, marks a task by pressing
  its target and finds it done after a reload in Chromium, Firefox and WebKit, and its bridge snapshot
  carries the checklist's record.
- The Onboarding page describes the checklist: a Checklist part of Usage (tasks from the same steps
  and their `task` line, what a task's show looks like, what marks a task done and what does not, its
  own `storageKey` record, All set, Dismiss and bringing it back through `open`, the four corners and
  a recipe for a Toaster in the same corner or on a phone), a live Checklist example with four tasks
  under its own key and a Reset, the checklist's agent adapter in the Agent section, and Checklist
  props and labels, the step's `task`, the record and the outcome in the references, with the
  checklist's keys and announcements. A tour of one step is described as having no count and no Back.
- A done task in the checklist is named "Create a project, done" in every browser: its "done" was a
  hidden element of its own, which browsers set apart with a space ("Create a project , done"); it is
  now part of the task's name itself. The registry item carries the change.
- A task undone during the checklist's "All set" beat (a controlled `done` loses an id, or the list
  gains a task) stops the beat: the checklist no longer leaves as completed a moment later, and the
  outcome the beat wrote to its record goes, so a `defaultOpen` checklist shows again on the next
  visit. A step with `advanceOn` in a tour whose controlled `step` the app keeps where it is asks
  again on the next event instead of never again. The registry item carries both changes.
- A tour step with `advanceOn` but no target keeps Next: it had nothing to act on, so the tour could
  not go on. A step whose target the app replaces along with its `placement` or the tour's `overlay`
  goes on by the event on the new target, not the old one. A reminder put off by a library's
  `aria-modal` dialog opens once that dialog leaves the page, even without a `close` event or a focus
  change. The checklist's panel is capped at the viewport and scrolls a long list inside it, and a
  checklist shown again during its leave starts over with `defaultExpanded` and no task, as every new
  show does. Through the agent adapters, `expand` fails when the app opens the list but keeps its task
  shown, a checklist's `defaultDone` is written to its record as the checklist alone writes it, the
  tour's `remind` is read again when the person comes back to the tab, so `nextAt` turns `null` once
  the reminders have ended, and reminders that end past the latest date a `Date` holds read as that
  date instead of throwing. The registry item carries the changes.
- A step with `advanceOn` keeps Next and →: pressing its target (or its `advanceOn` event there)
  goes on, and so does Next, so a person who would rather read on is never stuck. The new step flag
  `requireAction: true` brings back the strict step: no Next, → does nothing, and the agent's `next`
  is refused; without `advanceOn` it goes on by a press on the target. Through the agent adapter,
  `waitsForPerson` is true only for such steps. In the checklist a task with a target is still marked
  only by acting on it — `requireAction` is `true` there unless the step says `requireAction: false`,
  which gives its show a Done that marks the task too.
- If you copied the component earlier: a step with only `advanceOn` now also has Next and →. To keep
  such a step strict as before — no Next, → does nothing — add `requireAction: true` to it.
- A step's `target` can also be `{ id }` (found by `getElementById`, no escaping), `{ testId }`
  (found by `data-testid`, or the attribute the new `testIdAttribute` prop of `Onboarding` and
  `OnboardingChecklist` names, such as `data-cy`; the value is escaped) or an element itself;
  selectors, refs and functions work as before. In development the console warns about a target that
  can never point at anything and about a `testIdAttribute` that is not an attribute name, and the
  agent's `waiting.target` names the new forms (`id "billing"`, `test id "billing" ([data-testid])`,
  `element <button#create>`). A target the page replaces with a new element is found again and
  followed, and `advanceOn` listens on the new one.
- Steps that ask the person to drag something: while a pointer is pressed and moved, an HTML drag
  runs (or a library such as dnd-kit moves the target with a transform), and for a few calm frames
  after it, a key or a transition, the tour measures its target every frame, so the cutout and the
  ring stay on it. During the drag the pill holds its place and lets the pointer and drops through,
  the page is not scrolled to the target, focus stays put, and Esc and the arrows belong to the drag
  — also while focus is on something draggable — instead of skipping or paging the tour; once the
  drag ends the pill springs beside the target. A step's new `areas` (drop zones, in the same forms as
  `target`) are cut out of the dimming beside the target, outlined, kept live and in the Tab round,
  followed as they move, and listened on by `advanceOn`, so `advanceOn: { event: "drop" }` goes on
  when something lands there. New `--onboarding-area-edge` and `--onboarding-area-ring` variables
  style their outline; the layer carries `data-dragging` during a drag.
- The checklist flows from task to task: when a task's show ends — the task done, Close or Esc — the
  list opens again with the new check drawing and the next task not done marked and focused, so
  Enter goes on to it. The new `afterTask` prop picks this (`"list"`, the default) or staying folded
  into the pill (`"pill"`, as before). The panel folds only for a show or by the person's hand, a
  panel folded on purpose stays folded after a show the app or the agent starts, and with
  `storageKey` the record keeps whether the person left it open or folded (an optional `expanded`
  field; still version 1, older records read as they are), so it comes back that way after a reload.
- The Onboarding page is shorter and every feature shows its live example right under its two or
  three sentences: Usage, then Steps without a target, Targets, Without dimming, Controlled step,
  Acting on the target, Menu, Waiting for a target, Drag and drop (a card dragged into a column with
  plain pointer events), Tours across pages, Show once and Remind; then Checklist, Styling, Reduced
  motion, Agent and the API Reference, which now holds the edge cases. The separate Examples list is
  gone. The registry item carries the changes.

## 2026-11-29

### Website

- The "Reduce motion on this page" switch in the kit's Accessibility principle now calms the Toaster
  too: the Island of the page and the Toaster on the scene's phones change state without motion while
  the switch is on, and move again when it is off. The note under the switch no longer says the
  Toaster only follows the system setting.
- The docs have an Agents page, `/docs/agents`, next to Installation: what the experimental agent
  bridge `@cloudlet/agent` is for, how each component connects, permissions and the person's part,
  who changed what, tools for a model and WebMCP. A new Agents group in the sidebar holds Connect a
  model (recipes for the Vercel AI SDK and the Anthropic SDK, OpenAI's JSON Schema, changes between
  turns, a notification tool of your own) and the references of `createAgent` and `toasterAgent`.
  The Toaster, Color picker and Color palette pages gain an Agent section, the Toaster's Types list
  the `agent` marker of commands and forms, and `llms.txt` mentions the bridge.
- The Agents page has a live demo: Run starts a scripted agent, with no model behind it, that works
  through the bridge's two tools on the page's own Toaster and on a color picker and palette, with a
  log of every tool call and its JSON. Its press of an unmarked action needs a person: the Island
  opens on that notification and the run waits until you press it there (or Skip). The demo's code
  loads as the card nears the screen; before that, and without JavaScript, the card shows the log
  of a sample run. Its colors are soft pastels of one harmony: the palette holds the Analogous
  colors of a sky blue, and the agent turns the accent to its peach complement.
- The site no longer shows the package size: the Toaster's FAQ drops "How big is it?" (and its
  subtitle no longer promises answers about size), and the "Fits your stack" benefit says there are
  no runtime dependencies instead of a first-load figure.

### Toaster

- The `toaster` item installs `@cloudlet/toast@1.4.0`; what changed in the package is in
  [its changelog](../../packages/toast/CHANGELOG.md).

### Color picker and Color palette

- The `color-picker` item adds a sixth file, `components/ui/color-picker/color-picker-agent.ts`, and the
  `color-palette` item a third, `components/ui/color-palette/color-palette-agent.ts`. Their hooks
  `useColorPickerAgent` and `useColorPaletteAgent` connect the component to the Cloudlet agent bridge
  from the outside; the components never import them, nothing runs until you do, and neither item adds
  a dependency.
- `useColorPickerAgent` and `useColorPaletteAgent` tell the agent bridge what their steps take:
  `set [color]` on the picker; `set [index, color]`, `add [color]` and `remove [index]` on the palette,
  numbers counted from 0, colors in hex, `rgb()`, `hsl()` or `oklch()`. The bridge hands these lines
  to a model next to the snapshot.

## 2026-11-25

### Website

- [/r/registry.json](https://cloudlet.dev/r/registry.json) names `https://cloudlet.dev` as the registry's
  homepage; it pointed at the Toaster's page.

## 2026-11-24

Cloudlet becomes a kit. [cloudlet.dev](https://cloudlet.dev) opens on the kit's own page, the
documentation is one tree at [/docs](https://cloudlet.dev/docs) (the former addresses redirect), and
two components join the Toaster: the Color picker and the Color palette. Both are shadcn registry
items with no dependencies besides React: the CLI copies their source into your project, and there is
no npm package to update. The `toaster` item now installs `@cloudlet/toast@1.3.0`; what changed in
the package is in the [root CHANGELOG](../../CHANGELOG.md).

### Color picker

- `npx shadcn@latest add https://cloudlet.dev/r/color-picker.json` adds five files:
  `components/ui/color-picker/color-picker.tsx`, `color-picker.css`, `color.ts`, `morph.ts` and
  `lib/spring.ts`. The component imports its own stylesheet, reads the shadcn tokens `--background`,
  `--foreground`, `--border`, `--ring` and `--muted`, and does not rely on Tailwind's preflight.
- `ColorPicker` is a round swatch that morphs into the panel on interruptible springs and back into
  the circle when it closes. `ColorPickerPanel` renders the same panel inline.
- The panel has a saturation × brightness area, a hue slider, an optional opacity slider (`alpha`),
  an editable value, a switch between hex, rgb, hsl and oklch, the eyedropper where the browser has
  one, and copy. `color`/`defaultColor` and `onChange` take and return strings in any of the four
  syntaxes; `format`/`defaultFormat`/`onFormatChange` and `formats` control the output, `name` adds
  a hidden input for forms, `labels` translates every text.
- The panel flips up or left when it would cross the edge of the viewport. It is not portalled: an
  ancestor with `overflow: hidden` clips it.
- Keyboard and screen readers: arrows move the area and the sliders (Shift for bigger steps), Home
  and End jump to the ends of a slider, and they announce "Saturation 40%, Brightness 80%",
  "Hue 48°" and "Opacity 50%". Escape, or Tab out of the panel, closes it; copying is spoken. Under `prefers-reduced-motion: reduce`, or inside any element with
  `data-reduced-motion`, it opens without the morph.
- About 9 KB min+gzip with React external (JS and CSS), measured by `npm run size:color-picker`.

### Color palette

- `npx shadcn@latest add https://cloudlet.dev/r/color-palette.json` adds `components/ui/color-palette/color-palette.tsx`
  and `color-palette.css`, and installs the color picker with it as a registry dependency.
- `ColorPalette` is a row of one to `max` colors (4 by default), each a `ColorPicker`. The add button
  appends the last color turned in OKLCH hue and opens its picker at once; a color is removed with
  Delete or Backspace, or the pointer's × on the swatch, down to one. Swatches grow in and fold away
  on springs, instantly under reduced motion or inside a `data-reduced-motion` ancestor.
- `colors`/`defaultColors` and `onChange` take and return an array of strings in `format`; the format
  switch in any picker changes every color. `name` adds one hidden input per color, `labels`
  translates the palette and, through `labels.picker`, its pickers.
- Keyboard and screen readers: the palette is a named group with one Tab stop; ← and → move between
  the swatches and the add button, Home and End jump to the ends. Each swatch is named "Color 2 of 3,
  #2f8f9d", and a removal is announced.
- About 3.5 KB min+gzip on top of the color picker (JS and CSS), measured by
  `npm run size:color-palette`.

### Website

- [cloudlet.dev](https://cloudlet.dev) is the kit's own page instead of a redirect to `/toaster`: the
  kit in one line, the `npx shadcn@latest add @cloudlet/<item>` command with a switch of the
  components, and every component with a link to its landing and its docs. The root has its own
  title, description and canonical address and is the first entry of `sitemap.xml`; the Toaster's
  title, description and link card moved to [/toaster](https://cloudlet.dev/toaster). The Color
  picker's page shares its card as a large image on X too.
- The top of [cloudlet.dev](https://cloudlet.dev) is painted: "Made to work together." on the color
  picker's grainy airbrushed paint, with the line "A Toaster, a color picker and a palette for React.
  Change one color and the whole kit answers.", the install command with a switch of the components,
  and two buttons under it — Browse components (the list in the docs) and Star on GitHub (the count
  shows from 100 stars). Beside the words are the kit's three components, live and at the same
  weight: the Toaster, whose record shows a success, an info, an error or an upload, and whose Send
  sends it into the page's Island (it flies out of the record; an upload turns into a success in
  place); the Color picker's panel, which sets the page color; and the Color palette, whose own colors
  paint the page. The paint spreads in from the picker on load, repaints from the control that changed
  it, and runs into the sky of the Toaster's chapter along a ragged airbrush edge. Once a change has
  settled the Island says "Accent updated" or "Palette updated", one notification updated in place;
  loading and scrolling say nothing. Reduced motion (the system's or the page's own switch) keeps the
  paint still, and without WebGL 2 a still frame of it stands in. On a phone the words, the command
  and the buttons come first, then the three components one under another.
- Under the first screen, on the sky, the Toaster's chapter: two identical phones, a plain stack of toasts
  on the left and the real Toaster on the right, and one row of buttons (Send one, Send three,
  Update, Take back) that sends the same notifications to both at the same moment. The plain stack
  fades them in and out and pushes the rest aside; Toaster stacks them and turns around halfway. The
  Toaster's phone is live (tap its stack to open it) and loads as the chapter comes near; on a phone
  the two stand one above the other. Then Open Toaster and its install command.
- Under the Toaster's chapter the sky runs into the color picker's paint and out of it again: the
  chapter of the Color picker and the Color palette is painted with the same grainy airbrushed frame
  as [/color-picker](https://cloudlet.dev/color-picker), in the page's one color (the hero's), with
  paper under its words and a ragged airbrush edge at its top and bottom. The paint loads as the
  chapter comes near and spreads in from the heading; it flows only while the chapter is on screen, the
  cursor stirs it, reduced motion keeps it still, and without WebGL 2 a still frame of it stands in.
  The hero and the chapter share one WebGL context, and the address of the kit's page does not change.
  The list of components that stood there is gone.
- In that chapter, "Same color. Better in hand.": two comparisons on identical sheets. The browser's
  own color input beside the Color picker, with a row of colors that sets both at once; a row of the
  browser's color inputs with a plus and a remove button beside the Color palette, with harmonies that
  fill both. Both sides hold the same color or palette, so a change on either shows on the other, and
  every change repaints the chapter: a press spreads out of the control, a drag repaints at once, and
  a palette of your own paints the whole page in its colors. Once a change has settled, the page's
  Island says "Accent updated" or "Palette updated" and keeps updating that one notification while it
  is on screen; loading and scrolling say nothing. Each comparison ends with Open Color picker or Open
  Color palette and its install command.
- Open Toaster, Open Color picker and Open Color palette on the kit's page open the landing out of the
  link itself: it grows from the link's pill to the whole window on a spring while the kit's page
  sinks back behind it, and the browser's Back shrinks it into the same link, with the kit's page
  where you left it. The header stays put. The color picker's landing opens in the chapter's colors
  (`?c=`), so its paint goes on where the chapter's was; a link off screen swaps the pages with a short
  blur. The header, its Components panel, the footers and the docs navigate as before, and with
  reduced motion or without view transitions every link is a plain navigation.
- Back on the sky under the color picker's chapter, Install: the `npx shadcn@latest add @cloudlet/<item>`
  command with a switch of the components, what the item adds, the same item by its address
  (`https://cloudlet.dev/r/<item>.json`) for a CLI that does not know the namespace, and the few lines
  that use it, which run on the page: edit the notification's title and Run (or press Enter) and it
  flies out of the `<Toaster />` line into the page's Island; the swatch after `<ColorPicker />` opens
  the real picker and the palette after `<ColorPalette />` is the real palette, with the code's values
  following them. Copy takes the code with your values. The page ends with Star on GitHub, large,
  and the install command once more.
- Between Install and Star on GitHub, Principles: four promises, each shown on the page. Motion — a
  picker to catch halfway, with slow motion at a quarter speed. Accessibility — a switch that reduces
  motion on this page (smooth scrolling, the sky's parallax, the scenes, the paint's spread and flow,
  the entrances and the transitions to a landing; the Color picker and the Color palette follow it,
  the Toaster follows the system setting), and the path Tab takes through a live picker. Your theme —
  three themes on the shadcn tokens for a picker and a palette, with the stylesheet they amount to and
  the Toaster's style editor. Tested, not promised — what the repository runs, each line with links to
  the files on GitHub. Then a short FAQ about the kit.
- The kit's page has a link card of its own on social sites and in chats: "Cloudlet" and "Made to
  work together" written in clouds across a starry night sky (it was the Toaster's). The docs
  pages share it on X as before, now with their own title and description there.
- At night the kit's clouds are dimmer and the words below the hero carry a soft halo of the night
  sky, so a moonlit cloud drifting behind a line no longer washes it out. The Paper and Terminal
  themes in Principles have darker text, so the picker's format switch reads at 4.5:1 in them too.
- [/color-picker](https://cloudlet.dev/color-picker): "pick a color, paint the page". One long grainy
  airbrushed paint lies under the whole page, recolored in one WebGL 2 shader by the picked color: the
  open panel beside the headline paints it, a new color bleeds out of the control that made it, and
  the paint drifts slowly (it stands still under reduced motion). A mouse or a trackpad stirs the paint
  like a liquid: it swirls behind the cursor in its own colors and settles back within a few seconds,
  and a click sets a swirl going; the paper under the text holds still, a click in Tools takes the
  color the stirred paint shows, and touch screens, reduced motion and a software WebGL keep it still. The theme picks the scene, the dark
  theme reading the paint the other way round; the paper lifts under every line of text, so the copy
  keeps the theme's colors at 4.5:1 or more, and the footer sits over a soft blur of the paint. Without
  WebGL 2 the page keeps a flat background of the color. The page keeps a palette of up to four colors
  whose first is the page color, and `?c=` keeps the palette in the address. Below the headline:
  - Palette: the color palette with harmonies (complement, split complement, analogous, tints) as
    hints that fill it; once the palette is yours, the whole page is painted in its colors;
  - Opacity: within the section the page's paint is as opaque as the alpha of an inline panel, with
    the value and a Copy button;
  - Tools: a click anywhere on the paint around the controls takes the color it shows there, or the
    arrows and Enter do, in every browser (worked out from the picture and the colors, not a
    screenshot); the compact picker and the same color in four formats, each copied by a click;
  - the inline panel with a keyboard cheat sheet and a reduce-motion switch, the two install commands
    and an example, and a FAQ.
- [/docs/components/color-picker](https://cloudlet.dev/docs/components/color-picker) is a component
  page: Preview, Installation, Usage (with styling, placement limits and reduced motion), Examples
  and API Reference — every prop and label, formats and their exact output, eyedropper and copy,
  keyboard and screen readers. Its Preview is a small playground: Component (the swatch or the
  inline panel), Format and Opacity change the live picker, the value its `onChange` gives and the
  code under the controls, with Copy; picking a format in the picker itself moves the control. Six
  live examples, each a picker to work with and its code: the inline panel, one format, opacity,
  the format kept in your state, a swatch painted from a CSS variable, labels translated into
  Spanish; code longer than eight lines starts folded under Show code. Formats now says what
  happens when your code changes `format`: `onChange` is not called until the color changes.
- [/docs/components/color-palette](https://cloudlet.dev/docs/components/color-palette) is the
  palette's own page, the third component in the sidebar: a Preview with Max, Format and Opacity,
  installation, usage, three live examples (in a form, colors in OKLCH, opacity) and its props,
  keyboard and labels; formats, the keys inside a picker and the picker's labels link to the color
  picker's page instead of being repeated. The Palette section of
  [/color-picker](https://cloudlet.dev/color-picker#palette) links to it under the palette, and
  the Introduction and Installation of the docs lead to it.
- Both pages are in `llms.txt`, `llms-full.txt`, as Markdown
  ([color-picker.md](https://cloudlet.dev/docs/components/color-picker.md),
  [color-palette.md](https://cloudlet.dev/docs/components/color-palette.md)), in search and in the
  sitemap. In Markdown a live example is the code of its file, and a Preview is a code it makes
  with what each control sets.
- The segmented controls of the docs Previews (the Toaster's, the color picker's, the color
  palette's) and the Theme switch on the kit's page have one look: a solid highlight slides under
  the chosen option on a spring and the label on it inverts. Under reduced motion it moves at once,
  and in forced-colors mode it takes the system's highlight.
- The header's Components button opens a panel of the kit's components: Toaster, Color picker and
  Color palette, each with a line of description, the current one marked. The panel grows out of the
  button on springs and shrinks back into it, a second press mid-way turns it around, and under
  reduced motion it appears at once. It opens on a click or a tap; Tab and the arrow keys move through
  it, and Escape, a press outside, focus leaving it or a new page close it. The logo leads to the
  kit's own page, Docs to the current component's docs or to `/docs`, and the header no longer links
  to the Playground.
- Star on GitHub replaces the GitHub icon in the header: one button of two icons, the GitHub mark and
  a star, on every width. From 100 stars it shows the count beside them (`128`, `1.2k`), read from
  GitHub when the site is built; the browser never asks GitHub.
- On phones the theme switch is one button that cycles System, Light and Dark, and the header with
  the logo, Components, Docs, the theme and Star fits one line down to 320 px; a larger system font
  moves the right-hand buttons to a second line instead of off the screen.
- Both footers, the cloud bank of the Toaster's landing and the one-line footer of the docs and the
  Color picker's page, carry the same row of links: Cloudlet (the kit's page), Toaster, Color picker,
  Color palette, Docs, GitHub and the MIT License. On phones the row wraps without separating dots,
  and every link is at least 24 px tall.
- `/color-picker` and its docs share a link card made from the top of the page.
- The style editor on [/docs/components/toaster/styling](https://cloudlet.dev/docs/components/toaster/styling) uses the
  color picker in hex, and the site no longer depends on `react-colorful`.

### Documentation

- The documentation is one tree for the whole kit at [/docs](https://cloudlet.dev/docs), with one
  sidebar: Getting started, Components, then the Toaster's own pages. The Toaster's pages moved to
  `/docs/components/toaster/…` with their slugs, the Color picker's page to
  `/docs/components/color-picker`.
- Two new pages open the tree. [Introduction](https://cloudlet.dev/docs) says what Cloudlet is, how
  engines (npm packages) differ from simple components (source through the shadcn registry) and which
  components there are. [Installation](https://cloudlet.dev/docs/installation) adds any item as
  `@cloudlet/<item>` or by its URL and installs an engine from npm, with every command in your
  package manager.
- The former addresses (`/toaster/docs/…`, `/color-picker/docs` and their `.md` pages) redirect
  permanently to the new ones. Search, `llms.txt`, `llms-full.txt`, the `.md` pages and the sitemap
  follow the new sidebar; `llms.txt` opens with a line about the kit, and the Introduction says
  that every page has its `.md` and where `llms.txt` and `llms-full.txt` are.
- The READMEs, the security policy and the issue template link to the new addresses.
- The Toaster's documentation is 14 pages instead of 16, shorter and answering first: no
  introductions, no retelling of the landing, no Next steps that repeat the sidebar, and every
  fact kept. The guides and the advanced pages link to the reference for every option, field and
  result it already lists instead of repeating it; each full setup file is shown once, so Content
  Security Policy shows only what the nonce adds to the SSR & Next.js setup. The sidebar shows the Toaster under Components, then Toaster guides (Notifications &
  time, Operations & cancellation, Forms, Styling), Toaster advanced (Positioning & offsets, SSR &
  Next.js, Content Security Policy, Accessibility) and Toaster reference (createCloudlet,
  Controller, Toaster props, Labels & announcements, Types).
- [/docs/components/toaster](https://cloudlet.dev/docs/components/toaster) is one component page:
  Preview, Installation, Usage, Examples and API Reference, a table of each export, what it is and
  its reference page. It takes in the former Installation and
  Quick start pages, which redirect permanently to its Installation and Usage sections in one step
  (their `.md` pages to the component page's `.md`).
- Its Preview is a small playground: Show a notification and Show five run on the page's own
  Toaster, Position, Side and Direction move it through all seven positions and right-to-left, and
  the `<Toaster />` code under them follows with Copy. Auto is centred: Left and Right turn on with
  Top or Bottom, and on Auto the code is `<Toaster />` at any width. The buttons in Examples, which run every demo
  of the catalog group by group, show their notifications where the Preview put the Toaster, and
  leaving the page puts it back. In Markdown and `llms-full.txt` the Preview is the code with its
  values, and an Examples snippet that a guide already shows is one line linking to that guide.
- Attention (what opens the Island on its own, after how long and how to change the delay) moved
  from Positioning to Notifications & time. The guides keep the demos that show their rule and send
  the rest to Examples.
- The reference describes fields, arguments and results as table rows, and every type on Types links
  to the page that uses it. Labels counted six controller messages; there are eight.
- The Playground is gone: [/toaster/playground](https://cloudlet.dev/toaster/playground) and
  `/playground` redirect permanently to the Toaster's component page, whose Preview and Examples
  replace it. The hero of [/toaster](https://cloudlet.dev/toaster) leads with Read the docs next to
  GitHub.
- On the kit's own pages (Introduction, Installation) Docs in the header leads to the kit's
  Introduction instead of the Toaster's page.

### Fixes

- Documentation pages keep the link card of their section (Toaster and Color picker; the color
  palette's page shares the color picker's); they had none.
- The cloud icon keeps its cut-outs in dark mode where the page sets a fill on SVGs, as the shadcn
  directory does.
- At 320 px [/toaster](https://cloudlet.dev/toaster) no longer scrolls sideways by a pixel: the
  install command fits the screen whole.
- The Color picker's panel comes to rest fully open. Its opening animations used to hold their last
  frame, which kept the clip a fraction of a pixel short of the panel's edges; in a WebKit that dropped
  frames it could stay far short, cutting off the panel's controls. Update the `color-picker` item to
  get the fix.
- The documentation and the Color picker's page no longer load the stylesheets of
  other pages they do not use. The logo and Docs in the header prefetched their page as soon as they
  were on screen, which preloaded the kit's hero and the color picker's CSS everywhere; they now
  prefetch when the pointer comes over them, on focus or on touch.
- In Tools on [/color-picker](https://cloudlet.dev/color-picker), a click on the paint takes the
  color under the cursor in windows wider than the paint's frame too; there it read the frame shrunk
  into the window's left part.
