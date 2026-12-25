/**
 * dom/drag · 指针拖拽控制器（B 组）
 *
 * 入口是标签条派发的 `et-tab-pointerdown`；位移 < 4px 不算拖拽；`Esc` 取消并回滚。
 *
 * 命中判定顺序（`src/dom/INTERNAL.md`）：
 *  ① 指针在某个 `et-tab-bar` 的 `stripRect()` 内 → `insertIndexAt` + `showInsertLine`；
 *  ② 指针在某个可见 `.et-content` 内：
 *      - 落在某条边的**命中带**内（`clamp(size × edgeZoneRatio, edgeThreshold, size / 2)`），
 *        且这次分屏**真的可行**（源面板还剩别的标签）→ `.et-drop-zone[data-edge]` → `store.split`；
 *      - 否则若这个面板**不是**标签所在的面板 → `.et-drop-zone[data-edge="center"]` → `store.move`
 *        （把标签移进那个面板，拖进窗口里永远有反馈）；
 *      - 否则（本面板中间）→ 无指示。
 *  ③ 指针离开所有 `.et-root` 且超出 `tearOffThreshold` → `store.requestTearOff`；
 *  ④ 其余 → 无指示。
 *
 * 拖拽期间在 `body` 上盖一层 `.et-drag-shield`：内容区里的 iframe / webview 会吞掉
 * `pointermove` / `pointerup`（不冒泡到宿主文档），护盾保证命中判定始终跟着指针走。
 *
 * **状态提交与动画解耦**：先同步提交 store（`<et-tabs>` 随之重绘），再让 `anim.ts`
 * 做 FLIP / 入场；动画不可用或被禁用时只影响视觉，绝不影响状态。
 */

import type { Edge, PaneId, TabId, TabsElementOptions, TabsStoreApi } from '../types'
import { animateEnabled, captureFlip, playEnter, playFlip, prefersReducedMotion } from './anim'
import { setClassNames } from './html'

/** 位移达到该值（px）才算拖拽，避免误伤点击 */
export const DRAG_THRESHOLD = 4
/** 默认拖出窗口阈值（px） */
export const DEFAULT_TEAR_OFF_THRESHOLD = 24
/** 边缘命中带的**最小**宽度（px）；实际命中带还会按内容区尺寸放大 */
export const DEFAULT_EDGE_THRESHOLD = 28
/** 边缘命中带占内容区该方向尺寸的默认比例 */
export const DEFAULT_EDGE_ZONE_RATIO = 0.25

/** 标签条标签名 */
const TAB_BAR_TAG = 'et-tab-bar'

/** 类名：完整字面量；`.et-ghost` / `.et-drop-zone` 不写 display 工具类（用 hidden 控制） */
const GHOST_BASE = 'et-ghost fixed left-0 top-0 rounded-tab bg-raised px-2 py-1 font-et-ui text-tab text-ink'
const DROP_ZONE_BASE = 'et-drop-zone fixed'
/** 拖拽护盾：样式（fixed / inset / z-index / cursor）全部由组件层给 */
const SHIELD_BASE = 'et-drag-shield'

/** `<et-tabs>` 提供给拖拽控制器的宿主接口 */
export interface TabDragHost {
  /** 宿主元素（`<et-tabs>`） */
  readonly el: HTMLElement
  getStore(): TabsStoreApi | null
  getOptions(): TabsElementOptions
}

/** 标签条的最小结构化接口（与 INTERNAL.md 一致） */
interface TabBarLike extends HTMLElement {
  paneId?: PaneId | null
  insertIndexAt?(clientX: number, clientY: number): number
  showInsertLine?(index: number): void
  hideInsertLine?(): void
  stripRect?(): DOMRect
  tabRect?(tabId: TabId): DOMRect | null
  scrollTabIntoView?(tabId: TabId): void
}

type Hit =
  | { kind: 'reorder'; paneId: PaneId; index: number; bar: TabBarLike }
  | { kind: 'split'; paneId: PaneId; edge: Edge; rect: DOMRect }
  | { kind: 'move'; paneId: PaneId; rect: DOMRect }
  | { kind: 'tear-off' }
  | { kind: 'none' }

interface DragState {
  tabId: TabId
  paneId: PaneId | null
  startX: number
  startY: number
  pointerId: number
  active: boolean
  ghost: HTMLElement | null
  zone: HTMLElement | null
  shield: HTMLElement | null
  hit: Hit
}

function inside(box: DOMRect, x: number, y: number): boolean {
  return x >= box.left && x <= box.right && y >= box.top && y <= box.bottom
}

/** 点到矩形的距离（点在矩形内时为 0） */
function gapToRect(box: DOMRect, x: number, y: number): number {
  const dx = Math.max(box.left - x, 0, x - box.right)
  const dy = Math.max(box.top - y, 0, y - box.bottom)
  return Math.hypot(dx, dy)
}

/**
 * 某条边的命中带宽度：按内容区尺寸等比放大，但不小于 `edgeThreshold`、不超过尺寸的一半
 * （留出中间的「移进这个面板」区域）。
 */
function bandSize(size: number, minPx: number, ratio: number): number {
  if (!(size > 0)) return 0
  const scaled = size * ratio
  return Math.min(Math.max(scaled, minPx), size / 2)
}

/** 把 `edgeZoneRatio` 夹到 `0 ~ 0.5`；非法值退回默认比例 */
function resolveRatio(value: number | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return DEFAULT_EDGE_ZONE_RATIO
  if (value < 0) return 0
  if (value > 0.5) return 0.5
  return value
}

export class TabDragController {
  private readonly host: TabDragHost
  private attached = false
  private state: DragState | null = null

  constructor(host: TabDragHost) {
    this.host = host
  }

  /** 是否正在拖拽（已越过阈值） */
  get dragging(): boolean {
    return this.state?.active === true
  }

  /** 挂载：监听标签条的 `et-tab-pointerdown`（幂等） */
  attach(): void {
    if (this.attached) return
    this.attached = true
    this.host.el.addEventListener('et-tab-pointerdown', this.onTabPointerDown as EventListener)
  }

  /** 卸载：移除监听并取消进行中的拖拽（幂等） */
  detach(): void {
    if (this.attached) {
      this.attached = false
      this.host.el.removeEventListener('et-tab-pointerdown', this.onTabPointerDown as EventListener)
    }
    this.cancel()
  }

  /** 取消拖拽并回滚（不提交任何状态） */
  cancel(): void {
    const state = this.state
    if (!state) return
    this.cleanup(state)
    this.state = null
  }

  /* ---------------------------------------------------------------- */
  /* 事件入口                                                          */
  /* ---------------------------------------------------------------- */

  private onTabPointerDown = (event: Event): void => {
    const detail = (event as CustomEvent).detail as
      | { tabId?: unknown; paneId?: unknown; event?: PointerEvent }
      | undefined
    if (!detail || typeof detail.tabId !== 'string') return
    const pointerEvent = detail.event
    if (!pointerEvent || pointerEvent.button !== 0) return
    if (!this.host.getStore()) return

    if (this.state) this.cancel()

    this.state = {
      tabId: detail.tabId,
      paneId: typeof detail.paneId === 'string' ? detail.paneId : null,
      startX: pointerEvent.clientX,
      startY: pointerEvent.clientY,
      pointerId: pointerEvent.pointerId,
      active: false,
      ghost: null,
      zone: null,
      shield: null,
      hit: { kind: 'none' },
    }

    document.addEventListener('pointermove', this.onPointerMove as EventListener)
    document.addEventListener('pointerup', this.onPointerUp as EventListener)
    document.addEventListener('pointercancel', this.onPointerCancel as EventListener)
    document.addEventListener('keydown', this.onKeyDown as EventListener)
  }

  private onPointerMove = (event: PointerEvent): void => {
    const state = this.state
    if (!state) return
    const x = event.clientX
    const y = event.clientY
    if (!state.active) {
      const moved = Math.hypot(x - state.startX, y - state.startY)
      if (moved < DRAG_THRESHOLD) return
      this.begin(state, x, y)
    }
    this.update(state, x, y)
  }

  private onPointerUp = (event: PointerEvent): void => {
    const state = this.state
    if (!state) return
    const x = event.clientX
    const y = event.clientY
    // 最终命中以 pointerup 的坐标为准
    if (state.active) this.update(state, x, y)
    this.commit(state, x, y)
  }

  private onPointerCancel = (): void => {
    this.cancel()
  }

  private onKeyDown = (event: KeyboardEvent): void => {
    if (event.key !== 'Escape') return
    if (!this.state) return
    event.preventDefault()
    this.cancel()
  }

  /* ---------------------------------------------------------------- */
  /* 拖拽过程                                                          */
  /* ---------------------------------------------------------------- */

  private begin(state: DragState, x: number, y: number): void {
    state.active = true
    const options = this.host.getOptions()
    const classNames = options.classNames ?? {}
    const store = this.host.getStore()
    const tab = store?.getTab(state.tabId)

    // 护盾先挂：内容区里的 iframe / webview 会吞掉指针事件，护盾保证 pointermove / pointerup
    // 始终回到宿主文档（否则拖进内容区就「没反应」了）。
    const shield = document.createElement('div')
    setClassNames(shield, SHIELD_BASE)
    document.body.appendChild(shield)
    state.shield = shield

    const ghost = document.createElement('div')
    setClassNames(ghost, GHOST_BASE, classNames.ghost)
    ghost.textContent = tab?.title ?? ''
    ghost.style.transform = `translate(${x}px, ${y}px)`
    document.body.appendChild(ghost)
    state.ghost = ghost

    const zone = document.createElement('div')
    setClassNames(zone, DROP_ZONE_BASE, classNames.dropZone)
    zone.setAttribute('hidden', '')
    document.body.appendChild(zone)
    state.zone = zone

    this.rootEl()?.setAttribute('data-dragging', 'true')
  }

  private update(state: DragState, x: number, y: number): void {
    if (state.ghost) state.ghost.style.transform = `translate(${x}px, ${y}px)`
    const hit = this.hitTest(state, x, y)
    state.hit = hit
    this.applyIndicators(state, hit)
  }

  private applyIndicators(state: DragState, hit: Hit): void {
    for (const bar of this.bars()) {
      if (hit.kind === 'reorder' && hit.bar === bar) continue
      bar.hideInsertLine?.()
    }
    if (hit.kind === 'reorder') hit.bar.showInsertLine?.(hit.index)

    const zone = state.zone
    if (!zone) return
    if (hit.kind !== 'split' && hit.kind !== 'move') {
      zone.setAttribute('hidden', '')
      return
    }

    const box = hit.rect
    let left = box.left
    let top = box.top
    let width = box.width
    let height = box.height
    if (hit.kind === 'move') {
      // 整块面板高亮：松手后标签移进这个面板
      zone.setAttribute('data-edge', 'center')
    } else {
      if (hit.edge === 'left') width = box.width / 2
      else if (hit.edge === 'right') {
        left = box.left + box.width / 2
        width = box.width / 2
      } else if (hit.edge === 'top') height = box.height / 2
      else {
        top = box.top + box.height / 2
        height = box.height / 2
      }
      zone.setAttribute('data-edge', hit.edge)
    }

    zone.style.left = `${left}px`
    zone.style.top = `${top}px`
    zone.style.width = `${width}px`
    zone.style.height = `${height}px`
    zone.removeAttribute('hidden')
  }

  private hitTest(state: DragState, x: number, y: number): Hit {
    const options = this.host.getOptions()

    /* ① 标签条：插入指示线 */
    for (const bar of this.bars()) {
      const box = bar.stripRect?.() ?? bar.getBoundingClientRect()
      if (!inside(box, x, y)) continue
      const index = bar.insertIndexAt?.(x, y) ?? -1
      if (index < 0) continue
      const paneId = bar.paneId ?? bar.getAttribute('data-pane') ?? state.paneId
      if (!paneId) continue
      return { kind: 'reorder', paneId, index, bar }
    }

    /* ② 内容区：边缘命中带 → 分屏；中间 → 移进这个面板 */
    const minBand = options.edgeThreshold ?? DEFAULT_EDGE_THRESHOLD
    const ratio = resolveRatio(options.edgeZoneRatio)
    const sourcePaneId = this.sourcePaneId(state)
    const contents = this.host.el.querySelectorAll('.et-content')
    for (const content of contents) {
      if (content.hasAttribute('hidden')) continue
      const box = content.getBoundingClientRect()
      if (!inside(box, x, y)) continue
      const paneId = content.getAttribute('data-pane') ?? state.paneId
      // 指针在内容区里：不管结果如何都不再往下判（不可能是「拖出窗口」）
      if (!paneId) return { kind: 'none' }

      const bandX = bandSize(box.width, minBand, ratio)
      const bandY = bandSize(box.height, minBand, ratio)
      // 多条边同时命中时取「距离 / 命中带」最小的那条：命中带是等比放大的，
      // 只比绝对距离会让又宽又浅的那条边抢走落点。
      const candidates: Array<{ edge: Edge; score: number }> = []
      const consider = (edge: Edge, distance: number, band: number): void => {
        if (band > 0 && distance <= band) candidates.push({ edge, score: distance / band })
      }
      consider('left', x - box.left, bandX)
      consider('right', box.right - x, bandX)
      consider('top', y - box.top, bandY)
      consider('bottom', box.bottom - y, bandY)

      // 分屏不可行（源面板只剩这一个标签）时不画半区高亮，否则「亮了却没反应」
      if (candidates.length > 0 && this.canSplit(state, sourcePaneId)) {
        let best = candidates[0] as { edge: Edge; score: number }
        for (const candidate of candidates) if (candidate.score < best.score) best = candidate
        return { kind: 'split', paneId, edge: best.edge, rect: box }
      }
      // 别的面板的中间：把标签移进去（拖进窗口里永远有反馈）
      if (sourcePaneId !== null && paneId !== sourcePaneId) return { kind: 'move', paneId, rect: box }
      return { kind: 'none' }
    }

    /* ③ 拖出窗口 */
    const tearOffThreshold = options.tearOffThreshold ?? DEFAULT_TEAR_OFF_THRESHOLD
    const roots = document.querySelectorAll('.et-root')
    if (roots.length > 0) {
      let outsideAll = true
      let gap = Number.POSITIVE_INFINITY
      for (const root of roots) {
        const box = root.getBoundingClientRect()
        if (inside(box, x, y)) {
          outsideAll = false
          break
        }
        gap = Math.min(gap, gapToRect(box, x, y))
      }
      if (outsideAll && gap > tearOffThreshold) return { kind: 'tear-off' }
    }

    /* ④ 无指示 */
    return { kind: 'none' }
  }

  /* ---------------------------------------------------------------- */
  /* 提交                                                              */
  /* ---------------------------------------------------------------- */

  private commit(state: DragState, x: number, y: number): void {
    const store = this.host.getStore()
    const hit = state.hit
    const root = this.rootEl()

    // FLIP 的「before」必须在提交之前记录；动画不可用时只是不记录，不影响提交
    const before =
      state.active && store && root && this.animationsEnabled(root)
        ? captureFlip(root, '.et-tab[data-tab]')
        : null

    let newPaneId: PaneId | null = null
    if (store && state.active) {
      if (hit.kind === 'reorder') {
        store.move({ tabId: state.tabId, paneId: hit.paneId, index: hit.index })
      } else if (hit.kind === 'move') {
        store.move({ tabId: state.tabId, paneId: hit.paneId })
      } else if (hit.kind === 'split') {
        newPaneId = store.split({ paneId: hit.paneId, edge: hit.edge, tabId: state.tabId })
      } else if (hit.kind === 'tear-off') {
        store.requestTearOff(state.tabId, x, y)
      }
    }

    this.cleanup(state)
    this.state = null

    // 状态已经落定（`<et-tabs>` 已同步重绘），这里只做视觉
    if (before && root) playFlip(root, before)
    if (newPaneId && root) {
      const paneEl = root.querySelector(`.et-pane[data-pane="${newPaneId}"]`)
      if (paneEl) playEnter(paneEl)
    }
  }

  private cleanup(state: DragState): void {
    document.removeEventListener('pointermove', this.onPointerMove as EventListener)
    document.removeEventListener('pointerup', this.onPointerUp as EventListener)
    document.removeEventListener('pointercancel', this.onPointerCancel as EventListener)
    document.removeEventListener('keydown', this.onKeyDown as EventListener)

    state.ghost?.remove()
    state.ghost = null
    state.zone?.remove()
    state.zone = null
    state.shield?.remove()
    state.shield = null
    for (const bar of this.bars()) bar.hideInsertLine?.()
    this.rootEl()?.removeAttribute('data-dragging')
  }

  /* ---------------------------------------------------------------- */
  /* 工具                                                              */
  /* ---------------------------------------------------------------- */

  private bars(): TabBarLike[] {
    return Array.from(this.host.el.querySelectorAll(TAB_BAR_TAG)) as TabBarLike[]
  }

  /** 被拖标签当前所在的面板（以 store 为准，pointerdown 记下的 paneId 可能已经过期） */
  private sourcePaneId(state: DragState): PaneId | null {
    const store = this.host.getStore()
    if (!store) return null
    return store.locate(state.tabId)?.paneId ?? state.paneId
  }

  /**
   * 这次分屏是否真的可行：`store.split` 要求源面板分出去之后**还有别的标签**
   * （否则源面板会被剪掉）。不可行时不给落点高亮，避免「亮了却没反应」。
   */
  private canSplit(state: DragState, sourcePaneId: PaneId | null): boolean {
    const store = this.host.getStore()
    if (!store || !sourcePaneId) return false
    const pane = store.getPane(sourcePaneId)
    if (!pane) return false
    return pane.tabs.length > 1 && pane.tabs.includes(state.tabId)
  }

  private rootEl(): HTMLElement | null {
    return this.host.el.querySelector('.et-root')
  }

  private animationsEnabled(root: HTMLElement): boolean {
    if (this.host.getOptions().animate === false) return false
    if (prefersReducedMotion()) return false
    return animateEnabled(root)
  }
}
