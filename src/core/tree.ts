/**
 * core/tree · 分屏树的纯函数工具
 *
 * 这里的所有函数都**不修改入参**（`normalizeTree` / `replaceNode` 返回新树），
 * 这样 core 可以放心地在内部做「先改后规范化」，而快照里的对象永远不会被外部改坏。
 *
 * 零 DOM 依赖。
 */

import type { PaneId, PaneNode, SplitId, SplitNode, TabId, TabLocation, TabState, TabsNode } from '../types'

/** ratio 的合法区间 */
export const MIN_RATIO = 0.05
export const MAX_RATIO = 0.95

export function isPane(node: TabsNode): node is PaneNode {
  return node.type === 'pane'
}

export function isSplit(node: TabsNode): node is SplitNode {
  return node.type === 'split'
}

/** 把 ratio 夹到 [0.05, 0.95]；非有限数退化为 0.5 */
export function clampRatio(ratio: number): number {
  if (typeof ratio !== 'number' || !Number.isFinite(ratio)) return 0.5
  if (ratio < MIN_RATIO) return MIN_RATIO
  if (ratio > MAX_RATIO) return MAX_RATIO
  return ratio
}

/** 深度优先收集所有面板（左 → 右 / 上 → 下） */
export function collectPanes(root: TabsNode): PaneNode[] {
  const out: PaneNode[] = []
  const walk = (node: TabsNode): void => {
    if (node.type === 'pane') {
      out.push(node)
      return
    }
    walk(node.a)
    walk(node.b)
  }
  walk(root)
  return out
}

/** 深度优先收集所有 tabId —— 即快照里的 `order` */
export function collectTabIds(root: TabsNode): TabId[] {
  const out: TabId[] = []
  for (const pane of collectPanes(root)) {
    for (const id of pane.tabs) out.push(id)
  }
  return out
}

export function findPane(root: TabsNode, paneId: PaneId): PaneNode | undefined {
  return collectPanes(root).find(p => p.id === paneId)
}

export function findSplit(root: TabsNode, splitId: SplitId): SplitNode | undefined {
  let found: SplitNode | undefined
  const walk = (node: TabsNode): void => {
    if (found) return
    if (node.type === 'split') {
      if (node.id === splitId) found = node
      else {
        walk(node.a)
        walk(node.b)
      }
    }
  }
  walk(root)
  return found
}

export function findPaneOfTab(root: TabsNode, tabId: TabId): PaneNode | undefined {
  return collectPanes(root).find(p => p.tabs.includes(tabId))
}

/** 标签在树中的位置；不存在返回 undefined */
export function locateTab(root: TabsNode, tabId: TabId): TabLocation | undefined {
  const pane = findPaneOfTab(root, tabId)
  if (!pane) return undefined
  return { paneId: pane.id, index: pane.tabs.indexOf(tabId) }
}

export interface ReplaceResult {
  /** 新的根；被替换的正好是根且 `next` 为 null 时为 null */
  root: TabsNode | null
  /** 是否找到了目标节点 */
  found: boolean
}

/**
 * 用 `next` 替换 id 为 `nodeId` 的节点（`next` 为 null 表示删除）。
 * 删除后只剩一个孩子的 split 会被折叠。**不修改入参。**
 */
export function replaceNode(root: TabsNode, nodeId: string, next: TabsNode | null): ReplaceResult {
  const walk = (node: TabsNode): ReplaceResult => {
    if (node.id === nodeId) return { root: next, found: true }
    if (node.type === 'pane') return { root: node, found: false }
    const a = walk(node.a)
    const b = walk(node.b)
    if (!a.found && !b.found) return { root: node, found: false }
    if (a.root && b.root) {
      return { root: { ...node, a: a.root, b: b.root }, found: true }
    }
    // 只剩一个孩子 → 折叠
    return { root: a.root ?? b.root, found: true }
  }
  return walk(root)
}

export interface NormalizeResult {
  /** 规范化后的树；入参树里一个面板都没有时为 null */
  root: TabsNode | null
  /** 因为变空而被剪掉的面板 id（按深度优先顺序） */
  removedPanes: PaneId[]
}

/**
 * 规范化整棵树，保证 `types.ts` 里的四条不变量：
 *  1. `pane.tabs` 里的 id 都在 `tabs` 记录里，且全局只出现一次；
 *  2. `pane.activeId` 为 null 或等于本面板的某个 id（非法值退化为最后一个标签）；
 *  3. 不存在空面板（全部面板都空时，保留 `keepPaneId` 或第一个面板作为唯一的空面板）；
 *  4. 不存在只有一个孩子的 split（自动折叠）；ratio 夹到合法区间；
 *  5. 固定标签（`pinned`）稳定地排到面板最前。
 *
 * **不修改入参。**
 */
export function normalizeTree(
  root: TabsNode,
  tabs: Readonly<Record<TabId, TabState>>,
  keepPaneId?: PaneId | null,
): NormalizeResult {
  const allPanes = collectPanes(root)
  const seen = new Set<TabId>()
  const cleaned = new Map<PaneId, PaneNode>()

  for (const pane of allPanes) {
    const kept: TabId[] = []
    for (const id of pane.tabs) {
      if (seen.has(id)) continue
      if (!Object.prototype.hasOwnProperty.call(tabs, id)) continue
      seen.add(id)
      kept.push(id)
    }
    const sorted = stablePartition(kept, id => tabs[id]?.pinned === true)
    let activeId = pane.activeId
    if (activeId !== null && !sorted.includes(activeId)) {
      activeId = sorted.length > 0 ? sorted[sorted.length - 1] : null
    }
    cleaned.set(pane.id, { type: 'pane', id: pane.id, tabs: sorted, activeId })
  }

  const keep = new Set<PaneId>()
  const survivors = allPanes.filter(p => (cleaned.get(p.id)?.tabs.length ?? 0) > 0)
  if (survivors.length > 0) {
    for (const pane of survivors) keep.add(pane.id)
  } else if (allPanes.length > 0) {
    const keeper = keepPaneId && cleaned.has(keepPaneId) ? keepPaneId : allPanes[0].id
    keep.add(keeper)
  }

  const removedPanes = allPanes.filter(p => !keep.has(p.id)).map(p => p.id)

  const rebuild = (node: TabsNode): TabsNode | null => {
    if (node.type === 'pane') return keep.has(node.id) ? (cleaned.get(node.id) as PaneNode) : null
    const a = rebuild(node.a)
    const b = rebuild(node.b)
    if (a && b) return { type: 'split', id: node.id, dir: node.dir, ratio: clampRatio(node.ratio), a, b }
    return a ?? b
  }

  return { root: rebuild(root), removedPanes }
}

/** 找出记录里存在、但树里够不着的标签 id（孤儿标签，store 会把它们清掉） */
export function findOrphanTabs(root: TabsNode, tabs: Readonly<Record<TabId, TabState>>): TabId[] {
  const reachable = new Set(collectTabIds(root))
  return Object.keys(tabs).filter(id => !reachable.has(id))
}

/** 深拷贝节点 */
export function cloneNode<T extends TabsNode>(node: T): T {
  if (node.type === 'pane') {
    return { type: 'pane', id: node.id, tabs: [...node.tabs], activeId: node.activeId } as unknown as T
  }
  return {
    type: 'split',
    id: node.id,
    dir: node.dir,
    ratio: node.ratio,
    a: cloneNode(node.a),
    b: cloneNode(node.b),
  } as unknown as T
}

/** 深拷贝标签（含 badge / meta） */
export function cloneTab(tab: TabState): TabState {
  return deepClone(tab)
}

/** 纯数据深拷贝：数组与普通对象递归复制，其它值原样返回 */
export function deepClone<T>(value: T): T {
  if (value === null || typeof value !== 'object') return value
  if (Array.isArray(value)) return value.map(item => deepClone(item)) as unknown as T
  const out: Record<string, unknown> = {}
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    out[key] = deepClone(item)
  }
  return out as unknown as T
}

/** 稳定分区：`isPinned` 为真的元素排到前面，各自保持原有相对顺序 */
function stablePartition(ids: TabId[], isPinned: (id: TabId) => boolean): TabId[] {
  const pinned: TabId[] = []
  const rest: TabId[] = []
  for (const id of ids) {
    if (isPinned(id)) pinned.push(id)
    else rest.push(id)
  }
  return [...pinned, ...rest]
}
