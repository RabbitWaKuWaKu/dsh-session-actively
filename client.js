/**
 * Client half of the recently-active sessions panel.
 *
 * One surface: a left-sidebar entry ("最近活跃的会话") whose main panel shows the
 * Sessions this DSH is running right now on top, and every other Session below
 * ordered by its last activity, each row carrying its last-active time.
 * Clicking a row opens that Session. Everything is read from the existing
 * Client controllers (`ctx.sessions.list`, `ctx.workspaces.list`) as snapshot
 * stores, so both lists follow session state pushes without polling, without a
 * host projection and without any new data source. The only timer is a 30 s
 * relative-time tick that re-renders "3 minutes ago" wording; it is created on
 * mount and cleared on unmount.
 */
window.__ModuleLoader__.load({
  id: 'dsh-session-actively',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useCallback, useEffect, useMemo, useState } = React

    /** Locale namespace owned by this package (sidebars resolve labels from it). */
    const NS = 'dsh-session-actively'
    /** Sidebar list id; the same value is the `main` slot key it opens. */
    const PANEL_ID = 'dsh-session-actively'
    const ROOT_CLASS = 'dsh-session-actively'
    const TICK_MS = 30_000
    /** The running list is never capped; this caps only the "recent" list. */
    const RECENT_LIMIT = 20

    const inject = ['slots', 'locale', 'sessions', 'workspaces', 'uiWorkspace']

    const cls = (name) => ROOT_CLASS + '__' + name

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
  border: 0;
  border-radius: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
  transition: background-color 0.12s ease;
}
.${cls('rowButton')}:hover { background: var(--dsw-alias-interactive-bg-hover); }
.${cls('rowButton')}:active { background: var(--dsw-alias-interactive-bg-active); }
.${cls('rowButton')}:focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-brand-primary));
  outline-offset: -2px;
}
.${cls('cell')} { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.${cls('cellTitle')} { font-weight: 500; }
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
.${cls('dot')} { width: 6px; height: 6px; border-radius: 50%; background: currentColor; }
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

    /* ------------------------------------------------------------------ */
    /* Page                                                                */
    /* ------------------------------------------------------------------ */

    function RunningSessionsPage(props) {
      const { ctx, t } = props
      const sessions = useStore(ctx.sessions.list || NO_STORE)
      const workspaces = useStore(ctx.workspaces.list || NO_STORE)
      const now = useNow(TICK_MS)
      const [showAllRecent, setShowAllRecent] = useState(false)

      /* Running first; everything else by last activity, newest first.
       * Draft (blank) rows and archived Sessions stay out: they are not part of
       * "recently active" in the sidebar's own navigation either. */
      const groups = useMemo(() => {
        if (!sessions) return { running: [], others: [], recentTotal: 0, total: 0 }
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

      const renderRow = (summary, recent) => {
        const title = titleOf(summary)
        return h('li', { key: summary.id, className: cls('item') },
          h('button', {
            type: 'button',
            className: cls('row') + (recent ? ' ' + cls('rowRecent') : '') + ' ' + cls('rowButton'),
            title: t('row.open', { title }),
            onClick: () => openSession(summary.id),
          },
            h('span', { className: cls('cell') + ' ' + cls('cellTitle') }, title),
            h('span', { className: cls('cell') + ' ' + cls('cellWorkspace') }, workspaceOf(summary)),
            recent
              ? null
              : h('span', { className: cls('cell') },
                h('span', { className: cls('pill') },
                  h('span', { className: cls('dot'), 'aria-hidden': 'true' }),
                  t('status.running'))),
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
              h('ul', { className: cls('rows') }, options.rows.map((summary) => renderRow(summary, options.recent)))),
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

      return h('section', { className: ROOT_CLASS, 'data-dsh-session-actively': '' },
        h('style', null, STYLE),
        h('header', { className: cls('header') },
          h('div', { className: cls('heading') },
            h('h1', { className: cls('title') }, t('page.title')),
            h('span', { className: cls('count') },
              t('list.summary', { running: groups.running.length, recent: groups.recentTotal }))),
          h('p', { className: cls('hint') }, t('page.description'))),
        pending
          ? h('div', { className: cls('empty') },
            h('p', { className: cls('emptyTitle') }, t('list.pending')),
            h('p', { className: cls('emptyHint') }, t('list.pendingHint')))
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
      const size = props && typeof props.size === 'number' ? props.size : 20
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
        h('rect', { x: 2.75, y: 3.75, width: 14.5, height: 12.5, rx: 3.25 }),
        h('path', { d: 'M6.25 8.25h7.5' }),
        h('path', { d: 'M6.25 11.5h4' }),
        h('circle', { cx: 13.4, cy: 11.5, r: 1.15, fill: 'currentColor', stroke: 'none' }),
      )
    }

    /* ------------------------------------------------------------------ */
    /* Activation                                                          */
    /* ------------------------------------------------------------------ */

    function apply(ctx) {
      /* Dictionaries first: the sidebar resolves `label` lazily through them. */
      ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'dsh-session-actively: dictionaries')
      const t = ctx.locale.bind(NS)

      /* The page closes over its own context instead of relying on a ctx prop. */
      const Page = (props) => h(RunningSessionsPage, Object.assign({}, props, { ctx, t }))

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
      }, RunningSessionsIcon))
    }

    return { inject, apply }
  },
})
