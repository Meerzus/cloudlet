# Changelog

## 1.7.0 — 2026-12-03

New: the `@cloudlet/toast/guide` subpath, which lets your app hold the Toaster's Island with its
own content, such as the steps of a product tour, while notifications wait in the stack and open
after it. The root entry does not load it, and nothing changes for an app that does not use it:
upgrade from 1.6.0 in place. Published to npm as `latest` (`npm install @cloudlet/toast`); this
section takes in the trial prerelease 1.7.0-rc.1 (2026-12-02, npm `next`) and the change made after
it.

### Since 1.7.0-rc.1

- `IslandGuideContent.ref` names the guide for agents apart from `label`: `toasterAgent` reports
  the Island as held by `guest: { ref }` with this `ref` (else the `label`), so a guide can point
  agents at its own record on the bridge while screen readers keep reading its `label`. A nonempty
  string; anything else is refused as `invalid-input`. In 1.7.0-rc.1 the `label` named both.

### The Island guide

- `useIslandGuide(controller?)` from `@cloudlet/toast/guide` (the provider's controller when called
  without one) returns `show(content, options?)`, `hide()`, `active`, `frame` and `subscribeFrame`.
  The content is data, not a component: `title`, `body`, `counter` (a short position such as `2/5`),
  `actions` (`id`, `label`, `variant` `primary`, `quiet` or `default`, `disabled`, `role`),
  `pending`, `label` (the landmark's name), `ref` (its name for agents), and the callbacks
  `onAction(id)` and `onDismiss()` (Escape inside the guide; the guide stays until `hide()`). Each `show` takes the whole step and replaces the previous one.
- The Toaster draws the guide in its own theme in place of the stack: a dot, the title, the counter
  in monospace figures at the end of the row, the text and a row of buttons (a quiet one at the
  start, the rest at the end), with no close button. A title without text or buttons draws a compact
  pill, for a tour's last word. New `CloudletPart` names reach its parts through `classNames`:
  `guide`, `guide-header`, `guide-title`, `guide-counter`, `guide-body`, `guide-actions` and
  `guide-action`; its badge takes `badge`. The host carries `data-guide` meanwhile.
- `show` answers `{ status: 'shown' }`; `{ status: 'waiting', reason: 'no-host' }` when no `Toaster`
  of the controller is mounted (the guide holds the Island and appears once one mounts); or
  `{ status: 'rejected' }` with `occupied` (another `useIslandGuide` holds the Island: one guide per
  controller), `no-controller`, `disposed` or `invalid-input` (also an `invalid-input` diagnostic).
  A callback that throws is reported as a `callback-error` diagnostic. `hide()`, or unmounting the
  component that holds the hook, gives the Island back.
- `frame` is where the guide comes to rest, in viewport pixels, and changes with the content or the
  layout, not per frame. `subscribeFrame(listener)` follows the shape as it is drawn: the frame at
  once, then on every animation frame in which it moves, outside React, so a pointer or an outline
  can follow the guide without a render per frame. It returns the function that stops listening.

### Notifications while the guide is there

- Notifications still arrive into the stack and the guide's badge counts them, but none opens the
  Island, even with `attention: 'open'`: the attention queue waits for the guide as it waits for a
  busy person. After `hide()` the waiting notification opens after the attention delay, as after
  any interaction.
- Showing a guide collapses an open Island; the controller's snapshot reports the Island collapsed
  and the stack presenting its newest notification, so time budgets run by their own rules. While
  the guide covers the stack, the presented notification is not read and its time stands still.
- `toasterAgent` (`@cloudlet/toast/agent`) reports the Island as held (`guest`, named by the
  guide's `ref`, else its `label`, when it has one), and refuses an agent's `open` and `show` with "A tour is in
  progress in the Island". The controller's public API and the root entry's types do not change.

### Motion

- The guide moves as the Island does. With an empty stack it grows out of a dot in the Island's
  place; with notifications waiting it opens out of the stack's pill. A new step springs to its new
  size on interruptible springs (a quick change continues from the current shape and speed), and its
  title, counter and text blur-swap. `hide()` folds it back into the pill, or into the Island that a
  waiting notification opens, or into the dot when the stack is empty.
- A waiting guide's counter (`pending`) pulses; the badge springs in and out on the shape's corner;
  the stack's flight to a new `position` carries the guide. Under reduced motion nothing moves in
  space: the shape is at its end at once and content changes its opacity for 80 ms, without blur.

### Keyboard and screen readers

- The guide is a landmark (`role="region"`) named by its `label`, else its title, and `aria-busy`
  while `pending`. Tab reaches it in its place on the page; F6 or Shift+F6 jumps to its primary
  button (else its first enabled one) and, pressed again inside the guide, back to where focus came
  from. Without a guide F6 is left to the browser.
- Focus never moves into the guide on its own: `show(content, { focus: true })` asks for it once,
  for a guide the person has just asked for, such as a tour started by a button.
- An action with `role: 'next'` or `role: 'back'` (at most one of each) answers the arrow keys
  while focus is in the guide: → presses `next` and ← presses `back` in a left-to-right document,
  mirrored in RTL, never a disabled button.
- A step that arrives or changes its title, counter or text is read as "title. counter. text" in
  the Toaster's polite live region. `hide()` with focus in the guide returns focus to where it was
  before it entered the guide.

## 1.6.0 — 2026-12-02

The stack moves instead of jumping. When `position` changes, or `auto` crosses its breakpoint, the
Toaster flies the stack or the Island to its new edge on a spring. Nothing breaks: upgrade in place.

- A new `position` on the Toaster (or `auto` crossing its 48rem breakpoint) flies the stack or the
  Island to its new edge and side on a spring instead of jumping there. A quick second change picks
  up from where it is, at its speed; with reduced motion it is on the new edge at once. The spring is
  `move` in `ToasterMotion.overrides`.
- The Toaster's motion no longer steps back by a few pixels in Firefox when an update lands just
  before a frame.
- `useNotificationCenter` is a module of its own, apart from the panel: an app that imports only
  the hook (for its buttons) and loads `NotificationCenter` later with `React.lazy` or `next/dynamic`
  no longer brings the panel's code with the hook.

## 1.5.0 — 2026-12-01

The notification center. A new subpath, `@cloudlet/toast/center`, shows your app's own
notifications in a panel at the edge of the page: newest first, gathered into groups that stack and
expand, with an unread state, actions and swipes. It takes an array from your app, wherever the
notifications come from (a REST API, a WebSocket, local state), and never changes it: dismissing,
clearing, actions and reading come back to you as callbacks, you update the array, and the panel
animates the difference. Connect it in three lines: `const center = useNotificationCenter()`, spread
`center.triggerProps` on your own button, and render
`<NotificationCenter center={center} notifications={items} onDismiss={…} />`. It is apart from the
Toaster: toasts never go into it, and the root entry does not load it. Documentation:
https://cloudlet.dev/docs/components/notification-center. In a shadcn/ui project the registry item
`notification-center` (`npx shadcn@latest add @cloudlet/notification-center`) adds the panel and a
bell button with a badge of the count you give it, on your theme's tokens. Swipes of the Toaster,
the Island and the center no longer fly away after a few pixels on a trackpad. This release also
carries the Island's fix for CSS `zoom` from 1.4.1, which was never published to npm: upgrading
from 1.4.0 needs nothing else.

### The center

- `NotificationCenter` takes `notifications`, an array of `NotificationItem`: `id` (stable and
  unique: the panel follows a notification by it across arrays), `title`, `description`, `time` (a
  `Date` or milliseconds since the epoch), `group`, `kind`, `read`, `icon`, `actions`
  (`{ id, label }[]`) and `data` (the app's own, handed back untouched). The panel shows them newest
  first by `time` (equal times keep the array's order); an item without a string `id`, or with the
  `id` of an earlier one, is left out. `kind` `success`, `error`, `info`, `warning` or `loading`
  draws the Toaster's status icon and tint and a hidden word for screen readers; any other string is
  the app's own kind (`data-kind` on the card).
- The panel never changes the list. `onDismiss(id)` is asked by a card's clear button and by a
  swipe, `onClear(ids)` by a group's two-step Clear (its ids, newest first) and by the header's
  Clear all (every id), `onAction(id, actionId)` by an action button (the card stays unless the app
  removes it), and `onRead(ids)` reports the unread notifications (`read: false`) the person has
  seen: those listed when the panel opens and those that arrive while it is open on a visible page,
  each id once per opening. With only `onClear`, a dismiss calls `onClear([id])`; with only
  `onDismiss`, a clear calls it for each id; with neither, there are no clear buttons and no swipes.
- Each new array is laid out against the previous one: a notification that arrives while the panel
  is open grows in at the top and is spoken in the panel's polite live region; one the app took out
  leaves as an inert copy while the others move to their places. A card swiped away springs back
  while the app decides and flies on with the swipe's speed when the app takes it out within 600 ms,
  from wherever it has sprung back to; one the app takes out later (a server that confirms later)
  leaves as any other, and one it keeps (it refused) stays.
- `renderNotification(item, parts)` draws a card's content from the default parts: `icon`, `title`
  (the heading with `titleId`), `description`, `actions`, `time` (with the clear button in its
  place), `content` (all of them as the default card lays them out), `dismiss()` and
  `action(actionId)`. The panel keeps the card's frame, its motion and its swipe.
- An unread notification (`read: false`) has a dot and `data-read="false"`, and a hidden "Unread"
  before its title. The bell's count is the app's own, from its `read` flags.

### The panel and your buttons

- `useNotificationCenter(options?)` gives `open`, `setOpen` and `triggerProps` for the app's own
  button (`aria-expanded`, `aria-haspopup: 'dialog'`, `aria-controls` naming the panel while it is
  open, a `ref` and a click that opens or closes the center). Uncontrolled with `defaultOpen`, or
  controlled with `open` and `onOpenChange`, where the app may say no by keeping `open` (the next
  Escape, press outside or click asks again); `setOpen` is the same function every render. Spread
  `triggerProps` on as many buttons as you like: each opens and closes the center, and focus comes
  back to the one that opened it. `NotificationCenter` takes the result as `center`; without it the
  panel takes `open`, `defaultOpen` and `onOpenChange` itself.
- `<NotificationCenter />` is a non-modal dialog portalled into `document.body` on the Toaster's
  layer, named by its visible heading "Notifications", with a round close button and a column of
  cards at the right edge (`side="left"` for the left; physical, also in RTL), or "No
  notifications". A card's time ("now", "2m", "1h", "3d", then a date) gives way to its clear button
  on hover and while focus is in the card. Tab goes from the header's buttons to the cards from top
  to bottom, with no stop on the list itself. The server and the first client render draw no panel,
  even for an open center.
- Props: `center`, `open`, `defaultOpen`, `onOpenChange`, `notifications`, `onDismiss`, `onClear`,
  `onAction`, `onRead`, `renderNotification`, `side`, `theme`, `dir`, `labels`, `classNames` by
  part, `backdrop`, `motion`, `reducedMotion` and `nonce`. The labels are `title`, `close`, `clear`,
  `empty`, `kind`, `unread`, `time` and those of groups below; the column is
  `--cloudlet-center-width` wide (392px, never more than the viewport less 12px), and the panel's
  root carries `.cloudlet-host`, so the Toaster's tokens and themes style it too.
- The panel closes the way a non-modal panel does: Escape while focus is in the panel, on one of the
  center's buttons or on the page's body (no other Escape handler hears it; Escape in a field of the
  page or during an IME composition is left alone), and a primary press anywhere outside the panel
  and the center's buttons, which goes on to the page. Opening moves focus to the panel's heading;
  closing from inside moves it to the button that opened the center, else to what had focus before,
  else to the center's first button. A card that leaves while focus is in it hands focus to the card
  that followed it, else to the heading.
- Motion. The drawer slides in from its edge and out on one critically damped spring of its
  position, the cards trailing one another (12 % of the way each, up to the eighth), the header
  appearing in the second half of the way; pressing the button again mid-way turns it from where it
  is. A closing panel is inert and hidden from assistive technology at once. `motion` takes
  `timeScale` and `overrides`, the Toaster's debugging channel; `reducedMotion` works as the
  Toaster's (the system and `data-reduced-motion` on an ancestor still win), and under reduced motion
  the column, the backdrop's layers and the cards fade for 80 ms instead of moving; `nonce` goes on
  the panel's own `<style>`, whose CSSOM rules carry every frame (no style attribute).
- Swipes. Two fingers on a trackpad, or a finger, towards the drawer's edge drag the drawer (it
  resists outwards past open); let go past the threshold, it asks the app to close the center and
  keeps the swipe's speed. Away from the edge on a card, the card follows and fades; past the
  threshold it asks the app to dismiss it. A sideways trackpad stream over the panel never reaches
  the browser's back and forward swipe, while the page's own scrolling waits on no listener of the
  panel; buttons start no swipe, sides count from the physical edge, and reduced motion turns the
  swipes off while the buttons stay.

### Groups

- Notifications with the same nonempty `group` form a group, standing where its newest notification
  stands. Two or more are a stack: the newest card in full, up to two edges of the cards under it,
  and a button below, "Deploys · 2 more", that expands it, as a click on the stack does. Expanded,
  the group shows all its cards under a row with its name and count and "Show less". The group is a
  `role="group"` named "Deploys, 3 notifications"; its cards' titles are `h4`. Every group is
  collapsed again when the center opens.
- A group and the whole list clear in two presses, as the Island's Clear all does: "Clear" in an
  expanded group's heading row, a clear button in place of a collapsed stack's top card's time, and
  "Clear all" in the header from two notifications. The first press arms the button ("Clear 3", in
  the error tint, said by a polite status); the second within 3 seconds calls `onClear` with the
  ids. A button disarms when its time runs out, when focus leaves it and when it leaves.
- The stacks move: expanding spreads the cards out of the stack on a spring that a click mid-way
  turns, collapsing gathers them back, the heading row and the button under the stack swap with a
  blur, and a notification arriving in a collapsed stack grows in on top.
- Labels `group`, `more`, `stack`, `showLess`, `clearGroup`, `clearGroupConfirm`, `clearStack`,
  `clearAll` and `clearAllConfirm`; parts `group`, `group-header`, `group-title`, `show-less`,
  `group-list`, `edge`, `more`, `clear-all`, `group-clear` and `stack-clear`; a motion constant
  `stack` (`step` 10 px, `shrink` 0.06, `expand` and `collapse` the Island's shape springs, `reveal`
  160 ms, `blur` 4 px, `cascade` 0).

### Backdrop

- `backdrop` is `blur` (the default), `tint` or `none`, live, said in the root's `data-backdrop`.
  `blur` blurs the page under the column and a band past it progressively: four layers of
  `backdrop-filter` under a tone, one in Safari and every browser on iOS and iPadOS, and the tone of
  `tint` in a window narrower than 48rem and without `backdrop-filter`. `tint` is a tone of the
  background, even under the column and fading out across the band; `none` draws nothing.
- The blur turns into the tone of `tint` under `prefers-reduced-transparency: reduce` and under
  `data-reduced-transparency` on an ancestor of the panel. Tokens `--cloudlet-center-tint`,
  `--cloudlet-center-backdrop-reach`, `--cloudlet-center-blur` and `--cloudlet-center-blur-tint`
  set its look without JavaScript and keep the text on the backdrop at 4.5:1 over a busy page; in
  forced colours a center with a backdrop gets a solid `Canvas` column. The backdrop fades with the
  drawer, and `motion.overrides.backdrop` takes `layers` and `scrollTint` for the laboratory.

### API

- `@cloudlet/toast/center` exports `NotificationCenter` and `useNotificationCenter`, and the types
  `NotificationItem`, `NotificationItemAction`, `NotificationParts`, `NotificationCenterProps`,
  `NotificationCenterOpenOptions`, `NotificationCenterComponent`, `NotificationCenterLabels`,
  `NotificationCenterPart`, `NotificationCenterMotion`, `NotificationCenterMotionConstants`,
  `NotificationCenterMotionOverrides`, `NotificationCenterBackdropConstants`,
  `NotificationCenterTriggerProps`, `UseNotificationCenter` and `UseNotificationCenterResult`. The
  root entry and `@cloudlet/toast/agent` are unchanged.

### Fixes

- The Island fits its content under a CSS `zoom` on an ancestor, such as `html { zoom: 1.5 }`, a
  `zoom` below 1 or two nested ones. The shell used to be measured in viewport pixels and drawn in
  CSS pixels inside the same zoom, so it grew by the zoom (at 2.4 an open Island covered the page);
  the room the host takes in the viewport had the same mistake. The heading's morph between the
  pill and the Island now starts where the title was, and a swipe of the pill or the slides follows
  the finger, with its thresholds scaled with the interface. Without a `zoom` nothing changes.
- Swipes no longer fly away after a few pixels on a trackpad. The release speed was the last step
  of the event stream, so wheel events delivered in a burst gave huge speeds and a flick of 24 px
  committed. Now the speed is measured over the last 100 ms of the swipe and capped at 3 px a
  millisecond, and a swipe commits past 40 % of the swiped dimension or as a real flick: at least
  60 px released at 0.6 px a millisecond or faster (a flick back still cancels, and a pause before
  letting go is no flick). A finger that rests before it flicks is timed from when it moves, and
  moves the browser delivers late in one event are timed by their own times. The content follows
  the finger 1:1. This applies to the Toaster's pill,
  the Island's slides and its collapse, and the notification center.
- A pending operation's cancel button always reads `labels.cancel`: it leaves once cancellation is
  requested, so `labels.cancellationRequested` was never shown and is now documented as kept for
  compatibility only.
- `toasterAgent`'s `subscribe`: every listener that throws reaches the controller's diagnostics as
  its own `listener-error`, not only the first, and a second subscriber that subscribes while a
  change is still being delivered no longer hears that change again (it gets an empty array, as
  the first subscriber always did).

## 1.4.0 — 2026-11-29

The stable release of 1.4.0-rc.1, published to npm as `latest` (`npm install @cloudlet/toast`); the
code is the prerelease's. New since 1.3.0: the `reducedMotion` prop, `source` on every event and
close notice, and the experimental `@cloudlet/toast/agent` subpath, which connects a controller to
the kit's agent bridge `@cloudlet/agent` (https://cloudlet.dev/docs/agents); the root entry does not
load it. Two things to check when you upgrade from 1.3.0: an ancestor with `data-reduced-motion` now
calms the Toaster, and code that builds an event, a close notice or an Island snapshot by hand now
adds `source`. Every change is listed in this changelog under 1.4.0-rc.1.

### Documentation

- The README has an Agents section: what `@cloudlet/toast/agent` does, the line that connects a
  controller to `@cloudlet/agent`, and links to https://cloudlet.dev/docs/agents and the adapter's
  reference.

## 1.4.0-rc.1 — 2026-11-28

A trial prerelease under the npm `next` dist-tag (`npm install @cloudlet/toast@next`); `latest` stays
at 1.3.0. New: the `reducedMotion` prop, `source` on every event and close notice, and the
experimental `@cloudlet/toast/agent` subpath that connects a controller to the kit's agent bridge
`@cloudlet/agent`; the root entry does not load it. Two things to check when you upgrade: an
ancestor with `data-reduced-motion` now calms the Toaster, and code that builds an event, a close
notice or an Island snapshot by hand now adds `source` (see API).

### Features

- `Toaster` takes the app's own reduced-motion setting: the `reducedMotion` prop and
  `data-reduced-motion` on any ancestor of the Toaster (by presence, with any value, as the kit's
  registry components read it). Either one gives the same calm mode as the system's
  `prefers-reduced-motion: reduce`, live and without a remount; neither can turn motion on against
  the system, so `reducedMotion={false}` means "follow the system and the attribute". The host's own
  `data-reduced-motion` still reports the result. An app that already sets `data-reduced-motion` on
  an ancestor for another reason now gets a calm Toaster.
- Experimental: `@cloudlet/toast/agent` exports `toasterAgent(controller, { name? })`, which lets an
  agent read a controller through the kit's agent bridge (`@cloudlet/agent`). Its snapshot lists the
  Toaster (Island, count, overflow, whether a `Toaster` is mounted) and every notification in
  presentation order: title, text, kind, time left, operation state and the action, with the verbs
  that apply. Form fields say whether they hold text; their values never leave Cloudlet. The subpath
  reads the controller without the host lease, DOM or timers, and the root entry does not load it.
- Experimental: a command or a form action takes `agent: 'allow' | 'confirm' | 'deny'`, which says
  what an agent may do with it through `@cloudlet/toast/agent`; omitted means `confirm`. The agent
  snapshot shows it as `action.agent`, and under `deny` it lists no `press` or `submit` (an agent can
  still fill a form's fields). A link rejects the field with `invalid-input`. A person presses and
  submits as before, whatever the marker.
- Experimental: `toasterAgent` runs steps sent through `agent.act` of `@cloudlet/agent`: `open`,
  `close`, `clear` and `acknowledge` on the Toaster record; `show`, `dismiss`, `press`, `cancel` and
  `retry` on a notification. A step changes the controller the way the matching call does
  (`dismiss` closes as `programmatic`, `clear` as `clear`, `open` and `show` open the Island for
  attention). `press` follows the action's `agent` marker and reads it again right before the
  command runs, so a marker made stricter while the step waited for approval stops it, and so does an
  action the app replaced in the meantime: an approval covers the action it was asked about, and a form whose own `validate` replaces
  its action is not sent, by an agent or by a person; it waits for
  the command and, when it fails, returns the message the person sees. `cancel` and `retry` return at
  once (`requested`, `started`). `open` and `show` need a mounted `Toaster` and are listed only while
  one is. No step moves focus or takes the host from a `Toaster`.
- Experimental: when a `press` needs a person (no `allow`, or `allow` said no or did not answer),
  `toasterAgent` opens the Island on that notification for them, for attention and without moving
  focus, even if the notification asks for no auto-open. If the person is using the Toaster at that
  moment (hover, focus, a gesture, or a draft in the open Island), the Island waits until they stop
  and then opens after the attention delay, and the agent is told so; a notification closed in the
  meantime is not shown. The app's own auto-open keeps working alongside. While the person uses the
  Toaster, `open` and `show` answer "The person is using the Island. Try again later." and change
  nothing; `close` does the same over a draft in the open Island.
- Experimental: `toasterAgent` fills and submits forms. `fill` with `args: [name, value]` writes a
  field as the agent: it refuses an unknown field (and lists the field names), a value that is not a
  string or longer than the field's `maxLength`, a running submit, and any field the person typed in,
  even one they cleared again, naming the field but never a value. An agent's value makes a draft as
  typing does (the `draft` pause, the open Island stays open), and a person who submits sends it.
  `submit` follows the form's `agent` marker like `press`, and a submit that needs a person opens the
  Island on the form for them; a form that fails its checks is not sent, the person sees the
  messages, and the agent gets the built-in ones by field label (`"Send" was not sent. "Reply": This
  field is required.`). What the form's own `validate` and `errorMessage` say may quote what the
  person typed, so the agent never gets that text, in a result or in the snapshot: it reads which
  fields were not accepted (`The form's own check did not accept "Reply".`) or `"Send" failed:
  Action failed`; a `validate` that throws answers `Action failed` too. Each field in the agent snapshot now has `kind`, `maxLength`, `inputMode` and
  `filledBy` (`app` for the default, `user`, `agent` or null); values, defaults and placeholders
  still never leave Cloudlet.
- Experimental: `toasterAgent` tells the bridge what changed and who changed it. A listener of
  `agent.subscribe` receives records `{ ref, component, label?, key, value, previous, reason?,
  source }` together with the new snapshot. On a notification: `present` (`true` when it appears,
  `false` when it closes, with the close reason in `reason`), `content` (the app updated it),
  `action` (`idle`, `pending`, `failed`), `operation` (`pending`, `cancel-requested`, `fulfilled`,
  `rejected`, `cancelled`) and `field:<name>` (who wrote a form field last: `app`, `user`, `agent`
  or null). On the Toaster record: `island` (the `ref` of the notification it shows, or null) and
  `overflow` (after the missed count was acknowledged). `source` is who did it, so an agent's
  `dismiss` step arrives as `present: false`, `reason: 'programmatic'`, `source: 'agent'`, and the
  close button as `user`. `label` is the notification's title, since a closed one is no longer in
  the snapshot. A field reports only a change of author, once however much is typed, and never its
  text. A notification's `ref` is now issued when it appears, so one that is shown and closed
  between two reads still has its number in both records; an adapter that nobody subscribed to
  numbers on reading, as before.
- Experimental: `toasterAgent` tells the bridge what its verbs do. The component it returns carries
  `verbs`: for the `toaster` and `notification` records, one or two English lines per verb on its
  arguments in order (`fill [field name, text]` takes the field's name, not its label), what it does
  and when `press` or `submit` may need a person; a link action has no verb, and its address is
  `action.href`. The bridge passes these to a model next to the snapshot.
- Every event, `onClose` and the Island snapshot say who caused the change. `event.source`,
  `CloseNotice.source` and `getSnapshot().island.source` are a `ChangeSource`: `user` (a person,
  through the `Toaster`), `agent` (a step taken through `@cloudlet/toast/agent`), `app` (your code,
  through the controller or an operation handle) or `system` (a timer, the outcome of an operation,
  `dispose()`). A notification closed by the close button, by `dismiss(handle)`, by an agent's
  `dismiss` step and by its timer reports `user`, `app`, `agent` and `system`; the close reasons are
  unchanged, so an agent's `dismiss` is `programmatic` with `source: 'agent'`. An action remembers
  who pressed it: `action-started`, `action-failed` and the `action-success` close carry that source
  however long the action runs. A retry and a cancellation name who asked; `operation-settled` is
  always `system`. `island.source` is who opened the Island or changed its slide last (`system` when
  it opened for attention on its own, `agent` for an agent's step or its request for a person) and
  `null` while it is closed. No event type, `CloseReason` or `IslandReason` was added.

### API

- `ChangeSource` is exported. `EventBase.source`, `CloseNotice.source` and `IslandSnapshot.source`
  are required fields that Cloudlet always sets, so reading code needs no change.
- Code that builds a `SemanticEvent`, a `CloseNotice` or an `IslandSnapshot` by hand, in a test or
  a mock, now adds `source`; TypeScript points the places out.

### Fixes

- A command or a form is not run when a listener of its `action-started` event dismissed or
  replaced the notification: the attempt ended before it began. An app that closes a notification
  from that event and still wants the action to run closes it from `run` instead.
- A form field named like an `Object` method (`constructor`, `toString`, …) no longer opens as
  invalid. The form used to read such a name from `Object.prototype`, so the field was marked
  `aria-invalid` and showed a function as its message before any submit. Messages and values are now
  read by the field's own name only; typing, the `validate` message and the submit work as for any
  field, and a required field named `__proto__` keeps its message.

## 1.3.0 — 2026-11-24

The stack can sit in a corner. Nothing is removed or changed in behaviour; the new positions are
additive (see API).

### Features

- `<Toaster position>` takes `top-left`, `top-right`, `bottom-left` and `bottom-right` besides the
  centre. The pill, its tails and the badge keep to that side, and the Island grows away from it: the
  morph, the enter and the exit stay against the edge. The side is physical, so `dir="rtl"` keeps it.

### API

- `ToasterProps['position']` widens to `'auto' | 'top-left' | 'top-center' | 'top-right' |
  'bottom-left' | 'bottom-center' | 'bottom-right'`. Code that narrows it with a `switch` now needs the
  four new values; TypeScript points them out.
- The host carries `data-align="left|center|right"` beside `data-edge`.

### Fixes

- A trackpad swipe over the open Island goes to the next or previous slide even when its first delta
  leans vertical (a finger landing diagonally). The axis is now decided by the first 8 px of travel, as
  for a finger, instead of by the first wheel event, which used to hand the whole swipe to the browser
  and start its back/forward gesture. Over the open Island no sideways wheel event reaches the browser,
  also at either end of the slider and under reduced motion; vertical scrolling and the page outside
  stay native.

## 1.2.0 — 2026-11-01

Clear all in the Island. Nothing is removed or changed in behaviour; the new texts, prop and close
reason are additive (see API).

### Features

- With two or more notifications, the open Island ends its dots row with a **Clear all** button. The
  first press arms it: it takes the error tint and reads `labels.clearAllConfirm(count)` ("Clear 12"),
  spoken once through a status. A second press within 3 seconds closes every notification with the
  close reason `'clear-button'` and acknowledges the missed count in the same commit, so nothing is
  left; focus returns to where it was before the Island. Waiting, leaving the button or collapsing the
  Island disarms it, and one double click never counts as both presses. Like `clear()`, it does not
  cancel tracked operations.
- Missed notifications now take a row of their own under the dots, which stay centred.

### API

- New `Toaster` prop `clearAll` (default `true`); `false` hides the button.
- New close reason `'clear-button'` in `CloseReason`. A `switch` over every reason now needs it;
  `clear()` keeps `'clear'` and still leaves the missed count to `acknowledgeOverflow()`.
- New texts `labels.clearAll` and `labels.clearAllConfirm`. An object typed as the full
  `CloudletLabels` now needs them; TypeScript points them out.
- New `classNames` part `clear` (`button.cloudlet-clear`, `data-armed` after the first press).

## 1.1.2 — 2026-11-01

The package's code, CSS and types are the same as in 1.1.0 and 1.1.1. The README on npm opens with
the cloud wordmark from cloudlet.dev.

### Documentation

- The README starts with the Cloudlet wordmark written in clouds, linking to the website.

## 1.1.1 — 2026-10-31

The package's code, CSS and types are the same as in 1.1.0. This is the first release published from
GitHub Actions through npm Trusted Publishing, with a provenance attestation that links the archive
to its commit and workflow run.

### Documentation

- The README on npm shows the version, first-load size, CI, types and license badges, lists the
  Forms and Content Security Policy guides, and says how to contribute and how to report a
  vulnerability privately.

## 1.1.0 — 2026-10-30

Forms in the Island and a badge that passes text contrast. Nothing is removed or changed in
behaviour; the new texts and type parameters are additive (see API).

### Features

- Forms in the Island. A third primary action, `{ kind: 'form', label, fields, run, validate?, errorMessage? }`,
  puts one to three text fields (`'text'` or `'textarea'`) in the open Island beside a round send button.
  On send Cloudlet checks `required`, then `maxLength`, then your `validate`, shows messages under the
  fields, and runs `run({ values })` with command semantics: pending, close on success, a message and
  another try on failure. TypeScript takes `values`' keys from the field names. Guide:
  [Forms](https://cloudlet.dev/toaster/docs/forms).
- Drafts. Typed text stays with its notification across collapsing, swiping and remounting. While a form
  holds unsent text its time stands still (pause reason `'draft'`), a press outside does not collapse
  the Island, an auto-opening notification waits in the stack, and the pill's name adds `labels.draft`.
  `NotificationSnapshot.draft` reports it.

### API

- New types `FormAction`, `FormField`, `FormFieldKind`, `FormInputMode`, `FormValues`, `FormContext` and
  `FormValidation`; `PrimaryAction` includes `FormAction`. `show` and `update` take the field names as a
  type parameter, inferred from the call.
- New texts: `labels.draft`, `messages.fieldRequired` and `messages.fieldTooLong`. An object typed as the
  full `CloudletLabels` or `FallbackMessages` now needs them; TypeScript points them out.
- New CSS tokens `--cloudlet-field-background`, `--cloudlet-field-border`, `--cloudlet-placeholder` and
  `classNames` parts `form`, `field`, `field-error`.

### Fixes

- The badge's disc is a deeper red (`--cloudlet-badge` `#ff3b30` → `#d70015`): its white number now
  measures 5.38:1 instead of 3.55:1 and passes the 4.5:1 text contrast.

## 1.0.0 — 2026-10-29

The first stable release, published to npm as `latest` (`npm install @cloudlet/toast`). The API is the
one of 1.0.0-rc.3 plus one diagnostic code; it follows semantic versioning from here. After the release the
remaining manual checks passed on this version: VoiceOver on iOS, NVDA, TalkBack, physical phones,
Windows High Contrast and the minimum browser versions (the documentation's Accessibility page).

### Performance

- `Toaster` loads its renderer (host, motion, cards, gestures, announcer) as a separate chunk through
  `import()`, once per page, on the client after mount. The JavaScript an app pays for at start drops
  from 27953 to 8602 B min+gzip; the renderer chunk follows right after. Notifications shown meanwhile
  wait in the controller. No `React.lazy` or `Suspense` is needed in the app, and server rendering is
  unchanged: Toaster renders nothing on the server.

### API

- New diagnostic `renderer-load-error`: the renderer chunk failed to load (offline, for example). The
  notifications wait in the controller, and the next Toaster mount loads the chunk again.

### Fixes

- The Island's background no longer counts as layout shift while it morphs at the bottom edge: it is
  placed with a transform instead of `bottom: 0`. Pixels are unchanged.
- On a slow first frame, the queue aggregate ("2 notifications queued") was spoken alone before the
  newest record's title. The announcer now waits until the pill is readable and speaks the title first
  and the queue after it, as on fast devices.

### shadcn item

- The wrapper takes a controller that may still be `null` (`ReactCloudletController | null`), so an app
  can render it before its client owner has created the controller.

## 1.0.0-rc.3 — 2026-10-25

Release candidate, published to npm on 2026-10-27 under the `next` dist-tag
(`npm install @cloudlet/toast@next`; integrity
`sha512-iYdZ7n/eH5gtLD4+QQTwQp/mtKCMNoCi89BWwTJw2G+qT86V9OwrK1pE3kwaxModaFO7t4EHvS8wQoS1iOIbFA==`).
It carries the fixes from the VoiceOver + Safari gate on 1.0.0-rc.2 (slide revisits, assertive text in
the open Island, repeated messages) and localizable role words, so that gate can be closed on an
archive.

### Migrating from 1.0.0-rc.2

- A full `CloudletLabels` object (not a `Partial`) needs the new `carousel` and `slide` strings.
- The live regions are `div.cloudlet-announcer` elements beside `.cloudlet-host`, created by the
  announcer, instead of children of the host. Code that queried `.cloudlet-host [aria-live]` should use
  `[data-cloudlet-announcer]`.

### API

- `CloudletLabels` gains `carousel` and `slide`: the spoken roles (`aria-roledescription`) of the open
  Island and of each slide, `'carousel'` and `'slide'` by default. A localized Island no longer speaks
  English role words (found in the VoiceOver + Safari run on 1.0.0-rc.2).

### Fixes (VoiceOver + Safari gate on 1.0.0-rc.2)

- Moving back to a slide already shown in the open Island (arrow keys, Home/End, the dots, a swipe, or
  the next slide after Close) now announces it once, politely. The title is one element across slides,
  so focus never changed and VoiceOver said nothing.
- Assertive announcements (a failed operation, for example) are spoken while focus is inside the open
  Island. The announcer now creates its two live regions itself, next to the host, and re-inserts them
  once on the next frame: VoiceOver in Safari ignored assertive changes in regions inserted only once
  (0 of 6 runs) and spoke them after the re-insertion (6 of 6).
- The same announcement twice in a row (a second failed attempt) is spoken again: the region gets a
  trailing no-break space so it changes.
- The live regions are now `div.cloudlet-announcer` elements beside `.cloudlet-host` instead of inside it.

## 1.0.0-rc.2 — 2026-10-25

Local, private release candidate. It closes the library questions collected while building the landing
page and the documentation site (own motion generators, export map, provider/auto-dismiss/theme API and
interaction fixes) before the manual accessibility, device and Safari gates, which now run on this
candidate. Stable release readiness stays **not ready**; nothing has been
published.

### Migrating from 1.0.0-rc.1

- `requestFocus({ kind: 'notification', handle, control })` while the Island is collapsed returns
  `{ status: 'rejected', reason: 'not-visible' }` instead of `requested`. Open the Island first, or omit
  `control` to focus the pill.
- The `--cloudlet-stack-gap` token is gone; it never affected layout, so remove any override.
- A successful factory attempt shows no Retry button. Call `retry()` on the handle if you offer a
  "run again" elsewhere.
- `useCloudlet()` now also throws while the provider's controller is `null`; use `useOptionalCloudlet()`
  in components that render before the controller exists.

### API (review of open library questions)

- `CloudletProvider` accepts `controller={null}` while an effect-owned controller does not exist yet
  (server render, first client render). Under it `Toaster` renders nothing, so an owner can wrap the
  whole application without losing server HTML. `Toaster` outside any Provider still throws.
- New `useOptionalCloudlet()` (and type `UseOptionalCloudlet`): the controller, or `null` outside a
  Provider and while its controller is `null`. `useCloudlet()` throws in both cases.
- New `<Toaster autoDismiss>`: overrides `ControllerOptions.autoDismiss` while defined and applies
  without a remount. Off stops every timer; on starts each notification's timer from its full duration;
  removing the prop restores the controller's option. A non-boolean value reports `invalid-input`
  (source `Toaster.autoDismiss`).
- The host carries `data-resolved-theme="light|dark"`: the theme in effect, following
  `prefers-color-scheme` while `theme` is `system`. `data-theme` still carries the prop's value.
- `requestFocus({ kind: 'notification', control })` while the Island is collapsed now returns
  `rejected: 'not-visible'` at once. It used to return `requested`, then fail silently, because card
  controls exist only in the Island.
- Removed the `--cloudlet-stack-gap` token: the host has a single laid-out child, so it never applied.

### Fixes

- The `hover` pause no longer sticks after the hovered card disappears under a still pointer (Chromium
  and Firefox send no `mouseout`, so React never saw the leave and auto-open waited until the next
  hover). The next `pointerover` outside the host now releases it. Reported by the landing playground.
- A successful attempt of a factory no longer shows a Retry button. `retry()` and `canRetry` are
  unchanged; the button follows the core rule that only an unsuccessful attempt offers retry.
- A scrolling Island body is a tab stop (`tabindex=0`, `role=group`, named by the title): Safari never
  makes scrollers focusable, and a focused action below a long description could not scroll back up.
  `Home`/`End` on that body scroll it instead of switching slides.
- The JS fallbacks of `--cloudlet-tail-offset`/`--cloudlet-tail-scale` match the stylesheet (4 / 0.9).

### Size (experiment E1)

- `motion` is no longer a dependency of the package: the shell sampler runs on Cloudlet's own numeric
  generators (`src/react/generators.ts`), the spring and two-keyframe `easeOut` tween ported from
  Motion 14.3.0 (MIT, attributed in THIRD_PARTY_NOTICES). A reference test samples both
  implementations every millisecond for every `MOTION` configuration, boundary overrides and release
  velocities: values and velocities match bit for bit, `done` flips on the same frame, so the owner's
  motion is unchanged. Full consumer delta 34461 → 30690 B gzip; own JS 26089 → 27340 B (the
  generators now count as own code); a consumer that already ships Motion pays 29258 → 30514 B.
  `check-package` now asserts that the package declares no runtime dependencies.

### Package

- The root export map gains a `default` condition pointing at the same ESM entry as `import`. Resolvers
  that arrive without the `import` condition (CommonJS `require()` on Node 22.12+, `require.resolve`,
  Jest in CommonJS mode, lint import resolvers) reached `ERR_PACKAGE_PATH_NOT_EXPORTED` before; they now
  resolve `dist/index.js`. No second build is added and the package stays ESM-only. `check-package`
  asserts the condition order (`types`, `import`, `default`) and runs a CommonJS `require()` probe.

## 1.0.0-rc.1 — 2026-10-22

Local, private release candidate of the stack → Island model. No compatibility
with rc.0 is promised: see Migrating from 1.0.0-rc.0 below. Stable release readiness stays
**not ready**; nothing has been published.

### Verification

- The browser end-to-end suites are rewritten for the model: `stack`, `slider`, `accessibility`, `mobile`,
  `surface`, `harness` beside the `island` and `lab` specs (tests/README.md). They cover the
  stack, opening/collapsing, the slider, swipes and trackpad, `?fixture=attention` auto-opening on a fake
  clock, the TTL rules, overflow, RTL, the bottom edge and mobile viewports, reduced motion, axe,
  strict CSP and `timeScale` samples that prove the shell does not move during a slide.
- Installed-tarball consumers (`fixtures/integration`) and the shadcn registry check drive the pill, the
  Island, the slide, the swipe and the auto-opening action instead of the removed modes and overview.
- Documentation (package and root README, API contract, QA and release documents) describes rc.1 only.

### Motion (tuned by hand)

- `MOTION` now holds the values accepted on the laboratory: the first pill grows from scale 0.25
  with a 160 ms opacity tween (`enter.fade`), shape springs 900/60/2 (open) and 900/45/1 (close), slide
  1200/60/1, progress tween 1000 ms; tails sit 4 px apart at scale 0.9.
- A new record arriving on a visible stack keeps the shell: the title blur-swaps and the width springs to the
  new text instead of the whole pill fading out and in.
- Inside the Island only the body slides between notifications; the title and icon blur-swap in place. The
  swipe preview shows the neighbour's body under the live heading.
- Trackpad swipes commit as soon as the release threshold is crossed; the macOS momentum tail is swallowed
  (`swipe.wheelLock` 400 ms), vertical scrolling stays native, a reversed or faster delta starts a new swipe.
- Rapid body updates (progress text) change in place once a crossfade ran within `bodyQuiet` (600 ms).
- The double-click guard (`click.detail > 1`) now covers only `action`, `retry` and `cancel`; fast repeated
  clicks on close, the pill and the dots are accepted.

### Breaking changes

- One stack replaces the Island/Stack presentation modes and the overview. `ControllerSnapshot.mode`,
  `.slots` and `.queue`, `VisibleSlotSnapshot` and `PresentationMode` are removed. New:
  `ControllerSnapshot.stack` (handles, newest first) and `ControllerSnapshot.island { open, reason, current }`.
- `NotificationSnapshot.location` is now `'stack' | 'current'`; `current` is the single presented record.
- `controller.select()`, `SelectOptions` and `SelectResult` are removed. The Island is opened by the user
  from the stack or automatically by `attention`.
- `priority` no longer affects presentation order; the 3 high : 1 normal fairness queue is gone.
- The `selection-changed` event is removed. Pause reasons `queued`, `expanded` and `overview` are replaced
  by `inactive` (not presented) and `island` (current slide of an Island the user opened, or one that asks
  for action).
- `FocusTarget` drops `{ kind: 'overview' }` and `control: 'disclosure'`.
- `ToasterProps.mode` is removed. Labels `expand`, `overview`, `closeOverview`, `notificationCount` and
  `selectNotification` are replaced by `island`, `stackSummary(title, count, missed)` and `page(index, total)`.
- CSS tokens `--cloudlet-compact-*`, `--cloudlet-expanded-*`, `--cloudlet-content-padding` and
  `--cloudlet-accent` are removed; the progress bar under the icon (`.cloudlet-progress`) is replaced by a ring.

### Migrating from 1.0.0-rc.0

rc.0 had two presentation modes and an overview list; rc.1 has one stack that opens into the Island.
Applications touch only the public API below; the renderer is replaced wholesale.

| rc.0 | rc.1 |
|---|---|
| `<Toaster mode="island" \| "stack" />` | Remove the prop. The stack is collapsed or opened (`ControllerSnapshot.island`). |
| `snapshot.mode`, `snapshot.slots`, `snapshot.queue`, `VisibleSlotSnapshot`, `PresentationMode` | `snapshot.stack` (handles, newest first) and `snapshot.island { open, reason, current }`. |
| `NotificationSnapshot.location: 'queued' \| 'selected'` | `'stack' \| 'current'`; `current` is the single presented record. |
| `controller.select(handle)`, `SelectOptions`, `SelectResult` | Removed. The user opens the Island from the pill; `attention` opens it automatically. |
| `priority` ordering, the 3 high : 1 normal fairness queue | `priority` is metadata only; admission order is presentation order. |
| Event `selection-changed`; pauses `queued`, `expanded`, `overview` | Read `snapshot.island`; pauses `inactive` and `island`. |
| `requestFocus({ kind: 'overview' })`, `control: 'disclosure'` | `requestFocus({ kind: 'overflow' })` and `control: 'action' \| 'close'`. |
| Labels `expand`, `overview`, `closeOverview`, `notificationCount`, `selectNotification` | `island`, `collapse`, `stackSummary(title, count, missed)`, `page(index, total)`, `overflowCount(count)`. |
| CSS tokens `--cloudlet-compact-*`, `--cloudlet-expanded-*`, `--cloudlet-content-padding`, `--cloudlet-accent` | `--cloudlet-pill-*`, `--cloudlet-island-*`, `--cloudlet-tail-*`, `--cloudlet-badge*`; see the geometry tokens under Added. |
| Progress bar `.cloudlet-progress` | A 2 px ring around the status icon; the icon is the `progressbar`. |
| Separate overflow card | The badge, the pill name and the Island indicator line with the acknowledgement button. |

New in rc.1: `attention` on notifications and `attention.delay` on `Toaster`, `classNames`, `motion`
(`timeScale`, `overrides` for the laboratory), swipe gestures, the bottom edge and RTL mirroring described
under Added. The host attributes `data-state`, `data-island-reason`, `data-edge` and `data-dragging` are new
styling hooks; `data-position`, `data-theme` and `data-reduced-motion` are unchanged.

### Added

- `attention?: 'auto' | 'open' | 'stack'` on notification content, patches and operation content, with
  validation. Auto-open after `ControllerOptions.attentionDelay` / `ToasterProps.attention.delay`
  (default 600 ms), waiting for hover/focus/gesture, newest candidate wins, cancelled on dismiss/clear/dispose.
- Visible-time rules: only the top record (collapsed) or the current slide (Island) spends time.
- One measured shell for the collapsed pill and the Island: an SVG rounded-rect path plus the same
  `clip-path`, up to two tails and a badge, Sileo-style enter/exit, spring morph pill ↔ Island, blur swap
  of title and icon, body crossfade, horizontal slide between notifications inside a fixed shell, reduced
  motion on mount and on the fly. `ToasterProps.motion.timeScale` slows every transition (debugging aid).
- Geometry tokens `--cloudlet-pill-height`, `--cloudlet-pill-radius`, `--cloudlet-pill-max-width`,
  `--cloudlet-island-radius`, `--cloudlet-island-max-width`, `--cloudlet-tail-offset`, `--cloudlet-tail-scale`,
  `--cloudlet-badge`, `--cloudlet-badge-foreground`.
- Swipes with release physics: sideways on the collapsed pill dismisses the top record (`reason: 'swipe'`,
  the pill flies out from the release point); sideways in the Island follows the finger with the inert
  neighbour beside it, resists at the ends and navigates on release (also with a horizontal trackpad
  swipe); towards the screen edge on the Island header collapses to the stack. The axis is decided by the
  first 8 px; vertical page/body scrolling stays native; buttons and links never start a swipe; reduced
  motion turns swipes off. The host carries `data-dragging="x|y"` while a swipe owns the input.
- Missed notifications are part of the badge (shown even for one record) and of the pill name; the
  Island indicator line shows `labels.overflowCount` with the `labels.acknowledgeOverflow` button.
  `requestFocus({ kind: 'overflow' })` focuses that button, or the pill while collapsed.
- RTL mirrors the badge corner, slide direction and swipe sides. At the bottom edge the tails peek out
  upwards, the Island grows upwards from an anchored bottom and the badge sits in the bottom corner;
  `position="auto"` follows the 48rem breakpoint live.
- Island navigation counts as interaction for `attention`: a pending auto-open restarts its delay.

- The look: a light toaster on light pages and a dark one on dark pages (`theme` forces
  either; a 1 px `color-mix` border and the `--cloudlet-shadow` token keep a forced theme readable),
  `--cloudlet-success`/`-error`/`-info`/`-warning`/`-loading` in oklch, the status icon in a tinted 24 px
  circle with 16 px stroke glyphs or a spinner, a 2 px progress ring around it (pill and Island; the icon is
  the `progressbar`), 32 px action pills with a status-tinted primary action, a 32 px close circle with a
  44 px touch target, 14 px / 500 titles, and forced-colors support. `--cloudlet-tail-background` and
  `--cloudlet-tail-border` keep the stack tails visible on dark pages; the far tail lies behind the near one.
- `ToasterProps.classNames` (`Partial<Record<CloudletPart, string>>`) adds classes to the renderer parts;
  `data-kind`/`data-current` on the current card and `data-state`, `data-island-reason`, `data-position`,
  `data-edge`, `data-theme`, `data-reduced-motion`, `data-dragging` on the host are stable styling hooks.
- Debugging channel `ToasterProps.motion.overrides` (`CloudletMotionOverrides`, partial
  `CloudletMotionConstants`; `CloudletSpring`, `CloudletTimedSpring`): replaces the default springs and
  durations live for transitions started after the change; invalid fields keep their defaults. It exists
  for the laboratory and motion tuning and is not a styling API; do not ship overrides to production.

### Removed

- The separate overflow card under the stack (`.cloudlet-host > .cloudlet-overflow`).

## 1.0.0-rc.0 — 2026-10-16

Local, private release candidate. Stable release readiness is **not ready** while mandatory manual gates remain open. Nothing has been published.

- Island (default), Stack, nonmodal overview, independent controllers and generation-safe notification handles.
- Readable-time scheduler, cooperative cancellation, retries and token-safe command actions; React 18.2/19 and empty SSR/hydration support.
- Measured HTML/SVG motion without text scaling, reduced motion, native controls, semantic announcement delivery, viewport bounds and cancellable header gestures.
- External CSS/strict CSP, ESM/types/maps, installed-tarball Vite/Next and optional shadcn wrapper verification.
- Fixed thenable assimilation reading a `then` accessor twice and changing the original operation result.
- Fixed an announcement formatter unmount leaving a new timer after renderer cleanup.
- Verification now refuses a missing consumer lock unless dependency resolution is explicitly requested; RC archive/version binding is derived from the actual manifest.

VoiceOver/NVDA, real Safari/PWA/mobile devices, browser floors, physical latency/frame/memory budgets and release credentials/provenance remain unverified. Size comparisons remain report-only under the existing owner deferral; no new budget is accepted.
