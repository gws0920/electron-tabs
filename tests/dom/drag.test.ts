/**
 * `drag.ts`（B 组）行为测试：拖拽命中判定、阈值、取消与提交。
 *
 * 标签条用 `tests/dom/__doubles__/tab-bar.ts` 替身；jsdom 的 rect 全是 0，
 * 因此所有涉及坐标的用例都显式 stub。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TabsStore } from '../../src/core'
import { DRAG_THRESHOLD, TabDragController } from '../../src/dom/drag'
import { EtTabs, defineTabs } from '../../src/dom/tabs'
import type { TabsElementOptions, TabsSnapshot } from '../../src/types'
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

function move(x: number, y: number): void {
  document.dispatchEvent(
    new PointerEvent('pointermove', { clientX: x, clientY: y, bubbles: true, cancelable: true, pointerId: 1 }),
  )
}

function up(x: number, y: number): void {
  document.dispatchEvent(
    new PointerEvent('pointerup', { clientX: x, clientY: y, bubbles: true, cancelable: true, pointerId: 1 }),
  )
}

function press(bar: TabBarDouble, tabId: string, x: number, y: number, button = 0): void {
  const event = new PointerEvent('pointerdown', {
    clientX: x,
    clientY: y,
    bubbles: true,
    cancelable: true,
    button,
    pointerId: 1,
  })
  bar.emitPointerDown(tabId, event)
}

function allTabIds(snapshot: TabsSnapshot): string[] {
  const out: string[] = []
  const walk = (node: TabsSnapshot['root']): void => {
    if (node.type === 'pane') out.push(...node.tabs)
    else {
      walk(node.a)
      walk(node.b)
    }
  }
  walk(snapshot.root)
  return out.sort()
}

interface Fixture {
  store: TabsStore
  el: EtTabs
  root: HTMLElement
  drag: TabDragController
  options: TabsElementOptions
}

/** 4 个标签的单面板：标签条在 y 0..34，内容区在 y 34..300，根 400x300 */
function fixture(options: TabsElementOptions = {}): Fixture {
  const store = new TabsStore({ tabs: [{ title: 'A' }, { title: 'B' }, { title: 'C' }, { title: 'D' }] })
  const el = make(store, options)
  const root = el.querySelector('.et-root') as HTMLElement
  stubRect(root, 0, 0, 400, 300)
  const bar = barOf(el, 'p1')
  bar.stripBox = rect(0, 0, 400, 34)
  const pane = store.getPane('p1')!
  pane.tabs.forEach((id, i) => bar.tabBoxes.set(id, rect(i * 100, 0, 100, 34)))
  const active = pane.activeId as string
  stubRect(el.querySelector(`.et-content[data-tab="${active}"]`) as Element, 0, 34, 400, 266)

  // <et-tabs> 自己持有一份拖拽控制器并在连接时挂载
  const drag = el.drag
  return { store, el, root, drag, options }
}

beforeEach(() => {
  defineTabs()
  defineTabBarDouble()
})

afterEach(() => {
  document.body.replaceChildren()
  document.querySelectorAll('.et-ghost, .et-drop-zone, .et-drag-shield').forEach(node => node.remove())
})

/* ------------------------------------------------------------------ */
/* 阈值与生命周期                                                      */
/* ------------------------------------------------------------------ */

describe('TabDragController · 阈值与生命周期', () => {
  it('should not start a drag when the pointer moves less than the 4px threshold', () => {
    const { store, el, root, drag } = fixture()
    const bar = barOf(el, 'p1')
    const rev = store.getSnapshot().rev

    press(bar, 't1', 50, 10)
    move(50 + DRAG_THRESHOLD - 1, 10)
    up(50 + DRAG_THRESHOLD - 1, 10)

    expect(drag.dragging).toBe(false)
    expect(root.getAttribute('data-dragging')).toBeNull()
    expect(document.querySelector('.et-ghost')).toBeNull()
    expect(store.getSnapshot().rev).toBe(rev)
  })

  it('should start a drag when the pointer moves at least 4px', () => {
    const { el, root, drag } = fixture()
    press(barOf(el, 'p1'), 't1', 50, 10)
    move(50 + DRAG_THRESHOLD, 10)

    expect(drag.dragging).toBe(true)
    expect(root.getAttribute('data-dragging')).toBe('true')
    const ghost = document.querySelector('.et-ghost') as HTMLElement
    expect(ghost).not.toBeNull()
    expect(ghost.parentElement).toBe(document.body)
    expect(ghost.style.transform).toContain('translate')
    up(54, 10)
  })

  it('should remove the ghost and the data-dragging flag when the drag ends', () => {
    const { el, root } = fixture()
    press(barOf(el, 'p1'), 't1', 50, 10)
    move(250, 10)
    up(250, 10)

    expect(document.querySelector('.et-ghost')).toBeNull()
    expect(root.getAttribute('data-dragging')).toBeNull()
  })

  it('should follow the pointer with the ghost transform when the pointer moves', () => {
    const { el } = fixture()
    press(barOf(el, 'p1'), 't1', 50, 10)
    move(120, 40)
    const ghost = document.querySelector('.et-ghost') as HTMLElement
    expect(ghost.style.transform).toBe('translate(120px, 40px)')
    up(120, 40)
  })

  it('should ignore a pointerdown that is not the primary button', () => {
    const { el, drag } = fixture()
    press(barOf(el, 'p1'), 't1', 50, 10, 1)
    move(200, 10)
    expect(drag.dragging).toBe(false)
    expect(document.querySelector('.et-ghost')).toBeNull()
  })

  it('should not start a drag after detach when the controller is detached', () => {
    const { el, drag } = fixture()
    drag.detach()
    press(barOf(el, 'p1'), 't1', 50, 10)
    move(200, 10)
    expect(drag.dragging).toBe(false)
    expect(document.querySelector('.et-ghost')).toBeNull()
  })

  it('should cancel the drag on pointercancel without touching the store', () => {
    const { store, el, drag } = fixture()
    const rev = store.getSnapshot().rev
    press(barOf(el, 'p1'), 't1', 50, 10)
    move(250, 10)
    document.dispatchEvent(new PointerEvent('pointercancel', { bubbles: true, pointerId: 1 }))

    expect(drag.dragging).toBe(false)
    expect(store.getSnapshot().rev).toBe(rev)
    expect(document.querySelector('.et-ghost')).toBeNull()
  })
})

/* ------------------------------------------------------------------ */
/* 命中 ①：标签条内 → 排序 / 合并                                      */
/* ------------------------------------------------------------------ */

describe('TabDragController · 命中标签条', () => {
  it('should show the insert line and reorder within the pane when the pointer is over the strip', () => {
    const { store, el } = fixture()
    const bar = barOf(el, 'p1')
    press(bar, 't1', 50, 10)
    move(250, 10)

    expect(bar.insertLineShown).toBe(true)
    expect(bar.insertLineIndex).toBe(3)
    up(250, 10)

    expect(store.getPane('p1')!.tabs).toEqual(['t2', 't3', 't4', 't1'])
  })

  it('should hide the insert line again when the pointer leaves the strip', () => {
    const { el } = fixture()
    const bar = barOf(el, 'p1')
    press(bar, 't1', 50, 10)
    move(250, 10)
    expect(bar.insertLineShown).toBe(true)
    move(200, 150)
    expect(bar.insertLineShown).toBe(false)
    up(200, 150)
  })

  it('should move the tab into another pane when the pointer is over that pane strip', () => {
    const store = new TabsStore({ tabs: [{ title: 'A' }, { title: 'B' }, { title: 'C' }] })
    store.split({ paneId: 'p1', edge: 'right', tabId: 't3' })
    const el = make(store)
    stubRect(el.querySelector('.et-root') as Element, 0, 0, 400, 300)
    const p1 = barOf(el, 'p1')
    const p2 = barOf(el, 'p2')
    p1.stripBox = rect(0, 0, 200, 34)
    p2.stripBox = rect(200, 0, 200, 34)
    p1.tabBoxes.set('t1', rect(0, 0, 100, 34))
    p1.tabBoxes.set('t2', rect(100, 0, 100, 34))
    p2.tabBoxes.set('t3', rect(200, 0, 100, 34))
    press(p1, 't1', 50, 10)
    move(250, 10)
    up(250, 10)

    expect(store.getPane('p1')!.tabs).toEqual(['t2'])
    expect(store.getPane('p2')!.tabs).toEqual(['t3', 't1'])
  })

  it('should hide the insert lines of the other bars when one bar is targeted', () => {
    const store = new TabsStore({ tabs: [{ title: 'A' }, { title: 'B' }, { title: 'C' }] })
    store.split({ paneId: 'p1', edge: 'right', tabId: 't3' })
    const el = make(store)
    stubRect(el.querySelector('.et-root') as Element, 0, 0, 400, 300)
    const p1 = barOf(el, 'p1')
    const p2 = barOf(el, 'p2')
    p1.stripBox = rect(0, 0, 200, 34)
    p2.stripBox = rect(200, 0, 200, 34)
    p1.tabBoxes.set('t1', rect(0, 0, 100, 34))
    p1.tabBoxes.set('t2', rect(100, 0, 100, 34))
    p2.tabBoxes.set('t3', rect(200, 0, 100, 34))
    press(p1, 't1', 50, 10)
    move(250, 10)
    expect(p2.insertLineShown).toBe(true)
    move(150, 10)
    expect(p1.insertLineShown).toBe(true)
    expect(p2.insertLineShown).toBe(false)
    up(150, 10)
  })
})

/* ------------------------------------------------------------------ */
/* 命中 ②：内容区边缘 → 分屏                                           */
/* ------------------------------------------------------------------ */

describe('TabDragController · 命中分屏边缘', () => {
  it('should show a drop zone with data-edge when the pointer is near a content edge', () => {
    const { el } = fixture()
    press(barOf(el, 'p1'), 't1', 50, 10)
    move(395, 150)

    const zone = document.querySelector('.et-drop-zone') as HTMLElement
    expect(zone).not.toBeNull()
    expect(zone.hasAttribute('hidden')).toBe(false)
    expect(zone.getAttribute('data-edge')).toBe('right')
    up(395, 150)
  })

  it('should split the pane on the given edge when the drag ends over the drop zone', () => {
    const { store, el } = fixture()
    press(barOf(el, 'p1'), 't1', 50, 10)
    move(395, 150)
    up(395, 150)

    const snapshot = store.getSnapshot()
    expect(snapshot.root.type).toBe('split')
    expect(snapshot.root).toMatchObject({ dir: 'row' })
    expect(allTabIds(snapshot)).toEqual(['t1', 't2', 't3', 't4'])
    expect(el.querySelectorAll('.et-pane').length).toBe(2)
    expect(document.querySelector('.et-drop-zone')).toBeNull()
  })

  it('should pick the nearest edge when several edges are within the threshold', () => {
    const { el } = fixture()
    press(barOf(el, 'p1'), 't1', 50, 10)
    move(200, 40) // 距上边 6px
    const zone = document.querySelector('.et-drop-zone') as HTMLElement
    expect(zone.getAttribute('data-edge')).toBe('top')
    up(200, 40)
  })

  it('should not split when the source pane would be left with a single tab', () => {
    const store = new TabsStore({ tabs: [{ title: 'A' }] })
    const el = make(store)
    stubRect(el.querySelector('.et-root') as Element, 0, 0, 400, 300)
    const bar = barOf(el, 'p1')
    bar.stripBox = rect(0, 0, 400, 34)
    bar.tabBoxes.set('t1', rect(0, 0, 100, 34))
    stubRect(el.querySelector('.et-content[data-tab="t1"]') as Element, 0, 34, 400, 266)
    press(bar, 't1', 50, 10)
    move(395, 150)
    up(395, 150)

    expect(store.getSnapshot().root.type).toBe('pane')
    expect(allTabIds(store.getSnapshot())).toEqual(['t1'])
  })

  it('should treat edgeThreshold as the minimum band and edgeZoneRatio as the proportional band', () => {
    // 比例关掉（edgeZoneRatio: 0）时退回「固定像素」语义
    const strict = fixture({ edgeThreshold: 8, edgeZoneRatio: 0 })
    press(barOf(strict.el, 'p1'), 't1', 50, 10)
    move(380, 150) // 距右边 20px
    expect(document.querySelector('.et-drop-zone')?.hasAttribute('hidden')).toBe(true)
    up(380, 150)

    const loose = fixture({ edgeThreshold: 40, edgeZoneRatio: 0 })
    press(barOf(loose.el, 'p1'), 't1', 50, 10)
    move(380, 150)
    expect(document.querySelector('.et-drop-zone')?.getAttribute('data-edge')).toBe('right')
    up(380, 150)

    // 默认比例 0.25：400 宽的内容区命中带 = 100px，20px 必然命中
    const ratio = fixture()
    press(barOf(ratio.el, 'p1'), 't1', 50, 10)
    move(380, 150)
    expect(document.querySelector('.et-drop-zone')?.getAttribute('data-edge')).toBe('right')
    up(380, 150)
  })

  it('should not show a drop zone when the split is impossible', () => {
    // 源面板只剩一个标签：分屏会把它清空（非法输入），因此**不给**落点高亮，避免「亮了却没反应」
    const store = new TabsStore({ tabs: [{ title: 'A' }] })
    const el = make(store)
    stubRect(el.querySelector('.et-root') as Element, 0, 0, 400, 300)
    const bar = barOf(el, 'p1')
    bar.stripBox = rect(0, 0, 400, 34)
    bar.tabBoxes.set('t1', rect(0, 0, 100, 34))
    stubRect(el.querySelector('.et-content[data-tab="t1"]') as Element, 0, 34, 400, 266)
    press(bar, 't1', 50, 10)
    move(395, 150)
    expect(document.querySelector('.et-drop-zone')?.hasAttribute('hidden')).toBe(true)
    up(395, 150)
    expect(store.getSnapshot().root.type).toBe('pane')
  })
})

/* ------------------------------------------------------------------ */
/* 命中 ② 改造：比例命中带 / 面板中间落入                              */
/* ------------------------------------------------------------------ */

describe('TabDragController · 比例命中带', () => {
  it('should split when the pointer is 80px from the content edge', () => {
    // 内容区 400 宽：默认比例 0.25 → 命中带 100px（旧的固定 28px 判不到）
    const { store, el } = fixture()
    press(barOf(el, 'p1'), 't1', 50, 10)
    move(320, 150)
    const zone = document.querySelector('.et-drop-zone') as HTMLElement
    expect(zone.hasAttribute('hidden')).toBe(false)
    expect(zone.getAttribute('data-edge')).toBe('right')
    up(320, 150)
    expect(store.getSnapshot().root.type).toBe('split')
  })

  it('should pick the edge with the smallest relative distance when several bands overlap', () => {
    // 左 80px（带 100 → 0.8）vs 上 60px（带 66.5 → 0.9）：按比例取左，而不是按绝对距离取上
    const { el } = fixture()
    press(barOf(el, 'p1'), 't1', 50, 10)
    move(80, 94)
    const zone = document.querySelector('.et-drop-zone') as HTMLElement
    expect(zone.getAttribute('data-edge')).toBe('left')
    up(80, 94)
  })

  it('should clamp the band to half of the content size when edgeThreshold is huge', () => {
    const store = new TabsStore({ tabs: [{ title: 'A' }, { title: 'B' }] })
    const el = make(store, { edgeThreshold: 1000 })
    stubRect(el.querySelector('.et-root') as Element, 0, 0, 100, 300)
    const bar = barOf(el, 'p1')
    bar.stripBox = rect(0, 0, 100, 34)
    store.getPane('p1')!.tabs.forEach((id, i) => bar.tabBoxes.set(id, rect(i * 50, 0, 50, 34)))
    stubRect(el.querySelector('.et-content:not([hidden])') as Element, 0, 34, 100, 266)

    press(bar, 't1', 20, 10)
    move(60, 150) // 距左 60 > 50（半宽），距右 40 ≤ 50
    const zone = document.querySelector('.et-drop-zone') as HTMLElement
    expect(zone.getAttribute('data-edge')).toBe('right')
    up(60, 150)
  })
})

describe('TabDragController · 面板中间落入', () => {
  /** 左右两个面板：p1 = t1/t2，p2 = t3；内容区各 200x266 */
  function twoPanes(): { store: TabsStore; el: EtTabs; p1: TabBarDouble; p2: TabBarDouble } {
    const store = new TabsStore({ tabs: [{ title: 'A' }, { title: 'B' }, { title: 'C' }] })
    store.split({ paneId: 'p1', edge: 'right', tabId: 't3' })
    const el = make(store)
    stubRect(el.querySelector('.et-root') as Element, 0, 0, 400, 300)
    const p1 = barOf(el, 'p1')
    const p2 = barOf(el, 'p2')
    p1.stripBox = rect(0, 0, 200, 34)
    p2.stripBox = rect(200, 0, 200, 34)
    p1.tabBoxes.set('t1', rect(0, 0, 100, 34))
    p1.tabBoxes.set('t2', rect(100, 0, 100, 34))
    p2.tabBoxes.set('t3', rect(200, 0, 100, 34))
    stubRect(el.querySelector('.et-content[data-pane="p1"]:not([hidden])') as Element, 0, 34, 200, 266)
    stubRect(el.querySelector('.et-content[data-pane="p2"]:not([hidden])') as Element, 200, 34, 200, 266)
    return { store, el, p1, p2 }
  }

  it('should move the tab into the pane when dropped in the middle of another pane content', () => {
    const { store, p1 } = twoPanes()
    press(p1, 't1', 50, 10)
    move(300, 150) // p2 内容区正中：四边都在命中带之外
    const zone = document.querySelector('.et-drop-zone') as HTMLElement
    expect(zone.hasAttribute('hidden')).toBe(false)
    expect(zone.getAttribute('data-edge')).toBe('center')
    up(300, 150)

    expect(store.getPane('p2')!.tabs).toEqual(['t3', 't1'])
    expect(store.getPane('p1')!.tabs).toEqual(['t2'])
  })

  it('should fall back to moving into the pane when the split is impossible', () => {
    const store = new TabsStore({ tabs: [{ title: 'A' }, { title: 'B' }] })
    store.split({ paneId: 'p1', edge: 'right', tabId: 't2' })
    const el = make(store)
    stubRect(el.querySelector('.et-root') as Element, 0, 0, 400, 300)
    const p1 = barOf(el, 'p1')
    const p2 = barOf(el, 'p2')
    p1.stripBox = rect(0, 0, 200, 34)
    p2.stripBox = rect(200, 0, 200, 34)
    p1.tabBoxes.set('t1', rect(0, 0, 100, 34))
    p2.tabBoxes.set('t2', rect(200, 0, 100, 34))
    stubRect(el.querySelector('.et-content[data-pane="p1"]:not([hidden])') as Element, 0, 34, 200, 266)
    stubRect(el.querySelector('.et-content[data-pane="p2"]:not([hidden])') as Element, 200, 34, 200, 266)

    // p1 只剩 t1：拖到 p2 的右边缘也不能分屏，应退化成「移进 p2」
    press(p1, 't1', 50, 10)
    move(395, 150)
    expect(document.querySelector('.et-drop-zone')?.getAttribute('data-edge')).toBe('center')
    up(395, 150)

    expect(store.getPane('p2')!.tabs).toEqual(['t2', 't1'])
    expect(store.getSnapshot().root.type).toBe('pane')
  })

  it('should keep showing no indicator in the middle of its own pane', () => {
    const { store, el } = fixture()
    const rev = store.getSnapshot().rev
    press(barOf(el, 'p1'), 't1', 50, 10)
    move(200, 150)
    expect(document.querySelector('.et-drop-zone')?.hasAttribute('hidden')).toBe(true)
    up(200, 150)
    expect(store.getSnapshot().rev).toBe(rev)
  })
})

/* ------------------------------------------------------------------ */
/* 拖拽护盾                                                            */
/* ------------------------------------------------------------------ */

describe('TabDragController · 拖拽护盾', () => {
  it('should cover the window with a drag shield while dragging and remove it on drop', () => {
    const { el } = fixture()
    press(barOf(el, 'p1'), 't1', 50, 10)
    move(250, 10)
    const shield = document.querySelector('.et-drag-shield')
    expect(shield).not.toBeNull()
    expect(shield!.parentElement).toBe(document.body)
    up(250, 10)
    expect(document.querySelector('.et-drag-shield')).toBeNull()
  })

  it('should not create a drag shield before the pointer crosses the threshold', () => {
    const { el } = fixture()
    press(barOf(el, 'p1'), 't1', 50, 10)
    move(50 + DRAG_THRESHOLD - 1, 10)
    expect(document.querySelector('.et-drag-shield')).toBeNull()
    up(50 + DRAG_THRESHOLD - 1, 10)
  })

  it('should remove the drag shield when the drag is cancelled', () => {
    const { el } = fixture()
    press(barOf(el, 'p1'), 't1', 50, 10)
    move(250, 10)
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    expect(document.querySelector('.et-drag-shield')).toBeNull()
  })
})

/* ------------------------------------------------------------------ */
/* 命中 ③ / ④：拖出窗口 / 无指示                                       */
/* ------------------------------------------------------------------ */

describe('TabDragController · 拖出与无指示', () => {
  it('should request a tear-off when the pointer leaves every root beyond the threshold', () => {
    const { store, el } = fixture()
    const events: Array<{ tabId: string; x: number; y: number }> = []
    store.on('tear-off', detail => events.push({ tabId: detail.tabId, x: detail.x, y: detail.y }))

    press(barOf(el, 'p1'), 't1', 50, 10)
    move(500, 150)
    up(500, 150)

    expect(events).toEqual([{ tabId: 't1', x: 500, y: 150 }])
    expect(store.getSnapshot().root.type).toBe('pane')
  })

  it('should not request a tear-off when the pointer is outside the root but within the threshold', () => {
    const { store, el } = fixture()
    const spy = vi.fn()
    store.on('tear-off', spy)

    press(barOf(el, 'p1'), 't1', 50, 10)
    move(410, 150) // 距根 10px < 默认 24px
    up(410, 150)

    expect(spy).not.toHaveBeenCalled()
  })

  it('should respect a custom tearOffThreshold when judging the tear-off', () => {
    const { store, el } = fixture({ tearOffThreshold: 5 })
    const spy = vi.fn()
    store.on('tear-off', spy)
    press(barOf(el, 'p1'), 't1', 50, 10)
    move(410, 150)
    up(410, 150)
    expect(spy).toHaveBeenCalledTimes(1)
  })

  it('should show no indicator and change nothing when the pointer is in the middle of a content area', () => {
    const { store, el } = fixture()
    const bar = barOf(el, 'p1')
    const rev = store.getSnapshot().rev
    press(bar, 't1', 50, 10)
    move(200, 150)

    expect(bar.insertLineShown).toBe(false)
    expect(document.querySelector('.et-drop-zone')?.hasAttribute('hidden')).toBe(true)

    up(200, 150)
    expect(store.getSnapshot().rev).toBe(rev)
  })
})

/* ------------------------------------------------------------------ */
/* Esc 取消                                                            */
/* ------------------------------------------------------------------ */

describe('TabDragController · Esc 取消', () => {
  it('should roll back and clean up when Escape is pressed during a drag', () => {
    const { store, el, root, drag } = fixture()
    const bar = barOf(el, 'p1')
    const rev = store.getSnapshot().rev

    press(bar, 't1', 50, 10)
    move(250, 10)
    expect(bar.insertLineShown).toBe(true)

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))

    expect(drag.dragging).toBe(false)
    expect(store.getSnapshot().rev).toBe(rev)
    expect(document.querySelector('.et-ghost')).toBeNull()
    expect(root.getAttribute('data-dragging')).toBeNull()
    expect(bar.insertLineShown).toBe(false)
  })

  it('should ignore the pointerup that follows an Escape cancel', () => {
    const { store, el } = fixture()
    const rev = store.getSnapshot().rev
    press(barOf(el, 'p1'), 't1', 50, 10)
    move(250, 10)
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    up(250, 10)
    expect(store.getSnapshot().rev).toBe(rev)
  })
})

/* ------------------------------------------------------------------ */
/* 嵌套分屏                                                            */
/* ------------------------------------------------------------------ */

describe('TabDragController · 嵌套分屏', () => {
  it('should keep every tab when a column split is followed by a row split', () => {
    const { store, el } = fixture()

    // 第一次：拖到内容区下边缘 → 上下分屏
    press(barOf(el, 'p1'), 't1', 50, 10)
    move(200, 295)
    up(200, 295)

    let snapshot = store.getSnapshot()
    expect(snapshot.root.type).toBe('split')
    expect(snapshot.root).toMatchObject({ dir: 'col' })
    expect(allTabIds(snapshot)).toEqual(['t1', 't2', 't3', 't4'])

    // 第二次：把另一个标签拖到新面板的右边缘 → 嵌套的左右分屏
    const newPaneId = (snapshot.root as { b: { id: string } }).b.id
    const newBar = barOf(el, newPaneId)
    newBar.stripBox = rect(0, 150, 400, 34)
    newBar.tabBoxes.set('t1', rect(0, 150, 100, 34))
    const newContent = el.querySelector(`.et-content[data-pane="${newPaneId}"]`) as HTMLElement
    stubRect(newContent, 0, 184, 400, 116)
    // 上方面板的内容区收窄，避免与新面板的命中区重叠
    stubRect(el.querySelector('.et-content[data-pane="p1"]:not([hidden])') as Element, 0, 34, 400, 116)

    press(barOf(el, 'p1'), 't2', 150, 10)
    move(395, 240)
    up(395, 240)

    snapshot = store.getSnapshot()
    expect(allTabIds(snapshot)).toEqual(['t1', 't2', 't3', 't4'])
    expect(store.getSnapshot().root.type).toBe('split')
    // 树里出现了嵌套的 split
    const nested = JSON.stringify(snapshot.root)
    expect(nested.split('"type":"split"').length - 1).toBe(2)
    expect(el.querySelectorAll('.et-pane').length).toBe(3)
    expect(el.querySelectorAll('.et-content').length).toBe(4)
  })
})

/* ------------------------------------------------------------------ */
/* 状态提交与动画解耦                                                  */
/* ------------------------------------------------------------------ */

describe('TabDragController · 状态提交', () => {
  it('should commit the state synchronously on pointerup when animations are unavailable', () => {
    const { store, el } = fixture()
    press(barOf(el, 'p1'), 't1', 50, 10)
    move(250, 10)
    up(250, 10)
    // 不 await 任何东西：状态必须已经落定
    expect(store.getPane('p1')!.tabs).toEqual(['t2', 't3', 't4', 't1'])
  })

  it('should commit the split even when animate is disabled', () => {
    const { store, el } = fixture({ animate: false })
    press(barOf(el, 'p1'), 't1', 50, 10)
    move(395, 150)
    up(395, 150)
    expect(store.getSnapshot().root.type).toBe('split')
  })
})
