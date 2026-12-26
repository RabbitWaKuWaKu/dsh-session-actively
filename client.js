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
    /**
     * Session origins that never own a row of their own in the sidebar's session
     * navigation: a delegated child and a side conversation are reached through
     * their parent, so this page must not surface them as separate Sessions.
     */
    const HIDDEN_ORIGINS = new Set(['subagent', 'side'])
    const SEARCH_DEBOUNCE_MS = 220
    /**
     * The Host rejects a search phrase longer than this many UTF-16 code units
     * (and any phrase containing NUL), so the field normalizes what it sends
     * instead of turning a long paste into a failed search.
     */
    const SEARCH_QUERY_MAX = 500
    /** Rows taller than this get a windowed list when virtual scrolling is on. */
    const VIRTUAL_THRESHOLD = 40
    const VIRTUAL_HEIGHT = 320
    const VIRTUAL_ROW = 40
    const RANGE_OPTIONS = ['all', 'today', '3d', '7d', 'custom']
    /**
     * How long an unloaded list may stay pending before the page stops implying
     * "just a moment" and offers a retry. The published Client snapshot carries
     * `ids`, `byId`, `phase` and `projectionsBySession` only, so a failed pull is
     * not observable as such: an over-long pending phase is the public signal.
     */
    const PENDING_GRACE_MS = 10_000
    const SETTINGS_KEY = 'dsh-session-actively:settings:v1'
    /** How long the "what was restored" notice stays, undo button included. */
    const RESET_NOTICE_MS = 6_000
    /** How long the short "your settings are back" note stays after an undo. */
    const RESET_UNDONE_MS = 1_800

    /**
     * Accent hues, one value per colour scheme. The light set stays bright and
     * fairly transparent so it reads clean on a white page; the dark set is one
     * step deeper so it keeps its identity on a dark surface. Saturation stays
     * mid-low on purpose: the brightness carries the accent, not the chroma.
     */
    const ACCENTS = [
      { id: 'blue', light: '#7FB3D5', dark: '#6B9BC4' },
      { id: 'red', light: '#D99A9A', dark: '#C78282' },
      { id: 'green', light: '#9DC88D', dark: '#7DA86E' },
      { id: 'orange', light: '#E0B088', dark: '#D49A6E' },
      { id: 'purple', light: '#B39DDB', dark: '#9A86C7' },
      { id: 'cyan', light: '#7EC8C4', dark: '#6BAFAA' },
    ]
    const ACCENT_BY_ID = Object.fromEntries(ACCENTS.map((accent) => [accent.id, accent]))
    const DEFAULT_SETTINGS = {
      accent: false,
      color: 'blue',
      rainbow: false,
      showPage: true,
      showSidebarRows: true,
      showIcon: true,
      workspaceSpinner: true,
      scope: 'all',
      showTimers: true,
      showCompletion: true,
      showActions: true,
      virtualize: false,
      showArchived: false,
      groupByWorkspace: false,
      groupFilter: [],
      collapsedGroups: [],
      range: 'all',
      rangeFrom: '',
      rangeTo: '',
    }

    /** Resolve one accent for the colour scheme in effect right now. */
    function accentHex(id, mode) {
      const accent = ACCENT_BY_ID[id] || ACCENT_BY_ID[DEFAULT_SETTINGS.color]
      return mode === 'dark' ? accent.dark : accent.light
    }
    /**
     * Marker attributes for the rows another plugin renders. React rewrites
     * `className` on every re-render (selection changes included) but never
     * touches attributes it does not manage, so these survive and the decoration
     * cannot blink off between renders.
     */
    const NATIVE_ATTR = 'data-dsa-accent'
    const NATIVE_RAINBOW_ATTR = 'data-dsa-rainbow'
    const NATIVE_WORKSPACE_ATTR = 'data-dsa-spin'
    const NATIVE_STYLE = `
[data-row-key^="session:"][${NATIVE_ATTR}] { position: relative; }
[data-row-key^="session:"][${NATIVE_ATTR}]::before {
  content: '';
  position: absolute;
  inset: 0;
  border-radius: inherit;
  background: var(--dsa-from, var(--dsw-alias-brand-primary));
  opacity: 0.07;
  pointer-events: none;
  animation: dsh-session-actively-native-fill 3.6s ease-in-out infinite;
}
@keyframes dsh-session-actively-native-fill {
  0%, 100% { opacity: 0.05; }
  50% { opacity: 0.12; }
}
/* The host paints its own hover/selected background on aria-selected="true"
 * rows, and stacking the tint on top of it reads as "dirty". Step aside there
 * instead of darkening the row the reader is pointing at. */
[data-row-key^="session:"][${NATIVE_ATTR}][aria-selected="true"]::before,
[data-row-key^="session:"][${NATIVE_ATTR}]:hover::before {
  animation: none;
  opacity: 0;
}
@media (prefers-reduced-motion: reduce) {
  [data-row-key^="session:"][${NATIVE_ATTR}]::before { animation: none; }
}
@property --dsa-native-angle {
  syntax: '<angle>';
  inherits: false;
  initial-value: 0deg;
}
@keyframes dsh-session-actively-native-rainbow {
  to { --dsa-native-angle: 360deg; }
}
[data-row-key^="session:"][${NATIVE_RAINBOW_ATTR}] { position: relative; }
[data-row-key^="session:"][${NATIVE_RAINBOW_ATTR}]::after {
  content: '';
  position: absolute;
  /* 1px inside the row so the ring never fights the row's own radius. */
  inset: 1px;
  border-radius: 8px;
  padding: 1.5px;
  opacity: 0.8;
  background: conic-gradient(
    from var(--dsa-native-angle),
    #f85452, #f47600, #d8b501, #27bd53, #00b6c5, #2894ff, #bb6aef, #f85452
  );
  -webkit-mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0);
  -webkit-mask-composite: xor;
  mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0);
  mask-composite: exclude;
  pointer-events: none;
  animation: dsh-session-actively-native-rainbow 6s linear infinite;
}
@media (prefers-reduced-motion: reduce) {
  [data-row-key^="session:"][${NATIVE_RAINBOW_ATTR}]::after { animation: none; }
}
/* A workspace that owns a running Session gets a small rainbow spinner right
 * after its name. The name sits in the row's third span (folder, chevron, name),
 * so the ring is appended inside that container and inherits its text flow. */
@keyframes dsh-session-actively-spin {
  to { transform: rotate(360deg); }
}
[data-row-key^="workspace:"][${NATIVE_WORKSPACE_ATTR}] > span:nth-child(3) > span:first-child::after {
  content: '';
  display: inline-block;
  width: 9px;
  height: 9px;
  margin-left: 6px;
  vertical-align: -1px;
  border-radius: 50%;
  background: conic-gradient(
    from 0deg,
    transparent 0 12%,
    #f85452 12%, #f47600 25%, #d8b501 37%, #27bd53 50%,
    #00b6c5 62%, #2894ff 75%, #bb6aef 88%, transparent 100%
  );
  -webkit-mask: radial-gradient(farthest-side, transparent calc(100% - 2px), #000 calc(100% - 2px));
  mask: radial-gradient(farthest-side, transparent calc(100% - 2px), #000 calc(100% - 2px));
  animation: dsh-session-actively-spin 1.1s linear infinite;
  pointer-events: none;
}
@media (prefers-reduced-motion: reduce) {
  [data-row-key^="workspace:"][${NATIVE_WORKSPACE_ATTR}] > span:nth-child(3) > span:first-child::after { animation: none; }
}
`

    const inject = ['slots', 'locale', 'sessions', 'workspaces', 'uiWorkspace']

    const cls = (name) => ROOT_CLASS + '__' + name

    /* ------------------------------------------------------------------ */
    /* Display settings (no Host half; stored per browser)                 */
    /* ------------------------------------------------------------------ */

    /**
     * Resolved colour scheme. The theme owns a `body[data-ds-dark-theme]`
     * attribute, so reading it keeps this plugin out of the theme's own
     * snapshot shape while still following light/dark/system.
     */
    const schemeListeners = new Set()

    function currentScheme() {
      if (typeof document === 'undefined' || !document.body) return 'light'
      return document.body.hasAttribute('data-ds-dark-theme') ? 'dark' : 'light'
    }

    function notifyScheme() {
      for (const listener of schemeListeners) listener()
    }

    /**
     * Read an optional Client service without letting a pending or absent one
     * break a render or a paint pass.
     */
    function optionalService(ctx, name) {
      try {
        return ctx && typeof ctx.get === 'function' ? ctx.get(name) : undefined
      } catch {
        return undefined
      }
    }

    const schemeStore = {
      getSnapshot: currentScheme,
      subscribe: (listener) => {
        schemeListeners.add(listener)
        return () => { schemeListeners.delete(listener) }
      },
    }

    /**
     * Repaint entry owned by the sidebar decorator and called when this page
     * mounts: switching to the page re-renders the sidebar (selection classes
     * change), which wipes the injected classes until something repaints.
     */
    let requestNativeRepaint = () => {}

    function readSettings() {
      try {
        const raw = window.localStorage.getItem(SETTINGS_KEY)
        if (!raw) return { ...DEFAULT_SETTINGS }
        const parsed = JSON.parse(raw)
        if (!parsed || typeof parsed !== 'object') return { ...DEFAULT_SETTINGS }
        /* Older builds kept one sidebar switch per style; fold them into the one
         * location switch, and the latest-only rainbow switch into the scope. */
        const sidebarRows = parsed.nativeRows !== false && parsed.rainbowSidebar !== false
        return {
          accent: parsed.accent === true,
          color: ACCENT_BY_ID[parsed.color] ? parsed.color : DEFAULT_SETTINGS.color,
          rainbow: parsed.rainbow === true,
          showPage: parsed.showPage !== false,
          showSidebarRows: sidebarRows,
          showIcon: parsed.showIcon !== false,
          workspaceSpinner: parsed.workspaceSpinner !== false,
          scope: parsed.scope === 'latest' || parsed.rainbowLatestOnly === true ? 'latest' : 'all',
          showTimers: parsed.showTimers !== false,
          showCompletion: parsed.showCompletion !== false,
          showActions: parsed.showActions !== false,
          virtualize: parsed.virtualize === true,
          showArchived: parsed.showArchived === true,
          groupByWorkspace: parsed.groupByWorkspace === true,
          groupFilter: Array.isArray(parsed.groupFilter)
            ? parsed.groupFilter.filter((value) => typeof value === 'string')
            : [],
          collapsedGroups: Array.isArray(parsed.collapsedGroups)
            ? parsed.collapsedGroups.filter((value) => typeof value === 'string')
            : [],
          range: ['all', 'today', '3d', '7d', 'custom'].includes(parsed.range) ? parsed.range : 'all',
          rangeFrom: typeof parsed.rangeFrom === 'string' ? parsed.rangeFrom : '',
          rangeTo: typeof parsed.rangeTo === 'string' ? parsed.rangeTo : '',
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

    /** Compare two stored values: the two collections are compared by content. */
    function sameSetting(left, right) {
      if (Array.isArray(left) || Array.isArray(right)) {
        return JSON.stringify(left) === JSON.stringify(right)
      }
      return left === right
    }

    /**
     * The label that names one restored setting in the confirmation note.
     * Preferences that describe one thing share a label, so resetting a custom
     * date range says "time range" once instead of three times.
     */
    const RESET_LABELS = {
      accent: 'settings.accent',
      color: 'settings.color',
      rainbow: 'settings.rainbow',
      showPage: 'settings.locationPage',
      showSidebarRows: 'settings.locationSidebar',
      showIcon: 'settings.locationIcon',
      workspaceSpinner: 'settings.locationSpinner',
      scope: 'settings.scope',
      showTimers: 'settings.showTimers',
      showCompletion: 'settings.showCompletion',
      showActions: 'settings.showActions',
      virtualize: 'settings.virtualize',
      showArchived: 'settings.showArchived',
      groupByWorkspace: 'settings.groupByWorkspace',
      groupFilter: 'settings.filters',
      collapsedGroups: 'settings.folds',
      range: 'range.label',
      rangeFrom: 'range.label',
      rangeTo: 'range.label',
    }

    /** Copy one stored value so a snapshot never shares a collection with live state. */
    function cloneSetting(value) {
      return Array.isArray(value) ? [...value] : value
    }

    /** Copy the live settings: a reset hands this back so it can be undone. */
    function snapshotSettings() {
      const snapshot = {}
      for (const key of Object.keys(DEFAULT_SETTINGS)) snapshot[key] = cloneSetting(currentSettings[key])
      return snapshot
    }

    /**
     * Restore every display setting at once. This goes through the same store
     * as a single switch, so one write reaches `localStorage` and every
     * subscriber: the page's panel, the Settings section, the sidebar rows and
     * the sidebar icon all follow without knowing this exists. It returns the
     * keys that actually changed and the values from before the call, so the
     * caller can say what it restored and offer an undo.
     */
    function resetSettings() {
      const before = snapshotSettings()
      const changed = Object.keys(DEFAULT_SETTINGS)
        .filter((key) => !sameSetting(currentSettings[key], DEFAULT_SETTINGS[key]))
      updateSettings({
        ...DEFAULT_SETTINGS,
        /* Copy the two collections so the default object never shares state
         * with the live settings. */
        groupFilter: [...DEFAULT_SETTINGS.groupFilter],
        collapsedGroups: [...DEFAULT_SETTINGS.collapsedGroups],
      })
      return { changed, before }
    }

    /** The values an undo writes back: only the keys the reset touched. */
    function undoneValues(before, changed) {
      const values = {}
      for (const key of changed) values[key] = cloneSetting(before[key])
      return values
    }

    /** One short "what changed" sentence for the notice that follows a reset. */
    function resetNoticeText(t, keys) {
      const seen = new Set()
      const labels = []
      for (const key of keys) {
        const labelKey = RESET_LABELS[key] || key
        if (seen.has(labelKey)) continue
        seen.add(labelKey)
        labels.push(t(labelKey))
      }
      if (labels.length === 0) return t('settings.resetNothing')
      const shown = labels.slice(0, 4)
      const items = shown.join(t('settings.resetJoin'))
      return labels.length <= 4
        ? t('settings.resetToast', { items })
        : t('settings.resetToastMore', { items, count: labels.length - shown.length })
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
      'page.description': '上方是正在运行与待审批的会话；下方是其他会话，按最近活跃排序，可切换为按工作区分组；点击任意一行即可切换。',
      'search.placeholder': '搜索会话标题和内容…',
      'search.clear': '清空搜索',
      'search.results': '搜索结果',
      'search.count': '{count} 个结果',
      'search.searching': '正在搜索…',
      'search.empty': '没有匹配的会话',
      'search.emptyHint': '换个关键词试试，或清空搜索。',
      'search.contentUnavailable': '内容索引不可用，仅按标题匹配',
      'search.queryRejected': '这个关键词被拒绝，换个更短的关键词试试',
      'search.clamped': '关键词过长，只用了前 500 个字符',
      'search.more': '内容命中只列出前 {count} 条，可加长关键词收窄',
      'settings.title': '显示设置',
      'settings.style': '运行中样式',
      'settings.preview': '实时预览',
      'settings.previewTitle': '运行中的会话',
      'settings.accent': '背景呼吸高亮',
      'settings.accentHint': '运行中的会话整行呼吸高亮，标题圆点与侧栏图标同色。',
      'settings.color': '颜色',
      'settings.rainbow': '边框炫彩描边',
      'settings.rainbowHint': '为运行中的会话加一圈流动的多色描边；待审批的会话不显示。',
      'settings.overlap': '两种样式同时开启会叠加显示，视觉上更重。',
      'settings.locations': '显示范围',
      'settings.locationPage': '当前页面会话行',
      'settings.locationSidebar': '侧栏会话行',
      'settings.locationIcon': '侧栏图标',
      'settings.locationSpinner': '工作区名称后转圈',
      'settings.scope': '显示策略',
      'settings.scopeAll': '所有运行中会话',
      'settings.scopeLatest': '仅最近活跃的一个',
      'settings.list': '列表与信息',
      'settings.showTimers': '显示运行 / 等待时长',
      'settings.showCompletion': '标记刚完成 / 失败',
      'settings.showActions': '行内快捷动作',
      'settings.virtualize': '长列表虚拟滚动',
      'settings.showArchived': '显示已归档区',
      'settings.groupByWorkspace': '按工作区分组',
      'settings.listHint': '这些都是可选增强，关掉不影响列表本身。',
      'settings.nav': '会话活跃',
      'settings.sectionTitle': '最近活跃的会话',
      'settings.sectionDesc': '这里和页面里的「显示设置」是同一份偏好：在哪边改都立刻生效，并且都保存在当前浏览器。',
      'settings.sectionNote': '设置只存在当前浏览器（localStorage），不会写进 DSH 配置文件。',
      'settings.reset': '恢复默认',
      'settings.resetHint': '把全部显示设置恢复到初始值；页面里的「显示设置」面板会同步变化。',
      'settings.filters': '工作区筛选',
      'settings.folds': '分组折叠状态',
      'settings.resetConfirmTitle': '恢复默认设置？',
      'settings.resetConfirmBody': '所有显示设置会回到初始值，页面、侧栏会话行和侧栏图标会立刻改变。这个操作不能撤销。',
      'settings.resetCancel': '取消',
      'settings.resetConfirm': '恢复默认',
      'settings.resetToast': '已恢复：{items}',
      'settings.resetToastMore': '已恢复：{items} 等 {count} 项',
      'settings.resetJoin': '、',
      'settings.resetNothing': '显示设置已经是默认值，没有需要恢复的项。',
      'settings.resetUndo': '撤销',
      'settings.resetUndone': '已恢复原来的设置',
      'range.label': '时间范围',
      'range.all': '全部时间',
      'range.today': '今天',
      'range.3d': '近 3 天',
      'range.7d': '近 7 天',
      'range.custom': '自定义…',
      'range.from': '开始日期',
      'range.to': '结束日期',
      'range.clear': '清除筛选',
      'color.blue': '晴空蓝',
      'color.red': '樱珊瑚粉',
      'color.green': '嫩柠绿',
      'color.orange': '柔橙杏',
      'color.purple': '雾薰衣草紫',
      'color.cyan': '蒂芙尼青',
      'list.summary': '{running} 个进行中 · {recent} 个最近活跃',
      'list.summaryWaiting': '{running} 个进行中（{waiting} 待审批） · {recent} 个最近活跃',
      'list.running': '进行中',
      'list.runningWaiting': '{count} 待审批',
      'list.recent': '最近活跃',
      'list.runningEmptyFiltered': '该工作区暂无进行中的会话',
      'list.recentEmptyFiltered': '没有符合条件的历史会话',
      'group.only': '仅看此工作区',
      'group.expand': '展开 {title}',
      'group.collapse': '折叠 {title}',
      'wsFilter.label': '按工作区筛选',
      'wsFilter.allCount': '全部（{count}）',
      'wsFilter.more': '{title} +{rest}',
      'wsFilter.selectAll': '全选',
      'wsFilter.clear': '清空',
      'wsFilter.empty': '还没有工作区',
      'filter.label': '筛选',
      'filter.clearAll': '清除全部',
      'filter.summary': '显示 {shown} / {total}',
      'view.label': '视图',
      'view.time': '按时间',
      'view.workspace': '按工作区',
      'row.more': '更多操作',
      'list.runningCount': '{count} 个',
      'list.recentCount': '{count} 个',
      'list.recentMore': '显示全部 {count} 个',
      'list.recentLess': '收起',
      'list.runningEmpty': '当前没有运行中的会话',
      'list.recentEmpty': '还没有最近活跃的会话',
      'list.pinned': '已置顶',
      'list.empty': '还没有会话记录',
      'list.emptyHint': '开始一个会话后，它会按最近活跃时间出现在这里，无需手动刷新。',
      'list.pending': '正在加载会话列表…',
      'list.pendingHint': '首次连接会话数据时可能需要几秒钟。',
      'list.pendingStalled': '会话列表仍未就绪',
      'list.pendingStalledHint': '与 Host 的连接可能已断开，或首次连接仍在进行。连接恢复后会自动重新拉取，也可以点「重试」。',
      'list.retry': '重试',
      'list.retrying': '正在重试…',
      'list.column.session': '会话',
      'list.column.workspace': '工作区',
      'list.column.status': '状态',
      'list.column.activity': '最近活跃',
      'row.open': '切换到会话：{title}',
      'row.pin': '置顶会话',
      'row.unpin': '取消置顶',
      'row.archive': '归档会话',
      'row.copyId': '复制会话 ID',
      'row.restore': '恢复',
      'status.running': '运行中',
      'status.waiting': '待审批',
      'status.done': '刚完成',
      'status.failed': '失败',
      'span.underMinute': '不到 1 分钟',
      'span.minutes': '{count} 分钟',
      'span.hours': '{count} 小时 {minutes} 分',
      'span.days': '{count} 天',
      'list.archived': '已归档 {count} 个',
      'list.rangeEmpty': '这个时间范围内没有会话',
      'list.recentFiltered': '{range} · {count} 个',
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
      'page.description': 'Running and approval-waiting Sessions sit on top; everything else follows by last activity, optionally grouped by workspace. Click any row to switch.',
      'search.placeholder': 'Search session titles and content…',
      'search.clear': 'Clear search',
      'search.results': 'Search results',
      'search.count': '{count} results',
      'search.searching': 'Searching…',
      'search.empty': 'No matching session',
      'search.emptyHint': 'Try another keyword, or clear the search.',
      'search.contentUnavailable': 'Content index unavailable; matching titles only',
      'search.queryRejected': 'This query was rejected; try a shorter keyword',
      'search.clamped': 'Query is too long; only the first 500 characters are used',
      'search.more': 'Only the first {count} content matches are listed; add keywords to narrow',
      'settings.title': 'Display',
      'settings.style': 'Running style',
      'settings.preview': 'Live preview',
      'settings.previewTitle': 'A running session',
      'settings.accent': 'Breathing row highlight',
      'settings.accentHint': 'A running row glows softly; the title dot and the sidebar icon share its colour.',
      'settings.color': 'Color',
      'settings.rainbow': 'Rainbow border',
      'settings.rainbowHint': 'A slowly turning multi-colour outline on running Sessions; a row waiting for approval stays plain.',
      'settings.overlap': 'Both styles at once stack up and read heavier.',
      'settings.locations': 'Where it shows',
      'settings.locationPage': 'Rows on this page',
      'settings.locationSidebar': 'Sidebar session rows',
      'settings.locationIcon': 'Sidebar icon',
      'settings.locationSpinner': 'Spinner after workspace names',
      'settings.scope': 'How many',
      'settings.scopeAll': 'Every running session',
      'settings.scopeLatest': 'Only the most recently active one',
      'settings.list': 'List and info',
      'settings.showTimers': 'Show running / waiting time',
      'settings.showCompletion': 'Mark finished / failed',
      'settings.showActions': 'Inline row actions',
      'settings.virtualize': 'Virtual scroll long lists',
      'settings.showArchived': 'Show the archived section',
      'settings.groupByWorkspace': 'Group by workspace',
      'settings.listHint': 'All optional; turning one off leaves the list itself untouched.',
      'settings.nav': 'Active sessions',
      'settings.sectionTitle': 'Active sessions',
      'settings.sectionDesc': 'The same preferences as the Display panel on this page: change either place and both apply at once; both save to this browser.',
      'settings.sectionNote': 'Saved in this browser only (localStorage); nothing is written to your DSH configuration.',
      'settings.reset': 'Reset to defaults',
      'settings.resetHint': 'Restore every display setting to its initial value; the Display panel on the page follows at once.',
      'settings.filters': 'Workspace filter',
      'settings.folds': 'Collapsed groups',
      'settings.resetConfirmTitle': 'Reset display settings?',
      'settings.resetConfirmBody': 'Every display setting returns to its initial value; the page, the sidebar rows and the sidebar icon change at once. This cannot be undone.',
      'settings.resetCancel': 'Cancel',
      'settings.resetConfirm': 'Reset',
      'settings.resetToast': 'Restored: {items}',
      'settings.resetToastMore': 'Restored: {items} and {count} more',
      'settings.resetJoin': ', ',
      'settings.resetNothing': 'Every display setting already has its default value.',
      'settings.resetUndo': 'Undo',
      'settings.resetUndone': 'Your earlier settings are back',
      'range.label': 'Time range',
      'range.all': 'All time',
      'range.today': 'Today',
      'range.3d': 'Last 3 days',
      'range.7d': 'Last 7 days',
      'range.custom': 'Custom…',
      'range.from': 'From date',
      'range.to': 'To date',
      'range.clear': 'Clear filter',
      'color.blue': 'Sky blue',
      'color.red': 'Coral pink',
      'color.green': 'Lime green',
      'color.orange': 'Apricot',
      'color.purple': 'Lavender',
      'color.cyan': 'Tiffany teal',
      'list.summary': '{running} in progress · {recent} recent',
      'list.summaryWaiting': '{running} in progress ({waiting} waiting) · {recent} recent',
      'list.running': 'In progress',
      'list.runningWaiting': '{count} waiting',
      'list.recent': 'Recently active',
      'list.runningEmptyFiltered': 'No in-progress Session in this workspace',
      'list.recentEmptyFiltered': 'No session matches these filters',
      'group.only': 'Only this workspace',
      'group.expand': 'Expand {title}',
      'group.collapse': 'Collapse {title}',
      'wsFilter.label': 'Filter by workspace',
      'wsFilter.allCount': 'All ({count})',
      'wsFilter.more': '{title} +{rest}',
      'wsFilter.selectAll': 'Select all',
      'wsFilter.clear': 'Clear',
      'wsFilter.empty': 'No workspace yet',
      'filter.label': 'Filters',
      'filter.clearAll': 'Clear all',
      'filter.summary': 'Showing {shown} / {total}',
      'view.label': 'View',
      'view.time': 'By time',
      'view.workspace': 'By workspace',
      'row.more': 'More actions',
      'list.runningCount': '{count}',
      'list.recentCount': '{count}',
      'list.recentMore': 'Show all {count}',
      'list.recentLess': 'Show less',
      'list.runningEmpty': 'No session is running right now',
      'list.recentEmpty': 'No other session yet',
      'list.pinned': 'Pinned',
      'list.empty': 'No sessions yet',
      'list.emptyHint': 'Once you start a session it appears here, newest activity first; nothing to refresh by hand.',
      'list.pending': 'Loading sessions…',
      'list.pendingHint': 'The first connection to session data can take a few seconds.',
      'list.pendingStalled': 'Sessions are still not loaded',
      'list.pendingStalledHint': 'The connection to the Host may be down, or the first connection is still in progress. It reloads on its own once the connection returns, or press Retry.',
      'list.retry': 'Retry',
      'list.retrying': 'Retrying…',
      'list.column.session': 'Session',
      'list.column.workspace': 'Workspace',
      'list.column.status': 'Status',
      'list.column.activity': 'Last active',
      'row.open': 'Switch to session: {title}',
      'row.pin': 'Pin session',
      'row.unpin': 'Unpin session',
      'row.archive': 'Archive session',
      'row.copyId': 'Copy session id',
      'row.restore': 'Restore',
      'status.running': 'Running',
      'status.waiting': 'Needs approval',
      'status.done': 'Just finished',
      'status.failed': 'Failed',
      'span.underMinute': 'under a minute',
      'span.minutes': '{count} min',
      'span.hours': '{count} h {minutes} min',
      'span.days': '{count} d',
      'list.archived': '{count} archived',
      'list.rangeEmpty': 'No session in this time range',
      'list.recentFiltered': '{range} · {count}',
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

    /*
     * The mark reacts to the row, not just to itself: the sidebar renders it
     * inside the row's own button, so a hover on that button reaches the icon
     * before the pointer is exactly on it. The selected row is the shell's own
     * state, passed in as `active`, and gets a small scale plus a soft violet
     * glow instead of a second colour. This sheet is injected on activation
     * (not with the page) because the sidebar entry can be on screen while the
     * page is not.
     */
    const BUBBLE_STYLE = `
.${cls('bubble')} {
  transition: transform 160ms ease;
  transform-origin: 50% 50%;
}
button:hover .${cls('bubble')},
[role='button']:hover .${cls('bubble')},
a:hover .${cls('bubble')},
.${cls('bubble')}:hover {
  transform: scale(1.1);
}
.${cls('bubblePicked')} {
  transform: scale(1.06);
}
@media (prefers-reduced-motion: reduce) {
  .${cls('bubble')} { transition: none; }
  button:hover .${cls('bubble')},
  [role='button']:hover .${cls('bubble')},
  a:hover .${cls('bubble')},
  .${cls('bubble')}:hover,
  .${cls('bubblePicked')} { transform: none; }
}
`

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
  /* The theme collapses bg-layer-1/2/3 to the same white in light mode, so the
   * group band, tag and guide carry their own values here. Dark overrides below. */
  --dsa-band-line: #eef2f7;
  --dsa-title: #1f2937;
  --dsa-group-title: #374151;
  --dsa-muted: #6b7280;
  --dsa-folder: #e8a33d;
  --dsa-chat: #a78bfa;
}
body[data-ds-dark-theme] .${ROOT_CLASS} {
  --dsa-band-line: #2c2e36;
  --dsa-title: #f3f4f6;
  --dsa-group-title: #e5e7eb;
  --dsa-muted: #9ca3af;
  --dsa-folder: #f0b860;
  --dsa-chat: #b9a6ff;
}
.${ROOT_CLASS} *,
.${ROOT_CLASS} *::before,
.${ROOT_CLASS} *::after { box-sizing: border-box; }
.${cls('header')} { display: flex; flex-direction: column; gap: 6px; }
.${cls('heading')} { display: flex; flex-wrap: wrap; align-items: baseline; gap: 10px; }
.${cls('title')} { margin: 0; font-size: 20px; line-height: 28px; font-weight: 600; color: var(--dsw-alias-label-primary); }
.${cls('count')} { font-size: 12px; color: var(--dsw-alias-label-tertiary); }
.${cls('waitingCount')} { color: var(--dsw-alias-state-warn-primary); }
/* The description follows the panel edge instead of a fixed character measure,
 * so it stays on one line when there is room and breaks where the pane ends. */
.${cls('hint')} {
  margin: 0;
  font-size: 12.5px;
  color: var(--dsw-alias-label-secondary);
  text-wrap: pretty;
}
.${cls('toolbar')} { display: flex; flex-wrap: wrap; align-items: flex-start; gap: 10px; }
.${cls('searchBox')} { position: relative; display: flex; align-items: center; flex: 1 1 260px; max-width: 460px; min-width: 200px; }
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
.${cls('settings')} { position: relative; flex: 0 0 auto; }
.${cls('settingsSummary')} {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  cursor: pointer;
  padding: 7px 4px;
  color: var(--dsw-alias-label-secondary);
  font-size: 12.5px;
  user-select: none;
}
.${cls('gear')} { flex: 0 0 auto; opacity: 0.75; }
/* Overlay, not an inline expansion: opening the panel must not move the lists
 * below the toolbar by even one row. */
.${cls('settingsBody')} {
  position: absolute;
  right: 0;
  top: calc(100% + 6px);
  z-index: 40;
  width: 320px;
  max-width: calc(100vw - 32px);
  max-height: min(70vh, 640px);
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-top: 0;
  padding: 10px 12px;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: var(--dsw-radius-lg);
  background: var(--dsw-alias-bg-overlay);
  box-shadow: 0 10px 28px rgb(0 0 0 / 14%), 0 1px 2px rgb(0 0 0 / 6%);
}
.${cls('toggle')} { display: inline-flex; align-items: center; gap: 7px; font-size: 12.5px; color: var(--dsw-alias-label-primary); }
.${cls('toggle')} input { accent-color: var(--dsw-alias-brand-primary); }
.${cls('settingsHint')} { margin: 0; max-width: 48ch; font-size: 11.5px; color: var(--dsw-alias-label-tertiary); }
/* The Settings section renders the same form in the settings panel's own flow
 * instead of the page's overlay. It keeps a separate root so the page layout
 * (full-height flex, 28/32 padding, own scroll) never leaks into the pane. */
.${cls('sectionPage')} { display: flex; flex-direction: column; gap: 16px; max-width: 760px; }
.${cls('sectionPage')}, .${cls('sectionPage')} * { box-sizing: border-box; }
.${cls('sectionHead')} { display: flex; flex-direction: column; gap: 6px; }
.${cls('sectionTitle')} {
  margin: 0;
  font-size: 15px;
  line-height: 22px;
  font-weight: 600;
  color: var(--dsw-alias-label-primary);
}
.${cls('sectionDesc')} {
  margin: 0;
  font-size: 12.5px;
  line-height: 1.6;
  color: var(--dsw-alias-label-secondary);
  text-wrap: pretty;
}
.${cls('sectionCard')} {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 14px 16px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: var(--dsw-radius-lg);
  background: var(--dsw-alias-bg-layer-1);
}
.${cls('sectionNote')} { margin: 0; font-size: 11.5px; color: var(--dsw-alias-label-tertiary); }
/* Reset row at the foot of the form: one secondary action on the right, its
 * consequence spelled out on the left. Both surfaces render this row, so the
 * panel and the Settings page ask for the reset in the same way. */
.${cls('resetRow')} {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding-top: 10px;
  border-top: 1px solid var(--dsw-alias-border-l1);
}
.${cls('resetHint')} {
  margin: 0;
  flex: 1 1 140px;
  max-width: 46ch;
  font-size: 11px;
  color: var(--dsw-alias-label-tertiary);
  text-wrap: pretty;
}
.${cls('resetButton')} {
  flex: 0 0 auto;
  padding: 5px 11px;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: var(--dsw-radius-md);
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  font: inherit;
  font-size: 12px;
  line-height: 18px;
  cursor: pointer;
}
.${cls('resetButton')}:hover {
  background: var(--dsw-alias-interactive-bg-hover);
  color: var(--dsw-alias-label-primary);
}
.${cls('resetButton')}:focus-visible,
.${cls('resetCancel')}:focus-visible,
.${cls('resetGo')}:focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-brand-primary));
  outline-offset: 1px;
}
/* The confirmation is a viewport overlay, not an inline expansion: it must be
 * readable even when the panel is scrolled or the settings pane is narrow. */
.${cls('resetBackdrop')} {
  position: fixed;
  inset: 0;
  z-index: 120;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  background: rgb(0 0 0 / 32%);
}
.${cls('resetCard')} {
  display: flex;
  flex-direction: column;
  gap: 8px;
  width: min(360px, calc(100vw - 48px));
  padding: 16px 18px;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: var(--dsw-radius-lg);
  background: var(--dsw-alias-bg-overlay);
  box-shadow: 0 18px 48px rgb(0 0 0 / 24%), 0 2px 6px rgb(0 0 0 / 8%);
}
.${cls('resetTitle')} { margin: 0; font-size: 13px; font-weight: 600; color: var(--dsw-alias-label-primary); }
.${cls('resetBody')} {
  margin: 0;
  font-size: 12px;
  line-height: 1.6;
  color: var(--dsw-alias-label-secondary);
  text-wrap: pretty;
}
.${cls('resetActions')} { display: flex; justify-content: flex-end; gap: 8px; margin-top: 6px; }
.${cls('resetCancel')},
.${cls('resetGo')} {
  padding: 6px 14px;
  border-radius: var(--dsw-radius-md);
  font: inherit;
  font-size: 12px;
  line-height: 18px;
  cursor: pointer;
}
.${cls('resetCancel')} {
  border: 1px solid var(--dsw-alias-border-l2);
  background: transparent;
  color: var(--dsw-alias-label-secondary);
}
.${cls('resetCancel')}:hover { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); }
.${cls('resetGo')} {
  border: 0;
  background: var(--dsw-alias-brand-primary);
  color: #fff;
}
.${cls('resetGo')}:hover { filter: brightness(1.08); }
/* Short-lived confirmation of what was restored. It sits where the
 * confirmation dialog sits — the middle of the viewport — because the eye is
 * already there when the reset is approved, and a notice pinned to a bottom
 * edge is easy to miss behind the composer. */
.${cls('resetToast')} {
  position: fixed;
  top: 50%;
  left: 50%;
  z-index: 900;
  display: flex;
  align-items: center;
  gap: 10px;
  max-width: min(520px, calc(100vw - 48px));
  padding: 9px 9px 9px 16px;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 999px;
  background: var(--dsw-alias-bg-overlay);
  box-shadow: 0 18px 48px rgb(0 0 0 / 22%), 0 2px 6px rgb(0 0 0 / 8%);
  color: var(--dsw-alias-label-primary);
  font-size: 12px;
  line-height: 18px;
  transform: translate(-50%, -50%);
}
.${cls('resetToastText')} { min-width: 0; flex: 1 1 auto; text-align: left; }
.${cls('resetUndo')} {
  flex: 0 0 auto;
  padding: 3px 11px;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 999px;
  background: transparent;
  color: var(--dsw-alias-brand-primary);
  font: inherit;
  font-size: 12px;
  line-height: 18px;
  cursor: pointer;
}
.${cls('resetUndo')}:hover { background: var(--dsw-alias-interactive-bg-hover); }
.${cls('resetUndo')}:focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-brand-primary));
  outline-offset: 1px;
}
.${cls('group')} { display: flex; flex-direction: column; gap: 6px; }
.${cls('groupTitle')} {
  margin: 2px 0 0;
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.06em;
  color: var(--dsw-alias-label-tertiary);
}
.${cls('indent')} {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding-left: 10px;
  border-left: 1px solid var(--dsw-alias-border-l1);
}
.${cls('colorName')} { font-size: 11.5px; color: var(--dsw-alias-label-tertiary); }
.${cls('overlapNote')} { color: var(--dsw-alias-state-warn-primary, var(--dsw-alias-label-secondary)); }
.${cls('preview')} {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: var(--dsw-radius-md);
  background: var(--dsw-alias-bg-layer-1);
}
.${cls('previewHead')} { font-size: 11px; color: var(--dsw-alias-label-tertiary); }
.${cls('previewRow')} {
  position: relative;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 7px 9px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 8px;
  background: var(--dsw-alias-bg-layer-2, var(--dsw-alias-bg-layer-1));
  overflow: hidden;
}
.${cls('previewTitle')} { font-size: 12.5px; color: var(--dsw-alias-label-primary); }
.${cls('previewRow')} > .${cls('pill')} { margin-left: auto; }
.${cls('swatches')} { display: flex; flex-wrap: wrap; gap: 6px; }
.${cls('swatch')} {
  width: 18px;
  height: 18px;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: var(--swatch-color);
  box-shadow: inset 0 0 0 1px color-mix(in oklab, #000 12%, transparent);
  cursor: pointer;
}
.${cls('swatch')}:disabled { opacity: 0.35; cursor: default; }
.${cls('swatchOn')} {
  box-shadow:
    inset 0 0 0 1px color-mix(in oklab, #000 12%, transparent),
    0 0 0 1.5px var(--dsw-alias-bg-layer-1),
    0 0 0 2.5px var(--dsw-alias-label-primary);
}
.${cls('section')} { display: flex; flex-direction: column; gap: 8px; }
.${cls('sectionHead')} { display: flex; flex-wrap: wrap; align-items: baseline; gap: 8px; }
.${cls('sectionExtra')} { margin-left: auto; align-self: center; }
.${cls('sectionTools')} {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  padding: 6px 0 8px;
}
.${cls('viewSwitch')} {
  display: inline-flex;
  padding: 2px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 999px;
  background: var(--dsw-alias-bg-layer-2);
}
.${cls('viewBtn')} {
  padding: 3px 10px;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  font: inherit;
  font-size: 11.5px;
  cursor: pointer;
}
.${cls('viewBtnOn')} {
  background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-label-primary);
  font-weight: 500;
  box-shadow: 0 1px 2px rgb(0 0 0 / 8%);
}
.${cls('moreTop')} { margin-left: auto; }
/* Workspace filter: a popover, never a native select. */
.${cls('wsFilter')} { position: relative; flex: 0 0 auto; }
.${cls('wsFilterSummary')} {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 6px 10px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: var(--dsw-radius-md);
  background: var(--dsw-alias-bg-layer-1);
  font-size: 12px;
  color: var(--dsw-alias-label-secondary);
  cursor: pointer;
  user-select: none;
  list-style: none;
}
.${cls('wsFilterSummary')}::-webkit-details-marker { display: none; }
.${cls('wsFilterLabel')} { color: var(--dsw-alias-label-tertiary); }
.${cls('wsFilterValue')} { color: var(--dsw-alias-label-primary); font-weight: 500; }
.${cls('wsFilterOn')} .${cls('wsFilterSummary')} {
  border-color: var(--dsw-alias-brand-primary);
  background: color-mix(in oklab, var(--dsw-alias-brand-primary) 8%, transparent);
}
.${cls('wsFilterBody')} {
  position: absolute;
  right: 0;
  top: calc(100% + 6px);
  z-index: 40;
  width: 240px;
  max-height: min(50vh, 360px);
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 8px;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: var(--dsw-radius-lg);
  background: var(--dsw-alias-bg-overlay);
  box-shadow: 0 10px 28px rgb(0 0 0 / 14%);
}
.${cls('wsOption')} {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 5px 6px;
  border-radius: 6px;
  font-size: 12px;
  cursor: pointer;
}
.${cls('wsOption')}:hover { background: var(--dsw-alias-interactive-bg-hover); }
.${cls('wsOption')} input { accent-color: var(--dsw-alias-brand-primary); }
.${cls('wsOptionName')} { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.${cls('wsOptionCount')} { color: var(--dsw-alias-label-tertiary); font-variant-numeric: tabular-nums; }
.${cls('wsFilterFoot')} {
  display: flex;
  gap: 6px;
  padding-top: 6px;
  margin-top: 4px;
  border-top: 1px solid var(--dsw-alias-border-l1);
}
.${cls('wsFilterBtn')} {
  padding: 2px 8px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 6px;
  background: transparent;
  color: var(--dsw-alias-brand-primary);
  font: inherit;
  font-size: 11.5px;
  cursor: pointer;
}
.${cls('wsFilterBtn')}:hover { background: var(--dsw-alias-interactive-bg-hover); }
.${cls('filterBar')} { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.${cls('filterLabel')} { font-size: 11.5px; color: var(--dsw-alias-label-tertiary); }
.${cls('filterChip')} {
  padding: 2px 8px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 999px;
  background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-label-secondary);
  font: inherit;
  font-size: 11.5px;
  cursor: pointer;
}
.${cls('filterChip')}:hover { color: var(--dsw-alias-label-primary); }
.${cls('filterClearAll')} {
  padding: 2px 4px;
  border: 0;
  background: transparent;
  color: var(--dsw-alias-brand-primary);
  font: inherit;
  font-size: 11.5px;
  cursor: pointer;
}
.${cls('filterClearAll')}:hover { text-decoration: underline; }
.${cls('filterSummary')} {
  margin-left: auto;
  font-size: 11.5px;
  color: var(--dsw-alias-label-tertiary);
  font-variant-numeric: tabular-nums;
}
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
  /* Fixed tracks after the title so the running and recent tables share one
   * column grid and their headers line up vertically. */
  grid-template-columns: minmax(0, 1fr) 200px 96px 116px;
  align-items: center;
  gap: 12px;
  width: 100%;
  padding: 10px 16px;
}
.${cls('rowRecent')} { grid-template-columns: minmax(0, 1fr) 200px 96px 116px; }
.${cls('rowHeader')} {
  border-bottom: 1px solid var(--dsw-alias-border-l1);
  background: var(--dsw-alias-bg-layer-2);
  color: var(--dsw-alias-label-tertiary);
  font-size: 11.5px;
  letter-spacing: 0.02em;
}
.${cls('rows')} { display: flex; flex-direction: column; margin: 0; padding: 0; list-style: none; }
.${cls('item')} { position: relative; }
.${cls('item')} + .${cls('item')} { border-top: 1px solid var(--dsw-alias-border-l1); }
/* One ⋯ trigger per row, outside the row button, so a click never doubles as
 * "open this session". The activity cell keeps room for it, so nothing overlaps. */
.${cls('rowMore')} {
  position: absolute;
  top: 50%;
  right: 6px;
  transform: translateY(-50%);
  z-index: 3;
  width: 22px;
  height: 22px;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--dsw-alias-label-tertiary);
  font: inherit;
  font-size: 14px;
  line-height: 1;
  cursor: pointer;
  opacity: 0;
  transition: opacity 120ms ease;
}
.${cls('item')}:hover .${cls('rowMore')},
.${cls('item')}:focus-within .${cls('rowMore')},
.${cls('rowMore')}.${cls('rowMoreOpen')} { opacity: 1; }
.${cls('rowMore')}:hover { color: var(--dsw-alias-label-primary); background: var(--dsw-alias-interactive-bg-hover); }
.${cls('cellActivity')} { padding-right: 24px; }
.${cls('rowMenu')} {
  position: absolute;
  right: 6px;
  top: calc(50% + 14px);
  z-index: 6;
  display: flex;
  flex-direction: column;
  min-width: 132px;
  padding: 4px;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: var(--dsw-radius-md);
  background: var(--dsw-alias-bg-overlay);
  box-shadow: 0 8px 24px rgb(0 0 0 / 12%);
}
.${cls('rowMenuItem')} {
  padding: 6px 10px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--dsw-alias-label-primary);
  font: inherit;
  font-size: 12px;
  text-align: left;
  cursor: pointer;
}
.${cls('rowMenuItem')}:hover { background: var(--dsw-alias-interactive-bg-hover); }
@media (hover: none) {
  .${cls('rowMore')} { opacity: 1; }
}
.${cls('chip')} {
  flex: 0 0 auto;
  padding: 0 6px;
  border-radius: 999px;
  font-size: 10.5px;
  line-height: 16px;
  border: 1px solid var(--dsw-alias-border-l2);
  color: var(--dsw-alias-label-secondary);
}
.${cls('chipDone')} { color: var(--dsw-alias-state-success-primary, #15803d); }
.${cls('chipFailed')} { color: var(--dsw-alias-state-warn-primary); }
.${cls('vport')} { overflow-y: auto; }
.${cls('vspacer')} { position: relative; }
.${cls('rowsVirtual')} { position: absolute; top: 0; left: 0; right: 0; }
.${cls('rowsVirtual')} .${cls('item')} { height: 40px; overflow: hidden; }
.${cls('rowsVirtual')} .${cls('rowButton')} { height: 100%; }
.${cls('groupRow')} {
  display: flex;
  align-items: center;
  gap: 6px;
  min-height: 34px;
  padding: 0 12px 0 16px;
  background: transparent;
  border-bottom: 1px solid var(--dsa-band-line);
}
.${cls('groupToggle')} {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex: 0 0 auto;
  padding: 4px 6px 4px 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--dsa-group-title);
  font: inherit;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
}
.${cls('groupToggle')}:hover { background: var(--dsw-alias-interactive-bg-hover); }
.${cls('groupCaret')} {
  width: 12px;
  flex: 0 0 auto;
  text-align: center;
  font-size: 10px;
  color: var(--dsa-muted);
}
.${cls('groupName')} { font-weight: 600; }
.${cls('groupCount')} {
  padding: 0;
  background: none;
  font-size: 11.5px;
  font-weight: 500;
  color: var(--dsa-muted);
  font-variant-numeric: tabular-nums;
}
.${cls('groupIcon')} { flex: 0 0 auto; color: var(--dsa-folder); }
/* A collapsed group keeps the same height and rule, so it never looks broken. */
.${cls('groupCollapsed')} { background: transparent; }
.${cls('groupOnly')} {
  margin-left: auto;
  padding: 2px 8px;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: var(--dsw-alias-brand-primary);
  font: inherit;
  font-size: 11px;
  cursor: pointer;
  opacity: 0;
  transition: opacity 120ms ease;
}
.${cls('groupRow')}:hover .${cls('groupOnly')},
.${cls('groupRow')}:focus-within .${cls('groupOnly')} { opacity: 1; }
.${cls('archived')} { border-top: 1px solid var(--dsw-alias-border-l1); padding-top: 8px; }
.${cls('archivedSummary')} { cursor: pointer; font-size: 12px; color: var(--dsw-alias-label-secondary); user-select: none; }
.${cls('archivedList')} { margin: 6px 0 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 4px; }
.${cls('archivedRow')} { display: flex; align-items: center; gap: 8px; font-size: 12px; color: var(--dsw-alias-label-secondary); }
.${cls('archivedTitle')} { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.${cls('archivedTime')} { flex: 0 0 auto; color: var(--dsw-alias-label-tertiary); font-variant-numeric: tabular-nums; }
.${cls('archivedRestore')} {
  flex: 0 0 auto;
  padding: 2px 8px;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: var(--dsw-radius-sm, 6px);
  background: transparent;
  color: var(--dsw-alias-brand-primary);
  font: inherit;
  font-size: 11px;
  cursor: pointer;
}
/* Time filter: chips beside the section it filters, not a native select in the
 * toolbar. It sits in the section header, so it can never cover the table head. */
.${cls('rangeChips')} { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.${cls('rangeChip')} {
  padding: 3px 10px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 999px;
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  font: inherit;
  font-size: 11.5px;
  line-height: 18px;
  cursor: pointer;
}
.${cls('rangeChip')}:hover { color: var(--dsw-alias-label-primary); background: var(--dsw-alias-interactive-bg-hover); }
.${cls('rangeChip')}:focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-brand-primary));
  outline-offset: 1px;
}
.${cls('rangeChipOn')} {
  border-color: var(--dsw-alias-label-secondary);
  background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-label-primary);
  font-weight: 500;
}

.${cls('rangeDates')} { display: inline-flex; align-items: center; gap: 4px; }
.${cls('rangeDate')} {
  padding: 4px 6px;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: var(--dsw-radius-md);
  background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-label-primary);
  font: inherit;
  font-size: 11.5px;
}
.${cls('rangeDash')} { color: var(--dsw-alias-label-tertiary); }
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
/* A signal dot beside the title and a breathing fill behind the row: the dot
 * keeps the full colour and pulses by opacity, so the hue stays the one the
 * reader picked. */
.${cls('signal')} {
  flex: 0 0 auto;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--accent-from);
  box-shadow: 0 0 0 3px color-mix(in oklab, var(--accent-from) 16%, transparent);
}
.${cls('signal')}.${cls('breathing')} {
  animation: dsh-session-actively-breathe 3.6s ease-in-out infinite;
}
/* Waiting on the human: the dot stops breathing and turns into a ring. */
.${cls('signal')}.${cls('signalWaiting')} {
  background: transparent;
  box-shadow:
    inset 0 0 0 1.5px var(--accent-from),
    0 0 0 3px color-mix(in oklab, var(--accent-from) 12%, transparent);
}
@keyframes dsh-session-actively-breathe {
  0%, 100% { opacity: 0.55; }
  50% { opacity: 0.9; }
}
@media (prefers-reduced-motion: reduce) {
  .${cls('signal')}.${cls('breathing')} { animation: none; }
}
/* The running row is carried by a tinted fill that breathes, not by a rail:
 * the overlay sits above the row background and below every child, so the text
 * keeps its contrast and the hover state still reads through it. */
.${cls('rowButton')}.${cls('isAccented')}::before,
.${cls('previewRow')}.${cls('isAccented')}::before {
  content: '';
  position: absolute;
  inset: 0;
  border-radius: inherit;
  background: var(--accent-from);
  opacity: 0.07;
  pointer-events: none;
  animation: dsh-session-actively-fill-breathe 3.6s ease-in-out infinite;
}
@keyframes dsh-session-actively-fill-breathe {
  0%, 100% { opacity: 0.05; }
  50% { opacity: 0.13; }
}
/* Hover already paints a background here; the tint would only mud it. */
.${cls('rowButton')}.${cls('isAccented')}:hover::before {
  animation: none;
  opacity: 0;
}
@media (prefers-reduced-motion: reduce) {
  .${cls('rowButton')}.${cls('isAccented')}::before { animation: none; }
}
.${cls('rowButton')}:hover { background-color: var(--dsw-alias-interactive-bg-hover); }
.${cls('rowButton')}:active { background-color: var(--dsw-alias-interactive-bg-active); }
.${cls('rowButton')}:focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-brand-primary));
  outline-offset: -2px;
}
.${cls('cell')} { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.${cls('cellMain')} { display: flex; flex-direction: column; gap: 2px; }
/* No overflow clipping on the title line itself: the signal dot's halo lives
 * there, so each text child clips on its own instead. */
.${cls('cellMain')} > * { min-width: 0; }
.${cls('cellTitleLine')} { display: flex; align-items: center; gap: 6px; min-width: 0; }
.${cls('cellTitleText')} {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 13.5px;
  font-weight: 500;
  color: var(--dsa-title);
}
.${cls('pin')} { flex: 0 0 auto; color: var(--dsw-alias-label-tertiary); }
.${cls('chatIcon')} { flex: 0 0 auto; color: var(--dsa-chat); }
.${cls('snippet')} { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 11.5px; line-height: 16px; color: var(--dsw-alias-label-tertiary); }
.${cls('cellWorkspace')} { display: flex; align-items: center; }
.${cls('cellWorkspace')}, .${cls('cellActivity')} { color: var(--dsw-alias-label-secondary); }
.${cls('wsName')} {
  display: inline-block;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  padding: 0;
  color: var(--dsa-muted);
  font-size: 12px;
  font-weight: 400;
  line-height: 16px;
}
/* Grouped children step in one level, with a hairline guide as the parent link. */
.${cls('cellIndent')} {
  padding-left: 20px;
}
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
  border-color: var(--dsw-alias-border-l2);
  background: var(--dsw-alias-bg-layer-2);
  color: var(--dsw-alias-label-secondary);
}
.${cls('dot')} { width: 6px; height: 6px; border-radius: 50%; background: currentColor; }
/* The row already carries one coloured dot; the pill speaks in type only. */
.${cls('pill')}.${cls('isAccented')} .${cls('dot')} { display: none; }
/* A blocked row is the one place this page raises its voice, and only in type. */
.${cls('pill')}.${cls('isWaiting')},
.${cls('pill')}.${cls('isAccented')}.${cls('isWaiting')} {
  border-color: color-mix(in oklab, var(--dsw-alias-state-warn-primary) 45%, var(--dsw-alias-border-l2));
  background: var(--dsw-alias-bg-layer-2);
  color: var(--dsw-alias-state-warn-primary);
}
/* Opt-in rainbow outline: a thin conic sweep over the accent palette, drawn as
 * an overlay so enabling it never changes row or pill metrics. */
@property --dsa-angle {
  syntax: '<angle>';
  inherits: false;
  initial-value: 0deg;
}
@keyframes dsh-session-actively-rainbow {
  to { --dsa-angle: 360deg; }
}
.${cls('rainbowRing')}::after {
  content: '';
  position: absolute;
  background: conic-gradient(
    from var(--dsa-angle),
    #f85452, #f47600, #d8b501, #27bd53, #00b6c5, #2894ff, #bb6aef, #f85452
  );
  -webkit-mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0);
  -webkit-mask-composite: xor;
  mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0);
  mask-composite: exclude;
  pointer-events: none;
  animation: dsh-session-actively-rainbow 6s linear infinite;
}
.${cls('rowButton')}.${cls('rainbowRing')}::after { inset: 1px; border-radius: 9px; padding: 1.5px; opacity: 0.85; }
.${cls('previewRow')}.${cls('rainbowRing')} { position: relative; }
.${cls('previewRow')}.${cls('rainbowRing')}::after { inset: 1px; border-radius: 7px; padding: 1.5px; opacity: 0.85; }
.${cls('pill')}.${cls('rainbowRing')} { position: relative; }
.${cls('pill')}.${cls('rainbowRing')}::after { inset: 0; border-radius: 999px; padding: 1.2px; opacity: 0.85; }
@media (prefers-reduced-motion: reduce) {
  .${cls('rainbowRing')}::after { animation: none; }
}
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
.${cls('notice')} {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 14px 16px;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: var(--dsw-radius-lg);
  background: var(--dsw-alias-bg-layer-1);
}
.${cls('noticeText')} { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.${cls('noticeTitle')} { margin: 0; font-size: 13px; font-weight: 600; color: var(--dsw-alias-label-primary); }
.${cls('noticeHint')} { margin: 0; max-width: 64ch; font-size: 12px; color: var(--dsw-alias-label-tertiary); }
.${cls('retry')} {
  flex: 0 0 auto;
  padding: 4px 10px;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: var(--dsw-radius-md);
  background: transparent;
  color: var(--dsw-alias-brand-primary);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}
.${cls('retry')}:hover { background: var(--dsw-alias-interactive-bg-hover); }
.${cls('retry')}:disabled { opacity: 0.5; cursor: default; }
.${cls('retry')}:focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-brand-primary));
  outline-offset: 1px;
}
@media (max-width: 720px) {
  .${ROOT_CLASS} { padding: 20px 16px 24px; }
  .${cls('row')} { grid-template-columns: minmax(0, 1fr) 88px 96px; }
  .${cls('rowRecent')} { grid-template-columns: minmax(0, 1fr) 88px 96px; }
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

    /**
     * Reduce a typed phrase to what the Host search accepts: no NUL, trimmed,
     * and at most its 500-code-unit ceiling. Title matching uses the same text,
     * so both halves of one search agree.
     */
    function normalizeQuery(input) {
      const text = String(input === null || input === undefined ? '' : input).replace(/\0/g, '').trim()
      const clamped = text.length > SEARCH_QUERY_MAX
      return { text: clamped ? text.slice(0, SEARCH_QUERY_MAX) : text, clamped }
    }

    /** Compact "how long" wording for a running or waiting Session. */
    function formatSpan(t, milliseconds) {
      if (typeof milliseconds !== 'number' || !Number.isFinite(milliseconds) || milliseconds < 0) return ''
      const minutes = Math.floor(milliseconds / 60_000)
      if (minutes < 1) return t('span.underMinute')
      if (minutes < 60) return t('span.minutes', { count: minutes })
      const hours = Math.floor(minutes / 60)
      if (hours < 24) return t('span.hours', { count: hours, minutes: minutes % 60 })
      return t('span.days', { count: Math.floor(hours / 24) })
    }

    /** Chip label for a range: a short date pair for custom, a word otherwise. */
    function rangeLabelOf(t, range, from, to) {
      if (range === 'custom' && from && to) {
        return from.slice(5).replace('-', '/') + ' – ' + to.slice(5).replace('-', '/')
      }
      return t('range.' + range)
    }

    /**
     * Lower bound (and optional upper bound) for the "recent" list. A custom
     * range uses local calendar days, so `today` means the reader's today.
     */
    function rangeWindow(range, from, to, now) {
      const dayStart = (value) => {
        const date = new Date(value)
        date.setHours(0, 0, 0, 0)
        return date.getTime()
      }
      const dayEnd = (value) => {
        const date = new Date(value)
        date.setHours(23, 59, 59, 999)
        return date.getTime()
      }
      if (range === 'today') return { since: dayStart(now), until: undefined }
      if (range === '3d') return { since: now - 3 * 86_400_000, until: undefined }
      if (range === '7d') return { since: now - 7 * 86_400_000, until: undefined }
      if (range === 'custom') {
        const since = from ? dayStart(`${from}T00:00:00`) : undefined
        const until = to ? dayEnd(`${to}T00:00:00`) : undefined
        return { since: Number.isFinite(since) ? since : undefined, until: Number.isFinite(until) ? until : undefined }
      }
      return { since: undefined, until: undefined }
    }

    /** Group rows by their workspace title, keeping the incoming order inside. */
    function groupRowsByWorkspace(rows, keyOf) {
      const groups = new Map()
      for (const row of rows) {
        const key = keyOf(row)
        if (!groups.has(key)) groups.set(key, [])
        groups.get(key).push(row)
      }
      return [...groups.entries()].map(([title, items]) => ({ title, items }))
    }

    /**
     * Windowed list: only the rows around the viewport exist in the DOM, with a
     * spacer standing in for the rest. Rows use the fixed height set in the
     * stylesheet, which is why the "recent" rows keep one line there.
     */
    function VirtualRows(props) {
      const { items, render, height, rowHeight } = props
      const [top, setTop] = useState(0)
      const total = items.length * rowHeight
      const start = Math.max(0, Math.floor(top / rowHeight) - 4)
      const end = Math.min(items.length, Math.ceil((top + height) / rowHeight) + 4)
      return h('div', {
        className: cls('vport'),
        style: { maxHeight: height + 'px' },
        onScroll: (event) => setTop(event.currentTarget.scrollTop),
      },
        h('div', { className: cls('vspacer'), style: { height: total + 'px' } },
          h('ul', {
            className: cls('rows') + ' ' + cls('rowsVirtual'),
            style: { transform: 'translateY(' + (start * rowHeight) + 'px)' },
          },
            items.slice(start, end).map((summary) => h(React.Fragment, { key: summary.id }, render(summary))))))
    }

    /** How many visible Sessions are running right now. */
    function countRunning(sessions, archived) {
      if (!sessions || !sessions.byId) return 0
      let count = 0
      for (const id of sessions.ids || []) {
        const summary = sessions.byId[id]
        if (!summary || summary.running !== true || summary.blank === true) continue
        if (HIDDEN_ORIGINS.has(summary.origin)) continue
        /* An archived Session is off the sidebar, so it must not light the icon. */
        if (archived && archived.has(summary.id)) continue
        count += 1
      }
      return count
    }

    /**
     * Workspaces that own at least one running Session. The Client workspace
     * list names the id `workspaceId` (the workspace registry's own `id` never
     * reaches the browser), so read that and fall back for other shapes.
     */
    function runningWorkspaceIds(workspaces, sessions) {
      const ids = new Set()
      if (!workspaces || !Array.isArray(workspaces.items) || !sessions || !sessions.byId) return ids
      for (const workspace of workspaces.items) {
        if (!workspace || !Array.isArray(workspace.sessionIds)) continue
        for (const sessionId of workspace.sessionIds) {
          const summary = sessions.byId[sessionId]
          if (!summary || summary.running !== true || summary.blank === true) continue
          const id = workspace.workspaceId !== undefined ? workspace.workspaceId : workspace.id
          if (id !== undefined) ids.add(String(id))
          break
        }
      }
      return ids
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

    /** Pin glyph marking a Session pinned in the sidebar's own pin set. */
    function PinIcon() {
      return h('svg', {
        className: cls('pin'),
        width: 11,
        height: 11,
        viewBox: '0 0 16 16',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.5,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': 'true',
        focusable: 'false',
      },
        h('path', { d: 'M8 1.9a4.1 4.1 0 0 1 4.1 4.1c0 2.7-4.1 8.1-4.1 8.1S3.9 8.7 3.9 6A4.1 4.1 0 0 1 8 1.9z' }),
        h('circle', { cx: 8, cy: 6, r: 1.35 }),
      )
    }

    /** Small gear for the Display trigger: it is a preference, not a filter. */
    function GearIcon() {
      return h('svg', {
        className: cls('gear'),
        width: 13,
        height: 13,
        viewBox: '0 0 16 16',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.4,
        strokeLinecap: 'round',
        'aria-hidden': 'true',
        focusable: 'false',
      },
        h('circle', { cx: 8, cy: 8, r: 2.4 }),
        h('path', { d: 'M8 1.7v1.7M8 12.6v1.7M1.7 8h1.7M12.6 8h1.7M3.5 3.5l1.2 1.2M11.3 11.3l1.2 1.2M12.5 3.5l-1.2 1.2M4.7 11.3l-1.2 1.2' }))
    }

    /** Folder glyph for a workspace group band. */
    function FolderIcon() {
      return h('svg', {
        className: cls('groupIcon'),
        width: 12,
        height: 12,
        viewBox: '0 0 16 16',
        fill: 'currentColor',
        stroke: 'none',
        'aria-hidden': 'true',
        focusable: 'false',
      },
        h('path', { d: 'M1.7 3.9a1.1 1.1 0 0 1 1.1-1.1h2.9l1.4 1.6h6.1a1.1 1.1 0 0 1 1.1 1.1v7.1a1.1 1.1 0 0 1-1.1 1.1H2.8a1.1 1.1 0 0 1-1.1-1.1z' }))
    }

    /** Quiet speech bubble marking a Session row, so it never looks like a group. */
    function ChatIcon() {
      return h('svg', {
        className: cls('chatIcon'),
        width: 12,
        height: 12,
        viewBox: '0 0 16 16',
        fill: 'currentColor',
        stroke: 'none',
        'aria-hidden': 'true',
        focusable: 'false',
      },
        h('rect', { x: 2, y: 3.3, width: 12, height: 7.9, rx: 3.9 }),
        h('path', { d: 'M5.3 10.4v2.9l3.1-2.9z' }))
    }

    /* ------------------------------------------------------------------ */
    /* Display settings form                                               */
    /* ------------------------------------------------------------------ */

    /**
     * The display settings themselves: one component, rendered both by the
     * page's floating panel and by the Settings section, so the two surfaces
     * cannot drift apart. Only the surrounding layout differs; every value
     * goes through the one settings store, so a change in either place reaches
     * the page, the sidebar rows and the sidebar icon immediately.
     */
    function DisplaySettingsForm(props) {
      const t = props.t
      const settings = props.settings
      const scheme = props.scheme
      /* Both surfaces can be mounted at once (the Settings panel is an overlay
       * above the page), and native radio groups are document-wide: a shared
       * name would let one surface clear the other's choice. */
      const scopeName = props.scopeName || 'dsa-scope'

      const [confirming, setConfirming] = useState(false)
      /* { text, undo }: `undo` holds the values the reset replaced, or null. */
      const [notice, setNotice] = useState(null)
      const noticeTimer = useRef(0)

      /* A notice is a courtesy, not a surface: drop its timer with the form. */
      useEffect(() => () => {
        if (noticeTimer.current) clearTimeout(noticeTimer.current)
      }, [])

      /** Show one notice for a while; a newer notice always wins. */
      const showNotice = (next, ms) => {
        setNotice(next)
        if (noticeTimer.current) clearTimeout(noticeTimer.current)
        noticeTimer.current = setTimeout(() => {
          noticeTimer.current = 0
          setNotice(null)
        }, ms)
      }

      /* Escape dismisses the confirmation exactly like pressing Cancel. The
       * listener runs in the capture phase and stops the event, so the page's
       * own Escape handlers (panel, filters, row menu) stay closed instead of
       * collapsing three surfaces for one key press. */
      useEffect(() => {
        if (!confirming || typeof window === 'undefined') return undefined
        const onKeyDown = (event) => {
          if (event.key !== 'Escape') return
          event.preventDefault()
          event.stopPropagation()
          setConfirming(false)
        }
        /* Window capture runs before the shell's own dialog handlers, so one
         * Escape closes the confirmation and leaves the settings panel open. */
        window.addEventListener('keydown', onKeyDown, true)
        return () => window.removeEventListener('keydown', onKeyDown, true)
      }, [confirming])

      /* The reset goes through the shared store; this only reports what it did. */
      const resetNow = () => {
        const { changed, before } = resetSettings()
        setConfirming(false)
        /* Nothing changed means nothing to undo, so the notice stays a report. */
        const undo = changed.length > 0 ? undoneValues(before, changed) : null
        showNotice({ text: resetNoticeText(t, changed), undo }, RESET_NOTICE_MS)
      }

      /**
       * Put back exactly the values the reset replaced. Writing through the same
       * store means both surfaces recover together, and the undo is itself
       * just another settings change.
       */
      const undoReset = () => {
        if (!notice || !notice.undo) return
        updateSettings(notice.undo)
        showNotice({ text: t('settings.resetUndone'), undo: null }, RESET_UNDONE_MS)
      }

      /* Live preview: these switches are pure decoration, so show the result
       * instead of explaining it. */
      const previewRow = h('div', {
        className: cls('previewRow')
          + (settings.accent === true ? ' ' + cls('isAccented') : '')
          + (settings.rainbow === true ? ' ' + cls('rainbowRing') : ''),
        style: settings.accent === true ? { '--accent-from': accentHex(settings.color, scheme) } : undefined,
      },
        settings.accent === true
          ? h('span', { className: cls('signal') + ' ' + cls('breathing'), 'aria-hidden': 'true' })
          : null,
        h('span', { className: cls('previewTitle') }, t('settings.previewTitle')),
        h('span', {
          className: cls('pill') + (settings.accent === true || settings.rainbow === true ? ' ' + cls('isAccented') : ''),
        }, t('status.running')))

      return h(React.Fragment, null,
        h('div', { className: cls('preview') },
          h('span', { className: cls('previewHead') }, t('settings.preview')),
          previewRow),

        h('div', { className: cls('group') },
          h('h3', { className: cls('groupTitle') }, t('settings.style')),
          h('label', { className: cls('toggle') },
            h('input', {
              type: 'checkbox',
              checked: settings.accent === true,
              onChange: (event) => updateSettings({ accent: event.target.checked }),
            }),
            h('span', null, t('settings.accent'))),
          h('div', { className: cls('indent') },
            h('div', { className: cls('swatches'), role: 'group', 'aria-label': t('settings.color') },
              ACCENTS.map((accent) => h('button', {
                key: accent.id,
                type: 'button',
                className: cls('swatch') + (settings.color === accent.id ? ' ' + cls('swatchOn') : ''),
                style: { '--swatch-color': accentHex(accent.id, scheme) },
                title: t('color.' + accent.id),
                'aria-label': t('color.' + accent.id),
                'aria-pressed': settings.color === accent.id,
                disabled: settings.accent !== true,
                onClick: () => updateSettings({ color: accent.id }),
              })),
            h('span', { className: cls('colorName') }, t('color.' + settings.color)))),
          h('p', { className: cls('settingsHint') }, t('settings.accentHint')),
          h('label', { className: cls('toggle') },
            h('input', {
              type: 'checkbox',
              checked: settings.rainbow === true,
              onChange: (event) => updateSettings({ rainbow: event.target.checked }),
            }),
            h('span', null, t('settings.rainbow'))),
          h('p', { className: cls('settingsHint') }, t('settings.rainbowHint')),
          settings.accent === true && settings.rainbow === true
            ? h('p', { className: cls('settingsHint') + ' ' + cls('overlapNote') }, t('settings.overlap'))
            : null),

        h('div', { className: cls('group') },
          h('h3', { className: cls('groupTitle') }, t('settings.locations')),
          h('label', { className: cls('toggle') },
            h('input', {
              type: 'checkbox',
              checked: settings.showPage !== false,
              onChange: (event) => updateSettings({ showPage: event.target.checked }),
            }),
            h('span', null, t('settings.locationPage'))),
          h('label', { className: cls('toggle') },
            h('input', {
              type: 'checkbox',
              checked: settings.showSidebarRows !== false,
              onChange: (event) => updateSettings({ showSidebarRows: event.target.checked }),
            }),
            h('span', null, t('settings.locationSidebar'))),
          h('label', { className: cls('toggle') },
            h('input', {
              type: 'checkbox',
              checked: settings.showIcon !== false,
              onChange: (event) => updateSettings({ showIcon: event.target.checked }),
            }),
            h('span', null, t('settings.locationIcon'))),
          h('label', { className: cls('toggle') },
            h('input', {
              type: 'checkbox',
              checked: settings.workspaceSpinner !== false,
              onChange: (event) => updateSettings({ workspaceSpinner: event.target.checked }),
            }),
            h('span', null, t('settings.locationSpinner')))),

        h('div', { className: cls('group') },
          h('h3', { className: cls('groupTitle') }, t('settings.scope')),
          h('label', { className: cls('toggle') },
            h('input', {
              type: 'radio',
              name: scopeName,
              checked: settings.scope !== 'latest',
              onChange: () => updateSettings({ scope: 'all' }),
            }),
            h('span', null, t('settings.scopeAll'))),
          h('label', { className: cls('toggle') },
            h('input', {
              type: 'radio',
              name: scopeName,
              checked: settings.scope === 'latest',
              onChange: () => updateSettings({ scope: 'latest' }),
            }),
            h('span', null, t('settings.scopeLatest')))),

        h('div', { className: cls('group') },
          h('h3', { className: cls('groupTitle') }, t('settings.list')),
          h('label', { className: cls('toggle') },
            h('input', {
              type: 'checkbox',
              checked: settings.showTimers !== false,
              onChange: (event) => updateSettings({ showTimers: event.target.checked }),
            }),
            h('span', null, t('settings.showTimers'))),
          h('label', { className: cls('toggle') },
            h('input', {
              type: 'checkbox',
              checked: settings.showCompletion !== false,
              onChange: (event) => updateSettings({ showCompletion: event.target.checked }),
            }),
            h('span', null, t('settings.showCompletion'))),
          h('label', { className: cls('toggle') },
            h('input', {
              type: 'checkbox',
              checked: settings.showActions !== false,
              onChange: (event) => updateSettings({ showActions: event.target.checked }),
            }),
            h('span', null, t('settings.showActions'))),
          h('label', { className: cls('toggle') },
            h('input', {
              type: 'checkbox',
              checked: settings.virtualize === true,
              onChange: (event) => updateSettings({ virtualize: event.target.checked }),
            }),
            h('span', null, t('settings.virtualize'))),
          h('label', { className: cls('toggle') },
            h('input', {
              type: 'checkbox',
              checked: settings.showArchived === true,
              onChange: (event) => updateSettings({ showArchived: event.target.checked }),
            }),
            h('span', null, t('settings.showArchived'))),
          h('label', { className: cls('toggle') },
            h('input', {
              type: 'checkbox',
              checked: settings.groupByWorkspace === true,
              onChange: (event) => updateSettings({ groupByWorkspace: event.target.checked }),
            }),
            h('span', null, t('settings.groupByWorkspace'))),
          h('p', { className: cls('settingsHint') }, t('settings.listHint'))),

        /* One reset row on both surfaces: the trigger says what it does, and
         * the confirmation states the consequence before anything changes. */
        h('div', { className: cls('resetRow') },
          h('p', { className: cls('resetHint') }, t('settings.resetHint')),
          h('button', {
            type: 'button',
            className: cls('resetButton'),
            onClick: () => setConfirming(true),
          }, t('settings.reset'))),

        confirming
          ? h('div', {
            className: cls('resetBackdrop'),
            /* A press on the backdrop cancels; a press inside the card must not. */
            onClick: (event) => {
              if (event.currentTarget === event.target) setConfirming(false)
            },
          },
            h('div', {
              className: cls('resetCard'),
              role: 'dialog',
              'aria-modal': 'true',
              'aria-label': t('settings.resetConfirmTitle'),
            },
              h('p', { className: cls('resetTitle') }, t('settings.resetConfirmTitle')),
              h('p', { className: cls('resetBody') }, t('settings.resetConfirmBody')),
              h('div', { className: cls('resetActions') },
                h('button', {
                  type: 'button',
                  className: cls('resetCancel'),
                  autoFocus: true,
                  onClick: () => setConfirming(false),
                }, t('settings.resetCancel')),
                h('button', {
                  type: 'button',
                  className: cls('resetGo'),
                  onClick: resetNow,
                }, t('settings.resetConfirm')))))
          : null,

        notice
          ? h('div', { className: cls('resetToast') },
            h('span', {
              className: cls('resetToastText'),
              role: 'status',
              'aria-live': 'polite',
            }, notice.text),
            /* Offered only when the reset changed something worth putting back. */
            notice.undo
              ? h('button', {
                type: 'button',
                className: cls('resetUndo'),
                onClick: undoReset,
              }, t('settings.resetUndo'))
              : null)
          : null)
    }

    /* ------------------------------------------------------------------ */
    /* Page                                                                */
    /* ------------------------------------------------------------------ */

    function RunningSessionsPage(props) {
      const { ctx, t } = props
      const sessions = useStore((ctx.sessions && ctx.sessions.list) || NO_STORE)
      const workspaces = useStore((ctx.workspaces && ctx.workspaces.list) || NO_STORE)
      const settings = useStore(settingsStore)
      /* Pending interactions live on the `uiSession` service as a Map of
       * sessionId → the interaction blocking that session. Approval is the only
       * kind this page surfaces; the service is optional, so a deployment
       * without it simply shows no badge. */
      const approvalStore = useMemo(() => {
        const uiSession = optionalService(ctx, 'uiSession')
        return uiSession && uiSession.pendingInteractions ? uiSession.pendingInteractions : NO_STORE
      }, [ctx])
      const pendingInteractions = useStore(approvalStore)
      const awaitingApproval = useMemo(() => {
        const waiting = new Set()
        if (pendingInteractions && typeof pendingInteractions.forEach === 'function') {
          for (const [sessionId, interaction] of pendingInteractions) {
            if (interaction && interaction.kind === 'approval') waiting.add(sessionId)
          }
        }
        return waiting
      }, [pendingInteractions])
      /* Completion state (just finished / failed) lives on an optional service;
       * without it the rows simply carry no chip. */
      const statusService = useMemo(() => {
        const direct = optionalService(ctx, 'uiSession.sessionStatus')
        if (direct) return direct
        const ui = optionalService(ctx, 'uiSession')
        return ui && ui.sessionStatus ? ui.sessionStatus : undefined
      }, [ctx])
      const statusStore = useMemo(() => (statusService
        && typeof statusService.getSnapshot === 'function'
        && typeof statusService.subscribe === 'function'
        ? {
          getSnapshot: () => {
            try {
              return statusService.getSnapshot()
            } catch {
              return null
            }
          },
          subscribe: (notify) => {
            const off = statusService.subscribe(notify)
            return typeof off === 'function' ? off : () => {}
          },
        }
        : NO_STORE), [statusService])
      const sessionStatus = useStore(statusStore)
      const now = useNow(TICK_MS)
      const [showAllRecent, setShowAllRecent] = useState(false)
      const [query, setQuery] = useState('')
      const [debouncedQuery, setDebouncedQuery] = useState('')
      const [contentHits, setContentHits] = useState({})
      const [searching, setSearching] = useState(false)
      const [searchIssue, setSearchIssue] = useState(null)
      const [moreHits, setMoreHits] = useState(false)
      const [retrying, setRetrying] = useState(false)
      const [stalled, setStalled] = useState(false)
      const [settingsOpen, setSettingsOpen] = useState(false)
      const searchRef = useRef(null)
      const settingsRef = useRef(null)
      const [wsOpen, setWsOpen] = useState(false)
      const wsRef = useRef(null)
      /* One row menu at a time; it is a sibling of the row button, never inside. */
      const [openMenu, setOpenMenu] = useState(null)

      const scheme = useStore(schemeStore)
      const accentColor = accentHex(settings.color, scheme)

      /* Running first; everything else by last activity, newest first.
       * Draft (blank) rows and archived Sessions stay out: they are not part of
       * "recently active" in the sidebar's own navigation either, and neither is
       * a subagent child or a side conversation (they belong to their parent). */
      const groups = useMemo(() => {
        if (!sessions) return { running: [], others: [], all: [], recentTotal: 0, total: 0, pinned: new Set() }
        const archived = new Set(
          workspaces && Array.isArray(workspaces.archivedSessionIds) ? workspaces.archivedSessionIds : [],
        )
        /* The pin set is registry-global and most recently pinned first; the
         * sidebar's own list keeps pinned Sessions on top, so this page does too. */
        const pinned = new Set(
          workspaces && Array.isArray(workspaces.pinnedSessionIds) ? workspaces.pinnedSessionIds : [],
        )
        const all = []
        for (const id of sessions.ids || []) {
          const summary = sessions.byId ? sessions.byId[id] : undefined
          if (!summary || summary.blank === true || archived.has(summary.id)) continue
          if (HIDDEN_ORIGINS.has(summary.origin)) continue
          all.push(summary)
        }
        const rank = (summary) => (pinned.has(summary.id) ? 1 : 0)
        all.sort((left, right) => (rank(right) - rank(left)) || ((right.updatedAt || 0) - (left.updatedAt || 0)))
        const running = all.filter((summary) => summary.running === true)
        const others = all.filter((summary) => summary.running !== true)
        return {
          running,
          others,
          all,
          recentTotal: others.length,
          total: all.length,
          pinned,
        }
      }, [sessions, workspaces])

      /* The "recent" list honours the chosen time range; running rows never hide. */
      const recentFiltered = useMemo(() => {
        const { since, until } = rangeWindow(settings.range, settings.rangeFrom, settings.rangeTo, now)
        if (since === undefined && until === undefined) return groups.others
        return groups.others.filter((summary) => {
          const at = typeof summary.updatedAt === 'number' ? summary.updatedAt : 0
          if (since !== undefined && at < since) return false
          if (until !== undefined && at > until) return false
          return true
        })
      }, [groups.others, settings.range, settings.rangeFrom, settings.rangeTo, now])

      /* Only visible rows count: a pending approval on a hidden Session (a
       * subagent child, an archived one) must not inflate the page summary. */
      let waitingCount = 0
      for (const summary of groups.all) {
        if (awaitingApproval.has(summary.id)) waitingCount += 1
      }

      /* The ring can be scoped to the one running Session with the latest
       * activity instead of every running row; `updatedAt` is that ordering. */
      const latestRunningId = useMemo(() => {
        let latest
        for (const summary of groups.running) {
          /* A blocked row never wears the ring, so it must not hold the slot. */
          if (awaitingApproval.has(summary.id)) continue
          if (!latest || (summary.updatedAt || 0) > (latest.updatedAt || 0)) latest = summary
        }
        return latest ? latest.id : undefined
      }, [groups.running, awaitingApproval])

      /* The snapshot carries no "started at", so the page records the first time
       * it saw a Session running (or waiting) and reports the elapsed span. */
      const spans = useRef({ running: new Map(), waiting: new Map() })
      useEffect(() => {
        const running = spans.current.running
        const waiting = spans.current.waiting
        const seen = new Set()
        for (const summary of groups.all) {
          seen.add(summary.id)
          if (summary.running === true) {
            if (!running.has(summary.id)) running.set(summary.id, now)
          } else {
            running.delete(summary.id)
          }
          if (awaitingApproval.has(summary.id)) {
            if (!waiting.has(summary.id)) waiting.set(summary.id, now)
          } else {
            waiting.delete(summary.id)
          }
        }
        for (const id of [...running.keys()]) if (!seen.has(id)) running.delete(id)
        for (const id of [...waiting.keys()]) if (!seen.has(id)) waiting.delete(id)
      }, [groups.all, awaitingApproval, now])

      /* Archived Sessions are off the sidebar; restoring one brings it back. */
      const archivedRows = useMemo(() => {
        if (settings.showArchived !== true) return []
        const ids = workspaces && Array.isArray(workspaces.archivedSessionIds) ? workspaces.archivedSessionIds : []
        const rows = []
        for (const id of ids) {
          const summary = sessions && sessions.byId ? sessions.byId[id] : undefined
          if (summary) rows.push(summary)
        }
        rows.sort((left, right) => (right.updatedAt || 0) - (left.updatedAt || 0))
        return rows
      }, [settings.showArchived, workspaces, sessions])

      const ownedBy = useMemo(() => indexWorkspaces(workspaces), [workspaces])

      /* Opening a Session is the app's own navigation: select + reveal it. */
      const openSession = useCallback((sessionId) => {
        if (!ctx.uiWorkspace || typeof ctx.uiWorkspace.openSession !== 'function') return
        const navigation = ctx.uiWorkspace.openSession(sessionId)
        if (navigation && typeof navigation.catch === 'function') {
          navigation.catch((error) => {
            console.error('[dsh-session-actively] open session failed', error)
          })
        }
      }, [ctx])

      /* Row actions: all of them are the public Client faces of the app itself. */
      const settleCall = (label, run) => {
        const report = (error) => {
          if (error) console.error('[dsh-session-actively] ' + label + ' failed', error)
        }
        try {
          Promise.resolve(run()).then(() => report(undefined), report)
        } catch (error) {
          report(error)
        }
      }
      const togglePin = useCallback((summary) => {
        const face = ctx.workspaces
        const pinned = groups.pinned.has(summary.id)
        const call = face && (pinned ? face.unpinSession : face.pinSession)
        if (typeof call !== 'function') return
        settleCall('pin toggle', () => call.call(face, summary.id))
      }, [ctx, groups.pinned])
      const archiveSession = useCallback((summary) => {
        const face = ctx.uiWorkspace
        if (!face || typeof face.archiveSession !== 'function') return
        settleCall('archive', () => face.archiveSession(summary.id))
      }, [ctx])
      const restoreSession = useCallback((summary) => {
        const face = ctx.uiWorkspace
        if (!face || typeof face.unarchiveSession !== 'function') return
        settleCall('unarchive', () => face.unarchiveSession(summary.id))
      }, [ctx])
      const copySessionId = useCallback((summary) => {
        const clipboard = typeof navigator !== 'undefined' ? navigator.clipboard : undefined
        if (!clipboard || typeof clipboard.writeText !== 'function') return
        settleCall('copy id', () => clipboard.writeText(summary.id))
      }, [])

      const pending = !sessions || sessions.phase === 'pending'
      const canRetry = !!ctx.sessions && typeof ctx.sessions.refresh === 'function'
      const retryLoad = useCallback(() => {
        const face = ctx.sessions
        if (!face || typeof face.refresh !== 'function') return
        const settle = (error) => {
          if (error) console.error('[dsh-session-actively] refresh sessions failed', error)
          setRetrying(false)
        }
        setRetrying(true)
        try {
          Promise.resolve(face.refresh()).then(() => settle(undefined), settle)
        } catch (error) {
          settle(error)
        }
      }, [ctx])

      /* A pending list that stays pending is the only failure signal the
       * published snapshot offers, so offer a way out instead of promising
       * "a few seconds" forever. A later arrival clears the stall. */
      useEffect(() => {
        if (!pending) {
          setStalled(false)
          return undefined
        }
        if (stalled) return undefined
        const timer = setTimeout(() => setStalled(true), PENDING_GRACE_MS)
        return () => clearTimeout(timer)
      }, [pending, stalled])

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

      /* Workspace filter and grouping share one key: the workspace title. */
      const workspaceOptions = useMemo(() => {
        const counts = new Map()
        for (const summary of groups.all) {
          const title = workspaceOf(summary)
          counts.set(title, (counts.get(title) || 0) + 1)
        }
        return [...counts.entries()]
          .map(([title, count]) => ({ title, count }))
          .sort((left, right) => left.title.localeCompare(right.title))
      }, [groups.all, ownedBy])
      const filterTitles = settings.groupFilter
      /* Choosing every workspace is the same as choosing none. */
      const allChosen = workspaceOptions.length > 0 && filterTitles.length === workspaceOptions.length
      const groupFilterOn = filterTitles.length > 0 && !allChosen
      const matchesFilter = (summary) => !groupFilterOn || filterTitles.includes(workspaceOf(summary))
      const scopedRecent = useMemo(
        () => (groupFilterOn ? recentFiltered.filter(matchesFilter) : recentFiltered),
        [recentFiltered, groupFilterOn, filterTitles, ownedBy],
      )
      const scopedRunning = useMemo(
        () => (groupFilterOn ? groups.running.filter(matchesFilter) : groups.running),
        [groups.running, groupFilterOn, filterTitles, ownedBy],
      )
      const recentRows = showAllRecent ? scopedRecent : scopedRecent.slice(0, RECENT_LIMIT)
      const filterActive = groupFilterOn || settings.range !== 'all'

      const toggleWorkspace = useCallback((title) => {
        const next = filterTitles.includes(title)
          ? filterTitles.filter((value) => value !== title)
          : [...filterTitles, title]
        /* Choosing every workspace is the same as choosing none. */
        updateSettings({ groupFilter: next.length === workspaceOptions.length ? [] : next })
      }, [filterTitles, workspaceOptions.length])
      const onlyWorkspace = useCallback((title) => {
        updateSettings({ groupFilter: [title], groupByWorkspace: true })
      }, [])
      const toggleGroup = useCallback((title) => {
        updateSettings({
          collapsedGroups: settings.collapsedGroups.includes(title)
            ? settings.collapsedGroups.filter((value) => value !== title)
            : [...settings.collapsedGroups, title],
        })
      }, [settings.collapsedGroups])

      /* Search: debounce the field, then ask the Host index for content hits. */
      useEffect(() => {
        const timer = setTimeout(() => setDebouncedQuery(query.trim()), SEARCH_DEBOUNCE_MS)
        return () => clearTimeout(timer)
      }, [query])

      useEffect(() => {
        const { text: q } = normalizeQuery(debouncedQuery)
        if (!q) {
          setContentHits({})
          setSearchIssue(null)
          setMoreHits(false)
          setSearching(false)
          return undefined
        }
        if (typeof ctx.sessions.search !== 'function') {
          setContentHits({})
          setSearchIssue('unavailable')
          setMoreHits(false)
          setSearching(false)
          return undefined
        }
        const controller = new AbortController()
        let live = true
        setSearching(true)
        setSearchIssue(null)
        let request
        try {
          request = ctx.sessions.search(q, controller.signal)
        } catch (error) {
          console.error('[dsh-session-actively] session search failed', error)
          setSearchIssue('unavailable')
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
            setMoreHits(result.value !== undefined && result.value.hasMore === true)
          } else {
            const code = result && result.error ? String(result.error.code || '') : ''
            /* A superseded query is expected; only real failures change the copy. */
            if (code === 'gateway/cancelled') return
            setContentHits({})
            setMoreHits(false)
            setSearchIssue(code === 'gateway/bad-request' ? 'rejected' : 'unavailable')
          }
        }).catch(() => {
          if (live) {
            setContentHits({})
            setMoreHits(false)
            setSearchIssue('unavailable')
          }
        }).finally(() => {
          if (live) setSearching(false)
        })
        return () => { live = false; controller.abort() }
      }, [debouncedQuery, ctx])

      const searchMode = query.trim() !== ''
      const normalizedQuery = normalizeQuery(debouncedQuery)
      /* The Host exposes its own hit ceiling; fall back to the documented 20. */
      const searchLimit = ctx.sessions && typeof ctx.sessions.searchResultLimit === 'number'
        ? ctx.sessions.searchResultLimit
        : 20
      const searchRows = useMemo(() => {
        const q = normalizeQuery(debouncedQuery).text.toLowerCase()
        if (!q) return []
        const rows = []
        for (const summary of groups.all) {
          const titleMatch = (summary.displayTitle || summary.id).toLowerCase().includes(q)
          const snippet = contentHits[summary.id]
          if (!titleMatch && snippet === undefined) continue
          rows.push({ summary, snippet: snippet || '' })
        }
        const rank = (summary) => (groups.pinned.has(summary.id) ? 1 : 0)
        rows.sort((left, right) => (rank(right.summary) - rank(left.summary))
          || ((right.summary.updatedAt || 0) - (left.summary.updatedAt || 0)))
        return rows
      }, [debouncedQuery, groups.all, groups.pinned, contentHits])

      /* `/` focuses the search field unless the user is already typing. */
      useEffect(() => {
        const onKeyDown = (event) => {
          if (event.key !== '/' || event.metaKey || event.ctrlKey || event.altKey) return
          const target = event.target
          const tag = target && target.tagName
          if (tag === 'INPUT' || tag === 'TEXTAREA' || (target && target.isContentEditable)) return
          /* Only when this page is really on screen: an inactive main panel may
           * stay mounted, and stealing focus from the conversation would look
           * like the key did nothing at all. */
          const input = searchRef.current
          if (!input || input.offsetParent === null) return
          event.preventDefault()
          input.focus()
        }
        window.addEventListener('keydown', onKeyDown)
        return () => window.removeEventListener('keydown', onKeyDown)
      }, [])

      /* The settings panel floats above the toolbar, so a stray press outside it
       * (or Escape) has to close it rather than leave it covering the list. */
      useEffect(() => {
        if (!settingsOpen || typeof document === 'undefined') return undefined
        const onPointerDown = (event) => {
          const panel = settingsRef.current
          if (panel && event.target instanceof Node && panel.contains(event.target)) return
          setSettingsOpen(false)
        }
        const onKeyDown = (event) => {
          if (event.key === 'Escape') setSettingsOpen(false)
        }
        document.addEventListener('pointerdown', onPointerDown)
        document.addEventListener('keydown', onKeyDown)
        return () => {
          document.removeEventListener('pointerdown', onPointerDown)
          document.removeEventListener('keydown', onKeyDown)
        }
      }, [settingsOpen])

      /* The workspace filter is a popover too: outside click and Escape close it. */
      useEffect(() => {
        if (!wsOpen || typeof document === 'undefined') return undefined
        const onPointerDown = (event) => {
          const panel = wsRef.current
          if (panel && event.target instanceof Node && panel.contains(event.target)) return
          setWsOpen(false)
        }
        const onKeyDown = (event) => {
          if (event.key === 'Escape') setWsOpen(false)
        }
        document.addEventListener('pointerdown', onPointerDown)
        document.addEventListener('keydown', onKeyDown)
        return () => {
          document.removeEventListener('pointerdown', onPointerDown)
          document.removeEventListener('keydown', onKeyDown)
        }
      }, [wsOpen])

      /* A row menu closes on an outside press or Escape; its own trigger toggles. */
      useEffect(() => {
        if (openMenu === null || typeof document === 'undefined') return undefined
        const onPointerDown = (event) => {
          const target = event.target
          if (!(target instanceof Element)) return
          if (target.closest('.' + cls('rowMenu')) || target.closest('.' + cls('rowMore'))) return
          setOpenMenu(null)
        }
        const onKeyDown = (event) => {
          if (event.key === 'Escape') setOpenMenu(null)
        }
        document.addEventListener('pointerdown', onPointerDown)
        document.addEventListener('keydown', onKeyDown)
        return () => {
          document.removeEventListener('pointerdown', onPointerDown)
          document.removeEventListener('keydown', onKeyDown)
        }
      }, [openMenu])

      /* Entering this page re-renders the sidebar (the selected row changes),
       * which drops every injected class; ask for a repaint right away instead
       * of waiting for the next session push. */
      useEffect(() => {
        requestNativeRepaint()
      }, [])

      const clearSearch = useCallback(() => {
        setQuery('')
        setDebouncedQuery('')
        setContentHits({})
        setSearchIssue(null)
        setMoreHits(false)
        setSearching(false)
        if (searchRef.current) searchRef.current.focus()
      }, [])

      const onQueryChange = useCallback((value) => {
        setQuery(value)
        if (!value.trim()) {
          setContentHits({})
          setSearchIssue(null)
          setMoreHits(false)
          setSearching(false)
        } else if (value.trim() !== debouncedQuery) {
          setContentHits({})
          setMoreHits(false)
          setSearching(true)
        }
      }, [debouncedQuery])

      const renderRow = (summary, options) => {
        const recent = options.recent === true
        const showStatus = options.showStatus !== false && !recent
        /* Both styles share the location switch and the "how many" scope. */
        const onPage = settings.showPage !== false
        const inScope = settings.scope !== 'latest' || summary.id === latestRunningId
        const accent = settings.accent === true && summary.running === true && onPage && inScope
        const accentStyle = accent
          ? { '--accent-from': accentColor }
          : undefined
        const title = titleOf(summary)
        const pinned = groups.pinned.has(summary.id)
        const waits = awaitingApproval.has(summary.id)
        /* The rainbow has its own switch: it does not need the accent, and it is
         * a "work happening" cue, so a blocked row never wears it. */
        const rainbow = settings.rainbow === true
          && summary.running === true
          && !waits
          && onPage
          && inScope
        /* Either decoration makes the pill speak in type instead of colour. */
        const marked = accent || rainbow
        const status = sessionStatus && typeof sessionStatus.get === 'function'
          ? sessionStatus.get(summary.id)
          : undefined
        const done = settings.showCompletion !== false && !!status && status.completionUnread === true
        const failed = settings.showCompletion !== false && !!status && status.completionFailed === true
        /* Elapsed time is client-observed: the snapshot has no start timestamp. */
        const since = waits
          ? spans.current.waiting.get(summary.id)
          : spans.current.running.get(summary.id)
        const elapsed = typeof since === 'number' ? Math.max(0, now - since) : 0
        const spanText = settings.showTimers !== false && elapsed >= 60_000 ? formatSpan(t, elapsed) : ''
        const statusLabel = (waits ? t('status.waiting') : t('status.running')) + (spanText ? ' · ' + spanText : '')
        return h('li', { key: summary.id, className: cls('item') },
          h('button', {
            type: 'button',
            className: cls('row')
              + (recent ? ' ' + cls('rowRecent') : '')
              + ' ' + cls('rowButton')
              + (accent ? ' ' + cls('isAccented') : '')
              + (rainbow ? ' ' + cls('rainbowRing') : ''),
            style: accentStyle,
            title: t('row.open', { title }) + (pinned ? ' · ' + t('list.pinned') : '') + (waits ? ' · ' + t('status.waiting') : ''),
            onClick: () => openSession(summary.id),
          },
            /* Decoration only: the row fill is a pseudo-element, so the markup
             * just hands the "alive" signal to the title line. */
            h('span', {
              className: cls('cell') + ' ' + cls('cellMain')
                + (options.grouped === true ? ' ' + cls('cellIndent') : ''),
            },
              h('span', { className: cls('cellTitleLine') },
                h(ChatIcon),
                accent
                  ? h('span', {
                    className: cls('signal') + ' ' + (waits ? cls('signalWaiting') : cls('breathing')),
                    'aria-hidden': 'true',
                  })
                  : null,
                pinned ? h(PinIcon) : null,
                h('span', { className: cls('cellTitleText') }, title),
                failed
                  ? h('span', { className: cls('chip') + ' ' + cls('chipFailed') }, t('status.failed'))
                  : done
                    ? h('span', { className: cls('chip') + ' ' + cls('chipDone') }, t('status.done'))
                    : null),
              options.snippet
                ? h('span', { className: cls('snippet'), title: options.snippet }, options.snippet)
                : null),
            h('span', { className: cls('cell') + ' ' + cls('cellWorkspace') },
              h('span', { className: cls('wsName') }, workspaceOf(summary))),
            /* The cell is always present (even when empty) so every row keeps the
             * same four tracks and the two tables line up. */
            h('span', { className: cls('cell') },
              showStatus && summary.running === true
                ? h('span', {
                  className: cls('pill') + (marked ? ' ' + cls('isAccented') : '') + (waits ? ' ' + cls('isWaiting') : '')
                    + (rainbow ? ' ' + cls('rainbowRing') : ''),
                },
                  h('span', { className: cls('dot'), 'aria-hidden': 'true' }),
                  statusLabel)
                : null),
            h('span', {
              className: cls('cell') + ' ' + cls('cellActivity'),
              title: exactTimeOf(summary.updatedAt),
            }, formatActivity(t, now, summary.updatedAt)),
          ),
          settings.showActions !== false
            ? h(React.Fragment, null,
              h('button', {
                type: 'button',
                className: cls('rowMore') + (openMenu === summary.id ? ' ' + cls('rowMoreOpen') : ''),
                title: t('row.more'),
                'aria-label': t('row.more'),
                'aria-haspopup': 'menu',
                'aria-expanded': openMenu === summary.id,
                onClick: () => setOpenMenu(openMenu === summary.id ? null : summary.id),
              }, '⋯'),
              openMenu === summary.id
                ? h('div', { className: cls('rowMenu'), role: 'menu' },
                  h('button', {
                    type: 'button',
                    role: 'menuitem',
                    className: cls('rowMenuItem'),
                    onClick: () => {
                      setOpenMenu(null)
                      togglePin(summary)
                    },
                  }, pinned ? t('row.unpin') : t('row.pin')),
                  h('button', {
                    type: 'button',
                    role: 'menuitem',
                    className: cls('rowMenuItem'),
                    onClick: () => {
                      setOpenMenu(null)
                      archiveSession(summary)
                    },
                  }, t('row.archive')),
                  h('button', {
                    type: 'button',
                    role: 'menuitem',
                    className: cls('rowMenuItem'),
                    onClick: () => {
                      setOpenMenu(null)
                      copySessionId(summary)
                    },
                  }, t('row.copyId')))
                : null)
            : null)
      }

      const renderSection = (options) => h('section', {
        className: cls('section'),
        'aria-label': options.heading,
      },
        h('div', { className: cls('sectionHead') },
          h('h2', { className: cls('sectionTitle') }, options.heading),
          h('span', { className: cls('sectionCount') }, options.count),
          options.note ? h('span', { className: cls('sectionNote') }, options.note) : null,
        ),
        options.tools ? h('div', { className: cls('sectionTools') }, options.tools) : null,
        options.rows.length > 0
          ? h(React.Fragment, null,
            h('div', { className: cls('table') },
              h('div', {
                className: cls('row') + ' ' + cls('rowHeader') + (options.recent ? ' ' + cls('rowRecent') : ''),
                'aria-hidden': 'true',
              },
                options.columns.map((label, index) => h('span', { key: index, className: cls('cell') }, label))),
              settings.groupByWorkspace === true && options.groupable !== false
                ? h('ul', { className: cls('rows') },
                  groupRowsByWorkspace(options.rows, workspaceOf).map((group) => {
                    const collapsed = settings.collapsedGroups.includes(group.title)
                    return h(React.Fragment, { key: group.title },
                      h('li', {
                        key: 'group:' + group.title,
                        className: cls('groupRow') + (collapsed ? ' ' + cls('groupCollapsed') : ''),
                      },
                        h('button', {
                          type: 'button',
                          className: cls('groupToggle'),
                          'aria-expanded': !collapsed,
                          title: t(collapsed ? 'group.expand' : 'group.collapse', { title: group.title }),
                          onClick: () => toggleGroup(group.title),
                        },
                          h('span', { className: cls('groupCaret'), 'aria-hidden': 'true' }, collapsed ? '▸' : '▾'),
                          h(FolderIcon),
                          h('span', { className: cls('groupName') }, group.title),
                          h('span', { className: cls('groupCount') }, '[' + group.items.length + ']')),
                        h('button', {
                          type: 'button',
                          className: cls('groupOnly'),
                          title: t('group.only'),
                          onClick: () => onlyWorkspace(group.title),
                        }, t('group.only'))),
                      collapsed
                        ? null
                        : group.items.map((summary) => renderRow(summary, Object.assign({}, options, { grouped: true }))))
                  }))
                : settings.virtualize === true && options.rows.length > VIRTUAL_THRESHOLD
                  ? h(VirtualRows, {
                    items: options.rows,
                    render: (summary) => renderRow(summary, options),
                    height: VIRTUAL_HEIGHT,
                    rowHeight: VIRTUAL_ROW,
                  })
                  : h('ul', { className: cls('rows') }, options.rows.map((summary) => renderRow(summary, options)))),
            options.footer || null)
          : h('p', { className: cls('sectionEmpty') }, options.empty))

      /* Pending for longer than the grace period: say so and offer a retry. */
      const renderStalled = () => h('div', { className: cls('notice'), role: 'status' },
        h('div', { className: cls('noticeText') },
          h('p', { className: cls('noticeTitle') }, t('list.pendingStalled')),
          h('p', { className: cls('noticeHint') }, t('list.pendingStalledHint'))),
        canRetry
          ? h('button', {
            type: 'button',
            className: cls('retry'),
            disabled: retrying,
            onClick: retryLoad,
          }, retrying ? t('list.retrying') : t('list.retry'))
          : null)

      /* Workspace filter: a custom popover (never a native select), multi-select,
       * with counts and select-all/clear. */
      const wsFilterLabel = !groupFilterOn || filterTitles.length === workspaceOptions.length
        ? t('wsFilter.allCount', { count: workspaceOptions.length })
        : (filterTitles.length === 1
          ? filterTitles[0]
          : t('wsFilter.more', { title: filterTitles[0], rest: filterTitles.length - 1 }))
      const wsFilterButton = h('details', {
        ref: wsRef,
        className: cls('wsFilter') + (groupFilterOn ? ' ' + cls('wsFilterOn') : ''),
        open: wsOpen,
        onToggle: (event) => setWsOpen(event.currentTarget.open),
      },
        h('summary', { className: cls('wsFilterSummary') },
          h('span', { className: cls('wsFilterLabel') }, t('wsFilter.label')),
          h('span', { className: cls('wsFilterValue') }, wsFilterLabel)),
        h('div', { className: cls('wsFilterBody') },
          h('div', { className: cls('wsFilterFoot') },
            h('button', {
              type: 'button',
              className: cls('wsFilterBtn'),
              onClick: () => updateSettings({ groupFilter: workspaceOptions.map((option) => option.title) }),
            }, t('wsFilter.selectAll')),
            h('button', {
              type: 'button',
              className: cls('wsFilterBtn'),
              onClick: () => updateSettings({ groupFilter: [] }),
            }, t('wsFilter.clear'))),
          workspaceOptions.length === 0
            ? h('p', { className: cls('settingsHint') }, t('wsFilter.empty'))
            : workspaceOptions.map((option) => h('label', { key: option.title, className: cls('wsOption') },
              h('input', {
                type: 'checkbox',
                checked: filterTitles.includes(option.title),
                onChange: () => toggleWorkspace(option.title),
              }),
              h('span', { className: cls('wsOptionName') }, option.title),
              h('span', { className: cls('wsOptionCount') }, String(option.count))))))

      /* Every active filter is visible and removable in one strip. */
      const filterBar = filterActive
        ? h('div', { className: cls('filterBar') },
          h('span', { className: cls('filterLabel') }, t('filter.label')),
          filterTitles.map((title) => h('button', {
            key: 'ws:' + title,
            type: 'button',
            className: cls('filterChip'),
            title: t('wsFilter.clear'),
            onClick: () => toggleWorkspace(title),
          }, title + ' ×')),
          settings.range !== 'all'
            ? h('button', {
              type: 'button',
              className: cls('filterChip'),
              onClick: () => updateSettings({ range: 'all' }),
            }, rangeLabelOf(t, settings.range, settings.rangeFrom, settings.rangeTo) + ' ×')
            : null,
          h('button', {
            type: 'button',
            className: cls('filterClearAll'),
            onClick: () => updateSettings({ groupFilter: [], range: 'all' }),
          }, t('filter.clearAll')),
          h('span', { className: cls('filterSummary') },
            t('filter.summary', { shown: scopedRunning.length + scopedRecent.length, total: groups.total })))
        : null

      const runningSection = renderSection({
        heading: t('list.running'),
        count: t('list.runningCount', { count: scopedRunning.length }),
        note: waitingCount > 0 ? t('list.runningWaiting', { count: waitingCount }) : null,
        rows: scopedRunning,
        recent: false,
        /* Running rows are few and urgent: never hide them behind a group. */
        groupable: false,
        empty: groupFilterOn ? t('list.runningEmptyFiltered') : t('list.runningEmpty'),
        columns: [t('list.column.session'), t('list.column.workspace'), t('list.column.status'), t('list.column.activity')],
      })

      const recentSection = renderSection({
        heading: t('list.recent'),
        count: settings.range === 'all'
          ? t('list.recentCount', { count: scopedRecent.length })
          : t('list.recentFiltered', {
            count: scopedRecent.length,
            range: rangeLabelOf(t, settings.range, settings.rangeFrom, settings.rangeTo),
          }),
        rows: recentRows,
        recent: true,
        empty: groupFilterOn
          ? t('list.recentEmptyFiltered')
          : (settings.range === 'all' ? t('list.recentEmpty') : t('list.rangeEmpty')),
        /* Same four tracks as the running table (the status label stays blank). */
        columns: [t('list.column.session'), t('list.column.workspace'), '', t('list.column.activity')],
        /* Everything that changes how the list reads sits above the table. */
        tools: h(React.Fragment, null,
          h('div', { className: cls('viewSwitch'), role: 'group', 'aria-label': t('view.label') },
            h('button', {
              type: 'button',
              className: cls('viewBtn') + (settings.groupByWorkspace !== true ? ' ' + cls('viewBtnOn') : ''),
              'aria-pressed': settings.groupByWorkspace !== true,
              onClick: () => updateSettings({ groupByWorkspace: false }),
            }, t('view.time')),
            h('button', {
              type: 'button',
              className: cls('viewBtn') + (settings.groupByWorkspace === true ? ' ' + cls('viewBtnOn') : ''),
              'aria-pressed': settings.groupByWorkspace === true,
              onClick: () => updateSettings({ groupByWorkspace: true }),
            }, t('view.workspace'))),
          h('div', { className: cls('rangeChips'), role: 'group', 'aria-label': t('range.label') },
            RANGE_OPTIONS.map((value) => h('button', {
              key: value,
              type: 'button',
              className: cls('rangeChip') + (settings.range === value ? ' ' + cls('rangeChipOn') : ''),
              'aria-pressed': settings.range === value,
              onClick: () => updateSettings({ range: value }),
            }, value === 'custom'
              ? (settings.range === 'custom'
                ? rangeLabelOf(t, 'custom', settings.rangeFrom, settings.rangeTo)
                : t('range.custom'))
              : t('range.' + value))),
            settings.range === 'custom'
              ? h('span', { className: cls('rangeDates') },
                h('input', {
                  type: 'date',
                  className: cls('rangeDate'),
                  value: settings.rangeFrom,
                  'aria-label': t('range.from'),
                  onChange: (event) => updateSettings({ rangeFrom: event.target.value }),
                }),
                h('span', { className: cls('rangeDash'), 'aria-hidden': 'true' }, '–'),
                h('input', {
                  type: 'date',
                  className: cls('rangeDate'),
                  value: settings.rangeTo,
                  'aria-label': t('range.to'),
                  onChange: (event) => updateSettings({ rangeTo: event.target.value }),
                }))
              : null),
          scopedRecent.length > RECENT_LIMIT
            ? h('button', {
              type: 'button',
              className: cls('more') + ' ' + cls('moreTop'),
              onClick: () => setShowAllRecent((value) => !value),
            }, showAllRecent
              ? t('list.recentLess')
              : t('list.recentMore', { count: scopedRecent.length }))
            : null),
      })

      /* Archived Sessions are off the sidebar; the opt-in section restores them. */
      const archivedSection = archivedRows.length > 0
        ? h('details', { className: cls('archived') },
          h('summary', { className: cls('archivedSummary') }, t('list.archived', { count: archivedRows.length })),
          h('ul', { className: cls('archivedList') },
            archivedRows.map((summary) => h('li', { key: summary.id, className: cls('archivedRow') },
              h('span', { className: cls('archivedTitle'), title: titleOf(summary) }, titleOf(summary)),
              h('span', { className: cls('archivedTime') }, formatActivity(t, now, summary.updatedAt)),
              h('button', {
                type: 'button',
                className: cls('archivedRestore'),
                onClick: () => restoreSession(summary),
              }, t('row.restore'))))))
        : null

      /* One note at a time: a failure or a clamp explains the hit list better
       * than the "more results exist" hint, and the searching state outranks all. */
      const searchNote = searching
        ? t('search.searching')
        : searchIssue === 'rejected'
          ? t('search.queryRejected')
          : searchIssue === 'unavailable'
            ? t('search.contentUnavailable')
            : normalizedQuery.clamped
              ? t('search.clamped')
              : moreHits
                ? t('search.more', { count: searchLimit })
                : null

      const searchSection = h('section', { className: cls('section'), 'aria-label': t('search.results') },
        h('div', { className: cls('sectionHead') },
          h('h2', { className: cls('sectionTitle') }, t('search.results')),
          h('span', { className: cls('sectionCount'), 'aria-live': 'polite' },
            t('search.count', { count: searchRows.length })),
          searchNote ? h('span', { className: cls('sectionNote') }, searchNote) : null),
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
          : h('div', { className: cls('empty') },
            h('p', { className: cls('emptyTitle') }, searching ? t('search.searching') : t('search.empty')),
            h('p', { className: cls('emptyHint') },
              searchIssue === 'unavailable' ? t('search.contentUnavailable') : t('search.emptyHint'))))

      return h('section', {
        className: ROOT_CLASS,
        'data-dsh-session-actively': '',
        'aria-busy': pending ? 'true' : undefined,
      },
        h('style', null, STYLE),
        h('header', { className: cls('header') },
          h('div', { className: cls('heading') },
            h('h1', { className: cls('title') }, t('page.title')),
            h('span', { className: cls('count') },
              waitingCount > 0
                ? t('list.summaryWaiting', {
                  running: groups.running.length,
                  waiting: waitingCount,
                  recent: groups.recentTotal,
                })
                : t('list.summary', { running: groups.running.length, recent: groups.recentTotal }))),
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
          wsFilterButton,
          h('details', {
            ref: settingsRef,
            className: cls('settings'),
            open: settingsOpen,
            onToggle: (event) => setSettingsOpen(event.currentTarget.open),
          },
            h('summary', { className: cls('settingsSummary') }, h(GearIcon), h('span', null, t('settings.title'))),
            h('div', { className: cls('settingsBody') },
              h(DisplaySettingsForm, { t, settings, scheme })))),
        filterBar,
        pending
          ? stalled
            ? renderStalled()
            : h('div', { className: cls('empty') },
              h('p', { className: cls('emptyTitle') }, t('list.pending')),
              h('p', { className: cls('emptyHint') }, t('list.pendingHint')))
          : searchMode
            ? searchSection
            : groups.total === 0
              ? h(React.Fragment, null,
                h('div', { className: cls('empty') },
                  h('p', { className: cls('emptyTitle') }, t('list.empty')),
                  h('p', { className: cls('emptyHint') }, t('list.emptyHint'))),
                archivedSection)
              : h(React.Fragment, null, runningSection, recentSection, archivedSection),
      )
    }

    /* ------------------------------------------------------------------ */
    /* Sidebar glyph                                                       */
    /* ------------------------------------------------------------------ */

    /**
     * The plugin's own mark: a lavender speech bubble with three eyes, a soft
     * highlight and a blush, drawn in a 32-unit box so the shell can hand it any
     * size. It is the same shape in the sidebar and in the Settings navigation,
     * which is why the two entries read as one plugin.
     */
    let bubbleSeq = 0
    /** The smallest size at which the three eyes and the badge stay apart. */
    const BUBBLE_MIN_SIZE = 24
    function BubbleGlyph(props) {
      const size = props && typeof props.size === 'number' ? props.size : BUBBLE_MIN_SIZE
      const scheme = props && props.scheme
      const badge = props && props.badge === true
      const picked = props && props.picked === true
      /* SVG ids are document-wide and a page can hold the sidebar entry and the
       * Settings row at once, so each instance names its own gradient. */
      const [gradientId] = useState(() => {
        bubbleSeq += 1
        return 'dsa-bubble-' + bubbleSeq
      })
      /* A near-black outline keeps the bubble crisp on a light surface; on a
       * dark one it would read as dirt, so the outline flips with the theme. */
      const outline = scheme === 'dark' ? '#E2E8F0' : '#1E293B'
      return h('svg', {
        width: size,
        height: size,
        viewBox: '0 0 32 32',
        className: cls('bubble') + (picked ? ' ' + cls('bubblePicked') : ''),
        'aria-hidden': 'true',
        focusable: 'false',
      },
        h('defs', null,
          h('linearGradient', {
            id: gradientId,
            x1: 4,
            y1: 4,
            x2: 26,
            y2: 28,
            gradientUnits: 'userSpaceOnUse',
          },
            h('stop', { offset: 0, stopColor: '#E0C3FC' }),
            h('stop', { offset: 0.55, stopColor: '#B794F4' }),
            h('stop', { offset: 1, stopColor: '#7C3AED' }))),
        /* The bubble: rounded body with the tail pointing left. */
        h('path', {
          d: 'M16 4.5c6 0 10.5 4 10.5 9.1 0 5.1-4.5 9.1-10.5 9.1-1.3 0-2.6-.2-3.8-.5l-5.1 2.8 1.2-4.1c-1.8-1.7-2.8-4.2-2.8-7.3 0-5.1 4.5-9.1 10.5-9.1z',
          fill: 'url(#' + gradientId + ')',
          stroke: outline,
          strokeWidth: 2,
          strokeLinejoin: 'round',
        }),
        /* A highlight along the upper-left rim, so the gradient reads as a
         * rounded surface instead of a flat fill. */
        h('path', {
          d: 'M10.5 9.6c1.6-1.7 4.1-2.5 6.8-2.2',
          fill: 'none',
          stroke: '#fff',
          strokeWidth: 2,
          strokeLinecap: 'round',
          opacity: 0.78,
        }),
        h('circle', { cx: 11.5, cy: 15.2, r: 1.7, fill: '#fff' }),
        h('circle', { cx: 16, cy: 15.2, r: 1.7, fill: '#fff' }),
        h('circle', { cx: 20.5, cy: 15.2, r: 1.7, fill: '#fff' }),
        h('ellipse', { cx: 8.6, cy: 17.4, rx: 1.6, ry: 1, fill: '#F472B6', opacity: 0.7 }),
        h('ellipse', { cx: 23.4, cy: 17.4, rx: 1.6, ry: 1, fill: '#F472B6', opacity: 0.7 }),
        /* The live badge sits on the top-right corner and only appears while a
         * session is running; the class is a hook for the checks, not a style. */
        badge
          ? h('g', { className: cls('liveBadge') },
            h('circle', { cx: 25, cy: 7, r: 4.2, fill: '#34D399', stroke: '#fff', strokeWidth: 2 }),
            h('circle', { cx: 25, cy: 7, r: 1.5, fill: '#fff' }))
          : null)
    }

    /**
     * The sidebar entry glyph. The live badge is the sidebar's only "something
     * is running" signal, so it keeps the rules the old dot had: the accent
     * switch, the icon location switch, and at least one visible running
     * session, which also means an archived running session never lights it.
     */
    function RunningSessionsIcon(props) {
      const ctx = props && props.ctx
      const requested = props && typeof props.size === 'number' ? props.size : BUBBLE_MIN_SIZE
      /* The shell asks for 20 px, which squeezes this mark: at 24 the eyes and
       * the badge stay apart and the icon matches the weight of the line glyphs
       * beside it. A larger request is honoured as-is. */
      const size = Math.max(requested, BUBBLE_MIN_SIZE)
      const sessions = useStore((ctx && ctx.sessions && ctx.sessions.list) || NO_STORE)
      const workspaces = useStore((ctx && ctx.workspaces && ctx.workspaces.list) || NO_STORE)
      const settings = useStore(settingsStore)
      const archived = workspaces && Array.isArray(workspaces.archivedSessionIds)
        ? new Set(workspaces.archivedSessionIds)
        : undefined
      const running = countRunning(sessions, archived)
      const badge = settings.accent === true && settings.showIcon !== false && running > 0
      const scheme = useStore(schemeStore)
      /* `active` is the shell's own "this panel is selected" flag. */
      const picked = props && props.active === true
      return h(BubbleGlyph, { size, scheme, badge, picked })
    }

    /* ------------------------------------------------------------------ */
    /* Settings section                                                    */
    /* ------------------------------------------------------------------ */

    /**
     * This plugin's row in the shell's Settings navigation: the same bubble,
     * without the live badge. That list asks for a bare glyph and passes its own
     * size, and a settings row must not change as sessions come and go.
     */
    function SettingsIcon(props) {
      const size = props && typeof props.size === 'number' ? props.size : 20
      const scheme = useStore(schemeStore)
      return h(BubbleGlyph, { size, scheme })
    }

    /**
     * This plugin's page in the shell's Settings panel. It renders the very
     * same form as the page's own Display panel, through the one settings
     * store, so a change made here reaches the page and the sidebar rows at
     * once and neither surface can offer a switch the other lacks.
     */
    function SettingsSection(props) {
      const t = props.t
      const settings = useStore(settingsStore)
      const scheme = useStore(schemeStore)
      return h('section', {
        className: cls('sectionPage'),
        'data-dsh-session-actively': 'settings',
        'aria-label': t('settings.sectionTitle'),
      },
        h('style', null, STYLE),
        h('header', { className: cls('sectionHead') },
          h('h1', { className: cls('sectionTitle') }, t('settings.sectionTitle')),
          h('p', { className: cls('sectionDesc') }, t('settings.sectionDesc'))),
        h('div', { className: cls('sectionCard') },
          /* The form owns the reset row, its confirmation and its notice, so the
           * page panel and this page behave identically. */
          h(DisplaySettingsForm, { t, settings, scheme, scopeName: 'dsa-scope-section' })),
        h('p', { className: cls('sectionNote') }, t('settings.sectionNote')))
    }

    /* ------------------------------------------------------------------ */
    /* Activation                                                          */
    /* ------------------------------------------------------------------ */

    function apply(ctx) {
      /* Dictionaries first: the sidebar resolves `label` lazily through them. */
      ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'dsh-session-actively: dictionaries')
      const t = ctx.locale.bind(NS)

      /* The accent carries a light and a dark value; follow the theme's own
       * change event so the page, the icon and the sidebar rows all re-resolve. */
      ctx.effect(() => {
        const dispose = typeof ctx.on === 'function' ? ctx.on('theme/change', notifyScheme) : undefined
        return () => {
          if (typeof dispose === 'function') dispose()
        }
      }, 'dsh-session-actively: colour scheme')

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

      /* The mark lives in the sidebar, which can be on screen while the page is
       * not, so its hover and selected styles ship with the plugin rather than
       * with the page. */
      ctx.effect(() => {
        if (typeof document === 'undefined' || !document.head) return () => {}
        const styleId = 'dsh-session-actively-bubble-style'
        let sheet = document.getElementById(styleId)
        const created = !sheet
        if (!sheet) {
          sheet = document.createElement('style')
          sheet.id = styleId
          document.head.appendChild(sheet)
        }
        sheet.textContent = BUBBLE_STYLE
        return () => {
          /* Leave a sheet that was already there untouched. */
          if (created) sheet.remove()
        }
      }, 'dsh-session-actively: bubble style')

      /* Decorate the native sidebar rows. Those rows expose
       * data-row-key="session:<id>" / "workspace:<id>"; this is a best-effort
       * visual layer over another plugin's DOM, so it only ever watches the row
       * container, and it removes everything on dispose. */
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
        let observer = null
        let observedRoot = null
        /* One location switch covers both row styles; the spinner is separate. */
        const rowsOn = () => currentSettings.accent === true && currentSettings.showSidebarRows !== false
        /* The rainbow is its own switch here too: no accent needed. */
        const ringsOn = () => currentSettings.rainbow === true && currentSettings.showSidebarRows !== false
        /* Same for the spinner after workspace names. */
        const spinnerOn = () => currentSettings.workspaceSpinner !== false
        const watchOn = () => rowsOn() || ringsOn() || spinnerOn()
        /** Whether any row currently carries a class, so "all off" costs nothing. */
        let painted = false

        const paint = () => {
          if (!watchOn() && !painted) return
          const snapshot = ctx.sessions && ctx.sessions.list ? ctx.sessions.list.getSnapshot() : null
          const settings = currentSettings
          const accent = accentHex(settings.color, currentScheme())
          const marks = rowsOn()
          const rings = ringsOn()
          /* The scope applies to every row decoration, not just the outline. */
          const latestOnly = settings.scope === 'latest'
          const spinning = spinnerOn()
          const workspacesSnapshot = ctx.workspaces && ctx.workspaces.list ? ctx.workspaces.list.getSnapshot() : null
          /* Approval rows never wear the ring, and they must not take the
           * "latest" slot either, or a blocked newest Session would leave the
           * sidebar with no ring at all. */
          const waitingIds = new Set()
          {
            const uiSession = optionalService(ctx, 'uiSession')
            const pending = uiSession && uiSession.pendingInteractions
              ? uiSession.pendingInteractions.getSnapshot()
              : null
            if (pending && typeof pending.forEach === 'function') {
              for (const [sessionId, interaction] of pending) {
                if (interaction && interaction.kind === 'approval') waitingIds.add(sessionId)
              }
            }
          }
          /* A workspace spins while any member Session is running. Group keys are
           * workspace ids in the sidebar, so the row key maps directly. */
          const runningWorkspaces = runningWorkspaceIds(workspacesSnapshot, snapshot)
          const memberIds = new Set()
          if (workspacesSnapshot && Array.isArray(workspacesSnapshot.items) && snapshot && snapshot.byId) {
            for (const workspace of workspacesSnapshot.items) {
              if (!workspace || !Array.isArray(workspace.sessionIds)) continue
              for (const sessionId of workspace.sessionIds) memberIds.add(sessionId)
            }
          }
          /* Sessions outside every workspace live in the sidebar's "ungrouped"
           * row, whose key is empty; it spins when one of those is running. */
          let strayRunning = false
          if (snapshot && Array.isArray(snapshot.ids) && snapshot.byId) {
            for (const sessionId of snapshot.ids) {
              const summary = snapshot.byId[sessionId]
              if (!summary || summary.running !== true || summary.blank === true) continue
              if (!memberIds.has(sessionId)) {
                strayRunning = true
                break
              }
            }
          }
          /* Latest-activity scope: the ring can be limited to one Session. */
          let latestRunningId
          if (latestOnly && snapshot && Array.isArray(snapshot.ids) && snapshot.byId) {
            let latestAt = -Infinity
            for (const sessionId of snapshot.ids) {
              const summary = snapshot.byId[sessionId]
              if (!summary || summary.running !== true || summary.blank === true) continue
              if (HIDDEN_ORIGINS.has(summary.origin)) continue
              if (waitingIds.has(sessionId)) continue
              const at = typeof summary.updatedAt === 'number' ? summary.updatedAt : 0
              if (at > latestAt) {
                latestAt = at
                latestRunningId = sessionId
              }
            }
          }
          let any = false
          for (const row of document.querySelectorAll('[data-row-key^="session:"], [data-row-key^="workspace:"]')) {
            const key = row.getAttribute('data-row-key') || ''
            if (key.startsWith('workspace:')) {
              const workspaceId = key.slice('workspace:'.length)
              const on = spinning && (workspaceId === '' ? strayRunning : runningWorkspaces.has(workspaceId))
              if (on) any = true
              row.toggleAttribute(NATIVE_WORKSPACE_ATTR, on)
              continue
            }
            const sessionId = key.slice('session:'.length)
            const summary = snapshot && snapshot.byId ? snapshot.byId[sessionId] : undefined
            const running = summary !== undefined && summary.running === true && summary.blank !== true
            const fill = marks && running && (!latestOnly || sessionId === latestRunningId)
            const ring = rings
              && running
              && !waitingIds.has(sessionId)
              && (!latestOnly || sessionId === latestRunningId)
            if (fill) {
              any = true
              row.style.setProperty('--dsa-from', accent)
            } else if (row.hasAttribute(NATIVE_ATTR)) {
              row.style.removeProperty('--dsa-from')
            }
            if (ring) any = true
            row.toggleAttribute(NATIVE_ATTR, fill)
            row.toggleAttribute(NATIVE_RAINBOW_ATTR, ring)
          }
          painted = any
        }

        /** Narrowest element holding every decorated row; the page itself never qualifies. */
        const rowContainer = (rows) => {
          if (rows.length === 0) return null
          let node = rows[0].parentElement
          while (node && node !== document.body) {
            let covers = true
            for (const row of rows) {
              if (!node.contains(row)) {
                covers = false
                break
              }
            }
            if (covers) return node
            node = node.parentElement
          }
          return null
        }

        const syncObserver = () => {
          if (!watchOn()) {
            if (observer) {
              observer.disconnect()
              observer = null
              observedRoot = null
            }
            return
          }
          /* No discoverable container yet means the sidebar has not mounted; the
           * session subscription re-runs this once it does, so never watch body. */
          const root = rowContainer(document.querySelectorAll('[data-row-key^="session:"], [data-row-key^="workspace:"]'))
          if (!root) {
            if (observer) {
              observer.disconnect()
              observer = null
              observedRoot = null
            }
            return
          }
          if (observer && root === observedRoot) return
          if (observer) observer.disconnect()
          observedRoot = root
          /* Repaint in the mutation callback itself: that runs before the
           * browser paints, so a re-created row never shows one undecorated
           * frame. The MARKERS survive in-place re-renders, so only fresh
           * nodes need this path. */
          observer = new MutationObserver(() => {
            run()
          })
          observer.observe(root, { childList: true, subtree: true })
        }

        let painting = false
        const run = () => {
          if (painting) return
          painting = true
          try {
            paint()
            syncObserver()
          } finally {
            painting = false
          }
        }
        const schedule = () => {
          if (!watchOn() && !painted) return
          if (timer) return
          timer = setTimeout(() => {
            timer = 0
            run()
          }, 80)
        }

        const listed = ctx.sessions && ctx.sessions.list
        const unsubscribeSessions = listed && typeof listed.subscribe === 'function' ? listed.subscribe(schedule) : () => {}
        const unsubscribeSettings = settingsStore.subscribe(schedule)
        /* Same rows, second colour scheme: repaint when the theme flips. */
        const disposeTheme = typeof ctx.on === 'function' ? ctx.on('theme/change', schedule) : undefined
        const unsubscribeScheme = schemeStore.subscribe(schedule)
        /* The page asks for a repaint when it mounts: run it now, not in 80 ms. */
        requestNativeRepaint = run
        run()
        return () => {
          requestNativeRepaint = () => {}
          if (observer) observer.disconnect()
          unsubscribeSessions()
          unsubscribeSettings()
          unsubscribeScheme()
          if (typeof disposeTheme === 'function') disposeTheme()
          if (timer) clearTimeout(timer)
          for (const row of document.querySelectorAll('[data-dsa-accent]')) {
            row.removeAttribute(NATIVE_ATTR)
            row.style.removeProperty('--dsa-from')
          }
          for (const row of document.querySelectorAll('[data-dsa-rainbow]')) {
            row.removeAttribute(NATIVE_RAINBOW_ATTR)
          }
          for (const row of document.querySelectorAll('[data-dsa-spin]')) {
            row.removeAttribute(NATIVE_WORKSPACE_ATTR)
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

      /* The same display settings under the shell's own Settings panel. The
       * shell renders one page per `settings.section` entry and addresses the
       * navigation glyph by that entry's id, so both registrations share NS.
       * A section id of our own adds a page beside the shipped ones; the row's
       * label is projected lazily, so it follows the locale. */
      ctx.slots.inject('settings.section', () => ctx.slots.register({
        name: 'settings.section',
        id: NS,
        order: 130,
        locale: NS,
        label: () => t('settings.nav'),
      }, () => h(SettingsSection, { t })))

      ctx.slots.inject('settings.section.icon', () => ctx.slots.register({
        name: 'settings.section.icon',
        id: NS,
      }, SettingsIcon))
    }

    return { inject, apply }
  },
})
