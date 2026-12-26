# Session activity

A left-sidebar page for **DeepSeek Harness (DSH)**: running sessions on top, every other session ordered by its last activity below, each with its last-active time. Click a row to switch to that session.

English | [简体中文](README_zh.md)

## Screenshots

<img src="assets/screenshot-1.png" width="900" alt="The Session activity page opened from the sidebar: In progress on top with a running session wearing its rainbow outline, then the Recently active list with workspace names and last-active times.">

<img src="assets/screenshot-2.png" width="900" alt="The Display panel floating over the page: a live preview row, Running style with the colour palette, Where it shows, How many, and the list options.">

<img src="assets/screenshot-3.png" width="900" alt="By workspace view: collapsible workspace folder rows with bracketed counts above their indented sessions.">

## What it does

- **Running first.** Sessions with an active turn appear in the top section, newest activity first, with a live status pill and their last-active time.
- **Needs approval.** A running session that is blocked on an approval request says **Needs approval** instead of Running, swaps its breathing dot for a ring, and is counted in the header; it reads the Client's own pending-interaction store (`ctx.get('uiSession').pendingInteractions`) and only counts the approval kind.
- **Optional rainbow outline.** A switch of its own, independent of the accent: running rows and their status pill get a slowly turning vivid seven-hue outline (2 px on the row, 1.5 px on the pill, 6 s per turn), and the sidebar's session rows get the same ring. It shares the Display panel's location and scope controls with the accent (see below). It is stilled under `prefers-reduced-motion`, a row waiting for approval never wears it, and the sidebar half depends on that row structure.
- **Spinning workspace mark.** While any Session inside a workspace is running, that workspace's sidebar row shows a small rainbow spinner right after its name (also for the ungrouped row, when a stray Session runs). It rotates in about a second, sits still under `prefers-reduced-motion`, and has its own switch under Display.
- **Recently active below.** Every other session follows, sorted by `updatedAt` (newest first), with its last-active time. The first 20 show by default; **Show all N** expands the rest and **Show less** collapses it again.
- **Pinned first.** Sessions pinned in the sidebar lead both sections and carry a pin glyph; everything else keeps the last-activity order.
- **One click to switch.** Clicking a row opens that session through the app's own navigation (`ctx.uiWorkspace.openSession`).
- **Live, no polling loop.** Both lists follow the existing Client session snapshot; the only timer is a 30-second tick that keeps relative times ("3 min ago") truthful.
- **Clean lists.** Draft sessions (never sent a message), archived sessions, subagent children and side conversations stay out, matching the sidebar's own session navigation.
- **No dead-end loading.** If the session list is still not ready after ten seconds, the page stops implying "just a moment", says the connection may be down, and offers **Retry** (`ctx.sessions.refresh`); it clears itself as soon as the list arrives.
- **Search titles and content.** The field filters by session title and, when the Host session index is available, by message content. Results are sorted by last activity and content matches show a short snippet. A phrase longer than the Host's 500-character ceiling is shortened before it is sent, a rejected query is named as such, and when the Host truncates the content hits the list says so. Press `/` to focus and `Esc` to clear.
- **Optional running accent.** Turn on a quiet accent for running sessions and pick one of six bright colors (sky blue, coral pink, lime green, apricot, lavender, Tiffany teal). Each hue carries a light and a dark value that follows the theme. It reads as a dot beside the title, breathing between 55% and 90% opacity over 3.6 s, plus a tinted row fill that breathes with it (the fill steps aside while a row is hovered or selected, so the host's own highlight stays clean). The sidebar entry keeps its own lavender bubble instead: this switch only decides whether that bubble shows its green live badge. The choice is stored in this browser.
- **One Display panel, four questions.** The settings popover is grouped instead of flat: a live preview row at the top, then **Running style** (accent and outline as two independent layers, with the palette and the current colour name), **Where it shows** (this page, sidebar rows, sidebar icon, the spinner after workspace names), **How many** (every running session or only the most recently active one), and **List and info** (running / waiting time, finished / failed marks, inline row actions, virtual scroll for long lists, the archived section, grouping by workspace). Older saved settings are migrated on read.
- **The same form under Settings, with a reset.** That form also appears as the **Active sessions** page under **More → Settings**, with its own navigation glyph. Both surfaces read and write the one browser-local store, so a switch changed in either place reaches the page, the sidebar session rows and the sidebar entry at once. Both end with **Reset to defaults**: it asks for confirmation first, puts every display setting back to its initial value in one step, names what it restored, and offers **Undo** for a few seconds.
- **Time range filter.** A chip row sits in the **Recently active** section header — all time, today, the last 3 days, the last 7 days, or a custom pair of dates — so the filter is visibly scoped to that list (running sessions never hide). The active chip is highlighted, the count reads "Last 7 days · 18", a **Clear filter** button appears, and choosing **Custom…** expands the two date fields in place. The list stays sorted by last activity.
- **Run timers (optional).** The status pill of a running session grows a short elapsed time ("Running · 12 min"), and a blocked row reports how long it has been waiting. The start is client-observed, because the snapshot has no start timestamp; spans under a minute are left out.
- **Just finished / failed (optional).** When the Client's `uiSession.sessionStatus` store reports `completionUnread` or `completionFailed`, the row carries a small chip. Turn it off in Display and the chips disappear.
- **Inline row actions (optional).** Hovering a row reveals pin/unpin, archive and copy-id, wired to `ctx.workspaces.pinSession`/`unpinSession`, `ctx.uiWorkspace.archiveSession` and the clipboard. They are separate buttons beside the row, never nested inside it.
- **Two views, one table.** A segmented **By time / By workspace** switch sits above the recent list (the setting is the same one used by the grouped view, so they never disagree). By workspace renders 34 px group headers on the page background — a bottom hairline, a folder glyph in the text colour, a bracketed count, and a hover **Only this workspace** action — with indented child rows; every row starts with a soft-purple rounded speech bubble and keeps its workspace column as a plain grey label, so a row never loses its context when groups collapse. **In progress** is never grouped or collapsed.
- **Scale controls (optional).** Virtual scrolling windows long lists (over 40 rows), the collapsed state of each group is remembered, **Show all N** sits above the table, and an archived section lists archived sessions with a one-click restore.
- **Workspace filter.** A custom popover (never a native select) lists every workspace with its row count and keeps **Select all / Clear** at the top. It applies to both sections; the button reads "All (3)" until a real subset is chosen (choosing everything means no filter), the active subset is highlighted, and every filter shows up as a removable chip with a "Showing 18 / 124" line. Time filtering stays scoped to **Recently active**.
- **Bilingual UI.** English and Simplified Chinese dictionaries; follows the app locale.

## Install

**From the app (Desktop, recommended):** open **Plugins → Add plugin**, enter `dsh-session-actively`, and install. Then enable **Session activity** in the plugin list if it is not enabled automatically.

**From npm (Web and CLI):**

```sh
dsh plugin --profile web add dsh-session-actively
```

Use the profile that serves your DSH GUI (`web` for a plain web profile). The Desktop app manages its own `desktop` profile, so install there with the in-app **Add plugin** button instead of `dsh plugin`.

**From dsh-market:** open **Plugins → Discover**, search for *Session activity*, and click Install.

The package ships prebuilt client code, so no build step runs on install.

## Usage

After enabling, the left sidebar gets an entry **Recently active**, marked with a lavender speech-bubble glyph that carries a green live badge while a session is running. The mark is 24 px, so its three eyes stay apart at the sidebar's size, and it grows slightly on hover and on the selected row.

- Top section **Running**: sessions currently running a turn.
- Bottom section **Recently active**: everything else, newest activity first.
- Click any row to switch to that session; the app navigates to it as if you picked it in the sidebar.
- Use the search box (or press `/`) to filter by title and content; clear it with `Esc` or the × button.
- Open **Display** to switch each decoration on its own: **Running style** (accent, colour, rainbow outline), **Where it shows** (rows on this page, sidebar session rows, sidebar icon, the spinner after workspace names), **How many** (every running session or only the most recently active one), and **List and info** (running / waiting time, finished / failed marks, inline row actions, virtual scroll for long lists, the archived section, grouping by workspace). The settings live in this browser and apply immediately.
- The same display settings also appear under **More → Settings** as the **Active sessions** page. It is one shared set of preferences: a change there and a change in the page's Display panel apply to both places at once.
- Both that page and the page's own Display panel offer **Reset to defaults**: it asks for confirmation, then puts every display setting back to its initial value in one step, and a short notice names what was restored. That notice carries an **Undo** button for a few seconds, which puts the previous values back.
- When more than 20 sessions are in the recent list, use **Show all N** below it.

## Data and privacy

| What is shown | Where it comes from |
| --- | --- |
| Session list, title, running state, last activity | `ctx.sessions.list` — the Host-pushed Client snapshot |
| Content search | `ctx.sessions.search` — the Host's own session message index; no network |
| Pending approvals | `ctx.get('uiSession').pendingInteractions` — the Client's own pending-interaction store (read-only) |
| Retrying a failed list load | `ctx.sessions.refresh` — the app's own session-list pull |
| Light/dark accent values | the theme's own `body[data-ds-dark-theme]` attribute, plus its `theme/change` event |
| Workspace name | `ctx.workspaces.list` (`sessionIds` membership), falling back to the `cwd` folder name |
| Switching sessions | `ctx.uiWorkspace.openSession(sessionId)` — DSH's own navigation |

The plugin adds no Host service, projection, RPC, tool, network request, or storage. It never sends session data anywhere. Content search is answered by the Host's own session index; the accent setting lives in this browser's `localStorage`. Turning the bundle off removes both the sidebar entry and the page; the layout falls back to the Conversation view.

## Security

This is a client-only bundle with no Host half. It reads the Client snapshots above, asks the Host's own session index when you search, calls the app's own `openSession`, and only touches `ctx.sessions.refresh` when you press **Retry**; it makes no network requests, reads no files, runs no shell commands, and stores nothing except the display settings in this browser. A static capability scan therefore reports no shell, file, network, credential, environment, or host-runtime capability, which is the expected result for a UI-only plugin.

## Compatibility

- No declared DSH version requirement: the manifest carries no `engines.dsh` and no
  DSH `peerDependencies`, so the package installs and activates on any DSH release
  that ships the React 19 client runtime.
- Verified on both the Web and the Desktop client.
- Node.js **>= 22**.

## Limitations

- "Running" means the session has an active agent turn, as DSH reports it — not merely that a chat window is open.
- The recent list is capped at 20 rows until you press **Show all**; the list itself still holds every non-archived session.
- Draft sessions, archived sessions, subagent children and side conversations are intentionally hidden.
- The sidebar row mark and rainbow ring are best effort: they decorate another plugin's row elements by their `data-row-key` attribute (and add a pseudo-element to them), so they disappear silently if that structure changes. Turn them off in **Display** to keep this page-only.
- Pins come from the sidebar's own pin set; this page reads them to order the list and never writes them.
- The page reads the live Client snapshot only; nothing is persisted, so a fresh install starts from the current session list.

## Development

```sh
npm run check          # validates locale key parity, manifest files and client registration
  npm run check:render   # mounts the page and the Settings section headlessly: row filtering, the loading notice, the reset flow and the mark's states
```

The client half is plain browser code loaded through DSH's `window.__ModuleLoader__`; it requires no bundler. A local directory can be linked into a profile for development, and the Client module system reloads an edited `client.js` through DSH's HMR transport.

Release notes are in [CHANGELOG.md](CHANGELOG.md).

## License

[MIT](LICENSE) © 2026 RabbitWaKuWaKu
