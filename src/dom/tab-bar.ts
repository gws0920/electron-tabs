/**
 * `<et-tab-bar>`：单个面板的标签条。
 *
 * 契约见 `src/dom/INTERNAL.md`，样式约定见 `docs/THEMING.md`。
 *
 * 关键约束：
 *  - Light DOM（不使用 Shadow DOM / adoptedStyleSheets）；
 *  - **只读 store**：激活 / 关闭 / 新建一律派发 kebab-case 事件交给 `<et-tabs>`（B 组），
 *    本元素绝不调用 store 的写操作；
 *  - 状态用 Tailwind 变体表达（`aria-selected:` / `group-hover:` / `data-[...]:`），
 *    类名全部是**完整字面量**（Tailwind 只扫描字面量）；
 *  - 性能：**按 tabId 复用 DOM 节点**（keyed reconcile），一次 store 变更只重绘本标签条，
 *    50+ 标签时不会重建整棵树，焦点也不会丢。
 */

import { findPane, isTabUserClosable } from '../core'
import type {
  ClassNames,
  Layout,
  PaneId,
  PaneNode,
  TabId,
  TabState,
  TabsRenderers,
  TabsStoreApi,
} from '../types'
import { cls, setClassNames, setContent, toElement } from './html'
import { CLOSE_ICON_SVG, DEFAULT_ICON_SIZE, PIN_ICON_SVG, PLUS_ICON_SVG, renderIcon } from './icons'

/** `<et-tabs>` 下发给标签条的定制项 */
export interface TabBarOptions {
  classNames?: ClassNames
  renderers?: TabsRenderers
  animate?: boolean
}

/* ------------------------------------------------------------------ */
/* 类名（全部是完整字面量，禁止动态拼接）                               */
/* ------------------------------------------------------------------ */

const STRIP_BASE = 'et-strip flex min-w-0 items-center gap-1 bg-strip font-et-ui text-tab text-ink-2'
const STRIP_LAYOUT: Record<Layout, string> = {
  // 左右内边距走 --et-strip-inset-*：宿主用 titleBarOverlay / trafficLightPosition
  // 时把窗口控制器那一段留出来，标签就能和「关闭 / 最小化」排在同一行。
  top: 'flex-row pl-[var(--et-strip-inset-left,4px)] pr-[var(--et-strip-inset-right,4px)] py-[var(--et-strip-padding)]',
  side: 'flex-col p-1',
}

const TABS_BASE = 'et-tabs relative flex min-w-0 flex-1 items-center gap-0.5'
const TABS_LAYOUT: Record<Layout, string> = {
  top: 'flex-row overflow-x-auto overflow-y-hidden',
  side: 'flex-col overflow-y-auto overflow-x-hidden',
}

/** 标签：::before 归样式层的分隔线，状态层一律放 ::after */
const TAB_BASE = [
  'et-tab group relative flex shrink-0 items-center gap-1.5 touch-none',
  'h-strip px-2.5 font-et-ui text-tab text-ink-2',
  'min-w-[var(--et-tab-min)] max-w-[var(--et-tab-max)]',
  "after:pointer-events-none after:absolute after:inset-0 after:content-[''] after:bg-ink after:opacity-0",
  'hover:after:opacity-8 active:after:opacity-10',
  'aria-selected:bg-content aria-selected:text-ink',
].join(' ')
const TAB_LAYOUT: Record<Layout, string> = {
  top: 'rounded-t-tab',
  side: 'rounded-tab',
}

const ICON_BASE = 'et-tab-icon flex shrink-0 items-center justify-center'
const SPINNER_BASE = 'et-spinner block'
const TITLE_BASE = 'et-tab-title min-w-0 flex-1 truncate text-left'
const CLOSE_BASE = [
  'et-close flex h-4 w-4 items-center justify-center rounded-full text-ink-3',
  'opacity-0 transition-opacity group-hover:opacity-100 group-aria-selected:opacity-100',
  'hover:bg-ink/10 hover:text-ink',
].join(' ')

/**
 * 固定标签的关闭按钮：平时不占位（`hidden`），hover / 聚焦标签时才顶替图钉出现。
 * 与普通标签的差别只在这里——普通标签的关闭按钮一直在 DOM 里、靠 opacity 显隐。
 */
const CLOSE_PINNED = [
  'et-close hidden h-4 w-4 items-center justify-center rounded-full text-ink-3',
  'group-hover:flex group-focus-within:flex',
  'hover:bg-ink/10 hover:text-ink',
].join(' ')

/** 固定标签右侧的图钉图标（装饰性，`aria-hidden`） */
const PIN_BASE = 'et-pin flex h-4 w-4 items-center justify-center text-ink-3'
/** 有关闭按钮时，hover / 聚焦标签就把图钉收起来，让位给 × */
const PIN_HIDE_ON_HOVER = 'group-hover:hidden group-focus-within:hidden'

const BADGE_BASE = 'et-badge flex shrink-0 items-center justify-center rounded-full'
const BADGE_KIND: Record<'dot' | 'count', string> = {
  dot: 'h-2 w-2',
  count: 'h-4 min-w-4 px-1 text-[10px] leading-none',
}

/** 进度条宽度**只**由行内 `--et-progress` 驱动，不写任何 width 工具类 */
const PROGRESS_BASE = 'et-progress pointer-events-none absolute bottom-0 left-0 h-[2px]'

const NEWTAB_BASE =
  'et-newtab flex h-6 w-6 items-center justify-center rounded-tab text-ink-3 hover:bg-ink/10 hover:text-ink'

const SEP_LAYOUT: Record<Layout, string> = {
  top: 'et-sep mx-1 h-4 w-px self-center',
  side: 'et-sep my-1 h-px w-full self-stretch',
}

/** 插入指示线用 hidden 控制显隐，不写 display 工具类 */
const LINE_BASE = 'et-insert-line pointer-events-none absolute z-10'
const LINE_LAYOUT: Record<Layout, string> = {
  top: 'top-1 bottom-1 left-0 w-0.5',
  side: 'left-1 right-1 top-0 h-0.5',
}

/* ------------------------------------------------------------------ */
/* 工具                                                                */
/* ------------------------------------------------------------------ */

/** 进度值 → CSS 变量文本：0.62 → `.62`，1 → `1`，0 → `0` */
function fmtProgress(value: number): string {
  const s = String(Number(value.toFixed(4)))
  return s.startsWith('0.') ? s.slice(1) : s
}

/** 非 DOM 环境（SSR / 纯 node）下不炸：退化成空基类 */
const Base = (typeof HTMLElement !== 'undefined' ? HTMLElement : class {}) as typeof HTMLElement

interface TabParts {
  icon: HTMLElement
  title: HTMLElement
  badge: HTMLElement
  pin: HTMLElement
  close: HTMLButtonElement
  progress: HTMLElement
}

/* ------------------------------------------------------------------ */
/* 元素                                                                */
/* ------------------------------------------------------------------ */

export class EtTabBar extends Base {
  private _store: TabsStoreApi | null = null
  private _paneId: PaneId | null = null
  private _options: TabBarOptions | null = null

  private _layout: Layout = 'top'
  private _resolvedPaneId: PaneId | null = null
  private _connected = false
  private _wired = false
  private _unsub: (() => void) | null = null

  private _tabsEl: HTMLElement | null = null
  private _newTabEl: HTMLButtonElement | null = null
  private _lineEl: HTMLElement | null = null
  private _sepEl: HTMLElement | null = null
  /** 尺寸变化时重新判定标题是否被截断（窗口缩放 / 标签条宽度变化） */
  private _ro: ResizeObserver | null = null

  /** tabId → 标签根元素（keyed reconcile 的核心） */
  private _tabEls = new Map<TabId, HTMLElement>()
  /** tabId → 默认渲染器的子节点槽位 */
  private _parts = new Map<TabId, TabParts>()
  /** tabId → 当前是否由 `renderers.tab` 渲染 */
  private _custom = new Map<TabId, boolean>()
  /** tabId → 上一次写进图标槽的字符串（避免重复解析 HTML） */
  private _iconSigs = new Map<TabId, string>()

  /* ---------------------------------------------------------------- */
  /* property：store / paneId / options                                */
  /* ---------------------------------------------------------------- */

  get store(): TabsStoreApi | null {
    return this._store
  }

  set store(value: TabsStoreApi | null) {
    if (this._store === value) return
    this._store = value
    this.bind()
    this.refresh()
  }

  get paneId(): PaneId | null {
    return this._paneId
  }

  set paneId(value: PaneId | null) {
    if (this._paneId === value) return
    this._paneId = value
    this.refresh()
  }

  get options(): TabBarOptions | null {
    return this._options
  }

  set options(value: TabBarOptions | null) {
    this._options = value
    this.refresh()
  }

  /* ---------------------------------------------------------------- */
  /* 生命周期                                                          */
  /* ---------------------------------------------------------------- */

  connectedCallback(): void {
    this._connected = true
    this.ensureSkeleton()
    if (!this._ro && typeof ResizeObserver !== 'undefined') {
      this._ro = new ResizeObserver(() => this.syncTruncation())
      this._ro.observe(this)
    }
    if (!this._wired) {
      this._wired = true
      this.addEventListener('click', this.onClick)
      this.addEventListener('keydown', this.onKeyDown as EventListener)
      this.addEventListener('pointerdown', this.onPointerDown)
    }
    this.bind()
    this.refresh()
  }

  disconnectedCallback(): void {
    this._connected = false
    this._ro?.disconnect()
    this._ro = null
    this.unbind()
  }

  /** 幂等：先退订再订阅，重复调用不会叠加订阅 */
  private bind(): void {
    this.unbind()
    if (!this._connected || !this._store) return
    const store = this._store
    this._unsub = store.subscribe(() => this.refresh())
  }

  private unbind(): void {
    if (!this._unsub) return
    const off = this._unsub
    this._unsub = null
    off()
  }

  /* ---------------------------------------------------------------- */
  /* 骨架                                                              */
  /* ---------------------------------------------------------------- */

  private ensureSkeleton(): void {
    if (this._tabsEl || typeof document === 'undefined') return

    const tabsEl = document.createElement('div')
    const line = document.createElement('div')
    line.hidden = true
    const newTab = document.createElement('button')
    newTab.type = 'button'
    newTab.setAttribute('aria-label', '新建标签')
    newTab.innerHTML = PLUS_ICON_SVG

    this._tabsEl = tabsEl
    this._lineEl = line
    this._newTabEl = newTab
    this._sepEl = document.createElement('div')

    tabsEl.appendChild(line)
    this.appendChild(tabsEl)
    this.appendChild(newTab)
    this.setAttribute('role', 'tablist')
  }

  /* ---------------------------------------------------------------- */
  /* 渲染                                                              */
  /* ---------------------------------------------------------------- */

  /** 手动重绘（store 订阅已覆盖绝大多数场景） */
  refresh(): void {
    if (typeof document === 'undefined') return
    this.ensureSkeleton()
    const tabsEl = this._tabsEl as HTMLElement
    const lineEl = this._lineEl as HTMLElement
    const newTabEl = this._newTabEl as HTMLButtonElement

    const snapshot = this._store ? this._store.getSnapshot() : null
    const layout: Layout = snapshot?.layout === 'side' ? 'side' : 'top'
    this._layout = layout

    // paneId 缺省时退回焦点面板，方便标签条单独使用
    const paneId = this._paneId ?? snapshot?.activePaneId ?? null
    this._resolvedPaneId = paneId
    const pane = snapshot && paneId ? (findPane(snapshot.root, paneId) as PaneNode | undefined) : undefined

    const cn: ClassNames = this._options?.classNames ?? {}
    const renderers = this._options?.renderers

    /* 宿主与骨架 */
    setClassNames(this, cls(STRIP_BASE, STRIP_LAYOUT[layout], cn.strip))
    this.setAttribute('role', 'tablist')
    this.setAttribute('data-layout', layout)
    this.setAttribute('aria-orientation', layout === 'side' ? 'vertical' : 'horizontal')
    if (paneId) {
      this.setAttribute('data-pane', paneId)
      tabsEl.setAttribute('data-pane', paneId)
    } else {
      this.removeAttribute('data-pane')
      tabsEl.removeAttribute('data-pane')
    }
    setClassNames(tabsEl, cls(TABS_BASE, TABS_LAYOUT[layout], cn.tabs))
    setClassNames(newTabEl, cls(NEWTAB_BASE, cn.newTab))
    setClassNames(lineEl, cls(LINE_BASE, LINE_LAYOUT[layout], cn.insertLine))
    if (this._sepEl) setClassNames(this._sepEl, cls(SEP_LAYOUT[layout], cn.sep))

    const ids = pane ? pane.tabs : []
    const activeId = pane ? pane.activeId : null
    const tabs = snapshot ? snapshot.tabs : {}

    /* 1) 清掉已经消失的标签 */
    const wanted = new Set(ids)
    for (const [id, el] of this._tabEls) {
      if (wanted.has(id)) continue
      el.remove()
      this._tabEls.delete(id)
      this._parts.delete(id)
      this._custom.delete(id)
      this._iconSigs.delete(id)
    }

    /* 2) 复用 / 新建，并算出目标顺序（含固定标签与普通标签之间的 .et-sep） */
    const desired: HTMLElement[] = []
    let prevPinned = false
    let sepUsed = false
    for (const id of ids) {
      const tab = tabs[id]
      if (!tab) continue
      const pinned = tab.pinned === true
      if (prevPinned && !pinned && !sepUsed && this._sepEl) {
        desired.push(this._sepEl)
        sepUsed = true
      }
      prevPinned = pinned
      desired.push(this.ensureTabEl(id, tab, id === activeId, layout, cn, renderers))
    }
    if (!sepUsed && this._sepEl) this._sepEl.remove()
    desired.push(lineEl)

    /* 3) 按目标顺序摆放（只移动需要移动的节点） */
    let ref = tabsEl.firstElementChild
    for (const node of desired) {
      if (node === ref) {
        ref = ref.nextElementSibling
        continue
      }
      tabsEl.insertBefore(node, ref)
    }

    this.syncTruncation()
  }

  /**
   * 判定每个标题是否**真的**被截断，写成 `data-truncated`。
   *
   * 样式层只在 `data-truncated="true"` 时给标题加尾部渐隐 mask —— 否则没溢出的标题
   * 右侧也会被渐隐吃掉一截（看起来像被遮挡）。这里读一次布局即可算完所有标题。
   */
  private syncTruncation(): void {
    for (const parts of this._parts.values()) {
      const title = parts.title
      if (!title.isConnected) continue
      const truncated = title.scrollWidth > title.clientWidth + 1
      if (truncated) {
        if (title.getAttribute('data-truncated') !== 'true') title.setAttribute('data-truncated', 'true')
      } else if (title.hasAttribute('data-truncated')) {
        title.removeAttribute('data-truncated')
      }
    }
  }

  /** 拿到（必要时创建）某个 tabId 的标签元素，并更新它的内容 */
  private ensureTabEl(
    id: TabId,
    tab: TabState,
    active: boolean,
    layout: Layout,
    cn: ClassNames,
    renderers: TabsRenderers | undefined,
  ): HTMLElement {
    const custom = typeof renderers?.tab === 'function'
    const prev = this._tabEls.get(id)
    const wasCustom = this._custom.get(id) === true

    if (custom) {
      const fresh =
        this.buildCustomTab(tab, active, layout, cn, renderers as TabsRenderers) ??
        this.buildDefaultTab(id)
      if (prev && prev !== fresh) prev.replaceWith(fresh)
      this._tabEls.set(id, fresh)
      this._custom.set(id, true)
      this._parts.delete(id)
      this._iconSigs.delete(id)
      return fresh
    }

    let el = prev
    if (!el || wasCustom) {
      el = this.buildDefaultTab(id)
      if (prev && prev !== el) prev.replaceWith(el)
      this._tabEls.set(id, el)
      this._custom.set(id, false)
    }
    this.updateDefaultTab(el, id, tab, active, layout, cn, renderers)
    return el
  }

  /** 默认渲染器的标签骨架：五个固定槽位，之后只更新内容、不重建 */
  private buildDefaultTab(id: TabId): HTMLElement {
    const el = document.createElement('div')
    const close = document.createElement('button')
    close.type = 'button'
    close.innerHTML = CLOSE_ICON_SVG
    const pin = document.createElement('span')
    pin.setAttribute('aria-hidden', 'true')
    pin.innerHTML = PIN_ICON_SVG
    const parts: TabParts = {
      icon: document.createElement('span'),
      title: document.createElement('span'),
      badge: document.createElement('i'),
      pin,
      close,
      progress: document.createElement('span'),
    }
    this._parts.set(id, parts)
    return el
  }

  /** `renderers.tab`：完全自定义标签内容；库只补齐样式 / 拖拽 / 无障碍必需的类名与属性 */
  private buildCustomTab(
    tab: TabState,
    active: boolean,
    layout: Layout,
    cn: ClassNames,
    renderers: TabsRenderers,
  ): HTMLElement | null {
    const pinned = tab.pinned === true
    const className = cls(
      TAB_BASE,
      TAB_LAYOUT[layout],
      cn.tab,
      active ? cn.tabActive : null,
      pinned ? cn.tabPinned : null,
    )
    let out: string | Node
    try {
      out = renderers.tab!({ tab, active, pinned, className })
    } catch {
      return null
    }
    const el = toElement(out) as HTMLElement | null
    if (!el) return null
    // 追加语义：库的结构钩子与状态变体必须活着，宿主自己的类原样保留
    setClassNames(el, className)
    this.applyTabAttrs(el, tab, active)
    return el
  }

  private applyTabAttrs(el: HTMLElement, tab: TabState, active: boolean): void {
    el.setAttribute('role', 'tab')
    el.setAttribute('data-tab', tab.id)
    el.setAttribute('aria-selected', active ? 'true' : 'false')
    el.setAttribute('tabindex', active ? '0' : '-1')
    el.setAttribute('data-pinned', tab.pinned === true ? 'true' : 'false')
    el.setAttribute('data-loading', tab.loading === true ? 'true' : 'false')
    // data-closable 描述的是「用户能不能关掉它」：固定标签也能被用户显式关闭
    el.setAttribute('data-closable', isTabUserClosable(tab) ? 'true' : 'false')
  }

  private updateDefaultTab(
    el: HTMLElement,
    id: TabId,
    tab: TabState,
    active: boolean,
    layout: Layout,
    cn: ClassNames,
    renderers: TabsRenderers | undefined,
  ): void {
    const parts = this._parts.get(id)
    if (!parts) return
    const pinned = tab.pinned === true
    const closable = isTabUserClosable(tab)

    setClassNames(
      el,
      cls(
        TAB_BASE,
        TAB_LAYOUT[layout],
        cn.tab,
        active ? cn.tabActive : null,
        pinned ? cn.tabPinned : null,
      ),
    )
    this.applyTabAttrs(el, tab, active)

    const children: HTMLElement[] = []

    /* 图标 / spinner：loading 时用 spinner 顶替图标 */
    setClassNames(parts.icon, cls(ICON_BASE, cn.tabIcon))
    const loading = tab.loading === true
    if (loading) {
      if (this._iconSigs.get(id) !== 'spinner') {
        const spinner = document.createElement('span')
        setClassNames(spinner, cls(SPINNER_BASE, cn.spinner))
        setContent(parts.icon, spinner)
        this._iconSigs.set(id, 'spinner')
      }
      children.push(parts.icon)
    } else {
      const icon = renderIcon(tab, { tab, size: DEFAULT_ICON_SIZE }, renderers)
      if (icon === null) {
        this._iconSigs.delete(id)
      } else if (typeof icon === 'string') {
        if (this._iconSigs.get(id) !== icon) {
          setContent(parts.icon, icon)
          this._iconSigs.set(id, icon)
        }
        children.push(parts.icon)
      } else {
        setContent(parts.icon, icon)
        this._iconSigs.set(id, 'node')
        children.push(parts.icon)
      }
    }

    /* 标题：固定标签也照常显示标题（固定只是排序与批量关闭的语义，不影响可读性） */
    setClassNames(parts.title, cls(TITLE_BASE, cn.tabTitle))
    const title = typeof tab.title === 'string' ? tab.title : ''
    if (parts.title.textContent !== title) parts.title.textContent = title
    children.push(parts.title)

    /* 徽标 */
    const badge = tab.badge
    if (badge) {
      const kind = badge.type === 'dot' ? 'dot' : 'count'
      setClassNames(parts.badge, cls(BADGE_BASE, BADGE_KIND[kind], cn.badge))
      parts.badge.setAttribute('data-tone', badge.tone ?? 'danger')
      parts.badge.setAttribute('data-type', kind)
      const n = typeof badge.n === 'number' ? badge.n : 0
      const text = kind === 'dot' ? '' : n > 99 ? '99+' : String(n)
      if (parts.badge.textContent !== text) parts.badge.textContent = text
      children.push(parts.badge)
    }

    /* 固定图标：只在固定标签上出现，排在标题 / 徽标之后、关闭按钮的位置 */
    if (pinned) {
      setClassNames(parts.pin, cls(PIN_BASE, closable ? PIN_HIDE_ON_HOVER : null, cn.pin))
      children.push(parts.pin)
    }

    /* 关闭按钮：用户显式关闭（closable !== false；固定标签 hover / 聚焦时才出现） */
    if (closable) {
      setClassNames(parts.close, cls(pinned ? CLOSE_PINNED : CLOSE_BASE, cn.close))
      parts.close.setAttribute('aria-label', `关闭 ${id}`)
      children.push(parts.close)
    }

    /* 进度条：宽度只由行内 --et-progress 驱动 */
    const progress =
      typeof tab.progress === 'number' && Number.isFinite(tab.progress)
        ? Math.min(1, Math.max(0, tab.progress))
        : null
    if (progress !== null) {
      setClassNames(parts.progress, cls(PROGRESS_BASE, cn.progress))
      parts.progress.style.setProperty('--et-progress', fmtProgress(progress))
      children.push(parts.progress)
    }

    /* 子节点：先摘掉不再需要的，再按目标顺序摆放 */
    const keep = new Set<Element>(children)
    for (const child of [...el.children]) if (!keep.has(child)) child.remove()
    let ref = el.firstElementChild
    for (const node of children) {
      if (node === ref) {
        ref = ref.nextElementSibling
        continue
      }
      el.insertBefore(node, ref)
    }
  }

  /* ---------------------------------------------------------------- */
  /* 事件                                                              */
  /* ---------------------------------------------------------------- */

  private emit(type: string, detail: Record<string, unknown>): void {
    this.dispatchEvent(new CustomEvent(type, { detail, bubbles: true, composed: true }))
  }

  private onClick = (e: Event): void => {
    const target = e.target as Element | null
    if (!target || typeof target.closest !== 'function') return
    if (target.closest('.et-close')) {
      const tabId = target.closest('.et-tab')?.getAttribute('data-tab')
      if (tabId) this.emit('et-tab-close', { tabId, paneId: this._resolvedPaneId })
      return
    }
    if (target.closest('.et-newtab')) {
      this.emit('et-tab-new', { paneId: this._resolvedPaneId })
      return
    }
    const tabId = target.closest('.et-tab')?.getAttribute('data-tab')
    if (tabId) this.emit('et-tab-activate', { tabId, paneId: this._resolvedPaneId })
  }

  private onPointerDown = (e: Event): void => {
    const target = e.target as Element | null
    if (!target || typeof target.closest !== 'function') return
    if (target.closest('.et-close') || target.closest('.et-newtab')) return
    const tabId = target.closest('.et-tab')?.getAttribute('data-tab')
    if (!tabId) return
    this.emit('et-tab-pointerdown', {
      tabId,
      paneId: this._resolvedPaneId,
      event: e as PointerEvent,
    })
  }

  private onKeyDown = (e: KeyboardEvent): void => {
    const target = e.target as Element | null
    const tabEl = target && typeof target.closest === 'function' ? target.closest('.et-tab') : null
    if (!tabEl) return
    const currentId = tabEl.getAttribute('data-tab') ?? ''
    const ids = this.orderedIds()
    const index = ids.indexOf(currentId)
    if (index < 0) return

    const vertical = this._layout === 'side'
    const nextKey = vertical ? 'ArrowDown' : 'ArrowRight'
    const prevKey = vertical ? 'ArrowUp' : 'ArrowLeft'

    if (e.key === 'Delete') {
      e.preventDefault()
      this.emit('et-tab-close', { tabId: currentId, paneId: this._resolvedPaneId })
      return
    }

    let targetIndex = -1
    if (e.key === nextKey) targetIndex = Math.min(index + 1, ids.length - 1)
    else if (e.key === prevKey) targetIndex = Math.max(index - 1, 0)
    else if (e.key === 'Home') targetIndex = 0
    else if (e.key === 'End') targetIndex = ids.length - 1
    else return

    e.preventDefault()
    const nextId = ids[targetIndex] as string
    this._tabEls.get(nextId)?.focus()
    this.emit('et-tab-activate', { tabId: nextId, paneId: this._resolvedPaneId })
  }

  /* ---------------------------------------------------------------- */
  /* 拖拽辅助（B 组调用）                                              */
  /* ---------------------------------------------------------------- */

  /** 当前 DOM 顺序下的标签元素（跳过 .et-sep / .et-insert-line） */
  private orderedTabEls(): HTMLElement[] {
    const box = this._tabsEl
    if (!box) return []
    const out: HTMLElement[] = []
    for (const child of [...box.children]) {
      if (child.classList.contains('et-tab')) out.push(child as HTMLElement)
    }
    return out
  }

  private orderedIds(): string[] {
    return this.orderedTabEls().map(el => el.getAttribute('data-tab') ?? '')
  }

  /**
   * 按视口坐标求「应该插入到第几个位置之前」。
   * 下标按面板内**全部**标签计（含固定标签）；点在标签条外返回 -1。
   */
  insertIndexAt(clientX: number, clientY: number): number {
    const strip = this.stripRect()
    if (
      clientX < strip.left ||
      clientX > strip.right ||
      clientY < strip.top ||
      clientY > strip.bottom
    ) {
      return -1
    }
    const els = this.orderedTabEls()
    if (els.length === 0) return 0
    const vertical = this._layout === 'side'
    const pos = vertical ? clientY : clientX
    for (let i = 0; i < els.length; i += 1) {
      const r = (els[i] as HTMLElement).getBoundingClientRect()
      const mid = vertical ? (r.top + r.bottom) / 2 : (r.left + r.right) / 2
      if (pos < mid) return i
    }
    return els.length
  }

  /** 显示插入指示线；`index` 为 `insertIndexAt()` 的返回值，-1 表示隐藏 */
  showInsertLine(index: number): void {
    const line = this._lineEl
    const box = this._tabsEl
    if (!line || !box) return
    if (!Number.isFinite(index) || index < 0) {
      this.hideInsertLine()
      return
    }
    const els = this.orderedTabEls()
    const vertical = this._layout === 'side'
    const boxRect = box.getBoundingClientRect()
    let offset = 0
    if (els.length > 0) {
      const i = Math.min(Math.floor(index), els.length)
      if (i >= els.length) {
        const r = (els[els.length - 1] as HTMLElement).getBoundingClientRect()
        offset = vertical
          ? r.bottom - boxRect.top + box.scrollTop
          : r.right - boxRect.left + box.scrollLeft
      } else {
        const r = (els[i] as HTMLElement).getBoundingClientRect()
        offset = vertical
          ? r.top - boxRect.top + box.scrollTop
          : r.left - boxRect.left + box.scrollLeft
      }
    }
    line.hidden = false
    line.setAttribute('data-index', String(Math.floor(index)))
    line.style.transform = vertical ? `translateY(${offset}px)` : `translateX(${offset}px)`
  }

  hideInsertLine(): void {
    const line = this._lineEl
    if (!line) return
    line.hidden = true
  }

  /** 某个标签元素的包围盒（视口坐标）；不存在返回 null */
  tabRect(tabId: TabId): DOMRect | null {
    const el = this._tabEls.get(tabId)
    return el ? el.getBoundingClientRect() : null
  }

  /** 标签条自身的包围盒（视口坐标） */
  stripRect(): DOMRect {
    return this.getBoundingClientRect()
  }

  /** 把某个标签滚动到可见（只动 `.et-tabs` 的滚动位置，不动祖先滚动） */
  scrollTabIntoView(tabId: TabId): void {
    const el = this._tabEls.get(tabId)
    const box = this._tabsEl
    if (!el || !box) return
    const r = el.getBoundingClientRect()
    const b = box.getBoundingClientRect()
    if (this._layout === 'side') {
      if (r.top < b.top) box.scrollTop -= b.top - r.top
      else if (r.bottom > b.bottom) box.scrollTop += r.bottom - b.bottom
      return
    }
    if (r.left < b.left) box.scrollLeft -= b.left - r.left
    else if (r.right > b.right) box.scrollLeft += r.right - b.right
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'et-tab-bar': EtTabBar
  }
}

/**
 * 注册自定义元素（**必须在使用前显式调用**，本模块不自动注册）。
 *
 * 为什么不在模块顶层自动 define：
 *  - package.json 的 `sideEffects` 只列了 `dist/define.js`，打包器可能把本模块摇掉，
 *    依赖「import 副作用」注册元素并不可靠；
 *  - 只做 `import type { EtTabBar }` 时模块根本不会被求值；
 *  - B 组测试里用 `tests/dom/__doubles__/tab-bar.ts` 抢占同一个标签名，
 *    模块级自动注册会让替身静默失效。
 *
 * 约定：`src/define.ts`（或 `<et-tabs>` 的入口）调用一次 `defineTabBar()`。
 *
 * - 同一标签名重复调用是安全的（已注册则直接返回）；
 * - 换一个标签名时浏览器不允许复用同一个构造器，这里自动退化成 `class extends EtTabBar`，
 *   方便测试里用唯一标签名注册（jsdom / 浏览器都不允许同一构造器 define 两次）。
 */
export function defineTabBar(tag = 'et-tab-bar'): void {
  if (typeof customElements === 'undefined') return
  if (customElements.get(tag)) return
  try {
    customElements.define(tag, EtTabBar)
  } catch {
    customElements.define(tag, class extends EtTabBar {})
  }
}
