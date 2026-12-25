/**
 * dom/tabs · `<et-tabs>` 根元素（B 组）
 *
 * 职责：按 core 的分屏树渲染面板 / 分隔条 / 内容区，把标签条事件映射成 store 命令，
 * 处理分隔条拖拽与快捷键，并把拖拽交给 `drag.ts`。
 *
 * 硬性约束：
 *  - Light DOM（不使用 Shadow DOM / adoptedStyleSheets）；
 *  - 类名全部是**完整字面量**（Tailwind 只扫描字面量），状态走属性 / ARIA；
 *  - `.et-content` / `.et-empty` 只用 `hidden` 属性切换，不写 display 工具类；
 *  - `.et-gutter` 不写 `w-*` / `h-*` / `flex-*`（6px 命中区由组件层给）；
 *  - 一次 store 变更只重绘受影响的 tab-bar / pane，**树结构变化时才动 DOM 结构**；
 *  - 库**不接管**业务内容：内容区只是容器，宿主通过 `et-content` 事件填充。
 */

import type {
  ClassNames,
  Layout,
  PaneId,
  PaneNode,
  SplitDir,
  SplitId,
  SplitNode,
  TabId,
  TabsElementOptions,
  TabsNode,
  TabsRenderers,
  TabsSnapshot,
  TabsStoreApi,
} from '../types'
import { TabDragController } from './drag'
import { cls, setClassNames, setContent } from './html'
import { defineTabBar } from './tab-bar'

/* ------------------------------------------------------------------ */
/* 常量                                                                */
/* ------------------------------------------------------------------ */

/** 标签条标签名（`src/dom/INTERNAL.md` 约定） */
const TAB_BAR_TAG = 'et-tab-bar'

/** 类名：全部完整字面量，禁止动态拼接 */
const ROOT_BASE = 'et-root flex min-w-0 min-h-0'
const PANE_BASE: Record<Layout, string> = {
  top: 'et-pane flex min-w-0 min-h-0 flex-col',
  side: 'et-pane flex min-w-0 min-h-0 flex-row',
}
const SPLIT_BASE: Record<SplitDir, string> = {
  row: 'et-split flex min-w-0 min-h-0 flex-row',
  col: 'et-split flex min-w-0 min-h-0 flex-col',
}
/** 分隔条：尺寸与命中区由组件层给，dom 层不写 w-* / h-* / flex-* */
const GUTTER_BASE = 'et-gutter'
/** 内容区：不写 display 工具类（`hidden` 属性由组件层兜底） */
const CONTENT_BASE = 'et-content min-w-0 min-h-0 flex-1 overflow-auto bg-content'
/** 空面板占位：同样不写 display 工具类 */
const EMPTY_BASE = 'et-empty flex-1 p-4 text-center font-et-ui text-tab'

/** 分隔条键盘微调步长 */
const RATIO_STEP = 0.02
const MIN_RATIO = 0.05
const MAX_RATIO = 0.95

/** 初次渲染用的哨兵 key，保证第一次一定触发同步 */
const INIT_KEY = '__et_init__'

/* ------------------------------------------------------------------ */
/* 标签条的最小结构化接口（与 INTERNAL.md 一致，避免依赖 A 组实现）      */
/* ------------------------------------------------------------------ */

interface TabBarLike extends HTMLElement {
  store: TabsStoreApi | null
  paneId: PaneId | null
  options: { classNames?: ClassNames; renderers?: TabsRenderers; animate?: boolean } | null
  refresh?(): void
  scrollTabIntoView?(tabId: TabId): void
}

interface PaneRecord {
  pane: HTMLElement
  bar: TabBarLike
  /** tabId → 内容区容器（宿主内容就挂在这里，跨渲染复用） */
  contents: Map<TabId, HTMLElement>
  empty: HTMLElement | null
  emptyRenderer: TabsRenderers['empty'] | undefined
  /** 上一次渲染的标签顺序 */
  tabsKey: string
  /** 上一次渲染的状态签名（决定是否需要 refresh 标签条） */
  stateKey: string
}

interface SplitRecord {
  el: HTMLElement
  gutter: HTMLElement
  /** 结构签名：dir + 两个孩子的 id */
  key: string
}

/* ------------------------------------------------------------------ */
/* 工具                                                                */
/* ------------------------------------------------------------------ */

function clamp(value: number, min: number, max: number): number {
  if (value < min) return min
  if (value > max) return max
  return value
}

/** 去掉浮点噪声，保证 ratio 稳定（0.52 - 0.02 → 0.5） */
function round3(value: number): number {
  return Math.round(value * 1000) / 1000
}

function findSplitNode(node: TabsNode, splitId: SplitId): SplitNode | null {
  if (node.type !== 'split') return null
  if (node.id === splitId) return node
  return findSplitNode(node.a, splitId) ?? findSplitNode(node.b, splitId)
}

/* ------------------------------------------------------------------ */
/* 元素                                                                */
/* ------------------------------------------------------------------ */

const Base = (typeof HTMLElement !== 'undefined' ? HTMLElement : class {}) as typeof HTMLElement

export class EtTabs extends Base {
  static get observedAttributes(): string[] {
    return ['layout', 'animate', 'data-theme']
  }

  private _store: TabsStoreApi | null = null
  private _options: TabsElementOptions = {}
  private _unsub: (() => void) | null = null
  private _connected = false

  private _rootEl: HTMLElement | null = null
  private _panes = new Map<PaneId, PaneRecord>()
  private _splits = new Map<SplitId, SplitRecord>()

  /** 下发给标签条的 options（同一份对象，避免每次渲染都触发 setter） */
  private _barOptions: { classNames?: ClassNames; renderers?: TabsRenderers; animate?: boolean } | null =
    null
  /** 拖拽控制器读取的 options 快照 */
  private _hostOptions: TabsElementOptions = {}

  /** 拖拽控制器（`drag.ts`）；`<et-tabs>` 自己持有一份并在连接时挂载 */
  readonly drag: TabDragController = new TabDragController({
    el: this,
    getStore: () => this._store,
    getOptions: () => this._hostOptions,
  })

  /* ---------------------------------------------------------------- */
  /* property：store / options                                         */
  /* ---------------------------------------------------------------- */

  get store(): TabsStoreApi | null {
    return this._store
  }

  set store(value: TabsStoreApi | null) {
    if (this._store === value) return
    this._store = value
    this.subscribeStore()
    this.render()
  }

  get options(): TabsElementOptions {
    return this._options
  }

  set options(value: TabsElementOptions | null | undefined) {
    this._options = value ?? {}
    this.refreshOptionCaches()
    this.render()
  }

  /* ---------------------------------------------------------------- */
  /* 生命周期                                                          */
  /* ---------------------------------------------------------------- */

  connectedCallback(): void {
    if (!this._connected) {
      this._connected = true
      this.addEventListener('keydown', this.onKeyDown as EventListener)
      this.addEventListener('pointerdown', this.onPointerDown as EventListener)
      this.addEventListener('et-tab-activate', this.onTabActivate as EventListener)
      this.addEventListener('et-tab-close', this.onTabClose as EventListener)
      this.addEventListener('et-tab-new', this.onTabNew as EventListener)
      this.drag.attach()
    }
    this.subscribeStore()
    this.render()
  }

  disconnectedCallback(): void {
    this._connected = false
    this.unsubscribeStore()
    this.removeEventListener('keydown', this.onKeyDown as EventListener)
    this.removeEventListener('pointerdown', this.onPointerDown as EventListener)
    this.removeEventListener('et-tab-activate', this.onTabActivate as EventListener)
    this.removeEventListener('et-tab-close', this.onTabClose as EventListener)
    this.removeEventListener('et-tab-new', this.onTabNew as EventListener)
    this.drag.detach()
  }

  attributeChangedCallback(name: string, oldValue: string | null, newValue: string | null): void {
    if (oldValue === newValue) return
    if (name === 'layout') {
      if (newValue === 'top' || newValue === 'side') this._store?.setLayout(newValue)
    }
    this.refreshOptionCaches()
    this.render()
  }

  /* ---------------------------------------------------------------- */
  /* 订阅                                                              */
  /* ---------------------------------------------------------------- */

  private subscribeStore(): void {
    this.unsubscribeStore()
    const store = this._store
    if (!store) return
    this._unsub = store.subscribe(() => this.render())
  }

  private unsubscribeStore(): void {
    if (!this._unsub) return
    const off = this._unsub
    this._unsub = null
    off()
  }

  /* ---------------------------------------------------------------- */
  /* 渲染                                                              */
  /* ---------------------------------------------------------------- */

  private ensureRoot(): HTMLElement {
    if (this._rootEl) return this._rootEl
    const root = document.createElement('div')
    this._rootEl = root
    this.appendChild(root)
    return root
  }

  private resolveLayout(snapshot: TabsSnapshot | null): Layout {
    if (snapshot) return snapshot.layout === 'side' ? 'side' : 'top'
    return this.getAttribute('layout') === 'side' ? 'side' : 'top'
  }

  /** `animate` 属性优先；缺省时看 `options.animate`（默认 true） */
  private resolveAnimate(): boolean {
    const attr = this.getAttribute('animate')
    if (attr !== null) return attr !== 'false'
    return this._options.animate !== false
  }

  private refreshOptionCaches(): void {
    const options = this._options
    const animate = this.resolveAnimate()
    const prev = this._barOptions
    if (
      !prev ||
      prev.classNames !== options.classNames ||
      prev.renderers !== options.renderers ||
      prev.animate !== animate
    ) {
      this._barOptions = {
        classNames: options.classNames,
        renderers: options.renderers,
        animate,
      }
    }
    this._hostOptions = {
      classNames: options.classNames,
      renderers: options.renderers,
      animate,
      tearOffThreshold: options.tearOffThreshold,
      edgeThreshold: options.edgeThreshold,
      edgeZoneRatio: options.edgeZoneRatio,
    }
  }

  render(): void {
    const root = this.ensureRoot()
    const store = this._store
    const snapshot = store ? store.getSnapshot() : null
    const layout = this.resolveLayout(snapshot)

    setClassNames(root, ROOT_BASE, this._options.classNames?.root)
    root.setAttribute('data-layout', layout)
    const theme = this.getAttribute('data-theme')
    if (theme === null) root.removeAttribute('data-theme')
    else root.setAttribute('data-theme', theme)

    const seenPanes = new Set<PaneId>()
    const seenSplits = new Set<SplitId>()
    const child = snapshot
      ? this.syncNode(snapshot.root, snapshot, layout, seenPanes, seenSplits)
      : null

    if (child) {
      if (child.style.flex !== '1 1 0%') child.style.flex = '1 1 0%'
      if (root.firstElementChild !== child || root.childElementCount !== 1) {
        root.replaceChildren(child)
      }
    } else if (root.firstElementChild) {
      root.replaceChildren()
    }

    // 清掉树里已经消失的节点
    for (const [id, rec] of [...this._panes]) {
      if (seenPanes.has(id)) continue
      rec.pane.remove()
      this._panes.delete(id)
    }
    for (const [id, rec] of [...this._splits]) {
      if (seenSplits.has(id)) continue
      rec.el.remove()
      this._splits.delete(id)
    }
  }

  private syncNode(
    node: TabsNode,
    snapshot: TabsSnapshot,
    layout: Layout,
    seenPanes: Set<PaneId>,
    seenSplits: Set<SplitId>,
  ): HTMLElement {
    if (node.type === 'pane') return this.syncPane(node, snapshot, layout, seenPanes)
    return this.syncSplit(node, snapshot, layout, seenPanes, seenSplits)
  }

  private ensurePane(id: PaneId): PaneRecord {
    const existing = this._panes.get(id)
    if (existing) return existing
    // 标签条未注册时兜底注册一次（已注册则 defineTabBar 内部直接返回，替身 / 宿主自定义实现都安全）
    if (typeof customElements !== 'undefined' && !customElements.get(TAB_BAR_TAG)) {
      defineTabBar(TAB_BAR_TAG)
    }
    const pane = document.createElement('section')
    const bar = document.createElement(TAB_BAR_TAG) as TabBarLike
    const rec: PaneRecord = {
      pane,
      bar,
      contents: new Map(),
      empty: null,
      emptyRenderer: undefined,
      tabsKey: INIT_KEY,
      stateKey: INIT_KEY,
    }
    this._panes.set(id, rec)
    return rec
  }

  private syncPane(
    node: PaneNode,
    snapshot: TabsSnapshot,
    layout: Layout,
    seen: Set<PaneId>,
  ): HTMLElement {
    seen.add(node.id)
    const rec = this.ensurePane(node.id)
    const cn = this._options.classNames ?? {}
    const active = snapshot.activePaneId === node.id

    setClassNames(rec.pane, PANE_BASE[layout], cls(cn.pane, active ? cn.paneActive : undefined))
    rec.pane.setAttribute('data-pane', node.id)
    rec.pane.setAttribute('data-active', active ? 'true' : 'false')

    /* 标签条：只有状态真的变了才 refresh（一次变更只重绘受影响的标签条） */
    const bar = rec.bar
    const barOptions = this._barOptions
    if (bar.store !== this._store) bar.store = this._store
    if (bar.paneId !== node.id) bar.paneId = node.id
    if (bar.options !== barOptions) bar.options = barOptions
    if (bar.getAttribute('data-pane') !== node.id) bar.setAttribute('data-pane', node.id)

    const parts: string[] = [layout, node.activeId ?? '']
    for (const tabId of node.tabs) {
      parts.push(`${tabId}:${JSON.stringify(snapshot.tabs[tabId] ?? null)}`)
    }
    const stateKey = parts.join('|')
    if (rec.stateKey !== stateKey) {
      rec.stateKey = stateKey
      bar.refresh?.()
    }

    /* 内容区：只有标签集合 / 顺序变了才动 DOM 结构 */
    const tabsKey = JSON.stringify(node.tabs)
    if (rec.tabsKey !== tabsKey) {
      rec.tabsKey = tabsKey
      this.layoutPaneChildren(rec, node)
    }

    /* 显隐：只切 hidden，不接管内容 */
    for (const tabId of node.tabs) {
      const content = rec.contents.get(tabId)
      if (!content) continue
      const hidden = node.activeId !== tabId
      if (hidden === content.hasAttribute('hidden')) continue
      if (hidden) content.setAttribute('hidden', '')
      else content.removeAttribute('hidden')
    }

    return rec.pane
  }

  /** 面板子节点：标签条 + 每个标签一个内容区（+ 空面板占位） */
  private layoutPaneChildren(rec: PaneRecord, node: PaneNode): void {
    const cn = this._options.classNames ?? {}
    const wanted = new Set(node.tabs)

    for (const [tabId, el] of [...rec.contents]) {
      if (wanted.has(tabId)) continue
      el.remove()
      rec.contents.delete(tabId)
    }

    const created: Array<{ tabId: TabId; el: HTMLElement }> = []
    for (const tabId of node.tabs) {
      if (rec.contents.has(tabId)) continue
      const el = document.createElement('div')
      setClassNames(el, CONTENT_BASE, cn.content)
      el.setAttribute('role', 'tabpanel')
      el.setAttribute('data-pane', node.id)
      el.setAttribute('data-tab', tabId)
      el.setAttribute('hidden', '')
      rec.contents.set(tabId, el)
      created.push({ tabId, el })
    }

    const renderer = this._options.renderers?.empty
    if (node.tabs.length === 0) {
      if (!rec.empty || rec.emptyRenderer !== renderer) {
        const empty = document.createElement('div')
        setClassNames(empty, EMPTY_BASE, cn.empty)
        if (renderer) setContent(empty, renderer())
        rec.empty?.remove()
        rec.empty = empty
        rec.emptyRenderer = renderer
      }
    } else if (rec.empty) {
      rec.empty.remove()
      rec.empty = null
      rec.emptyRenderer = undefined
    }

    const desired: HTMLElement[] = [rec.bar]
    for (const tabId of node.tabs) desired.push(rec.contents.get(tabId) as HTMLElement)
    if (rec.empty) desired.push(rec.empty)

    // 最小化 DOM 移动：位置对了的节点完全不动（内容区里的 iframe 不会被重新加载）
    for (let i = 0; i < desired.length; i += 1) {
      const current = rec.pane.children[i] ?? null
      if (current === desired[i]) continue
      rec.pane.insertBefore(desired[i], current)
    }
    while (rec.pane.children.length > desired.length) {
      rec.pane.lastElementChild?.remove()
    }

    // 容器就位之后再派发，宿主可以直接往 container 里写内容
    for (const item of created) this.dispatchContent(node.id, item.tabId, item.el)
  }

  private ensureSplit(id: SplitId): SplitRecord {
    const existing = this._splits.get(id)
    if (existing) return existing
    const el = document.createElement('div')
    const gutter = document.createElement('div')
    const rec: SplitRecord = { el, gutter, key: INIT_KEY }
    this._splits.set(id, rec)
    return rec
  }

  private syncSplit(
    node: SplitNode,
    snapshot: TabsSnapshot,
    layout: Layout,
    seenPanes: Set<PaneId>,
    seenSplits: Set<SplitId>,
  ): HTMLElement {
    seenSplits.add(node.id)
    const rec = this.ensureSplit(node.id)
    const cn = this._options.classNames ?? {}

    setClassNames(rec.el, SPLIT_BASE[node.dir])
    rec.el.setAttribute('data-split', node.id)
    rec.el.setAttribute('data-dir', node.dir)

    setClassNames(rec.gutter, GUTTER_BASE, cn.gutter)
    rec.gutter.setAttribute('data-split', node.id)
    rec.gutter.setAttribute('data-dir', node.dir)
    rec.gutter.setAttribute('role', 'separator')
    rec.gutter.setAttribute('aria-orientation', node.dir === 'row' ? 'vertical' : 'horizontal')
    if (rec.gutter.tabIndex !== 0) rec.gutter.tabIndex = 0

    const a = this.syncNode(node.a, snapshot, layout, seenPanes, seenSplits)
    const b = this.syncNode(node.b, snapshot, layout, seenPanes, seenSplits)

    const key = `${node.dir}|${node.a.id}|${node.b.id}`
    if (rec.key !== key) {
      rec.key = key
      rec.el.replaceChildren(a, rec.gutter, b)
    }

    // a 占 ratio，b 吃掉剩余；分隔条命中区 6px，所以 a 减 3px
    const basis = `0 0 calc(${round3(node.ratio * 100)}% - var(--et-gutter-size, 6px) / 2)`
    if (a.style.flex !== basis) a.style.flex = basis
    if (b.style.flex !== '1 1 0%') b.style.flex = '1 1 0%'

    return rec.el
  }

  /* ---------------------------------------------------------------- */
  /* 对外事件                                                          */
  /* ---------------------------------------------------------------- */

  private dispatchContent(paneId: PaneId, tabId: TabId, container: HTMLElement): void {
    this.dispatchEvent(
      new CustomEvent('et-content', {
        detail: { paneId, tabId, container },
        bubbles: true,
        composed: true,
      }),
    )
  }

  private dispatchTabNew(paneId: PaneId | null): void {
    this.dispatchEvent(
      new CustomEvent('tab-new', { detail: { paneId }, bubbles: true, composed: true }),
    )
  }

  /* ---------------------------------------------------------------- */
  /* 标签条事件 → store                                                */
  /* ---------------------------------------------------------------- */

  private onTabActivate = (event: Event): void => {
    const detail = (event as CustomEvent).detail as { tabId?: unknown } | undefined
    if (!detail || typeof detail.tabId !== 'string') return
    this._store?.activate(detail.tabId)
  }

  private onTabClose = (event: Event): void => {
    const detail = (event as CustomEvent).detail as { tabId?: unknown } | undefined
    if (!detail || typeof detail.tabId !== 'string') return
    // 用户点击关闭按钮：reason 必须是 'user'
    this._store?.close(detail.tabId, 'user')
  }

  private onTabNew = (event: Event): void => {
    const detail = (event as CustomEvent).detail as { paneId?: unknown } | undefined
    const paneId = typeof detail?.paneId === 'string' ? detail.paneId : this.activePaneId()
    // 新标签的 url / title 由宿主决定，库不调 store.open
    this.dispatchTabNew(paneId)
  }

  /* ---------------------------------------------------------------- */
  /* 快捷键                                                            */
  /* ---------------------------------------------------------------- */

  private activePaneId(): PaneId | null {
    return this._store?.getSnapshot().activePaneId ?? null
  }

  private onKeyDown = (event: KeyboardEvent): void => {
    const store = this._store
    if (!store) return
    const target = event.target as HTMLElement | null

    if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey) {
      const key = (event.key || '').toLowerCase()
      if (key === 't') {
        event.preventDefault()
        this.dispatchTabNew(this.activePaneId())
        return
      }
      if (key === 'w') {
        event.preventDefault()
        this.closeActiveTab()
        return
      }
      if (/^[1-9]$/.test(key)) {
        event.preventDefault()
        this.activateNth(Number(key))
        return
      }
      return
    }

    // 标签条自己处理过的按键（标签条会 preventDefault）不重复处理
    if (event.defaultPrevented) return

    const gutter = target?.closest?.('.et-gutter') as HTMLElement | null
    if (gutter) {
      this.nudgeGutter(gutter, event)
      return
    }

    const tabEl = target?.closest?.('.et-tab') as HTMLElement | null
    if (tabEl) this.moveActivation(tabEl, event)
  }

  private closeActiveTab(): void {
    const store = this._store
    if (!store) return
    const snapshot = store.getSnapshot()
    const paneId = snapshot.activePaneId
    if (!paneId) return
    const pane = store.getPane(paneId)
    if (!pane || !pane.activeId) return
    store.close(pane.activeId, 'user')
  }

  private activateNth(n: number): void {
    const store = this._store
    if (!store) return
    const tabId = store.getSnapshot().order[n - 1]
    if (!tabId) return
    store.activate(tabId)
  }

  private nudgeGutter(gutter: HTMLElement, event: KeyboardEvent): void {
    const store = this._store
    const splitId = gutter.getAttribute('data-split')
    if (!store || !splitId) return
    let delta = 0
    if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') delta = -RATIO_STEP
    else if (event.key === 'ArrowRight' || event.key === 'ArrowDown') delta = RATIO_STEP
    else return
    event.preventDefault()
    const snapshot = store.getSnapshot()
    const split = findSplitNode(snapshot.root, splitId)
    const next = clamp(round3((split?.ratio ?? 0.5) + delta), MIN_RATIO, MAX_RATIO)
    store.setRatio(splitId, next)
  }

  /** 焦点在标签上时用方向键切换激活项（顶部 ←→，侧栏 ↑↓） */
  private moveActivation(tabEl: HTMLElement, event: KeyboardEvent): void {
    const store = this._store
    if (!store) return
    const layout = this.resolveLayout(store.getSnapshot())
    const prevKey = layout === 'side' ? 'ArrowUp' : 'ArrowLeft'
    const nextKey = layout === 'side' ? 'ArrowDown' : 'ArrowRight'
    let delta = 0
    if (event.key === prevKey) delta = -1
    else if (event.key === nextKey) delta = 1
    else return

    const barEl = tabEl.closest(TAB_BAR_TAG) as TabBarLike | null
    const paneId = barEl?.paneId ?? barEl?.getAttribute('data-pane') ?? null
    const tabId = tabEl.getAttribute('data-tab')
    if (!paneId || !tabId) return
    const pane = store.getPane(paneId)
    if (!pane) return
    const index = pane.tabs.indexOf(tabId)
    if (index < 0) return
    const next = pane.tabs[index + delta]
    if (!next) return

    event.preventDefault()
    store.activate(next)
    barEl?.scrollTabIntoView?.(next)
    const nextEl = barEl?.querySelector(`.et-tab[data-tab="${next}"]`) as HTMLElement | null
    nextEl?.focus?.()
  }

  /* ---------------------------------------------------------------- */
  /* 分隔条拖拽 → store.setRatio                                       */
  /* ---------------------------------------------------------------- */

  private onPointerDown = (event: PointerEvent): void => {
    const target = event.target as HTMLElement | null
    const gutter = target?.closest?.('.et-gutter') as HTMLElement | null
    if (!gutter || event.button !== 0) return
    const store = this._store
    const splitId = gutter.getAttribute('data-split')
    const container = gutter.parentElement
    if (!store || !splitId || !container) return

    const dir: SplitDir = gutter.getAttribute('data-dir') === 'col' ? 'col' : 'row'
    event.preventDefault()

    const apply = (clientX: number, clientY: number): void => {
      const box = container.getBoundingClientRect()
      const size = dir === 'row' ? box.width : box.height
      if (!(size > 0)) return
      const offset = dir === 'row' ? clientX - box.left : clientY - box.top
      store.setRatio(splitId, clamp(offset / size, MIN_RATIO, MAX_RATIO))
    }

    const onMove = (moveEvent: Event): void => {
      const pe = moveEvent as PointerEvent
      apply(pe.clientX, pe.clientY)
    }
    const onEnd = (): void => {
      document.removeEventListener('pointermove', onMove)
      document.removeEventListener('pointerup', onEnd)
      document.removeEventListener('pointercancel', onEnd)
    }

    document.addEventListener('pointermove', onMove)
    document.addEventListener('pointerup', onEnd)
    document.addEventListener('pointercancel', onEnd)
  }
}

/** 幂等注册 `<et-tabs>` */
export function defineTabs(tag = 'et-tabs'): void {
  if (typeof customElements === 'undefined') return
  if (!customElements.get(tag)) {
    customElements.define(tag, EtTabs as unknown as CustomElementConstructor)
  }
}
