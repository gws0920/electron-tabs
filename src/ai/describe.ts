/**
 * ai/describe · 给人 / 模型看的自然语言摘要
 *
 * 约定：
 *  - **确定性**：同样的状态永远得到完全相同的字符串（不依赖时间、随机数、DOM）；
 *  - **零 DOM 依赖**：可以直接喂 `TabsSnapshot`，也可以喂 store；
 *  - 缩进表示分屏树的嵌套与比例；标签行标注激活项 / 固定 / 加载中 / 进度 / 提醒；
 *  - 永不抛异常：输入不是快照时返回一句说明。
 */

import type { PaneNode, SplitNode, TabsSnapshot, TabsStoreApi, TabState } from '../types'

const FALLBACK = '无法生成摘要：输入既不是 TabsStore 也不是 TabsSnapshot'

const LAYOUT_LABEL: Record<string, string> = {
  top: '标签条在顶部',
  side: '标签条在左侧',
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** 把任意值压成单行，避免标题里的换行破坏摘要结构 */
function oneLine(value: unknown): string {
  if (value === null || value === undefined) return ''
  const text = typeof value === 'string' ? value : String(value)
  return text.replace(/[\r\n]+/g, ' ').trim()
}

function percent(value: unknown): string {
  return typeof value === 'number' && Number.isFinite(value) ? `${Math.round(value * 100)}%` : '未知'
}

function isSnapshotLike(value: unknown): value is TabsSnapshot {
  if (!isPlainObject(value)) return false
  return isPlainObject(value.tabs) && isPlainObject(value.root) && Array.isArray(value.order)
}

function toSnapshot(source: unknown): TabsSnapshot | null {
  if (!isPlainObject(source)) return null
  const maybeStore = source as { getSnapshot?: unknown }
  if (typeof maybeStore.getSnapshot === 'function') {
    try {
      const snapshot = (maybeStore.getSnapshot as () => unknown)()
      return isSnapshotLike(snapshot) ? snapshot : null
    } catch {
      return null
    }
  }
  return isSnapshotLike(source) ? source : null
}

function tabLine(id: string, tab: TabState | undefined, active: boolean): string {
  if (!tab || !isPlainObject(tab)) return `- ${oneLine(id)} （缺失）`
  const parts: string[] = [`- ${oneLine(tab.id ?? id)}`]
  const title = oneLine(tab.title)
  parts.push(title === '' ? '「（无标题）」' : `「${title}」`)
  if (typeof tab.url === 'string' && tab.url !== '') parts.push(`url=${oneLine(tab.url)}`)
  if (typeof tab.icon === 'string' && tab.icon !== '') parts.push(`icon=${oneLine(tab.icon)}`)
  if (active) parts.push('[激活]')
  if (tab.pinned === true) parts.push('[固定]')
  if (tab.loading === true) parts.push('[加载中]')
  if (typeof tab.progress === 'number') parts.push(`[进度 ${percent(tab.progress)}]`)
  if (isPlainObject(tab.badge)) parts.push(`[提醒 ${badgeText(tab.badge)}]`)
  if (tab.closable === false) parts.push('[不可关闭]')
  return parts.join(' ')
}

function badgeText(badge: Record<string, unknown>): string {
  const tone = typeof badge.tone === 'string' && badge.tone !== '' ? `/${badge.tone}` : ''
  if (badge.type === 'count') return `${oneLine(badge.n ?? '')}${tone}`
  return `dot${tone}`
}

function paneLine(pane: PaneNode, focused: boolean): string {
  const marks: string[] = []
  if (pane.tabs.length === 0) marks.push('（空）')
  if (focused) marks.push('[焦点]')
  return `- 面板 ${oneLine(pane.id)}${marks.length > 0 ? ` ${marks.join(' ')}` : ''}`
}

function splitLine(node: SplitNode): string {
  const dir = node.dir === 'col' ? '上下堆叠' : node.dir === 'row' ? '左右并排' : `未知方向(${oneLine(node.dir)})`
  const a = percent(node.ratio)
  const b = typeof node.ratio === 'number' && Number.isFinite(node.ratio) ? percent(1 - node.ratio) : '未知'
  return `- 分屏 ${oneLine(node.id)} · ${dir} · 比例 ${a} / ${b}`
}

interface RenderContext {
  snapshot: TabsSnapshot
  lines: string[]
  paneCount: number
  tabIds: string[]
  anomalies: string[]
}

function renderNode(node: unknown, depth: number, ctx: RenderContext): void {
  const indent = '  '.repeat(depth)
  if (!isPlainObject(node)) {
    ctx.lines.push(`${indent}- 未知节点`)
    return
  }
  if (node.type === 'pane') {
    const pane = node as unknown as PaneNode
    const tabs = Array.isArray(pane.tabs) ? pane.tabs : []
    ctx.paneCount += 1
    ctx.lines.push(indent + paneLine({ ...pane, tabs }, ctx.snapshot.activePaneId === pane.id))
    for (const id of tabs) {
      const tabId = oneLine(id)
      const tab = Object.prototype.hasOwnProperty.call(ctx.snapshot.tabs, tabId)
        ? (ctx.snapshot.tabs[tabId] as TabState)
        : undefined
      ctx.tabIds.push(tabId)
      ctx.lines.push(indent + '  ' + tabLine(tabId, tab, pane.activeId === id))
      const anomaly = anomalyText(tabId, tab)
      if (anomaly) ctx.anomalies.push(anomaly)
    }
    return
  }
  if (node.type === 'split') {
    ctx.lines.push(indent + splitLine(node as unknown as SplitNode))
    renderNode(node.a, depth + 1, ctx)
    renderNode(node.b, depth + 1, ctx)
    return
  }
  ctx.lines.push(`${indent}- 未知节点（type=${oneLine(node.type)}）`)
}

function anomalyText(id: string, tab: TabState | undefined): string | null {
  if (!tab || !isPlainObject(tab)) return null
  const reasons: string[] = []
  if (tab.loading === true) reasons.push('加载中')
  if (typeof tab.progress === 'number') reasons.push(`进度 ${percent(tab.progress)}`)
  if (isPlainObject(tab.badge)) reasons.push(`提醒 ${badgeText(tab.badge)}`)
  if (reasons.length === 0) return null
  const title = oneLine(tab.title)
  return `- ${oneLine(tab.id ?? id)}${title === '' ? '' : `「${title}」`} ${reasons.join('、')}`
}

function render(snapshot: TabsSnapshot): string {
  const ctx: RenderContext = { snapshot, lines: [], paneCount: 0, tabIds: [], anomalies: [] }
  renderNode(snapshot.root, 0, ctx)

  const layout = typeof snapshot.layout === 'string' ? snapshot.layout : ''
  const layoutLabel = LAYOUT_LABEL[layout] ?? '未知布局'
  const rev = typeof snapshot.rev === 'number' && Number.isFinite(snapshot.rev) ? String(snapshot.rev) : '未知'
  const focus = typeof snapshot.activePaneId === 'string' ? snapshot.activePaneId : '无'

  const out: string[] = [
    `布局：${layout === '' ? '未知' : layout}（${layoutLabel}）`,
    `版本：rev ${rev}`,
    `焦点面板：${focus}`,
    `面板 ${ctx.paneCount} 个 · 标签 ${ctx.tabIds.length} 个`,
    '面板树：',
    ...ctx.lines,
    `全局顺序：${ctx.tabIds.length > 0 ? ctx.tabIds.join(' → ') : '（无）'}`,
  ]
  if (ctx.anomalies.length > 0) {
    out.push('需注意：', ...ctx.anomalies)
  }
  return out.join('\n')
}

/**
 * 生成状态摘要。接受 store（调用 `getSnapshot()`）或快照本身。
 * 同样的状态永远得到完全相同的字符串。
 */
export function describe(source: TabsStoreApi | TabsSnapshot): string {
  try {
    const snapshot = toSnapshot(source)
    if (!snapshot) return FALLBACK
    return render(snapshot)
  } catch {
    return FALLBACK
  }
}
