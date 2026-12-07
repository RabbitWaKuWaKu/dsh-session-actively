/**
 * Client half of the session activity panel.
 *
 * One surface: a left-sidebar entry whose main panel shows the Sessions this DSH
 * is running right now on top, and every other Session below ordered by its
 * last activity, each row carrying its last-active time. A search field filters
 * by session title and, when the Host session index is available, by message
 * content. Clicking a row opens the Session. Everything is read from the
 * existing Client controllers (`ctx.sessions.list`, `ctx.workspaces.list`,
 * `ctx.sessions.search`) as snapshot stores, so the lists follow session state
 * pushes without polling and without a new data source. The only timer is a
 * 30 s relative-time tick; it is created on mount and cleared on unmount.
 */
window.__ModuleLoader__.load({
  id: 'dsh-session-actively',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useCallback, useEffect, useMemo, useRef, useState } = React

    /** Locale namespace owned by this package (sidebars resolve labels from it). */
    const NS = 'dsh-session-actively'
    /** Sidebar list id; the same value is the `main` slot key it opens. */
    const PANEL_ID = 'dsh-session-actively'
    const ROOT_CLASS = 'dsh-session-actively'
    const TICK_MS = 30_000
    /** The running list is never capped; this caps only the "recent" list. */
    const RECENT_LIMIT = 20
    const SEARCH_DEBOUNCE_MS = 220
    const SETTINGS_KEY = 'dsh-session-actively:settings:v1'
    const ICON_GRADIENT_ID = 'dsh-session-actively-icon-accent'

    /** Muted accent pairs; low saturation so running rows stay calm. */
    const ACCENTS = [
      { id: 'red', from: '#c26f6f', to: '#e2b1a8' },
      { id: 'orange', from: '#c58a58', to: '#e3c09a' },
      { id: 'yellow', from: '#b9a45c', to: '#ddd09b' },
      { id: 'green', from: '#6f9a7c', to: '#aecbb7' },
      { id: 'cyan', from: '#5f98a3', to: '#a8c8ce' },
      { id: 'blue', from: '#647fb0', to: '#aebdd9' },
      { id: 'purple', from: '#8b70a6', to: '#c3b2d8' },
    ]
    const ACCENT_BY_ID = Object.fromEntries(ACCENTS.map((accent) => [accent.id, accent]))
    const DEFAULT_SETTINGS = { accent: false, color: 'blue' }
    /** Class and stylesheet for the native workspace session rows. */
    const NATIVE_CLASS = 'dsh-session-actively-native-accent'
    const NATIVE_STYLE = `
[data-row-key^="session:"].${NATIVE_CLASS} {
  position: relative;
  background-image: linear-gradient(90deg, color-mix(in srgb, var(--dsa-from) 10%, transparent), transparent 55%);
}
[data-row-key^="session:"].${NATIVE_CLASS}::before {
  content: '';
  position: absolute;
  left: 0;
  top: 6px;
  bottom: 6px;
  width: 3px;
  border-radius: 0 3px 3px 0;
  background: linear-gradient(180deg, var(--dsa-from), var(--dsa-to));
  opacity: 0.9;
  pointer-events: none;
}
`

    const inject = ['slots', 'locale', 'sessions', 'workspaces', 'uiWorkspace']

    const cls = (name) => ROOT_CLASS + '__' + name

    /* ------------------------------------------------------------------ */
    /* Display settings (no Host half; stored per browser)                 */
    /* ------------------------------------------------------------------ */

    function readSettings() {
      try {
        const raw = window.localStorage.getItem(SETTINGS_KEY)
        if (!raw) return { ...DEFAULT_SETTINGS }
        const parsed = JSON.parse(raw)
        return {
          accent: parsed && parsed.accent === true,
          color: parsed && ACCENT_BY_ID[parsed.color] ? parsed.color : DEFAULT_SETTINGS.color,
        }
      } catch {
        return { ...DEFAULT_SETTINGS }
      }
    }

    let currentSettings = readSettings()
    const settingsListeners = new Set()

    const settingsStore = {
      getSnapshot: () => currentSettings,
      subscribe: (listener) => {
        settingsListeners.add(listener)
        return () => { settingsListeners.delete(listener) }
      },
    }

    function updateSettings(patch) {
      currentSettings = { ...currentSettings, ...patch }
      try {
        window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(currentSettings))
      } catch {
        /* private mode or a blocked store: keep the in-memory value */
      }
      for (const listener of settingsListeners) listener()
    }

    /* ------------------------------------------------------------------ */
    /* Text                                                                */
    /* ------------------------------------------------------------------ */

    /*
     * Dictionaries are inlined instead of requiring './locale/*.json': the
     * Client module loader resolves specifiers from the platform module table,
     * not from this package's own files. The JSON copies exist so the plugin
     * detail page can read meta.title / meta.description.
     */
    const zh = {
      'panel': '最近活跃的会话',
      'page.title': '最近活跃的会话',
      'page.description': '上方实时列出正在运行的会话，下方按最近活跃时间排列其他会话；点击任意一行即可切换。',
      'search.placeholder': '搜索会话标题和内容…',
      'search.clear': '清空搜索',
      'search.results': '搜索结果',
      'search.count': '{count} 个结果',
      'search.searching': '正在搜索…',
      'search.empty': '没有匹配的会话',
      'search.emptyHint': '换个关键词试试，或清空搜索。',
      'search.contentUnavailable': '内容索引不可用，仅按标题匹配',
      'settings.title': '显示设置',
      'settings.accent': '运行中重点色',
      'settings.accentHint': '只作用于运行中的会话：本页区块、工作区会话行和侧栏图标都会显示同色渐变；颜色低饱和。',
      'settings.color': '颜色',
      'color.red': '赤',
      'color.orange': '橙',
      'color.yellow': '黄',
      'color.green': '绿',
      'color.cyan': '青',
      'color.blue': '蓝',
      'color.purple': '紫',
      'list.summary': '{running} 个运行中 · {recent} 个最近活跃',
      'list.running': '运行中',
      'list.recent': '最近活跃',
      'list.runningCount': '{count} 个',
      'list.recentCount': '{count} 个',
      'list.recentMore': '显示全部 {count} 个',
      'list.recentLess': '收起',
      'list.runningEmpty': '当前没有运行中的会话',
      'list.recentEmpty': '还没有最近活跃的会话',
      'list.empty': '还没有会话记录',
      'list.emptyHint': '开始一个会话后，它会按最近活跃时间出现在这里，无需手动刷新。',
      'list.pending': '正在加载会话列表…',
      'list.pendingHint': '首次连接会话数据时可能需要几秒钟。',
      'list.column.session': '会话',
      'list.column.workspace': '工作区',
      'list.column.status': '状态',
      'list.column.activity': '最近活跃',
      'row.open': '切换到会话：{title}',
      'status.running': '运行中',
      'workspace.none': '未归入工作区',
      'time.justNow': '刚刚',
      'time.minutes': '{count} 分钟前',
      'time.hours': '{count} 小时前',
      'time.days': '{count} 天前',
      'time.unknown': '—',
    }

    const en = {
      'panel': 'Recently active',
      'page.title': 'Recently active sessions',
      'page.description': 'Sessions running right now are listed on top; every other session follows, newest activity first. Click any row to switch.',
      'search.placeholder': 'Search session titles and content…',
      'search.clear': 'Clear search',
      'search.results': 'Search results',
      'search.count': '{count} results',
      'search.searching': 'Searching…',
      'search.empty': 'No matching session',
      'search.emptyHint': 'Try another keyword, or clear the search.',
      'search.contentUnavailable': 'Content index unavailable; matching titles only',
      'settings.title': 'Display',
      'settings.accent': 'Running accent',
      'settings.accentHint': 'Applies to running sessions only: this page, workspace session rows, and the sidebar icon share the muted gradient.',
      'settings.color': 'Color',
      'color.red': 'Red',
      'color.orange': 'Orange',
      'color.yellow': 'Yellow',
      'color.green': 'Green',
      'color.cyan': 'Cyan',
      'color.blue': 'Blue',
      'color.purple': 'Purple',
      'list.summary': '{running} running · {recent} recent',
      'list.running': 'Running',
      'list.recent': 'Recently active',
      'list.runningCount': '{count}',
      'list.recentCount': '{count}',
      'list.recentMore': 'Show all {count}',
      'list.recentLess': 'Show less',
      'list.runningEmpty': 'No session is running right now',
      'list.recentEmpty': 'No other session yet',
      'list.empty': 'No sessions yet',
      'list.emptyHint': 'Once you start a session it appears here, newest activity first; nothing to refresh by hand.',
      'list.pending': 'Loading sessions…',
      'list.pendingHint': 'The first connection to session data can take a few seconds.',
      'list.column.session': 'Session',
      'list.column.workspace': 'Workspace',
      'list.column.status': 'Status',
      'list.column.activity': 'Last active',
      'row.open': 'Switch to session: {title}',
      'status.running': 'Running',
      'workspace.none': 'No workspace',
      'time.justNow': 'just now',
      'time.minutes': '{count} min ago',
      'time.hours': '{count} h ago',
      'time.days': '{count} d ago',
      'time.unknown': '—',
    }

    /* ------------------------------------------------------------------ */
    /* Styles (component-owned, removed with the page)                     */
    /* ------------------------------------------------------------------ */

    const STYLE = `
.${ROOT_CLASS} {
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  gap: 20px;
  height: 100%;
  min-height: 0;
  padding: 28px 32px 32px;
  overflow: auto;
  background: var(--dsw-alias-bg-base);
  color: var(--dsw-alias-label-primary);
  font-size: 13px;
  line-height: 20px;
}
.${ROOT_CLASS} *,
.${ROOT_CLASS} *::before,
.${ROOT_CLASS} *::after { box-sizing: border-box; }
.${cls('header')} { display: flex; flex-direction: column; gap: 6px; }
.${cls('heading')} { display: flex; flex-wrap: wrap; align-items: baseline; gap: 10px; }
.${cls('title')} { margin: 0; font-size: 20px; line-height: 28px; font-weight: 600; color: var(--dsw-alias-label-primary); }
.${cls('count')} { font-size: 12px; color: var(--dsw-alias-label-tertiary); }
.${cls('hint')} { margin: 0; max-width: 72ch; font-size: 12.5px; color: var(--dsw-alias-label-secondary); }
.${cls('toolbar')} { display: flex; flex-wrap: wrap; align-items: flex-start; gap: 10px; }
.${cls('searchBox')} { position: relative; display: flex; align-items: center; flex: 1 1 260px; min-width: 200px; }
.${cls('searchIcon')} { position: absolute; left: 10px; color: var(--dsw-alias-label-tertiary); pointer-events: none; }
.${cls('searchInput')} {
  width: 100%;
  padding: 7px 32px 7px 30px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: var(--dsw-radius-md);
  background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-label-primary);
  font: inherit;
  font-size: 12.5px;
}
.${cls('searchInput')}::-webkit-search-cancel-button { display: none; }
.${cls('searchInput')}:focus {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-brand-primary));
  outline-offset: 0;
  border-color: transparent;
}
.${cls('clear')} {
  position: absolute;
  right: 5px;
  width: 22px;
  height: 22px;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: transparent;
  color: var(--dsw-alias-label-tertiary);
  font: inherit;
  font-size: 15px;
  line-height: 20px;
  cursor: pointer;
}
.${cls('clear')}:hover { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); }
.${cls('settings')} { flex: 0 0 auto; }
.${cls('settingsSummary')} { cursor: pointer; padding: 7px 4px; color: var(--dsw-alias-label-secondary); font-size: 12.5px; user-select: none; }
.${cls('settingsBody')} {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-top: 6px;
  padding: 10px 12px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: var(--dsw-radius-md);
  background: var(--dsw-alias-bg-layer-1);
}
.${cls('toggle')} { display: inline-flex; align-items: center; gap: 7px; font-size: 12.5px; color: var(--dsw-alias-label-primary); }
.${cls('toggle')} input { accent-color: var(--dsw-alias-brand-primary); }
.${cls('settingsHint')} { margin: 0; max-width: 48ch; font-size: 11.5px; color: var(--dsw-alias-label-tertiary); }
.${cls('swatches')} { display: flex; flex-wrap: wrap; gap: 6px; }
.${cls('swatch')} {
  width: 18px;
  height: 18px;
  padding: 0;
  border: 2px solid transparent;
  border-radius: 50%;
  background: linear-gradient(135deg, var(--swatch-from), var(--swatch-to));
  cursor: pointer;
}
.${cls('swatch')}:disabled { opacity: 0.4; cursor: default; }
.${cls('swatchOn')} { border-color: var(--dsw-alias-label-primary); }
.${cls('section')} { display: flex; flex-direction: column; gap: 8px; }
.${cls('sectionHead')} { display: flex; flex-wrap: wrap; align-items: baseline; gap: 8px; }
.${cls('sectionTitle')} { margin: 0; font-size: 14px; line-height: 22px; font-weight: 600; color: var(--dsw-alias-label-primary); }
.${cls('sectionCount')}, .${cls('sectionNote')} { font-size: 12px; color: var(--dsw-alias-label-tertiary); }
.${cls('table')} {
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: var(--dsw-radius-lg);
  background: var(--dsw-alias-bg-layer-1);
}
.${cls('row')} {
  display: grid;
  grid-template-columns: minmax(160px, 1.6fr) minmax(120px, 1fr) 96px 116px;
  align-items: center;
  gap: 12px;
  width: 100%;
  padding: 10px 16px;
}
.${cls('rowRecent')} { grid-template-columns: minmax(160px, 1.6fr) minmax(120px, 1fr) 116px; }
.${cls('rowHeader')} {
  border-bottom: 1px solid var(--dsw-alias-border-l1);
  background: var(--dsw-alias-bg-layer-2);
  color: var(--dsw-alias-label-tertiary);
  font-size: 11.5px;
  letter-spacing: 0.02em;
}
.${cls('rows')} { display: flex; flex-direction: column; margin: 0; padding: 0; list-style: none; }
.${cls('item')} + .${cls('item')} { border-top: 1px solid var(--dsw-alias-border-l1); }
.${cls('rowButton')} {
  position: relative;
  border: 0;
  border-radius: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
  transition: background-color 0.12s ease;
}
.${cls('rowButton')}.${cls('isAccented')} {
  background-image: linear-gradient(90deg, color-mix(in srgb, var(--accent-from) 9%, transparent), transparent 44%);
}
.${cls('rowButton')}.${cls('isAccented')}::before {
  content: '';
  position: absolute;
  left: 6px;
  top: 9px;
  bottom: 9px;
  width: 3px;
  border-radius: 999px;
  background: linear-gradient(180deg, var(--accent-from), var(--accent-to));
  opacity: 0.85;
}
.${cls('rowButton')}:hover { background-color: var(--dsw-alias-interactive-bg-hover); }
.${cls('rowButton')}:active { background-color: var(--dsw-alias-interactive-bg-active); }
.${cls('rowButton')}:focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-brand-primary));
  outline-offset: -2px;
}
.${cls('cell')} { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.${cls('cellMain')} { display: flex; flex-direction: column; gap: 2px; }
.${cls('cellMain')} > * { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.${cls('cellTitleText')} { font-weight: 500; }
.${cls('snippet')} { font-size: 11.5px; line-height: 16px; color: var(--dsw-alias-label-tertiary); }
.${cls('cellWorkspace')}, .${cls('cellActivity')} { color: var(--dsw-alias-label-secondary); }
.${cls('cellActivity')} { font-variant-numeric: tabular-nums; }
.${cls('pill')} {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 1px 8px;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 999px;
  background: var(--dsw-alias-bg-layer-2);
  color: var(--dsw-alias-state-success-primary);
  font-size: 11.5px;
  line-height: 18px;
}
.${cls('pill')}.${cls('isAccented')} {
  border-color: color-mix(in srgb, var(--accent-from) 35%, var(--dsw-alias-border-l2));
  background: linear-gradient(120deg, color-mix(in srgb, var(--accent-from) 24%, var(--dsw-alias-bg-layer-1)), color-mix(in srgb, var(--accent-to) 18%, var(--dsw-alias-bg-layer-1)));
  color: var(--dsw-alias-label-primary);
}
.${cls('dot')} { width: 6px; height: 6px; border-radius: 50%; background: currentColor; }
.${cls('pill')}.${cls('isAccented')} .${cls('dot')} { background: linear-gradient(135deg, var(--accent-from), var(--accent-to)); }
.${cls('sectionEmpty')} {
  margin: 0;
  padding: 16px;
  border: 1px dashed var(--dsw-alias-border-l2);
  border-radius: var(--dsw-radius-lg);
  background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-label-tertiary);
  font-size: 12.5px;
}
.${cls('more')} {
  align-self: flex-start;
  margin-top: 2px;
  padding: 4px 10px;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: var(--dsw-radius-md);
  background: transparent;
  color: var(--dsw-alias-brand-primary);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}
.${cls('more')}:hover { background: var(--dsw-alias-interactive-bg-hover); }
.${cls('more')}:focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-brand-primary));
  outline-offset: 1px;
}
.${cls('empty')} {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  padding: 40px 24px;
  text-align: center;
  border: 1px dashed var(--dsw-alias-border-l2);
  border-radius: var(--dsw-radius-lg);
  background: var(--dsw-alias-bg-layer-1);
}
.${cls('emptyTitle')} { margin: 0; font-size: 14px; color: var(--dsw-alias-label-primary); }
.${cls('emptyHint')} { margin: 0; max-width: 46ch; font-size: 12.5px; color: var(--dsw-alias-label-tertiary); }
@media (max-width: 720px) {
  .${ROOT_CLASS} { padding: 20px 16px 24px; }
  .${cls('row')} { grid-template-columns: minmax(0, 1fr) 88px 96px; }
  .${cls('rowRecent')} { grid-template-columns: minmax(0, 1fr) 96px; }
  .${cls('cellWorkspace')}, .${cls('rowHeader')} > span:nth-child(2) { display: none; }
}
`

    /* ------------------------------------------------------------------ */
    /* Helpers                                                             */
    /* ------------------------------------------------------------------ */

    /** Stand-in store for a controller that is not provided yet. */
    const NO_STORE = { getSnapshot: () => null, subscribe: () => () => {} }

    /**
     * Read a snapshot store as a React store. `useSyncExternalStore` is
     * baseline in this app's React; the fallback keeps the page working if a
     * different React build is mounted.
     */
    const useStore = typeof React.useSyncExternalStore === 'function'
      ? function useStore(source) {
        const subscribe = useCallback((notify) => source.subscribe(notify), [source])
        const read = useCallback(() => source.getSnapshot(), [source])
        return React.useSyncExternalStore(subscribe, read, read)
      }
      : function useStoreFallback(source) {
        const [snapshot, setSnapshot] = useState(() => source.getSnapshot())
        useEffect(() => {
          const sync = () => setSnapshot(source.getSnapshot())
          sync()
          return source.subscribe(sync)
        }, [source])
        return snapshot
      }

    /** Re-render on a fixed interval so relative times stay truthful. */
    function useNow(intervalMs) {
      const [now, setNow] = useState(() => Date.now())
      useEffect(() => {
        const timer = setInterval(() => setNow(Date.now()), intervalMs)
        return () => clearInterval(timer)
      }, [intervalMs])
      return now
    }

    /** Map SessionId → owning workspace by scanning workspace membership. */
    function indexWorkspaces(snapshot) {
      const index = new Map()
      const items = snapshot && Array.isArray(snapshot.items) ? snapshot.items : []
      for (const item of items) {
        if (!item || !Array.isArray(item.sessionIds)) continue
        for (const sessionId of item.sessionIds) {
          if (!index.has(sessionId)) index.set(sessionId, item)
        }
      }
      return index
    }

    /** Last path segment of a host directory, for the no-workspace fallback. */
    function basename(directory) {
      if (typeof directory !== 'string' || directory === '') return ''
      const parts = directory.split(/[\\/]+/).filter((part) => part !== '')
      return parts.length > 0 ? parts[parts.length - 1] : ''
    }

    /** Relative "last activity" wording for one Session. */
    function formatActivity(t, now, updatedAt) {
      if (typeof updatedAt !== 'number' || !Number.isFinite(updatedAt)) return t('time.unknown')
      const elapsed = Math.max(0, now - updatedAt)
      if (elapsed < 60_000) return t('time.justNow')
      const minutes = Math.floor(elapsed / 60_000)
      if (minutes < 60) return t('time.minutes', { count: minutes })
      const hours = Math.floor(minutes / 60)
      if (hours < 24) return t('time.hours', { count: hours })
      return t('time.days', { count: Math.floor(hours / 24) })
    }

    /** How many visible Sessions are running right now. */
    function countRunning(sessions) {
      if (!sessions || !sessions.byId) return 0
      let count = 0
      for (const id of sessions.ids || []) {
        const summary = sessions.byId[id]
        if (summary && summary.running === true && summary.blank !== true) count += 1
      }
      return count
    }

    /** Small magnifier glyph for the search field. */
    function SearchIcon() {
      return h('svg', {
        className: cls('searchIcon'),
        width: 14,
        height: 14,
        viewBox: '0 0 16 16',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.5,
        strokeLinecap: 'round',
        'aria-hidden': 'true',
        focusable: 'false',
      },
        h('circle', { cx: 7, cy: 7, r: 4.5 }),
        h('path', { d: 'M10.5 10.5 14 14' }),
      )
    }

    /* ------------------------------------------------------------------ */
    /* Page                                                                */
    /* ------------------------------------------------------------------ */

    function RunningSessionsPage(props) {
      const { ctx, t } = props
      const sessions = useStore(ctx.sessions.list || NO_STORE)
      const workspaces = useStore(ctx.workspaces.list || NO_STORE)
      const settings = useStore(settingsStore)
      const now = useNow(TICK_MS)
      const [showAllRecent, setShowAllRecent] = useState(false)
      const [query, setQuery] = useState('')
      const [debouncedQuery, setDebouncedQuery] = useState('')
      const [contentHits, setContentHits] = useState({})
      const [searching, setSearching] = useState(false)
      const [searchError, setSearchError] = useState(false)
      const searchRef = useRef(null)

      const accentColor = ACCENT_BY_ID[settings.color] || ACCENT_BY_ID.blue

      /* Running first; everything else by last activity, newest first.
       * Draft (blank) rows and archived Sessions stay out: they are not part of
       * "recently active" in the sidebar's own navigation either. */
      const groups = useMemo(() => {
        if (!sessions) return { running: [], others: [], all: [], recentTotal: 0, total: 0 }
        const archived = new Set(
          workspaces && Array.isArray(workspaces.archivedSessionIds) ? workspaces.archivedSessionIds : [],
        )
        const all = []
        for (const id of sessions.ids || []) {
          const summary = sessions.byId ? sessions.byId[id] : undefined
          if (!summary || summary.blank === true || archived.has(summary.id)) continue
          all.push(summary)
        }
        all.sort((left, right) => (right.updatedAt || 0) - (left.updatedAt || 0))
        const running = all.filter((summary) => summary.running === true)
        const others = all.filter((summary) => summary.running !== true)
        return {
          running,
          others,
          all,
          recentTotal: others.length,
          total: all.length,
        }
      }, [sessions, workspaces])

      const recentRows = showAllRecent ? groups.others : groups.others.slice(0, RECENT_LIMIT)

      const ownedBy = useMemo(() => indexWorkspaces(workspaces), [workspaces])

      /* Opening a Session is the app's own navigation: select + reveal it. */
      const openSession = useCallback((sessionId) => {
        const navigation = ctx.uiWorkspace.openSession(sessionId)
        if (navigation && typeof navigation.catch === 'function') {
          navigation.catch((error) => {
            console.error('[dsh-session-actively] open session failed', error)
          })
        }
      }, [ctx])

      const pending = !sessions || sessions.phase === 'pending'

      const titleOf = (summary) => summary.displayTitle || summary.id
      const workspaceOf = (summary) => {
        const workspace = ownedBy.get(summary.id)
        if (workspace && workspace.title) return workspace.title
        return basename(summary.cwd) || t('workspace.none')
      }
      const exactTimeOf = (updatedAt) => {
        if (typeof updatedAt !== 'number' || !Number.isFinite(updatedAt)) return undefined
        return new Date(updatedAt).toLocaleString()
      }

      /* Search: debounce the field, then ask the Host index for content hits. */
      useEffect(() => {
        const timer = setTimeout(() => setDebouncedQuery(query.trim()), SEARCH_DEBOUNCE_MS)
        return () => clearTimeout(timer)
      }, [query])

      useEffect(() => {
        const q = debouncedQuery.trim()
        if (!q) {
          setContentHits({})
          setSearchError(false)
          setSearching(false)
          return undefined
        }
        if (typeof ctx.sessions.search !== 'function') {
          setContentHits({})
          setSearchError(true)
          setSearching(false)
          return undefined
        }
        const controller = new AbortController()
        let live = true
        setSearching(true)
        setSearchError(false)
        let request
        try {
          request = ctx.sessions.search(q, controller.signal)
        } catch {
          setSearchError(true)
          setSearching(false)
          return () => { live = false; controller.abort() }
        }
        Promise.resolve(request).then((result) => {
          if (!live) return
          if (result && result.ok) {
            const next = {}
            for (const item of (result.value && result.value.items) || []) {
              if (item && item.sessionId) next[item.sessionId] = item.snippet || ''
            }
            setContentHits(next)
          } else {
            setContentHits({})
            setSearchError(true)
          }
        }).catch(() => {
          if (live) {
            setContentHits({})
            setSearchError(true)
          }
        }).finally(() => {
          if (live) setSearching(false)
        })
        return () => { live = false; controller.abort() }
      }, [debouncedQuery, ctx])

      const searchMode = query.trim() !== ''
      const searchRows = useMemo(() => {
        const q = debouncedQuery.trim().toLowerCase()
        if (!q) return []
        const rows = []
        for (const summary of groups.all) {
          const titleMatch = (summary.displayTitle || summary.id).toLowerCase().includes(q)
          const snippet = contentHits[summary.id]
          if (!titleMatch && snippet === undefined) continue
          rows.push({ summary, snippet: snippet || '' })
        }
        rows.sort((left, right) => (right.summary.updatedAt || 0) - (left.summary.updatedAt || 0))
        return rows
      }, [debouncedQuery, groups.all, contentHits])

      /* `/` focuses the search field unless the user is already typing. */
      useEffect(() => {
        const onKeyDown = (event) => {
          if (event.key !== '/' || event.metaKey || event.ctrlKey || event.altKey) return
          const target = event.target
          const tag = target && target.tagName
          if (tag === 'INPUT' || tag === 'TEXTAREA' || (target && target.isContentEditable)) return
          event.preventDefault()
          if (searchRef.current) searchRef.current.focus()
        }
        window.addEventListener('keydown', onKeyDown)
        return () => window.removeEventListener('keydown', onKeyDown)
      }, [])

      const clearSearch = useCallback(() => {
        setQuery('')
        setDebouncedQuery('')
        setContentHits({})
        setSearchError(false)
        setSearching(false)
        if (searchRef.current) searchRef.current.focus()
      }, [])

      const onQueryChange = useCallback((value) => {
        setQuery(value)
        if (!value.trim()) {
          setContentHits({})
          setSearchError(false)
          setSearching(false)
        } else if (value.trim() !== debouncedQuery) {
          setContentHits({})
          setSearching(true)
        }
      }, [debouncedQuery])

      const renderRow = (summary, options) => {
        const recent = options.recent === true
        const showStatus = options.showStatus !== false && !recent
        const accent = settings.accent === true && summary.running === true
        const accentStyle = accent
          ? { '--accent-from': accentColor.from, '--accent-to': accentColor.to }
          : undefined
        const title = titleOf(summary)
        return h('li', { key: summary.id, className: cls('item') },
          h('button', {
            type: 'button',
            className: cls('row') + (recent ? ' ' + cls('rowRecent') : '') + ' ' + cls('rowButton') + (accent ? ' ' + cls('isAccented') : ''),
            style: accentStyle,
            title: t('row.open', { title }),
            onClick: () => openSession(summary.id),
          },
            h('span', { className: cls('cell') + ' ' + cls('cellMain') },
              h('span', { className: cls('cellTitleText') }, title),
              options.snippet
                ? h('span', { className: cls('snippet'), title: options.snippet }, options.snippet)
                : null),
            h('span', { className: cls('cell') + ' ' + cls('cellWorkspace') }, workspaceOf(summary)),
            showStatus
              ? h('span', { className: cls('cell') },
                summary.running === true
                  ? h('span', { className: cls('pill') + (accent ? ' ' + cls('isAccented') : '') },
                    h('span', { className: cls('dot'), 'aria-hidden': 'true' }),
                    t('status.running'))
                  : null)
              : null,
            h('span', {
              className: cls('cell') + ' ' + cls('cellActivity'),
              title: exactTimeOf(summary.updatedAt),
            }, formatActivity(t, now, summary.updatedAt)),
          ))
      }

      const renderSection = (options) => h('section', {
        className: cls('section'),
        'aria-label': options.heading,
      },
        h('div', { className: cls('sectionHead') },
          h('h2', { className: cls('sectionTitle') }, options.heading),
          h('span', { className: cls('sectionCount') }, options.count),
          options.note ? h('span', { className: cls('sectionNote') }, options.note) : null),
        options.rows.length > 0
          ? h(React.Fragment, null,
            h('div', { className: cls('table') },
              h('div', {
                className: cls('row') + ' ' + cls('rowHeader') + (options.recent ? ' ' + cls('rowRecent') : ''),
                'aria-hidden': 'true',
              },
                options.columns.map((label, index) => h('span', { key: index, className: cls('cell') }, label))),
              h('ul', { className: cls('rows') }, options.rows.map((summary) => renderRow(summary, options)))),
            options.footer || null)
          : h('p', { className: cls('sectionEmpty') }, options.empty))

      const runningSection = renderSection({
        heading: t('list.running'),
        count: t('list.runningCount', { count: groups.running.length }),
        rows: groups.running,
        recent: false,
        empty: t('list.runningEmpty'),
        columns: [t('list.column.session'), t('list.column.workspace'), t('list.column.status'), t('list.column.activity')],
      })

      const recentSection = renderSection({
        heading: t('list.recent'),
        count: t('list.recentCount', { count: groups.recentTotal }),
        rows: recentRows,
        recent: true,
        empty: t('list.recentEmpty'),
        columns: [t('list.column.session'), t('list.column.workspace'), t('list.column.activity')],
        footer: groups.recentTotal > RECENT_LIMIT
          ? h('button', {
            type: 'button',
            className: cls('more'),
            onClick: () => setShowAllRecent((value) => !value),
          }, showAllRecent
            ? t('list.recentLess')
            : t('list.recentMore', { count: groups.recentTotal }))
          : null,
      })

      const searchSection = h('section', { className: cls('section'), 'aria-label': t('search.results') },
        h('div', { className: cls('sectionHead') },
          h('h2', { className: cls('sectionTitle') }, t('search.results')),
          h('span', { className: cls('sectionCount') }, t('search.count', { count: searchRows.length })),
          searching ? h('span', { className: cls('sectionNote') }, t('search.searching')) : null,
          searchError ? h('span', { className: cls('sectionNote') }, t('search.contentUnavailable')) : null),
        searchRows.length > 0
          ? h('div', { className: cls('table') },
            h('div', { className: cls('row') + ' ' + cls('rowHeader'), 'aria-hidden': 'true' },
              [t('list.column.session'), t('list.column.workspace'), t('list.column.status'), t('list.column.activity')]
                .map((label, index) => h('span', { key: index, className: cls('cell') }, label))),
            h('ul', { className: cls('rows') }, searchRows.map((row) => renderRow(row.summary, {
              recent: false,
              showStatus: true,
              snippet: row.snippet,
            }))))
          : h('p', { className: cls('sectionEmpty') }, searching ? t('search.searching') : t('search.empty')))

      return h('section', { className: ROOT_CLASS, 'data-dsh-session-actively': '' },
        h('style', null, STYLE),
        h('header', { className: cls('header') },
          h('div', { className: cls('heading') },
            h('h1', { className: cls('title') }, t('page.title')),
            h('span', { className: cls('count') },
              t('list.summary', { running: groups.running.length, recent: groups.recentTotal }))),
          h('p', { className: cls('hint') }, t('page.description'))),
        h('div', { className: cls('toolbar') },
          h('div', { className: cls('searchBox') },
            h(SearchIcon),
            h('input', {
              ref: searchRef,
              type: 'search',
              className: cls('searchInput'),
              value: query,
              placeholder: t('search.placeholder'),
              'aria-label': t('search.placeholder'),
              onChange: (event) => onQueryChange(event.target.value),
              onKeyDown: (event) => {
                if (event.key === 'Escape') {
                  event.preventDefault()
                  clearSearch()
                  event.currentTarget.blur()
                }
              },
            }),
            query ? h('button', {
              type: 'button',
              className: cls('clear'),
              title: t('search.clear'),
              'aria-label': t('search.clear'),
              onClick: clearSearch,
            }, '×') : null),
          h('details', { className: cls('settings') },
            h('summary', { className: cls('settingsSummary') }, t('settings.title')),
            h('div', { className: cls('settingsBody') },
              h('label', { className: cls('toggle') },
                h('input', {
                  type: 'checkbox',
                  checked: settings.accent,
                  onChange: (event) => updateSettings({ accent: event.target.checked }),
                }),
                h('span', null, t('settings.accent'))),
              h('p', { className: cls('settingsHint') }, t('settings.accentHint')),
              h('div', { className: cls('swatches'), role: 'group', 'aria-label': t('settings.color') },
                ACCENTS.map((accent) => h('button', {
                  key: accent.id,
                  type: 'button',
                  className: cls('swatch') + (settings.color === accent.id ? ' ' + cls('swatchOn') : ''),
                  style: { '--swatch-from': accent.from, '--swatch-to': accent.to },
                  title: t('color.' + accent.id),
                  'aria-label': t('color.' + accent.id),
                  'aria-pressed': settings.color === accent.id,
                  disabled: !settings.accent,
                  onClick: () => updateSettings({ color: accent.id }),
                })))))),
        pending
          ? h('div', { className: cls('empty') },
            h('p', { className: cls('emptyTitle') }, t('list.pending')),
            h('p', { className: cls('emptyHint') }, t('list.pendingHint')))
          : searchMode
            ? searchSection
            : groups.total === 0
              ? h('div', { className: cls('empty') },
                h('p', { className: cls('emptyTitle') }, t('list.empty')),
                h('p', { className: cls('emptyHint') }, t('list.emptyHint')))
              : h(React.Fragment, null, runningSection, recentSection),
      )
    }

    /* ------------------------------------------------------------------ */
    /* Sidebar glyph                                                       */
    /* ------------------------------------------------------------------ */

    /** The sidebar entry glyph: a panel with list rows and a live dot. */
    function RunningSessionsIcon(props) {
      const ctx = props && props.ctx
      const size = props && typeof props.size === 'number' ? props.size : 20
      const sessions = useStore((ctx && ctx.sessions && ctx.sessions.list) || NO_STORE)
      const settings = useStore(settingsStore)
      const running = countRunning(sessions)
      const accent = settings.accent === true && running > 0
      const accentColor = ACCENT_BY_ID[settings.color] || ACCENT_BY_ID.blue
      return h('svg', {
        width: size,
        height: size,
        viewBox: '0 0 20 20',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.6,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': 'true',
        focusable: 'false',
      },
        accent
          ? h('defs', null,
            h('linearGradient', { id: ICON_GRADIENT_ID, x1: '0', y1: '0', x2: '1', y2: '1' },
              h('stop', { offset: '0%', stopColor: accentColor.from }),
              h('stop', { offset: '100%', stopColor: accentColor.to })))
          : null,
        h('rect', { x: 2.75, y: 3.75, width: 14.5, height: 12.5, rx: 3.25 }),
        h('path', { d: 'M6.25 8.25h7.5' }),
        h('path', { d: 'M6.25 11.5h4' }),
        h('circle', { cx: 13.4, cy: 11.5, r: 1.15, fill: 'currentColor', stroke: 'none' }),
        accent
          ? h('circle', {
            cx: 15.7,
            cy: 4.3,
            r: 2.7,
            fill: `url(#${ICON_GRADIENT_ID})`,
            stroke: 'none',
          })
          : null,
      )
    }

    /* ------------------------------------------------------------------ */
    /* Activation                                                          */
    /* ------------------------------------------------------------------ */

    function apply(ctx) {
      /* Dictionaries first: the sidebar resolves `label` lazily through them. */
      ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'dsh-session-actively: dictionaries')
      const t = ctx.locale.bind(NS)

      /* Keep the accent setting in sync across windows of the same profile. */
      ctx.effect(() => {
        const onStorage = (event) => {
          if (event.key !== SETTINGS_KEY) return
          currentSettings = readSettings()
          for (const listener of settingsListeners) listener()
        }
        window.addEventListener('storage', onStorage)
        return () => window.removeEventListener('storage', onStorage)
      }, 'dsh-session-actively: settings')

      /* Decorate the native workspace session rows with the same accent.
       * The row exposes data-row-key="session:<id>"; this is a best-effort
       * visual layer, not a data source, and it is removed on dispose. */
      ctx.effect(() => {
        if (typeof document === 'undefined' || typeof MutationObserver === 'undefined' || !document.body) {
          return () => {}
        }
        const styleId = 'dsh-session-actively-native-accent-style'
        let style = document.getElementById(styleId)
        if (!style) {
          style = document.createElement('style')
          style.id = styleId
          document.head.appendChild(style)
        }
        style.textContent = NATIVE_STYLE

        let timer = 0
        const applyRows = () => {
          const snapshot = ctx.sessions && ctx.sessions.list ? ctx.sessions.list.getSnapshot() : null
          const settings = currentSettings
          const accent = ACCENT_BY_ID[settings.color] || ACCENT_BY_ID.blue
          const rows = document.querySelectorAll('[data-row-key^="session:"]')
          for (const row of rows) {
            const key = row.getAttribute('data-row-key') || ''
            const sessionId = key.slice('session:'.length)
            const summary = snapshot && snapshot.byId ? snapshot.byId[sessionId] : undefined
            const on = settings.accent === true && summary !== undefined && summary.running === true && summary.blank !== true
            if (on) {
              row.classList.add(NATIVE_CLASS)
              row.style.setProperty('--dsa-from', accent.from)
              row.style.setProperty('--dsa-to', accent.to)
            } else if (row.classList.contains(NATIVE_CLASS)) {
              row.classList.remove(NATIVE_CLASS)
              row.style.removeProperty('--dsa-from')
              row.style.removeProperty('--dsa-to')
            }
          }
        }
        const schedule = () => {
          if (timer) return
          timer = setTimeout(() => {
            timer = 0
            applyRows()
          }, 80)
        }
        const observer = new MutationObserver(schedule)
        observer.observe(document.body, { childList: true, subtree: true })
        const listed = ctx.sessions && ctx.sessions.list
        const unsubscribeSessions = listed && typeof listed.subscribe === 'function' ? listed.subscribe(schedule) : () => {}
        const unsubscribeSettings = settingsStore.subscribe(schedule)
        applyRows()
        return () => {
          observer.disconnect()
          unsubscribeSessions()
          unsubscribeSettings()
          if (timer) clearTimeout(timer)
          for (const row of document.querySelectorAll('.' + NATIVE_CLASS)) {
            row.classList.remove(NATIVE_CLASS)
            row.style.removeProperty('--dsa-from')
            row.style.removeProperty('--dsa-to')
          }
          style.remove()
        }
      }, 'dsh-session-actively: native sidebar accent')

      /* The page closes over its own context instead of relying on a ctx prop. */
      const Page = (props) => h(RunningSessionsPage, Object.assign({}, props, { ctx, t }))
      const Icon = (props) => h(RunningSessionsIcon, Object.assign({}, props, { ctx }))

      /* Launcher and target share one id, so the entry's selected state is the
       * layout's real main-panel selection. ctx.slots.inject owns each
       * registration for this plugin's lifetime, so disabling the bundle
       * removes exactly these two entries and the layout then falls back to the
       * Conversation on its own. */
      ctx.slots.inject('main', () => ctx.slots.register({
        name: 'main',
        key: PANEL_ID,
        locale: NS,
      }, Page))

      ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
        name: 'sidebar.panellist',
        id: PANEL_ID,
        order: 40,
        locale: NS,
        label: () => t('panel'),
      }, Icon))
    }

    return { inject, apply }
  },
})
