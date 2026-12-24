import { describe, expect, it } from 'vitest'
import { TabsStore } from '../../src/core/store'
import type { PaneNode, SplitInput, SplitNode, TabsNode } from '../../src/types'

const pane = (id: string, tabs: string[], activeId: string | null): PaneNode => ({
  type: 'pane',
  id,
  tabs,
  activeId,
})

const threeTabs = (): TabsStore =>
  new TabsStore({ tabs: [{ title: 'A' }, { title: 'B' }, { title: 'C' }] })

describe('TabsStore · split', () => {
  it('should create a right split and return the new pane id when edge is right', () => {
    const store = threeTabs()
    expect(store.split({ paneId: 'p1', edge: 'right', tabId: 't3' })).toBe('p2')
    expect(store.getSnapshot().root).toEqual({
      type: 'split',
      id: 's1',
      dir: 'row',
      ratio: 0.5,
      a: pane('p1', ['t1', 't2'], 't2'),
      b: pane('p2', ['t3'], 't3'),
    })
  })

  it('should put the new pane on the left when edge is left', () => {
    const store = threeTabs()
    store.split({ paneId: 'p1', edge: 'left', tabId: 't1', ratio: 0.3 })
    expect(store.getSnapshot().root).toEqual({
      type: 'split',
      id: 's1',
      dir: 'row',
      ratio: 0.3,
      a: pane('p2', ['t1'], 't1'),
      b: pane('p1', ['t2', 't3'], 't3'),
    })
  })

  it('should create a column split when edge is top', () => {
    const store = threeTabs()
    store.split({ paneId: 'p1', edge: 'top', tabId: 't1' })
    const root = store.getSnapshot().root as SplitNode
    expect(root.dir).toBe('col')
    expect((root.a as PaneNode).id).toBe('p2')
    expect((root.b as PaneNode).id).toBe('p1')
  })

  it('should create a column split when edge is bottom', () => {
    const store = threeTabs()
    store.split({ paneId: 'p1', edge: 'bottom', tabId: 't1' })
    const root = store.getSnapshot().root as SplitNode
    expect(root.dir).toBe('col')
    expect((root.a as PaneNode).id).toBe('p1')
    expect((root.b as PaneNode).id).toBe('p2')
  })

  it('should focus the new pane when a split is created', () => {
    const store = threeTabs()
    const newPaneId = store.split({ paneId: 'p1', edge: 'right', tabId: 't3' }) as string
    expect(store.getSnapshot().activePaneId).toBe(newPaneId)
  })

  it('should clamp the ratio when the given ratio is out of range', () => {
    const store = threeTabs()
    store.split({ paneId: 'p1', edge: 'right', tabId: 't3', ratio: 0 })
    expect((store.getSnapshot().root as SplitNode).ratio).toBe(0.05)
  })

  it('should clamp a ratio above one when the given ratio is too large', () => {
    const store = threeTabs()
    store.split({ paneId: 'p1', edge: 'right', tabId: 't3', ratio: 5 })
    expect((store.getSnapshot().root as SplitNode).ratio).toBe(0.95)
  })

  it('should keep every tab when splits are nested', () => {
    const store = threeTabs()
    store.split({ paneId: 'p1', edge: 'right', tabId: 't3' })
    store.open({ title: 'D', paneId: 'p2' })
    store.split({ paneId: 'p2', edge: 'bottom', tabId: 't4' })
    expect(store.getSnapshot().root).toEqual({
      type: 'split',
      id: 's1',
      dir: 'row',
      ratio: 0.5,
      a: pane('p1', ['t1', 't2'], 't2'),
      b: {
        type: 'split',
        id: 's2',
        dir: 'col',
        ratio: 0.5,
        a: pane('p2', ['t3'], 't3'),
        b: pane('p3', ['t4'], 't4'),
      },
    })
    expect(store.getSnapshot().order).toEqual(['t1', 't2', 't3', 't4'])
    expect(Object.keys(store.getSnapshot().tabs)).toHaveLength(4)
  })

  it('should move a tab from another pane when the tab is not in the split pane', () => {
    const store = threeTabs()
    store.split({ paneId: 'p1', edge: 'right', tabId: 't3' })
    store.open({ title: 'D', paneId: 'p2' })
    expect(store.split({ paneId: 'p1', edge: 'right', tabId: 't4' })).toBe('p3')
    expect(store.getPane('p2')?.tabs).toEqual(['t3'])
    expect(store.getPane('p3')?.tabs).toEqual(['t4'])
  })

  it('should return null when the pane does not exist', () => {
    const store = threeTabs()
    expect(store.split({ paneId: 'nope', edge: 'right', tabId: 't1' })).toBeNull()
  })

  it('should return null when the edge is invalid', () => {
    const store = threeTabs()
    expect(store.split({ paneId: 'p1', edge: 'middle' as unknown as 'left', tabId: 't1' })).toBeNull()
  })

  it('should return null when no tabId is given', () => {
    const store = threeTabs()
    const before = store.getSnapshot()
    expect(store.split({ paneId: 'p1', edge: 'right' } as unknown as SplitInput)).toBeNull()
    expect(store.getSnapshot()).toEqual(before)
  })

  it('should return null when the tab does not exist', () => {
    const store = threeTabs()
    expect(store.split({ paneId: 'p1', edge: 'right', tabId: 'nope' })).toBeNull()
  })

  it('should return null when the tab is the only tab of its pane', () => {
    const store = threeTabs()
    store.split({ paneId: 'p1', edge: 'right', tabId: 't3' })
    expect(store.split({ paneId: 'p2', edge: 'right', tabId: 't3' })).toBeNull()
  })

  it('should return null when the ratio is not a finite number', () => {
    const store = threeTabs()
    expect(store.split({ paneId: 'p1', edge: 'right', tabId: 't1', ratio: Number.NaN })).toBeNull()
  })
})

describe('TabsStore · closePane', () => {
  it('should remove the pane and its tabs when another pane exists', () => {
    const store = threeTabs()
    store.split({ paneId: 'p1', edge: 'right', tabId: 't3' })
    expect(store.closePane('p2')).toBe(true)
    expect(store.getSnapshot().root).toEqual(pane('p1', ['t1', 't2'], 't2'))
    expect(store.getTab('t3')).toBeUndefined()
    expect(store.getSnapshot().activePaneId).toBe('p1')
  })

  it('should collapse the parent split when a nested pane is closed', () => {
    const store = threeTabs()
    store.split({ paneId: 'p1', edge: 'right', tabId: 't3' })
    store.open({ title: 'D', paneId: 'p2' })
    store.split({ paneId: 'p2', edge: 'bottom', tabId: 't4' })
    expect(store.closePane('p2')).toBe(true)
    expect(store.getSnapshot().root).toEqual({
      type: 'split',
      id: 's1',
      dir: 'row',
      ratio: 0.5,
      a: pane('p1', ['t1', 't2'], 't2'),
      b: pane('p3', ['t4'], 't4'),
    })
  })

  it('should keep the last pane as an empty pane when it is the only pane', () => {
    const store = new TabsStore({ tabs: [{ title: 'A' }] })
    expect(store.closePane('p1')).toBe(true)
    expect(store.getSnapshot().root).toEqual(pane('p1', [], null))
    expect(store.getSnapshot().activePaneId).toBe('p1')
    expect(store.getSnapshot().order).toEqual([])
  })

  it('should close pinned tabs too when a pane is closed', () => {
    const store = new TabsStore({ tabs: [{ title: 'P', pinned: true }, { title: 'A' }] })
    expect(store.closePane('p1')).toBe(true)
    expect(store.getSnapshot().tabs).toEqual({})
  })

  it('should return false when the pane does not exist', () => {
    const store = threeTabs()
    expect(store.closePane('nope')).toBe(false)
  })

  it('should do nothing when the only pane is already empty', () => {
    const store = new TabsStore()
    const before = store.getSnapshot()
    expect(store.closePane('p1')).toBe(true)
    expect(store.getSnapshot()).toEqual(before)
  })
})

describe('TabsStore · move', () => {
  it('should reorder inside a pane when only an index is given', () => {
    const store = threeTabs()
    expect(store.move({ tabId: 't1', index: 2 })).toBe(true)
    expect(store.getSnapshot().order).toEqual(['t2', 't3', 't1'])
  })

  it('should append to the end when no index is given', () => {
    const store = threeTabs()
    expect(store.move({ tabId: 't1' })).toBe(true)
    expect(store.getSnapshot().order).toEqual(['t2', 't3', 't1'])
  })

  it('should move the tab into another pane when paneId is given', () => {
    const store = threeTabs()
    store.split({ paneId: 'p1', edge: 'right', tabId: 't3' })
    expect(store.move({ tabId: 't1', paneId: 'p2' })).toBe(true)
    expect(store.getPane('p1')?.tabs).toEqual(['t2'])
    expect(store.getPane('p2')?.tabs).toEqual(['t3', 't1'])
    expect(store.locate('t1')).toEqual({ paneId: 'p2', index: 1 })
  })

  it('should insert at the given index of the target pane when both paneId and index are given', () => {
    const store = threeTabs()
    store.split({ paneId: 'p1', edge: 'right', tabId: 't3' })
    store.move({ tabId: 't1', paneId: 'p2', index: 0 })
    expect(store.getPane('p2')?.tabs).toEqual(['t1', 't3'])
  })

  it('should keep the source pane active tab valid when the active tab is moved out', () => {
    const store = threeTabs()
    store.split({ paneId: 'p1', edge: 'right', tabId: 't3' })
    store.activate('t2')
    store.move({ tabId: 't2', paneId: 'p2' })
    expect(store.getPane('p1')?.tabs).toEqual(['t1'])
    expect(store.getPane('p1')?.activeId).toBe('t1')
  })

  it('should remove the source pane when its last tab is moved away', () => {
    const store = threeTabs()
    store.split({ paneId: 'p1', edge: 'right', tabId: 't3' })
    store.move({ tabId: 't3', paneId: 'p1' })
    expect(store.getPane('p2')).toBeUndefined()
    expect(store.getSnapshot().root).toEqual(pane('p1', ['t1', 't2', 't3'], 't2'))
  })

  it('should not change anything when the tab is already at the target position', () => {
    const store = threeTabs()
    const before = store.getSnapshot()
    expect(store.move({ tabId: 't1', index: 0 })).toBe(true)
    expect(store.move({ tabId: 't3' })).toBe(true)
    expect(store.getSnapshot()).toEqual(before)
  })

  it('should keep a pinned tab inside the pinned region when a large index is given', () => {
    const store = new TabsStore({ tabs: [{ title: 'P', pinned: true }, { title: 'A' }, { title: 'B' }] })
    expect(store.move({ tabId: 't1', index: 2 })).toBe(true)
    expect(store.getSnapshot().order).toEqual(['t1', 't2', 't3'])
  })

  it('should keep a normal tab after the pinned region when index 0 is given', () => {
    const store = new TabsStore({ tabs: [{ title: 'P', pinned: true }, { title: 'A' }, { title: 'B' }] })
    expect(store.move({ tabId: 't3', index: 0 })).toBe(true)
    expect(store.getSnapshot().order).toEqual(['t1', 't3', 't2'])
  })

  it('should return false when the tab does not exist', () => {
    const store = threeTabs()
    expect(store.move({ tabId: 'nope' })).toBe(false)
  })

  it('should return false when the target pane does not exist', () => {
    const store = threeTabs()
    expect(store.move({ tabId: 't1', paneId: 'nope' })).toBe(false)
  })

  it('should return false when the index is not a finite number', () => {
    const store = threeTabs()
    expect(store.move({ tabId: 't1', index: Number.NaN })).toBe(false)
    expect(store.move({ tabId: 't1', index: 'x' as unknown as number })).toBe(false)
  })

  it('should return false when the input is not an object', () => {
    const store = threeTabs()
    expect(store.move({} as unknown as { tabId: string })).toBe(false)
  })
})

describe('TabsStore · setRatio', () => {
  const storeWithSplit = (): TabsStore => {
    const store = threeTabs()
    store.split({ paneId: 'p1', edge: 'right', tabId: 't3' })
    return store
  }

  it('should update the ratio and return true when the split exists', () => {
    const store = storeWithSplit()
    expect(store.setRatio('s1', 0.7)).toBe(true)
    expect((store.getSnapshot().root as SplitNode).ratio).toBe(0.7)
  })

  it('should clamp the ratio when it is out of range', () => {
    const store = storeWithSplit()
    store.setRatio('s1', 5)
    expect((store.getSnapshot().root as SplitNode).ratio).toBe(0.95)
    store.setRatio('s1', -1)
    expect((store.getSnapshot().root as SplitNode).ratio).toBe(0.05)
  })

  it('should return true without changing anything when the ratio is already the same', () => {
    const store = storeWithSplit()
    const before = store.getSnapshot()
    expect(store.setRatio('s1', 0.5)).toBe(true)
    expect(store.getSnapshot()).toEqual(before)
  })

  it('should return false when the split does not exist', () => {
    const store = storeWithSplit()
    expect(store.setRatio('nope', 0.5)).toBe(false)
    expect(store.setRatio('p1', 0.5)).toBe(false)
  })

  it('should return false when the ratio is not a finite number', () => {
    const store = storeWithSplit()
    expect(store.setRatio('s1', Number.NaN)).toBe(false)
    expect(store.setRatio('s1', 'x' as unknown as number)).toBe(false)
  })
})

describe('TabsStore · 顺序与固定标签', () => {
  it('should keep pinned tabs first after every kind of write', () => {
    const store = threeTabs()
    store.update('t3', { pinned: true })
    expect(store.getSnapshot().order).toEqual(['t3', 't1', 't2'])
    store.open({ title: 'D' })
    expect(store.getSnapshot().order).toEqual(['t3', 't1', 't2', 't4'])
    store.update('t1', { pinned: true })
    expect(store.getSnapshot().order).toEqual(['t3', 't1', 't2', 't4'])
    store.move({ tabId: 't2', index: 0 })
    expect(store.getSnapshot().order).toEqual(['t3', 't1', 't2', 't4'])
  })

  it('should expose the depth first tab order when splits are nested', () => {
    const store = threeTabs()
    store.split({ paneId: 'p1', edge: 'right', tabId: 't3' })
    store.open({ title: 'D', paneId: 'p2' })
    store.split({ paneId: 'p2', edge: 'bottom', tabId: 't4' })
    store.open({ title: 'E', paneId: 'p3' })
    expect(store.getSnapshot().order).toEqual(['t1', 't2', 't3', 't4', 't5'])
  })

  it('should not lose tabs when a pane is closed and reopened by opening a tab', () => {
    const store = threeTabs()
    store.split({ paneId: 'p1', edge: 'right', tabId: 't3' })
    store.closePane('p2')
    store.open({ title: 'D' })
    const snap = store.getSnapshot()
    expect(snap.order).toEqual(['t1', 't2', 't4'])
    expect((snap.root as TabsNode).type).toBe('pane')
  })
})
