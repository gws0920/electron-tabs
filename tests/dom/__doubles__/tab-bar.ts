/**
 * `<et-tab-bar>` 的测试替身（B 组专用）。
 *
 * 只实现 `src/dom/INTERNAL.md` 记录的接口与事件，不依赖 A 组的实现进度：
 *  - property：`store` / `paneId` / `options`
 *  - 方法：`refresh()` / `insertIndexAt()` / `showInsertLine()` / `hideInsertLine()`
 *          / `tabRect()` / `stripRect()` / `scrollTabIntoView()`
 *  - 事件：`et-tab-activate` / `et-tab-close` / `et-tab-new` / `et-tab-pointerdown`
 *
 * 与真实实现的两点刻意差异（让 B 组的增量渲染可被断言）：
 *  1. **不订阅 store**：只在 `refresh()` / property 变更时重绘，因此 `refreshCount`
 *     能精确反映 `<et-tabs>` 重绘了哪几个标签条；
 *  2. 包围盒由测试注入（jsdom 的 `getBoundingClientRect()` 全是 0）。
 */

import type { ClassNames, PaneId, TabId, TabsRenderers, TabsStoreApi } from '../../../src/types'

export interface TabBarDoubleOptions {
  classNames?: ClassNames
  renderers?: TabsRenderers
  animate?: boolean
}

/** 构造一个 DOMRect 替身（jsdom 里 DOMRect 构造器可用，但字段更可控） */
export function rect(left: number, top: number, width: number, height: number): DOMRect {
  return {
    x: left,
    y: top,
    left,
    top,
    width,
    height,
    right: left + width,
    bottom: top + height,
    toJSON() {
      return { left, top, width, height, right: left + width, bottom: top + height }
    },
  } as DOMRect
}

export class TabBarDouble extends HTMLElement {
  private _store: TabsStoreApi | null = null
  private _paneId: PaneId | null = null
  private _options: TabBarDoubleOptions | null = null

  /** `refresh()` 被调用的次数（增量渲染断言用） */
  refreshCount = 0
  /** `showInsertLine()` 最近一次收到的 index；未显示时为 -1 */
  insertLineIndex = -1
  /** 插入指示线当前是否可见 */
  insertLineShown = false
  /** `scrollTabIntoView()` 收到的 tabId 序列 */
  scrolledTabs: TabId[] = []
  /** 测试注入：标签条包围盒 */
  stripBox: DOMRect | null = null
  /** 测试注入：各标签包围盒 */
  tabBoxes = new Map<TabId, DOMRect>()

  get store(): TabsStoreApi | null {
    return this._store
  }
  set store(value: TabsStoreApi | null) {
    this._store = value
    this.render()
  }

  get paneId(): PaneId | null {
    return this._paneId
  }
  set paneId(value: PaneId | null) {
    this._paneId = value
    if (value) this.dataset.pane = value
    else delete this.dataset.pane
    this.render()
  }

  get options(): TabBarDoubleOptions | null {
    return this._options
  }
  set options(value: TabBarDoubleOptions | null) {
    this._options = value
    this.render()
  }

  connectedCallback(): void {
    if (!this.classList.contains('et-strip')) this.classList.add('et-strip')
    this.setAttribute('role', 'tablist')
    this.render()
    // 真实实现用事件委托；替身保持同样的语义
    this.addEventListener('click', this.onClick)
    this.addEventListener('pointerdown', this.onPointerDown)
  }

  disconnectedCallback(): void {
    this.removeEventListener('click', this.onClick)
    this.removeEventListener('pointerdown', this.onPointerDown)
  }

  /* ---------------- INTERNAL.md 接口 ---------------- */

  refresh(): void {
    this.refreshCount += 1
    this.render()
  }

  insertIndexAt(clientX: number, clientY: number): number {
    const box = this.stripRect()
    const inside =
      clientX >= box.left && clientX <= box.right && clientY >= box.top && clientY <= box.bottom
    if (!inside) return -1
    const pane = this._store && this._paneId ? this._store.getPane(this._paneId) : undefined
    if (!pane) return -1
    let index = 0
    for (const tabId of pane.tabs) {
      const r = this.tabBoxes.get(tabId)
      if (!r) continue
      if (clientX >= r.left + r.width / 2) index += 1
    }
    return index
  }

  showInsertLine(index: number): void {
    this.insertLineIndex = index
    this.insertLineShown = true
    const line = this.querySelector('.et-insert-line')
    if (line) line.removeAttribute('hidden')
  }

  hideInsertLine(): void {
    this.insertLineIndex = -1
    this.insertLineShown = false
    const line = this.querySelector('.et-insert-line')
    if (line) line.setAttribute('hidden', '')
  }

  tabRect(tabId: TabId): DOMRect | null {
    return this.tabBoxes.get(tabId) ?? null
  }

  stripRect(): DOMRect {
    return this.stripBox ?? this.getBoundingClientRect()
  }

  scrollTabIntoView(tabId: TabId): void {
    this.scrolledTabs.push(tabId)
  }

  /* ---------------- 事件派发（测试可直接调用） ---------------- */

  emitActivate(tabId: TabId): void {
    this.dispatch('et-tab-activate', { tabId, paneId: this._paneId })
  }

  emitClose(tabId: TabId): void {
    this.dispatch('et-tab-close', { tabId, paneId: this._paneId })
  }

  emitNew(): void {
    this.dispatch('et-tab-new', { paneId: this._paneId })
  }

  emitPointerDown(tabId: TabId, event: PointerEvent): void {
    this.dispatch('et-tab-pointerdown', { tabId, paneId: this._paneId, event })
  }

  /* ---------------- 内部 ---------------- */

  private dispatch(type: string, detail: Record<string, unknown>): void {
    this.dispatchEvent(new CustomEvent(type, { detail, bubbles: true, composed: true }))
  }

  private onClick = (event: Event): void => {
    const target = event.target as HTMLElement | null
    if (!target) return
    if (target.closest('.et-close')) {
      const tabEl = target.closest('.et-tab') as HTMLElement | null
      if (tabEl?.dataset.tab) this.emitClose(tabEl.dataset.tab)
      return
    }
    if (target.closest('.et-newtab')) {
      this.emitNew()
      return
    }
    const tabEl = target.closest('.et-tab') as HTMLElement | null
    if (tabEl?.dataset.tab) this.emitActivate(tabEl.dataset.tab)
  }

  private onPointerDown = (event: Event): void => {
    const target = event.target as HTMLElement | null
    const tabEl = target?.closest('.et-tab') as HTMLElement | null
    if (!tabEl?.dataset.tab) return
    this.emitPointerDown(tabEl.dataset.tab, event as PointerEvent)
  }

  private render(): void {
    if (!this.isConnected && !this._store) return
    const pane = this._store && this._paneId ? this._store.getPane(this._paneId) : undefined
    const tabs = pane ? pane.tabs : []
    const extra = this._options?.classNames?.strip
    this.className = extra ? `et-strip ${extra}` : 'et-strip'
    this.setAttribute('role', 'tablist')
    if (this._paneId) this.dataset.pane = this._paneId

    const list = document.createElement('div')
    list.className = 'et-tabs'
    if (this._paneId) list.dataset.pane = this._paneId

    for (const tabId of tabs) {
      const tab = this._store?.getTab(tabId)
      const el = document.createElement('div')
      const active = pane?.activeId === tabId
      el.className = 'et-tab'
      el.setAttribute('role', 'tab')
      el.dataset.tab = tabId
      el.setAttribute('aria-selected', active ? 'true' : 'false')
      el.tabIndex = active ? 0 : -1
      const title = document.createElement('span')
      title.className = 'et-tab-title'
      title.textContent = tab?.title ?? ''
      el.appendChild(title)
      if (tab && tab.pinned === true) {
        const pin = document.createElement('span')
        pin.className = 'et-pin'
        pin.setAttribute('aria-hidden', 'true')
        el.appendChild(pin)
      }
      if (tab && tab.closable !== false) {
        const close = document.createElement('button')
        close.className = 'et-close'
        close.type = 'button'
        close.setAttribute('aria-label', `关闭 ${tabId}`)
        close.textContent = '×'
        el.appendChild(close)
      }
      list.appendChild(el)
    }

    const line = document.createElement('div')
    line.className = 'et-insert-line'
    if (!this.insertLineShown) line.setAttribute('hidden', '')
    list.appendChild(line)

    const newTab = document.createElement('button')
    newTab.className = 'et-newtab'
    newTab.type = 'button'
    newTab.setAttribute('aria-label', '新建标签')
    newTab.textContent = '+'

    this.replaceChildren(list, newTab)
  }
}

/** 幂等注册替身；返回实际使用的标签名 */
export function defineTabBarDouble(tag = 'et-tab-bar'): string {
  if (!customElements.get(tag)) {
    customElements.define(tag, TabBarDouble as unknown as CustomElementConstructor)
  }
  return tag
}

/** 测试里创建替身元素 */
export function createTabBarDouble(): TabBarDouble {
  defineTabBarDouble()
  return document.createElement('et-tab-bar') as unknown as TabBarDouble
}
