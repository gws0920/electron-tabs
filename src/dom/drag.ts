/**
 * dom/drag · 指针拖拽控制器（B 组）
 *
 * 入口是标签条派发的 `et-tab-pointerdown`；位移 < 4px 不算拖拽；`Esc` 取消并回滚。
 *
 * 命中判定顺序（`src/dom/INTERNAL.md`）：
 *  ① 指针在某个 `et-tab-bar` 的 `stripRect()` 内 → `insertIndexAt` + `showInsertLine`；
 *  ② 指针在某个可见 `.et-content` 内且距某条边 < `edgeThreshold` → `.et-drop-zone[data-edge]`；
 *  ③ 指针离开所有 `.et-root` 且超出 `tearOffThreshold` → `store.requestTearOff`；
 *  ④ 其余 → 无指示。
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
/** 默认分屏边缘命中区宽度（px） */
export const DEFAULT_EDGE_THRESHOLD = 28

/** 标签条标签名 */
const TAB_BAR_TAG = 'et-tab-bar'

/** 类名：完整字面量；`.et-ghost` / `.et-drop-zone` 不写 display 工具类（用 hidden 控制） */
const GHOST_BASE = 'et-ghost fixed left-0 top-0 rounded-tab bg-raised px-2 py-1 font-et-ui text-tab text-ink'
const DROP_ZONE_BASE = 'et-drop-zone fixed'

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
    if (hit.kind !== 'split') {
      zone.setAttribute('hidden', '')
      return
    }

    const box = hit.rect
    let left = box.left
    let top = box.top
    let width = box.width
    let height = box.height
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

    /* ② 内容区边缘：分屏落点 */
    const edgeThreshold = options.edgeThreshold ?? DEFAULT_EDGE_THRESHOLD
    const contents = this.host.el.querySelectorAll('.et-content')
    for (const content of contents) {
      if (content.hasAttribute('hidden')) continue
      const box = content.getBoundingClientRect()
      if (!inside(box, x, y)) continue
      const distances: Record<Edge, number> = {
        left: x - box.left,
        right: box.right - x,
        top: y - box.top,
        bottom: box.bottom - y,
      }
      let edge: Edge = 'left'
      let best = Number.POSITIVE_INFINITY
      for (const candidate of ['left', 'right', 'top', 'bottom'] as Edge[]) {
        if (distances[candidate] < best) {
          best = distances[candidate]
          edge = candidate
        }
      }
      if (best < edgeThreshold) {
        const paneId = content.getAttribute('data-pane') ?? state.paneId
        if (paneId) return { kind: 'split', paneId, edge, rect: box }
      }
      // 指针在内容区里但不在边缘：不再往下判（不可能是「拖出窗口」）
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
    for (const bar of this.bars()) bar.hideInsertLine?.()
    this.rootEl()?.removeAttribute('data-dragging')
  }

  /* ---------------------------------------------------------------- */
  /* 工具                                                              */
  /* ---------------------------------------------------------------- */

  private bars(): TabBarLike[] {
    return Array.from(this.host.el.querySelectorAll(TAB_BAR_TAG)) as TabBarLike[]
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
