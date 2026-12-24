import { describe, expect, it, vi } from 'vitest'
import { TabsStore } from '../../src/core/store'
import type { TabsEventType, TabsSnapshot } from '../../src/types'

const EVENT_TYPES: TabsEventType[] = [
  'tab-open',
  'tab-close',
  'tab-activate',
  'tab-update',
  'tab-move',
  'pane-split',
  'pane-remove',
  'pane-resize',
  'pane-activate',
  'layout-change',
  'tear-off',
  'change',
]

/** 记录所有事件的触发顺序 */
const record = (store: TabsStore): string[] => {
  const log: string[] = []
  for (const type of EVENT_TYPES) store.on(type, () => log.push(type))
  return log
}

describe('TabsStore · 事件顺序', () => {
  it('should emit tab-open, tab-activate and change when a tab is opened', () => {
    const store = new TabsStore()
    const log = record(store)
    store.open({ title: 'A' })
    expect(log).toEqual(['tab-open', 'tab-activate', 'change'])
  })

  it('should emit pane-activate after tab-activate when a tab is opened in another pane', () => {
    const store = new TabsStore({ tabs: [{ title: 'A' }, { title: 'B' }, { title: 'C' }] })
    store.split({ paneId: 'p1', edge: 'right', tabId: 't3' })
    const log = record(store)
    store.open({ title: 'D', paneId: 'p1' })
    expect(log).toEqual(['tab-open', 'tab-activate', 'pane-activate', 'change'])
  })

  it('should emit tab-open before tab-activate when an existing tab is reused', () => {
    const store = new TabsStore({ tabs: [{ title: 'A', url: '/a' }, { title: 'B', url: '/b' }] })
    const log = record(store)
    store.open({ title: 'A2', url: '/a' })
    expect(log).toEqual(['tab-open', 'tab-activate', 'change'])
  })

  it('should emit only tab-open when the reused tab is already active', () => {
    const store = new TabsStore({ tabs: [{ title: 'A', url: '/a' }] })
    const log = record(store)
    store.open({ title: 'A2', url: '/a' })
    expect(log).toEqual(['tab-open'])
  })

  it('should emit tab-close and change when a non active tab is closed', () => {
    const store = new TabsStore({ tabs: [{ title: 'A' }, { title: 'B' }] })
    const log = record(store)
    store.close('t1')
    expect(log).toEqual(['tab-close', 'change'])
  })

  it('should emit tab-activate after tab-close when the active tab is closed', () => {
    const store = new TabsStore({ tabs: [{ title: 'A' }, { title: 'B' }] })
    const log = record(store)
    store.close('t2')
    expect(log).toEqual(['tab-close', 'tab-activate', 'change'])
  })

  it('should emit pane-remove and pane-activate when the last tab of a pane is closed', () => {
    const store = new TabsStore({ tabs: [{ title: 'A' }, { title: 'B' }] })
    store.split({ paneId: 'p1', edge: 'right', tabId: 't2' })
    const log = record(store)
    store.close('t2')
    expect(log).toEqual(['tab-close', 'pane-remove', 'pane-activate', 'change'])
  })

  it('should emit one tab-close per tab and one change when closeOthers is called', () => {
    const store = new TabsStore({ tabs: [{ title: 'A' }, { title: 'B' }, { title: 'C' }] })
    const log = record(store)
    store.closeOthers('t2')
    expect(log).toEqual(['tab-close', 'tab-close', 'tab-activate', 'change'])
  })

  it('should emit one tab-close per tab and one change when closeAll is called', () => {
    const store = new TabsStore({ tabs: [{ title: 'A' }, { title: 'B' }] })
    const log = record(store)
    store.closeAll()
    expect(log).toEqual(['tab-close', 'tab-close', 'change'])
  })

  it('should emit tab-activate and change when activate is called', () => {
    const store = new TabsStore({ tabs: [{ title: 'A' }, { title: 'B' }] })
    const log = record(store)
    store.activate('t1')
    expect(log).toEqual(['tab-activate', 'change'])
  })

  it('should emit pane-activate when activate moves the focus to another pane', () => {
    const store = new TabsStore({ tabs: [{ title: 'A' }, { title: 'B' }] })
    store.split({ paneId: 'p1', edge: 'right', tabId: 't2' })
    const log = record(store)
    store.activate('t1')
    expect(log).toEqual(['tab-activate', 'pane-activate', 'change'])
  })

  it('should emit tab-update and change when update is called', () => {
    const store = new TabsStore({ tabs: [{ title: 'A' }] })
    const log = record(store)
    store.update('t1', { title: 'B' })
    expect(log).toEqual(['tab-update', 'change'])
  })

  it('should emit tab-move and change when move is called', () => {
    const store = new TabsStore({ tabs: [{ title: 'A' }, { title: 'B' }] })
    const log = record(store)
    store.move({ tabId: 't1', index: 1 })
    expect(log).toEqual(['tab-move', 'change'])
  })

  it('should emit pane-remove when a move empties the source pane', () => {
    const store = new TabsStore({ tabs: [{ title: 'A' }, { title: 'B' }] })
    store.split({ paneId: 'p1', edge: 'right', tabId: 't2' })
    const log = record(store)
    store.move({ tabId: 't2', paneId: 'p1' })
    expect(log).toEqual(['tab-move', 'pane-remove', 'pane-activate', 'change'])
  })

  it('should emit pane-split, tab-activate, pane-activate and change when a pane is split', () => {
    const store = new TabsStore({ tabs: [{ title: 'A' }, { title: 'B' }, { title: 'C' }] })
    const log = record(store)
    store.split({ paneId: 'p1', edge: 'right', tabId: 't3' })
    expect(log).toEqual(['pane-split', 'tab-activate', 'pane-activate', 'change'])
  })

  it('should emit tab-close, pane-remove and pane-activate when a pane is closed', () => {
    const store = new TabsStore({ tabs: [{ title: 'A' }, { title: 'B' }] })
    store.split({ paneId: 'p1', edge: 'right', tabId: 't2' })
    const log = record(store)
    store.closePane('p2')
    expect(log).toEqual(['tab-close', 'pane-remove', 'pane-activate', 'change'])
  })

  it('should emit pane-resize and change when setRatio is called', () => {
    const store = new TabsStore({ tabs: [{ title: 'A' }, { title: 'B' }] })
    store.split({ paneId: 'p1', edge: 'right', tabId: 't2' })
    const log = record(store)
    store.setRatio('s1', 0.7)
    expect(log).toEqual(['pane-resize', 'change'])
  })

  it('should emit layout-change and change when setLayout is called', () => {
    const store = new TabsStore()
    const log = record(store)
    store.setLayout('side')
    expect(log).toEqual(['layout-change', 'change'])
  })

  it('should emit only change when a tab is detached', () => {
    const store = new TabsStore({ tabs: [{ title: 'A' }, { title: 'B' }] })
    store.activate('t1')
    const log = record(store)
    store.detach('t1')
    expect(log).toEqual(['tab-activate', 'change'])
  })

  it('should emit only change when a snapshot is restored', () => {
    const source = new TabsStore({ tabs: [{ title: 'A' }] })
    const store = new TabsStore()
    const log = record(store)
    store.restore(source.toJSON())
    expect(log).toEqual(['change'])
  })

  it('should emit tear-off without any change event when requestTearOff is called', () => {
    const store = new TabsStore({ tabs: [{ title: 'A' }] })
    const log = record(store)
    store.requestTearOff('t1', 10, 20)
    expect(log).toEqual(['tear-off'])
  })

  it('should already see the new state when a semantic event fires', () => {
    const store = new TabsStore()
    let seen: TabsSnapshot | null = null
    store.on('tab-open', detail => {
      seen = store.getSnapshot()
      expect(seen.tabs[detail.tab.id]).toBeDefined()
    })
    store.open({ title: 'A' })
    expect(seen).not.toBeNull()
    expect((seen as unknown as TabsSnapshot).rev).toBe(1)
  })

  it('should deliver the final snapshot to the change listener', () => {
    const store = new TabsStore()
    const spy = vi.fn()
    store.on('change', spy)
    store.open({ title: 'A' })
    expect(spy).toHaveBeenCalledTimes(1)
    const detail = spy.mock.calls[0][0]
    expect(detail.reason).toBe('open')
    expect(detail.snapshot).toEqual(store.getSnapshot())
  })
})

describe('TabsStore · rev', () => {
  it('should increase rev by one for every state change', () => {
    const store = new TabsStore()
    const revs: number[] = []
    store.subscribe(s => revs.push(s.rev))
    store.open({ title: 'A' })
    store.open({ title: 'B' })
    store.activate('t1')
    store.update('t1', { title: 'X' })
    store.move({ tabId: 't1', index: 1 })
    store.setLayout('side')
    expect(revs).toEqual([1, 2, 3, 4, 5, 6])
    expect(store.getSnapshot().rev).toBe(6)
  })

  it('should not increase rev when a command changes nothing', () => {
    const store = new TabsStore({ tabs: [{ title: 'A', url: '/a' }] })
    const rev = store.getSnapshot().rev
    store.activate('t1')
    store.update('t1', { title: 'A' })
    store.setLayout('top')
    store.move({ tabId: 't1', index: 0 })
    store.open({ title: 'A2', url: '/a' })
    expect(store.getSnapshot().rev).toBe(rev)
  })

  it('should keep rev untouched when a command fails', () => {
    const store = new TabsStore({ tabs: [{ title: 'A' }] })
    const rev = store.getSnapshot().rev
    store.close('nope')
    store.activate('nope')
    store.update('nope', { title: 'x' })
    store.move({ tabId: 'nope' })
    store.split({ paneId: 'nope', edge: 'left', tabId: 't1' })
    store.closePane('nope')
    store.setRatio('nope', 0.5)
    expect(store.getSnapshot().rev).toBe(rev)
  })
})

describe('TabsStore · 订阅', () => {
  it('should call subscribers with the latest snapshot when the state changes', () => {
    const store = new TabsStore()
    const spy = vi.fn()
    store.subscribe(spy)
    store.open({ title: 'A' })
    expect(spy).toHaveBeenCalledTimes(1)
    expect(spy.mock.calls[0][0]).toEqual(store.getSnapshot())
  })

  it('should stop calling a subscriber after the returned function is called', () => {
    const store = new TabsStore()
    const spy = vi.fn()
    const off = store.subscribe(spy)
    store.open({ title: 'A' })
    off()
    store.open({ title: 'B' })
    expect(spy).toHaveBeenCalledTimes(1)
    expect(() => off()).not.toThrow()
  })

  it('should call every subscriber when several are registered', () => {
    const store = new TabsStore()
    const order: string[] = []
    store.subscribe(() => order.push('a'))
    store.subscribe(() => order.push('b'))
    store.open({ title: 'A' })
    expect(order).toEqual(['a', 'b'])
  })

  it('should return a no-op unsubscribe when the listener is not a function', () => {
    const store = new TabsStore()
    const off = store.subscribe(undefined as unknown as () => void)
    expect(typeof off).toBe('function')
    expect(() => store.open({ title: 'A' })).not.toThrow()
  })

  it('should return an unsubscribe function when on is called', () => {
    const store = new TabsStore()
    const spy = vi.fn()
    const off = store.on('tab-open', spy)
    store.open({ title: 'A' })
    off()
    store.open({ title: 'B' })
    expect(spy).toHaveBeenCalledTimes(1)
  })

  it('should stop calling a listener when off is called', () => {
    const store = new TabsStore()
    const spy = vi.fn()
    store.on('tab-open', spy)
    store.off('tab-open', spy)
    store.open({ title: 'A' })
    expect(spy).not.toHaveBeenCalled()
  })

  it('should not throw when off is called with an unknown listener', () => {
    const store = new TabsStore()
    expect(() => store.off('tab-open', () => {})).not.toThrow()
  })

  it('should keep emitting change when a semantic listener throws', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const store = new TabsStore()
    store.on('tab-open', () => {
      throw new Error('boom')
    })
    const changeSpy = vi.fn()
    store.on('change', changeSpy)
    expect(() => store.open({ title: 'A' })).not.toThrow()
    expect(changeSpy).toHaveBeenCalledTimes(1)
    expect(store.getSnapshot().order).toEqual(['t1'])
    spy.mockRestore()
  })

  it('should report listener errors to the handler when one is given', () => {
    const errors: unknown[] = []
    const store = new TabsStore({}, { onListenerError: err => errors.push(err) })
    store.on('tab-open', () => {
      throw new Error('boom')
    })
    store.open({ title: 'A' })
    expect(errors).toHaveLength(1)
  })
})

describe('TabsStore · 事件载荷', () => {
  it('should describe the opened tab when tab-open is emitted', () => {
    const store = new TabsStore()
    const spy = vi.fn()
    store.on('tab-open', spy)
    store.open({ title: 'A', url: '/a' })
    expect(spy.mock.calls[0][0]).toEqual({
      tab: { id: 't1', title: 'A', url: '/a' },
      paneId: 'p1',
      index: 0,
      reused: false,
    })
  })

  it('should describe the closed tab when tab-close is emitted', () => {
    const store = new TabsStore({ tabs: [{ title: 'A' }] })
    const spy = vi.fn()
    store.on('tab-close', spy)
    store.close('t1')
    expect(spy.mock.calls[0][0]).toEqual({
      tabId: 't1',
      tab: { id: 't1', title: 'A' },
      paneId: 'p1',
      reason: 'api',
    })
  })

  it('should describe the activation when tab-activate is emitted', () => {
    const store = new TabsStore({ tabs: [{ title: 'A' }, { title: 'B' }] })
    const spy = vi.fn()
    store.on('tab-activate', spy)
    store.activate('t1')
    expect(spy.mock.calls[0][0]).toEqual({ tabId: 't1', paneId: 'p1', prevTabId: 't2' })
  })

  it('should describe the applied patch when tab-update is emitted', () => {
    const store = new TabsStore({ tabs: [{ title: 'A' }] })
    const spy = vi.fn()
    store.on('tab-update', spy)
    store.update('t1', { title: 'B', loading: true })
    expect(spy.mock.calls[0][0]).toEqual({
      tabId: 't1',
      patch: { title: 'B', loading: true },
      tab: { id: 't1', title: 'B', loading: true },
    })
  })

  it('should describe both locations when tab-move is emitted', () => {
    const store = new TabsStore({ tabs: [{ title: 'A' }, { title: 'B' }, { title: 'C' }] })
    store.split({ paneId: 'p1', edge: 'right', tabId: 't3' })
    const spy = vi.fn()
    store.on('tab-move', spy)
    store.move({ tabId: 't1', paneId: 'p2', index: 0 })
    expect(spy.mock.calls[0][0]).toEqual({
      tabId: 't1',
      from: { paneId: 'p1', index: 0 },
      to: { paneId: 'p2', index: 0 },
    })
  })

  it('should describe the split when pane-split is emitted', () => {
    const store = new TabsStore({ tabs: [{ title: 'A' }, { title: 'B' }, { title: 'C' }] })
    const spy = vi.fn()
    store.on('pane-split', spy)
    store.split({ paneId: 'p1', edge: 'bottom', tabId: 't3', ratio: 0.4 })
    expect(spy.mock.calls[0][0]).toEqual({
      paneId: 'p1',
      newPaneId: 'p2',
      splitId: 's1',
      dir: 'col',
      edge: 'bottom',
      ratio: 0.4,
    })
  })

  it('should describe the removal when pane-remove is emitted', () => {
    const store = new TabsStore({ tabs: [{ title: 'A' }, { title: 'B' }] })
    store.split({ paneId: 'p1', edge: 'right', tabId: 't2' })
    const spy = vi.fn()
    store.on('pane-remove', spy)
    store.closePane('p2')
    expect(spy.mock.calls[0][0]).toEqual({ paneId: 'p2', reason: 'api' })
  })

  it('should report the empty reason when a pane disappears because its last tab was closed', () => {
    const store = new TabsStore({ tabs: [{ title: 'A' }, { title: 'B' }] })
    store.split({ paneId: 'p1', edge: 'right', tabId: 't2' })
    const spy = vi.fn()
    store.on('pane-remove', spy)
    store.close('t2')
    expect(spy.mock.calls[0][0]).toEqual({ paneId: 'p2', reason: 'empty' })
  })

  it('should describe the resize when pane-resize is emitted', () => {
    const store = new TabsStore({ tabs: [{ title: 'A' }, { title: 'B' }] })
    store.split({ paneId: 'p1', edge: 'right', tabId: 't2' })
    const spy = vi.fn()
    store.on('pane-resize', spy)
    store.setRatio('s1', 0.25)
    expect(spy.mock.calls[0][0]).toEqual({ splitId: 's1', ratio: 0.25 })
  })

  it('should describe the focus change when pane-activate is emitted', () => {
    const store = new TabsStore({ tabs: [{ title: 'A' }, { title: 'B' }] })
    store.split({ paneId: 'p1', edge: 'right', tabId: 't2' })
    const spy = vi.fn()
    store.on('pane-activate', spy)
    store.activate('t1')
    expect(spy.mock.calls[0][0]).toEqual({ paneId: 'p1', prevPaneId: 'p2' })
  })

  it('should describe the layout change when layout-change is emitted', () => {
    const store = new TabsStore()
    const spy = vi.fn()
    store.on('layout-change', spy)
    store.setLayout('side')
    expect(spy.mock.calls[0][0]).toEqual({ layout: 'side', prev: 'top' })
  })

  it('should describe the tear off request when tear-off is emitted', () => {
    const store = new TabsStore({ tabs: [{ title: 'A' }] })
    const spy = vi.fn()
    store.on('tear-off', spy)
    store.requestTearOff('t1', 12, 34)
    expect(spy.mock.calls[0][0]).toEqual({ tabId: 't1', tab: { id: 't1', title: 'A' }, x: 12, y: 34 })
  })

  it('should hand out copies in the event payload when a tab is opened', () => {
    const store = new TabsStore()
    store.on('tab-open', detail => {
      detail.tab.title = 'MUTATED'
    })
    store.open({ title: 'A' })
    expect(store.getTab('t1')?.title).toBe('A')
  })
})

describe('TabsStore · setLayout', () => {
  it('should change the layout when a valid layout is given', () => {
    const store = new TabsStore()
    store.setLayout('side')
    expect(store.getSnapshot().layout).toBe('side')
  })

  it('should do nothing when the layout is unchanged', () => {
    const store = new TabsStore()
    const before = store.getSnapshot()
    store.setLayout('top')
    expect(store.getSnapshot()).toEqual(before)
  })

  it('should ignore an invalid layout', () => {
    const store = new TabsStore()
    const before = store.getSnapshot()
    store.setLayout('weird' as unknown as 'top')
    expect(store.getSnapshot()).toEqual(before)
  })
})

describe('TabsStore · requestTearOff', () => {
  it('should not change the state when a tear off is requested', () => {
    const store = new TabsStore({ tabs: [{ title: 'A' }] })
    const before = store.getSnapshot()
    store.requestTearOff('t1', 1, 2)
    expect(store.getSnapshot()).toEqual(before)
  })

  it('should do nothing when the tab does not exist', () => {
    const store = new TabsStore()
    const spy = vi.fn()
    store.on('tear-off', spy)
    store.requestTearOff('nope', 1, 2)
    expect(spy).not.toHaveBeenCalled()
  })

  it('should fall back to zero when the coordinates are not finite', () => {
    const store = new TabsStore({ tabs: [{ title: 'A' }] })
    const spy = vi.fn()
    store.on('tear-off', spy)
    store.requestTearOff('t1', Number.NaN, Number.POSITIVE_INFINITY)
    expect(spy.mock.calls[0][0]).toMatchObject({ x: 0, y: 0 })
  })
})

describe('TabsStore · detach', () => {
  it('should remove the tab and return its state when detach is called', () => {
    const store = new TabsStore({ tabs: [{ title: 'A', url: '/a' }, { title: 'B' }] })
    expect(store.detach('t1')).toEqual({ id: 't1', title: 'A', url: '/a' })
    expect(store.getTab('t1')).toBeUndefined()
    expect(store.getSnapshot().order).toEqual(['t2'])
  })

  it('should not emit tab-close when a tab is detached', () => {
    const store = new TabsStore({ tabs: [{ title: 'A' }] })
    const spy = vi.fn()
    store.on('tab-close', spy)
    store.detach('t1')
    expect(spy).not.toHaveBeenCalled()
  })

  it('should detach a pinned tab', () => {
    const store = new TabsStore({ tabs: [{ title: 'P', pinned: true }] })
    expect(store.detach('t1')?.id).toBe('t1')
    expect(store.getSnapshot().order).toEqual([])
  })

  it('should return undefined when the tab does not exist', () => {
    const store = new TabsStore()
    expect(store.detach('nope')).toBeUndefined()
  })

  it('should return a copy that cannot corrupt the store', () => {
    const store = new TabsStore({ tabs: [{ title: 'A' }, { title: 'B' }] })
    const tab = store.detach('t1')
    if (tab) tab.title = 'MUTATED'
    expect(store.getTab('t1')).toBeUndefined()
  })
})

describe('TabsStore · restore', () => {
  const source = (): TabsStore => {
    const store = new TabsStore({ tabs: [{ title: 'A', url: '/a' }, { title: 'B', url: '/b' }] })
    store.split({ paneId: 'p1', edge: 'right', tabId: 't2' })
    return store
  }

  it('should replace the whole state when a snapshot is restored', () => {
    const snap = source().toJSON()
    const store = new TabsStore({ tabs: [{ title: 'X' }] })
    store.restore(snap)
    const after = store.getSnapshot()
    expect(after.tabs).toEqual(snap.tabs)
    expect(after.root).toEqual(snap.root)
    expect(after.activePaneId).toBe(snap.activePaneId)
    expect(after.order).toEqual(snap.order)
    expect(after.layout).toBe(snap.layout)
  })

  it('should keep increasing rev when a snapshot is restored', () => {
    const store = new TabsStore()
    store.open({ title: 'X' })
    const before = store.getSnapshot().rev
    store.restore(source().toJSON())
    expect(store.getSnapshot().rev).toBe(before + 1)
  })

  it('should not keep a reference to the restored snapshot', () => {
    const snap = source().toJSON()
    const store = new TabsStore()
    store.restore(snap)
    snap.tabs.t1.title = 'MUTATED'
    expect(store.getTab('t1')?.title).toBe('A')
  })

  it('should reserve the restored ids when a snapshot is restored', () => {
    const store = new TabsStore()
    store.restore({
      rev: 3,
      layout: 'top',
      tabs: { t5: { id: 't5', title: 'A' } },
      root: { type: 'pane', id: 'p7', tabs: ['t5'], activeId: 't5' },
      activePaneId: 'p7',
      order: ['t5'],
    })
    expect(store.open({ title: 'B' })).toBe('t6')
    expect(store.split({ paneId: 'p7', edge: 'right', tabId: 't6' })).toBe('p8')
  })

  it('should normalize the restored tree when it contains an empty pane', () => {
    const store = new TabsStore()
    store.restore({
      rev: 1,
      layout: 'top',
      tabs: { t1: { id: 't1', title: 'A' } },
      root: {
        type: 'split',
        id: 's1',
        dir: 'row',
        ratio: 0.5,
        a: { type: 'pane', id: 'p1', tabs: ['t1'], activeId: 't1' },
        b: { type: 'pane', id: 'p2', tabs: [], activeId: null },
      },
      activePaneId: 'p2',
      order: ['t1'],
    })
    const snap = store.getSnapshot()
    expect(snap.root).toEqual({ type: 'pane', id: 'p1', tabs: ['t1'], activeId: 't1' })
    expect(snap.activePaneId).toBe('p1')
  })

  it('should drop tab ids that have no entry when a snapshot is restored', () => {
    const store = new TabsStore()
    store.restore({
      rev: 1,
      layout: 'top',
      tabs: { t1: { id: 't1', title: 'A' } },
      root: { type: 'pane', id: 'p1', tabs: ['t1', 'ghost'], activeId: 'ghost' },
      activePaneId: 'p1',
      order: [],
    })
    expect(store.getSnapshot().order).toEqual(['t1'])
    expect(store.getPane('p1')?.activeId).toBe('t1')
  })

  it('should sanitize invalid tab entries when a snapshot is restored', () => {
    const store = new TabsStore()
    store.restore({
      rev: 1,
      layout: 'top',
      tabs: {
        t1: { id: 't1', title: 42 as unknown as string },
        t2: { id: 'other', title: 'B' },
        t3: { id: 't3', title: 'C' },
      },
      root: { type: 'pane', id: 'p1', tabs: ['t1', 't2', 't3'], activeId: 't3' },
      activePaneId: 'p1',
      order: [],
    })
    expect(store.getTab('t1')?.title).toBe('')
    expect(store.getTab('t2')).toBeUndefined()
    expect(store.getSnapshot().order).toEqual(['t1', 't3'])
  })

  it('should drop orphan tabs when a snapshot is restored', () => {
    const store = new TabsStore()
    store.restore({
      rev: 1,
      layout: 'top',
      tabs: { t1: { id: 't1', title: 'A' }, t2: { id: 't2', title: 'B' } },
      root: { type: 'pane', id: 'p1', tabs: ['t1'], activeId: 't1' },
      activePaneId: 'p1',
      order: [],
    })
    expect(store.getTab('t2')).toBeUndefined()
  })

  it('should keep the current layout when the snapshot layout is invalid', () => {
    const store = new TabsStore({ layout: 'side' })
    store.restore({
      rev: 1,
      layout: 'weird' as unknown as 'top',
      tabs: {},
      root: { type: 'pane', id: 'p1', tabs: [], activeId: null },
      activePaneId: 'p1',
      order: [],
    })
    expect(store.getSnapshot().layout).toBe('side')
  })

  it('should ignore a snapshot that is not an object', () => {
    const store = new TabsStore({ tabs: [{ title: 'A' }] })
    const before = store.getSnapshot()
    store.restore(null as unknown as TabsSnapshot)
    store.restore(undefined as unknown as TabsSnapshot)
    store.restore('x' as unknown as TabsSnapshot)
    store.restore({} as unknown as TabsSnapshot)
    expect(store.getSnapshot()).toEqual(before)
  })

  it('should ignore a snapshot whose root is invalid', () => {
    const store = new TabsStore({ tabs: [{ title: 'A' }] })
    const before = store.getSnapshot()
    store.restore({ rev: 1, layout: 'top', tabs: {}, root: null, activePaneId: null, order: [] } as unknown as TabsSnapshot)
    store.restore({
      rev: 1,
      layout: 'top',
      tabs: {},
      root: { type: 'pane', id: 'p1' },
      activePaneId: null,
      order: [],
    } as unknown as TabsSnapshot)
    store.restore({
      rev: 1,
      layout: 'top',
      tabs: {},
      root: { type: 'split', id: 's1', dir: 'row', ratio: 0.5, a: null, b: null },
      activePaneId: null,
      order: [],
    } as unknown as TabsSnapshot)
    expect(store.getSnapshot()).toEqual(before)
  })

  it('should ignore a snapshot whose tree is too deep', () => {
    const store = new TabsStore({ tabs: [{ title: 'A' }] })
    const before = store.getSnapshot()
    let root: TabsSnapshot['root'] = { type: 'pane', id: 'p1', tabs: [], activeId: null }
    for (let i = 0; i < 80; i++) {
      root = {
        type: 'split',
        id: `s${i}`,
        dir: 'row',
        ratio: 0.5,
        a: root,
        b: { type: 'pane', id: `p${i}`, tabs: [], activeId: null },
      }
    }
    store.restore({ rev: 1, layout: 'top', tabs: {}, root, activePaneId: null, order: [] })
    expect(store.getSnapshot()).toEqual(before)
  })

  it('should ignore a snapshot whose tabs record is invalid', () => {
    const store = new TabsStore({ tabs: [{ title: 'A' }] })
    const before = store.getSnapshot()
    store.restore({
      rev: 1,
      layout: 'top',
      tabs: null,
      root: { type: 'pane', id: 'p1', tabs: [], activeId: null },
      activePaneId: null,
      order: [],
    } as unknown as TabsSnapshot)
    expect(store.getSnapshot()).toEqual(before)
  })

  it('should restore a snapshot without an active pane id', () => {
    const store = new TabsStore()
    store.restore({
      rev: 1,
      layout: 'top',
      tabs: { t1: { id: 't1', title: 'A' } },
      root: { type: 'pane', id: 'p1', tabs: ['t1'], activeId: 't1' },
      activePaneId: null,
      order: [],
    })
    expect(store.getSnapshot().activePaneId).toBe('p1')
  })
})
