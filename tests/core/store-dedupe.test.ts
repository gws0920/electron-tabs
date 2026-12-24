import { describe, expect, it, vi } from 'vitest'
import { TabsStore } from '../../src/core/store'
import type { TabState } from '../../src/types'

describe('TabsStore · 默认去重', () => {
  it('should reuse the existing tab when the same url is opened again', () => {
    const store = new TabsStore()
    const first = store.open({ title: 'A', url: 'https://x.com/a?b=1#c' })
    const second = store.open({ title: 'A2', url: 'https://x.com/a?b=1#c' })
    expect(second).toBe(first)
    expect(store.getSnapshot().order).toEqual([first])
    expect(store.getTab(first)?.title).toBe('A')
  })

  it('should activate the reused tab when it was not active', () => {
    const store = new TabsStore({ tabs: [{ title: 'A', url: '/a' }, { title: 'B', url: '/b' }] })
    expect(store.getPane('p1')?.activeId).toBe('t2')
    expect(store.open({ title: 'A2', url: '/a' })).toBe('t1')
    expect(store.getPane('p1')?.activeId).toBe('t1')
  })

  it('should treat a different hash as a different tab by default', () => {
    const store = new TabsStore()
    const a = store.open({ title: 'A', url: '/a#one' })
    const b = store.open({ title: 'B', url: '/a#two' })
    expect(b).not.toBe(a)
    expect(store.getSnapshot().order).toEqual([a, b])
  })

  it('should treat a different query as a different tab by default', () => {
    const store = new TabsStore()
    const a = store.open({ title: 'A', url: '/a?x=1' })
    const b = store.open({ title: 'B', url: '/a?x=2' })
    expect(b).not.toBe(a)
  })

  it('should ignore a trailing slash by default', () => {
    const store = new TabsStore()
    const a = store.open({ title: 'A', url: '/a' })
    expect(store.open({ title: 'A2', url: '/a/' })).toBe(a)
  })

  it('should treat a relative url and the equivalent absolute url as the same tab', () => {
    const store = new TabsStore()
    const a = store.open({ title: 'A', url: '/a?x=1' })
    expect(store.open({ title: 'A2', url: 'https://et.local/a?x=1' })).toBe(a)
  })

  it('should not dedupe when the url is missing', () => {
    const store = new TabsStore()
    const a = store.open({ title: 'A' })
    const b = store.open({ title: 'B' })
    expect(b).not.toBe(a)
    expect(store.getSnapshot().order).toEqual([a, b])
  })

  it('should not dedupe when the url is empty', () => {
    const store = new TabsStore()
    const a = store.open({ title: 'A', url: '' })
    const b = store.open({ title: 'B', url: '' })
    expect(b).not.toBe(a)
  })

  it('should reuse a tab that lives in another pane', () => {
    const store = new TabsStore({ tabs: [{ title: 'A', url: '/a' }, { title: 'B', url: '/b' }] })
    store.split({ paneId: 'p1', edge: 'right', tabId: 't2' })
    expect(store.open({ title: 'A2', url: '/a', paneId: 'p2' })).toBe('t1')
    expect(store.getSnapshot().activePaneId).toBe('p1')
    expect(store.getPane('p2')?.tabs).toEqual(['t2'])
  })

  it('should create a new tab when the call passes dedupe false', () => {
    const store = new TabsStore()
    const a = store.open({ title: 'A', url: '/a' })
    const b = store.open({ title: 'B', url: '/a', dedupe: false })
    expect(b).not.toBe(a)
    expect(store.getSnapshot().order).toEqual([a, b])
  })

  it('should never reuse a tab when the store dedupe is disabled', () => {
    const store = new TabsStore({ dedupe: false })
    const a = store.open({ title: 'A', url: '/a' })
    const b = store.open({ title: 'B', url: '/a' })
    expect(b).not.toBe(a)
    expect(store.getSnapshot().order).toEqual([a, b])
  })

  it('should mark the event as reused when an existing tab is reused', () => {
    const store = new TabsStore()
    store.open({ title: 'A', url: '/a' })
    const spy = vi.fn()
    store.on('tab-open', spy)
    store.open({ title: 'A2', url: '/a' })
    expect(spy).toHaveBeenCalledTimes(1)
    expect(spy.mock.calls[0][0].reused).toBe(true)
    expect(spy.mock.calls[0][0].tab.id).toBe('t1')
  })

  it('should mark the event as not reused when a new tab is created', () => {
    const store = new TabsStore()
    const spy = vi.fn()
    store.on('tab-open', spy)
    store.open({ title: 'A', url: '/a' })
    expect(spy.mock.calls[0][0].reused).toBe(false)
  })
})

describe('TabsStore · DedupeOptions', () => {
  it('should ignore the hash when ignoreHash is true', () => {
    const store = new TabsStore({ dedupe: { ignoreHash: true } })
    const a = store.open({ title: 'A', url: '/a#one' })
    expect(store.open({ title: 'B', url: '/a#two' })).toBe(a)
  })

  it('should ignore the query when ignoreQuery is true', () => {
    const store = new TabsStore({ dedupe: { ignoreQuery: true } })
    const a = store.open({ title: 'A', url: '/a?x=1' })
    expect(store.open({ title: 'B', url: '/a?x=2' })).toBe(a)
  })

  it('should ignore both query and hash when both options are true', () => {
    const store = new TabsStore({ dedupe: { ignoreHash: true, ignoreQuery: true } })
    const a = store.open({ title: 'A', url: '/a?x=1#one' })
    expect(store.open({ title: 'B', url: '/a?x=2#two' })).toBe(a)
  })

  it('should keep the trailing slash significant when trimTrailingSlash is false', () => {
    const store = new TabsStore({ dedupe: { trimTrailingSlash: false } })
    const a = store.open({ title: 'A', url: '/a' })
    const b = store.open({ title: 'B', url: '/a/' })
    expect(b).not.toBe(a)
  })
})

describe('TabsStore · 自定义 DedupeFn', () => {
  it('should reuse a tab when the custom key matches', () => {
    const store = new TabsStore({ dedupe: (url, tab) => String(tab.meta?.key ?? url) })
    const a = store.open({ title: 'A', url: '/a', meta: { key: 'k1' } })
    expect(store.open({ title: 'B', url: '/b', meta: { key: 'k1' } })).toBe(a)
  })

  it('should not dedupe when the custom function returns null', () => {
    const store = new TabsStore({ dedupe: () => null })
    const a = store.open({ title: 'A', url: '/a' })
    const b = store.open({ title: 'B', url: '/a' })
    expect(b).not.toBe(a)
  })

  it('should not throw when the custom function throws', () => {
    const store = new TabsStore({
      dedupe: () => {
        throw new Error('boom')
      },
    })
    const a = store.open({ title: 'A', url: '/a' })
    const b = store.open({ title: 'B', url: '/a' })
    expect(b).not.toBe(a)
  })

  it('should pass both the candidate and the existing tabs to the custom function', () => {
    const seen: string[] = []
    const store = new TabsStore({
      dedupe: (_url, tab) => {
        seen.push(tab.title)
        return tab.url ?? null
      },
    })
    store.open({ title: 'A', url: '/a' })
    seen.length = 0
    store.open({ title: 'B', url: '/a' })
    expect(seen).toContain('A')
    expect(seen).toContain('B')
  })
})

describe('TabsStore · findTabByUrl', () => {
  it('should return the matching tab when the url is known', () => {
    const store = new TabsStore({ tabs: [{ title: 'A', url: '/a' }] })
    expect(store.findTabByUrl('/a')).toEqual({ id: 't1', title: 'A', url: '/a' })
  })

  it('should normalize the url before looking up', () => {
    const store = new TabsStore({ tabs: [{ title: 'A', url: '/a' }] })
    expect(store.findTabByUrl('/a/')?.id).toBe('t1')
  })

  it('should return undefined when the url is unknown or invalid', () => {
    const store = new TabsStore({ tabs: [{ title: 'A', url: '/a' }] })
    expect(store.findTabByUrl('/b')).toBeUndefined()
    expect(store.findTabByUrl('')).toBeUndefined()
    expect(store.findTabByUrl(null as unknown as string)).toBeUndefined()
  })

  it('should return a copy that cannot corrupt the store', () => {
    const store = new TabsStore({ tabs: [{ title: 'A', url: '/a' }] })
    const tab = store.findTabByUrl('/a') as TabState
    tab.title = 'MUTATED'
    expect(store.getTab('t1')?.title).toBe('A')
  })

  it('should fall back to an exact match when dedupe is disabled', () => {
    const store = new TabsStore({ dedupe: false, tabs: [{ title: 'A', url: '/a' }] })
    expect(store.findTabByUrl('/a')?.id).toBe('t1')
    expect(store.findTabByUrl('/a/')).toBeUndefined()
  })
})

describe('TabsStore · goto', () => {
  it('should return the existing tab id when the url is already open', () => {
    const store = new TabsStore({ tabs: [{ title: 'A', url: '/a' }] })
    expect(store.goto('/a')).toBe('t1')
    expect(store.getSnapshot().order).toEqual(['t1'])
  })

  it('should activate the existing tab when it is not active', () => {
    const store = new TabsStore({ tabs: [{ title: 'A', url: '/a' }, { title: 'B', url: '/b' }] })
    expect(store.goto('/a')).toBe('t1')
    expect(store.getPane('p1')?.activeId).toBe('t1')
  })

  it('should open a new tab when the url is not open yet', () => {
    const store = new TabsStore({ tabs: [{ title: 'A', url: '/a' }] })
    expect(store.goto('/b', { title: 'B' })).toBe('t2')
    expect(store.getTab('t2')?.title).toBe('B')
  })

  it('should use the url as the title when no title is given', () => {
    const store = new TabsStore()
    expect(store.goto('/b')).toBe('t1')
    expect(store.getTab('t1')?.title).toBe('/b')
  })

  it('should reuse an existing tab even when the store dedupe is disabled', () => {
    const store = new TabsStore({ dedupe: false, tabs: [{ title: 'A', url: '/a' }] })
    expect(store.goto('/a')).toBe('t1')
    expect(store.getSnapshot().order).toEqual(['t1'])
  })

  it('should force a new tab when the input passes dedupe false', () => {
    const store = new TabsStore({ tabs: [{ title: 'A', url: '/a' }] })
    expect(store.goto('/a', { dedupe: false })).toBe('t2')
  })

  it('should return an empty id when the url is invalid', () => {
    const store = new TabsStore()
    expect(store.goto('')).toBe('')
    expect(store.goto(null as unknown as string)).toBe('')
    expect(store.getSnapshot().order).toEqual([])
  })

  it('should tolerate a non object input when opening a new tab', () => {
    const store = new TabsStore()
    expect(store.goto('/a', null as unknown as { title: string })).toBe('t1')
  })
})

describe('TabsStore · maxTabsPerPane', () => {
  it('should drop the oldest non pinned tab when the pane is full', () => {
    const store = new TabsStore({ maxTabsPerPane: 2 })
    store.open({ title: 'A' })
    store.open({ title: 'B' })
    store.open({ title: 'C' })
    expect(store.getSnapshot().order).toEqual(['t2', 't3'])
    expect(store.getTab('t1')).toBeUndefined()
  })

  it('should emit tab-close with reason api when a tab is dropped', () => {
    const store = new TabsStore({ maxTabsPerPane: 1 })
    store.open({ title: 'A' })
    const spy = vi.fn()
    store.on('tab-close', spy)
    store.open({ title: 'B' })
    expect(spy).toHaveBeenCalledTimes(1)
    expect(spy.mock.calls[0][0]).toMatchObject({ tabId: 't1', paneId: 'p1', reason: 'api' })
    expect(spy.mock.calls[0][0].tab.title).toBe('A')
  })

  it('should bump the revision only once when a tab is dropped', () => {
    const store = new TabsStore({ maxTabsPerPane: 1 })
    store.open({ title: 'A' })
    const rev = store.getSnapshot().rev
    store.open({ title: 'B' })
    expect(store.getSnapshot().rev).toBe(rev + 1)
  })

  it('should never drop a pinned tab when the pane is full', () => {
    const store = new TabsStore({ maxTabsPerPane: 2, tabs: [{ title: 'P', pinned: true }] })
    store.open({ title: 'A' })
    store.open({ title: 'B' })
    expect(store.getSnapshot().order).toEqual(['t1', 't3'])
    expect(store.getTab('t2')).toBeUndefined()
  })

  it('should never drop the tab that was just opened', () => {
    const store = new TabsStore({ maxTabsPerPane: 1 })
    store.open({ title: 'A' })
    store.open({ title: 'B' })
    expect(store.getSnapshot().order).toEqual(['t2'])
  })

  it('should keep every pinned tab when all tabs are pinned', () => {
    const store = new TabsStore({ maxTabsPerPane: 1 })
    store.open({ title: 'P1', pinned: true })
    store.open({ title: 'P2', pinned: true })
    expect(store.getSnapshot().order).toEqual(['t1', 't2'])
  })

  it('should treat an invalid maxTabsPerPane as unlimited', () => {
    for (const max of [0, -1, Number.NaN, 1.5]) {
      const store = new TabsStore({ maxTabsPerPane: max })
      store.open({ title: 'A' })
      store.open({ title: 'B' })
      store.open({ title: 'C' })
      expect(store.getSnapshot().order).toEqual(['t1', 't2', 't3'])
    }
  })

  it('should only apply the limit to the pane the tab was opened into', () => {
    const store = new TabsStore({ maxTabsPerPane: 2, tabs: [{ title: 'A' }, { title: 'B' }] })
    store.split({ paneId: 'p1', edge: 'right', tabId: 't2' })
    store.open({ title: 'C', paneId: 'p1' })
    store.open({ title: 'D', paneId: 'p1' })
    expect(store.getPane('p1')?.tabs).toEqual(['t3', 't4'])
    expect(store.getPane('p2')?.tabs).toEqual(['t2'])
  })
})
