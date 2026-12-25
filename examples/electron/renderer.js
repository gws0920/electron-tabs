/**
 * electron-tabs · Electron 示例 —— 渲染进程
 *
 * 这个示例按「真实桌面应用」的样子来写：
 *  - 标签条在窗口最上面，和红绿灯、应用名排在同一行（titleBarStyle: 'hidden' +
 *    宿主把标题栏压在那条标签条上，用库预留的 `--et-strip-inset-left` 让位）；
 *  - 页面内容完全由宿主渲染（库只给容器），演示用的按钮都放在页面里，
 *    作用对象就是「这个页面所在的标签」，不依赖全局工具栏。
 *
 * 真实使用仓库的构建产物：
 *   import '../../dist/define.js'   → 注册 <et-tabs> / <et-tab-bar>
 *   import { TabsStore } from '../../dist/index.js'
 *   样式：index.html 里的 ../../dist/styles.css
 *
 * 跨窗口三件事（都走主进程）：
 *   1. store 'tear-off' → window.electronTabs.tearOff() → 主进程新建 BrowserWindow
 *   2. 主窗口 store.detach(tabId)，新窗口接管该标签
 *   3. store.subscribe → bridge.reportState(snapshot)；新窗口启动时 bridge.requestState() 恢复
 */

import '../../dist/define.js'
import { TabsStore, collectPanes, findPane } from '../../dist/index.js'

/* ------------------------------------------------------------------ */
/* 宿主的业务数据：页面由宿主渲染，库只提供容器                          */
/* ------------------------------------------------------------------ */

const PAGES = [
  { url: '/home', title: '首页', icon: '🏠', pinned: true },
  { url: '/docs', title: '文档', icon: '📘' },
  { url: '/settings', title: '设置', icon: '⚙️' },
  { url: '/logs', title: '日志', icon: '📄' },
  { url: '/users', title: '用户', icon: '👥' },
]

const LOGS = [
  { time: '09:12:04', level: 'info', msg: '应用启动完成，加载 5 个页面' },
  { time: '09:12:07', level: 'info', msg: '同步配置：layout=top theme=light' },
  { time: '09:13:41', level: 'warn', msg: '接口 /api/users 响应 1.8s，超过阈值' },
  { time: '09:14:02', level: 'error', msg: '上传附件失败：磁盘空间不足' },
  { time: '09:15:30', level: 'info', msg: '重试成功，附件已上传' },
]

const USERS = [
  { name: '林晓', role: '产品经理', team: '效率工具', active: '今天' },
  { name: '周航', role: '前端工程师', team: '桌面端', active: '今天' },
  { name: '许诺', role: '设计师', team: '体验设计', active: '昨天' },
  { name: '陈默', role: '测试工程师', team: '质量保障', active: '3 天前' },
]

const bridge = window.electronTabs ?? null
const host = window.exampleHost ?? null
const el = document.getElementById('tabs')
const $ = (id) => document.getElementById(id)

if (!bridge) {
  // preload 没加载成功（例如 sandbox: true 时 require 不到相对路径的 dist/electron/preload.cjs）
  console.error('[example] window.electronTabs 不存在：preload 未加载，跨窗口功能不可用')
}

const store = new TabsStore({ tabs: [] })

/* ------------------------------------------------------------------ */
/* 页面渲染：每个页面自带「本页标签」操作，作用对象是页面所属的那个标签      */
/* ------------------------------------------------------------------ */

const esc = (value) =>
  String(value ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch])

function renderPage(tab) {
  return `
    <div class="page">
      <header class="page-head">
        <div class="who">
          <span class="icon">${esc(tab.icon)}</span>
          <div>
            <h3>${esc(tab.title)}</h3>
            <div class="url">${esc(tab.url)}</div>
          </div>
        </div>
        <div class="page-actions" role="group" aria-label="本页标签">
          <button class="btn" data-act="loading">加载中</button>
          <button class="btn" data-act="progress">进度条</button>
          <button class="btn" data-act="badge">提醒</button>
          <button class="btn" data-act="pin">固定</button>
          <button class="btn danger" data-act="close">关闭</button>
        </div>
      </header>
      ${renderBody(tab)}
    </div>`
}

function renderBody(tab) {
  switch (tab.url) {
    case '/home':
      return homeBody()
    case '/docs':
      return docsBody()
    case '/settings':
      return settingsBody()
    case '/logs':
      return logsBody()
    case '/users':
      return usersBody()
    default:
      return newTabBody()
  }
}

const tiles = () =>
  `<div class="tiles">
    ${PAGES.map((p) => `<button class="tile" data-goto="${p.url}"><span>${p.icon}</span><span>${p.title}</span></button>`).join('')}
  </div>
  <p class="hint">页面内跳转走 <code>store.goto()</code>：该地址已经在任一面板打开就直接切过去，不会重复开标签。</p>`

const homeBody = () => `
  <div class="card">
    <div class="card-title">快捷入口</div>
    ${tiles()}
  </div>
  <div class="card">
    <div class="card-title">把标签拖到内容区边缘可以分屏</div>
    <p class="hint" style="margin-top:0">
      靠近左 / 右 / 上 / 下边缘松手 → 按位置左右或上下分屏；拖到另一个面板中间 → 标签并入那个面板；
      拖出窗口 → 撕成新窗口。拖拽过程中会有落点高亮，看得到松手后会发生什么。
    </p>
  </div>`

const newTabBody = () => `
  <div class="card">
    <div class="card-title">新标签页</div>
    ${tiles()}
  </div>`

const docsBody = () => `
  <div class="card doc">
    <div class="card-title">在应用里放一组标签</div>
    <h2>1. 准备状态</h2>
    <p>标签、分屏、焦点都在一个 store 里，页面内容由宿主渲染，库只提供容器。</p>
    <pre><code>import { TabsStore } from 'electron-tabs'

const store = new TabsStore({
  tabs: [{ url: '/home', title: '首页', pinned: true }],
})</code></pre>
    <h2>2. 挂到元素上</h2>
    <pre><code>const el = document.querySelector('et-tabs')
el.store = store
el.addEventListener('et-content', (event) =&gt; {
  event.detail.container.innerHTML = render(event.detail.tabId)
})</code></pre>
    <h2>3. 让标签和窗口控制器同一行</h2>
    <ul>
      <li>主进程：<code>titleBarStyle: 'hidden'</code>，macOS 再配 <code>trafficLightPosition</code>；</li>
      <li>宿主：把标题栏压在标签条那一行上，并给那条标签条设 <code>--et-strip-inset-left</code>；</li>
      <li>标签条空白处设 <code>-webkit-app-region: drag</code>，标签本身设 <code>no-drag</code>。</li>
    </ul>
  </div>`

const settingsBody = () => `
  <div class="card">
    <div class="card-title">外观</div>
    <div class="field">
      <span class="field-label">标签位置</span>
      <span class="seg" role="group" aria-label="标签位置">
        <button data-set="layout" data-v="top">顶部</button>
        <button data-set="layout" data-v="side">左侧</button>
      </span>
    </div>
    <div class="field">
      <span class="field-label">主题</span>
      <span class="seg" role="group" aria-label="主题">
        <button data-set="theme" data-v="light">浅色</button>
        <button data-set="theme" data-v="dark">深色</button>
      </span>
    </div>
    <div class="field">
      <span class="field-label">动效</span>
      <span class="seg" role="group" aria-label="动效">
        <button data-set="animate" data-v="on">开</button>
        <button data-set="animate" data-v="off">关</button>
      </span>
    </div>
    <p class="hint">这些开关只改状态与主题变量，页面本身不会重新渲染。</p>
  </div>
  <div class="card">
    <div class="card-title">关于</div>
    <p class="hint" style="margin-top:0">
      示例直接引用仓库的 <code>dist/</code> 构建产物：<code>define.js</code> + <code>index.js</code> + <code>styles.css</code>，
      跨窗口走 <code>dist/electron/main.cjs</code> 与 <code>dist/electron/preload.cjs</code>（contextIsolation 开启）。
    </p>
  </div>`

const logsBody = () => `
  <div class="card">
    <div class="card-title">运行日志</div>
    <table>
      <thead><tr><th style="width:88px">时间</th><th style="width:64px">级别</th><th>消息</th></tr></thead>
      <tbody>
        ${LOGS.map((row) => `<tr><td class="num">${row.time}</td><td class="level ${row.level}">${row.level.toUpperCase()}</td><td>${esc(row.msg)}</td></tr>`).join('')}
      </tbody>
    </table>
  </div>`

const usersBody = () => `
  <div class="card">
    <div class="card-title">成员</div>
    <table>
      <thead><tr><th>姓名</th><th>角色</th><th>团队</th><th style="width:88px">最近活跃</th></tr></thead>
      <tbody>
        ${USERS.map((row) => `<tr><td>${esc(row.name)}</td><td>${esc(row.role)}</td><td>${esc(row.team)}</td><td>${esc(row.active)}</td></tr>`).join('')}
      </tbody>
    </table>
  </div>`

el.addEventListener('et-content', (e) => {
  const { tabId, container } = e.detail
  const tab = store.getTab(tabId)
  if (!tab) return
  container.innerHTML = renderPage(tab)
  syncControls(container)
})

/* ------------------------------------------------------------------ */
/* 页面里的按钮：一律按「页面所属标签」操作，不看全局焦点                    */
/* ------------------------------------------------------------------ */

const ACTIONS = {
  loading: (tab) => store.update(tab.id, { loading: !tab.loading }),
  progress: (tab) => {
    const next =
      tab.progress == null ? 0.2 : tab.progress >= 1 ? null : Math.round((tab.progress + 0.2) * 10) / 10
    store.update(tab.id, { progress: next })
  },
  badge: (tab) => {
    const n = tab.badge?.type === 'count' ? (tab.badge.n ?? 0) + 1 : 1
    store.update(tab.id, { badge: n > 3 ? { type: 'dot' } : { type: 'count', n } })
  },
  pin: (tab) => store.update(tab.id, { pinned: !tab.pinned }),
  close: (tab) => store.close(tab.id, 'user'),
}

const SETTINGS = {
  layout: (value) => store.setLayout(value === 'side' ? 'side' : 'top'),
  theme: (value) => {
    document.documentElement.dataset.theme = value === 'dark' ? 'dark' : 'light'
    el.setAttribute('data-theme', document.documentElement.dataset.theme) // 库的元素自己也认 data-theme
  },
  animate: (value) => {
    if (value === 'off') el.setAttribute('animate', 'false')
    else el.removeAttribute('animate')
  },
}

el.addEventListener('click', (e) => {
  const target = e.target instanceof Element ? e.target : null
  if (!target) return

  const act = target.closest('[data-act]')
  if (act) {
    const tabId = act.closest('.et-content')?.getAttribute('data-tab')
    const tab = tabId ? store.getTab(tabId) : undefined
    if (tab && ACTIONS[act.dataset.act]) ACTIONS[act.dataset.act](tab)
    return
  }

  const set = target.closest('[data-set]')
  if (set) {
    SETTINGS[set.dataset.set]?.(set.dataset.v)
    return
  }

  /* 页面内跳转：已打开则复用 */
  const link = target.closest('[data-goto]')
  if (link) {
    const url = link.dataset.goto
    const page = PAGES.find((p) => p.url === url)
    const before = store.getSnapshot().order.length
    const tabId = store.goto(url, { title: page?.title, icon: page?.icon })
    const after = store.getSnapshot().order.length
    toast(after === before ? `已打开则复用 → ${page?.title ?? url}（${tabId}）` : `新建 → ${page?.title ?? url}`)
  }
})

/* 把当前状态同步到页面里的开关上（页面不会因为状态变化而重新渲染） */
function syncControls(scope = el) {
  const snapshot = store.getSnapshot()
  const theme = document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light'
  const animate = el.getAttribute('animate') !== 'false'
  const current = { layout: snapshot.layout, theme, animate: animate ? 'on' : 'off' }

  const contents = scope.matches?.('.et-content')
    ? [scope, ...scope.querySelectorAll('.et-content')]
    : [...scope.querySelectorAll('.et-content')]

  for (const content of contents) {
    const tab = store.getTab(content.getAttribute('data-tab') ?? '')
    if (!tab) continue
    for (const button of content.querySelectorAll('[data-act]')) {
      const act = button.dataset.act
      if (act === 'loading') button.setAttribute('aria-pressed', String(Boolean(tab.loading)))
      else if (act === 'pin') button.setAttribute('aria-pressed', String(Boolean(tab.pinned)))
    }
    for (const button of content.querySelectorAll('[data-set]')) {
      button.setAttribute('aria-pressed', String(button.dataset.v === current[button.dataset.set]))
    }
  }
}

/* ------------------------------------------------------------------ */
/* 标题栏：找出会被标题栏盖住的那条标签条，让它把左边让出来                 */
/* ------------------------------------------------------------------ */

function syncTitlebar() {
  const layout = store.getSnapshot().layout
  document.body.dataset.layout = layout

  const strips = [...el.querySelectorAll('.et-strip')]
  for (const strip of strips) strip.classList.remove('titlebar-strip')
  if (layout !== 'top') return

  const bar = $('titlebar')
  if (!bar) return
  const box = bar.getBoundingClientRect()
  let best = null
  for (const strip of strips) {
    const r = strip.getBoundingClientRect()
    if (r.width === 0 || r.height === 0) continue
    if (r.top > box.bottom - 1 || r.bottom < box.top + 1) continue // 不在同一行
    if (r.left > box.right) continue // 在标题栏右边
    if (!best || r.left < best.left) best = { strip, left: r.left }
  }
  best?.strip.classList.add('titlebar-strip')
}

const scheduleTitlebarSync = () => requestAnimationFrame(syncTitlebar)

/* ------------------------------------------------------------------ */
/* 「+」/ Ctrl+T：库只发事件，新标签的 url / title 由宿主决定              */
/* ------------------------------------------------------------------ */

el.addEventListener('tab-new', (e) => {
  openNewTab(e.detail?.paneId)
})

function openNewTab(paneId) {
  let n = 1
  while (store.findTabByUrl(`/new?n=${n}`)) n += 1
  const input = { url: `/new?n=${n}`, title: '新标签页', icon: '➕' }
  let id = paneId ? store.open({ ...input, paneId }) : ''
  if (!id) id = store.open(input) // 面板已经不在了（分屏被回收）就退回焦点面板
  if (id) toast('已新建标签')
  return id
}

/* ------------------------------------------------------------------ */
/* 拖出窗口：真的走主进程                                              */
/* ------------------------------------------------------------------ */

store.on('tear-off', async ({ tabId, tab, x, y }) => {
  if (!bridge) {
    toast('当前不在 Electron 里，tear-off 需要主进程支持')
    return
  }
  const res = await bridge.tearOff({ tabId, tab, x, y })
  if (!res.ok) {
    toast(`拖出失败：${res.error ?? '未知错误'}`)
    return
  }
  // 新窗口已经接管这个标签，本窗口移除且不发 tab-close
  store.detach(tabId)
  toast(`已拖出为新窗口 #${res.windowId}`)
})

/* 每次变更都把快照上报主进程（主进程据此在窗口关闭时交还标签） */
store.subscribe((snapshot) => {
  bridge?.reportState(snapshot)
  syncControls()
  scheduleTitlebarSync()
})

/* 主进程主动推送的待接管标签（tear-off 新窗口创建时 best-effort 推一次） */
if (bridge && host) {
  bridge.on(host.restoreChannel, (payload) => {
    adoptTabs(Array.isArray(payload?.tabs) ? payload.tabs : [])
  })
}

/* 被关闭的窗口把标签交还回来 */
host?.onTabsReturned((tabs) => {
  const ids = adoptTabs(Array.isArray(tabs) ? tabs : [])
  if (ids.length) toast(`已收回 ${ids.length} 个标签`)
})

/* ------------------------------------------------------------------ */
/* 监听器就绪后再挂 store —— 首次渲染就会派发 et-content               */
/* ------------------------------------------------------------------ */

document.body.dataset.platform = host?.platform ?? 'unknown'
el.store = store
el.options = { animate: true }

new ResizeObserver(scheduleTitlebarSync).observe(el)
window.addEventListener('resize', scheduleTitlebarSync)

/* ------------------------------------------------------------------ */
/* 启动：新窗口接管标签 / 重载后恢复 / 首次启动播种默认页面            */
/* ------------------------------------------------------------------ */

async function bootstrap() {
  if (!bridge) {
    seedDefaults()
    scheduleTitlebarSync()
    return
  }
  const { ok, snapshot, tabs, error } = await bridge.requestState()
  if (!ok) console.error('[example] requestState 失败：', error)

  if (snapshot) {
    store.restore(snapshot) // 重载 / 恢复
  } else if (!tabs || tabs.length === 0) {
    seedDefaults() // 首次启动
  }
  adoptTabs(tabs ?? []) // tear-off 新窗口：接管主进程交过来的标签
  scheduleTitlebarSync()
}

function seedDefaults() {
  for (const page of PAGES) store.open({ ...page, activate: false })
  const first = store.getSnapshot().order[0]
  if (first) store.activate(first)
}

/**
 * 接管一批标签（保持原 id），用 store.restore() 整份替换 ——
 * restore 会把 id 计数器 reserve 住，后续新建的 id 不会跟接管来的标签撞车。
 */
function adoptTabs(incoming) {
  const fresh = (incoming ?? []).filter(
    (tab) => tab && typeof tab.id === 'string' && tab.id !== '' && !store.getTab(tab.id),
  )
  if (fresh.length === 0) return []

  const snapshot = store.getSnapshot()
  const tabs = { ...snapshot.tabs }
  const root = snapshot.root
  const order = [...snapshot.order]
  const pane =
    (snapshot.activePaneId ? findPane(root, snapshot.activePaneId) : undefined) ??
    collectPanes(root)[0]
  if (!pane) return []

  for (const tab of fresh) {
    tabs[tab.id] = { ...tab }
    order.push(tab.id)
    if (tab.pinned === true) {
      // 固定标签排在普通标签之前
      const pinnedCount = pane.tabs.filter((id) => tabs[id]?.pinned === true).length
      pane.tabs.splice(pinnedCount, 0, tab.id)
    } else {
      pane.tabs.push(tab.id)
    }
    pane.activeId = tab.id
  }

  store.restore({
    rev: snapshot.rev,
    layout: snapshot.layout,
    tabs,
    root,
    activePaneId: pane.id,
    order,
  })
  return fresh.map((tab) => tab.id)
}

bootstrap()

/* ------------------------------------------------------------------ */
/* 快捷键兜底：焦点在 <et-tabs> 之外（页面内容 / body）时库收不到 keydown  */
/* ------------------------------------------------------------------ */

function activeTab() {
  const snapshot = store.getSnapshot()
  const pane = snapshot.activePaneId ? findPane(snapshot.root, snapshot.activePaneId) : null
  const id = pane?.activeId ?? null
  return id ? store.getTab(id) : undefined
}

document.addEventListener('keydown', (e) => {
  if (e.defaultPrevented) return // 库已经处理过（焦点在 <et-tabs> 内）
  if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return
  const key = (e.key || '').toLowerCase()
  if (key === 't') {
    e.preventDefault()
    openNewTab(null)
  } else if (key === 'w') {
    e.preventDefault()
    const tab = activeTab()
    if (tab) store.close(tab.id, 'user')
  } else if (/^[1-9]$/.test(key)) {
    e.preventDefault()
    const id = store.getSnapshot().order[Number(key) - 1]
    if (id) store.activate(id)
  }
})

/* ------------------------------------------------------------------ */
/* 杂项                                                                */
/* ------------------------------------------------------------------ */

function toast(message) {
  const node = $('toast')
  node.textContent = message
  node.classList.add('show')
  clearTimeout(toast.timer)
  toast.timer = setTimeout(() => node.classList.remove('show'), 1800)
}

// 便于在控制台 / 自动化里检查
window.__tabs = { store, el }
