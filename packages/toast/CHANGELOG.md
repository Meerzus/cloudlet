# Changelog

## Unreleased

The notification center. A new subpath, `@cloudlet/toast/center`, keeps the notifications the
Toaster let go: a panel at the edge of the page that lists them newest first, gathered into groups,
until the person or your app clears them. Connect it with `createNotificationCenter(controller)`
right after you create the controller, render `<NotificationCenter center={center} />` next to the
`Toaster`, and open it from your own button with `useNotificationCenter(center)`. Your backend can
add notifications to it without a toast, `persist` keeps them across reloads, and
`toasterAgent(controller, { center })` lets an agent read and drive it. The root entry does not load
the subpath, and a controller without a center behaves exactly as before. Documentation:
https://cloudlet.dev/docs/components/notification-center. In a shadcn/ui project the registry item
`notification-center` (`npx shadcn@latest add @cloudlet/notification-center`) adds the panel and a
bell button with the unseen count on your theme's tokens, on top of this package. New for every app:
`show` and `track` take `data`, `group` and `center`, and `toasterAgent`'s `subscribe` gets two
fixes.

### The center

- `createNotificationCenter(controller, options?)` connects the notification center of a
  controller. Connect it right after the controller is created: notifications admitted before it
  connected never reach it. A second call on the same controller returns the same center and keeps
  the first call's settings; a foreign controller throws a `TypeError`, and so do settings that are
  not a plain object, an unknown field, a `groupBy` that is not a function and a `persist` that is
  not a plain object with a nonempty `key`, a `storage` with `getItem` and `setItem` and a `revive`
  function, the last two optional. `createNotificationCenter` connects and reads on the server
  without the DOM.
- A notification goes to the center by its `center` field, or else when it has a description, an
  action or an operation, whatever its `attention`. "Saved" and other toasts that do not go to the
  center behave as before: they close with `timeout`, still show while the center is open, and stay
  when the center is cleared.
- `getSnapshot()` lists the center's entries: live toasts that go to the center (`toast: true`) and
  the notifications that have left the Toaster for it (`toast: false`), each with its wall-clock
  `time` and its `group`, along with `open`, the `unseen` count and the `groups` (see Groups).
  Entries keep their order by `time`, newest first, the later arrival first on a tie. The snapshot
  object stays the same until the center changes, `subscribe` reports only such changes, and
  `getServerSnapshot()` is a frozen empty one, so it fits `useSyncExternalStore`.
- A toast that goes to the center stays 8 seconds when its spec gives no `duration` (a number or
  `null` still decides), and an Island that opened by itself no longer holds its time; one the
  person opened still does. When its time runs out it leaves the Toaster for the center as the same
  notification: no `closed` event and no `onClose`, the same handle, `toast: false` in the center's
  snapshot. There `getHandle`, `update` and `dismiss` still work, its operation settles and retries,
  and an action started before it left still closes it on success or shows its failure;
  `requestFocus` answers `not-visible`, `controller.clear()` and the Island's Clear all leave it
  alone, `dispose()` closes it, and a `show` with its `dedupeKey` starts a new notification (its `id`
  is still taken).
- `open()` takes every live toast that goes to the center out of the Toaster at once, permanent
  ones and those with an operation or an action in progress or a form being filled in included (the
  values go with them), and the snapshot shows `open: true` and `unseen: 0`. An open Island on such a
  toast moves to the next one that stays, or collapses; an auto-open, an agent's request and focus on
  it are dropped. While the center is open, a new notification that goes to it is admitted straight
  into the center: `admitted` (and `operation-started`) as usual, but no toast, no `presented`, no
  auto-open and nothing the Toaster announces, and a full Toaster does not refuse it. `close()` only
  closes the center: nothing comes back to the Toaster, and new arrivals count as unseen again. Both
  answer `unchanged` when the center already is in that state and `disposed` after the controller is
  disposed.
- `add(spec)` puts a notification straight into the center without a toast, open or closed, such as
  one your backend kept, with its own wall-clock `time` (milliseconds since the epoch; omitted, the
  time it is added) and its `group`. The spec is checked as `show` checks one, `time` must be a
  finite number, and `dedupeKey` and `center` are refused; the answer is `created`, or `rejected`
  with `invalid-input`, `disposed`, `id-conflict` (the `id` belongs to a live toast or a notification
  in the center, so loading the same notifications twice gives no duplicates) or `capacity`. It
  sends `admitted` and counts as unseen while the center is closed.
- The center keeps at most 100 notifications that have left the Toaster: one more closes the oldest
  by time (`closed` with `clear` from `system`, and its `onClose`), and an `add` older than all of a
  full center is refused with `capacity`; live toasts and the Toaster's missed count are not
  affected.
- `clear()` closes every notification of the center and every live toast that goes to it in one
  commit (`clear` from `app`) and answers with how many it closed. `controller.clear()` and the
  Island's Clear all still close only the Toaster's toasts, live ones that go to the center included;
  the notifications that have left the Toaster stay.

### New fields of `show` and `track`

- `group` (a nonempty key that gathers notifications into one group of the notification center)
  and `center` (`true` sends the notification to the center, `false` keeps it out, omitted lets the
  center's rule decide). Both are validated with their field path, kept with the notification,
  absent from the Toaster's snapshot, and an `update` patch cannot change either. Without a
  connected center nothing acts on them.
- `data`, also taken by the center's `add`: the app's own JSON data about the notification
  (`NotificationData`, exported from the root), such as which record of the app it stands for. It is
  a plain JSON value of at most 4096 characters as `JSON.stringify` writes it; anything else (a
  function, `NaN`, a `Date`, a cycle, an accessor) is rejected as `invalid-input` with a path under
  `data`. The notification keeps a frozen copy, so changing the app's object afterwards changes
  nothing; an `update` patch cannot change it. The notification center shows it as `entry.data`
  (null without it); the Toaster's snapshot does not carry it.

### The panel and your button

- `useNotificationCenter(center)` gives `open`, `unseen` and `triggerProps` for the app's own button
  (`aria-expanded`, `aria-haspopup: 'dialog'`, `aria-controls` naming the panel while it is open, and
  a click that opens or closes the center as the person). A center takes as many buttons as the app
  spreads these props on, from several hooks or from one: each of them opens and closes it, and a
  button is the center's until its `ref` lets it go or it leaves the document.
- `<NotificationCenter center={center} />` is a non-modal dialog portalled into `document.body` on
  the Toaster's layer, named by its visible heading "Notifications", with a round close button and a
  column of cards at the right edge (`side="left"` for the left; physical, also in RTL), newest
  first, or "No notifications". Each card is the Island's card: its status icon and an `h3` title
  (with a hidden word for its kind), the description, the form, the action, the link, retry and
  cancellation of its operation, its progress ring at its value and an action's error, all acting as
  the person; its time ("now", "2m", "1h", "3d", then a date) gives way to a clear button on hover
  and while focus is in the card, and that button closes the notification with `close-button` from
  `user`. A link in a card leaves the notification in the center. Tab goes from the header's buttons
  to the cards from top to bottom, with no stop on the list itself. The server and the first client
  render draw no panel, even for an open center.
- Props: `center`, `side`, `theme`, `dir`, `labels`, `classNames` by part, `backdrop` (see
  Backdrop), `motion`, `reducedMotion` and `nonce`. The labels are `title`, `close`, `clear`,
  `empty`, `kind`, `time`, `retry` and `cancel`, with those of groups below. The column is
  `--cloudlet-center-width` wide (392px, never more than the viewport less 12px); the panel's root
  carries `.cloudlet-host`, so the Toaster's tokens and themes style it too.
- The panel closes the way a non-modal panel does. Escape closes it while focus is in the panel (a
  form field in a card included; its draft stays with the notification), on one of the center's
  buttons or on the page's body, and no other Escape handler hears it; Escape in a field of the page
  or during an IME composition is left alone. A primary press anywhere outside the panel and the
  center's buttons closes it too, and the press goes on to the page, so the page under the center
  stays live; a press on any of its buttons toggles it once.
- Focus and announcements. Opening moves focus to the panel's heading (unless an agent opened it);
  closing from inside the panel (or with focus on the body) moves it to the first of these a person
  can still reach: the button that opened the center, what had focus before the panel opened, the
  center's first button on the page. A card
  cleared while focus is in it hands focus to the card that followed it, else to the heading. A
  notification that arrives while the center is open is spoken in the center's own polite live
  region ("title. description", 300 ms after it is shown); what was listed when it opened stays
  silent, `announcementPriority: 'off'` is respected, and a closed center says nothing. The Toaster's
  announcements do not change.
- Motion. The drawer slides in from its edge and out again on one critically damped spring of its
  position, the cards trailing one another (each next card 12 % of the way behind, up to the
  eighth), the header appearing in the second half of the way and the backdrop following the
  position; pressing the button again in the middle turns the drawer from where it is with the speed
  it has. A closing panel is inert and hidden from assistive technology at once and leaves the
  document when its drawer has left. A card that arrives in the open center grows in at the top like
  the Toaster's first pill, a cleared card leaves like the Toaster's dismissed pill while the others
  move up into place, and the time and the clear button in its place swap with a 4 px blur. A center
  already open at the first client render is placed without motion. `motion` takes `timeScale` and
  `overrides`, the same debugging channel as the Toaster's; `reducedMotion` works as the Toaster's
  (the system and `data-reduced-motion` on an ancestor still win); `nonce` goes on the panel's own
  `<style>`, whose CSSOM rules carry every frame (no style attribute). Under reduced motion, set live
  by any of the three, the drawer and the list do not move: the column, the backdrop's layers and the
  cards fade for 80 ms instead of the whole panel, so the blur keeps seeing the page while they fade,
  and the progress spinner stands still.
- The panel follows the fingers. Two fingers on a trackpad, or a finger, moving towards the drawer's
  edge anywhere on its column drag the drawer with them (it resists outwards past open); let go past
  30 % of the column's width, or with a flick, it closes as the person and keeps the speed it was
  let go with, short of that it springs back open with that speed, at most 2 px a millisecond, so a
  stream whose events arrive in a burst does not throw it past closed. Moving away from the edge on
  a card drags the card, which fades as it goes; past the same threshold it is cleared as the person
  with reason `swipe` and flies on while the others move up, short of it the card springs back at
  the same speed at most. The thresholds, the 140 ms pause that ends a trackpad swipe and the 400 ms
  lock on its momentum are the Toaster's. The list and the page outside the panel scroll vertically
  as before; a sideways trackpad stream over the panel never reaches the browser's back and forward
  swipe, and the momentum of a swipe that closed or cleared is swallowed to its end. Buttons and
  fields start no swipe, the click after a drag is suppressed, sides count from the physical edge
  (also in RTL), and reduced motion turns the swipes off while the buttons stay. The Toaster's swipes
  do not change.

### Groups

- The snapshot's `groups` gather the entries with the same `group`, newest first, each group
  standing where its newest entry stands, so a new notification of a group brings the group to the
  top; an entry without a group is a group of its own with `key: null`. Each group carries
  `expanded`, which only a group of two entries or more can be: it is changed by the person through
  the center's own interface, never by an app method, every group is collapsed again when the center
  opens, and a group that shrinks to one entry forgets it. Groups and their arrays stay the same
  objects until they change, and the server snapshot has `groups: []`.
- `createNotificationCenter(controller, { groupBy })` takes a function that gives an entry's group
  key in place of the spec's `group` (the entry it receives carries the spec's): `null`, `undefined`
  or anything but a nonempty string lets the entry stand alone, it is asked again only when the
  entry changes, and when it throws the spec's `group` stands and one `callback-error` diagnostic
  comes from `center.groupBy`; `entry.group` is the key the entry stands in.
- The panel draws a group of two notifications or more as a stack: its newest card in full, up to
  two edges of the cards under it, and a button below, "Deploys · 2 more", that expands it, as a
  click anywhere on the stack does. The top card's actions and fields are inert and its own clear
  button is not there; its title and description read, and the stack's Tab stops are its clear
  button and the button. Expanded, the group shows all its cards under a row with its name and
  count, which collapses it, and "Show less". A notification without a group and a group of one are
  single cards. The group is a `role="group"` named "Deploys, 3 notifications", the button under a
  collapsed stack has `aria-expanded="false"` and the name of an expanded one
  `aria-expanded="true"`; its cards' titles are `h4`. When the pressed button leaves with the change,
  focus goes to the name after expanding and to the button after collapsing; a swipe away from the
  edge over a collapsed stack does nothing, and a card of an expanded group swipes on its own.
- A group and the whole center clear in two presses, as the Island's Clear all does. An expanded
  group's heading row gets "Clear" after "Show less", a collapsed stack a clear button in place of
  its top card's time on hover and focus, and the panel's header "Clear all" before the close button
  while the center holds two notifications or more. The first press arms the button: "Clear" and
  "Clear all" turn into "Clear 3" in the same width, the stack's cross grows into a "Clear 3" pill,
  all in the error tint, and a polite status says "Clear 3". The second press within 3 seconds
  clears the group's notifications (live toasts included) or every notification of the center, each
  `closed` with `clear-button` from `user`. A button disarms when its time runs out, when focus
  leaves it, and when it leaves (the group collapsed or expanded, shrank to one card, the center fell
  to one notification or closed); one is armed at a time, its count follows the group, and a double
  click only arms it. After a group is cleared, focus goes to the first control of the next item of
  the list, else to the panel's heading; after Clear all, to the heading over "No notifications".
  Under reduced motion the labels change without a blur.
- The stacks move. Expanding a group spreads its cards out of the stack to their places in the list,
  and collapsing gathers them back, each card from where it looks (an edge lower and narrower) on a
  spring that a click mid-way turns from its place and speed; the cards behind the edges stay in the
  document, inert and hidden, and fade in and out as they come and go, an edge's content shows with a
  blur, the cards below the group move on the reflow, and the heading row and the button under the
  stack swap with a blur. While the cards still spread out, a click on them (not on a control)
  collapses the group again. A notification arriving in a collapsed stack grows in on top as the old
  top card sinks into the first edge; a cleared group or center leaves as inert copies all at once,
  edges included, while the rest moves up and "No notifications" fades in. Under reduced motion the
  cards take their places at once and only opacity changes.
- New labels `group`, `more`, `stack`, `showLess`, `clearGroup`, `clearGroupConfirm`, `clearStack`
  ("Clear Deploys", the stack's clear button), `clearAll` and `clearAllConfirm`; new parts `group`,
  `group-header`, `group-title`, `show-less`, `group-list`, `edge`, `more`, `clear-all`,
  `group-clear` and `stack-clear`. A motion constant `stack`, which `motion.overrides` takes, springs
  partially: `step` (10 px) and `shrink` (0.06) for the edges, `expand` (stiffness 900, damping 60,
  mass 2) and `collapse` (900, 45, mass 1), the springs of the Island's shape, `reveal` (160 ms),
  `blur` (4 px) and `cascade` (0).

### Backdrop

- `backdrop` is `blur` (the default), `tint` or `none`, any other value being `blur`; it changes live
  without reopening, and the panel's root says which in `data-backdrop`. `blur` blurs the page under
  the column and a band past it progressively: four layers of `backdrop-filter`, the strongest at the
  edge and each next one half as strong towards the column's inner side, every layer in a box only
  as wide as its masked band, under a tone; Safari and every browser on iOS and iPadOS get one blur
  layer fading in from the band's inner edge, and the root says how many in `data-backdrop-layers`.
  In a window narrower than 48rem and in a browser without `backdrop-filter` (Safari before 18 among
  them) `blur` shows the tone of `tint`. `tint` is a tone of the background, even under the whole
  column and fading out across the band; `none` draws nothing under the column, so the header and
  "No notifications" stand on the page, their contrast the app's.
- The blur turns into the tone of `tint` under the system's `prefers-reduced-transparency: reduce`
  and under `data-reduced-transparency` on an ancestor of the panel (by presence, live, `<html>` or
  `<body>`; the way for Safari, which does not tell the page the system's setting), which also makes
  `data-backdrop` say `tint`; an app cannot turn the blur on against either.
- New tokens on `.cloudlet-host` set its look without JavaScript: `--cloudlet-center-tint` (70%, the
  tone's share of the background under the column), `--cloudlet-center-backdrop-reach` (160px, how
  far the band reaches past the column), `--cloudlet-center-blur` (16px, the strongest radius) and
  `--cloudlet-center-blur-tint` (the tone over the blur: 38% in the light theme and 58% in the dark
  one, so a rule of yours for it names the theme as one for the dark colours does,
  `.cloudlet-host[data-theme]`). With them the text that stands on the backdrop keeps 4.5:1 over a
  busy page in both themes; on a backdrop the empty line, the button
  under a stack and a group's count are in the foreground colour (muted with `none`), the button
  under a stack shows a hover background as a group's heading does, and the header's Clear all and
  close button and an expanded group's Show less and Clear are solid pills, armed or not, so the
  page does not show through under their labels and the cross. In forced colours a center with a
  backdrop gets a solid `Canvas` column instead, and one with `none` nothing.
- The backdrop stands still while the drawer moves: it fades in as the drawer opens and pales as it
  closes or follows the fingers towards its edge, each layer on its own, and a closed or leaving
  center at the end of its way draws no blur. `motion.overrides` takes `backdrop: { layers,
  scrollTint }` for the laboratory (`layers` from 1 to 8, which also applies in Apple engines;
  `scrollTint: true` shows the tone alone while the page scrolls under the open center, the blur
  layers fading out over 120 ms and back 150 ms after the last scroll, at once under reduced motion,
  the center's own list not counting), and `NotificationCenterBackdropConstants` is exported.

### Keeping notifications across reloads

- `createNotificationCenter` takes a `persist` setting, `{ key, storage?, revive? }`: after every
  change of its entries the center writes them to `localStorage` (or the `storage` given: anything
  with `getItem` and `setItem`, such as `sessionStorage` or localforage) under `key`, at most once
  per microtask and only when the text differs, as `{"version":1,"entries":[…]}`, newest first. An
  entry is stored as data only (id, time, kind, priority, title, the text of its description, the
  spec's `group`, a link in full or the kind and label of a command or a form, `data` and whether it
  is unseen); an entry still loading is not stored, and values typed into a form never are. A
  cleared center keeps the key with no entries, only the removals other tabs need (random
  identifiers, no text). Without `persist`, and on the server, no storage is touched; a failed write
  reports one `callback-error` diagnostic from `center.storage` and the center goes on in memory.
- In a microtask after it connects, the center reads `key` and brings the stored entries back the
  way `add` admits one, with their id, time, group and unseen mark; the app's `revive(stored)` gives
  each back what the storage could not keep (a command, a form, rich content, an icon), returns
  `null` to drop it, or nothing to take it as stored (a link works, a command or a form is gone, rich
  content shows its announcement; it is stored again that way, its `data` kept for a later
  `revive`). A notification already shown with the same id of the app wins over the stored one; text
  that is not a stored document leaves the center empty with one `invalid-input` diagnostic from
  `center.persist`, and a `revive` that throws or gives invalid content reports one diagnostic from
  `center.revive`. Nothing is written until the entries are back; `clear()` before then drops them
  and stores them as removed. A `getItem` that throws or rejects reports one `callback-error` diagnostic
  from `center.storage`, and the center goes on in memory without writing until the page is loaded
  again: it does not write its own entries over those it could not read.
- A storage may answer with promises (over IndexedDB or a server): the entries come back when
  `getItem` fulfils, keeping what the center admitted meanwhile, and writes go one at a time, a newer
  one taking the place of the one waiting, so the storage receives the latest entries last; a
  rejection is reported once, never left unhandled.
- Open tabs of one origin keep one center under the same key. A notification that reaches the
  center in one tab appears in the others quietly (no toast, counted as unseen, through `revive`,
  with the system as the source of its `admitted` event); clearing one entry, a group or everything
  closes it in every tab (reason `clear`, source `system`); opening the center in one tab marks its
  entries seen in all of them, except that an entry arriving into the open center of a hidden tab
  stays unseen there until the center opens again. Whether the center is open, expanded groups,
  operations in progress and a later `update` of an entry's text stay with each tab. Tabs hear each
  other through the `storage` event of `localStorage` and a `BroadcastChannel` named after the key,
  so a storage of the app's own syncs too where `BroadcastChannel` exists; no option turns it off.
  Each stored entry gets a random `uid`, and the document a `removed` list (`{ uid, time }`, the 200
  newest), still `version: 1`; the document is written in one order (newest first, then by `uid`,
  at most 100 entries), so tabs that agree stop writing. Two tabs writing at the same moment lose
  nothing; one notification with the same app `id` in two tabs is one entry; an entry `revive`
  drops with `null` is removed in every tab. A failed reading, the first or one after another tab
  wrote, stops the tab touching the storage until the page is loaded again.

### Agents

- `toasterAgent(controller, { center })` from `@cloudlet/toast/agent` takes the notification center
  of the same controller (another one, or anything else, throws a `TypeError`) and returns a
  `ToasterCenterAgent`. Without `center` the adapter is unchanged, and an app that does not import
  the center loads none of its code.
- Its snapshot keeps the Toaster's records and adds the center's. Each toast's record says where it
  stands in the center (`center: { group, time, unseen }`, or null for one that does not go there);
  then come the center's record (`<name>:center`, `component: 'center'`, with `open`, `mounted`
  (a `NotificationCenter` panel is mounted), `count` and `unseen`), and the groups in the order the
  center shows them: a record for each group with a key (`<name>:group:<n>`,
  `component: 'center-group'`, with `label`, `count`, `unseen`, `expanded` and the `entries` refs)
  followed by its notifications that have left the Toaster (`component: 'center-notification'`, the
  fields of a toast's record without `location`, `remainingMs` and `pauseReasons`, with `time` in
  ISO 8601 UTC, `unseen` and `group`). A notification keeps one `ref` for its whole life: a toast
  that leaves for the center becomes a `center-notification` record under the same ref. Neither
  `data` nor a form's values reach the snapshot.
- Its `subscribe` reports the center's changes and who made them. A toast that leaves for the center
  keeps its `ref` and is `place` (`'toaster'` to `'center'`), by the system when its time ran out and
  by whoever opened the center otherwise; a notification that arrives straight in the center (from
  `add`, from storage, or while the center is open) is `present: true`, and its close
  `present: false`. The center's record reports `open`, a group's record `expanded` (opening the
  center collapses every group as whoever opened it). A record in the center reports `action`,
  `operation` and `field:<name>` as a toast's record does; the unseen count, the counts and the
  members of a group give no records. Without `center`, a toast that leaves for the center is now
  `present: false` with the reason `center` instead of going quiet, and nothing is said of it
  afterwards.
- Steps an agent takes on its own, each as the agent (`source: 'agent'` in the change records) and
  allowed unless the bridge's `allow` says no: `open` and `close` on the center's record; `expand`
  and `collapse` on a group of two notifications or more while the center is open; `dismiss`,
  `show`, `fill` (`args: [name, value]`), `cancel` and `retry` on a `center-notification`. `open`
  and `show` need a mounted `NotificationCenter` and are refused while the person is using the
  Toaster; `show` opens the center and expands the notification's group without moving focus.
  `close` is refused while a form in the center holds text the person typed; `dismiss` closes the
  notification for the reason `programmatic` (a running action or operation does not stop it) and is
  refused when the person typed in its form; `fill` never writes over the person's text.
- Steps that need a person. `press` and `submit` on a `center-notification` follow the action's
  `agent` marker, as on a toast: `allow` runs, `confirm` runs only when the bridge's `allow` approves
  it, `deny` is never listed and never runs. `clear` on the center's record (whenever the center
  holds something) and on a group's record closes what the center lists there, live toasts that go
  to it included, for the reason `clear` by the agent, and always needs the app's approval: the
  approval is for the notifications the check saw, so a notification that joins or leaves before the
  step runs makes it stale and nothing is cleared. Both are refused while a form there holds text the
  person typed. A step that needs a person brings the center in front of them without moving focus:
  on the notification, with its group expanded, for a press or a submit; open for a clear. While the
  person is using the Toaster it waits for the end of the interaction and the attention delay, as
  the Island does, and the newest request, for the Island or the center, wins; without a mounted
  `NotificationCenter` it says so (`reached: false`). A toast's steps, and the Island they open, are
  unchanged.
- `verbs` describes the `center`, `center-group` and `center-notification` records, says when each
  step needs a person, and that dismissing notifications one at a time is no way around a person
  clearing a group or the whole center. With `{ center }`, the text it gives for the Toaster's
  `clear` says what the step closes: every toast the Toaster shows, those that would go to the
  notification center included, while the notifications already in the center stay, and that
  clearing the center is `clear` on its record, a person's step. The step itself, and `verbs`
  without `center`, are unchanged.
- A press or a submit an agent started on a toast that then leaves for the notification center waits
  for its outcome there: a failure in the center is reported as a failure, and a wait that ends while
  the notification is open in the center is still pending rather than gone.

### API

- `@cloudlet/toast/center` exports `createNotificationCenter`, `NotificationCenter` and
  `useNotificationCenter`, and the types `NotificationCenterController`, `NotificationCenterEntry`,
  `NotificationCenterGroup`, `NotificationCenterOptions`, `NotificationCenterSnapshot`,
  `NotificationCenterSpec`, `NotificationCenterPersist`, `NotificationCenterStorage`,
  `NotificationCenterStoredEntry`, `NotificationCenterRevived`, `NotificationCenterProps`,
  `NotificationCenterComponent`, `NotificationCenterLabels`, `NotificationCenterPart`,
  `NotificationCenterMotion`, `NotificationCenterMotionConstants`,
  `NotificationCenterMotionOverrides`, `NotificationCenterBackdropConstants`,
  `NotificationCenterTriggerProps`, `UseNotificationCenter` and `UseNotificationCenterResult`.
- The root exports `NotificationData`; `NotificationSpec` and the options of `track` gain `group`,
  `center` and `data`.
- `@cloudlet/toast/agent` exports `ToasterCenterAgent`, `ToasterCenterAgentEntry`, `CenterEntry`,
  `CenterGroupEntry`, `CenterNotificationEntry` and `CenterPlace`; `toasterAgent` takes
  `options.center`.

### Fixes

- `toasterAgent`'s `subscribe`: every listener that throws reaches the controller's diagnostics as
  its own `listener-error`, not only the first, and a second subscriber that subscribes while a
  change is still being delivered no longer hears that change again (it gets an empty array, as the
  first subscriber always did).

## 1.4.1 — 2026-11-29

A fix for apps that scale their interface with CSS `zoom`: the Island now fits its content under any
zoom on an ancestor. No API changes; upgrading from 1.4.0 needs nothing else.

### Fixes

- The Island fits its content under a CSS `zoom` on an ancestor, such as `html { zoom: 1.5 }`, a
  `zoom` below 1 or two nested ones. The shell used to be measured in viewport pixels and drawn in
  CSS pixels inside the same zoom, so it grew by the zoom (at 2.4 an open Island covered the page);
  the room the host takes in the viewport had the same mistake. The heading's morph between the
  pill and the Island now starts where the title was, and a swipe of the pill or the slides follows
  the finger, with its thresholds scaled with the interface. Without a `zoom` nothing changes.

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
