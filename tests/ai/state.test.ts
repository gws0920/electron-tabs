/**
 * ai/exec 的状态与事件工具：`getState`（深冻结快照）与 `createEventLog`（事件日志）
 */

import { describe, expect, it } from 'vitest'
import { DEFAULT_EVENT_LOG_LIMIT, createEventLog, getState } from '../../src/ai/exec'
import { TabsStore } from '../../src/core'
import type { TabsSnapshot } from '../../src/types'

const store3 = (): TabsStore =>
  new TabsStore({ tabs: [{ title: 'A', url: '/a' }, { title: 'B', url: '/b' }, { title: 'C', url: '/c' }] })

/* ------------------------------------------------------------------ */

describe('ai/getState', () => {
  it('should equal the store snapshot when getState is called', () => {
    const store = store3()
    expect(getState(store)).toEqual(store.getSnapshot())
  })

  it('should return a new object on every call when getState is called twice', () => {
    const store = store3()
    const a = getState(store)
    const b = getState(store)
    expect(a).not.toBe(b)
    expect(a).toEqual(b)
  })

  it('should freeze the snapshot and every nested object when getState is called', () => {
    const store = new TabsStore({
      tabs: [{ title: 'A', meta: { nested: { n: 1 } }, badge: { type: 'dot' } }, { title: 'B' }],
    })
    store.split({ paneId: 'p1', edge: 'right', tabId: 't2' })
    const state = getState(store)

    expect(Object.isFrozen(state)).toBe(true)
    expect(Object.isFrozen(state.tabs)).toBe(true)
    expect(Object.isFrozen(state.tabs.t1)).toBe(true)
    expect(Object.isFrozen(state.tabs.t1.meta)).toBe(true)
    expect(Object.isFrozen((state.tabs.t1.meta as { nested: unknown }).nested)).toBe(true)
    expect(Object.isFrozen(state.tabs.t1.badge)).toBe(true)
    expect(Object.isFrozen(state.root)).toBe(true)
    expect(Object.isFrozen(state.order)).toBe(true)
    if (state.root.type === 'split') {
      expect(Object.isFrozen(state.root.a)).toBe(true)
      expect(Object.isFrozen(state.root.b)).toBe(true)
    }
    const pane = state.root.type === 'pane' ? state.root : state.root.a
    if (pane.type === 'pane') expect(Object.isFrozen(pane.tabs)).toBe(true)
  })

  it('should throw when the returned state is mutated', () => {
    const state = getState(store3())
    expect(() => {
      ;(state as { rev: number }).rev = 99
    }).toThrow()
    expect(() => {
      ;(state.tabs as Record<string, unknown>).t9 = { id: 't9', title: 'x' }
    }).toThrow()
    expect(() => {
      ;(state.order as string[]).push('t9')
    }).toThrow()
    expect(() => {
      ;(state.tabs.t1 as { title: string }).title = 'MUTATED'
    }).toThrow()
  })

  it('should stay pure JSON when getState is called', () => {
    const state = getState(store3())
    expect(JSON.parse(JSON.stringify(state))).toEqual(state)
  })

  it('should not corrupt the store when the state is read', () => {
    const store = store3()
    getState(store)
    expect(store.getSnapshot()).toEqual(store3().getSnapshot())
  })

  it('should keep working when the store keeps changing after getState', () => {
    const store = store3()
    const state = getState(store)
    store.open({ title: 'D' })
    expect(state.order).toEqual(['t1', 't2', 't3'])
    expect(getState(store).order).toEqual(['t1', 't2', 't3', 't4'])
  })
})

/* ------------------------------------------------------------------ */

describe('ai/createEventLog', () => {
  it('should record the semantic events of a command in order when a tab is opened', () => {
    const store = store3()
    const log = createEventLog(store)
    store.open({ title: 'D' })
    expect(log.entries.map(e => e.type)).toEqual(['tab-open', 'tab-activate', 'change'])
    log.dispose()
  })

  it('should record rev, type, summary and detail when an event is logged', () => {
    const store = store3()
    const log = createEventLog(store)
    store.open({ title: 'D' })
    const entry = log.entries[0]
    expect(entry.rev).toBe(store.getSnapshot().rev)
    expect(entry.type).toBe('tab-open')
    expect(typeof entry.summary).toBe('string')
    expect(entry.summary).toContain('t4')
    expect(entry.detail).toMatchObject({ paneId: 'p1', reused: false })
    log.dispose()
  })

  it('should record the reason without the whole snapshot when a change event is logged', () => {
    const store = store3()
    const log = createEventLog(store)
    store.open({ title: 'D' })
    const change = log.entries[log.entries.length - 1]
    expect(change.type).toBe('change')
    expect(change.detail).toEqual({ reason: 'open' })
    log.dispose()
  })

  it('should return pure JSON entries when the log is read', () => {
    const store = store3()
    const log = createEventLog(store)
    store.open({ title: 'D' })
    store.split({ paneId: 'p1', edge: 'right', tabId: 't4' })
    expect(JSON.parse(JSON.stringify(log.entries))).toEqual(log.entries)
    log.dispose()
  })

  it('should return an independent frozen copy when entries is read twice', () => {
    const store = store3()
    const log = createEventLog(store)
    store.open({ title: 'D' })
    const first = log.entries
    const second = log.entries
    expect(first).not.toBe(second)
    expect(first).toEqual(second)
    expect(Object.isFrozen(first)).toBe(true)
    expect(() => {
      ;(first as unknown[]).push({})
    }).toThrow()
    log.dispose()
  })

  it('should keep only the newest entries when more events than the limit happen', () => {
    const store = new TabsStore()
    const log = createEventLog(store, { limit: 3 })
    for (let i = 0; i < 5; i++) store.open({ title: `T${i}` })
    expect(log.entries).toHaveLength(3)
    expect(log.entries.map(e => e.type)).toEqual(['tab-open', 'tab-activate', 'change'])
    expect(log.entries[2].rev).toBe(store.getSnapshot().rev)
    log.dispose()
  })

  it('should fall back to the default limit when the limit is invalid', () => {
    for (const limit of [0, -1, Number.NaN, Number.POSITIVE_INFINITY, 1.5, 'x', null]) {
      const store = new TabsStore()
      const log = createEventLog(store, { limit } as unknown as { limit: number })
      for (let i = 0; i < 30; i++) store.open({ title: `T${i}` })
      expect(log.entries.length, `limit=${String(limit)}`).toBe(DEFAULT_EVENT_LOG_LIMIT)
      log.dispose()
    }
  })

  it('should expose the default limit when no option is given', () => {
    const store = new TabsStore()
    const log = createEventLog(store)
    for (let i = 0; i < 30; i++) store.open({ title: `T${i}` })
    expect(DEFAULT_EVENT_LOG_LIMIT).toBe(50)
    expect(log.entries).toHaveLength(DEFAULT_EVENT_LOG_LIMIT)
    log.dispose()
  })

  it('should stop recording when dispose is called', () => {
    const store = store3()
    const log = createEventLog(store)
    store.open({ title: 'D' })
    const before = log.entries.length
    log.dispose()
    store.open({ title: 'E' })
    expect(log.entries).toHaveLength(before)
  })

  it('should not throw when dispose is called twice', () => {
    const log = createEventLog(store3())
    log.dispose()
    expect(() => log.dispose()).not.toThrow()
  })

  it('should record nothing when a command fails', () => {
    const store = store3()
    const log = createEventLog(store)
    store.close('nope')
    store.activate('nope')
    store.split({ paneId: 'nope', edge: 'left', tabId: 't1' })
    expect(log.entries).toEqual([])
    log.dispose()
  })

  it('should record a tear-off request without a rev change when requestTearOff is called', () => {
    const store = store3()
    const log = createEventLog(store)
    const rev = store.getSnapshot().rev
    store.requestTearOff('t1', 10, 20)
    expect(log.entries.map(e => e.type)).toEqual(['tear-off'])
    expect(log.entries[0].rev).toBe(rev)
    expect(log.entries[0].summary).toContain('t1')
    log.dispose()
  })

  it('should record every event type when the store emits all of them', () => {
    const store = store3()
    const log = createEventLog(store)
    store.open({ title: 'D', url: '/d' })
    store.split({ paneId: 'p1', edge: 'right', tabId: 't3' })
    store.setRatio('s1', 0.7)
    store.setLayout('side')
    store.activate('t1')
    store.update('t1', { title: 'A2' })
    store.move({ tabId: 't2', paneId: 'p2' })
    store.closePane('p2')
    store.requestTearOff('t1', 1, 2)
    const types = new Set(log.entries.map(e => e.type))
    for (const type of [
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
    ]) {
      expect(types.has(type as never), `日志缺少 ${type}`).toBe(true)
    }
    log.dispose()
  })

  it('should return an empty log when the store is unusable', () => {
    for (const bad of [null, undefined, {}, 42]) {
      const log = createEventLog(bad as unknown as TabsStore)
      expect(log.entries).toEqual([])
      expect(() => log.dispose()).not.toThrow()
    }
  })

  it('should not throw when the store emits an unknown event type', () => {
    const store = store3()
    const log = createEventLog(store)
    expect(() => (store as unknown as { emit: (t: string) => void }).emit?.('nope')).not.toThrow()
    log.dispose()
  })
})

/* ------------------------------------------------------------------ */

describe('ai/getState · 快照来源', () => {
  it('should accept any TabsStoreApi implementation when getState is called', () => {
    const snapshot: TabsSnapshot = store3().getSnapshot()
    const fake = { getSnapshot: () => snapshot }
    expect(getState(fake as unknown as TabsStore)).toEqual(snapshot)
    expect(Object.isFrozen(getState(fake as unknown as TabsStore))).toBe(true)
  })
})
