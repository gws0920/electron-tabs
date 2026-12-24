/**
 * ai/describe · 自然语言摘要的契约测试
 *
 * 重点：**确定性**（同样状态 → 完全相同的字符串）与**零 DOM 依赖**（可以直接喂快照）。
 */

import { describe, expect, it } from 'vitest'
import { describe as describeState } from '../../src/ai/describe'
import { TabsStore } from '../../src/core'
import type { TabsSnapshot } from '../../src/types'

/** 左右分屏 + 右侧再上下分屏：s1(row) = p1 | s2(col) = p2 / p3 */
const nestedStore = (): TabsStore => {
  const store = new TabsStore({
    tabs: [{ title: 'A', url: '/a' }, { title: 'B', url: '/b' }, { title: 'C', url: '/c' }, { title: 'D', url: '/d' }],
  })
  store.split({ paneId: 'p1', edge: 'right', tabId: 't3' })
  store.open({ title: 'E', url: '/e', paneId: 'p2' })
  store.split({ paneId: 'p2', edge: 'bottom', tabId: 't5', ratio: 0.3 })
  return store
}

const lines = (text: string): string[] => text.split('\n')

describe('ai/describe · 确定性', () => {
  it('should return exactly the same string when describe is called twice on the same store', () => {
    const store = nestedStore()
    expect(describeState(store)).toBe(describeState(store))
  })

  it('should return exactly the same string when two stores run the same commands', () => {
    expect(describeState(nestedStore())).toBe(describeState(nestedStore()))
  })

  it('should return the same string for a store and its snapshot when both describe the same state', () => {
    const store = nestedStore()
    expect(describeState(store.getSnapshot())).toBe(describeState(store))
  })

  it('should not depend on the DOM when describe is called with a plain snapshot', () => {
    const snapshot: TabsSnapshot = JSON.parse(JSON.stringify(nestedStore().getSnapshot()))
    expect(() => describeState(snapshot)).not.toThrow()
    expect(describeState(snapshot)).toBe(describeState(nestedStore()))
  })

  it('should keep every line single-line when a title contains line breaks', () => {
    const store = new TabsStore({ tabs: [{ title: '第一行\n第二行' }] })
    const text = describeState(store)
    expect(text).toContain('第一行 第二行')
    expect(lines(text).filter(l => l.includes('第一行'))).toHaveLength(1)
  })
})

describe('ai/describe · 内容', () => {
  it('should mention the layout and the revision when a state is described', () => {
    const text = describeState(nestedStore())
    expect(text).toContain('布局：top')
    expect(text).toContain('rev')
    expect(text).toMatch(/rev \d+/)
  })

  it('should mention the focused pane when a pane is active', () => {
    const store = nestedStore()
    const text = describeState(store)
    expect(text).toContain(`焦点面板：${store.getSnapshot().activePaneId}`)
    const focused = lines(text).find(l => l.includes('面板 p3'))
    expect(focused).toContain('[焦点]')
  })

  it('should render the pane tree with indentation when panes are nested', () => {
    const text = describeState(nestedStore())
    const all = lines(text)
    expect(all.find(l => l.includes('分屏 s1'))).toMatch(/^- 分屏 s1/)
    expect(all.find(l => l.includes('面板 p1'))).toMatch(/^ {2}- 面板 p1/)
    expect(all.find(l => l.includes('分屏 s2'))).toMatch(/^ {2}- 分屏 s2/)
    expect(all.find(l => l.includes('面板 p2'))).toMatch(/^ {4}- 面板 p2/)
    expect(all.find(l => l.includes('面板 p3'))).toMatch(/^ {4}- 面板 p3/)
  })

  it('should show the direction and the ratio of every split when the tree contains splits', () => {
    const text = describeState(nestedStore())
    expect(text).toContain('左右并排')
    expect(text).toContain('上下堆叠')
    expect(text).toContain('30% / 70%')
    expect(text).toContain('50% / 50%')
  })

  it('should mark the active tab of every pane when a pane has an active tab', () => {
    const text = describeState(nestedStore())
    const pane1 = text.slice(text.indexOf('面板 p1'), text.indexOf('分屏 s2'))
    expect(pane1).toContain('[激活]')
    const activeLines = lines(text).filter(l => l.includes('[激活]'))
    // 三个面板各有一个激活项
    expect(activeLines).toHaveLength(3)
  })

  it('should mark pinned, loading, progress and badge when a tab carries those states', () => {
    const store = new TabsStore({ tabs: [{ title: 'A' }, { title: 'B' }] })
    store.update('t1', { pinned: true, loading: true, progress: 0.62, badge: { type: 'count', n: 3, tone: 'danger' } })
    const text = describeState(store)
    expect(text).toContain('[固定]')
    expect(text).toContain('[加载中]')
    expect(text).toContain('[进度 62%]')
    expect(text).toContain('[提醒 3/danger]')
  })

  it('should mark a dot badge when the badge type is dot', () => {
    const store = new TabsStore({ tabs: [{ title: 'A' }] })
    store.update('t1', { badge: { type: 'dot' } })
    expect(describeState(store)).toContain('[提醒 dot]')
  })

  it('should show the url and the icon of a tab when they are present', () => {
    const store = new TabsStore({ tabs: [{ title: 'A', url: '/a', icon: '📄' }] })
    const text = describeState(store)
    expect(text).toContain('url=/a')
    expect(text).toContain('icon=📄')
  })

  it('should mark a tab that cannot be closed when closable is false', () => {
    const store = new TabsStore({ tabs: [{ title: 'A', closable: false }] })
    expect(describeState(store)).toContain('[不可关闭]')
  })

  it('should list the global order when tabs exist', () => {
    const store = nestedStore()
    const text = describeState(store)
    expect(text).toContain(`全局顺序：${store.getSnapshot().order.join(' → ')}`)
  })

  it('should list the anomalies when a tab is loading or carries a badge', () => {
    const store = new TabsStore({ tabs: [{ title: 'A' }, { title: 'B' }] })
    store.update('t1', { loading: true })
    store.update('t2', { badge: { type: 'count', n: 9, tone: 'accent' } })
    const text = describeState(store)
    expect(text).toContain('需注意')
    expect(text).toContain('t1')
    expect(text).toContain('t2')
  })

  it('should omit the anomaly section when nothing needs attention', () => {
    const store = new TabsStore({ tabs: [{ title: 'A' }] })
    expect(describeState(store)).not.toContain('需注意')
  })

  it('should describe an empty pane when there are no tabs', () => {
    const text = describeState(new TabsStore())
    expect(text).toContain('面板 p1')
    expect(text).toContain('（空）')
    expect(text).toContain('全局顺序：（无）')
  })

  it('should count panes and tabs when a state is described', () => {
    const store = nestedStore()
    const text = describeState(store)
    expect(text).toContain('面板 3 个')
    expect(text).toContain('标签 5 个')
  })
})

describe('ai/describe · 健壮性', () => {
  it('should not throw when the input is not a snapshot or a store', () => {
    for (const bad of [null, undefined, 42, 'x', {}, { getSnapshot: 1 }]) {
      expect(() => describeState(bad as unknown as TabsSnapshot), String(bad)).not.toThrow()
      expect(typeof describeState(bad as unknown as TabsSnapshot)).toBe('string')
    }
  })

  it('should describe a tab that is missing from the tabs record when the tree references it', () => {
    const snapshot: TabsSnapshot = {
      rev: 1,
      layout: 'top',
      tabs: {},
      root: { type: 'pane', id: 'p1', tabs: ['ghost'], activeId: 'ghost' },
      activePaneId: 'p1',
      order: ['ghost'],
    }
    const text = describeState(snapshot)
    expect(text).toContain('ghost')
    expect(text).toContain('缺失')
  })
})
