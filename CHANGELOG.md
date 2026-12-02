# Changelog

Every package keeps its own changelog, and the archive published to npm ships it:

- [`@cloudlet/toast`](packages/toast/CHANGELOG.md), the Toaster, including migration from
  `1.0.0-rc.0`.
- [`@cloudlet/agent`](packages/agent/CHANGELOG.md), the kit's agent bridge (experimental).
- The website and the shadcn registry items, which have no npm package:
  [apps/site/CHANGELOG.md](apps/site/CHANGELOG.md).

A release tag names its package and version: `toast-vX.Y.Z` or `agent-vX.Y.Z`, with `-rc.N` for a
prerelease. The GitHub Release of a tag carries that version's section of the package's changelog.
Tags up to and including `v1.3.0` are releases of `@cloudlet/toast`.

The kit as a whole has no version: registry items are installed as source. Its GitHub Release is
named after the day the changes reached cloudlet.dev: the tag `kit-vYYYY.MM.DD` on `prod` creates
"Cloudlet — YYYY-MM-DD" with that day's section of [apps/site/CHANGELOG.md](apps/site/CHANGELOG.md)
and links to the npm packages released the same day. It is pushed only after the
packages' release workflows of that day have finished successfully, each with its GitHub Release
created (a failed one is re-run to the end first): a stable `toast-v…` release takes the
repository's Latest mark when it is created, which can be long after its tag while it waits for
approval, and the mark stays with the release created last.
