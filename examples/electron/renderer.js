/**
 * electron-tabs · 最小 Electron 示例 —— 渲染进程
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
/* 内容区：库只给容器，业务内容由宿主渲染                              */
/* ------------------------------------------------------------------ */

const renderPage = (tab) => `
  <div class="page">
    <h3>${tab.icon ?? ''} ${tab.title}</h3>
    <div class="url">${tab.url ?? ''}</div>
    <div class="card">
      <b>页面内跳转</b>（已打开则复用）：点下面的链接，若该 URL 已在任一面板打开 → 直接切换过去，不新建。
      <div class="row">
        ${PAGES.map((p) => `<button class="btn" data-goto="${p.url}">${p.icon} ${p.title}</button>`).join('')}
      </div>
    </div>
    <div class="note">标签 id：${tab.id} · 这个内容区是宿主在 <code>et-content</code> 事件里写进去的</div>
  </div>`

el.addEventListener('et-content', (e) => {
  const { tabId, container } = e.detail
  const tab = store.getTab(tabId)
  if (tab) container.innerHTML = renderPage(tab)
})

/* 页面内 goto：已打开则复用 */
el.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-goto]')
  if (!btn) return
  const url = btn.dataset.goto
  const page = PAGES.find((p) => p.url === url)
  const before = store.getSnapshot().order.length
  const tabId = store.goto(url, { title: page?.title, icon: page?.icon })
  const after = store.getSnapshot().order.length
  toast(after === before ? `已打开则复用 → ${page?.title ?? url}（${tabId}）` : `新建 → ${page?.title ?? url}`)
})

/* 「+」/ Ctrl+T：库只发事件，新标签的 url / title 由宿主决定 */
el.addEventListener('tab-new', (e) => {
  openNewTab(e.detail?.paneId)
})

function openNewTab(paneId) {
  let n = 1
  while (store.findTabByUrl(`/page-${n}`)) n += 1
  const input = { url: `/page-${n}`, title: `页面 ${n}`, icon: '🗂️' }
  let id = paneId ? store.open({ ...input, paneId }) : ''
  if (!id) id = store.open(input) // 面板已经不在了（分屏被回收）就退回焦点面板
  if (id) toast(`新建标签「页面 ${n}」`)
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

el.store = store
el.options = { animate: true }

/* ------------------------------------------------------------------ */
/* 启动：新窗口接管标签 / 重载后恢复 / 首次启动播种默认页面            */
/* ------------------------------------------------------------------ */

async function bootstrap() {
  if (!bridge) {
    seedDefaults()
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
/* 工具栏：只操作「当前焦点面板的激活标签」                            */
/* ------------------------------------------------------------------ */

function activeTab() {
  const snapshot = store.getSnapshot()
  const pane = snapshot.activePaneId ? findPane(snapshot.root, snapshot.activePaneId) : null
  const id = pane?.activeId ?? null
  return id ? store.getTab(id) : undefined
}

$('btn-new').onclick = () => openNewTab(null)

$('btn-loading').onclick = () => {
  const tab = activeTab()
  if (tab) store.update(tab.id, { loading: !tab.loading })
}

$('btn-progress').onclick = () => {
  const tab = activeTab()
  if (!tab) return
  const next = tab.progress == null ? 0.2 : tab.progress >= 1 ? null : Math.min(1, tab.progress + 0.2)
  store.update(tab.id, { progress: next })
}

$('btn-badge').onclick = () => {
  const tab = activeTab()
  if (!tab) return
  const n = tab.badge?.type === 'count' ? (tab.badge.n ?? 0) + 1 : 1
  store.update(tab.id, { badge: n > 3 ? { type: 'dot' } : { type: 'count', n } })
}

$('btn-pin').onclick = () => {
  const tab = activeTab()
  if (tab) store.update(tab.id, { pinned: !tab.pinned })
}

$('btn-close').onclick = () => {
  const tab = activeTab()
  if (tab) store.close(tab.id, 'user')
}

/* ------------------------------------------------------------------ */
/* 布局 / 主题                                                         */
/* ------------------------------------------------------------------ */

function bindSeg(id, onPick) {
  const box = $(id)
  const apply = (value) => {
    for (const button of box.querySelectorAll('button')) {
      button.setAttribute('aria-pressed', String(button.dataset.v === value))
    }
    onPick(value)
  }
  box.addEventListener('click', (e) => {
    const button = e.target.closest('button')
    if (button) apply(button.dataset.v)
  })
  return apply
}

const applyLayout = bindSeg('seg-layout', (value) => store.setLayout(value))
const applyTheme = bindSeg('seg-theme', (value) => {
  document.documentElement.dataset.theme = value
  el.setAttribute('data-theme', value) // 库的元素自己也认 data-theme
})
applyLayout(store.getSnapshot().layout)
applyTheme(document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light')

/* ------------------------------------------------------------------ */
/* 快捷键兜底：焦点在 <et-tabs> 之外（工具栏 / body）时库收不到 keydown  */
/* ------------------------------------------------------------------ */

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
