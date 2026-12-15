# Session activity

A left-sidebar page for **DeepSeek Harness (DSH)**: running sessions on top, every other session ordered by its last activity below, each with its last-active time. Click a row to switch to that session.

English | [Chinese](README_zh.md)

## Screenshot

<img src="assets/screenshot-1.png" width="900" alt="The Session activity page with the search field, the running section, the recently active list, and the Display settings control.">

## What it does

- **Running first.** Sessions with an active turn appear in the top section, newest activity first, with a live status pill and their last-active time.
- **Recently active below.** Every other session follows, sorted by `updatedAt` (newest first), with its last-active time. The first 20 show by default; **Show all N** expands the rest and **Show less** collapses it again.
- **One click to switch.** Clicking a row opens that session through the app's own navigation (`ctx.uiWorkspace.openSession`).
- **Live, no polling loop.** Both lists follow the existing Client session snapshot; the only timer is a 30-second tick that keeps relative times ("3 min ago") truthful.
- **Clean lists.** Draft sessions (never sent a message) and archived sessions stay out, matching the sidebar's own session navigation.
- **Search titles and content.** The field filters by session title and, when the Host session index is available, by message content. Results are sorted by last activity and content matches show a short snippet. Press `/` to focus and `Esc` to clear.
- **Optional running accent.** Turn on a muted gradient accent for running sessions and pick one of seven colors; the page, the workspace session rows in the sidebar, and the sidebar icon share the gradient while something is running. The choice is stored in this browser.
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

After enabling, the left sidebar gets an entry **Recently active** (a list glyph with a green live dot).

- Top section **Running**: sessions currently running a turn.
- Bottom section **Recently active**: everything else, newest activity first.
- Click any row to switch to that session; the app navigates to it as if you picked it in the sidebar.
- Use the search box (or press `/`) to filter by title and content; clear it with `Esc` or the × button.
- Open **Display** to toggle the running accent and pick a color. The setting is local to this browser and applies immediately to the page, the workspace session rows, and the sidebar icon.
- When more than 20 sessions are in the recent list, use **Show all N** below it.

## Data and privacy

| What is shown | Where it comes from |
| --- | --- |
| Session list, title, running state, last activity | `ctx.sessions.list` — the Host-pushed Client snapshot |
| Content search | `ctx.sessions.search` — the Host's own session message index; no network |
| Workspace name | `ctx.workspaces.list` (`sessionIds` membership), falling back to the `cwd` folder name |
| Switching sessions | `ctx.uiWorkspace.openSession(sessionId)` — DSH's own navigation |

The plugin adds no Host service, projection, RPC, tool, network request, or storage. It never sends session data anywhere. Content search is answered by the Host's own session index; the accent setting lives in this browser's `localStorage`. Turning the bundle off removes both the sidebar entry and the page; the layout falls back to the Conversation view.

## Security

This is a client-only bundle with no Host half. It reads the two Client snapshots above, asks the Host's own session index when you search, and calls the app's own `openSession`; it makes no network requests, reads no files, runs no shell commands, and stores nothing except the accent setting in this browser. A static capability scan therefore reports no shell, file, network, credential, environment, or host-runtime capability, which is the expected result for a UI-only plugin.

## Compatibility

- Built and tested against **DSH 0.3.0-rc.2** (Web/Desktop client); the same client APIs are used on DSH 0.2.x.
- Declared host requirement: `engines.dsh` = `>=0.2.0-0` (no upper bound).
- Runs on the React 19 client runtime introduced in DSH 0.2.3.
- Node.js **>= 22**.

## Limitations

- "Running" means the session has an active agent turn, as DSH reports it — not merely that a chat window is open.
- The recent list is capped at 20 rows until you press **Show all**; the list itself still holds every non-archived session.
- Draft sessions and archived sessions are intentionally hidden.
- The page reads the live Client snapshot only; nothing is persisted, so a fresh install starts from the current session list.

## Development

```sh
npm run check   # validates locale key parity, manifest files and client registration
```

The client half is plain browser code loaded through DSH's `window.__ModuleLoader__`; it requires no bundler. A local directory can be linked into a profile for development, and the Client module system reloads an edited `client.js` through DSH's HMR transport.

Release notes are in [CHANGELOG.md](CHANGELOG.md).

## License

[MIT](LICENSE) © 2026 RabbitWaKuWaKu
