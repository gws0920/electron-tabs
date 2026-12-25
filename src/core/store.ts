/**
 * core/store · 状态树 + 命令 + 事件
 *
 * 约定（与 `docs/ARCHITECTURE.md` §3 一致）：
 *  - 零 DOM 依赖；id 来自 `ids.ts` 的计数器（`t1` / `p1` / `s1`）；
 *  - 每个写操作都走同一条流水线：**校验 → 改状态 → normalize → rev+1 → 语义事件 → `change`**；
 *  - 非法输入一律返回 `false` / `null` / `''` / `[]`，**绝不抛异常**（AI 调用不能被异常打断）；
 *  - `getSnapshot()` 每次返回深拷贝的新对象，外部改不动内部状态。
 *
 * 事件顺序（同一命令内）：
 *  `tab-open` / `tab-close` / `tab-move` / `tab-update` / `pane-split` / `pane-resize` / `layout-change`
 *  → `tab-activate`（激活项发生变化时）→ `pane-remove`（normalize 剪掉空面板）→ `pane-activate` → `change`
 */

import { Emitter } from './emitter'
import { IdFactory } from './ids'
import { createDedupeKey, hasDedupeUrl } from './dedupe'
import {
  clampRatio,
  cloneNode,
  cloneTab,
  collectPanes,
  collectTabIds,
  deepClone,
  findOrphanTabs,
  findPane,
  findPaneOfTab,
  findSplit,
  locateTab,
  normalizeTree,
  replaceNode,
} from './tree'
import type {
  Badge,
  DedupeFn,
  DedupeOptions,
  Edge,
  Layout,
  MoveInput,
  OpenInput,
  PaneId,
  PaneNode,
  SplitDir,
  SplitInput,
  SplitId,
  SplitNode,
  TabId,
  TabLocation,
  TabsEventMap,
  TabsEventType,
  TabsListener,
  TabsSnapshot,
  TabsStoreApi,
  TabsStoreOptions,
  TabState,
  TabsNode,
} from '../types'

/** `restore` 允许的最大树深度（防止恶意 / 循环结构打爆栈） */
const MAX_TREE_DEPTH = 64

/** 可选钩子（附加能力，不属于 `TabsStoreOptions` 契约） */
export interface TabsStoreHooks {
  /** 事件监听器抛错时的回调；默认 `console.error` */
  onListenerError?: (error: unknown, type: TabsEventType) => void
}

/**
 * 标签是否可被 **API / 批量**关闭（`close(id)` 默认 reason、`closeOthers()`、`closeAll()`）：
 * `closable !== false` 且**不是固定标签**。
 *
 * 用户显式关闭（点 × / Delete / Ctrl+W）用 `isTabUserClosable`（固定标签也能关）。
 */
export function isTabClosable(tab: Partial<TabState> | null | undefined): boolean {
  if (!tab) return false
  return tab.closable !== false && tab.pinned !== true
}

/**
 * 标签是否可被**用户显式**关闭（点标签上的 × / Delete / Ctrl+W）：
 * 只看 `closable !== false`，**固定标签也能关**（固定只是「排在最前 + 批量关闭时保留」，
 * 不代表用户不能亲手关掉它）。
 *
 * dom 层渲染关闭按钮、`data-closable` 属性与 `close(id, 'user')` 用这个判断。
 */
export function isTabUserClosable(tab: Partial<TabState> | null | undefined): boolean {
  if (!tab) return false
  return tab.closable !== false
}

export class TabsStore implements TabsStoreApi {
  private readonly ids: IdFactory
  private readonly emitter: Emitter<TabsEventMap>
  private readonly dedupeKey: DedupeFn | null
  private readonly maxTabsPerPane: number | null

  private rev = 0
  private layout: Layout = 'top'
  private tabs: Record<TabId, TabState> = {}
  private root: TabsNode
  private activePaneId: PaneId | null

  constructor(options: TabsStoreOptions = {}, hooks: TabsStoreHooks = {}) {
    const opts = isPlainObject(options) ? (options as TabsStoreOptions) : {}
    this.ids = new IdFactory(isPlainObject(opts.idPrefix) ? opts.idPrefix : {})
    this.emitter = new Emitter<TabsEventMap>(hooks?.onListenerError)
    this.dedupeKey = createDedupeKey(opts.dedupe as DedupeFn | DedupeOptions | false | undefined)
    this.maxTabsPerPane = toMaxTabs(opts.maxTabsPerPane)
    this.layout = opts.layout === 'side' ? 'side' : 'top'

    const firstPane: PaneNode = { type: 'pane', id: this.ids.nextPane(), tabs: [], activeId: null }
    this.root = firstPane
    this.activePaneId = firstPane.id

    const inits = Array.isArray(opts.tabs) ? opts.tabs : []
    for (const init of inits) {
      if (!isPlainObject(init)) continue
      this.open(init as unknown as OpenInput)
    }
    // 构造不算「变更」：初始快照的 rev 归零，第一次命令之后才是 1
    this.rev = 0
  }

  /* ---------------------------------------------------------------- */
  /* 读取                                                              */
  /* ---------------------------------------------------------------- */

  getSnapshot(): TabsSnapshot {
    const tabs: Record<TabId, TabState> = {}
    for (const id of Object.keys(this.tabs)) tabs[id] = cloneTab(this.tabs[id])
    return {
      rev: this.rev,
      layout: this.layout,
      tabs,
      root: cloneNode(this.root),
      activePaneId: this.activePaneId,
      order: collectTabIds(this.root),
    }
  }

  getTab(tabId: TabId): TabState | undefined {
    if (typeof tabId !== 'string') return undefined
    const tab = this.tabs[tabId]
    return tab ? cloneTab(tab) : undefined
  }

  getPane(paneId: PaneId): PaneNode | undefined {
    if (typeof paneId !== 'string') return undefined
    const pane = findPane(this.root, paneId)
    return pane ? cloneNode(pane) : undefined
  }

  findTabByUrl(url: string): TabState | undefined {
    const found = this.findByUrl(url)
    return found ? cloneTab(found) : undefined
  }

  locate(tabId: TabId): TabLocation | undefined {
    if (typeof tabId !== 'string') return undefined
    return locateTab(this.root, tabId)
  }

  /**
   * 附加能力：某个标签当前能否被 **API / 批量**关闭（`close` / `closeOthers` / `closeAll` 共用）。
   * 固定标签返回 `false`；用户显式关闭（`close(id, 'user')`）不受此限制，见 `isTabUserClosable`。
   */
  canClose(tabId: TabId): boolean {
    if (typeof tabId !== 'string') return false
    return isTabClosable(this.tabs[tabId])
  }

  /* ---------------------------------------------------------------- */
  /* 订阅                                                              */
  /* ---------------------------------------------------------------- */

  subscribe(listener: (snapshot: TabsSnapshot) => void): () => void {
    if (typeof listener !== 'function') return () => {}
    return this.emitter.on('change', detail => {
      listener(detail.snapshot)
    })
  }

  on<T extends TabsEventType>(type: T, listener: TabsListener<T>): () => void {
    return this.emitter.on(type, listener)
  }

  off<T extends TabsEventType>(type: T, listener: TabsListener<T>): void {
    this.emitter.off(type, listener)
  }

  /* ---------------------------------------------------------------- */
  /* 命令                                                              */
  /* ---------------------------------------------------------------- */

  open(input: OpenInput): TabId {
    if (!isPlainObject(input)) return ''
    const { title, url, icon, pinned, loading, progress, badge, closable, meta } = input
    if (title !== undefined && typeof title !== 'string') return ''
    if (url !== undefined && typeof url !== 'string') return ''
    if (icon !== undefined && typeof icon !== 'string') return ''
    if (pinned !== undefined && typeof pinned !== 'boolean') return ''
    if (loading !== undefined && typeof loading !== 'boolean') return ''
    if (closable !== undefined && typeof closable !== 'boolean') return ''
    if (progress !== undefined && progress !== null && !isFiniteNumber(progress)) return ''
    if (badge !== undefined && badge !== null && !isBadge(badge)) return ''
    if (meta !== undefined && !isPlainObject(meta)) return ''
    if (input.activate !== undefined && typeof input.activate !== 'boolean') return ''
    if (input.dedupe !== undefined && typeof input.dedupe !== 'boolean') return ''
    if (input.index !== undefined && !isFiniteNumber(input.index)) return ''
    if (input.id !== undefined && (typeof input.id !== 'string' || input.id === '')) return ''
    if (input.paneId !== undefined && typeof input.paneId !== 'string') return ''

    const pane = input.paneId !== undefined ? findPane(this.root, input.paneId) : this.activePane()
    if (!pane) return ''
    if (input.id !== undefined && Object.prototype.hasOwnProperty.call(this.tabs, input.id)) return ''

    // 先构造候选标签（id 待定），去重命中时不会白白消耗一个 id
    const candidate: TabState = {
      id: input.id ?? '',
      title: typeof title === 'string' ? title : typeof url === 'string' ? url : '',
    }
    if (url !== undefined) candidate.url = url
    if (icon !== undefined) candidate.icon = icon
    if (pinned !== undefined) candidate.pinned = pinned
    if (loading !== undefined) candidate.loading = loading
    if (progress !== undefined) candidate.progress = progress === null ? null : clamp(progress, 0, 1)
    if (badge !== undefined) candidate.badge = badge === null ? null : deepClone(badge)
    if (closable !== undefined) candidate.closable = closable
    if (meta !== undefined) candidate.meta = deepClone(meta)

    if (input.dedupe !== false) {
      const existing = this.findByDedupe(candidate)
      if (existing) return this.reuse(existing, 'open')
    }

    const id = input.id ?? this.ids.nextTab()
    candidate.id = id
    this.tabs[id] = candidate

    const pinnedTab = candidate.pinned === true
    const pinnedCount = pane.tabs.filter(t => this.isPinned(t)).length
    let index: number
    if (input.index === undefined) {
      index = pinnedTab ? pinnedCount : pane.tabs.length
    } else {
      const raw = Math.trunc(input.index)
      index = pinnedTab ? clamp(raw, 0, pinnedCount) : clamp(raw, pinnedCount, pane.tabs.length)
    }
    pane.tabs.splice(index, 0, id)

    const paneId = pane.id
    const prevTabId = pane.activeId
    const prevPaneId = this.activePaneId
    const activate = input.activate !== false
    if (activate) {
      pane.activeId = id
      this.activePaneId = paneId
    }

    // 单面板标签数上限：丢弃最旧的非固定标签（刚打开的这个永远不丢）
    const evicted: Array<{ tab: TabState; paneId: PaneId }> = []
    if (this.maxTabsPerPane !== null) {
      while (pane.tabs.length > this.maxTabsPerPane) {
        const victimId = pane.tabs.find(t => t !== id && this.tabs[t] !== undefined && !this.isPinned(t))
        if (victimId === undefined) break
        const victim = this.tabs[victimId]
        this.removeFromPane(pane, victimId)
        delete this.tabs[victimId]
        evicted.push({ tab: cloneTab(victim), paneId })
      }
    }

    this.commit('open', prevPaneId, [
      () => {
        const loc = locateTab(this.root, id)
        this.emitter.emit('tab-open', {
          tab: cloneTab(candidate),
          paneId,
          index: loc?.index ?? index,
          reused: false,
        })
      },
      () => {
        for (const item of evicted) {
          this.emitter.emit('tab-close', {
            tabId: item.tab.id,
            tab: item.tab,
            paneId: item.paneId,
            reason: 'api',
          })
        }
      },
      () => {
        if (activate) {
          this.emitter.emit('tab-activate', { tabId: id, paneId, prevTabId })
          return
        }
        this.emitActivationIfChanged(paneId, prevTabId)
      },
    ])
    return id
  }

  /**
   * 关闭一个标签。
   *
   * `reason: 'api'`（默认）走 `isTabClosable`：固定标签 / `closable: false` 一律拒绝；
   * `reason: 'user'`（用户点了 × / 快捷键）走 `isTabUserClosable`：固定标签也能关，只受 `closable` 约束。
   */
  close(tabId: TabId, reason: 'api' | 'user' = 'api'): boolean {
    if (typeof tabId !== 'string') return false
    const tab = this.tabs[tabId]
    if (!tab) return false
    const allowed = reason === 'user' ? isTabUserClosable(tab) : isTabClosable(tab)
    if (!allowed) return false
    const loc = locateTab(this.root, tabId)
    if (!loc) return false
    const pane = findPane(this.root, loc.paneId) as PaneNode
    const paneId = pane.id
    const prevActive = pane.activeId
    const snapshotTab = cloneTab(tab)
    this.removeFromPane(pane, tabId)
    delete this.tabs[tabId]

    this.commit('close', this.activePaneId, [
      () => {
        this.emitter.emit('tab-close', { tabId, tab: snapshotTab, paneId, reason })
      },
      () => {
        this.emitActivationIfChanged(paneId, prevActive)
      },
    ])
    return true
  }

  closeOthers(tabId: TabId): TabId[] {
    if (typeof tabId !== 'string') return []
    const loc = locateTab(this.root, tabId)
    if (!loc) return []
    const pane = findPane(this.root, loc.paneId) as PaneNode
    const paneId = pane.id
    const prevActive = pane.activeId
    const closed: Array<{ tabId: TabId; tab: TabState }> = []
    for (const id of [...pane.tabs]) {
      if (id === tabId) continue
      const tab = this.tabs[id]
      if (!tab || !isTabClosable(tab)) continue
      this.removeFromPane(pane, id)
      delete this.tabs[id]
      closed.push({ tabId: id, tab: cloneTab(tab) })
    }
    if (closed.length === 0) return []
    pane.activeId = tabId

    this.commit('close-others', this.activePaneId, [
      () => {
        for (const item of closed) {
          this.emitter.emit('tab-close', { tabId: item.tabId, tab: item.tab, paneId, reason: 'api' })
        }
      },
      () => {
        if (prevActive !== tabId) {
          this.emitter.emit('tab-activate', { tabId, paneId, prevTabId: prevActive })
        }
      },
    ])
    return closed.map(item => item.tabId)
  }

  closeAll(paneId?: PaneId): TabId[] {
    let panes: PaneNode[]
    if (paneId !== undefined) {
      const pane = typeof paneId === 'string' ? findPane(this.root, paneId) : undefined
      if (!pane) return []
      panes = [pane]
    } else {
      panes = collectPanes(this.root)
    }

    const closed: Array<{ tabId: TabId; tab: TabState; paneId: PaneId }> = []
    const prevActives: Array<[PaneId, TabId | null]> = []
    for (const pane of panes) {
      prevActives.push([pane.id, pane.activeId])
      for (const id of [...pane.tabs]) {
        const tab = this.tabs[id]
        if (!tab || !isTabClosable(tab)) continue
        this.removeFromPane(pane, id)
        delete this.tabs[id]
        closed.push({ tabId: id, tab: cloneTab(tab), paneId: pane.id })
      }
    }
    if (closed.length === 0) return []

    this.commit('close-all', this.activePaneId, [
      () => {
        for (const item of closed) {
          this.emitter.emit('tab-close', {
            tabId: item.tabId,
            tab: item.tab,
            paneId: item.paneId,
            reason: 'api',
          })
        }
      },
      () => {
        for (const [id, prev] of prevActives) this.emitActivationIfChanged(id, prev)
      },
    ])
    return closed.map(item => item.tabId)
  }

  activate(tabId: TabId): boolean {
    if (typeof tabId !== 'string') return false
    const loc = locateTab(this.root, tabId)
    if (!loc) return false
    const pane = findPane(this.root, loc.paneId) as PaneNode
    if (pane.activeId === tabId && this.activePaneId === pane.id) return true
    const paneId = pane.id
    const prevTabId = pane.activeId
    const prevPaneId = this.activePaneId
    pane.activeId = tabId
    this.activePaneId = paneId

    // 只要真的改变了焦点（面板内激活项或聚焦面板变了）就发 tab-activate，
    // 即使该标签在自己面板里本来就是激活项 —— 监听器需要知道「现在全局激活的是它」
    this.commit('activate', prevPaneId, [
      () => {
        this.emitter.emit('tab-activate', { tabId, paneId, prevTabId })
      },
    ])
    return true
  }

  update(tabId: TabId, patch: Partial<TabState>): boolean {
    if (typeof tabId !== 'string') return false
    const tab = this.tabs[tabId]
    if (!tab) return false
    if (!isPlainObject(patch)) return false

    const next: TabState = { ...tab }
    const applied: Partial<TabState> = {}

    if ('title' in patch) {
      if (typeof patch.title !== 'string') return false
      if (patch.title !== tab.title) {
        next.title = patch.title
        applied.title = patch.title
      }
    }
    if ('url' in patch) {
      if (patch.url !== undefined && typeof patch.url !== 'string') return false
      if (patch.url !== tab.url) {
        next.url = patch.url
        applied.url = patch.url
      }
    }
    if ('icon' in patch) {
      if (patch.icon !== undefined && typeof patch.icon !== 'string') return false
      if (patch.icon !== tab.icon) {
        next.icon = patch.icon
        applied.icon = patch.icon
      }
    }
    if ('pinned' in patch) {
      if (typeof patch.pinned !== 'boolean') return false
      if (patch.pinned !== tab.pinned) {
        next.pinned = patch.pinned
        applied.pinned = patch.pinned
      }
    }
    if ('loading' in patch) {
      if (typeof patch.loading !== 'boolean') return false
      if (patch.loading !== tab.loading) {
        next.loading = patch.loading
        applied.loading = patch.loading
      }
    }
    if ('closable' in patch) {
      if (typeof patch.closable !== 'boolean') return false
      if (patch.closable !== tab.closable) {
        next.closable = patch.closable
        applied.closable = patch.closable
      }
    }
    if ('progress' in patch) {
      const raw = patch.progress
      if (raw !== undefined && raw !== null && !isFiniteNumber(raw)) return false
      const value = raw === undefined ? undefined : raw === null ? null : clamp(raw, 0, 1)
      if (value !== tab.progress) {
        next.progress = value
        applied.progress = value
      }
    }
    if ('badge' in patch) {
      const raw = patch.badge
      if (raw !== undefined && raw !== null && !isBadge(raw)) return false
      const value = raw === undefined ? undefined : raw === null ? null : deepClone(raw)
      if (!deepEqual(value, tab.badge)) {
        next.badge = value
        applied.badge = value
      }
    }
    if ('meta' in patch) {
      const raw = patch.meta
      if (raw !== undefined && !isPlainObject(raw)) return false
      const value = raw === undefined ? undefined : deepClone(raw)
      if (!deepEqual(value, tab.meta)) {
        next.meta = value
        applied.meta = value
      }
    }
    // patch.id 被忽略：id 不可改

    if (Object.keys(applied).length === 0) return true
    this.tabs[tabId] = next

    this.commit('update', this.activePaneId, [
      () => {
        this.emitter.emit('tab-update', { tabId, patch: deepClone(applied), tab: cloneTab(next) })
      },
    ])
    return true
  }

  move(input: MoveInput): boolean {
    if (!isPlainObject(input)) return false
    const { tabId } = input
    if (typeof tabId !== 'string') return false
    if (input.paneId !== undefined && typeof input.paneId !== 'string') return false
    if (input.index !== undefined && !isFiniteNumber(input.index)) return false

    const loc = locateTab(this.root, tabId)
    if (!loc) return false
    const fromPane = findPane(this.root, loc.paneId) as PaneNode
    const toPane = input.paneId !== undefined ? findPane(this.root, input.paneId) : fromPane
    if (!toPane) return false

    const from: TabLocation = { paneId: fromPane.id, index: loc.index }
    const fromPaneId = fromPane.id
    const pinnedTab = this.isPinned(tabId)
    const remaining = toPane.tabs.filter(id => id !== tabId)
    const pinnedCount = remaining.filter(id => this.isPinned(id)).length
    let index: number
    if (input.index === undefined) {
      index = pinnedTab ? pinnedCount : remaining.length
    } else {
      const raw = Math.trunc(input.index)
      index = pinnedTab ? clamp(raw, 0, pinnedCount) : clamp(raw, pinnedCount, remaining.length)
    }
    if (toPane === fromPane && index === loc.index) return true

    const prevActive = fromPane.activeId
    if (toPane === fromPane) {
      // 同面板重排：标签没离开面板，激活项保持不变
      fromPane.tabs.splice(loc.index, 1)
      fromPane.tabs.splice(index, 0, tabId)
    } else {
      this.removeFromPane(fromPane, tabId)
      toPane.tabs.splice(index, 0, tabId)
    }

    this.commit('move', this.activePaneId, [
      () => {
        const to = locateTab(this.root, tabId)
        if (to) this.emitter.emit('tab-move', { tabId, from, to })
        if (toPane !== fromPane) this.emitActivationIfChanged(fromPaneId, prevActive)
      },
    ])
    return true
  }

  split(input: SplitInput): PaneId | null {
    if (!isPlainObject(input)) return null
    const { paneId, edge } = input
    if (typeof paneId !== 'string') return null
    if (!isEdge(edge)) return null
    if (input.ratio !== undefined && !isFiniteNumber(input.ratio)) return null
    const pane = findPane(this.root, paneId)
    if (!pane) return null
    // 空面板会被 normalize 剪掉，因此必须指定要移过去的标签
    if (input.tabId === undefined || typeof input.tabId !== 'string') return null
    const tabId = input.tabId
    if (!this.tabs[tabId]) return null
    const srcPane = findPaneOfTab(this.root, tabId)
    if (!srcPane) return null
    // 源面板只剩这一个标签时，分屏后它会变空并被剪掉 → 视为非法输入
    if (srcPane.tabs.length <= 1) return null

    const ratio = clampRatio(input.ratio ?? 0.5)
    const dir: SplitDir = edge === 'left' || edge === 'right' ? 'row' : 'col'
    const newPaneId = this.ids.nextPane()
    const splitId = this.ids.nextSplit()
    const srcPaneId = srcPane.id
    const prevActive = srcPane.activeId

    this.removeFromPane(srcPane, tabId)

    const newPane: PaneNode = { type: 'pane', id: newPaneId, tabs: [tabId], activeId: tabId }
    const newFirst = edge === 'left' || edge === 'top'
    const splitNode: SplitNode = {
      type: 'split',
      id: splitId,
      dir,
      ratio,
      a: newFirst ? newPane : pane,
      b: newFirst ? pane : newPane,
    }
    const replaced = replaceNode(this.root, paneId, splitNode)
    if (!replaced.found || !replaced.root) return null
    this.root = replaced.root

    const prevPaneId = this.activePaneId
    this.activePaneId = newPaneId

    this.commit('split', prevPaneId, [
      () => {
        this.emitter.emit('pane-split', { paneId, newPaneId, splitId, dir, edge, ratio })
      },
      () => {
        this.emitActivationIfChanged(srcPaneId, prevActive)
      },
    ])
    return newPaneId
  }

  closePane(paneId: PaneId): boolean {
    if (typeof paneId !== 'string') return false
    const pane = findPane(this.root, paneId)
    if (!pane) return false
    const isLast = collectPanes(this.root).length <= 1

    const closed: Array<{ tabId: TabId; tab: TabState }> = []
    for (const id of [...pane.tabs]) {
      const tab = this.tabs[id]
      if (!tab) continue
      closed.push({ tabId: id, tab: cloneTab(tab) })
      delete this.tabs[id]
    }
    if (closed.length === 0 && isLast) return true

    pane.tabs = []
    pane.activeId = null

    let removed = false
    if (!isLast) {
      const result = replaceNode(this.root, paneId, null)
      if (result.found) {
        if (result.root) this.root = result.root
        removed = true
      }
    }

    this.commit('close-pane', this.activePaneId, [
      () => {
        for (const item of closed) {
          this.emitter.emit('tab-close', { tabId: item.tabId, tab: item.tab, paneId, reason: 'api' })
        }
      },
      () => {
        if (removed) this.emitter.emit('pane-remove', { paneId, reason: 'api' })
      },
    ])
    return true
  }

  setRatio(splitId: SplitId, ratio: number): boolean {
    if (typeof splitId !== 'string' || !isFiniteNumber(ratio)) return false
    const split = findSplit(this.root, splitId)
    if (!split) return false
    const next = clampRatio(ratio)
    if (split.ratio === next) return true
    split.ratio = next

    this.commit('resize', this.activePaneId, [
      () => {
        this.emitter.emit('pane-resize', { splitId, ratio: next })
      },
    ])
    return true
  }

  setLayout(layout: Layout): void {
    if (layout !== 'top' && layout !== 'side') return
    if (layout === this.layout) return
    const prev = this.layout
    this.layout = layout

    this.commit('layout', this.activePaneId, [
      () => {
        this.emitter.emit('layout-change', { layout, prev })
      },
    ])
  }

  goto(url: string, input: Partial<Omit<OpenInput, 'url'>> = {}): TabId {
    if (typeof url !== 'string' || url === '') return ''
    const rest = isPlainObject(input) ? input : {}
    if (rest.dedupe !== false) {
      const existing = this.findByUrl(url)
      if (existing) return this.reuse(existing, 'goto')
    }
    return this.open({ ...rest, url } as OpenInput)
  }

  requestTearOff(tabId: TabId, x: number, y: number): void {
    if (typeof tabId !== 'string') return
    const tab = this.tabs[tabId]
    if (!tab) return
    this.emitter.emit('tear-off', {
      tabId,
      tab: cloneTab(tab),
      x: isFiniteNumber(x) ? x : 0,
      y: isFiniteNumber(y) ? y : 0,
    })
  }

  detach(tabId: TabId): TabState | undefined {
    if (typeof tabId !== 'string') return undefined
    const tab = this.tabs[tabId]
    if (!tab) return undefined
    const loc = locateTab(this.root, tabId)
    if (!loc) return undefined
    const pane = findPane(this.root, loc.paneId) as PaneNode
    const paneId = pane.id
    const prevActive = pane.activeId
    const copy = cloneTab(tab)
    this.removeFromPane(pane, tabId)
    delete this.tabs[tabId]

    this.commit('detach', this.activePaneId, [
      () => {
        this.emitActivationIfChanged(paneId, prevActive)
      },
    ])
    return copy
  }

  /* ---------------------------------------------------------------- */
  /* 序列化                                                            */
  /* ---------------------------------------------------------------- */

  toJSON(): TabsSnapshot {
    return this.getSnapshot()
  }

  restore(snapshot: TabsSnapshot): void {
    if (!isPlainObject(snapshot)) return
    const root = sanitizeNode(snapshot.root, 0)
    if (!root) return
    const tabs = sanitizeTabs(snapshot.tabs)
    if (!tabs) return

    const layout = snapshot.layout === 'top' || snapshot.layout === 'side' ? snapshot.layout : this.layout
    const activePaneId = typeof snapshot.activePaneId === 'string' ? snapshot.activePaneId : null

    this.tabs = tabs
    this.root = root
    this.layout = layout
    this.activePaneId = activePaneId
    this.ids.reserveAll([...Object.keys(tabs), ...collectNodeIds(root)])

    // 整份替换：只发 change，不发语义事件；rev 继续递增
    this.commit('restore', activePaneId, [], { silent: true })
  }

  /* ---------------------------------------------------------------- */
  /* 内部工具                                                          */
  /* ---------------------------------------------------------------- */

  private isPinned(tabId: TabId): boolean {
    return this.tabs[tabId]?.pinned === true
  }

  private activePane(): PaneNode | undefined {
    if (this.activePaneId) {
      const pane = findPane(this.root, this.activePaneId)
      if (pane) return pane
    }
    return collectPanes(this.root)[0]
  }

  /** 标签的去重键；没有 url / 未开启去重 / 计算失败时返回 null */
  private keyOf(tab: TabState): string | null {
    if (!hasDedupeUrl(tab)) return null
    const fn = this.dedupeKey
    if (!fn) return null
    try {
      const key = fn(tab.url as string, tab)
      return typeof key === 'string' && key !== '' ? key : null
    } catch {
      return null
    }
  }

  private findByDedupe(candidate: TabState): TabState | undefined {
    const key = this.keyOf(candidate)
    if (key === null) return undefined
    for (const id of collectTabIds(this.root)) {
      const tab = this.tabs[id]
      if (!tab) continue
      if (this.keyOf(tab) === key) return tab
    }
    return undefined
  }

  /** 去重关闭时退化为「url 完全相等」 */
  private findByUrl(url: string): TabState | undefined {
    if (typeof url !== 'string' || url === '') return undefined
    if (!this.dedupeKey) {
      for (const id of collectTabIds(this.root)) {
        const tab = this.tabs[id]
        if (tab && tab.url === url) return tab
      }
      return undefined
    }
    return this.findByDedupe({ id: '', title: url, url })
  }

  /** 命中已有标签：激活它并返回其 id（不新建） */
  private reuse(existing: TabState, reason: string): TabId {
    const loc = locateTab(this.root, existing.id)
    if (!loc) return existing.id
    const pane = findPane(this.root, loc.paneId) as PaneNode
    const paneId = pane.id
    const prevTabId = pane.activeId
    const prevPaneId = this.activePaneId
    const changed = prevTabId !== existing.id || prevPaneId !== paneId
    if (changed) {
      pane.activeId = existing.id
      this.activePaneId = paneId
      this.rev += 1
    }

    this.emitter.emit('tab-open', {
      tab: cloneTab(existing),
      paneId,
      index: loc.index,
      reused: true,
    })
    if (prevTabId !== existing.id) {
      this.emitter.emit('tab-activate', { tabId: existing.id, paneId, prevTabId })
    }
    if (prevPaneId !== paneId) {
      this.emitter.emit('pane-activate', { paneId, prevPaneId })
    }
    if (changed) this.emitChange(reason)
    return existing.id
  }

  /** 从面板里摘掉标签；若它正是激活项，就让「顶替它位置的 / 前一个」标签接替 */
  private removeFromPane(pane: PaneNode, tabId: TabId): number {
    const index = pane.tabs.indexOf(tabId)
    if (index < 0) return -1
    pane.tabs.splice(index, 1)
    if (pane.activeId === tabId) {
      pane.activeId = pane.tabs[index] ?? pane.tabs[index - 1] ?? null
    }
    return index
  }

  /** 跑一遍不变量修复，返回被剪掉的面板 */
  private normalize(): PaneId[] {
    const { root, removedPanes } = normalizeTree(this.root, this.tabs, this.activePaneId)
    if (root) this.root = root
    for (const id of findOrphanTabs(this.root, this.tabs)) delete this.tabs[id]
    if (!this.activePaneId || !findPane(this.root, this.activePaneId)) {
      this.activePaneId = collectPanes(this.root)[0]?.id ?? null
    }
    return removedPanes
  }

  /**
   * 提交一次变更：normalize → rev+1 → 语义事件 → （normalize 产生的面板事件）→ change。
   * `deferred` 里的闭包在状态已经落定之后才执行，因此可以放心地按 id 重新定位。
   */
  private commit(
    reason: string,
    prevActivePaneId: PaneId | null,
    deferred: Array<() => void>,
    options: { silent?: boolean } = {},
  ): void {
    const removed = this.normalize()
    this.rev += 1
    for (const fn of deferred) fn()
    if (!options.silent) {
      for (const paneId of removed) this.emitter.emit('pane-remove', { paneId, reason: 'empty' })
      if (this.activePaneId !== prevActivePaneId && this.activePaneId !== null) {
        this.emitter.emit('pane-activate', { paneId: this.activePaneId, prevPaneId: prevActivePaneId })
      }
    }
    this.emitChange(reason)
  }

  private emitChange(reason: string): void {
    this.emitter.emit('change', { snapshot: this.getSnapshot(), reason })
  }

  /** 面板的激活项若因为本次操作发生了变化（且面板还在），补发 tab-activate */
  private emitActivationIfChanged(paneId: PaneId, prevActive: TabId | null): void {
    const pane = findPane(this.root, paneId)
    if (!pane) return
    if (pane.activeId === null || pane.activeId === prevActive) return
    this.emitter.emit('tab-activate', { tabId: pane.activeId, paneId, prevTabId: prevActive })
  }
}

/* ------------------------------------------------------------------ */
/* 模块级工具                                                          */
/* ------------------------------------------------------------------ */

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function isEdge(value: unknown): value is Edge {
  return value === 'left' || value === 'right' || value === 'top' || value === 'bottom'
}

function isBadge(value: unknown): value is Badge {
  if (!isPlainObject(value)) return false
  if (value.type !== 'dot' && value.type !== 'count') return false
  if (value.n !== undefined && !isFiniteNumber(value.n)) return false
  if (value.tone !== undefined && !isBadgeTone(value.tone)) return false
  return true
}

function isBadgeTone(value: unknown): boolean {
  return value === 'danger' || value === 'accent' || value === 'warning' || value === 'success'
}

function clamp(value: number, min: number, max: number): number {
  if (value < min) return min
  if (value > max) return max
  return value
}

function toMaxTabs(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) return null
  return value
}

/** 纯数据深比较（用于判断 patch 是否真的改了值） */
function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false
  if (Array.isArray(a) !== Array.isArray(b)) return false
  const aKeys = Object.keys(a as Record<string, unknown>)
  const bKeys = Object.keys(b as Record<string, unknown>)
  if (aKeys.length !== bKeys.length) return false
  return aKeys.every(key =>
    deepEqual((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]),
  )
}

/** 校验并复制外部传入的树；结构非法或太深时返回 null */
function sanitizeNode(value: unknown, depth: number): TabsNode | null {
  if (depth > MAX_TREE_DEPTH) return null
  if (!isPlainObject(value)) return null

  if (value.type === 'pane') {
    const id = value.id
    if (typeof id !== 'string' || id === '') return null
    if (!Array.isArray(value.tabs)) return null
    const tabs: TabId[] = []
    for (const item of value.tabs) if (typeof item === 'string') tabs.push(item)
    const activeId = typeof value.activeId === 'string' ? value.activeId : null
    return { type: 'pane', id, tabs, activeId }
  }

  if (value.type === 'split') {
    const id = value.id
    if (typeof id !== 'string' || id === '') return null
    if (value.dir !== 'row' && value.dir !== 'col') return null
    const a = sanitizeNode(value.a, depth + 1)
    const b = sanitizeNode(value.b, depth + 1)
    if (!a || !b) return null
    const ratio = isFiniteNumber(value.ratio) ? value.ratio : 0.5
    return { type: 'split', id, dir: value.dir, ratio, a, b }
  }

  return null
}

/** 校验并复制外部传入的 tabs 记录；不是对象时返回 null */
function sanitizeTabs(value: unknown): Record<TabId, TabState> | null {
  if (!isPlainObject(value)) return null
  const out: Record<TabId, TabState> = {}
  for (const [key, raw] of Object.entries(value)) {
    if (key === '' || !isPlainObject(raw)) continue
    const id = typeof raw.id === 'string' && raw.id !== '' ? raw.id : key
    // key 与 tab.id 不一致的条目无法确定归属，直接丢弃
    if (id !== key) continue
    out[key] = sanitizeTab(key, raw)
  }
  return out
}

function sanitizeTab(id: TabId, raw: Record<string, unknown>): TabState {
  const tab: TabState = { id, title: typeof raw.title === 'string' ? raw.title : '' }
  if (typeof raw.url === 'string') tab.url = raw.url
  if (typeof raw.icon === 'string') tab.icon = raw.icon
  if (typeof raw.pinned === 'boolean') tab.pinned = raw.pinned
  if (typeof raw.loading === 'boolean') tab.loading = raw.loading
  if (typeof raw.closable === 'boolean') tab.closable = raw.closable
  if (raw.progress === null) tab.progress = null
  else if (isFiniteNumber(raw.progress)) tab.progress = clamp(raw.progress, 0, 1)
  if (raw.badge === null) tab.badge = null
  else if (isBadge(raw.badge)) tab.badge = deepClone(raw.badge)
  if (isPlainObject(raw.meta)) tab.meta = deepClone(raw.meta)
  return tab
}

function collectNodeIds(root: TabsNode): string[] {
  const out: string[] = []
  const walk = (node: TabsNode): void => {
    out.push(node.id)
    if (node.type === 'split') {
      walk(node.a)
      walk(node.b)
    }
  }
  walk(root)
  return out
}
