import { describe, expect, it } from 'vitest'
import {
  clampRatio,
  cloneNode,
  cloneTab,
  collectPanes,
  collectTabIds,
  deepClone,
  findOrphanTabs,
  findPane,
  findPaneOfTab,
  findSplit,
  isPane,
  isSplit,
  locateTab,
  normalizeTree,
  replaceNode,
} from '../../src/core/tree'
import type { PaneNode, SplitDir, SplitNode, TabId, TabState, TabsNode } from '../../src/types'

const pane = (id: string, tabs: TabId[], activeId: TabId | null = tabs[0] ?? null): PaneNode => ({
  type: 'pane',
  id,
  tabs,
  activeId,
})

const split = (id: string, dir: SplitDir, ratio: number, a: TabsNode, b: TabsNode): SplitNode => ({
  type: 'split',
  id,
  dir,
  ratio,
  a,
  b,
})

type TabEntry = [TabId] | [TabId, Partial<TabState>]

const tabsOf = (...entries: TabEntry[]): Record<TabId, TabState> => {
  const out: Record<TabId, TabState> = {}
  for (const [id, extra] of entries) out[id] = { id, title: id, ...(extra ?? {}) }
  return out
}

describe('节点判定与工具', () => {
  it('should tell panes and splits apart when isPane / isSplit are called', () => {
    expect(isPane(pane('p1', []))).toBe(true)
    expect(isSplit(pane('p1', []))).toBe(false)
    expect(isSplit(split('s1', 'row', 0.5, pane('p1', []), pane('p2', [])))).toBe(true)
    expect(isPane(split('s1', 'row', 0.5, pane('p1', []), pane('p2', [])))).toBe(false)
  })

  it('should clamp the ratio into 0.05 ~ 0.95 when clampRatio is called', () => {
    expect(clampRatio(0.5)).toBe(0.5)
    expect(clampRatio(0)).toBe(0.05)
    expect(clampRatio(1)).toBe(0.95)
    expect(clampRatio(-3)).toBe(0.05)
    expect(clampRatio(7)).toBe(0.95)
  })

  it('should fall back to 0.5 when the ratio is not a finite number', () => {
    expect(clampRatio(Number.NaN)).toBe(0.5)
    expect(clampRatio(Number.POSITIVE_INFINITY)).toBe(0.5)
  })
})

describe('树遍历', () => {
  const tree = split(
    's1',
    'row',
    0.4,
    pane('p1', ['t1', 't2'], 't2'),
    split('s2', 'col', 0.6, pane('p2', ['t3']), pane('p3', ['t4', 't5'], 't5')),
  )

  it('should collect panes depth first when collectPanes is called', () => {
    expect(collectPanes(tree).map(p => p.id)).toEqual(['p1', 'p2', 'p3'])
  })

  it('should collect tab ids depth first when collectTabIds is called', () => {
    expect(collectTabIds(tree)).toEqual(['t1', 't2', 't3', 't4', 't5'])
  })

  it('should find a pane by id when findPane is called', () => {
    expect(findPane(tree, 'p3')?.tabs).toEqual(['t4', 't5'])
    expect(findPane(tree, 'nope')).toBeUndefined()
  })

  it('should find a split by id when findSplit is called', () => {
    expect(findSplit(tree, 's2')?.dir).toBe('col')
    expect(findSplit(tree, 'p1')).toBeUndefined()
    expect(findSplit(tree, 'nope')).toBeUndefined()
  })

  it('should find the pane holding a tab when findPaneOfTab is called', () => {
    expect(findPaneOfTab(tree, 't4')?.id).toBe('p3')
    expect(findPaneOfTab(tree, 'nope')).toBeUndefined()
  })

  it('should return the location of a tab when locateTab is called', () => {
    expect(locateTab(tree, 't5')).toEqual({ paneId: 'p3', index: 1 })
    expect(locateTab(tree, 't1')).toEqual({ paneId: 'p1', index: 0 })
    expect(locateTab(tree, 'nope')).toBeUndefined()
  })
})

describe('replaceNode', () => {
  const tree = split('s1', 'row', 0.5, pane('p1', ['t1']), pane('p2', ['t2']))

  it('should replace the target node when a node id is found', () => {
    const result = replaceNode(tree, 'p2', pane('p9', ['t9']))
    expect(result.found).toBe(true)
    expect(collectPanes(result.root as TabsNode).map(p => p.id)).toEqual(['p1', 'p9'])
  })

  it('should replace the root itself when the root id is targeted', () => {
    const result = replaceNode(tree, 's1', pane('p9', ['t9']))
    expect(result.found).toBe(true)
    expect(result.root).toEqual(pane('p9', ['t9']))
  })

  it('should collapse the parent split when a child is removed', () => {
    const result = replaceNode(tree, 'p2', null)
    expect(result.found).toBe(true)
    expect(result.root).toEqual(pane('p1', ['t1']))
  })

  it('should keep the sibling when a nested child is removed', () => {
    const nested = split(
      's1',
      'row',
      0.5,
      pane('p1', ['t1']),
      split('s2', 'col', 0.5, pane('p2', ['t2']), pane('p3', ['t3'])),
    )
    const result = replaceNode(nested, 'p2', null)
    expect(result.found).toBe(true)
    expect(result.root).toEqual(split('s1', 'row', 0.5, pane('p1', ['t1']), pane('p3', ['t3'])))
  })

  it('should report not found when the id does not exist', () => {
    const result = replaceNode(tree, 'nope', null)
    expect(result.found).toBe(false)
    expect(result.root).toBe(tree)
  })

  it('should return a null root when the root itself is removed', () => {
    const result = replaceNode(pane('p1', ['t1']), 'p1', null)
    expect(result.found).toBe(true)
    expect(result.root).toBeNull()
  })
})

describe('normalizeTree', () => {
  it('should drop tab ids that are missing from the tabs record', () => {
    const result = normalizeTree(pane('p1', ['t1', 'ghost'], 't1'), tabsOf(['t1']))
    expect(result.root).toEqual(pane('p1', ['t1'], 't1'))
    expect(result.removedPanes).toEqual([])
  })

  it('should keep only the first occurrence when a tab appears in two panes', () => {
    const tree = split('s1', 'row', 0.5, pane('p1', ['t1'], 't1'), pane('p2', ['t1', 't2'], 't2'))
    const result = normalizeTree(tree, tabsOf(['t1'], ['t2']))
    expect(collectTabIds(result.root as TabsNode)).toEqual(['t1', 't2'])
  })

  it('should keep only the first occurrence when a tab is duplicated inside one pane', () => {
    const result = normalizeTree(pane('p1', ['t1', 't1'], 't1'), tabsOf(['t1']))
    expect(result.root).toEqual(pane('p1', ['t1'], 't1'))
  })

  it('should fall back to the last tab when activeId is not in the pane', () => {
    const result = normalizeTree(pane('p1', ['t1', 't2'], 'ghost'), tabsOf(['t1'], ['t2']))
    expect((result.root as PaneNode).activeId).toBe('t2')
  })

  it('should keep a null activeId when the pane declares none', () => {
    const result = normalizeTree(pane('p1', ['t1', 't2'], null), tabsOf(['t1'], ['t2']))
    expect((result.root as PaneNode).activeId).toBeNull()
  })

  it('should move pinned tabs to the front while keeping relative order', () => {
    const tabs = tabsOf(['t1'], ['t2', { pinned: true }], ['t3'], ['t4', { pinned: true }])
    const result = normalizeTree(pane('p1', ['t1', 't2', 't3', 't4'], 't1'), tabs)
    expect((result.root as PaneNode).tabs).toEqual(['t2', 't4', 't1', 't3'])
  })

  it('should drop empty panes and collapse the parent split', () => {
    const tree = split('s1', 'row', 0.5, pane('p1', ['t1'], 't1'), pane('p2', [], null))
    const result = normalizeTree(tree, tabsOf(['t1']))
    expect(result.root).toEqual(pane('p1', ['t1'], 't1'))
    expect(result.removedPanes).toEqual(['p2'])
  })

  it('should drop a pane whose tabs were all invalid', () => {
    const tree = split('s1', 'row', 0.5, pane('p1', ['t1'], 't1'), pane('p2', ['ghost'], 'ghost'))
    const result = normalizeTree(tree, tabsOf(['t1']))
    expect(result.removedPanes).toEqual(['p2'])
    expect(result.root).toEqual(pane('p1', ['t1'], 't1'))
  })

  it('should keep one empty pane when every pane ends up empty', () => {
    const tree = split('s1', 'row', 0.5, pane('p1', [], null), pane('p2', [], null))
    const result = normalizeTree(tree, {}, 'p2')
    expect(result.root).toEqual(pane('p2', [], null))
    expect(result.removedPanes).toEqual(['p1'])
  })

  it('should keep the first pane when every pane is empty and no keeper is given', () => {
    const tree = split('s1', 'row', 0.5, pane('p1', [], null), pane('p2', [], null))
    const result = normalizeTree(tree, {})
    expect(result.root).toEqual(pane('p1', [], null))
  })

  it('should drop an empty keeper pane when another pane still has tabs', () => {
    const tree = split('s1', 'row', 0.5, pane('p1', ['t1'], 't1'), pane('p2', [], null))
    const result = normalizeTree(tree, tabsOf(['t1']), 'p2')
    expect(result.removedPanes).toEqual(['p2'])
    expect(result.root).toEqual(pane('p1', ['t1'], 't1'))
  })

  it('should clamp the ratio of every surviving split', () => {
    const tree = split('s1', 'row', 3, pane('p1', ['t1'], 't1'), pane('p2', ['t2'], 't2'))
    const result = normalizeTree(tree, tabsOf(['t1'], ['t2']))
    expect((result.root as SplitNode).ratio).toBe(0.95)
  })

  it('should keep the tree equivalent when nothing needs fixing', () => {
    const tree = split('s1', 'row', 0.5, pane('p1', ['t1'], 't1'), pane('p2', ['t2'], 't2'))
    const result = normalizeTree(tree, tabsOf(['t1'], ['t2']))
    expect(result.root).toEqual(tree)
    expect(result.removedPanes).toEqual([])
  })

  it('should not mutate the input tree when normalizing', () => {
    const tree = split('s1', 'row', 0.5, pane('p1', ['t1', 'ghost'], 'ghost'), pane('p2', [], null))
    const before = JSON.stringify(tree)
    normalizeTree(tree, tabsOf(['t1']))
    expect(JSON.stringify(tree)).toBe(before)
  })
})

describe('findOrphanTabs', () => {
  it('should return tab ids that are not reachable from the tree', () => {
    expect(findOrphanTabs(pane('p1', ['t1'], 't1'), tabsOf(['t1'], ['t2']))).toEqual(['t2'])
  })

  it('should return an empty list when every tab is in the tree', () => {
    expect(findOrphanTabs(pane('p1', ['t1'], 't1'), tabsOf(['t1']))).toEqual([])
  })
})

describe('克隆工具', () => {
  it('should deep copy a node when cloneNode is called', () => {
    const tree = pane('p1', ['t1'], 't1')
    const copy = cloneNode(tree)
    expect(copy).toEqual(tree)
    expect(copy).not.toBe(tree)
    ;(copy as PaneNode).tabs.push('t2')
    expect(tree.tabs).toEqual(['t1'])
  })

  it('should deep copy a split tree when cloneNode is called', () => {
    const tree = split('s1', 'row', 0.5, pane('p1', ['t1'], 't1'), pane('p2', ['t2'], 't2'))
    const copy = cloneNode(tree)
    expect(copy).toEqual(tree)
    expect((copy as SplitNode).a).not.toBe(tree.a)
  })

  it('should deep copy badge and meta when cloneTab is called', () => {
    const tab: TabState = {
      id: 't1',
      title: 'A',
      badge: { type: 'count', n: 2 },
      meta: { nested: { deep: [1, 2] } },
    }
    const copy = cloneTab(tab)
    expect(copy).toEqual(tab)
    expect(copy.badge).not.toBe(tab.badge)
    expect(copy.meta).not.toBe(tab.meta)
    ;(copy.meta as { nested: { deep: number[] } }).nested.deep.push(3)
    expect((tab.meta as { nested: { deep: number[] } }).nested.deep).toEqual([1, 2])
  })

  it('should copy primitives as is when deepClone is called', () => {
    expect(deepClone(1)).toBe(1)
    expect(deepClone('x')).toBe('x')
    expect(deepClone(null)).toBeNull()
    expect(deepClone(undefined)).toBeUndefined()
  })

  it('should copy arrays deeply when deepClone is called', () => {
    const src = [{ a: 1 }, [2]]
    const copy = deepClone(src)
    expect(copy).toEqual(src)
    expect(copy[0]).not.toBe(src[0])
  })
})
