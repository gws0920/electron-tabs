import { describe, expect, it } from 'vitest'
import { TabsStore, isTabClosable, isTabUserClosable } from '../../src/core/store'
import type { SplitInput, TabsSnapshot } from '../../src/types'

/** 校验树不变量（types.ts 注释里的四条） */
const assertInvariants = (s: TabsSnapshot): void => {
  const seen = new Set<string>()
  const panes: Array<{ id: string; tabs: string[]; activeId: string | null }> = []
  const walk = (node: TabsSnapshot['root']): void => {
    if (node.type === 'pane') {
      panes.push(node)
      for (const id of node.tabs) {
        expect(seen.has(id)).toBe(false)
        seen.add(id)
        expect(s.tabs[id]).toBeDefined()
      }
      if (node.activeId !== null) expect(node.tabs).toContain(node.activeId)
      const firstUnpinned = node.tabs.findIndex(id => s.tabs[id].pinned !== true)
      if (firstUnpinned >= 0) {
        for (const id of node.tabs.slice(firstUnpinned)) expect(s.tabs[id].pinned).not.toBe(true)
      }
      return
    }
    expect(node.ratio).toBeGreaterThanOrEqual(0.05)
    expect(node.ratio).toBeLessThanOrEqual(0.95)
    walk(node.a)
    walk(node.b)
  }
  walk(s.root)
  expect(panes.length).toBeGreaterThan(0)
  // 只允许「全部标签都被关掉」时留下一个空面板
  const emptyPanes = panes.filter(p => p.tabs.length === 0)
  if (emptyPanes.length > 0) {
    expect(emptyPanes).toHaveLength(1)
    expect(panes).toHaveLength(1)
  }
  expect(Object.keys(s.tabs).sort()).toEqual([...seen].sort())
  expect(s.order).toEqual(panes.flatMap(p => p.tabs))
  if (s.activePaneId !== null) expect(panes.some(p => p.id === s.activePaneId)).toBe(true)
}

describe('TabsStore · 初始状态', () => {
  it('should start with one empty pane when no options are given', () => {
    const store = new TabsStore()
    expect(store.getSnapshot()).toEqual({
      rev: 0,
      layout: 'top',
      tabs: {},
      root: { type: 'pane', id: 'p1', tabs: [], activeId: null },
      activePaneId: 'p1',
      order: [],
    })
  })

  it('should honour the layout option when it is given', () => {
    expect(new TabsStore({ layout: 'side' }).getSnapshot().layout).toBe('side')
  })

  it('should fall back to top when the layout option is invalid', () => {
    expect(new TabsStore({ layout: 'weird' as unknown as 'top' }).getSnapshot().layout).toBe('top')
  })

  it('should open the initial tabs when the tabs option is given', () => {
    const store = new TabsStore({ tabs: [{ title: 'A', url: '/a' }, { title: 'B', url: '/b' }] })
    const snap = store.getSnapshot()
    expect(snap.order).toEqual(['t1', 't2'])
    expect(snap.root).toEqual({ type: 'pane', id: 'p1', tabs: ['t1', 't2'], activeId: 't2' })
    expect(snap.rev).toBe(0)
  })

  it('should use the id prefixes when idPrefix is given', () => {
    const store = new TabsStore({ idPrefix: { tab: 'T', pane: 'P', split: 'S' } })
    expect(store.open({ title: 'A' })).toBe('T1')
    expect(store.getSnapshot().activePaneId).toBe('P1')
  })

  it('should not throw when the options are not an object', () => {
    expect(() => new TabsStore(null as unknown as undefined)).not.toThrow()
    expect(new TabsStore(null as unknown as undefined).getSnapshot().order).toEqual([])
  })
})

describe('TabsStore · open', () => {
  it('should return the new tab id when a tab is opened', () => {
    const store = new TabsStore()
    expect(store.open({ title: 'A', url: '/a', icon: '📄', meta: { k: 1 } })).toBe('t1')
    expect(store.getTab('t1')).toEqual({ id: 't1', title: 'A', url: '/a', icon: '📄', meta: { k: 1 } })
  })

  it('should append the tab and activate it when no index is given', () => {
    const store = new TabsStore()
    store.open({ title: 'A' })
    store.open({ title: 'B' })
    expect(store.getSnapshot().root).toEqual({ type: 'pane', id: 'p1', tabs: ['t1', 't2'], activeId: 't2' })
  })

  it('should keep the previous active tab when activate is false', () => {
    const store = new TabsStore()
    store.open({ title: 'A' })
    store.open({ title: 'B', activate: false })
    expect(store.locate('t2')).toEqual({ paneId: 'p1', index: 1 })
    expect(store.getPane('p1')?.activeId).toBe('t1')
  })

  it('should insert at the given index when index is given', () => {
    const store = new TabsStore()
    store.open({ title: 'A' })
    store.open({ title: 'B' })
    store.open({ title: 'C', index: 0 })
    expect(store.getSnapshot().order).toEqual(['t3', 't1', 't2'])
  })

  it('should clamp a negative index to the start of the region when index is out of range', () => {
    const store = new TabsStore()
    store.open({ title: 'A' })
    store.open({ title: 'B', index: -5 })
    expect(store.getSnapshot().order).toEqual(['t2', 't1'])
  })

  it('should clamp an index beyond the end when index is too large', () => {
    const store = new TabsStore()
    store.open({ title: 'A' })
    store.open({ title: 'B', index: 99 })
    expect(store.getSnapshot().order).toEqual(['t1', 't2'])
  })

  it('should keep pinned tabs in front when a normal tab is opened at index 0', () => {
    const store = new TabsStore()
    store.open({ title: 'P', pinned: true })
    store.open({ title: 'A' })
    store.open({ title: 'B', index: 0 })
    expect(store.getSnapshot().order).toEqual(['t1', 't3', 't2'])
  })

  it('should insert a pinned tab inside the pinned region when an index is given', () => {
    const store = new TabsStore()
    store.open({ title: 'P1', pinned: true })
    store.open({ title: 'A' })
    store.open({ title: 'P2', pinned: true, index: 0 })
    expect(store.getSnapshot().order).toEqual(['t3', 't1', 't2'])
  })

  it('should open into the given pane when paneId is given', () => {
    const store = new TabsStore({ tabs: [{ title: 'A' }, { title: 'B' }] })
    const paneId = store.split({ paneId: 'p1', edge: 'right', tabId: 't2' }) as string
    store.open({ title: 'C', paneId: 'p1' })
    expect(store.getPane('p1')?.tabs).toEqual(['t1', 't3'])
    expect(store.getPane(paneId)?.tabs).toEqual(['t2'])
  })

  it('should use the given id when input.id is provided', () => {
    const store = new TabsStore()
    expect(store.open({ id: 'custom', title: 'A' })).toBe('custom')
    expect(store.getTab('custom')?.title).toBe('A')
  })

  it('should default the title to the url when no title is given', () => {
    const store = new TabsStore()
    store.open({ url: '/a' } as unknown as { title: string })
    expect(store.getTab('t1')?.title).toBe('/a')
  })

  it('should open into the active pane when paneId is omitted', () => {
    const store = new TabsStore({ tabs: [{ title: 'A' }, { title: 'B' }] })
    const paneId = store.split({ paneId: 'p1', edge: 'right', tabId: 't2' }) as string
    expect(store.getSnapshot().activePaneId).toBe(paneId)
    store.open({ title: 'C' })
    expect(store.getPane(paneId)?.tabs).toEqual(['t2', 't3'])
  })
})

describe('TabsStore · close', () => {
  it('should remove the tab and return true when a closable tab is closed', () => {
    const store = new TabsStore({ tabs: [{ title: 'A' }, { title: 'B' }] })
    expect(store.close('t1')).toBe(true)
    expect(store.getTab('t1')).toBeUndefined()
    expect(store.getSnapshot().order).toEqual(['t2'])
  })

  it('should activate the tab that takes the place when the active tab is closed', () => {
    const store = new TabsStore({ tabs: [{ title: 'A' }, { title: 'B' }, { title: 'C' }] })
    store.activate('t2')
    store.close('t2')
    expect(store.getPane('p1')?.tabs).toEqual(['t1', 't3'])
    expect(store.getPane('p1')?.activeId).toBe('t3')
  })

  it('should activate the previous tab when the last tab is closed', () => {
    const store = new TabsStore({ tabs: [{ title: 'A' }, { title: 'B' }] })
    store.close('t2')
    expect(store.getPane('p1')?.activeId).toBe('t1')
  })

  it('should keep the active tab when another tab is closed', () => {
    const store = new TabsStore({ tabs: [{ title: 'A' }, { title: 'B' }, { title: 'C' }] })
    store.activate('t3')
    store.close('t1')
    expect(store.getPane('p1')?.activeId).toBe('t3')
  })

  it('should return false when the tab does not exist', () => {
    const store = new TabsStore()
    expect(store.close('nope')).toBe(false)
    expect(store.close(undefined as unknown as string)).toBe(false)
  })

  it('should return false when the tab is pinned', () => {
    const store = new TabsStore({ tabs: [{ title: 'P', pinned: true }] })
    expect(store.close('t1')).toBe(false)
    expect(store.getTab('t1')).toBeDefined()
  })

  it('should return false when the tab is not closable', () => {
    const store = new TabsStore({ tabs: [{ title: 'A', closable: false }] })
    expect(store.close('t1')).toBe(false)
  })

  it('should leave an empty pane when the last tab of the last pane is closed', () => {
    const store = new TabsStore({ tabs: [{ title: 'A' }] })
    store.close('t1')
    expect(store.getSnapshot().root).toEqual({ type: 'pane', id: 'p1', tabs: [], activeId: null })
    expect(store.getSnapshot().activePaneId).toBe('p1')
  })

  it('should remove the pane when its last tab is closed and another pane exists', () => {
    const store = new TabsStore({ tabs: [{ title: 'A' }, { title: 'B' }] })
    const paneId = store.split({ paneId: 'p1', edge: 'right', tabId: 't2' }) as string
    store.close('t2')
    expect(store.getPane(paneId)).toBeUndefined()
    expect(store.getSnapshot().root).toEqual({ type: 'pane', id: 'p1', tabs: ['t1'], activeId: 't1' })
    expect(store.getSnapshot().activePaneId).toBe('p1')
  })
})

describe('TabsStore · closeOthers / closeAll', () => {
  it('should close the other closable tabs of the pane when closeOthers is called', () => {
    const store = new TabsStore({ tabs: [{ title: 'A' }, { title: 'B' }, { title: 'C' }] })
    expect(store.closeOthers('t2')).toEqual(['t1', 't3'])
    expect(store.getSnapshot().order).toEqual(['t2'])
    expect(store.getPane('p1')?.activeId).toBe('t2')
  })

  it('should keep pinned and non closable tabs when closeOthers is called', () => {
    const store = new TabsStore({
      tabs: [{ title: 'P', pinned: true }, { title: 'A' }, { title: 'B', closable: false }, { title: 'C' }],
    })
    expect(store.closeOthers('t2')).toEqual(['t4'])
    expect(store.getSnapshot().order).toEqual(['t1', 't2', 't3'])
  })

  it('should return an empty list when closeOthers is called with an unknown tab', () => {
    const store = new TabsStore({ tabs: [{ title: 'A' }] })
    expect(store.closeOthers('nope')).toEqual([])
    expect(store.getSnapshot().order).toEqual(['t1'])
  })

  it('should return an empty list when there is nothing else to close', () => {
    const store = new TabsStore({ tabs: [{ title: 'A' }] })
    expect(store.closeOthers('t1')).toEqual([])
    expect(store.getSnapshot().rev).toBe(0)
  })

  it('should only touch the pane of the tab when closeOthers is called in a split layout', () => {
    const store = new TabsStore({ tabs: [{ title: 'A' }, { title: 'B' }, { title: 'C' }] })
    store.split({ paneId: 'p1', edge: 'right', tabId: 't3' })
    expect(store.closeOthers('t1')).toEqual(['t2'])
    expect(store.getSnapshot().order).toEqual(['t1', 't3'])
  })

  it('should close every closable tab of every pane when closeAll is called without a pane', () => {
    const store = new TabsStore({ tabs: [{ title: 'A' }, { title: 'B' }, { title: 'C' }] })
    store.split({ paneId: 'p1', edge: 'right', tabId: 't3' })
    expect(store.closeAll()).toEqual(['t1', 't2', 't3'])
    expect(store.getSnapshot().order).toEqual([])
    expect(store.getSnapshot().tabs).toEqual({})
  })

  it('should keep one empty pane when closeAll empties every pane', () => {
    const store = new TabsStore({ tabs: [{ title: 'A' }, { title: 'B' }] })
    store.split({ paneId: 'p1', edge: 'right', tabId: 't2' })
    store.closeAll()
    const snap = store.getSnapshot()
    expect(snap.root.type).toBe('pane')
    expect(snap.activePaneId).toBe((snap.root as { id: string }).id)
    assertInvariants(snap)
  })

  it('should only close the given pane when closeAll is called with a paneId', () => {
    const store = new TabsStore({ tabs: [{ title: 'A' }, { title: 'B' }, { title: 'C' }] })
    store.split({ paneId: 'p1', edge: 'right', tabId: 't3' })
    expect(store.closeAll('p2')).toEqual(['t3'])
    expect(store.getSnapshot().order).toEqual(['t1', 't2'])
  })

  it('should return an empty list when closeAll is called with an unknown pane', () => {
    const store = new TabsStore({ tabs: [{ title: 'A' }] })
    expect(store.closeAll('nope')).toEqual([])
    expect(store.getSnapshot().order).toEqual(['t1'])
  })

  it('should keep pinned tabs when closeAll is called', () => {
    const store = new TabsStore({ tabs: [{ title: 'P', pinned: true }, { title: 'A' }] })
    expect(store.closeAll()).toEqual(['t2'])
    expect(store.getSnapshot().order).toEqual(['t1'])
  })
})

describe('TabsStore · activate', () => {
  it('should activate the tab and return true when the tab exists', () => {
    const store = new TabsStore({ tabs: [{ title: 'A' }, { title: 'B' }] })
    expect(store.activate('t1')).toBe(true)
    expect(store.getPane('p1')?.activeId).toBe('t1')
    expect(store.getSnapshot().activePaneId).toBe('p1')
  })

  it('should focus the pane of the tab when the tab lives in another pane', () => {
    const store = new TabsStore({ tabs: [{ title: 'A' }, { title: 'B' }] })
    store.split({ paneId: 'p1', edge: 'right', tabId: 't2' })
    expect(store.getSnapshot().activePaneId).toBe('p2')
    store.activate('t1')
    expect(store.getSnapshot().activePaneId).toBe('p1')
  })

  it('should return true without changing anything when the tab is already active', () => {
    const store = new TabsStore({ tabs: [{ title: 'A' }] })
    store.activate('t1')
    const rev = store.getSnapshot().rev
    expect(store.activate('t1')).toBe(true)
    expect(store.getSnapshot().rev).toBe(rev)
  })

  it('should return false when the tab does not exist', () => {
    const store = new TabsStore()
    expect(store.activate('nope')).toBe(false)
  })
})

describe('TabsStore · update', () => {
  it('should apply the patch and return true when the tab exists', () => {
    const store = new TabsStore({ tabs: [{ title: 'A' }] })
    expect(store.update('t1', { title: 'B', loading: true })).toBe(true)
    expect(store.getTab('t1')).toEqual({ id: 't1', title: 'B', loading: true })
  })

  it('should ignore the id field when the patch tries to change it', () => {
    const store = new TabsStore({ tabs: [{ title: 'A' }] })
    expect(store.update('t1', { id: 'other', title: 'B' })).toBe(true)
    expect(store.getTab('t1')?.id).toBe('t1')
    expect(store.getTab('other')).toBeUndefined()
  })

  it('should not change the revision when the patch changes nothing', () => {
    const store = new TabsStore({ tabs: [{ title: 'A' }] })
    const rev = store.getSnapshot().rev
    expect(store.update('t1', { title: 'A' })).toBe(true)
    expect(store.update('t1', {})).toBe(true)
    expect(store.getSnapshot().rev).toBe(rev)
  })

  it('should clamp the progress into 0 ~ 1 when progress is out of range', () => {
    const store = new TabsStore({ tabs: [{ title: 'A' }] })
    store.update('t1', { progress: 2 })
    expect(store.getTab('t1')?.progress).toBe(1)
    store.update('t1', { progress: -1 })
    expect(store.getTab('t1')?.progress).toBe(0)
    store.update('t1', { progress: null })
    expect(store.getTab('t1')?.progress).toBeNull()
  })

  it('should accept a badge when the badge is valid', () => {
    const store = new TabsStore({ tabs: [{ title: 'A' }] })
    expect(store.update('t1', { badge: { type: 'count', n: 3, tone: 'danger' } })).toBe(true)
    expect(store.getTab('t1')?.badge).toEqual({ type: 'count', n: 3, tone: 'danger' })
    expect(store.update('t1', { badge: null })).toBe(true)
    expect(store.getTab('t1')?.badge).toBeNull()
  })

  it('should copy meta deeply when meta is patched', () => {
    const store = new TabsStore({ tabs: [{ title: 'A' }] })
    const meta = { nested: { n: 1 } }
    store.update('t1', { meta })
    meta.nested.n = 2
    expect(store.getTab('t1')?.meta).toEqual({ nested: { n: 1 } })
  })

  it('should move the tab to the front when it becomes pinned', () => {
    const store = new TabsStore({ tabs: [{ title: 'A' }, { title: 'B' }, { title: 'C' }] })
    store.update('t3', { pinned: true })
    expect(store.getSnapshot().order).toEqual(['t3', 't1', 't2'])
  })

  it('should return false when the tab does not exist', () => {
    const store = new TabsStore()
    expect(store.update('nope', { title: 'x' })).toBe(false)
  })

  it('should return false when the patch is not an object', () => {
    const store = new TabsStore({ tabs: [{ title: 'A' }] })
    expect(store.update('t1', null as unknown as { title: string })).toBe(false)
  })

  it('should return false and change nothing when a patch field has the wrong type', () => {
    const store = new TabsStore({ tabs: [{ title: 'A' }] })
    const before = store.getSnapshot()
    expect(store.update('t1', { title: 42 as unknown as string })).toBe(false)
    expect(store.update('t1', { pinned: 'yes' as unknown as boolean })).toBe(false)
    expect(store.update('t1', { url: 42 as unknown as string })).toBe(false)
    expect(store.update('t1', { progress: Number.NaN })).toBe(false)
    expect(store.update('t1', { badge: { type: 'nope' } as unknown as { type: 'dot' } })).toBe(false)
    expect(store.update('t1', { meta: 42 as unknown as Record<string, unknown> })).toBe(false)
    expect(store.getSnapshot()).toEqual(before)
  })

  it('should apply url, icon and closable when they are patched', () => {
    const store = new TabsStore({ tabs: [{ title: 'A', url: '/a' }] })
    expect(store.update('t1', { url: '/b', icon: 'star', closable: false })).toBe(true)
    expect(store.getTab('t1')).toEqual({
      id: 't1',
      title: 'A',
      url: '/b',
      icon: 'star',
      closable: false,
    })
  })

  it('should drop url and icon when they are patched with undefined', () => {
    const store = new TabsStore({ tabs: [{ title: 'A', url: '/a', icon: 'star' }] })
    expect(store.update('t1', { url: undefined, icon: undefined })).toBe(true)
    expect(store.getTab('t1')).toEqual({ id: 't1', title: 'A' })
  })
})

describe('TabsStore · canClose', () => {
  it('should return true when the tab is a normal closable tab', () => {
    const store = new TabsStore({ tabs: [{ title: 'A' }] })
    expect(store.canClose('t1')).toBe(true)
  })

  it('should return false when the tab is pinned', () => {
    const store = new TabsStore({ tabs: [{ title: 'A', pinned: true }] })
    expect(store.canClose('t1')).toBe(false)
  })

  it('should return false when closable is false', () => {
    const store = new TabsStore({ tabs: [{ title: 'A', closable: false }] })
    expect(store.canClose('t1')).toBe(false)
  })

  it('should return false when the tab does not exist or the id is not a string', () => {
    const store = new TabsStore({ tabs: [{ title: 'A' }] })
    expect(store.canClose('nope')).toBe(false)
    expect(store.canClose(null as unknown as string)).toBe(false)
  })

  it('should agree with isTabClosable for every tab shape', () => {
    expect(isTabClosable(null)).toBe(false)
    expect(isTabClosable(undefined)).toBe(false)
    expect(isTabClosable({})).toBe(true)
    expect(isTabClosable({ pinned: true })).toBe(false)
    expect(isTabClosable({ closable: false })).toBe(false)
    expect(isTabClosable({ pinned: true, closable: true })).toBe(false)
  })
})

describe('TabsStore · 读取接口', () => {
  it('should return a copy of the tab when getTab is called', () => {
    const store = new TabsStore({ tabs: [{ title: 'A', meta: { k: 1 } }] })
    const tab = store.getTab('t1')
    expect(tab).toEqual({ id: 't1', title: 'A', meta: { k: 1 } })
    if (tab) tab.title = 'MUTATED'
    expect(store.getTab('t1')?.title).toBe('A')
  })

  it('should return undefined when getTab is called with an unknown id', () => {
    const store = new TabsStore()
    expect(store.getTab('nope')).toBeUndefined()
    expect(store.getTab(undefined as unknown as string)).toBeUndefined()
  })

  it('should return a copy of the pane when getPane is called', () => {
    const store = new TabsStore({ tabs: [{ title: 'A' }] })
    const pane = store.getPane('p1')
    expect(pane).toEqual({ type: 'pane', id: 'p1', tabs: ['t1'], activeId: 't1' })
    pane?.tabs.push('t9')
    expect(store.getPane('p1')?.tabs).toEqual(['t1'])
  })

  it('should return undefined when getPane is called with an unknown id', () => {
    const store = new TabsStore()
    expect(store.getPane('nope')).toBeUndefined()
  })

  it('should return the location when locate is called with a known tab', () => {
    const store = new TabsStore({ tabs: [{ title: 'A' }, { title: 'B' }] })
    expect(store.locate('t2')).toEqual({ paneId: 'p1', index: 1 })
  })

  it('should return undefined when locate is called with an unknown tab', () => {
    const store = new TabsStore()
    expect(store.locate('nope')).toBeUndefined()
  })
})

describe('TabsStore · 快照不可变性', () => {
  it('should return a new object on every call when getSnapshot is called twice', () => {
    const store = new TabsStore({ tabs: [{ title: 'A' }] })
    const a = store.getSnapshot()
    const b = store.getSnapshot()
    expect(a).not.toBe(b)
    expect(a.tabs).not.toBe(b.tabs)
    expect(a.root).not.toBe(b.root)
    expect(a.order).not.toBe(b.order)
    expect(a).toEqual(b)
  })

  it('should not be affected by mutations of a returned snapshot', () => {
    const store = new TabsStore({ tabs: [{ title: 'A', meta: { k: 1 } }] })
    const snap = store.getSnapshot()
    snap.tabs.t1.title = 'MUTATED'
    snap.tabs.t9 = { id: 't9', title: 'x' }
    snap.order.push('t9')
    ;(snap.root as { tabs: string[] }).tabs.push('t9')
    expect(store.getTab('t1')?.title).toBe('A')
    expect(store.getTab('t9')).toBeUndefined()
    expect(store.getSnapshot().order).toEqual(['t1'])
    expect(store.getPane('p1')?.tabs).toEqual(['t1'])
  })

  it('should not be affected by mutations of the input passed to open', () => {
    const store = new TabsStore()
    const meta = { nested: { n: 1 } }
    const badge = { type: 'dot' as const }
    store.open({ title: 'A', meta, badge })
    meta.nested.n = 2
    badge.type = 'count' as unknown as 'dot'
    expect(store.getTab('t1')?.meta).toEqual({ nested: { n: 1 } })
    expect(store.getTab('t1')?.badge).toEqual({ type: 'dot' })
  })

  it('should return a JSON serializable snapshot when toJSON is called', () => {
    const store = new TabsStore({ tabs: [{ title: 'A', url: '/a' }] })
    const json = store.toJSON()
    expect(JSON.parse(JSON.stringify(json))).toEqual(json)
    expect(json).not.toBe(store.getSnapshot())
  })

  it('should keep the snapshot revision untouched when nothing happens', () => {
    const store = new TabsStore({ tabs: [{ title: 'A' }] })
    expect(store.getSnapshot().rev).toBe(0)
    store.getSnapshot()
    expect(store.getSnapshot().rev).toBe(0)
  })
})

describe('TabsStore · 非法输入', () => {
  it('should return an empty id and change nothing when open gets an invalid input', () => {
    const store = new TabsStore()
    const before = store.getSnapshot()
    expect(store.open(null as unknown as { title: string })).toBe('')
    expect(store.open(undefined as unknown as { title: string })).toBe('')
    expect(store.open('x' as unknown as { title: string })).toBe('')
    expect(store.open({ title: 42 as unknown as string })).toBe('')
    expect(store.open({ title: 'A', url: 42 as unknown as string })).toBe('')
    expect(store.open({ title: 'A', icon: 42 as unknown as string })).toBe('')
    expect(store.open({ title: 'A', pinned: 'yes' as unknown as boolean })).toBe('')
    expect(store.open({ title: 'A', loading: 'yes' as unknown as boolean })).toBe('')
    expect(store.open({ title: 'A', closable: 'yes' as unknown as boolean })).toBe('')
    expect(store.open({ title: 'A', progress: Number.NaN })).toBe('')
    expect(store.open({ title: 'A', badge: { type: 'nope' } as unknown as { type: 'dot' } })).toBe('')
    expect(store.open({ title: 'A', meta: 42 as unknown as Record<string, unknown> })).toBe('')
    expect(store.open({ title: 'A', activate: 'yes' as unknown as boolean })).toBe('')
    expect(store.open({ title: 'A', dedupe: 'yes' as unknown as boolean })).toBe('')
    expect(store.open({ title: 'A', index: Number.NaN })).toBe('')
    expect(store.open({ title: 'A', id: '' })).toBe('')
    expect(store.open({ title: 'A', id: 42 as unknown as string })).toBe('')
    expect(store.open({ title: 'A', paneId: 'nope' })).toBe('')
    expect(store.getSnapshot()).toEqual(before)
  })

  it('should refuse to reuse an existing id when open gets a duplicate id', () => {
    const store = new TabsStore({ tabs: [{ title: 'A' }] })
    expect(store.open({ id: 't1', title: 'B' })).toBe('')
    expect(store.getSnapshot().order).toEqual(['t1'])
  })

  it('should never throw when commands get garbage input', () => {
    const store = new TabsStore({ tabs: [{ title: 'A' }] })
    expect(() => store.close(null as unknown as string)).not.toThrow()
    expect(() => store.activate(null as unknown as string)).not.toThrow()
    expect(() => store.update(null as unknown as string, {})).not.toThrow()
    expect(() => store.move(null as unknown as { tabId: string })).not.toThrow()
    expect(() => store.split(null as unknown as SplitInput)).not.toThrow()
    expect(() => store.closePane(null as unknown as string)).not.toThrow()
    expect(() => store.setRatio(null as unknown as string, 0.5)).not.toThrow()
    expect(() => store.setLayout(null as unknown as 'top')).not.toThrow()
    expect(() => store.goto(null as unknown as string)).not.toThrow()
    expect(() => store.requestTearOff(null as unknown as string, 0, 0)).not.toThrow()
    expect(() => store.detach(null as unknown as string)).not.toThrow()
    expect(() => store.restore(null as unknown as TabsSnapshot)).not.toThrow()
    expect(() => store.closeOthers(null as unknown as string)).not.toThrow()
    expect(() => store.closeAll(null as unknown as string)).not.toThrow()
  })
})

describe('isTabUserClosable', () => {
  it('should 只看 closable when 判断用户能否显式关闭', () => {
    expect(isTabUserClosable(null)).toBe(false)
    expect(isTabUserClosable(undefined)).toBe(false)
    expect(isTabUserClosable({})).toBe(true)
    expect(isTabUserClosable({ pinned: true })).toBe(true)
    expect(isTabUserClosable({ closable: false })).toBe(false)
    expect(isTabUserClosable({ pinned: true, closable: false })).toBe(false)
  })
})

describe('isTabClosable', () => {
  it('should treat a normal tab as closable', () => {
    expect(isTabClosable({ id: 't1', title: 'A' })).toBe(true)
  })

  it('should treat a pinned tab as not closable', () => {
    expect(isTabClosable({ id: 't1', title: 'A', pinned: true })).toBe(false)
    expect(isTabClosable({ id: 't1', title: 'A', pinned: true, closable: true })).toBe(false)
  })

  it('should treat a tab with closable false as not closable', () => {
    expect(isTabClosable({ id: 't1', title: 'A', closable: false })).toBe(false)
  })
})

describe('TabsStore · 不变量', () => {
  it('should keep every tree invariant when a long sequence of commands runs', () => {
    const store = new TabsStore({ tabs: [{ title: 'A' }, { title: 'B' }, { title: 'C' }, { title: 'D' }] })
    const p2 = store.split({ paneId: 'p1', edge: 'right', tabId: 't3' }) as string
    store.open({ title: 'E', paneId: p2 })
    store.split({ paneId: p2, edge: 'bottom', tabId: 't5' })
    store.open({ title: 'F', pinned: true })
    store.move({ tabId: 't1', paneId: p2, index: 0 })
    store.close('t2')
    store.update('t4', { pinned: true })
    store.setRatio('s1', 0.2)
    store.activate('t5')
    store.closeOthers('t4')
    store.detach('t1')
    store.closeAll('p1')
    assertInvariants(store.getSnapshot())
  })
})

describe('close 的 reason 参数', () => {
  it('should 默认发 api when 未传 reason', () => {
    const store = new TabsStore({ tabs: [{ title: 'A' }] })
    const seen: string[] = []
    store.on('tab-close', (e) => seen.push(e.reason))
    const id = store.getSnapshot().order[0]
    expect(store.close(id)).toBe(true)
    expect(seen).toEqual(['api'])
  })

  it('should 发 user when 传入 reason 为 user', () => {
    const store = new TabsStore({ tabs: [{ title: 'A' }] })
    const seen: string[] = []
    store.on('tab-close', (e) => seen.push(e.reason))
    const id = store.getSnapshot().order[0]
    expect(store.close(id, 'user')).toBe(true)
    expect(seen).toEqual(['user'])
  })

  it('should 不发事件 when 标签被固定且 reason 是 api', () => {
    const store = new TabsStore({ tabs: [{ title: 'A', pinned: true }] })
    const seen: string[] = []
    store.on('tab-close', (e) => seen.push(e.reason))
    const id = store.getSnapshot().order[0]
    expect(store.close(id)).toBe(false)
    expect(seen).toEqual([])
  })

  it('should 关掉固定标签 when 用户显式关闭（reason 为 user）', () => {
    const store = new TabsStore({ tabs: [{ title: 'A', pinned: true }, { title: 'B' }] })
    const seen: string[] = []
    store.on('tab-close', (e) => seen.push(e.reason))
    expect(store.close('t1', 'user')).toBe(true)
    expect(seen).toEqual(['user'])
    expect(store.getTab('t1')).toBeUndefined()
  })

  it('should 仍然拒绝 when 用户关闭一个 closable 为 false 的固定标签', () => {
    const store = new TabsStore({ tabs: [{ title: 'A', pinned: true, closable: false }] })
    const seen: string[] = []
    store.on('tab-close', (e) => seen.push(e.reason))
    expect(store.close('t1', 'user')).toBe(false)
    expect(seen).toEqual([])
  })
})
