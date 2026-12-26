# Changelog

All notable changes to this plugin are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/).

## [1.4.3] - 2026-12-26

### Changed

- Releases publish themselves. A push to `main` now runs the `publish` workflow,
  which checks the declared version against npm and, when that version is new,
  publishes it with npm Trusted Publishing (OpenID Connect). The repository holds
  no npm token and no secret, and a push that did not bump `package.json` is a
  green no-op instead of a failed run.

## [1.4.2] - 2026-12-26

### Added

- The display settings are also available under **More → Settings**, as an
  **Active sessions** page with its own navigation glyph. It renders the same
  form the page's Display panel shows, and both surfaces read and write the one
  browser-local store, so a switch changed in either place reaches the page, the
  sidebar session rows and the sidebar icon at once.
- Both surfaces end with **Reset to defaults**, which restores every display
  setting through the same store as a single switch, so the page's panel, the
  sidebar rows and the sidebar icon follow immediately. It asks for
  confirmation first, and a short notice then names the preferences it
  restored, with an **Undo** button that writes the previous values back while
  the notice is on screen. The notice appears in the middle of the viewport,
  where the confirmation was, rather than along the bottom edge behind the
  composer. Cancel or Escape leaves every setting untouched.

### Changed

- The form is now one component shared by the page and the Settings section, so
  the two surfaces cannot offer different switches.
- The sidebar entry and the Settings row now wear the plugin's own mark: a
  lavender gradient speech bubble with three eyes, a rim highlight and a blush,
  outlined in a colour that follows the theme. The green live badge on its
  corner replaces the old dot and keeps the old rules — it appears only while a
  visible running session exists, and the accent and icon-location switches
  still turn it off.
- The mark is 24 px in the sidebar (the shell asks for 20, which squeezed the
  three eyes together), it scales up slightly on hover and on the selected row,
  and the bundle's own `icon.svg` now carries the same bubble so the plugin
  detail page matches the entry.

### Removed

- The collapsible **Advanced and experimental** notes at the foot of the form.
  Every switch above it already says what it does, so the form ends with the
  reset row; the implementation notes (the `data-row-key` matching and the
  3.6 s breathing cycle) stay in the README instead.

## [1.4.1] - 2026-12-24

### Changed

- Dropped the declared DSH version requirement: the manifest no longer carries
  `engines.dsh`, and the package declares no DSH `peerDependencies`. The plugin
  now installs and activates on any DSH release that provides the React 19 Client
  runtime, instead of being refused outside a pinned host range.
- Documentation (README, README_zh) states the compatibility facts instead of a
  host version range, and names no DSH version anywhere in the package.
- Reworded the earlier changelog entries that quoted DSH version numbers, so the
  package text no longer names any DSH version while keeping what each release
  changed.

## [1.4.0] - 2026-12-18

### Fixed

- The group band and workspace tag were invisible: this theme defines
  `bg-layer-1/2/3` as the same value, so the "tinted" band rendered white. The page
  now carries its own palette (a `#eef2f7` hairline, `#1f2937` title, `#374151`
  group name, `#6b7280` muted, `#a78bfa` bubble) with a dark-theme override, so
  the hierarchy shows in both themes.
- Hovering a row drew the inline actions on top of its last-active time, so the
  two texts overlapped. The strip is now an opaque pill and the time cell yields
  while the actions are visible, so nothing is drawn on top of anything.
- Subagent children and side conversations no longer appear as their own rows in
  either section, and they no longer count toward the page summary or the
  sidebar icon's running dot. The native session navigation never lists them, so
  the page now matches it.
- A list that stays pending no longer keeps promising "a few seconds": after ten
  seconds the page says the connection may be down and offers Retry
  (`ctx.sessions.refresh()`), and the notice clears as soon as the list arrives.
  The published Client snapshot has no failure field, so an over-long pending
  phase is the signal a plugin can honestly observe.
- Search now respects the Host's limits instead of feeding them: a phrase longer
  than its 500-character ceiling is shortened first (and the list says so),
  NUL is stripped, and a `gateway/bad-request` rejection no longer claims the
  content index is unavailable.
- Search reports the Host's 20-hit cap: when content hits are truncated the list
  says so rather than silently showing the first page.
- The empty search state renders its hint, so `search.emptyHint` is no longer a
  dead key.
- The sidebar row tint only runs while the accent is on (off means no observer
  at all), watches the row container instead of `document.body`, and can be
  switched off from **Display**.
- Opening **Display** no longer pushes the Running and Recently active lists
  down: the panel floats above the toolbar as an overlay, and closes on an
  outside press or Escape.
- The workspace spinner never appeared: the Client workspace list names the id
  `workspaceId` while the row key is that same id, and the code read `id`, so the
  lookup always fell through. The mapping now lives in one pure helper that reads
  `workspaceId` (falling back to `id`), and `npm run check:render` asserts both
  the field name and the call site.
- The page description no longer wraps at a fixed `72ch` measure: it follows the
  pane width (one line when there is room) and uses `text-wrap: pretty` so a
  narrow pane does not leave a one- or two-character last line.
- The workspace spinner dropped onto its own line under the name: the name column
  is a flex column, so a pseudo-element on it became a second flex item. It now
  hangs off the name *text* span instead and sits inline right after the name.
- Sidebar decorations (rainbow ring, accent fill, workspace spinner) blanked for
  a moment after entering this page: opening the page re-renders the sidebar,
  React rewrites `className` on the rows and drops injected classes. The markers
  are now data attributes (`data-dsa-*`, which React never touches), fresh nodes
  are decorated inside the mutation callback (before the browser paints), and the
  page asks for a synchronous repaint on mount, so nothing flashes.
- A running row looked darker once selected: the host paints its own selected
  background (`--dsw-alias-interactive-bg-hover`) and the accent fill stacked a
  second layer on top. The fill now steps aside (animation off, opacity 0) on
  `aria-selected="true"` rows and on hover, on the sidebar and on this page, while
  the dot and the rainbow ring keep marking the row as running.

### Changed

- Refreshed the storefront screenshots: the page overview, the Display panel and
  the By workspace view.
- Every session row starts with a quiet speech-bubble glyph, so a row reads as
  content under a folder-headed band instead of a bare text line.
- Typography and grouping depth: the group header is now a 34 px row on the page background
  (bottom hairline, 13 px/600 name, folder glyph, bracketed count) instead of a
  row with a heavy accent stripe; grouped children step in one level behind a
  hairline guide, the session title sits at 13.5 px/500, and the repeated
  workspace value became a soft 12 px tag so the band and the row never compete.
- The group count is a literal bracket now (`[1]`) instead of a pill, the
  workspace value is a plain grey label (no brackets), the folder glyph is a
  filled amber folder, the row glyph a filled purple rounded bubble, and grouped
  children step in without a guide line — the sketch's exact shape.
- Both tables share one four-track grid, so the workspace and activity columns
  line up between "In progress" and "Recently active".
- The workspace column is back in both views (it is a scanning anchor, not
  duplication); instead the group header became a band: tinted background, left
  accent, folder glyph, count badge, and a hover-only "Only this workspace"
  action. Collapsed groups keep the band.
- **In progress** is never grouped or collapsed — the rows that need attention
  are always visible.
- A segmented **By time / By workspace** switch now sits above the recent table,
  so the view is explicit instead of hidden in a setting, and **Show all N**
  moved from the bottom to that same row.
- The workspace filter button reads "All (3)" until a real subset is chosen
  (selecting every workspace means no filter), keeps Select all / Clear at the
  top of its popover, and its chips stay in the filter strip.
- Groups collapse with their state remembered, and the group count sits next to
  the name instead of drifting to the time column.
- Added a workspace filter: a custom popover with per-workspace counts,
  multi-select, select-all and clear. It applies to both sections, highlights
  when active, and every active filter appears as a removable chip with a
  "Showing N / M" summary. Time filtering remains scoped to the recent list.
- The running section is now "In progress" (it always contained approval-waiting
  rows) and the header reads "2 in progress (1 waiting) · 124 recent".
- Row actions collapsed into one ⋯ menu so the last-active time is never covered;
  the search field is capped at 460 px so the settings control no longer floats.
- The rainbow outline is softer: 1.5 px instead of 2 px, 85% opacity on the page
  and 80% on sidebar rows.
- The time range control is no longer a native `<select>` in the toolbar: it is a
  chip row inside the **Recently active** section header, so the scope is obvious
  and the popup can never cover the table head. The active chip is highlighted,
  the section count carries the range, a **Clear filter** action appears when
  filtered, and **Custom…** expands the date pair in place.
- The Display panel is grouped instead of flat, following the four questions a
  reader actually has: a live preview row, **Running style** (the accent and the
  outline as two independent layers, palette plus the current colour name),
  **Where it shows** (this page, sidebar rows, sidebar icon, workspace spinner),
  **How many** (all running sessions or only the most recently active one), and a
  collapsed **Advanced and experimental** section that keeps `data-row-key`,
  timings and the degraded-mode note out of the main copy. The old per-style
  sidebar switches and the rainbow-only "latest" switch fold into the shared
  location and scope controls, and stored settings migrate on read.
- New accent palette: six bright, mid-low-saturation hues — sky blue, coral
  pink, lime green, apricot, lavender, Tiffany teal — each with a light and a
  dark value resolved from the theme's `body[data-ds-dark-theme]`. The dot keeps
  its full colour and breathes by opacity (55% ↔ 90%, 3.6 s), and the sidebar
  icon uses the same solid colour. Yellow and graphite are retired; a stored id
  that no longer exists falls back to sky blue.
- The running treatment is a breathing dot plus a breathing fill: a 6 px dot
  beside the title and a tinted row background whose opacity moves between 5%
  and 13% on the same 3.6 s cycle, one accent colour per row, and a status pill
  reduced to type. The left rail mark is gone (the page and the sidebar session
  rows alike), and both animations stop under `prefers-reduced-motion`.

### Added

- **Run timers (opt-in).** A running row's status pill carries how long it has
  been running, and a blocked row how long it has been waiting. The snapshot has
  no start timestamp, so the page records the first time it saw the state and
  leaves spans under a minute alone.
- **Just finished / failed chips (opt-in).** Read from the optional
  `uiSession.sessionStatus` store (`completionUnread`, `completionFailed`).
- **Inline row actions (opt-in).** Hovering a row reveals pin/unpin, archive and
  copy-id next to it (separate buttons, never nested inside the row button), using
  `ctx.workspaces.pinSession`/`unpinSession`, `ctx.uiWorkspace.archiveSession` and
  the clipboard.
- **Virtual scrolling (opt-in).** Lists longer than 40 rows mount only the window
  around the viewport plus a spacer.
- **Workspace grouping (opt-in).** Rows render under their workspace title, with
  the workspace name and a count per group.
- **Archived section (opt-in).** Archived Sessions are listed at the bottom with a
  one-click restore (`unarchiveSession`), including when nothing else is left.
- **Time range filter.** All time / today / last 3 days / last 7 days / a custom
  date pair, applied to the recently-active list; running rows are never hidden.
- Two sub-options for the rainbow outline: whether it is drawn on the sidebar's
  session rows as well (on by default), and whether it is scoped to the single
  running Session with the latest activity instead of every running row (off by
  default). Both are disabled while the outline itself is off.
- A rainbow spinner after a workspace name in the sidebar while any Session in
  that workspace is running (and on the ungrouped row when a stray Session runs).
  It is a 9 px conic ring turning in 1.1 s, stilled under reduced motion, and it
  has its own **Display** switch (on by default); group keys are workspace ids,
  so the row key maps directly.
- A **rainbow outline** option, independent of the accent: running rows and their
  status pill wear a slowly turning vivid seven-hue ring drawn as an overlay
  (2 px on the row, 1.5 px on the pill, 6 s per turn), and the sidebar's own
  session rows get the same ring, so enabling it never changes row metrics. It is
  stilled under reduced motion and never runs on a row waiting for approval.
- Blocked approvals surface as **Needs approval**: the status pill switches, the
  running dot stops breathing and becomes a ring, and the header summary counts
  them. It reads the Client's `uiSession.pendingInteractions` store (approval
  kind only) and degrades to no badge when that service is absent.
- Pinned Sessions lead both sections and carry a pin glyph, read from the
  sidebar's own pin set (`ctx.workspaces.list.pinnedSessionIds`).
- A **Display** switch for the experimental sidebar row tint.
- `npm run check` now also compares the client's inlined dictionaries with
  `locale/*.json` in both directions, so the two copies cannot drift.
- `npm run check:render` renders the page headlessly (a minimal React stand-in
  plus fake timers) and asserts the fixes above.

## [1.3.1] - 2026-12-15

### Changed

- Widened the declared `engines.dsh` range so the plugin is accepted on older DSH
  releases too, with no upper bound.

## [1.3.0] - 2026-12-15

### Changed

- Adapted to the newer DSH client, including its React 19 client runtime.
- Narrowed the declared `engines.dsh` to that DSH line.

## [1.2.1] - 2026-12-07

### Changed

- Refreshed the feature image in the plugin detail document to show the search
  field, the display settings control, and the running accent.
- Documented the native workspace session-row accent in the plugin metadata.
- Added this changelog.

## [1.2.0] - 2026-12-07

### Added

- The running accent now also decorates the native workspace session rows in
  the sidebar (left gradient bar plus a faint row tint), using the same color
  and setting as the page and the sidebar icon.

## [1.1.0] - 2026-12-07

### Added

- Search over session titles and, when the Host session index is available,
  message content. Results are merged, sorted by last activity, and show a
  content snippet for content hits. Press `/` to focus and `Esc` to clear.
- Optional muted gradient accent for running sessions, with seven colors and a
  matching gradient dot on the sidebar icon. Stored in the browser.
- Bilingual README (English and `README_zh.md`) and a new screenshot.

## [1.0.3] - 2026-12-02

### Added

- Declared a bounded `engines.dsh` range below the next DSH release line, so
  plugin marketplaces can show the host requirement and the installation
  preflight can check it.

## [1.0.2] - 2026-12-02

### Changed

- Synced the README compatibility wording with GitHub.

## [1.0.1] - 2026-12-02

### Added

- English `README.md` and Chinese `README_zh.md`.
- Running screenshot and `screenshots.json` for storefronts.

## [1.0.0] - 2026-11-28

### Added

- Initial release: a left-sidebar page with running sessions on top and every
  other session ordered by last activity, with one-click switching.
