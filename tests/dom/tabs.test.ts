/**
 * `<et-tabs>`（B 组）行为测试。
 *
 * 标签条用 `tests/dom/__doubles__/tab-bar.ts` 替身，不依赖 A 组进度。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TabsStore } from '../../src/core'
import { EtTabs, defineTabs } from '../../src/dom/tabs'
import type { TabsElementOptions } from '../../src/types'
import { TabBarDouble, defineTabBarDouble, rect } from './__doubles__/tab-bar'

/* ------------------------------------------------------------------ */
/* 工具                                                                */
/* ------------------------------------------------------------------ */

function stubRect(el: Element, left: number, top: number, width: number, height: number): void {
  const box = rect(left, top, width, height)
  ;(el as unknown as { getBoundingClientRect: () => DOMRect }).getBoundingClientRect = () => box
}

function make(store: TabsStore, options?: TabsElementOptions): EtTabs {
  defineTabs()
  defineTabBarDouble()
  const el = document.createElement('et-tabs') as EtTabs
  if (options) el.options = options
  el.store = store
  document.body.appendChild(el)
  return el
}

function bars(el: EtTabs): TabBarDouble[] {
  return [...el.querySelectorAll('et-tab-bar')] as unknown as TabBarDouble[]
}

function barOf(el: EtTabs, paneId: string): TabBarDouble {
  const found = bars(el).find(b => b.paneId === paneId)
  if (!found) throw new Error(`no tab bar for ${paneId}`)
  return found
}

function paneEl(el: EtTabs, paneId: string): HTMLElement {
  const found = el.querySelector(`.et-pane[data-pane="${paneId}"]`)
  if (!found) throw new Error(`no pane ${paneId}`)
  return found as HTMLElement
}

function pointer(type: string, x: number, y: number, target: EventTarget = document): void {
  target.dispatchEvent(
    new PointerEvent(type, { clientX: x, clientY: y, bubbles: true, cancelable: true, button: 0, pointerId: 1 }),
  )
}

function key(init: KeyboardEventInit, target: EventTarget = document.body): void {
  target.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }))
}

const twoTabs = (): TabsStore => new TabsStore({ tabs: [{ title: 'A' }, { title: 'B' }] })
const threeTabs = (): TabsStore =>
  new TabsStore({ tabs: [{ title: 'A' }, { title: 'B' }, { title: 'C' }] })

beforeEach(() => {
  defineTabs()
  defineTabBarDouble()
})

afterEach(() => {
  document.body.replaceChildren()
})

/* ------------------------------------------------------------------ */
/* 树渲染                                                              */
/* ------------------------------------------------------------------ */

describe('EtTabs · 树渲染', () => {
  it('should render one pane with a tab bar and one content per tab when the store has a single pane', () => {
    const el = make(twoTabs())
    const root = el.querySelector('.et-root')
    expect(root).not.toBeNull()
    expect(root?.getAttribute('data-layout')).toBe('top')

    const panes = el.querySelectorAll('.et-pane')
    expect(panes.length).toBe(1)
    expect(panes[0].getAttribute('data-pane')).toBe('p1')
    expect(panes[0].getAttribute('data-active')).toBe('true')

    const bar = barOf(el, 'p1')
    expect(bar.classList.contains('et-strip')).toBe(true)
    expect(bar.store).not.toBeNull()

    const contents = el.querySelectorAll('.et-content')
    expect(contents.length).toBe(2)
    expect([...contents].map(c => c.getAttribute('data-tab'))).toEqual(['t1', 't2'])
    expect([...contents].map(c => c.getAttribute('data-pane'))).toEqual(['p1', 'p1'])
    // 只有激活标签（后打开的 t2）的内容区可见
    expect(contents[0].hasAttribute('hidden')).toBe(true)
    expect(contents[1].hasAttribute('hidden')).toBe(false)
    expect(el.querySelectorAll('.et-gutter').length).toBe(0)
    expect(el.querySelector('.et-empty')).toBeNull()
  })

  it('should render a gutter with data-split and data-dir when the tree is split', () => {
    const store = threeTabs()
    store.split({ paneId: 'p1', edge: 'right', tabId: 't3' })
    const el = make(store)

    const gutters = el.querySelectorAll('.et-gutter')
    expect(gutters.length).toBe(1)
    expect(gutters[0].getAttribute('data-split')).toBe('s1')
    expect(gutters[0].getAttribute('data-dir')).toBe('row')
    expect(gutters[0].getAttribute('role')).toBe('separator')
    expect(el.querySelectorAll('.et-pane').length).toBe(2)
  })

  it('should render nested gutters when a split contains another split', () => {
    const store = new TabsStore({ tabs: [{ title: 'A' }, { title: 'B' }, { title: 'C' }, { title: 'D' }] })
    store.split({ paneId: 'p1', edge: 'bottom', tabId: 't4' }) // 上下
    store.split({ paneId: 'p2', edge: 'right', tabId: 't3' }) // 上下里再左右
    const el = make(store)

    expect(el.querySelectorAll('.et-pane').length).toBe(3)
    const dirs = [...el.querySelectorAll('.et-gutter')].map(g => g.getAttribute('data-dir'))
    expect(dirs.sort()).toEqual(['col', 'row'])
  })

  it('should mark only the focused pane as active when there are several panes', () => {
    const store = threeTabs()
    store.split({ paneId: 'p1', edge: 'right', tabId: 't3' })
    const el = make(store)
    expect(paneEl(el, 'p1').getAttribute('data-active')).toBe('false')
    expect(paneEl(el, 'p2').getAttribute('data-active')).toBe('true')
  })

  it('should render an .et-empty placeholder when the pane has no tabs', () => {
    const el = make(new TabsStore())
    const empty = el.querySelector('.et-empty')
    expect(empty).not.toBeNull()
    expect(empty?.hasAttribute('hidden')).toBe(false)
    expect(el.querySelectorAll('.et-content').length).toBe(0)
  })

  it('should use renderers.empty when provided for an empty pane', () => {
    const el = make(new TabsStore(), { renderers: { empty: () => '<span class="custom-empty">空</span>' } })
    expect(el.querySelector('.et-empty .custom-empty')).not.toBeNull()
  })

  it('should remove the .et-empty placeholder when the first tab is opened', () => {
    const store = new TabsStore()
    const el = make(store)
    expect(el.querySelector('.et-empty')).not.toBeNull()
    store.open({ title: 'A' })
    expect(el.querySelector('.et-empty')).toBeNull()
    expect(el.querySelectorAll('.et-content').length).toBe(1)
  })
})

/* ------------------------------------------------------------------ */
/* 布局                                                                */
/* ------------------------------------------------------------------ */

describe('EtTabs · layout', () => {
  it('should sync the layout attribute to the store and the root data-layout when layout is set', () => {
    const store = twoTabs()
    const el = make(store)
    el.setAttribute('layout', 'side')
    expect(store.getSnapshot().layout).toBe('side')
    expect(el.querySelector('.et-root')?.getAttribute('data-layout')).toBe('side')
  })

  it('should update the root data-layout when the store layout changes', () => {
    const store = twoTabs()
    const el = make(store)
    store.setLayout('side')
    expect(el.querySelector('.et-root')?.getAttribute('data-layout')).toBe('side')
  })

  it('should ignore an invalid layout attribute value when it is not top or side', () => {
    const store = twoTabs()
    const el = make(store)
    el.setAttribute('layout', 'diagonal')
    expect(store.getSnapshot().layout).toBe('top')
    expect(el.querySelector('.et-root')?.getAttribute('data-layout')).toBe('top')
  })

  it('should pass data-theme through without touching the store when data-theme is set', () => {
    const store = twoTabs()
    const el = make(store)
    const before = store.getSnapshot().rev
    el.setAttribute('data-theme', 'dark')
    expect(store.getSnapshot().rev).toBe(before)
    expect(el.getAttribute('data-theme')).toBe('dark')
  })

  it('should read the animate attribute into the options handed to tab bars', () => {
    const el = make(twoTabs())
    el.setAttribute('animate', 'false')
    expect(barOf(el, 'p1').options?.animate).toBe(false)
    el.removeAttribute('animate')
    expect(barOf(el, 'p1').options?.animate).toBe(true)
  })
})

/* ------------------------------------------------------------------ */
/* 增量渲染                                                            */
/* ------------------------------------------------------------------ */

describe('EtTabs · 增量渲染', () => {
  it('should refresh only the affected tab bar when a tab changes in one pane', () => {
    const store = threeTabs()
    store.split({ paneId: 'p1', edge: 'right', tabId: 't3' })
    const el = make(store)
    const p1 = barOf(el, 'p1')
    const p2 = barOf(el, 'p2')
    p1.refreshCount = 0
    p2.refreshCount = 0

    store.update('t1', { title: 'A2' })

    expect(p1.refreshCount).toBe(1)
    expect(p2.refreshCount).toBe(0)
  })

  it('should keep the pane element and the host content when only a tab changes', () => {
    const store = twoTabs()
    const el = make(store)
    const pane = paneEl(el, 'p1')
    const content = el.querySelector('.et-content[data-tab="t1"]') as HTMLElement
    content.appendChild(document.createElement('p'))
    content.firstElementChild!.textContent = '宿主内容'

    store.update('t1', { title: 'A2' })

    expect(paneEl(el, 'p1')).toBe(pane)
    const after = el.querySelector('.et-content[data-tab="t1"]') as HTMLElement
    expect(after).toBe(content)
    expect(after.textContent).toBe('宿主内容')
  })

  it('should toggle hidden only when the active tab changes', () => {
    const store = twoTabs()
    const el = make(store)
    const c1 = el.querySelector('.et-content[data-tab="t1"]') as HTMLElement
    const c2 = el.querySelector('.et-content[data-tab="t2"]') as HTMLElement

    store.activate('t1')

    expect(c1.hasAttribute('hidden')).toBe(false)
    expect(c2.hasAttribute('hidden')).toBe(true)
  })

  it('should reuse existing pane elements when a split changes the tree structure', () => {
    const store = threeTabs()
    const el = make(store)
    const pane = paneEl(el, 'p1')

    store.split({ paneId: 'p1', edge: 'right', tabId: 't3' })

    expect(paneEl(el, 'p1')).toBe(pane)
    expect(el.querySelectorAll('.et-pane').length).toBe(2)
  })

  it('should drop the pane element and its content containers when a pane disappears', () => {
    const store = threeTabs()
    store.split({ paneId: 'p1', edge: 'right', tabId: 't3' })
    const el = make(store)
    expect(el.querySelectorAll('.et-content').length).toBe(3)

    store.close('t3')

    expect(el.querySelectorAll('.et-pane').length).toBe(1)
    expect(el.querySelector('.et-content[data-tab="t3"]')).toBeNull()
    expect(el.querySelectorAll('.et-gutter').length).toBe(0)
  })

  it('should update the split flex basis when the ratio changes', () => {
    const store = threeTabs()
    store.split({ paneId: 'p1', edge: 'right', tabId: 't3' })
    const el = make(store)
    const split = el.querySelector('.et-split') as HTMLElement
    const a = split.firstElementChild as HTMLElement

    store.setRatio('s1', 0.25)

    expect(a.style.flex).toContain('25%')
  })
})

/* ------------------------------------------------------------------ */
/* et-content 事件                                                     */
/* ------------------------------------------------------------------ */

describe('EtTabs · et-content 事件', () => {
  it('should dispatch et-content with paneId, tabId and container when a tab is opened', () => {
    const store = twoTabs()
    const el = document.createElement('et-tabs') as EtTabs
    const details: Array<{ paneId: string; tabId: string; container: HTMLElement }> = []
    el.addEventListener('et-content', event => {
      details.push((event as CustomEvent).detail)
    })
    el.store = store
    document.body.appendChild(el)

    store.open({ title: 'C' })

    expect(details.length).toBe(3) // 初次渲染 t1 / t2 + 新开 t3
    expect(details[2]).toMatchObject({ paneId: 'p1', tabId: 't3' })
    expect(details[2].container).toBe(el.querySelector('.et-content[data-tab="t3"]'))
    expect(details[2].container.classList.contains('et-content')).toBe(true)
  })

  it('should bubble and compose the et-content event when it is dispatched', () => {
    const store = twoTabs()
    const el = document.createElement('et-tabs') as EtTabs
    const seen: Event[] = []
    document.addEventListener('et-content', event => seen.push(event))
    document.body.appendChild(el)
    el.store = store
    expect(seen.length).toBe(2)
    expect(seen[0].bubbles).toBe(true)
    expect(seen[0].composed).toBe(true)
    document.removeEventListener('et-content', () => {})
  })

  it('should not dispatch et-content again when an existing tab is merely activated', () => {
    const store = twoTabs()
    const el = make(store)
    const spy = vi.fn()
    el.addEventListener('et-content', spy)
    store.activate('t1')
    expect(spy).not.toHaveBeenCalled()
  })
})

/* ------------------------------------------------------------------ */
/* tab-bar 事件 → store                                                */
/* ------------------------------------------------------------------ */

describe('EtTabs · 标签条事件映射', () => {
  it('should activate the tab in the store when et-tab-activate is dispatched', () => {
    const store = twoTabs()
    const el = make(store)
    barOf(el, 'p1').emitActivate('t1')
    expect(store.getSnapshot().root).toMatchObject({ activeId: 't1' })
  })

  it('should close the tab with reason user when et-tab-close is dispatched', () => {
    const store = twoTabs()
    const el = make(store)
    const reasons: string[] = []
    store.on('tab-close', detail => reasons.push(detail.reason))
    barOf(el, 'p1').emitClose('t2')
    expect(reasons).toEqual(['user'])
    expect(store.getTab('t2')).toBeUndefined()
  })

  it('should dispatch an outward tab-new event without touching the store when et-tab-new is dispatched', () => {
    const store = twoTabs()
    const el = make(store)
    const rev = store.getSnapshot().rev
    const details: Array<{ paneId: string }> = []
    el.addEventListener('tab-new', event => details.push((event as CustomEvent).detail))

    barOf(el, 'p1').emitNew()

    expect(details).toEqual([{ paneId: 'p1' }])
    expect(store.getSnapshot().rev).toBe(rev)
  })

  it('should map real clicks on the tab bar double to store commands when the user interacts', () => {
    const store = twoTabs()
    const el = make(store)
    const bar = barOf(el, 'p1')
    const tab = bar.querySelector('.et-tab[data-tab="t1"]') as HTMLElement
    tab.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    expect(store.getSnapshot().root).toMatchObject({ activeId: 't1' })

    const close = bar.querySelector('.et-tab[data-tab="t2"] .et-close') as HTMLElement
    close.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    expect(store.getTab('t2')).toBeUndefined()
  })
})

/* ------------------------------------------------------------------ */
/* 分隔条                                                              */
/* ------------------------------------------------------------------ */

describe('EtTabs · 分隔条', () => {
  function splitFixture(): { store: TabsStore; el: EtTabs; gutter: HTMLElement } {
    const store = threeTabs()
    store.split({ paneId: 'p1', edge: 'right', tabId: 't3' })
    const el = make(store)
    const split = el.querySelector('.et-split') as HTMLElement
    stubRect(split, 0, 0, 200, 100)
    const gutter = el.querySelector('.et-gutter') as HTMLElement
    return { store, el, gutter }
  }

  it('should update the ratio when the gutter is dragged horizontally', () => {
    const { store, gutter } = splitFixture()
    pointer('pointerdown', 100, 50, gutter)
    pointer('pointermove', 150, 50)
    pointer('pointerup', 150, 50)
    expect(store.getSnapshot().root).toMatchObject({ ratio: 0.75 })
  })

  it('should clamp the ratio to 0.05..0.95 when the pointer goes past the edges', () => {
    const { store, gutter } = splitFixture()
    pointer('pointerdown', 100, 50, gutter)
    pointer('pointermove', 5000, 50)
    expect(store.getSnapshot().root).toMatchObject({ ratio: 0.95 })
    pointer('pointermove', -5000, 50)
    expect(store.getSnapshot().root).toMatchObject({ ratio: 0.05 })
    pointer('pointerup', -5000, 50)
  })

  it('should use the vertical axis when the gutter is a column split', () => {
    const store = threeTabs()
    store.split({ paneId: 'p1', edge: 'bottom', tabId: 't3' })
    const el = make(store)
    const split = el.querySelector('.et-split') as HTMLElement
    stubRect(split, 0, 0, 200, 100)
    const gutter = el.querySelector('.et-gutter') as HTMLElement
    pointer('pointerdown', 100, 50, gutter)
    pointer('pointermove', 100, 25)
    pointer('pointerup', 100, 25)
    expect(store.getSnapshot().root).toMatchObject({ ratio: 0.25 })
  })

  it('should stop resizing after pointerup when the pointer moves again', () => {
    const { store, gutter } = splitFixture()
    pointer('pointerdown', 100, 50, gutter)
    pointer('pointermove', 150, 50)
    pointer('pointerup', 150, 50)
    pointer('pointermove', 10, 50)
    expect(store.getSnapshot().root).toMatchObject({ ratio: 0.75 })
  })

  it('should resize with the keyboard when the gutter has focus', () => {
    const { store, gutter } = splitFixture()
    gutter.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }))
    expect(store.getSnapshot().root).toMatchObject({ ratio: 0.52 })
    gutter.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true }))
    expect(store.getSnapshot().root).toMatchObject({ ratio: 0.5 })
  })
})

/* ------------------------------------------------------------------ */
/* 快捷键                                                              */
/* ------------------------------------------------------------------ */

describe('EtTabs · 快捷键', () => {
  it('should dispatch tab-new for the focused pane when Ctrl+T is pressed', () => {
    const store = twoTabs()
    const el = make(store)
    const details: Array<{ paneId: string }> = []
    el.addEventListener('tab-new', event => details.push((event as CustomEvent).detail))
    key({ key: 't', ctrlKey: true }, el)
    expect(details).toEqual([{ paneId: 'p1' }])
  })

  it('should dispatch tab-new when Meta+T is pressed', () => {
    const store = twoTabs()
    const el = make(store)
    const spy = vi.fn()
    el.addEventListener('tab-new', spy)
    key({ key: 'T', metaKey: true }, el)
    expect(spy).toHaveBeenCalledTimes(1)
  })

  it('should close the active tab of the focused pane with reason user when Ctrl+W is pressed', () => {
    const store = twoTabs()
    const el = make(store)
    const reasons: string[] = []
    store.on('tab-close', detail => reasons.push(detail.reason))
    key({ key: 'w', ctrlKey: true }, el)
    expect(reasons).toEqual(['user'])
    expect(store.getTab('t2')).toBeUndefined()
  })

  it('should activate the nth tab in global order when Ctrl+digit is pressed', () => {
    const store = threeTabs()
    const el = make(store)
    key({ key: '1', ctrlKey: true }, el)
    expect(store.getSnapshot().root).toMatchObject({ activeId: 't1' })
    key({ key: '3', metaKey: true }, el)
    expect(store.getSnapshot().root).toMatchObject({ activeId: 't3' })
  })

  it('should ignore shortcuts without a modifier when a plain key is pressed', () => {
    const store = twoTabs()
    const el = make(store)
    const spy = vi.fn()
    el.addEventListener('tab-new', spy)
    key({ key: 't' }, el)
    expect(spy).not.toHaveBeenCalled()
    expect(store.getTab('t2')).toBeDefined()
  })

  it('should move the activation with the arrow keys when a tab has focus', () => {
    const store = threeTabs()
    const el = make(store)
    const bar = barOf(el, 'p1')
    const tab = bar.querySelector('.et-tab[data-tab="t3"]') as HTMLElement
    key({ key: 'ArrowLeft' }, tab)
    expect(store.getSnapshot().root).toMatchObject({ activeId: 't2' })
    key({ key: 'ArrowRight' }, bar.querySelector('.et-tab[data-tab="t2"]') as HTMLElement)
    expect(store.getSnapshot().root).toMatchObject({ activeId: 't3' })
  })
})

/* ------------------------------------------------------------------ */
/* 选项、订阅与幂等                                                    */
/* ------------------------------------------------------------------ */

describe('EtTabs · options / 订阅 / 幂等', () => {
  it('should hand the options down to every tab bar when options are set', () => {
    const store = threeTabs()
    store.split({ paneId: 'p1', edge: 'right', tabId: 't3' })
    const el = make(store, { classNames: { strip: 'my-strip' }, animate: false })
    for (const bar of bars(el)) {
      expect(bar.options?.classNames?.strip).toBe('my-strip')
      expect(bar.options?.animate).toBe(false)
    }
  })

  it('should append classNames to the library classes instead of replacing them', () => {
    const store = threeTabs()
    store.split({ paneId: 'p1', edge: 'right', tabId: 't3' })
    const el = make(store, {
      classNames: { root: 'my-root', pane: 'my-pane', paneActive: 'my-active', gutter: 'my-gutter', content: 'my-content' },
    })
    const root = el.querySelector('.et-root') as HTMLElement
    expect(root.classList.contains('et-root')).toBe(true)
    expect(root.classList.contains('my-root')).toBe(true)
    const pane = paneEl(el, 'p2')
    expect(pane.classList.contains('et-pane')).toBe(true)
    expect(pane.classList.contains('my-pane')).toBe(true)
    expect(pane.classList.contains('my-active')).toBe(true)
    expect(paneEl(el, 'p1').classList.contains('my-active')).toBe(false)
    const gutter = el.querySelector('.et-gutter') as HTMLElement
    expect(gutter.classList.contains('et-gutter')).toBe(true)
    expect(gutter.classList.contains('my-gutter')).toBe(true)
    const content = el.querySelector('.et-content') as HTMLElement
    expect(content.classList.contains('et-content')).toBe(true)
    expect(content.classList.contains('my-content')).toBe(true)
  })

  it('should re-render when the store property is replaced', () => {
    const el = make(twoTabs())
    const next = new TabsStore({ tabs: [{ title: 'X' }] })
    el.store = next
    expect(el.querySelectorAll('.et-tab').length).toBe(1)
    expect((el.querySelector('.et-tab-title') as HTMLElement).textContent).toBe('X')
  })

  it('should stop rendering after the element is disconnected', () => {
    const store = twoTabs()
    const el = make(store)
    el.remove()
    store.open({ title: 'C' })
    expect(el.querySelectorAll('.et-content').length).toBe(2)
  })

  it('should not subscribe twice when the element is connected again', () => {
    const store = twoTabs()
    const el = make(store)
    el.remove()
    document.body.appendChild(el)
    document.body.appendChild(el) // 重复连接（幂等）
    const bar = barOf(el, 'p1')
    bar.refreshCount = 0

    store.update('t1', { title: 'A2' })

    expect(bar.refreshCount).toBe(1)
  })

  it('should do nothing harmful when a store change happens with no store bound', () => {
    defineTabs()
    const el = document.createElement('et-tabs') as EtTabs
    document.body.appendChild(el)
    expect(el.querySelector('.et-root')).not.toBeNull()
    expect(el.querySelectorAll('.et-pane').length).toBe(0)
  })
})
