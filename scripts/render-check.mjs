/**
 * Headless render check for the client half.
 *
 * `client.js` is a plain browser script that registers a factory into
 * `window.__ModuleLoader__`, so this harness supplies the smallest React
 * stand-in that can mount the page, drive its state and timers, and inspect the
 * rendered tree. It covers the behaviour that has no other test surface:
 *   - subagent children and side conversations never become rows or counts;
 *   - a list that stays pending offers a retry instead of promising "a few
 *     seconds" forever, and clears the notice as soon as the list arrives;
 *   - pinned Sessions lead both sections and carry the pin glyph;
 *   - the search field normalizes what the Host would reject, reports truncation
 *     and "more results exist", and tells a rejected query apart from a missing
 *     content index;
 *   - the empty search state renders its hint.
 *
 * Run with `npm run check:render`.
 */

/* ------------------------------ fake timers ------------------------------- */

const timeouts = new Map()
let timerSeq = 1

globalThis.setTimeout = (fn, ms) => {
  const id = timerSeq++
  timeouts.set(id, { fn, ms })
  return id
}
globalThis.clearTimeout = (id) => {
  timeouts.delete(id)
}
globalThis.setInterval = () => timerSeq++
globalThis.clearInterval = () => {}

function advance(ms) {
  for (let guard = 0; guard < 50; guard += 1) {
    const due = [...timeouts.entries()].filter(([, timer]) => timer.ms <= ms)
    if (due.length === 0) return
    const [id, timer] = due[0]
    timeouts.delete(id)
    timer.fn()
  }
  throw new Error('timer flush did not settle')
}

/* ----------------------------- React stand-in ----------------------------- */

let hookSlots = []
let hookIndex = 0
let effects = []
let dirty = false

const Fragment = Symbol.for('dsh-session-actively.render-check.fragment')

function createElement(type, props, ...children) {
  const next = { ...(props || {}) }
  if (children.length === 1) next.children = children[0]
  else if (children.length > 1) next.children = children
  return { type, props: next }
}

function setSlot(index, next) {
  const slot = hookSlots[index]
  slot.value = typeof next === 'function' ? next(slot.value) : next
  dirty = true
}

const React = {
  Fragment,
  createElement,
  useState(initial) {
    const index = hookIndex++
    if (hookSlots[index] === undefined) {
      hookSlots[index] = { value: typeof initial === 'function' ? initial() : initial }
    }
    return [hookSlots[index].value, (next) => setSlot(index, next)]
  },
  useMemo(factory) {
    hookIndex += 1
    return factory()
  },
  useCallback(fn) {
    hookIndex += 1
    return fn
  },
  useRef(initial) {
    const index = hookIndex++
    if (hookSlots[index] === undefined) hookSlots[index] = { current: initial === undefined ? null : initial }
    return hookSlots[index]
  },
  useEffect(fn, deps) {
    const index = hookIndex++
    const previous = hookSlots[index]
    const stable = previous !== undefined
      && Array.isArray(previous.deps)
      && Array.isArray(deps)
      && previous.deps.length === deps.length
      && deps.every((value, position) => value === previous.deps[position])
    if (stable) return
    hookSlots[index] = { deps, cleanup: previous && previous.cleanup }
    effects.push({ index, fn })
  },
  useSyncExternalStore(_subscribe, getSnapshot) {
    hookIndex += 1
    return getSnapshot()
  },
}

/* -------------------------------- renderer -------------------------------- */

function render(node) {
  if (node === null || node === undefined || node === false || node === true) return null
  if (Array.isArray(node)) return node.map(render).filter((child) => child !== null)
  if (typeof node === 'string' || typeof node === 'number') return { text: String(node) }
  if (typeof node !== 'object' || !('type' in node)) return null
  const { type, props } = node
  if (type === Fragment) return render(props.children)
  if (typeof type === 'function') {
    hookIndex = 0
    return render(type(props))
  }
  return { tag: type, props, children: render(props.children) }
}

function walk(node, visit) {
  if (node === null || node === undefined) return
  if (Array.isArray(node)) {
    for (const child of node) walk(child, visit)
    return
  }
  visit(node)
  if (node.children !== undefined) walk(node.children, visit)
}

function textOf(node) {
  const parts = []
  walk(node, (entry) => {
    if (entry.text !== undefined) parts.push(entry.text)
  })
  return parts.join(' ')
}

function findAll(node, predicate) {
  const found = []
  walk(node, (entry) => {
    if (entry.tag && predicate(entry)) found.push(entry)
  })
  return found
}

/* The settings panel carries a live preview row that wears the same decoration
 * classes, so assertions about the list must scope themselves to real rows. */
const rowButtons = (tree) => findAll(tree, (n) => hasClass(n, '__rowButton'))
const rowsWearing = (tree, name) => rowButtons(tree).filter((row) => findAll(row, (n) => hasClass(n, name)).length > 0)
const listRings = (tree) => findAll(tree, (n) => hasClass(n, '__rainbowRing')
  && (hasClass(n, '__rowButton') || hasClass(n, '__pill')))
const toggleState = (tree, label) => {
  const labelNode = findAll(tree, (n) => hasClass(n, '__toggle') && textOf(n.children).includes(label))[0]
  if (!labelNode) return null
  const input = findAll(labelNode, (n) => n.tag === 'input')[0]
  return input ? input.props.checked === true : null
}

const hasClass = (entry, name) => String(entry.props.className || '').includes(name)
const hasExactClass = (entry, name) => new RegExp('(^|\\s)dsh-session-actively__' + name + '(\\s|$)')
  .test(String(entry.props.className || ''))

/** Mount one component, keeping hook state and effects across re-renders. */
function mount(Component, props) {
  hookSlots = []
  let tree = null
  return {
    render() {
      for (let guard = 0; guard < 20; guard += 1) {
        dirty = false
        hookIndex = 0
        effects = []
        tree = render(Component(props))
        const batch = effects
        effects = []
        for (const { index, fn } of batch) {
          const slot = hookSlots[index]
          if (slot && typeof slot.cleanup === 'function') slot.cleanup()
          const cleanup = fn()
          if (slot) slot.cleanup = typeof cleanup === 'function' ? cleanup : undefined
        }
        if (!dirty) return tree
      }
      throw new Error('render did not settle')
    },
  }
}

/* ------------------------------ fake client ctx ---------------------------- */

const storeOf = (snapshot) => ({ getSnapshot: () => snapshot, subscribe: () => () => {} })

function format(template, params) {
  if (!params) return template
  return template.replace(/\{(\w+)\}/g, (whole, key) => (key in params ? String(params[key]) : whole))
}

function makeCtx({ sessions, workspaces, onRefresh, search, locale = 'zh', pending, status, calls = [] }) {
  const dictionaries = {}
  const registrations = []
  const ctx = {
    /* Optional services are read with ctx.get(), exactly like the page does. */
    get(name) {
      if (name === 'uiSession') {
        const ui = {}
        if (pending !== undefined) ui.pendingInteractions = pending
        if (status !== undefined) ui.sessionStatus = status
        return Object.keys(ui).length > 0 ? ui : undefined
      }
      if (name === 'uiSession.sessionStatus' && status !== undefined) return status
      return undefined
    },
    effect(fn) {
      const cleanup = fn()
      return typeof cleanup === 'function' ? cleanup : () => {}
    },
    locale: {
      register(_ns, dicts) {
        Object.assign(dictionaries, dicts)
      },
      bind() {
        return (key, params) => format(dictionaries[locale][key] ?? key, params)
      },
    },
    slots: {
      inject(_key, callback) {
        callback()
        return () => {}
      },
      register(options, Component) {
        registrations.push({ options, Component })
        return () => {}
      },
    },
    sessions: {
      list: storeOf(sessions),
      search: search || (async () => ({ ok: false, error: { code: 'gateway/internal', message: 'no index in this harness' } })),
      refresh() {
        if (onRefresh) onRefresh()
        return Promise.resolve()
      },
    },
    workspaces: {
      list: storeOf(workspaces),
      pinSession(id) { calls.push(['pinSession', id]) },
      unpinSession(id) { calls.push(['unpinSession', id]) },
    },
    uiWorkspace: {
      openSession(id) { calls.push(['openSession', id]) },
      archiveSession(id) { calls.push(['archiveSession', id]) },
      unarchiveSession(id) { calls.push(['unarchiveSession', id]) },
    },
  }
  return { ctx, registrations, calls }
}

function pageOf(mod, options) {
  const { ctx, registrations } = makeCtx(options)
  mod.apply(ctx)
  const page = registrations.find((entry) => entry.options.name === 'main')
  if (!page) throw new Error('main page was not registered')
  return page.Component
}

function iconOf(mod, options) {
  const { ctx, registrations } = makeCtx(options)
  mod.apply(ctx)
  const entry = registrations.find((item) => item.options.name === 'sidebar.panellist')
  if (!entry) throw new Error('sidebar entry was not registered')
  return entry.Component
}

/** Type into the search field, settle the debounce, and let the search answer. */
async function typeSearch(page, value) {
  const view = mount(page, {})
  let tree = view.render()
  const input = findAll(tree, (n) => hasClass(n, '__searchInput'))[0]
  if (!input) throw new Error('search input not found')
  input.props.onChange({ target: { value } })
  view.render()
  advance(240)
  view.render()
  await tick()
  tree = view.render()
  return { view, tree, text: textOf(tree) }
}

const tick = async () => {
  await Promise.resolve()
  await Promise.resolve()
  await Promise.resolve()
}

/* --------------------------------- the check ------------------------------- */

/* The accent is off by default; the decoration cases need it on, so the stub
 * reports an enabled setting with the default graphite colour. */
const SETTINGS_KEY = 'dsh-session-actively:settings:v1'
globalThis.window = {
  localStorage: {
    getItem: (key) => (key === SETTINGS_KEY
      ? JSON.stringify({ accent: true, color: 'blue', nativeRows: true, rainbow: true })
      : null),
    setItem: () => {},
    removeItem: () => {},
  },
  addEventListener: () => {},
  removeEventListener: () => {},
  __ModuleLoader__: {
    load({ factory }) {
      globalThis.__factory = factory
    },
  },
}

import { readFileSync } from 'node:fs'

const moduleUrl = new URL('../client.js', import.meta.url).href
let loadCounter = 0

/**
 * Load a fresh client-module instance with its own stored settings. Each import
 * re-runs the module top level, so `readSettings()` sees the stub below and the
 * two instances can be exercised side by side.
 */
async function loadClient(settings, raw = false) {
  globalThis.window.localStorage.getItem = (key) => (key === SETTINGS_KEY
    ? (raw ? String(settings) : JSON.stringify(settings))
    : null)
  await import(`${moduleUrl}?t=${Date.now()}-${loadCounter++}`)
  const factory = globalThis.__factory
  if (typeof factory !== 'function') throw new Error('client module did not register a factory')
  return factory((id) => {
    if (id === 'react') return React
    throw new Error(`unexpected module import: ${id}`)
  })
}

const mod = await loadClient({ accent: true, color: 'blue', nativeRows: true, rainbow: true })

const now = Date.now()
const session = (id, title, extra) => ({
  id,
  sessionId: id,
  displayTitle: title,
  running: false,
  blank: false,
  updatedAt: now,
  ...extra,
})
const emptyWorkspaces = { items: [], archivedSessionIds: [], pinnedSessionIds: [] }

const results = []
const check = (name, condition, detail) => {
  results.push({ name, ok: condition === true, detail })
}

/* --- case A: hidden origins are not rows, and do not inflate the counts ---- */
{
  const sessions = {
    ids: ['run1', 'sub1', 'side1', 'recent1'],
    byId: {
      run1: session('run1', '主会话-运行中', { running: true, cwd: 'D:/w/a' }),
      sub1: session('sub1', '子智能体-运行中', { running: true, origin: 'subagent', parentId: 'run1', updatedAt: now - 10 }),
      side1: session('side1', '侧会话-空闲', { origin: 'side', cwd: 'D:/w/c', updatedAt: now - 20 }),
      recent1: session('recent1', '普通会话-空闲', { cwd: 'D:/w/b', updatedAt: now - 30 }),
    },
    phase: 'ready',
  }
  const workspaces = {
    items: [{ id: 'ws1', title: '工作区A', sessionIds: ['run1', 'recent1'] }],
    archivedSessionIds: [],
    pinnedSessionIds: [],
  }
  const tree = mount(pageOf(mod, { sessions, workspaces }), {}).render()
  const text = textOf(tree)

  check('A1 main row renders', text.includes('主会话-运行中'))
  check('A2 ordinary row renders', text.includes('普通会话-空闲'))
  check('A3 subagent child is not a row', !text.includes('子智能体-运行中'))
  check('A4 side conversation is not a row', !text.includes('侧会话-空闲'))
  check('A5 running count only counts root Sessions', text.includes('1 个进行中'), text.match(/\d+ 个进行中/)?.[0])
  check('A6 no retry while ready', findAll(tree, (n) => hasClass(n, '__retry')).length === 0)
  check('A7 no pending notice while ready', !text.includes('仍未就绪'))
  check('A8 the running row carries one signal dot', rowsWearing(tree, '__signal').length === 1)
  check('A9 the running row is the only accented row',
    findAll(tree, (n) => hasClass(n, '__rowButton') && hasClass(n, '__isAccented')).length === 1)
  check('A10 the old rail markup is gone',
    findAll(tree, (n) => hasClass(n, '__railMark') || hasClass(n, '__railTrack')).length === 0)
  check('A11 nothing claims a pending approval without the service',
    findAll(tree, (n) => hasClass(n, '__isWaiting')).length === 0
    && findAll(tree, (n) => String(n.props.title || '').includes('待审批')).length === 0)
  check('A12 the running row wears the rainbow ring', listRings(tree).length === 2)
}

/* --- case B: a list that stays pending offers a retry, then recovers -------- */
{
  let refreshed = 0
  const sessions = { ids: [], byId: {}, phase: 'pending' }
  const view = mount(pageOf(mod, { sessions, workspaces: emptyWorkspaces, onRefresh: () => { refreshed += 1 } }), {})

  const initial = textOf(view.render())
  check('B1 grace period keeps the plain loading copy', initial.includes('正在加载会话列表'))
  check('B2 no retry during the grace period', findAll(view.render(), (n) => hasClass(n, '__retry')).length === 0)

  advance(10_000)
  const stalledTree = view.render()
  const stalledText = textOf(stalledTree)
  const retry = findAll(stalledTree, (n) => hasClass(n, '__retry'))
  check('B3 after the grace period the page says the list is not ready', stalledText.includes('会话列表仍未就绪'))
  check('B4 after the grace period a retry exists', retry.length === 1)
  check('B5 the notice is a status region', findAll(stalledTree, (n) => n.props.role === 'status').length === 1)

  if (retry.length === 1) retry[0].props.onClick()
  check('B6 retry calls sessions.refresh', refreshed === 1, `refreshed=${refreshed}`)
  await tick()
  check('B7 retry returns the button to its idle label', textOf(view.render()).includes('重试'))

  sessions.phase = 'ready'
  sessions.ids = ['r1']
  sessions.byId = { r1: session('r1', '终于到达的会话', { cwd: 'D:/w/b' }) }
  const arrived = textOf(view.render())
  check('B8 the notice clears once the list arrives', !arrived.includes('仍未就绪'))
  check('B9 the arrived Session renders', arrived.includes('终于到达的会话'))
}

/* --- case C: only a subagent runs -> nothing is reported as running -------- */
{
  const sessions = {
    ids: ['run1', 'sub1'],
    byId: {
      run1: session('run1', '父会话', { cwd: 'D:/w/a' }),
      sub1: session('sub1', '子智能体', { running: true, origin: 'subagent', parentId: 'run1' }),
    },
    phase: 'ready',
  }
  const text = textOf(mount(pageOf(mod, { sessions, workspaces: emptyWorkspaces }), {}).render())
  check('C1 a running subagent is not counted', text.includes('0 个进行中'), text.match(/\d+ 个进行中/)?.[0])
}

/* --- case D: pinned Sessions lead the recent list and carry the pin glyph -- */
{
  const sessions = {
    ids: ['newest', 'pinned', 'older'],
    byId: {
      newest: session('newest', '最新但未置顶', { cwd: 'D:/w/a', updatedAt: now }),
      pinned: session('pinned', '旧但已置顶', { cwd: 'D:/w/b', updatedAt: now - 90_000 }),
      older: session('older', '普通旧会话', { cwd: 'D:/w/c', updatedAt: now - 60_000 }),
    },
    phase: 'ready',
  }
  const workspaces = { items: [], archivedSessionIds: [], pinnedSessionIds: ['pinned'] }
  const tree = mount(pageOf(mod, { sessions, workspaces }), {}).render()
  const text = textOf(tree)
  const pinnedAt = text.indexOf('旧但已置顶')
  const newestAt = text.indexOf('最新但未置顶')
  const olderAt = text.indexOf('普通旧会话')
  const titled = findAll(tree, (n) => String(n.props.title || '').includes('已置顶'))

  check('D1 pinned row leads the list', pinnedAt >= 0 && pinnedAt < newestAt, `${pinnedAt} < ${newestAt}`)
  check('D2 unpinned rows keep activity order', newestAt < olderAt, `${newestAt} < ${olderAt}`)
  check('D3 pinned row carries the pin glyph', findAll(tree, (n) => hasClass(n, '__pin')).length === 1)
  check('D4 the pin is announced in the row title', titled.length === 1)
}

/* --- case E: more content matches than the Host returns are reported ------ */
{
  const sessions = {
    ids: ['s1'],
    byId: { s1: session('s1', '命中内容的会话', { cwd: 'D:/w/a' }) },
    phase: 'ready',
  }
  const search = async () => ({ ok: true, value: { items: [{ sessionId: 's1', snippet: 'needle 片段' }], hasMore: true } })
  const { text } = await typeSearch(pageOf(mod, { sessions, workspaces: emptyWorkspaces, search }), 'needle')
  check('E1 content hit renders', text.includes('needle 片段'))
  check('E2 truncation is reported', text.includes('内容命中只列出前 20 条'))
}

/* --- case F: an over-long phrase is clamped before it reaches the Host ---- */
{
  const seen = []
  const sessions = { ids: [], byId: {}, phase: 'ready' }
  const search = async (query) => {
    seen.push(query)
    return { ok: true, value: { items: [], hasMore: false } }
  }
  const { text } = await typeSearch(pageOf(mod, { sessions, workspaces: emptyWorkspaces, search }), 'x'.repeat(800))
  check('F1 the Host receives at most 500 characters', seen.length === 1 && seen[0].length === 500, `got=${seen[0] && seen[0].length}`)
  check('F2 the clamp is explained', text.includes('只用了前 500 个字符'))
}

/* --- case G: a rejected query reads differently from a missing index ------ */
{
  const sessions = { ids: [], byId: {}, phase: 'ready' }
  const rejected = await typeSearch(pageOf(mod, {
    sessions,
    workspaces: emptyWorkspaces,
    search: async () => ({ ok: false, error: { code: 'gateway/bad-request', message: 'nope' } }),
  }), 'whatever')
  check('G1 a rejected query is named as such', rejected.text.includes('这个关键词被拒绝'))

  const missing = await typeSearch(pageOf(mod, {
    sessions,
    workspaces: emptyWorkspaces,
    search: async () => ({ ok: false, error: { code: 'gateway/internal', message: 'no provider' } }),
  }), 'whatever')
  check('G2 a missing content index keeps its own copy', missing.text.includes('内容索引不可用'))
}

/* --- case H: an empty result set renders title and hint ------------------- */
{
  const sessions = {
    ids: ['s1'],
    byId: { s1: session('s1', '无关会话', { cwd: 'D:/w/a' }) },
    phase: 'ready',
  }
  const { text } = await typeSearch(pageOf(mod, {
    sessions,
    workspaces: emptyWorkspaces,
    search: async () => ({ ok: true, value: { items: [], hasMore: false } }),
  }), '没有任何命中')
  check('H1 empty search shows its title', text.includes('没有匹配的会话'))
  check('H2 empty search shows its hint', text.includes('换个关键词试试'))
}

/* --- case I: the display settings keep their structure -------------------- */
{
  const sessions = { ids: [], byId: {}, phase: 'ready' }
  const tree = mount(pageOf(mod, { sessions, workspaces: emptyWorkspaces }), {}).render()
  const body = findAll(tree, (n) => hasClass(n, '__settingsBody'))[0]
  const bodyText = body ? textOf(body) : ''
  check('I1 the settings body contains the accent toggle', bodyText.includes('背景呼吸高亮'))
  check('I2 the settings body contains the sidebar location toggle', bodyText.includes('侧栏会话行'))
  check('I2b the settings body contains the rainbow toggle', bodyText.includes('边框炫彩描边'))
  check('I2c the settings body contains the workspace-spinner toggle', bodyText.includes('工作区名称后'))
  check('I2d the settings body contains the scope choices',
    bodyText.includes('所有运行中会话') && bodyText.includes('仅最近活跃的一个'))
  /* Information architecture: styles, then locations, then scope. */
  const order = ['实时预览', '运行中样式', '显示范围', '显示策略']
    .map((label) => bodyText.indexOf(label))
  check('I10 the panel groups appear in a fixed order',
    order.every((at) => at >= 0) && order.every((at, i) => i === 0 || at > order[i - 1]), JSON.stringify(order))
  check('I11 the panel carries no implementation notes',
    !bodyText.includes('高级与实验性') && !bodyText.includes('data-row-key'))
  check('I12 the preview wears what the switches promise',
    findAll(tree, (n) => hasClass(n, '__previewRow')).length === 1
    && findAll(tree, (n) => hasClass(n, '__previewRow') && hasClass(n, '__rainbowRing')).length === 1)
  const swatchClass = /(^|\s)dsh-session-actively__swatch(\s|$)/
  const swatchNodes = findAll(body || {}, (n) => swatchClass.test(String(n.props.className || '')))
  check('I3 the settings body contains every colour swatch', swatchNodes.length === 6, `got=${swatchNodes.length}`)
  const untranslated = swatchNodes
    .map((node) => String(node.props['aria-label'] || ''))
    .filter((label) => label === '' || label.startsWith('color.'))
  check('I4 every swatch has a translated label', untranslated.length === 0, untranslated.join(','))
  const css = textOf(tree)
  check('I7 the header hint follows the pane width',
    /__hint\s*\{[^}]*text-wrap: pretty/.test(css)
    && !/__hint\s*\{[^}]*max-width/.test(css))
  check('I9 the running tint steps aside on hover',
    /__isAccented:hover::before\s*\{[^}]*opacity: 0/.test(css))
  check('I5 the accent breathes 3.6 s between 55% and 90% opacity',
    /dsh-session-actively-breathe 3\.6s ease-in-out/.test(css)
    && /0%, 100% \{ opacity: 0\.55; \}/.test(css)
    && /50% \{ opacity: 0\.9; \}/.test(css))
  check('I6 the accented row breathes a tinted fill',
    /@keyframes dsh-session-actively-fill-breathe/.test(css)
    && /__isAccented::before\s*\{[^}]*animation: dsh-session-actively-fill-breathe 3\.6s/.test(css))
}

/* --- case J: a blocked approval surfaces as 待审批 ------------------------ */
{
  const sessions = {
    ids: ['blocked', 'busy', 'recent1'],
    byId: {
      blocked: session('blocked', '等着你审批的会话', { running: true, cwd: 'D:/w/a' }),
      busy: session('busy', '正在跑的会话', { running: true, cwd: 'D:/w/b', updatedAt: now - 5_000 }),
      recent1: session('recent1', '空闲会话', { cwd: 'D:/w/c', updatedAt: now - 9_000 }),
    },
    phase: 'ready',
  }
  const pending = storeOf(new Map([
    ['blocked', { kind: 'approval', sessionId: 'blocked', toolName: 'shell' }],
    ['recent1', { kind: 'question', sessionId: 'recent1' }],
  ]))
  const tree = mount(pageOf(mod, { sessions, workspaces: emptyWorkspaces, pending }), {}).render()
  const text = textOf(tree)
  const pills = findAll(tree, (n) => /(^|\s)dsh-session-actively__pill(\s|$)/.test(String(n.props.className || '')))
  const pillText = pills.map((node) => textOf(node.children))
  const waitingDots = findAll(tree, (n) => hasClass(n, '__signalWaiting'))
  const breathingDots = findAll(tree, (n) => hasClass(n, '__breathing'))
  const titled = findAll(tree, (n) => String(n.props.title || '').includes('待审批'))

  check('J1 the blocked row says it needs approval', pillText.includes('待审批'), pillText.join('|'))
  check('J2 the other running row still says running', pillText.includes('运行中'), pillText.join('|'))
  check('J3 the blocked row stops breathing and shows a ring',
    rowsWearing(tree, '__signalWaiting').length === 1 && rowsWearing(tree, '__breathing').length === 1)
  check('J4 the summary counts only approvals', text.includes('1 待审批') && !text.includes('2 待审批'))
  check('J5 the blocked row announces it in its title', titled.length === 1)
  check('J6 the blocked row never spins the rainbow',
    listRings(tree).length === 2
    && findAll(tree, (n) => hasClass(n, '__isWaiting') && hasClass(n, '__rainbowRing')).length === 0)
}

/* --- case K: the rainbow is independent of the accent -------------------- */
{
  const bare = await loadClient({ accent: false, color: 'blue', nativeRows: true, rainbow: true })
  const sessions = {
    ids: ['run1', 'recent1'],
    byId: {
      run1: session('run1', '没有重点色也在跑', { running: true, cwd: 'D:/w/a' }),
      recent1: session('recent1', '空闲会话', { cwd: 'D:/w/b', updatedAt: now - 30_000 }),
    },
    phase: 'ready',
  }
  const tree = mount(pageOf(bare, { sessions, workspaces: emptyWorkspaces }), {}).render()
  check('K1 the rainbow works without the accent', listRings(tree).length === 2)
  check('K2 without the accent there is no dot and no fill',
    findAll(tree, (n) => hasClass(n, '__signal')).length === 0
    && findAll(tree, (n) => hasClass(n, '__rowButton') && hasClass(n, '__isAccented')).length === 0)
  check('K3 the idle row is still undecorated', listRings(tree).length === 2)
}

/* --- case L: opening Display must not push the lists down ---------------- */
{
  const sessions = { ids: [], byId: {}, phase: 'ready' }
  const tree = mount(pageOf(mod, { sessions, workspaces: emptyWorkspaces }), {}).render()
  const css = textOf(tree)
  check('L1 the display panel is an overlay', /__settingsBody\s*\{[^}]*position:\s*absolute/.test(css))
  check('L2 the overlay is anchored to its trigger', /__settings\s*\{[^}]*position:\s*relative/.test(css))
}

/* --- case N: the rainbow can be scoped to the latest active session ------ */
{
  const scoped = await loadClient({
    accent: false,
    color: 'blue',
    nativeRows: true,
    rainbow: true,
    rainbowSidebar: true,
    rainbowLatestOnly: true,
    workspaceSpinner: true,
  })
  const sessions = {
    ids: ['newer', 'older'],
    byId: {
      newer: session('newer', '最新的运行中', { running: true, cwd: 'D:/w/a', updatedAt: now }),
      older: session('older', '较早的运行中', { running: true, cwd: 'D:/w/b', updatedAt: now - 60_000 }),
    },
    phase: 'ready',
  }
  const tree = mount(pageOf(scoped, { sessions, workspaces: emptyWorkspaces }), {}).render()
  const rowButtons = findAll(tree, (n) => hasClass(n, '__rowButton'))
  const ringed = rowButtons.filter((n) => hasClass(n, '__rainbowRing'))
  check('N1 the latest scope leaves exactly one row ringed', ringed.length === 1, `got=${ringed.length}`)
  check('N2 the ringed row is the latest one',
    ringed.length === 1 && String(ringed[0].props.title || '').includes('最新的运行中'))
}

/* --- case O: an archived running Session does not light the icon --------- */
{
  const sessions = {
    ids: ['a'],
    byId: { a: session('a', '运行但已归档', { running: true, cwd: 'D:/w/a' }) },
    phase: 'ready',
  }
  const archived = { items: [], archivedSessionIds: ['a'], pinnedSessionIds: [] }
  const live = { items: [], archivedSessionIds: [], pinnedSessionIds: [] }
  const badgeOn = (workspaces) => findAll(
    mount(iconOf(mod, { sessions, workspaces }), {}).render(),
    (n) => hasClass(n, '__liveBadge'),
  ).length
  check('O1 an archived running Session leaves the icon badge off', badgeOn(archived) === 0)
  check('O2 a visible running Session still lights it', badgeOn(live) === 1)
  const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  check('O3 the glyph is the lavender bubble from the design',
    /M16 4\.5c6 0 10\.5 4 10\.5 9\.1/.test(source)
    && /stopColor: '#E0C3FC'/.test(source)
    && /stopColor: '#B794F4'/.test(source)
    && /stopColor: '#7C3AED'/.test(source))
  /* The shell asks for 20 px and also tells the icon whether its panel is the
   * selected one, so the mark has two states to answer: hover on the row and
   * the selected row. */
  const glyphOf = (props) => findAll(
    mount(iconOf(mod, { sessions, workspaces: live }), props).render(),
    (n) => n.tag === 'svg',
  )[0]
  const idle = glyphOf({ size: 20, active: false })
  const picked = glyphOf({ size: 20, active: true })
  check('O4 the glyph floors at 24 px so its eyes stay apart',
    idle !== undefined && Number(idle.props.width) === 24 && Number(idle.props.height) === 24,
    idle ? idle.props.width : 'missing')
  check('O5 the selected panel marks the glyph',
    picked !== undefined && hasClass(picked, '__bubblePicked')
    && !hasClass(idle, '__bubblePicked'))
  check('O6 hover and selection both scale the glyph',
    /button:hover \.\$\{cls\('bubble'\)\}/.test(source)
    && /\$\{cls\('bubble'\)\}:hover/.test(source)
    && /\$\{cls\('bubblePicked'\)\} \{[\s\S]{0,140}transform: scale\(1\.06\)/.test(source)
    && /\.\$\{cls\('bubblePicked'\)\} \{[^}]*\}/.test(source)
    && !/drop-shadow/.test(source))
  /* The bundle's own icon must wear the same mark as the sidebar entry. */
  const iconFile = readFileSync(new URL('../icon.svg', import.meta.url), 'utf8')
  check('O7 the plugin icon is the same bubble',
    iconFile.includes('M16 4.5c6 0 10.5 4 10.5 9.1')
    && iconFile.includes('#E0C3FC')
    && iconFile.includes('#7C3AED'))
}

/* --- case P: a blocked newest Session must not swallow the ring slot ----- */
{
  const blocked = await loadClient({
    accent: false,
    color: 'blue',
    nativeRows: true,
    rainbow: true,
    rainbowSidebar: true,
    rainbowLatestOnly: true,
    workspaceSpinner: true,
  })
  const sessions = {
    ids: ['newest', 'older'],
    byId: {
      newest: session('newest', '最新但待审批', { running: true, cwd: 'D:/w/a', updatedAt: now }),
      older: session('older', '次新的运行中', { running: true, cwd: 'D:/w/b', updatedAt: now - 30_000 }),
    },
    phase: 'ready',
  }
  const pending = storeOf(new Map([['newest', { kind: 'approval', sessionId: 'newest' }]]))
  const tree = mount(pageOf(blocked, { sessions, workspaces: emptyWorkspaces, pending }), {}).render()
  const ringed = findAll(tree, (n) => hasClass(n, '__rowButton') && hasClass(n, '__rainbowRing'))
  check('P1 a blocked newest Session hands the ring to the next one', ringed.length === 1, `got=${ringed.length}`)
  check('P2 the next newest row is the one ringed',
    ringed.length === 1 && String(ringed[0].props.title || '').includes('次新的运行中'))
}

/* --- case S: the 1.3.2 settings blob migrates into the grouped panel ----- */
{
  const legacy = await loadClient({
    accent: true,
    color: 'blue',
    nativeRows: false,
    rainbow: false,
    rainbowSidebar: false,
    rainbowLatestOnly: true,
    workspaceSpinner: true,
  })
  const sessions = {
    ids: ['a', 'b'],
    byId: {
      a: session('a', '第一条', { running: true, cwd: 'D:/w/a', updatedAt: now }),
      b: session('b', '第二条', { running: true, cwd: 'D:/w/b', updatedAt: now - 1_000 }),
    },
    phase: 'ready',
  }
  const tree = mount(pageOf(legacy, { sessions, workspaces: emptyWorkspaces }), {}).render()
  check('S1 the two old sidebar switches fold into one location', toggleState(tree, '侧栏会话行') === false)
  check('S2 the old latest-only switch becomes the scope', toggleState(tree, '仅最近活跃的一个') === true)
  check('S3 the migrated scope also narrows the accent fill',
    rowsWearing(tree, '__isAccented').length === 1)
}

/* --- case T: the location switches gate every consumer ------------------- */
{
  const pageOff = await loadClient({
    accent: true,
    color: 'blue',
    rainbow: true,
    showPage: false,
    showSidebarRows: true,
    showIcon: true,
    workspaceSpinner: true,
    scope: 'all',
  })
  const sessions = {
    ids: ['run1'],
    byId: { run1: session('run1', '页面关掉也在跑', { running: true, cwd: 'D:/w/a' }) },
    phase: 'ready',
  }
  const tree = mount(pageOf(pageOff, { sessions, workspaces: emptyWorkspaces }), {}).render()
  check('T1 turning the page location off leaves every list row plain',
    rowsWearing(tree, '__isAccented').length === 0 && listRings(tree).length === 0)

  const iconOff = await loadClient({
    accent: true,
    color: 'blue',
    rainbow: false,
    showPage: true,
    showSidebarRows: true,
    showIcon: false,
    workspaceSpinner: true,
    scope: 'all',
  })
  const iconTree = mount(iconOf(iconOff, { sessions, workspaces: emptyWorkspaces }), {}).render()
  check('T2 turning the icon location off drops its live badge',
    findAll(iconTree, (n) => hasClass(n, '__liveBadge')).length === 0)
}

/* --- case U: timers and completion chips --------------------------------- */
{
  const status = storeOf(new Map([['done1', { completionUnread: true }]]))
  const sessions = {
    ids: ['done1', 'run1'],
    byId: {
      done1: session('done1', '刚答完的会话', { running: true, cwd: 'D:/w/a' }),
      run1: session('run1', '正在跑的会话', { running: true, cwd: 'D:/w/a' }),
    },
    phase: 'ready',
  }
  const tree = mount(pageOf(mod, { sessions, workspaces: emptyWorkspaces, status }), {}).render()
  const chips = findAll(tree, (n) => hasClass(n, '__chip'))
  check('U1 a just-finished Session carries one chip', chips.length === 1
    && textOf(chips[0].children).includes('刚完成'), chips.map((c) => textOf(c.children)).join('|'))
  const pillTexts = findAll(tree, (n) => hasClass(n, '__pill')).map((n) => textOf(n.children))
  check('U2 a run younger than a minute shows no fake duration',
    pillTexts.every((text) => !text.includes('·')), pillTexts.join('|'))

  const failed = mount(pageOf(mod, {
    sessions: {
      ids: ['bad1'],
      byId: { bad1: session('bad1', '失败的会话', { running: false, cwd: 'D:/w/a' }) },
      phase: 'ready',
    },
    workspaces: emptyWorkspaces,
    status: storeOf(new Map([['bad1', { completionFailed: true }]])),
  }), {}).render()
  check('U3 a failed Session is marked as failed',
    findAll(failed, (n) => hasClass(n, '__chipFailed')).length === 1)
}

/* --- case V: the optional info toggles really remove the extras ---------- */
{
  const plain = await loadClient({
    accent: false,
    color: 'blue',
    rainbow: false,
    showPage: true,
    showSidebarRows: true,
    showIcon: true,
    workspaceSpinner: true,
    scope: 'all',
    showTimers: false,
    showCompletion: false,
    showActions: false,
  })
  const sessions = {
    ids: ['done1', 'run1'],
    byId: {
      done1: session('done1', '刚答完的会话', { running: true, cwd: 'D:/w/a' }),
      run1: session('run1', '正在跑的会话', { running: true, cwd: 'D:/w/a' }),
    },
    phase: 'ready',
  }
  const tree = mount(pageOf(plain, {
    sessions,
    workspaces: emptyWorkspaces,
    status: storeOf(new Map([['done1', { completionUnread: true }]])),
  }), {}).render()
  check('V1 turning the extras off removes chips and actions',
    findAll(tree, (n) => hasClass(n, '__chip')).length === 0
    && findAll(tree, (n) => hasClass(n, '__rowMore')).length === 0)
  check('V2 the stored off state shows up in the panel',
    toggleState(tree, '显示运行 / 等待时长') === false)
}

/* --- case W: inline actions call the app's own controllers --------------- */
{
  const calls = []
  const sessions = {
    ids: ['run1'],
    byId: { run1: session('run1', '待处理的会话', { running: true, cwd: 'D:/w/a' }) },
    phase: 'ready',
  }
  const page = mount(pageOf(mod, { sessions, workspaces: emptyWorkspaces, calls }), {})
  const tree = page.render()
  const more = findAll(tree, (n) => hasClass(n, '__rowMore'))
  check('W1 a row offers one ⋯ menu trigger', more.length === 1, `got=${more.length}`)
  if (more[0]) more[0].props.onClick({ stopPropagation() {} })
  const opened = page.render()
  const items = findAll(opened, (n) => hasClass(n, '__rowMenuItem'))
  check('W2 the menu carries pin, archive and copy', items.length === 3, `got=${items.length}`)
  const pin = items.find((node) => textOf(node.children) === '置顶会话')
  if (pin) pin.props.onClick()
  page.render()
  check('W3 pin reaches the workspace controller',
    calls.some(([name, id]) => name === 'pinSession' && id === 'run1'), JSON.stringify(calls))
  const again = findAll(page.render(), (n) => hasClass(n, '__rowMore'))[0]
  if (again) again.props.onClick({ stopPropagation() {} })
  const archive = findAll(page.render(), (n) => hasClass(n, '__rowMenuItem'))
    .find((node) => textOf(node.children) === '归档会话')
  if (archive) archive.props.onClick()
  page.render()
  check('W4 archive reaches the workspace controller',
    calls.some(([name, id]) => name === 'archiveSession' && id === 'run1'), JSON.stringify(calls))
}

/* --- case X: the windowed list only mounts a slice ----------------------- */
{
  const wide = await loadClient({
    accent: false,
    color: 'blue',
    rainbow: false,
    showPage: true,
    showSidebarRows: true,
    showIcon: true,
    workspaceSpinner: true,
    scope: 'all',
    virtualize: true,
    showActions: false,
    range: 'all',
  })
  const big = { ids: [], byId: {}, phase: 'ready' }
  for (let i = 0; i < 60; i += 1) {
    const id = 'many' + i
    big.ids.push(id)
    big.byId[id] = session(id, '会话 ' + i, { cwd: 'D:/w/x', updatedAt: now - i * 1000 })
  }
  const page = mount(pageOf(wide, { sessions: big, workspaces: emptyWorkspaces }), {})
  const first = page.render()
  const expand = findAll(first, (n) => hasClass(n, '__more'))[0]
  if (expand) expand.props.onClick()
  const tree = page.render()
  check('X1 the windowed list mounts its viewport',
    findAll(tree, (n) => hasClass(n, '__vport')).length === 1)
  check('X2 only a window of rows exists in the DOM',
    findAll(tree, (n) => hasClass(n, '__rowButton')).length < 60,
    String(findAll(tree, (n) => hasClass(n, '__rowButton')).length))
}

/* --- case Y: the time range filters the recent list ---------------------- */
{
  const old = now - 10 * 86_400_000
  const sessions = {
    ids: ['today1', 'old1'],
    byId: {
      today1: session('today1', '今天的会话', { cwd: 'D:/w/a', updatedAt: now - 60_000 }),
      old1: session('old1', '十天前的会话', { cwd: 'D:/w/a', updatedAt: old }),
    },
    phase: 'ready',
  }
  const today = await loadClient({
    accent: false, color: 'blue', rainbow: false, showPage: true, showSidebarRows: true,
    showIcon: true, workspaceSpinner: true, scope: 'all', range: 'today',
  })
  const tree = mount(pageOf(today, { sessions, workspaces: emptyWorkspaces }), {}).render()
  const titles = findAll(tree, (n) => hasClass(n, '__rowButton')).map((n) => String(n.props.title || ''))
  check('Y1 today keeps only today', titles.length === 1 && titles[0].includes('今天的会话'), titles.join('|'))
  check('Y2 the range is a chip row, not a native select',
    findAll(tree, (n) => n.tag === 'select').length === 0
    && findAll(tree, (n) => hasExactClass(n, 'rangeChip')).length === 5
    && findAll(tree, (n) => hasExactClass(n, 'rangeChipOn')).length === 1,
    `chips=${findAll(tree, (n) => hasExactClass(n, 'rangeChip')).length}`)

  const all = await loadClient({
    accent: false, color: 'blue', rainbow: false, showPage: true, showSidebarRows: true,
    showIcon: true, workspaceSpinner: true, scope: 'all', range: 'all',
  })
  const allTree = mount(pageOf(all, { sessions, workspaces: emptyWorkspaces }), {}).render()
  check('Y3 all time restores both rows',
    findAll(allTree, (n) => hasClass(n, '__rowButton')).length === 2)

  const iso = (ms) => {
    const date = new Date(ms)
    const pad = (value) => String(value).padStart(2, '0')
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
  }
  const custom = await loadClient({
    accent: false, color: 'blue', rainbow: false, showPage: true, showSidebarRows: true,
    showIcon: true, workspaceSpinner: true, scope: 'all', range: 'custom',
    rangeFrom: iso(old), rangeTo: iso(old),
  })
  const customTree = mount(pageOf(custom, { sessions, workspaces: emptyWorkspaces }), {}).render()
  const customTitles = findAll(customTree, (n) => hasClass(n, '__rowButton')).map((n) => String(n.props.title || ''))
  check('Y4 a custom range picks exactly those days',
    customTitles.length === 1 && customTitles[0].includes('十天前的会话'), customTitles.join('|'))
  check('Y5 a custom range opens its date inputs',
    findAll(customTree, (n) => n.tag === 'input' && n.props.type === 'date').length === 2)

  const clearPage = mount(pageOf(today, { sessions, workspaces: emptyWorkspaces }), {})
  const clearTree = clearPage.render()
  const clear = findAll(clearTree, (n) => hasClass(n, '__filterClear'))[0]
  if (clear) clear.props.onClick()
  const cleared = clearPage.render()
  check('Y6 clearing the filter returns to all time',
    findAll(cleared, (n) => hasClass(n, '__filterClear')).length === 0
    && findAll(cleared, (n) => hasClass(n, '__rowButton')).length === 2)
}

/* --- case Z: the archived section can restore --------------------------- */
{
  const archived = await loadClient({
    accent: false, color: 'blue', rainbow: false, showPage: true, showSidebarRows: true,
    showIcon: true, workspaceSpinner: true, scope: 'all', showArchived: true,
  })
  const calls = []
  const sessions = {
    ids: ['a1'],
    byId: { a1: session('a1', '归档的会话', { cwd: 'D:/w/a', updatedAt: now - 3_600_000 }) },
    phase: 'ready',
  }
  const workspaces = { items: [], archivedSessionIds: ['a1'], pinnedSessionIds: [] }
  const page = mount(pageOf(archived, { sessions, workspaces, calls }), {})
  const tree = page.render()
  check('Z1 the archived section is listed', textOf(tree).includes('已归档 1 个'))
  const restore = findAll(tree, (n) => hasClass(n, '__archivedRestore'))[0]
  if (restore) restore.props.onClick({ stopPropagation() {} })
  page.render()
  check('Z2 restore calls the workspace controller',
    calls.some(([name, id]) => name === 'unarchiveSession' && id === 'a1'), JSON.stringify(calls))
}

/* --- case Q: an older stored settings blob keeps the new defaults -------- */
{
  const upgraded = await loadClient({ rainbow: true })
  const sessions = { ids: [], byId: {}, phase: 'ready' }
  const tree = mount(pageOf(upgraded, { sessions, workspaces: emptyWorkspaces }), {}).render()
  const boxes = findAll(tree, (n) => n.tag === 'input' && n.props.type === 'checkbox')
  const states = boxes.map((box) => box.props.checked === true)
  const radios = findAll(tree, (n) => n.tag === 'input' && n.props.type === 'radio')
  check('Q1 the checkboxes render in a stable order', states.length === 12, `got=${states.length}`)
  check('Q2 missing keys fall back to their defaults',
    JSON.stringify(states) === JSON.stringify([false, true, true, true, true, true, true, true, true, false, false, false]),
    JSON.stringify(states))
  check('Q3 the scope is a two-way radio group', radios.length === 2
    && radios.filter((radio) => radio.props.checked === true).length === 1)
}

/* --- case R: a corrupt settings blob never breaks the page -------------- */
{
  const corrupt = await loadClient('{not json', true)
  const sessions = { ids: [], byId: {}, phase: 'ready' }
  const tree = mount(pageOf(corrupt, { sessions, workspaces: emptyWorkspaces }), {}).render()
  const boxes = findAll(tree, (n) => n.tag === 'input' && n.props.type === 'checkbox')
  check('R1 corrupt storage falls back to defaults', boxes.length === 12 && boxes[0].props.checked === false)
}

/* --- case AA: grouping by workspace ------------------------------------- */
{
  const grouped = await loadClient({
    accent: false, color: 'blue', rainbow: false, showPage: true, showSidebarRows: true,
    showIcon: true, workspaceSpinner: true, scope: 'all', groupByWorkspace: true, showActions: false,
  })
  const sessions = {
    ids: ['a', 'b', 'r1'],
    byId: {
      a: session('a', '下载区的会话', { cwd: 'D:/w/a', updatedAt: now - 1_000 }),
      b: session('b', '实验区的会话', { cwd: 'D:/w/b', updatedAt: now - 2_000 }),
      r1: session('r1', '正在跑的会话', { running: true, cwd: 'D:/w/a' }),
    },
    phase: 'ready',
  }
  const workspaces = {
    items: [
      { workspaceId: 'w1', title: '下载区', sessionIds: ['a'] },
      { workspaceId: 'w2', title: '实验区', sessionIds: ['b'] },
    ],
    archivedSessionIds: [],
    pinnedSessionIds: [],
  }
  const tree = mount(pageOf(grouped, { sessions, workspaces }), {}).render()
  const headers = findAll(tree, (n) => hasClass(n, '__groupRow')).map((n) => textOf(n.children))
  check('AA1 rows are grouped under workspace headers', headers.length === 2, headers.join('|'))
  check('AA2 both workspace names show up',
    headers.some((text) => text.includes('下载区')) && headers.some((text) => text.includes('实验区')))
}

/* --- case AB: group mode drops the duplicate workspace column ------------ */
{
  const grouped = await loadClient({
    accent: false, color: 'blue', rainbow: false, showPage: true, showSidebarRows: true,
    showIcon: true, workspaceSpinner: true, scope: 'all', groupByWorkspace: true, showActions: false,
  })
  const sessions = {
    ids: ['a', 'b', 'r1'],
    byId: {
      a: session('a', '下载区的会话', { cwd: 'D:/w/a', updatedAt: now - 1_000 }),
      b: session('b', '实验区的会话', { cwd: 'D:/w/b', updatedAt: now - 2_000 }),
      r1: session('r1', '正在跑的会话', { running: true, cwd: 'D:/w/a' }),
    },
    phase: 'ready',
  }
  const workspaces = {
    items: [
      { workspaceId: 'w1', title: '下载区', sessionIds: ['a'] },
      { workspaceId: 'w2', title: '实验区', sessionIds: ['b'] },
    ],
    archivedSessionIds: [],
    pinnedSessionIds: [],
  }
  const page = mount(pageOf(grouped, { sessions, workspaces }), {})
  const tree = page.render()
  check('AB1 grouped rows keep the workspace column',
    findAll(tree, (n) => hasClass(n, '__cellWorkspace')).length === 3,
    `cells=${findAll(tree, (n) => hasClass(n, '__cellWorkspace')).length} rows=${findAll(tree, (n) => hasClass(n, '__rowButton')).length}`)
  check('AB2 every header keeps the workspace column',
    findAll(tree, (n) => hasClass(n, '__rowHeader')).every((n) => textOf(n.children).includes('工作区')))
  check('AB3 the group count sits inside the header button',
    findAll(tree, (n) => hasClass(n, '__groupToggle')).every((n) => /\d/.test(textOf(n.children))))
  check('AB3b running rows are never wrapped in a group band',
    findAll(tree, (n) => hasClass(n, '__groupRow')).length === 2)
  check('AB3c the view switch is explicit',
    findAll(tree, (n) => hasClass(n, '__viewBtn')).length === 2
    && findAll(tree, (n) => hasClass(n, '__viewBtnOn')).length === 1)

  const caret = findAll(tree, (n) => hasClass(n, '__groupToggle'))[0]
  if (caret) caret.props.onClick()
  const collapsed = page.render()
  check('AB4 collapsing a group hides exactly its rows',
    findAll(collapsed, (n) => hasClass(n, '__rowButton')).length === 2)
  check('AB5 a collapsed group is remembered in the settings',
    toggleState(collapsed, '按工作区分组') === true
    && findAll(collapsed, (n) => hasClass(n, '__groupCaret')).some((n) => textOf(n.children) === '▸'))

  /* Group 0 is collapsed above, so drill into the group that is still open. */
  const only = findAll(collapsed, (n) => hasClass(n, '__groupOnly'))[1]
  if (only) only.props.onClick()
  const filtered = page.render()
  check('AB6 "only this workspace" applies the filter',
    findAll(filtered, (n) => hasClass(n, '__filterChip')).length === 1
    && findAll(filtered, (n) => hasClass(n, '__rowButton')).length === 1)
}

/* --- case AC: the workspace filter is multi-select and reversible -------- */
{
  const plain = await loadClient({
    accent: false, color: 'blue', rainbow: false, showPage: true, showSidebarRows: true,
    showIcon: true, workspaceSpinner: true, scope: 'all', showActions: false,
  })
  const sessions = {
    ids: ['a', 'b'],
    byId: {
      a: session('a', '下载区的会话', { cwd: 'D:/w/a', updatedAt: now - 1_000 }),
      b: session('b', '实验区的会话', { cwd: 'D:/w/b', updatedAt: now - 2_000 }),
    },
    phase: 'ready',
  }
  const workspaces = {
    items: [
      { workspaceId: 'w1', title: '下载区', sessionIds: ['a'] },
      { workspaceId: 'w2', title: '实验区', sessionIds: ['b'] },
    ],
    archivedSessionIds: [],
    pinnedSessionIds: [],
  }
  const page = mount(pageOf(plain, { sessions, workspaces }), {})
  const tree = page.render()
  check('AC1 no native select anywhere', findAll(tree, (n) => n.tag === 'select').length === 0)
  const details = findAll(tree, (n) => hasClass(n, '__wsFilter'))[0]
  if (details) details.props.onToggle({ currentTarget: { open: true } })
  const open = page.render()
  const options = findAll(open, (n) => hasExactClass(n, 'wsOption'))
  check('AC2 the popover lists workspaces with counts', options.length === 2
    && options.every((n) => /\d/.test(textOf(n.children))), String(options.length))
  const wsValue = () => {
    const node = findAll(page.render(), (n) => hasClass(n, '__wsFilterValue'))[0]
    return node ? textOf(node.children) : ''
  }
  check('AC2b with no filter the button says "All (2)"', wsValue() === '全部（2）', wsValue())
  const box = findAll(options[0], (n) => n.tag === 'input')[0]
  const firstTitle = textOf(findAll(options[0], (n) => hasClass(n, '__wsOptionName'))[0].children)
  if (box) box.props.onChange({ target: { checked: true } })
  const filtered = page.render()
  check('AC3 picking a workspace narrows both lists',
    findAll(filtered, (n) => hasClass(n, '__rowButton')).length === 1)
  check('AC3b a partial choice names the workspace', wsValue() === firstTitle, `${wsValue()} vs ${firstTitle}`)
  check('AC4 the filter strip shows a removable chip and a count',
    findAll(filtered, (n) => hasClass(n, '__filterChip')).length === 1
    && textOf(filtered).includes('显示 1 / 2'))
  const clearAll = findAll(filtered, (n) => hasClass(n, '__filterClearAll'))[0]
  if (clearAll) clearAll.props.onClick()
  const cleared = page.render()
  check('AC5 clearing brings every row back',
    findAll(cleared, (n) => hasClass(n, '__rowButton')).length === 2
    && findAll(cleared, (n) => hasClass(n, '__filterBar')).length === 0)
  const selectAll = findAll(cleared, (n) => hasClass(n, '__wsFilterBtn'))[0]
  if (selectAll) selectAll.props.onClick()
  const allChosen = page.render()
  check('AC6 selecting every workspace means no filter', wsValue() === '全部（2）'
    && findAll(allChosen, (n) => hasClass(n, '__filterBar')).length === 0, wsValue())
}

/* --- case AD: the grouped child rows step in under their band ------------ */
{
  const grouped = await loadClient({
    accent: false, color: 'blue', rainbow: false, showPage: true, showSidebarRows: true,
    showIcon: true, workspaceSpinner: true, scope: 'all', groupByWorkspace: true, showActions: false,
  })
  const sessions = {
    ids: ['a', 'b'],
    byId: {
      a: session('a', '下载区的会话', { cwd: 'D:/w/a', updatedAt: now - 1_000 }),
      b: session('b', '实验区的会话', { cwd: 'D:/w/b', updatedAt: now - 2_000 }),
    },
    phase: 'ready',
  }
  const workspaces = {
    items: [
      { workspaceId: 'w1', title: '下载区', sessionIds: ['a'] },
      { workspaceId: 'w2', title: '实验区', sessionIds: ['b'] },
    ],
    archivedSessionIds: [],
    pinnedSessionIds: [],
  }
  const tree = mount(pageOf(grouped, { sessions, workspaces }), {}).render()
  check('AD1 grouped child rows are indented',
    findAll(tree, (n) => hasClass(n, '__cellIndent')).length === 2)
  check('AD2 every workspace cell renders the plain name',
    findAll(tree, (n) => hasClass(n, '__cellWorkspace'))
      .every((cell) => findAll(cell, (n) => hasClass(n, '__wsName')).length === 1))
  check('AD3 the workspace name is not bracketed',
    findAll(tree, (n) => hasClass(n, '__wsName')).every((node) => !/^\[/.test(textOf(node.children)))
    && findAll(tree, (n) => hasClass(n, '__groupCount')).every((node) => /^\[\d+\]$/.test(textOf(node.children))))
  check('AD5 both tables share one four-track grid',
    findAll(tree, (n) => hasClass(n, '__rowHeader')).every((header) =>
      findAll(header, (n) => hasClass(n, '__cell')).length === 4))
  check('AD4 every session row carries the chat glyph',
    findAll(tree, (n) => hasClass(n, '__rowButton')).every((row) =>
      findAll(row, (n) => hasClass(n, '__chatIcon')).length === 1))
}

/* --- case M: the sidebar workspace row spins while a member runs --------- */
{
  const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  check('M1 the paint reads running workspaces from the pure helper',
    /const runningWorkspaces = runningWorkspaceIds\(/.test(source))
  check('M5 workspace ids are read from workspaceId, not id',
    /workspace\.workspaceId !== undefined \? workspace\.workspaceId : workspace\.id/.test(source))
  check('M2 the spinner hangs off the name text, not the name column',
    source.includes('NATIVE_WORKSPACE_ATTR}] > span:nth-child(3) > span:first-child::after'))
  check('M3 the spinner is a rotating rainbow ring',
    /@keyframes dsh-session-actively-spin/.test(source)
    && /dsh-session-actively-spin 1\.1s linear infinite/.test(source)
    && source.includes('#bb6aef 88%'))
  check('M4 the spinner has its own switch',
    /const spinnerOn = \(\) => currentSettings\.workspaceSpinner !== false/.test(source)
    && /spinning && \(workspaceId === ''/.test(source))
  check('M6 the sidebars markers are attributes, not classes',
    /const NATIVE_ATTR = 'data-dsa-accent'/.test(source)
    && /toggleAttribute\(NATIVE_ATTR, fill\)/.test(source))
  check('M7 entering the page asks for an immediate repaint',
    /requestNativeRepaint = run/.test(source) && /requestNativeRepaint\(\)/.test(source))
  check('M8 fresh rows are decorated inside the mutation callback',
    /new MutationObserver\(\(\) => \{[\s\S]{0,40}run\(\)/.test(source))
  check('M9 the rainbow has sidebar and scope switches',
    /currentSettings\.showSidebarRows !== false/.test(source)
    && /const latestOnly = settings\.scope === 'latest'/.test(source)
    && /!latestOnly \|\| sessionId === latestRunningId/.test(source))
  check('M10 the sidebar tint steps aside on hover and selection',
    /aria-selected="true"\]::before/.test(source)
    && source.includes('${NATIVE_ATTR}]:hover::before')
    && /animation: none;\s*\n\s*opacity: 0;/.test(source))
  check('M11 sidebar rings skip approval rows and the slash key checks visibility',
    /!waitingIds\.has\(sessionId\)/.test(source)
    && /waitingIds\.has\(sessionId\)\) continue/.test(source)
    && /input\.offsetParent === null\) return/.test(source))
  check('M12 the timer only appears once it means something',
    /elapsed >= 60_000 \? formatSpan\(t, elapsed\) : ''/.test(source)
    && /spans\.current\.waiting\.get\(summary\.id\)/.test(source))
  check('M13 the row menu trigger never overlaps the activity text',
    /\$\{cls\('cellActivity'\)\} \{ padding-right: 24px; \}/.test(source)
    && /\$\{cls\('rowMenu'\)\} \{[\s\S]{0,400}background: var\(--dsw-alias-bg-overlay\)/.test(source))
  check('M14 the group header keeps its own height and rule',
    /\$\{cls\('groupRow'\)\} \{[\s\S]{0,200}min-height: 34px/.test(source)
    && /\$\{cls\('groupRow'\)\} \{[\s\S]{0,260}border-bottom: 1px solid/.test(source)
    && /\$\{cls\('cellIndent'\)\} \{[\s\S]{0,160}padding-left: 20px/.test(source))
  check('M15 the band and icons carry real colours in both themes',
    /--dsa-band-line: #eef2f7;/.test(source)
    && /--dsa-band-line: #2c2e36;/.test(source)
    && /\$\{cls\('groupRow'\)\} \{[\s\S]{0,260}background: transparent;/.test(source)
    && /--dsa-title: #1f2937;/.test(source)
    && /--dsa-folder: #e8a33d;/.test(source)
    && /--dsa-folder: #f0b860;/.test(source)
    && /--dsa-chat: #a78bfa;/.test(source)
    && /--dsa-chat: #b9a6ff;/.test(source)
    && /body\[data-ds-dark-theme\] \.\$\{ROOT_CLASS\} \{/.test(source)
    && /--dsa-title: #f3f4f6;/.test(source))
  check('M16 both row glyphs are filled, not outlined',
    /className: cls\('groupIcon'\)[\s\S]{0,120}fill: 'currentColor'/.test(source)
    && /className: cls\('chatIcon'\)[\s\S]{0,120}fill: 'currentColor'/.test(source))
}

/* --- case AE: the Settings section carries the same switches ------------- */
{
  const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  const { ctx, registrations } = makeCtx({
    sessions: { ids: [], byId: {}, workspaces: emptyWorkspaces },
    workspaces: emptyWorkspaces,
  })
  mod.apply(ctx)
  const section = registrations.find((entry) => entry.options.name === 'settings.section')
  check('AE1 the settings section is registered', section !== undefined)
  check('AE2 the section keeps its own id, order and lazily read label',
    section !== undefined
    && section.options.id === 'dsh-session-actively'
    && section.options.order === 130
    && section.options.label() === '会话活跃')
  check('AE3 the section has a navigation icon addressed by the same id',
    registrations.some((entry) => entry.options.name === 'settings.section.icon'
      && entry.options.id === 'dsh-session-actively'))
  check('AE4 both surfaces render one shared form component',
    (source.match(/h\(DisplaySettingsForm, \{ t, settings, scheme/g) || []).length === 2)
  check('AE4b the section uses its own radio group name',
    /scopeName: 'dsa-scope-section'/.test(source)
    && (source.match(/name: scopeName,/g) || []).length === 2)
  const tree = mount(section.Component, {}).render()
  const text = textOf(tree)
  check('AE5 the section offers every display switch',
    text.includes('背景呼吸高亮') && text.includes('边框炫彩描边') && text.includes('工作区名称后'))
  check('AE6 the section says the two surfaces share one store',
    text.includes('同一份偏好') && text.includes('localStorage'))
  check('AE7 the section renders the same live preview',
    findAll(tree, (n) => hasClass(n, '__previewRow')).length === 1
    && findAll(tree, (n) => hasClass(n, '__previewRow') && hasClass(n, '__rainbowRing')).length === 1)
  check('AE8 the section is a settings page, not the full-height page',
    findAll(tree, (n) => hasClass(n, '__sectionPage')).length === 1
    && findAll(tree, (n) => hasClass(n, '__sectionTitle')).length === 1)
}

/* --- case AF: reset asks first, then reports what it restored ------------ */
{
  const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  const fixtures = () => ({
    sessions: { ids: [], byId: {}, phase: 'ready' },
    workspaces: emptyWorkspaces,
  })
  const { ctx, registrations } = makeCtx(fixtures())
  mod.apply(ctx)
  const section = registrations.find((entry) => entry.options.name === 'settings.section')
  const view = mount(section.Component, {})
  let tree = view.render()
  const trigger = findAll(tree, (n) => hasClass(n, '__resetButton'))[0]
  check('AF1 the Settings page offers the reset trigger',
    trigger !== undefined && textOf(trigger.children).includes('恢复默认'),
    trigger ? textOf(trigger.children) : 'missing')
  /* Both surfaces render the same form, so the page panel offers it too. */
  const pageTrigger = findAll(mount(pageOf(mod, fixtures()), {}).render(), (n) => hasClass(n, '__resetButton'))
  check('AF2 the page panel offers the same trigger', pageTrigger.length === 1)
  /* Asking must not change anything yet. */
  if (trigger) trigger.props.onClick()
  tree = view.render()
  const dialog = findAll(tree, (n) => hasClass(n, '__resetCard'))[0]
  check('AF3 the trigger opens a confirmation instead of resetting',
    dialog !== undefined && toggleState(tree, '背景呼吸高亮') === true)
  check('AF4 the confirmation states the consequence',
    dialog !== undefined && textOf(dialog.children).includes('不能撤销'))
  const cancel = findAll(tree, (n) => hasClass(n, '__resetCancel'))[0]
  if (cancel) cancel.props.onClick()
  tree = view.render()
  check('AF5 cancelling keeps every setting',
    findAll(tree, (n) => hasClass(n, '__resetCard')).length === 0
    && toggleState(tree, '背景呼吸高亮') === true)
  /* Ask again and confirm: one store write restores every default. */
  findAll(tree, (n) => hasClass(n, '__resetButton'))[0].props.onClick()
  tree = view.render()
  findAll(tree, (n) => hasClass(n, '__resetGo'))[0].props.onClick()
  tree = view.render()
  check('AF6 confirming restores every switch', toggleState(tree, '背景呼吸高亮') === false)
  check('AF7 the preview follows the reset',
    findAll(tree, (n) => hasClass(n, '__previewRow') && hasClass(n, '__isAccented')).length === 0)
  const toast = findAll(tree, (n) => hasClass(n, '__resetToast'))[0]
  check('AF8 a short notice names what was restored',
    toast !== undefined && textOf(toast.children).includes('已恢复')
    && textOf(toast.children).includes('背景呼吸高亮'))
  /* The page's own panel renders from the same store, so a reset made in
   * Settings must already be visible there without any extra call. */
  const pageTree = mount(pageOf(mod, fixtures()), {}).render()
  check('AF9 the page panel reads the same store after the reset',
    findAll(pageTree, (n) => hasClass(n, '__previewRow') && hasClass(n, '__isAccented')).length === 0)
  check('AF10 the reset is a normal store write, not a second store',
    /function resetSettings\(\) \{[\s\S]{0,420}updateSettings\(/.test(source)
    && (source.match(/localStorage\.setItem\(SETTINGS_KEY/g) || []).length === 1)
  /* Undo puts back exactly what the reset replaced. */
  const undo = findAll(tree, (n) => hasClass(n, '__resetUndo'))[0]
  check('AF11 the notice offers an undo',
    undo !== undefined && textOf(undo.children).includes('撤销'))
  if (undo) undo.props.onClick()
  tree = view.render()
  check('AF12 undo restores the previous values',
    toggleState(tree, '背景呼吸高亮') === true
    && findAll(tree, (n) => hasClass(n, '__previewRow') && hasClass(n, '__isAccented')).length === 1)
  const undoneToast = findAll(tree, (n) => hasClass(n, '__resetToast'))[0]
  check('AF13 the notice confirms the undo',
    undoneToast !== undefined && textOf(undoneToast.children).includes('原来的设置')
    && findAll(tree, (n) => hasClass(n, '__resetUndo')).length === 0)
  /* One more reset changes something again; the next has nothing to do. */
  const confirmReset = () => {
    findAll(tree, (n) => hasClass(n, '__resetButton'))[0].props.onClick()
    tree = view.render()
    findAll(tree, (n) => hasClass(n, '__resetGo'))[0].props.onClick()
    tree = view.render()
  }
  confirmReset()
  confirmReset()
  const idleToast = findAll(tree, (n) => hasClass(n, '__resetToast'))[0]
  check('AF14 a reset with nothing to restore says so and offers no undo',
    idleToast !== undefined && textOf(idleToast.children).includes('已经是默认值')
    && findAll(tree, (n) => hasClass(n, '__resetUndo')).length === 0)
  /* The notice is a courtesy: it leaves on its own. */
  advance(6000)
  tree = view.render()
  check('AF15 the notice disappears on its own',
    findAll(tree, (n) => hasClass(n, '__resetToast')).length === 0)
  check('AF16 one Escape closes only the confirmation',
    /window\.addEventListener\('keydown', onKeyDown, true\)/.test(source)
    && /event\.stopPropagation\(\)/.test(source))
  /* The notice appears where the eye already is: the viewport centre, the same
   * spot the confirmation used. A bottom-edge notice sits behind the composer. */
  const toastRule = source.match(/\.\$\{cls\('resetToast'\)\} \{([\s\S]*?)\n\}/)
  const toastCss = toastRule ? toastRule[1] : ''
  check('AF17 the notice is centred, not pinned to the bottom edge',
    /top:\s*50%/.test(toastCss)
    && /left:\s*50%/.test(toastCss)
    && /transform:\s*translate\(-50%,\s*-50%\)/.test(toastCss)
    && !/bottom:/.test(toastCss),
    toastCss.replace(/\s+/g, ' ').slice(0, 80))
}

let failures = 0
for (const result of results) {
  if (!result.ok) failures += 1
  console.log(`${result.ok ? 'PASS' : 'FAIL'}  ${result.name}${result.detail && !result.ok ? '  [' + result.detail + ']' : ''}`)
}
console.log(`\n${results.length - failures}/${results.length} passed`)
process.exit(failures === 0 ? 0 : 1)
