import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { TabsStore } from '../../src/core'
import { EtTabBar, defineTabBar } from '../../src/dom/tab-bar'
import type { TabBarOptions } from '../../src/dom/tab-bar'
import type { TabState, TabsStoreApi } from '../../src/types'

/* ------------------------------------------------------------------ */
/* 工具                                                                */
/* ------------------------------------------------------------------ */

/** 本模块不自动注册，用例开始前显式注册一次（同一标签名只能 define 一次） */
beforeAll(() => {
  defineTabBar()
})

let host: HTMLElement

beforeEach(() => {
  host = document.createElement('div')
  document.body.appendChild(host)
})

afterEach(() => {
  host.remove()
  document.body.innerHTML = ''
})

const mount = (
  store: TabsStoreApi | null,
  paneId: string | null = 'p1',
  options: TabBarOptions | null = null,
): EtTabBar => {
  const bar = document.createElement('et-tab-bar') as EtTabBar
  bar.store = store
  bar.paneId = paneId
  bar.options = options
  host.appendChild(bar)
  return bar
}

const tabsOf = (bar: EtTabBar): HTMLElement[] => [...bar.querySelectorAll<HTMLElement>('.et-tab')]
const tabEl = (bar: EtTabBar, id: string): HTMLElement | null =>
  bar.querySelector<HTMLElement>(`.et-tab[data-tab="${id}"]`)
const idsOf = (bar: EtTabBar): string[] => tabsOf(bar).map(el => el.getAttribute('data-tab') ?? '')

const store3 = (): TabsStore =>
  new TabsStore({ tabs: [{ title: 'A' }, { title: 'B' }, { title: 'C' }] })

/** 给元素一个固定的包围盒（jsdom 里全是 0） */
const stub = (el: Element, left: number, top = 0, width = 100, height = 34): void => {
  ;(el as Element & { getBoundingClientRect: () => DOMRect }).getBoundingClientRect = () =>
    new DOMRect(left, top, width, height)
}

interface Captured {
  type: string
  detail: Record<string, unknown>
  bubbles: boolean
  composed: boolean
}

const EVENT_TYPES = ['et-tab-activate', 'et-tab-close', 'et-tab-new', 'et-tab-pointerdown']

const capture = (target: HTMLElement = host): Captured[] => {
  const log: Captured[] = []
  for (const type of EVENT_TYPES) {
    target.addEventListener(type, e => {
      const ce = e as CustomEvent<Record<string, unknown>>
      log.push({ type, detail: ce.detail, bubbles: ce.bubbles, composed: ce.composed })
    })
  }
  return log
}

const key = (target: Element, k: string): void => {
  target.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }))
}

/** 包一层只做「计数订阅」的 store，用来验证退订与幂等 */
const countingStore = (real: TabsStore): { api: TabsStoreApi; subs: number; unsubs: number } => {
  const state = { subs: 0, unsubs: 0 }
  const api = {
    getSnapshot: () => real.getSnapshot(),
    getTab: (id: string) => real.getTab(id),
    getPane: (id: string) => real.getPane(id),
    findTabByUrl: (url: string) => real.findTabByUrl(url),
    locate: (id: string) => real.locate(id),
    subscribe: (listener: (snapshot: ReturnType<TabsStore['getSnapshot']>) => void) => {
      state.subs += 1
      const off = real.subscribe(listener)
      return () => {
        state.unsubs += 1
        off()
      }
    },
  } as unknown as TabsStoreApi
  return {
    api,
    get subs() {
      return state.subs
    },
    get unsubs() {
      return state.unsubs
    },
  }
}

/* ------------------------------------------------------------------ */
/* 注册                                                                */
/* ------------------------------------------------------------------ */

describe('et-tab-bar · 注册', () => {
  it('should register under the et-tab-bar tag when defineTabBar is called', () => {
    defineTabBar()
    expect(customElements.get('et-tab-bar')).toBe(EtTabBar)
  })

  it('should not throw when defineTabBar is called again', () => {
    expect(() => defineTabBar()).not.toThrow()
    expect(() => defineTabBar()).not.toThrow()
    expect(customElements.get('et-tab-bar')).toBe(EtTabBar)
  })

  it('should register an alternate tag name when one is asked for', () => {
    expect(() => defineTabBar('et-tab-bar-alt')).not.toThrow()
    const ctor = customElements.get('et-tab-bar-alt')
    expect(ctor).toBeDefined()
    const el = document.createElement('et-tab-bar-alt')
    expect(el instanceof EtTabBar).toBe(true)
  })
})

/* ------------------------------------------------------------------ */
/* 结构                                                                */
/* ------------------------------------------------------------------ */

describe('et-tab-bar · 渲染结构', () => {
  it('should render the strip skeleton on the host when connected', () => {
    const bar = mount(store3())
    expect(bar.classList.contains('et-strip')).toBe(true)
    expect(bar.getAttribute('role')).toBe('tablist')
    expect(bar.getAttribute('data-pane')).toBe('p1')
    expect(bar.getAttribute('data-layout')).toBe('top')
    expect(bar.querySelector('.et-tabs')?.getAttribute('data-pane')).toBe('p1')
    expect(bar.querySelector('.et-newtab')).not.toBeNull()
    expect(bar.querySelector('.et-newtab')?.getAttribute('aria-label')).toBe('新建标签')
  })

  it('should keep the insert line inside the scroll container and hidden by default', () => {
    const bar = mount(store3())
    const line = bar.querySelector('.et-insert-line')
    expect(line).not.toBeNull()
    expect(line?.parentElement?.classList.contains('et-tabs')).toBe(true)
    expect((line as HTMLElement).hidden).toBe(true)
  })

  it('should render one tab per pane tab in order', () => {
    const bar = mount(store3())
    expect(idsOf(bar)).toEqual(['t1', 't2', 't3'])
    expect(bar.querySelector('.et-tab-title')?.textContent).toBe('A')
  })

  it('should mark the active tab with aria-selected and a roving tabindex', () => {
    const store = store3()
    store.activate('t2')
    const bar = mount(store)
    expect(tabEl(bar, 't2')?.getAttribute('aria-selected')).toBe('true')
    expect(tabEl(bar, 't2')?.getAttribute('tabindex')).toBe('0')
    expect(tabEl(bar, 't1')?.getAttribute('aria-selected')).toBe('false')
    expect(tabEl(bar, 't1')?.getAttribute('tabindex')).toBe('-1')
  })

  it('should expose the tab id, role and state attributes on every tab', () => {
    const bar = mount(store3())
    const el = tabEl(bar, 't1')
    expect(el?.getAttribute('role')).toBe('tab')
    expect(el?.getAttribute('data-tab')).toBe('t1')
    expect(el?.getAttribute('data-pinned')).toBe('false')
    expect(el?.getAttribute('data-loading')).toBe('false')
    expect(el?.getAttribute('data-closable')).toBe('true')
  })

  it('should render the icon and the title inside every tab', () => {
    const bar = mount(store3())
    const el = tabEl(bar, 't1')
    expect(el?.querySelector('.et-tab-icon')).not.toBeNull()
    expect(el?.querySelector('.et-tab-title')?.textContent).toBe('A')
  })

  it('should make the tab draggable and group-aware when writing classes', () => {
    const bar = mount(store3())
    const el = tabEl(bar, 't1') as HTMLElement
    expect(el.classList.contains('touch-none')).toBe(true)
    expect(el.classList.contains('relative')).toBe(true)
    expect(el.classList.contains('group')).toBe(true)
    expect(el.classList.contains('hover:after:opacity-8')).toBe(true)
    expect(el.classList.contains('active:after:opacity-10')).toBe(true)
  })

  it('should never occupy ::before when writing the state layer', () => {
    const bar = mount(store3())
    const el = tabEl(bar, 't1') as HTMLElement
    expect([...el.classList].some(c => c.includes('before:'))).toBe(false)
  })

  it('should render the close button whenever the user may close the tab', () => {
    const store = new TabsStore({
      tabs: [
        { title: 'normal' },
        { title: 'pinned', pinned: true },
        { title: 'locked', closable: false },
      ],
    })
    const bar = mount(store)
    expect(tabEl(bar, 't1')?.querySelector('.et-close')).not.toBeNull()
    // 固定标签也能被用户显式关掉（hover 时图钉换成 ×）
    expect(tabEl(bar, 't2')?.querySelector('.et-close')).not.toBeNull()
    expect(tabEl(bar, 't3')?.querySelector('.et-close')).toBeNull()
    expect(tabEl(bar, 't1')?.getAttribute('data-closable')).toBe('true')
    expect(tabEl(bar, 't2')?.getAttribute('data-closable')).toBe('true')
    expect(tabEl(bar, 't3')?.getAttribute('data-closable')).toBe('false')
  })

  it('should hide the close button until hover or selection when the tab is not active', () => {
    const bar = mount(store3())
    const close = tabEl(bar, 't1')?.querySelector('.et-close') as HTMLElement
    expect(close.classList.contains('opacity-0')).toBe(true)
    expect(close.classList.contains('group-hover:opacity-100')).toBe(true)
    expect(close.classList.contains('group-aria-selected:opacity-100')).toBe(true)
  })

  it('should keep the title visible and put a pin icon on the right when the tab is pinned', () => {
    const store = new TabsStore({ tabs: [{ title: 'pinned', pinned: true }] })
    const bar = mount(store)
    const el = tabEl(bar, 't1') as HTMLElement
    const title = el.querySelector('.et-tab-title') as HTMLElement
    expect(title.hidden).toBe(false)
    expect(title.textContent).toBe('pinned')

    const pin = el.querySelector('.et-pin') as HTMLElement
    expect(pin).not.toBeNull()
    expect(pin.getAttribute('aria-hidden')).toBe('true')
    expect(pin.querySelector('svg')).not.toBeNull()
    // 图钉排在标题之后、关闭按钮之前（右侧）
    const kids = [...el.children]
    expect(kids.indexOf(title)).toBeLessThan(kids.indexOf(pin))
    // hover / 聚焦时图钉让位给关闭按钮
    expect(pin.classList.contains('group-hover:hidden')).toBe(true)

    const close = el.querySelector('.et-close') as HTMLElement
    expect(close.classList.contains('hidden')).toBe(true)
    expect(close.classList.contains('group-hover:flex')).toBe(true)
    expect(close.classList.contains('opacity-0')).toBe(false)
  })

  it('should keep the pin visible on hover when a pinned tab cannot be closed', () => {
    const store = new TabsStore({ tabs: [{ title: 'pinned', pinned: true, closable: false }] })
    const bar = mount(store)
    const el = tabEl(bar, 't1') as HTMLElement
    const pin = el.querySelector('.et-pin') as HTMLElement
    expect(pin).not.toBeNull()
    expect(pin.classList.contains('group-hover:hidden')).toBe(false)
    expect(el.querySelector('.et-close')).toBeNull()
  })

  it('should not render a pin icon on a normal tab', () => {
    const bar = mount(store3())
    expect(tabEl(bar, 't1')?.querySelector('.et-pin')).toBeNull()
  })

  it('should mark the title as truncated only when it really overflows', () => {
    const bar = mount(store3())
    const title = tabEl(bar, 't1')?.querySelector('.et-tab-title') as HTMLElement
    expect(title.hasAttribute('data-truncated')).toBe(false)

    Object.defineProperty(title, 'clientWidth', { configurable: true, value: 40 })
    Object.defineProperty(title, 'scrollWidth', { configurable: true, value: 120 })
    bar.refresh()
    expect(title.getAttribute('data-truncated')).toBe('true')

    Object.defineProperty(title, 'scrollWidth', { configurable: true, value: 40 })
    bar.refresh()
    expect(title.hasAttribute('data-truncated')).toBe(false)
  })

  it('should label the close button with the tab id', () => {
    const bar = mount(store3())
    expect(tabEl(bar, 't1')?.querySelector('.et-close')?.getAttribute('aria-label')).toBe('关闭 t1')
  })

  it('should render only the new-tab button when the pane has no tabs', () => {
    const bar = mount(new TabsStore())
    expect(tabsOf(bar)).toHaveLength(0)
    expect(bar.querySelector('.et-newtab')).not.toBeNull()
  })

  it('should render no tabs when the pane id does not exist', () => {
    const bar = mount(store3(), 'p-nope')
    expect(tabsOf(bar)).toHaveLength(0)
  })

  it('should render no tabs when there is no store', () => {
    const bar = mount(null)
    expect(tabsOf(bar)).toHaveLength(0)
    expect(bar.getAttribute('data-layout')).toBe('top')
  })

  it('should switch to the vertical layout when the store layout is side', () => {
    const store = new TabsStore({ layout: 'side', tabs: [{ title: 'A' }] })
    const bar = mount(store)
    expect(bar.getAttribute('data-layout')).toBe('side')
    expect(bar.getAttribute('aria-orientation')).toBe('vertical')
  })
})

/* ------------------------------------------------------------------ */
/* pinned / loading / progress / badge                                 */
/* ------------------------------------------------------------------ */

describe('et-tab-bar · 标签状态', () => {
  it('should keep the pinned tabs first and separate them with .et-sep', () => {
    const store = new TabsStore({
      tabs: [{ title: 'A' }, { title: 'P', pinned: true }, { title: 'B' }],
    })
    const bar = mount(store)
    expect(idsOf(bar)).toEqual(['t2', 't1', 't3'])
    const children = [...bar.querySelector('.et-tabs')!.children]
    const sepIndex = children.findIndex(el => el.classList.contains('et-sep'))
    expect(sepIndex).toBe(1)
    expect(children[0].getAttribute('data-tab')).toBe('t2')
    expect(children[2].getAttribute('data-tab')).toBe('t1')
  })

  it('should not render a separator when there is nothing to separate', () => {
    const allNormal = mount(store3())
    expect(allNormal.querySelector('.et-sep')).toBeNull()
    const allPinned = mount(new TabsStore({ tabs: [{ title: 'A', pinned: true }, { title: 'B', pinned: true }] }))
    expect(allPinned.querySelector('.et-sep')).toBeNull()
  })

  it('should render a spinner instead of the icon when the tab is loading', () => {
    const store = new TabsStore({ tabs: [{ title: 'A', loading: true }] })
    const bar = mount(store)
    const el = tabEl(bar, 't1') as HTMLElement
    expect(el.getAttribute('data-loading')).toBe('true')
    expect(el.querySelector('.et-spinner')).not.toBeNull()
    expect(el.querySelector('.et-tab-icon-img')).toBeNull()
  })

  it('should drop the spinner when loading ends', () => {
    const store = new TabsStore({ tabs: [{ title: 'A', loading: true }] })
    const bar = mount(store)
    store.update('t1', { loading: false })
    expect(bar.querySelector('.et-spinner')).toBeNull()
    expect(tabEl(bar, 't1')?.getAttribute('data-loading')).toBe('false')
  })

  it('should drive the progress bar width only through --et-progress', () => {
    const store = new TabsStore({ tabs: [{ title: 'A', progress: 0.62 }] })
    const bar = mount(store)
    const progress = bar.querySelector('.et-progress') as HTMLElement
    expect(progress).not.toBeNull()
    expect(progress.style.getPropertyValue('--et-progress')).toBe('.62')
    expect([...progress.classList].some(c => /^w-/.test(c))).toBe(false)
  })

  it('should not render a progress bar when progress is null or undefined', () => {
    const store = new TabsStore({ tabs: [{ title: 'A' }, { title: 'B', progress: null }] })
    const bar = mount(store)
    expect(bar.querySelector('.et-progress')).toBeNull()
  })

  it('should clamp the progress value into 0..1', () => {
    const store = new TabsStore({ tabs: [{ title: 'A', progress: 5 }] })
    const bar = mount(store)
    expect((bar.querySelector('.et-progress') as HTMLElement).style.getPropertyValue('--et-progress')).toBe('1')
  })

  it('should render a count badge with its tone', () => {
    const store = new TabsStore({
      tabs: [{ title: 'A', badge: { type: 'count', n: 12, tone: 'warning' } }],
    })
    const bar = mount(store)
    const badge = bar.querySelector('.et-badge') as HTMLElement
    expect(badge.textContent).toBe('12')
    expect(badge.getAttribute('data-tone')).toBe('warning')
  })

  it('should cap the count badge at 99+', () => {
    const store = new TabsStore({ tabs: [{ title: 'A', badge: { type: 'count', n: 120 } }] })
    const bar = mount(store)
    expect(bar.querySelector('.et-badge')?.textContent).toBe('99+')
  })

  it('should render an empty dot badge and default to the danger tone', () => {
    const store = new TabsStore({ tabs: [{ title: 'A', badge: { type: 'dot' } }] })
    const bar = mount(store)
    const badge = bar.querySelector('.et-badge') as HTMLElement
    expect(badge.textContent).toBe('')
    expect(badge.getAttribute('data-tone')).toBe('danger')
  })

  it('should drop the badge when it is cleared', () => {
    const store = new TabsStore({ tabs: [{ title: 'A', badge: { type: 'dot' } }] })
    const bar = mount(store)
    store.update('t1', { badge: null })
    expect(bar.querySelector('.et-badge')).toBeNull()
  })
})

/* ------------------------------------------------------------------ */
/* 事件                                                                */
/* ------------------------------------------------------------------ */

describe('et-tab-bar · 事件', () => {
  it('should dispatch et-tab-activate when a tab is clicked', () => {
    const bar = mount(store3())
    const log = capture()
    tabEl(bar, 't1')!.click()
    expect(log).toHaveLength(1)
    expect(log[0].type).toBe('et-tab-activate')
    expect(log[0].detail).toEqual({ tabId: 't1', paneId: 'p1' })
  })

  it('should bubble and compose every event it dispatches', () => {
    const bar = mount(store3())
    const log = capture()
    tabEl(bar, 't1')!.click()
    ;(tabEl(bar, 't1')!.querySelector('.et-close') as HTMLElement).click()
    ;(bar.querySelector('.et-newtab') as HTMLElement).click()
    expect(log).toHaveLength(3)
    expect(log.every(e => e.bubbles && e.composed)).toBe(true)
  })

  it('should dispatch et-tab-close and no activate when the close button is clicked', () => {
    const bar = mount(store3())
    const log = capture()
    ;(tabEl(bar, 't1')!.querySelector('.et-close') as HTMLElement).click()
    expect(log.map(e => e.type)).toEqual(['et-tab-close'])
    expect(log[0].detail).toEqual({ tabId: 't1', paneId: 'p1' })
  })

  it('should dispatch et-tab-new when the new-tab button is clicked', () => {
    const bar = mount(store3())
    const log = capture()
    ;(bar.querySelector('.et-newtab') as HTMLElement).click()
    expect(log).toHaveLength(1)
    expect(log[0].type).toBe('et-tab-new')
    expect(log[0].detail).toEqual({ paneId: 'p1' })
  })

  it('should dispatch et-tab-pointerdown with the original event when a tab is pressed', () => {
    const bar = mount(store3())
    const log = capture()
    const el = tabEl(bar, 't2')!
    const ev = new PointerEvent('pointerdown', { bubbles: true })
    el.dispatchEvent(ev)
    expect(log).toHaveLength(1)
    expect(log[0].type).toBe('et-tab-pointerdown')
    expect(log[0].detail.tabId).toBe('t2')
    expect(log[0].detail.paneId).toBe('p1')
    expect(log[0].detail.event).toBe(ev)
  })

  it('should not start a drag when the press lands on the close button', () => {
    const bar = mount(store3())
    const log = capture()
    const close = tabEl(bar, 't1')!.querySelector('.et-close') as HTMLElement
    close.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
    expect(log).toHaveLength(0)
  })

  it('should never call the store write operations itself', () => {
    const store = store3()
    const activate = vi.spyOn(store, 'activate')
    const close = vi.spyOn(store, 'close')
    const open = vi.spyOn(store, 'open')
    const bar = mount(store)
    tabEl(bar, 't1')!.click()
    ;(tabEl(bar, 't1')!.querySelector('.et-close') as HTMLElement).click()
    ;(bar.querySelector('.et-newtab') as HTMLElement).click()
    expect(activate).not.toHaveBeenCalled()
    expect(close).not.toHaveBeenCalled()
    expect(open).not.toHaveBeenCalled()
  })

  it('should fall back to the active pane when no pane id is given', () => {
    const bar = mount(store3(), null)
    expect(idsOf(bar)).toEqual(['t1', 't2', 't3'])
    const log = capture()
    tabEl(bar, 't1')!.click()
    expect(log[0].detail).toEqual({ tabId: 't1', paneId: 'p1' })
  })
})

/* ------------------------------------------------------------------ */
/* 键盘                                                                */
/* ------------------------------------------------------------------ */

describe('et-tab-bar · 键盘导航', () => {
  const focusTab = (bar: EtTabBar, id: string): HTMLElement => {
    const el = tabEl(bar, id) as HTMLElement
    el.focus()
    return el
  }

  it('should move to the next tab and activate it when ArrowRight is pressed', () => {
    const store = store3()
    store.activate('t1')
    const bar = mount(store)
    const log = capture()
    key(focusTab(bar, 't1'), 'ArrowRight')
    expect(log).toHaveLength(1)
    expect(log[0].detail).toEqual({ tabId: 't2', paneId: 'p1' })
    expect(document.activeElement).toBe(tabEl(bar, 't2'))
  })

  it('should move to the previous tab when ArrowLeft is pressed', () => {
    const store = store3()
    store.activate('t2')
    const bar = mount(store)
    const log = capture()
    key(focusTab(bar, 't2'), 'ArrowLeft')
    expect(log[0].detail).toEqual({ tabId: 't1', paneId: 'p1' })
    expect(document.activeElement).toBe(tabEl(bar, 't1'))
  })

  it('should stay on the first tab when ArrowLeft is pressed on it', () => {
    const store = store3()
    store.activate('t1')
    const bar = mount(store)
    const log = capture()
    key(focusTab(bar, 't1'), 'ArrowLeft')
    expect(log[0].detail).toEqual({ tabId: 't1', paneId: 'p1' })
    expect(document.activeElement).toBe(tabEl(bar, 't1'))
  })

  it('should jump to the first tab when Home is pressed', () => {
    const bar = mount(store3())
    const log = capture()
    key(focusTab(bar, 't3'), 'Home')
    expect(log[0].detail).toEqual({ tabId: 't1', paneId: 'p1' })
    expect(document.activeElement).toBe(tabEl(bar, 't1'))
  })

  it('should jump to the last tab when End is pressed', () => {
    const store = store3()
    store.activate('t1')
    const bar = mount(store)
    const log = capture()
    key(focusTab(bar, 't1'), 'End')
    expect(log[0].detail).toEqual({ tabId: 't3', paneId: 'p1' })
    expect(document.activeElement).toBe(tabEl(bar, 't3'))
  })

  it('should use the vertical arrows when the layout is side', () => {
    const store = new TabsStore({ layout: 'side', tabs: [{ title: 'A' }, { title: 'B' }] })
    store.activate('t1')
    const bar = mount(store)
    const log = capture()
    key(focusTab(bar, 't1'), 'ArrowDown')
    expect(log[0].detail).toEqual({ tabId: 't2', paneId: 'p1' })
    key(focusTab(bar, 't2'), 'ArrowUp')
    expect(log[1].detail).toEqual({ tabId: 't1', paneId: 'p1' })
  })

  it('should ignore the vertical arrows when the layout is top', () => {
    const store = store3()
    store.activate('t1')
    const bar = mount(store)
    const log = capture()
    key(focusTab(bar, 't1'), 'ArrowDown')
    expect(log).toHaveLength(0)
  })

  it('should request a close when Delete is pressed on a tab', () => {
    const bar = mount(store3())
    const log = capture()
    key(focusTab(bar, 't2'), 'Delete')
    expect(log.map(e => e.type)).toEqual(['et-tab-close'])
    expect(log[0].detail).toEqual({ tabId: 't2', paneId: 'p1' })
  })

  it('should ignore keys it does not own', () => {
    const bar = mount(store3())
    const log = capture()
    key(focusTab(bar, 't1'), 'a')
    key(focusTab(bar, 't1'), 'Enter')
    expect(log).toHaveLength(0)
  })

  it('should ignore arrow keys when the focus is outside a tab', () => {
    const bar = mount(store3())
    const log = capture()
    key(bar.querySelector('.et-newtab')!, 'ArrowRight')
    expect(log).toHaveLength(0)
  })

  it('should prevent the default scrolling when it handles a key', () => {
    const store = store3()
    store.activate('t1')
    const bar = mount(store)
    const el = focusTab(bar, 't1')
    const ev = new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true })
    el.dispatchEvent(ev)
    expect(ev.defaultPrevented).toBe(true)
  })
})

/* ------------------------------------------------------------------ */
/* 拖拽辅助                                                            */
/* ------------------------------------------------------------------ */

describe('et-tab-bar · 插入位置与指示线', () => {
  const barWithRects = (layout: 'top' | 'side' = 'top'): EtTabBar => {
    const store = new TabsStore({ layout, tabs: [{ title: 'A' }, { title: 'B' }, { title: 'C' }] })
    const bar = mount(store)
    if (layout === 'top') {
      stub(bar, 0, 0, 300, 34)
      tabsOf(bar).forEach((el, i) => stub(el, i * 100, 0, 100, 34))
    } else {
      stub(bar, 0, 0, 208, 300)
      tabsOf(bar).forEach((el, i) => stub(el, 0, i * 34, 208, 34))
    }
    return bar
  }

  it('should return -1 when the point is outside the strip', () => {
    const bar = barWithRects()
    expect(bar.insertIndexAt(-5, 10)).toBe(-1)
    expect(bar.insertIndexAt(400, 10)).toBe(-1)
    expect(bar.insertIndexAt(10, 100)).toBe(-1)
  })

  it('should accept the points on the strip border', () => {
    const bar = barWithRects()
    expect(bar.insertIndexAt(0, 0)).toBe(0)
    expect(bar.insertIndexAt(300, 34)).toBe(3)
  })

  it('should return the index of the first tab whose centre is past the point', () => {
    const bar = barWithRects()
    expect(bar.insertIndexAt(10, 10)).toBe(0)
    expect(bar.insertIndexAt(60, 10)).toBe(1)
    expect(bar.insertIndexAt(160, 10)).toBe(2)
    expect(bar.insertIndexAt(299, 10)).toBe(3)
  })

  it('should use the vertical axis when the layout is side', () => {
    const bar = barWithRects('side')
    expect(bar.insertIndexAt(10, 10)).toBe(0)
    expect(bar.insertIndexAt(10, 40)).toBe(1)
    expect(bar.insertIndexAt(10, 75)).toBe(2)
    expect(bar.insertIndexAt(10, 299)).toBe(3)
  })

  it('should return 0 when the strip is empty', () => {
    const bar = mount(new TabsStore())
    stub(bar, 0, 0, 300, 34)
    expect(bar.insertIndexAt(120, 10)).toBe(0)
  })

  it('should show the insert line at the left edge of the target tab', () => {
    const bar = barWithRects()
    const line = bar.querySelector('.et-insert-line') as HTMLElement
    bar.showInsertLine(1)
    expect(line.hidden).toBe(false)
    expect(line.getAttribute('data-index')).toBe('1')
    expect(line.style.transform).toContain('translateX(100px)')
  })

  it('should show the insert line after the last tab when the index is the tab count', () => {
    const bar = barWithRects()
    const line = bar.querySelector('.et-insert-line') as HTMLElement
    bar.showInsertLine(3)
    expect(line.hidden).toBe(false)
    expect(line.style.transform).toContain('translateX(300px)')
  })

  it('should translate along the vertical axis when the layout is side', () => {
    const bar = barWithRects('side')
    const line = bar.querySelector('.et-insert-line') as HTMLElement
    bar.showInsertLine(2)
    expect(line.style.transform).toContain('translateY(68px)')
  })

  it('should hide the insert line again', () => {
    const bar = barWithRects()
    const line = bar.querySelector('.et-insert-line') as HTMLElement
    bar.showInsertLine(1)
    bar.hideInsertLine()
    expect(line.hidden).toBe(true)
  })

  it('should hide the insert line when the index is out of range', () => {
    const bar = barWithRects()
    const line = bar.querySelector('.et-insert-line') as HTMLElement
    bar.showInsertLine(-1)
    expect(line.hidden).toBe(true)
  })
})

describe('et-tab-bar · 几何与滚动', () => {
  it('should return the bounding box of a tab', () => {
    const bar = mount(store3())
    const el = tabEl(bar, 't2')!
    stub(el, 100, 0, 100, 34)
    const r = bar.tabRect('t2')
    expect(r?.left).toBe(100)
    expect(r?.width).toBe(100)
  })

  it('should return null for a tab that is not rendered', () => {
    const bar = mount(store3())
    expect(bar.tabRect('t-nope')).toBeNull()
  })

  it('should return the bounding box of the strip itself', () => {
    const bar = mount(store3())
    stub(bar, 0, 0, 300, 34)
    expect(bar.stripRect().width).toBe(300)
  })

  it('should scroll the container when the tab is out of view', () => {
    const bar = mount(store3())
    const box = bar.querySelector('.et-tabs') as HTMLElement
    stub(box, 0, 0, 200, 34)
    stub(tabEl(bar, 't3')!, 400, 0, 100, 34)
    bar.scrollTabIntoView('t3')
    expect(box.scrollLeft).toBe(300)
  })

  it('should not scroll when the tab is already visible', () => {
    const bar = mount(store3())
    const box = bar.querySelector('.et-tabs') as HTMLElement
    stub(box, 0, 0, 200, 34)
    stub(tabEl(bar, 't1')!, 0, 0, 100, 34)
    bar.scrollTabIntoView('t1')
    expect(box.scrollLeft).toBe(0)
  })

  it('should scroll vertically when the layout is side', () => {
    const store = new TabsStore({ layout: 'side', tabs: [{ title: 'A' }, { title: 'B' }] })
    const bar = mount(store)
    const box = bar.querySelector('.et-tabs') as HTMLElement
    stub(box, 0, 0, 208, 100)
    stub(tabEl(bar, 't2')!, 0, 300, 208, 34)
    bar.scrollTabIntoView('t2')
    expect(box.scrollTop).toBe(234)
  })

  it('should do nothing when the tab does not exist', () => {
    const bar = mount(store3())
    expect(() => bar.scrollTabIntoView('t-nope')).not.toThrow()
  })
})

/* ------------------------------------------------------------------ */
/* 定制                                                                */
/* ------------------------------------------------------------------ */

describe('et-tab-bar · classNames 追加', () => {
  it('should append every slot class after the library hooks', () => {
    const store = new TabsStore({
      tabs: [{ title: 'A', pinned: true, badge: { type: 'dot' }, progress: 0.5, loading: false }],
    })
    const bar = mount(store, 'p1', {
      classNames: {
        strip: 'my-strip',
        tabs: 'my-tabs',
        tab: 'my-tab',
        tabActive: 'my-active',
        tabPinned: 'my-pinned',
        tabIcon: 'my-icon',
        tabTitle: 'my-title',
        close: 'my-close',
        badge: 'my-badge',
        progress: 'my-progress',
        newTab: 'my-newtab',
        insertLine: 'my-line',
      },
    })
    const has = (sel: string, cls: string): boolean =>
      bar.querySelector(sel)?.classList.contains(cls) ?? false
    expect(bar.classList.contains('et-strip') && bar.classList.contains('my-strip')).toBe(true)
    expect(has('.et-tabs', 'my-tabs')).toBe(true)
    expect(has('.et-tab', 'my-tab') && has('.et-tab', 'my-active') && has('.et-tab', 'my-pinned')).toBe(true)
    expect(has('.et-tab', 'et-tab')).toBe(true)
    expect(has('.et-tab-icon', 'my-icon')).toBe(true)
    expect(has('.et-tab-title', 'my-title')).toBe(true)
    expect(has('.et-badge', 'my-badge')).toBe(true)
    expect(has('.et-progress', 'my-progress')).toBe(true)
    expect(has('.et-newtab', 'my-newtab')).toBe(true)
    expect(has('.et-insert-line', 'my-line')).toBe(true)
  })

  it('should append the close and separator slots when those elements exist', () => {
    const store = new TabsStore({ tabs: [{ title: 'A', pinned: true }, { title: 'B' }] })
    const bar = mount(store, 'p1', { classNames: { close: 'my-close', sep: 'my-sep' } })
    expect(bar.querySelector('.et-close')?.classList.contains('my-close')).toBe(true)
    expect(bar.querySelector('.et-sep')?.classList.contains('my-sep')).toBe(true)
  })

  it('should only add the active slot to the active tab', () => {
    const store = store3()
    store.activate('t2')
    const bar = mount(store, 'p1', { classNames: { tabActive: 'my-active' } })
    expect(tabEl(bar, 't2')?.classList.contains('my-active')).toBe(true)
    expect(tabEl(bar, 't1')?.classList.contains('my-active')).toBe(false)
  })

  it('should only add the pinned slot to the pinned tabs', () => {
    const store = new TabsStore({ tabs: [{ title: 'A' }, { title: 'B', pinned: true }] })
    const bar = mount(store, 'p1', { classNames: { tabPinned: 'my-pinned' } })
    expect(tabEl(bar, 't2')?.classList.contains('my-pinned')).toBe(true)
    expect(tabEl(bar, 't1')?.classList.contains('my-pinned')).toBe(false)
  })

  it('should keep the hooks when the options change', () => {
    const bar = mount(store3(), 'p1', { classNames: { tab: 'first' } })
    bar.options = { classNames: { tab: 'second' } }
    const el = tabEl(bar, 't1') as HTMLElement
    expect(el.classList.contains('et-tab')).toBe(true)
    expect(el.classList.contains('first')).toBe(false)
    expect(el.classList.contains('second')).toBe(true)
  })
})

describe('et-tab-bar · renderers', () => {
  it('should use renderers.tab and keep the mandatory attributes', () => {
    const store = store3()
    store.activate('t2')
    const bar = mount(store, 'p1', {
      renderers: {
        tab: ({ tab, active, className }) =>
          `<div class="${className}" data-custom="${tab.id}" data-active="${active}">${tab.title}</div>`,
      },
    })
    const el = tabEl(bar, 't2') as HTMLElement
    expect(el.getAttribute('data-custom')).toBe('t2')
    expect(el.getAttribute('data-active')).toBe('true')
    expect(el.getAttribute('role')).toBe('tab')
    expect(el.getAttribute('aria-selected')).toBe('true')
    expect(el.getAttribute('tabindex')).toBe('0')
    expect(el.classList.contains('et-tab')).toBe(true)
    expect(el.classList.contains('touch-none')).toBe(true)
  })

  it('should pass the appended class names to renderers.tab', () => {
    const bar = mount(store3(), 'p1', {
      classNames: { tab: 'my-tab' },
      renderers: { tab: ({ className }) => `<div class="${className}"></div>` },
    })
    const el = tabEl(bar, 't1') as HTMLElement
    expect(el.classList.contains('my-tab')).toBe(true)
    expect(el.classList.contains('et-tab')).toBe(true)
  })

  it('should accept a Node from renderers.tab', () => {
    const bar = mount(store3(), 'p1', {
      renderers: {
        tab: ({ tab, className }) => {
          const el = document.createElement('div')
          el.className = className
          el.textContent = tab.title
          return el
        },
      },
    })
    expect(tabEl(bar, 't1')?.textContent).toBe('A')
  })

  it('should use renderers.icon inside the icon slot', () => {
    const bar = mount(store3(), 'p1', { renderers: { icon: () => '<i data-custom-icon="1"></i>' } })
    expect(bar.querySelector('.et-tab-icon [data-custom-icon="1"]')).not.toBeNull()
  })

  it('should drop the icon slot when renderers.icon returns null', () => {
    const bar = mount(store3(), 'p1', { renderers: { icon: () => null } })
    expect(bar.querySelector('.et-tab-icon')).toBeNull()
    expect(bar.querySelector('.et-tab-title')).not.toBeNull()
  })
})

/* ------------------------------------------------------------------ */
/* 订阅与重绘                                                          */
/* ------------------------------------------------------------------ */

describe('et-tab-bar · store 订阅', () => {
  it('should not subscribe before the element is connected', () => {
    const real = store3()
    const spy = countingStore(real)
    const bar = document.createElement('et-tab-bar') as EtTabBar
    bar.store = spy.api
    bar.paneId = 'p1'
    expect(spy.subs).toBe(0)
    host.appendChild(bar)
    expect(spy.subs).toBe(1)
  })

  it('should re-render itself when the store changes', () => {
    const store = store3()
    const bar = mount(store)
    store.open({ title: 'D' })
    expect(idsOf(bar)).toEqual(['t1', 't2', 't3', 't4'])
    store.close('t1')
    expect(idsOf(bar)).toEqual(['t2', 't3', 't4'])
    store.activate('t2')
    expect(tabEl(bar, 't2')?.getAttribute('aria-selected')).toBe('true')
    store.update('t2', { title: 'renamed' })
    expect(tabEl(bar, 't2')?.querySelector('.et-tab-title')?.textContent).toBe('renamed')
  })

  it('should reuse the tab elements when the store changes', () => {
    const store = store3()
    const bar = mount(store)
    const before = tabsOf(bar)
    store.open({ title: 'D' })
    const after = tabsOf(bar)
    expect(after.slice(0, 3).every((el, i) => el === before[i])).toBe(true)
  })

  it('should keep every node when a single tab changes among many', () => {
    const store = new TabsStore({
      tabs: Array.from({ length: 60 }, (_, i) => ({ title: `T${i}` })),
    })
    const bar = mount(store)
    const before = tabsOf(bar)
    expect(before).toHaveLength(60)
    store.update('t30', { title: 'changed' })
    const after = tabsOf(bar)
    expect(after.every((el, i) => el === before[i])).toBe(true)
    expect(tabEl(bar, 't30')?.querySelector('.et-tab-title')?.textContent).toBe('changed')
  })

  it('should keep the focus on the reused node when the store changes', () => {
    const store = store3()
    store.activate('t1')
    const bar = mount(store)
    const el = tabEl(bar, 't1') as HTMLElement
    el.focus()
    store.update('t1', { title: 'renamed' })
    expect(document.activeElement).toBe(el)
  })

  it('should only repaint the bar whose pane changed', () => {
    const store = new TabsStore({ tabs: [{ title: 'A' }, { title: 'B' }, { title: 'C' }, { title: 'D' }] })
    const pane2 = store.split({ paneId: 'p1', edge: 'right', tabId: 't4' })
    const bar1 = mount(store, 'p1')
    const bar2 = mount(store, pane2)
    const html1 = bar1.innerHTML
    const node1 = tabsOf(bar1)[0]
    store.activate('t4')
    expect(bar1.innerHTML).toBe(html1)
    expect(tabsOf(bar1)[0]).toBe(node1)
    expect(tabEl(bar2, 't4')?.getAttribute('aria-selected')).toBe('true')
  })

  it('should unsubscribe when the element is disconnected', () => {
    const real = store3()
    const spy = countingStore(real)
    const bar = mount(spy.api)
    bar.remove()
    expect(spy.unsubs).toBe(1)
    const html = bar.innerHTML
    real.open({ title: 'D' })
    expect(bar.innerHTML).toBe(html)
  })

  it('should keep exactly one subscription when connectedCallback runs twice', () => {
    const real = store3()
    const spy = countingStore(real)
    const bar = mount(spy.api)
    bar.connectedCallback()
    bar.connectedCallback()
    expect(spy.subs - spy.unsubs).toBe(1)
  })

  it('should resubscribe when the store property is replaced', () => {
    const first = countingStore(store3())
    const second = countingStore(store3())
    const bar = mount(first.api)
    bar.store = second.api
    expect(first.unsubs).toBe(1)
    expect(second.subs).toBe(1)
  })

  it('should re-render when the pane id changes', () => {
    const store = new TabsStore({ tabs: [{ title: 'A' }, { title: 'B' }] })
    const pane2 = store.split({ paneId: 'p1', edge: 'right', tabId: 't2' })
    const bar = mount(store, 'p1')
    expect(idsOf(bar)).toEqual(['t1'])
    bar.paneId = pane2
    expect(idsOf(bar)).toEqual(['t2'])
    expect(bar.getAttribute('data-pane')).toBe(pane2)
  })

  it('should re-render when the options change', () => {
    const bar = mount(store3())
    expect(bar.querySelector('.et-tab')?.classList.contains('my-tab')).toBe(false)
    bar.options = { classNames: { tab: 'my-tab' } }
    expect(bar.querySelector('.et-tab')?.classList.contains('my-tab')).toBe(true)
  })

  it('should survive being detached and attached again', () => {
    const real = store3()
    const spy = countingStore(real)
    const bar = mount(spy.api)
    bar.remove()
    host.appendChild(bar)
    expect(spy.subs - spy.unsubs).toBe(1)
    real.open({ title: 'D' })
    expect(idsOf(bar)).toContain('t4')
  })
})

describe('et-tab-bar · 边界', () => {
  it('should ignore store tabs that are missing from the snapshot map', () => {
    const fake = {
      getSnapshot: () => ({
        rev: 1,
        layout: 'top' as const,
        tabs: { t1: { id: 't1', title: 'A' } as TabState },
        root: { type: 'pane' as const, id: 'p1', tabs: ['t1', 'ghost'], activeId: 't1' },
        activePaneId: 'p1',
        order: ['t1', 'ghost'],
      }),
      subscribe: () => () => {},
    } as unknown as TabsStoreApi
    const bar = mount(fake)
    expect(idsOf(bar)).toEqual(['t1'])
  })

  it('should expose null for the properties it was never given', () => {
    const bar = document.createElement('et-tab-bar') as EtTabBar
    expect(bar.store).toBeNull()
    expect(bar.paneId).toBeNull()
    expect(bar.options).toBeNull()
  })
})
