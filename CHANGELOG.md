# Changelog

All notable changes to this plugin are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/).

## [1.3.1] - 2026-12-15

### Changed

- Widened `engines.dsh` to `>=0.2.0-0`, so the plugin is accepted on DSH 0.2.x,
  0.3.x, and newer versions with no upper bound.

## [1.3.0] - 2026-12-15

### Changed

- Adapted to DSH 0.3.0-rc.2, including its React 19 client runtime.
- Updated `engines.dsh` to `^0.3.0-rc.2`.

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

- Declared `engines.dsh` (`>=0.2.0-0 <0.3.0-0`), so plugin marketplaces can show
  the host requirement and the installation preflight can check it.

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
