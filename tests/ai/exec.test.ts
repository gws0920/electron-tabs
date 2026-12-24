/**
 * ai/exec · 单入口命令执行的契约测试
 *
 * 覆盖：每个命令的成功 / 失败路径、参数校验、目标不存在、rev 语义，以及「永不抛异常」。
 */

import { describe, expect, it, vi } from 'vitest'
import { exec } from '../../src/ai/exec'
import { getManifest } from '../../src/ai/manifest'
import { TabsStore } from '../../src/core'
import type { TabsCommand, TabsCommandResult, TabsSnapshot } from '../../src/types'

/** 三标签、单面板的初始 store */
const store3 = (): TabsStore =>
  new TabsStore({ tabs: [{ title: 'A', url: '/a' }, { title: 'B', url: '/b' }, { title: 'C', url: '/c' }] })

/** 左右分屏后的 store：p1 = [t1, t2]，p2 = [t3] */
const storeSplit = (): TabsStore => {
  const store = store3()
  store.split({ paneId: 'p1', edge: 'right', tabId: 't3' })
  return store
}

const cmd = (command: TabsCommand): TabsCommandResult => exec(store3(), command)

/* ------------------------------------------------------------------ */

describe('ai/exec · 结果形状', () => {
  it('should return ok with data and rev when a command succeeds', () => {
    const result = cmd({ type: 'activate', tabId: 't1' })
    expect(result.ok).toBe(true)
    expect(result.error).toBeUndefined()
    expect(result.data).toBeDefined()
    expect(typeof result.rev).toBe('number')
  })

  it('should return an error and no data when a command fails', () => {
    const result = cmd({ type: 'close', tabId: 'nope' })
    expect(result.ok).toBe(false)
    expect(result.data).toBeUndefined()
    expect(typeof result.error).toBe('string')
    expect(result.error).toContain('nope')
    expect(typeof result.rev).toBe('number')
  })

  it('should keep rev untouched when a command fails', () => {
    const store = store3()
    const before = store.getSnapshot().rev
    expect(exec(store, { type: 'close', tabId: 'nope' }).rev).toBe(before)
    expect(exec(store, { type: 'split', paneId: 'nope', edge: 'left', tabId: 't1' }).rev).toBe(before)
    expect(store.getSnapshot().rev).toBe(before)
  })

  it('should return the rev after the change when a command mutates the state', () => {
    const store = store3()
    const before = store.getSnapshot().rev
    const result = exec(store, { type: 'set-title', tabId: 't1', title: 'X' })
    expect(result.rev).toBe(before + 1)
    expect(result.rev).toBe(store.getSnapshot().rev)
  })

  it('should return the unchanged rev when a command is a no-op', () => {
    const store = store3()
    const before = store.getSnapshot().rev
    const result = exec(store, { type: 'set-title', tabId: 't1', title: 'A' })
    expect(result.ok).toBe(true)
    expect(result.rev).toBe(before)
  })
})

describe('ai/exec · 命令与参数校验', () => {
  it('should reject an unknown command when the type is not in the manifest', () => {
    const result = exec(store3(), { type: 'explode' } as unknown as TabsCommand)
    expect(result.ok).toBe(false)
    expect(result.error).toContain('explode')
    expect(result.error).toContain('open')
  })

  it('should reject a command that is not an object', () => {
    for (const bad of [null, undefined, 'close', 42, [], true]) {
      const result = exec(store3(), bad as unknown as TabsCommand)
      expect(result.ok).toBe(false)
      expect(typeof result.error).toBe('string')
    }
  })

  it('should reject a command without a type field', () => {
    const result = exec(store3(), {} as unknown as TabsCommand)
    expect(result.ok).toBe(false)
    expect(result.error).toContain('type')
  })

  it('should name the missing field when a required field is absent', () => {
    const result = exec(store3(), { type: 'close' } as unknown as TabsCommand)
    expect(result.ok).toBe(false)
    expect(result.error).toContain('tabId')
  })

  it('should name the field and the received type when a field has the wrong type', () => {
    const result = exec(store3(), { type: 'close', tabId: 42 } as unknown as TabsCommand)
    expect(result.ok).toBe(false)
    expect(result.error).toContain('tabId')
    expect(result.error).toContain('number')
  })

  it('should reject unknown fields when a command carries extra properties', () => {
    const result = exec(store3(), { type: 'close', tabId: 't1', paneId: 'p1' } as unknown as TabsCommand)
    expect(result.ok).toBe(false)
    expect(result.error).toContain('paneId')
  })

  it('should reject an empty command name when the type is an empty string', () => {
    const result = exec(store3(), { type: '' } as unknown as TabsCommand)
    expect(result.ok).toBe(false)
    expect(typeof result.error).toBe('string')
  })

  it('should reject an out-of-range ratio when resize gets a ratio outside 0.05 ~ 0.95', () => {
    for (const ratio of [0, 2, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      const result = exec(storeSplit(), { type: 'resize', splitId: 's1', ratio } as unknown as TabsCommand)
      expect(result.ok, `ratio=${String(ratio)}`).toBe(false)
      expect(result.error).toContain('ratio')
    }
  })

  it('should reject an illegal edge when split gets an unknown edge', () => {
    const result = exec(store3(), { type: 'split', paneId: 'p1', edge: 'middle', tabId: 't2' } as unknown as TabsCommand)
    expect(result.ok).toBe(false)
    expect(result.error).toContain('edge')
  })

  it('should reject an illegal layout when set-layout gets an unknown layout', () => {
    const result = exec(store3(), { type: 'set-layout', layout: 'diagonal' } as unknown as TabsCommand)
    expect(result.ok).toBe(false)
    expect(result.error).toContain('layout')
  })

  it('should reject an illegal progress when set-progress gets a value outside 0 ~ 1', () => {
    const result = exec(store3(), { type: 'set-progress', tabId: 't1', progress: 2 } as unknown as TabsCommand)
    expect(result.ok).toBe(false)
    expect(result.error).toContain('progress')
  })

  it('should reject an illegal badge when set-badge gets an unknown badge type', () => {
    const result = exec(store3(), {
      type: 'set-badge',
      tabId: 't1',
      badge: { type: 'ring' },
    } as unknown as TabsCommand)
    expect(result.ok).toBe(false)
    expect(result.error).toContain('badge')
  })

  it('should reject an unknown patch field when update carries a field outside TabState', () => {
    const result = exec(store3(), {
      type: 'update',
      tabId: 't1',
      patch: { nope: 1 },
    } as unknown as TabsCommand)
    expect(result.ok).toBe(false)
    expect(result.error).toContain('nope')
  })

  it('should reject a non-object patch when update gets a patch that is not an object', () => {
    const result = exec(store3(), { type: 'update', tabId: 't1', patch: 'x' } as unknown as TabsCommand)
    expect(result.ok).toBe(false)
    expect(result.error).toContain('patch')
  })
})

describe('ai/exec · open', () => {
  it('should return the new tab id when a tab is opened', () => {
    const store = store3()
    const result = exec(store, { type: 'open', title: 'D', url: '/d' })
    expect(result.ok).toBe(true)
    expect(result.data).toEqual({ tabId: 't4', reused: false })
    expect(store.getSnapshot().order).toEqual(['t1', 't2', 't3', 't4'])
  })

  it('should report reuse when open hits an existing tab with the same url', () => {
    const store = store3()
    const result = exec(store, { type: 'open', url: '/a', title: 'A2' })
    expect(result.ok).toBe(true)
    expect(result.data).toEqual({ tabId: 't1', reused: true })
    expect(store.getSnapshot().order).toEqual(['t1', 't2', 't3'])
  })

  it('should force a new tab when dedupe is false', () => {
    const store = store3()
    const result = exec(store, { type: 'open', url: '/a', dedupe: false })
    expect(result.data).toEqual({ tabId: 't4', reused: false })
  })

  it('should open into the given pane without activating it when activate is false', () => {
    const store = storeSplit()
    const result = exec(store, { type: 'open', title: 'D', paneId: 'p1', activate: false })
    expect(result.ok).toBe(true)
    expect(store.getPane('p1')?.tabs).toEqual(['t1', 't2', 't4'])
    expect(store.getSnapshot().activePaneId).toBe('p2')
  })

  it('should fail when the target pane does not exist', () => {
    const result = exec(store3(), { type: 'open', title: 'D', paneId: 'p9' })
    expect(result.ok).toBe(false)
    expect(result.error).toContain('p9')
  })

  it('should fail when a field has the wrong type', () => {
    expect(exec(store3(), { type: 'open', title: 42 } as unknown as TabsCommand).ok).toBe(false)
    expect(exec(store3(), { type: 'open', pinned: 'yes' } as unknown as TabsCommand).ok).toBe(false)
    expect(exec(store3(), { type: 'open', meta: 42 } as unknown as TabsCommand).ok).toBe(false)
  })

  it('should accept a free-form meta object when open carries custom data', () => {
    const store = store3()
    const result = exec(store, { type: 'open', title: 'D', meta: { nested: { n: 1 } } })
    expect(result.ok).toBe(true)
    expect(store.getTab('t4')?.meta).toEqual({ nested: { n: 1 } })
  })
})

describe('ai/exec · close / close-others / close-all', () => {
  it('should close the tab when close targets an existing tab', () => {
    const store = store3()
    expect(exec(store, { type: 'close', tabId: 't1' })).toMatchObject({ ok: true, data: { tabId: 't1' } })
    expect(store.getSnapshot().order).toEqual(['t2', 't3'])
  })

  it('should explain why when the tab cannot be closed', () => {
    const store = new TabsStore({ tabs: [{ title: 'P', pinned: true }, { title: 'A', closable: false }] })
    const pinned = exec(store, { type: 'close', tabId: 't1' })
    expect(pinned.ok).toBe(false)
    expect(pinned.error).toContain('t1')
    const locked = exec(store, { type: 'close', tabId: 't2' })
    expect(locked.ok).toBe(false)
    expect(locked.error).toContain('t2')
    expect(store.getSnapshot().order).toEqual(['t1', 't2'])
  })

  it('should fail when the tab does not exist', () => {
    const result = exec(store3(), { type: 'close', tabId: 't9' })
    expect(result.ok).toBe(false)
    expect(result.error).toContain('t9')
  })

  it('should return the closed ids when close-others runs', () => {
    const store = store3()
    const result = exec(store, { type: 'close-others', tabId: 't2' })
    expect(result.ok).toBe(true)
    expect(result.data).toEqual({ tabId: 't2', closed: ['t1', 't3'] })
  })

  it('should succeed with an empty list when close-others has nothing to close', () => {
    const store = new TabsStore({ tabs: [{ title: 'A' }] })
    const result = exec(store, { type: 'close-others', tabId: 't1' })
    expect(result.ok).toBe(true)
    expect(result.data).toEqual({ tabId: 't1', closed: [] })
  })

  it('should fail when close-others targets an unknown tab', () => {
    const result = exec(store3(), { type: 'close-others', tabId: 't9' })
    expect(result.ok).toBe(false)
    expect(result.error).toContain('t9')
  })

  it('should close every closable tab when close-all has no pane', () => {
    const store = storeSplit()
    const result = exec(store, { type: 'close-all' })
    expect(result.ok).toBe(true)
    expect(result.data).toEqual({ paneId: null, closed: ['t1', 't2', 't3'] })
  })

  it('should only close the given pane when close-all carries a paneId', () => {
    const store = storeSplit()
    const result = exec(store, { type: 'close-all', paneId: 'p1' })
    expect(result.data).toEqual({ paneId: 'p1', closed: ['t1', 't2'] })
    expect(store.getSnapshot().order).toEqual(['t3'])
  })

  it('should fail when close-all targets an unknown pane', () => {
    const result = exec(store3(), { type: 'close-all', paneId: 'p9' })
    expect(result.ok).toBe(false)
    expect(result.error).toContain('p9')
  })
})

describe('ai/exec · activate / update / set-*', () => {
  it('should activate the tab when activate targets an existing tab', () => {
    const store = storeSplit()
    const result = exec(store, { type: 'activate', tabId: 't1' })
    expect(result).toMatchObject({ ok: true, data: { tabId: 't1' } })
    expect(store.getSnapshot().activePaneId).toBe('p1')
  })

  it('should fail when activate targets an unknown tab', () => {
    expect(exec(store3(), { type: 'activate', tabId: 't9' }).ok).toBe(false)
  })

  it('should apply the patch when update carries valid fields', () => {
    const store = store3()
    const result = exec(store, { type: 'update', tabId: 't1', patch: { title: 'A2', loading: true } })
    expect(result).toMatchObject({ ok: true, data: { tabId: 't1' } })
    expect(store.getTab('t1')).toMatchObject({ title: 'A2', loading: true })
  })

  it('should fail when update targets an unknown tab', () => {
    expect(exec(store3(), { type: 'update', tabId: 't9', patch: { title: 'x' } }).ok).toBe(false)
  })

  it('should fail when a patch field has the wrong type', () => {
    const result = exec(store3(), { type: 'update', tabId: 't1', patch: { title: 42 } } as unknown as TabsCommand)
    expect(result.ok).toBe(false)
    expect(result.error).toContain('title')
  })

  it('should set the title when set-title runs', () => {
    const store = store3()
    expect(exec(store, { type: 'set-title', tabId: 't1', title: '首页' })).toMatchObject({ ok: true })
    expect(store.getTab('t1')?.title).toBe('首页')
  })

  it('should set loading when set-loading runs', () => {
    const store = store3()
    expect(exec(store, { type: 'set-loading', tabId: 't1', loading: true })).toMatchObject({ ok: true })
    expect(store.getTab('t1')?.loading).toBe(true)
  })

  it('should set and clear progress when set-progress runs', () => {
    const store = store3()
    expect(exec(store, { type: 'set-progress', tabId: 't1', progress: 0.5 })).toMatchObject({ ok: true })
    expect(store.getTab('t1')?.progress).toBe(0.5)
    expect(exec(store, { type: 'set-progress', tabId: 't1', progress: null })).toMatchObject({ ok: true })
    expect(store.getTab('t1')?.progress).toBeNull()
  })

  it('should set and clear the badge when set-badge runs', () => {
    const store = store3()
    const result = exec(store, { type: 'set-badge', tabId: 't1', badge: { type: 'count', n: 3, tone: 'danger' } })
    expect(result.ok).toBe(true)
    expect(store.getTab('t1')?.badge).toEqual({ type: 'count', n: 3, tone: 'danger' })
    expect(exec(store, { type: 'set-badge', tabId: 't1', badge: null })).toMatchObject({ ok: true })
    expect(store.getTab('t1')?.badge).toBeNull()
  })

  it('should pin and unpin a tab when set-pinned runs', () => {
    const store = store3()
    expect(exec(store, { type: 'set-pinned', tabId: 't3', pinned: true })).toMatchObject({ ok: true })
    expect(store.getSnapshot().order).toEqual(['t3', 't1', 't2'])
    expect(exec(store, { type: 'set-pinned', tabId: 't3', pinned: false })).toMatchObject({ ok: true })
    // 取消固定不会把标签送回原位：它只是不再被强制排到最前
    expect(store.getTab('t3')?.pinned).toBe(false)
    expect(store.getSnapshot().order).toEqual(['t3', 't1', 't2'])
  })

  it('should fail for every set-* command when the tab does not exist', () => {
    const store = store3()
    expect(exec(store, { type: 'set-title', tabId: 't9', title: 'x' }).ok).toBe(false)
    expect(exec(store, { type: 'set-loading', tabId: 't9', loading: true }).ok).toBe(false)
    expect(exec(store, { type: 'set-progress', tabId: 't9', progress: 0.1 }).ok).toBe(false)
    expect(exec(store, { type: 'set-badge', tabId: 't9', badge: null }).ok).toBe(false)
    expect(exec(store, { type: 'set-pinned', tabId: 't9', pinned: true }).ok).toBe(false)
  })
})

describe('ai/exec · move / split / close-pane / resize / set-layout', () => {
  it('should report the new location when move runs', () => {
    const store = storeSplit()
    const result = exec(store, { type: 'move', tabId: 't1', paneId: 'p2', index: 0 })
    expect(result.ok).toBe(true)
    expect(result.data).toEqual({ tabId: 't1', paneId: 'p2', index: 0 })
  })

  it('should fail when move targets an unknown tab or pane', () => {
    expect(exec(store3(), { type: 'move', tabId: 't9' }).ok).toBe(false)
    expect(exec(store3(), { type: 'move', tabId: 't1', paneId: 'p9' }).ok).toBe(false)
  })

  it('should reject a negative index when move gets an out-of-range index', () => {
    const result = exec(store3(), { type: 'move', tabId: 't1', index: -1 })
    expect(result.ok).toBe(false)
    expect(result.error).toContain('index')
  })

  it('should return the new pane and split id when split runs', () => {
    const store = store3()
    const result = exec(store, { type: 'split', paneId: 'p1', edge: 'right', tabId: 't3' })
    expect(result.ok).toBe(true)
    expect(result.data).toEqual({ paneId: 'p2', splitId: 's1' })
  })

  it('should fail when split does not carry a tabId', () => {
    const result = exec(store3(), { type: 'split', paneId: 'p1', edge: 'right' } as unknown as TabsCommand)
    expect(result.ok).toBe(false)
    expect(result.error).toContain('tabId')
  })

  it('should fail when the source pane only holds that one tab', () => {
    const store = new TabsStore({ tabs: [{ title: 'A' }] })
    const result = exec(store, { type: 'split', paneId: 'p1', edge: 'right', tabId: 't1' })
    expect(result.ok).toBe(false)
    expect(result.error).toContain('t1')
  })

  it('should fail when split targets an unknown pane or tab', () => {
    expect(exec(store3(), { type: 'split', paneId: 'p9', edge: 'right', tabId: 't2' }).ok).toBe(false)
    expect(exec(store3(), { type: 'split', paneId: 'p1', edge: 'right', tabId: 't9' }).ok).toBe(false)
  })

  it('should reject an out-of-range ratio when split carries an illegal ratio', () => {
    const result = exec(store3(), { type: 'split', paneId: 'p1', edge: 'right', tabId: 't2', ratio: 3 })
    expect(result.ok).toBe(false)
    expect(result.error).toContain('ratio')
  })

  it('should return the closed tabs when close-pane runs', () => {
    const store = storeSplit()
    const result = exec(store, { type: 'close-pane', paneId: 'p2' })
    expect(result.ok).toBe(true)
    expect(result.data).toEqual({ paneId: 'p2', closed: ['t3'] })
    expect(store.getPane('p2')).toBeUndefined()
  })

  it('should fail when close-pane targets an unknown pane', () => {
    expect(exec(store3(), { type: 'close-pane', paneId: 'p9' }).ok).toBe(false)
  })

  it('should return the applied ratio when resize runs', () => {
    const store = storeSplit()
    const result = exec(store, { type: 'resize', splitId: 's1', ratio: 0.7 })
    expect(result.ok).toBe(true)
    expect(result.data).toEqual({ splitId: 's1', ratio: 0.7 })
  })

  it('should fail when resize targets an unknown split', () => {
    const result = exec(store3(), { type: 'resize', splitId: 's9', ratio: 0.5 })
    expect(result.ok).toBe(false)
    expect(result.error).toContain('s9')
  })

  it('should switch the layout when set-layout runs', () => {
    const store = store3()
    const result = exec(store, { type: 'set-layout', layout: 'side' })
    expect(result).toMatchObject({ ok: true, data: { layout: 'side' } })
    expect(store.getSnapshot().layout).toBe('side')
  })
})

describe('ai/exec · goto / tear-off / get-state', () => {
  it('should activate the existing tab when goto hits an open url', () => {
    const store = store3()
    const result = exec(store, { type: 'goto', url: '/b' })
    expect(result.ok).toBe(true)
    expect(result.data).toEqual({ tabId: 't2', reused: true })
  })

  it('should open a new tab when goto gets an unknown url', () => {
    const store = store3()
    const result = exec(store, { type: 'goto', url: '/z', title: 'Z' })
    expect(result.ok).toBe(true)
    expect(result.data).toEqual({ tabId: 't4', reused: false })
    expect(store.getTab('t4')?.title).toBe('Z')
  })

  it('should fail when goto gets an empty url', () => {
    const result = exec(store3(), { type: 'goto', url: '' })
    expect(result.ok).toBe(false)
    expect(result.error).toContain('url')
  })

  it('should emit a tear-off request without changing the state', () => {
    const store = store3()
    const spy = vi.fn()
    store.on('tear-off', spy)
    const before = store.getSnapshot()
    const result = exec(store, { type: 'tear-off', tabId: 't1', x: 10, y: 20 })
    expect(result.ok).toBe(true)
    expect(result.data).toEqual({ tabId: 't1', x: 10, y: 20 })
    expect(spy).toHaveBeenCalledTimes(1)
    expect(store.getSnapshot()).toEqual(before)
  })

  it('should default the coordinates to zero when tear-off omits them', () => {
    const store = store3()
    const result = exec(store, { type: 'tear-off', tabId: 't1' })
    expect(result.data).toEqual({ tabId: 't1', x: 0, y: 0 })
  })

  it('should fail when tear-off targets an unknown tab', () => {
    const store = store3()
    const spy = vi.fn()
    store.on('tear-off', spy)
    expect(exec(store, { type: 'tear-off', tabId: 't9' }).ok).toBe(false)
    expect(spy).not.toHaveBeenCalled()
  })

  it('should return the snapshot when get-state runs', () => {
    const store = store3()
    const result = exec(store, { type: 'get-state' })
    expect(result.ok).toBe(true)
    expect(result.data).toEqual(store.getSnapshot())
    expect(result.rev).toBe(store.getSnapshot().rev)
  })

  it('should return a frozen snapshot when get-state runs', () => {
    const result = exec(store3(), { type: 'get-state' })
    const snapshot = result.data as TabsSnapshot
    expect(Object.isFrozen(snapshot)).toBe(true)
    expect(Object.isFrozen(snapshot.tabs)).toBe(true)
    expect(() => {
      ;(snapshot.tabs as Record<string, unknown>).t9 = {}
    }).toThrow()
  })

  it('should reject extra fields when get-state carries parameters', () => {
    const result = exec(store3(), { type: 'get-state', tabId: 't1' } as unknown as TabsCommand)
    expect(result.ok).toBe(false)
    expect(result.error).toContain('tabId')
  })
})

describe('ai/exec · 永不抛异常', () => {
  it('should never throw when the command is garbage', () => {
    const store = store3()
    const garbage: unknown[] = [
      null,
      undefined,
      0,
      -1,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      '',
      'close',
      true,
      false,
      [],
      [1, 2],
      {},
      { type: '' },
      { type: 42 },
      { type: 'close' },
      { type: 'close', tabId: null },
      { type: 'close', tabId: {} },
      { type: 'open', url: {}, title: [], pinned: 1, activate: 'x', paneId: 3, dedupe: 'no', meta: [] },
      { type: 'split', paneId: 'p1', edge: 'right' },
      { type: 'split', paneId: 'p1', edge: 'right', tabId: 't1', ratio: 'half' },
      { type: 'resize', splitId: 's1', ratio: null },
      { type: 'set-badge', tabId: 't1', badge: 'dot' },
      { type: 'set-badge', tabId: 't1', badge: { type: 'count', n: 'many' } },
      { type: 'set-badge', tabId: 't1', badge: { type: 'count', n: 1, tone: 'rainbow' } },
      { type: 'update', tabId: 't1', patch: null },
      { type: 'update', tabId: 't1', patch: [] },
      { type: 'update', tabId: 't1', patch: { badge: { type: 'dot', tone: 1 } } },
      { type: 'move', tabId: 't1', index: 'first' },
      { type: 'goto', url: null },
      { type: 'tear-off', tabId: 't1', x: 'a', y: {} },
      { type: 'set-layout', layout: null },
      { type: 'set-progress', tabId: 't1', progress: 'half' },
      { type: 'get-state', extra: 1 },
      { type: 'toString' },
      { type: '__proto__' },
      Object.create(null),
    ]
    for (const input of garbage) {
      let result: TabsCommandResult | undefined
      expect(() => {
        result = exec(store, input as TabsCommand)
      }, `输入 ${JSON.stringify(input) ?? String(input)} 抛异常了`).not.toThrow()
      expect(result!.ok).toBe(false)
      expect(typeof result!.error).toBe('string')
      expect(result!.error!.length).toBeGreaterThan(0)
      expect(typeof result!.rev).toBe('number')
    }
    expect(store.getSnapshot()).toEqual(store3().getSnapshot())
  })

  it('should never throw when the store itself is unusable', () => {
    for (const bad of [null, undefined, {}, 42, 'store']) {
      let result: TabsCommandResult | undefined
      expect(() => {
        result = exec(bad as unknown as TabsStore, { type: 'get-state' })
      }).not.toThrow()
      expect(result!.ok).toBe(false)
      expect(typeof result!.error).toBe('string')
      expect(result!.rev).toBe(0)
    }
  })

  it('should report an error when the store throws while executing', () => {
    const broken = {
      getSnapshot: () => {
        throw new Error('boom')
      },
      on: () => () => {},
    }
    let result: TabsCommandResult | undefined
    expect(() => {
      result = exec(broken as unknown as TabsStore, { type: 'close', tabId: 't1' })
    }).not.toThrow()
    expect(result!.ok).toBe(false)
    expect(result!.error).toContain('boom')
  })

  it('should execute every manifest command when a valid sample of each type is sent', () => {
    const samples: Record<string, { store: () => TabsStore; command: TabsCommand }> = {
      open: { store: store3, command: { type: 'open', title: 'D' } },
      close: { store: store3, command: { type: 'close', tabId: 't1' } },
      'close-others': { store: store3, command: { type: 'close-others', tabId: 't1' } },
      'close-all': { store: store3, command: { type: 'close-all' } },
      activate: { store: store3, command: { type: 'activate', tabId: 't1' } },
      update: { store: store3, command: { type: 'update', tabId: 't1', patch: { title: 'X' } } },
      'set-title': { store: store3, command: { type: 'set-title', tabId: 't1', title: 'X' } },
      'set-loading': { store: store3, command: { type: 'set-loading', tabId: 't1', loading: true } },
      'set-progress': { store: store3, command: { type: 'set-progress', tabId: 't1', progress: 0.5 } },
      'set-badge': { store: store3, command: { type: 'set-badge', tabId: 't1', badge: { type: 'dot' } } },
      'set-pinned': { store: store3, command: { type: 'set-pinned', tabId: 't1', pinned: true } },
      move: { store: store3, command: { type: 'move', tabId: 't1', index: 1 } },
      split: { store: store3, command: { type: 'split', paneId: 'p1', edge: 'right', tabId: 't3' } },
      'close-pane': { store: store3, command: { type: 'close-pane', paneId: 'p1' } },
      resize: { store: storeSplit, command: { type: 'resize', splitId: 's1', ratio: 0.7 } },
      'set-layout': { store: store3, command: { type: 'set-layout', layout: 'side' } },
      goto: { store: store3, command: { type: 'goto', url: '/z' } },
      'tear-off': { store: store3, command: { type: 'tear-off', tabId: 't1' } },
      'get-state': { store: store3, command: { type: 'get-state' } },
    }

    const manifestTypes = getManifest().commands.map(c => c.type)
    expect(Object.keys(samples).sort()).toEqual([...manifestTypes].sort())

    for (const [type, sample] of Object.entries(samples)) {
      const result = exec(sample.store(), sample.command)
      expect(result.ok, `命令 ${type} 应成功：${result.error ?? ''}`).toBe(true)
      expect(typeof result.rev).toBe('number')
    }
  })
})
