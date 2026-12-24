/**
 * 主进程集成层（src/electron/main.ts）测试
 *
 * 覆盖：通道常量、窗口注册/注销、tear-off、状态上报与恢复、
 * payload 运行时校验、dispose 之后不再响应。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { TabState, TabsSnapshot } from '../../src/types'
import { BrowserWindow, ipcMain, mockState, resetElectronMock } from './__mocks__/electron'
import {
  TABS_IPC,
  createTabsIpcChannels,
  createTabsWindowManager,
  isTabState,
  isTabsSnapshot,
  type TabsCreateWindowContext,
  type TabsWindowManagerOptions,
} from '../../src/electron/main'

/* ------------------------------------------------------------------ */
/* 夹具                                                                */
/* ------------------------------------------------------------------ */

function makeTab(overrides: Partial<TabState> = {}): TabState {
  return { id: 't1', title: '首页', ...overrides }
}

function makeSnapshot(overrides: Partial<TabsSnapshot> = {}): TabsSnapshot {
  return {
    rev: 1,
    layout: 'top',
    tabs: { t1: makeTab() },
    root: { type: 'pane', id: 'p1', tabs: ['t1'], activeId: 't1' },
    activePaneId: 'p1',
    order: ['t1'],
    ...overrides,
  }
}

const pane = { type: 'pane', id: 'p1', tabs: ['t1'], activeId: 't1' } as const

interface Harness {
  manager: ReturnType<typeof createTabsWindowManager>
  created: Array<{ ctx: TabsCreateWindowContext; window: BrowserWindow }>
  onWindowCreated: ReturnType<typeof vi.fn>
  onWindowClosed: ReturnType<typeof vi.fn>
  onTearOff: ReturnType<typeof vi.fn>
  onError: ReturnType<typeof vi.fn>
}

function createHarness(options: Partial<TabsWindowManagerOptions> = {}): Harness {
  const created: Array<{ ctx: TabsCreateWindowContext; window: BrowserWindow }> = []
  const onWindowCreated = vi.fn()
  const onWindowClosed = vi.fn()
  const onTearOff = vi.fn()
  const onError = vi.fn()
  const manager = createTabsWindowManager({
    createWindow: (ctx) => {
      const window = new BrowserWindow()
      created.push({ ctx, window })
      return window
    },
    onWindowCreated,
    onWindowClosed,
    onTearOff,
    onError,
    ...options,
  })
  return { manager, created, onWindowCreated, onWindowClosed, onTearOff, onError }
}

/* eslint-disable @typescript-eslint/no-explicit-any */
async function invoke(channel: string, sender: unknown, payload?: unknown): Promise<any> {
  return (await ipcMain.__invoke(channel, { sender }, payload)) as any
}

async function requestState(sender: unknown): Promise<any> {
  return (await ipcMain.__invoke(TABS_IPC.requestState, { sender })) as any
}

beforeEach(() => {
  resetElectronMock()
})

/* ------------------------------------------------------------------ */
/* 通道常量                                                            */
/* ------------------------------------------------------------------ */

describe('TABS_IPC', () => {
  it('should use the et-tabs prefix when no prefix is configured', () => {
    expect(TABS_IPC).toEqual({
      prefix: 'et-tabs',
      tearOff: 'et-tabs:tear-off',
      reportState: 'et-tabs:report-state',
      requestState: 'et-tabs:request-state',
      restore: 'et-tabs:restore-state',
    })
    expect(Object.isFrozen(TABS_IPC)).toBe(true)
  })

  it('should build channels with a custom prefix when a prefix is configured', () => {
    expect(createTabsIpcChannels('my-app')).toEqual({
      prefix: 'my-app',
      tearOff: 'my-app:tear-off',
      reportState: 'my-app:report-state',
      requestState: 'my-app:request-state',
      restore: 'my-app:restore-state',
    })
  })

  it('should throw when the prefix contains illegal characters', () => {
    expect(() => createTabsIpcChannels('bad prefix')).toThrow()
    expect(() => createTabsIpcChannels('')).toThrow()
  })

  it('should register handlers on custom channels when the manager uses a custom prefix', () => {
    const { manager } = createHarness({ prefix: 'my-app' })
    expect(ipcMain.__hasHandler('my-app:tear-off')).toBe(true)
    expect(ipcMain.__hasHandler('my-app:report-state')).toBe(true)
    expect(ipcMain.__hasHandler('my-app:request-state')).toBe(true)
    expect(ipcMain.__hasHandler(TABS_IPC.tearOff)).toBe(false)
    manager.dispose()
  })
})

/* ------------------------------------------------------------------ */
/* 运行时校验器                                                        */
/* ------------------------------------------------------------------ */

describe('payload 校验器', () => {
  it('should accept a tab state when every field matches the contract', () => {
    expect(isTabState(makeTab())).toBe(true)
    expect(isTabState(makeTab({ pinned: true, progress: 0.5, badge: { type: 'count', n: 3 } }))).toBe(true)
    expect(isTabState(makeTab({ progress: null, badge: null }))).toBe(true)
    expect(isTabState({ id: 't1' })).toBe(false)
    expect(isTabState({ id: '', title: 'x' })).toBe(false)
    expect(isTabState({ id: 't1', title: 1 })).toBe(false)
    expect(isTabState({ id: 't1', title: 'x', progress: 'half' })).toBe(false)
    expect(isTabState(null)).toBe(false)
    expect(isTabState([])).toBe(false)
  })

  it('should accept a snapshot when the structure matches the contract', () => {
    expect(isTabsSnapshot(makeSnapshot())).toBe(true)
    expect(isTabsSnapshot(makeSnapshot({ activePaneId: null }))).toBe(true)
    expect(isTabsSnapshot({})).toBe(false)
    expect(isTabsSnapshot(null)).toBe(false)
  })
})

/* ------------------------------------------------------------------ */
/* tear-off                                                            */
/* ------------------------------------------------------------------ */

describe('tear-off', () => {
  it('should create a window and hand over the tab when the tear-off payload is valid', async () => {
    const { manager, created, onWindowCreated, onTearOff } = createHarness()
    const source = new BrowserWindow()
    manager.registerWindow(source)

    const tab = makeTab({ id: 't9', title: '被拖出的标签' })
    const result = await invoke(TABS_IPC.tearOff, source.webContents, { tabId: 't9', tab, x: 120, y: 48 })

    expect(result).toEqual({ ok: true, windowId: created[0].window.id })
    expect(created).toHaveLength(1)
    expect(created[0].ctx).toMatchObject({ tabId: 't9', x: 120, y: 48, fromWindowId: source.id })
    expect(created[0].ctx.tab).toEqual(tab)
    // 交给宿主的标签是冻结副本，不是渲染进程传上来的原对象
    expect(created[0].ctx.tab).not.toBe(tab)
    expect(Object.isFrozen(created[0].ctx.tab)).toBe(true)
    expect(manager.hasWindow(created[0].window.id)).toBe(true)
    expect(manager.getPendingTabs(created[0].window.id)).toEqual([tab])

    // 宿主注册的窗口 + tear-off 新建的窗口各回调一次
    expect(onWindowCreated).toHaveBeenCalledTimes(2)
    expect(onWindowCreated.mock.calls[1][0]).toMatchObject({
      windowId: created[0].window.id,
      tab,
    })
    expect(onTearOff).toHaveBeenCalledTimes(1)
    expect(onTearOff.mock.calls[0][0]).toMatchObject({
      ok: true,
      windowId: created[0].window.id,
      tabId: 't9',
      fromWindowId: source.id,
    })

    // 主动把标签状态推给新窗口（渲染进程可能还没准备好，requestState 也能兜底）
    const sends = mockState.webContentsSends.filter((s) => s.windowId === created[0].window.id)
    expect(sends).toHaveLength(1)
    expect(sends[0].channel).toBe(TABS_IPC.restore)
    const pushed = sends[0].args[0] as any
    expect(pushed).toMatchObject({ windowId: created[0].window.id, tabs: [tab] })
    expect(Object.isFrozen(pushed)).toBe(true)
    expect(Object.isFrozen(pushed.tabs[0])).toBe(true)

    manager.dispose()
  })

  it('should still create a window when the sender window is not registered', async () => {
    const { manager, created } = createHarness()
    const stranger = new BrowserWindow()
    const result = await invoke(TABS_IPC.tearOff, stranger.webContents, {
      tabId: 't1',
      tab: makeTab(),
      x: 0,
      y: 0,
    })
    expect(result).toEqual({ ok: true, windowId: created[0].window.id })
    expect(created[0].ctx.fromWindowId).toBeNull()
    manager.dispose()
  })

  it('should return ok:false when createWindow throws', async () => {
    const { manager, onTearOff } = createHarness({
      createWindow: () => {
        throw new Error('窗口创建失败')
      },
    })
    const source = new BrowserWindow()
    manager.registerWindow(source)

    const result = await invoke(TABS_IPC.tearOff, source.webContents, {
      tabId: 't1',
      tab: makeTab(),
      x: 0,
      y: 0,
    })

    expect(result.ok).toBe(false)
    expect(result.error).toContain('窗口创建失败')
    expect(onTearOff).toHaveBeenCalledTimes(1)
    expect(onTearOff.mock.calls[0][0]).toMatchObject({ ok: false })
    manager.dispose()
  })

  const invalidPayloads: Array<[string, unknown]> = [
    ['null', null],
    ['undefined', undefined],
    ['字符串', 'tear-off'],
    ['数组', []],
    ['缺少 tabId', { tab: makeTab(), x: 1, y: 2 }],
    ['tabId 不是字符串', { tabId: 1, tab: makeTab(), x: 1, y: 2 }],
    ['tabId 为空串', { tabId: '', tab: makeTab(), x: 1, y: 2 }],
    ['缺少 tab', { tabId: 't1', x: 1, y: 2 }],
    ['tab 缺少 title', { tabId: 't1', tab: { id: 't1' }, x: 1, y: 2 }],
    ['tabId 与 tab.id 不一致', { tabId: 't2', tab: makeTab(), x: 1, y: 2 }],
    ['x 不是数字', { tabId: 't1', tab: makeTab(), x: '1', y: 2 }],
    ['y 是 NaN', { tabId: 't1', tab: makeTab(), x: 1, y: Number.NaN }],
    ['x 是 Infinity', { tabId: 't1', tab: makeTab(), x: Number.POSITIVE_INFINITY, y: 2 }],
    ['progress 类型错误', { tabId: 't1', tab: { id: 't1', title: 'x', progress: 'half' }, x: 1, y: 2 }],
    ['badge 结构错误', { tabId: 't1', tab: { id: 't1', title: 'x', badge: { type: 'nope' } }, x: 1, y: 2 }],
  ]

  it.each(invalidPayloads)(
    'should reject tear-off without creating a window when payload is %s',
    async (_label, payload) => {
      const { manager, created, onTearOff } = createHarness()
      const source = new BrowserWindow()
      manager.registerWindow(source)

      const result = await invoke(TABS_IPC.tearOff, source.webContents, payload)

      expect(result.ok).toBe(false)
      expect(typeof result.error).toBe('string')
      expect(created).toHaveLength(0)
      expect(onTearOff).not.toHaveBeenCalled()
      manager.dispose()
    },
  )
})

/* ------------------------------------------------------------------ */
/* 状态上报与恢复                                                      */
/* ------------------------------------------------------------------ */

describe('状态上报与恢复', () => {
  it('should save the reported snapshot and return it when the window requests state', async () => {
    const { manager } = createHarness()
    const win = new BrowserWindow()
    manager.registerWindow(win)
    const snapshot = makeSnapshot({ rev: 7 })

    const ack = await invoke(TABS_IPC.reportState, win.webContents, { snapshot })
    expect(ack).toEqual({ ok: true, rev: 7 })

    const state = manager.getState(win.id)
    expect(state).toEqual(snapshot)
    expect(Object.isFrozen(state)).toBe(true)
    expect(Object.isFrozen(state!.tabs)).toBe(true)
    expect(Object.isFrozen(state!.root)).toBe(true)

    const restored = await requestState(win.webContents)
    expect(restored).toMatchObject({ ok: true, snapshot, tabs: [] })
    manager.dispose()
  })

  it('should accept a bare snapshot when the renderer reports without an envelope', async () => {
    const { manager } = createHarness()
    const win = new BrowserWindow()
    manager.registerWindow(win)
    const snapshot = makeSnapshot({ rev: 2 })

    const ack = await invoke(TABS_IPC.reportState, win.webContents, snapshot)
    expect(ack).toEqual({ ok: true, rev: 2 })
    expect(manager.getState(win.id)).toEqual(snapshot)
    manager.dispose()
  })

  it('should accept a split snapshot when the tree matches the contract', async () => {
    const { manager } = createHarness()
    const win = new BrowserWindow()
    manager.registerWindow(win)
    const snapshot = makeSnapshot({
      rev: 3,
      tabs: { t1: makeTab(), t2: makeTab({ id: 't2', title: '第二个' }) },
      root: {
        type: 'split',
        id: 's1',
        dir: 'row',
        ratio: 0.5,
        a: { type: 'pane', id: 'p1', tabs: ['t1'], activeId: 't1' },
        b: { type: 'pane', id: 'p2', tabs: ['t2'], activeId: null },
      },
      activePaneId: 'p2',
      order: ['t1', 't2'],
    })

    const ack = await invoke(TABS_IPC.reportState, win.webContents, { snapshot })
    expect(ack).toEqual({ ok: true, rev: 3 })
    expect(manager.getState(win.id)).toEqual(snapshot)
    manager.dispose()
  })

  it('should hand over pending tabs when a new window requests state before reporting', async () => {
    const { manager, created } = createHarness()
    const source = new BrowserWindow()
    manager.registerWindow(source)
    const tab = makeTab({ id: 't9', title: '被拖出的标签' })

    await invoke(TABS_IPC.tearOff, source.webContents, { tabId: 't9', tab, x: 0, y: 0 })
    const newWindow = created[0].window

    const first = await requestState(newWindow.webContents)
    expect(first).toMatchObject({ ok: true, snapshot: null, tabs: [tab] })
    // 重载后仍能再次拿到（不消费）
    const second = await requestState(newWindow.webContents)
    expect(second).toMatchObject({ ok: true, snapshot: null, tabs: [tab] })
    manager.dispose()
  })

  it('should drop pending tabs when the window reports a snapshot that already contains them', async () => {
    const { manager, created } = createHarness()
    const source = new BrowserWindow()
    manager.registerWindow(source)
    const tab = makeTab({ id: 't9', title: '被拖出的标签' })
    await invoke(TABS_IPC.tearOff, source.webContents, { tabId: 't9', tab, x: 0, y: 0 })
    const newWindow = created[0].window

    const snapshot: TabsSnapshot = {
      rev: 1,
      layout: 'top',
      tabs: { t9: tab },
      root: { type: 'pane', id: 'p1', tabs: ['t9'], activeId: 't9' },
      activePaneId: 'p1',
      order: ['t9'],
    }
    await invoke(TABS_IPC.reportState, newWindow.webContents, { snapshot })

    expect(manager.getPendingTabs(newWindow.id)).toEqual([])
    const restored = await requestState(newWindow.webContents)
    expect(restored).toMatchObject({ ok: true, snapshot, tabs: [] })
    manager.dispose()
  })

  it('should reject report and request when the window is not registered', async () => {
    const { manager } = createHarness()
    const stranger = new BrowserWindow()

    const report = await invoke(TABS_IPC.reportState, stranger.webContents, { snapshot: makeSnapshot() })
    expect(report.ok).toBe(false)
    expect(typeof report.error).toBe('string')

    const req = await requestState(stranger.webContents)
    expect(req).toMatchObject({ ok: false, snapshot: null, tabs: [] })
    expect(manager.getState(stranger.id)).toBeNull()
    manager.dispose()
  })

  const invalidSnapshots: Array<[string, unknown]> = [
    ['null', null],
    ['字符串', 'snapshot'],
    ['缺少 rev', { ...makeSnapshot(), rev: undefined }],
    ['rev 不是数字', { ...makeSnapshot(), rev: '1' }],
    ['layout 非法', { ...makeSnapshot(), layout: 'diagonal' }],
    ['tabs 不是对象', { ...makeSnapshot(), tabs: [] }],
    ['tab 结构非法', { ...makeSnapshot(), tabs: { t1: { id: 't1' } } }],
    ['tabs 的 key 与 tab.id 不一致', { ...makeSnapshot(), tabs: { t2: makeTab() } }],
    ['root 类型非法', { ...makeSnapshot(), root: { type: 'grid', id: 'g1' } }],
    ['面板引用不存在的标签', { ...makeSnapshot(), root: { type: 'pane', id: 'p1', tabs: ['t9'], activeId: null } }],
    ['activeId 不在面板内', { ...makeSnapshot(), root: { type: 'pane', id: 'p1', tabs: ['t1'], activeId: 't9' } }],
    ['order 引用不存在的标签', { ...makeSnapshot(), order: ['t9'] }],
    ['order 不是数组', { ...makeSnapshot(), order: 't1' }],
    ['activePaneId 类型非法', { ...makeSnapshot(), activePaneId: 1 }],
    ['split 的 ratio 非法', {
      ...makeSnapshot(),
      root: { type: 'split', id: 's1', dir: 'row', ratio: 'half', a: pane, b: pane },
    }],
    ['split 的 dir 非法', {
      ...makeSnapshot(),
      root: { type: 'split', id: 's1', dir: 'diag', ratio: 0.5, a: pane, b: pane },
    }],
    ['标签在树中重复出现', {
      ...makeSnapshot(),
      root: {
        type: 'split',
        id: 's1',
        dir: 'row',
        ratio: 0.5,
        a: { type: 'pane', id: 'p1', tabs: ['t1'], activeId: 't1' },
        b: { type: 'pane', id: 'p2', tabs: ['t1'], activeId: 't1' },
      },
    }],
  ]

  it.each(invalidSnapshots)(
    'should reject the state report when the snapshot is %s',
    async (_label, snapshot) => {
      const { manager } = createHarness()
      const win = new BrowserWindow()
      manager.registerWindow(win)

      const ack = await invoke(TABS_IPC.reportState, win.webContents, { snapshot })

      expect(ack.ok).toBe(false)
      expect(typeof ack.error).toBe('string')
      expect(manager.getState(win.id)).toBeNull()
      manager.dispose()
    },
  )

  it('should reject the state report when the payload contains a cycle', async () => {
    const { manager } = createHarness()
    const win = new BrowserWindow()
    manager.registerWindow(win)

    const snapshot = makeSnapshot() as any
    snapshot.root.self = snapshot
    const ack = await invoke(TABS_IPC.reportState, win.webContents, { snapshot })

    expect(ack.ok).toBe(false)
    expect(manager.getState(win.id)).toBeNull()
    manager.dispose()
  })

  it('should reject the state report when the tree is nested deeper than the limit', async () => {
    const { manager } = createHarness()
    const win = new BrowserWindow()
    manager.registerWindow(win)

    let root: any = { type: 'pane', id: 'p1', tabs: ['t1'], activeId: 't1' }
    for (let i = 0; i < 64; i += 1) {
      root = { type: 'split', id: `s${i}`, dir: 'row', ratio: 0.5, a: root, b: { type: 'pane', id: 'p2', tabs: ['t1'], activeId: null } }
    }
    const ack = await invoke(TABS_IPC.reportState, win.webContents, { snapshot: { ...makeSnapshot(), root } })

    expect(ack.ok).toBe(false)
    expect(manager.getState(win.id)).toBeNull()
    manager.dispose()
  })
})

/* ------------------------------------------------------------------ */
/* 窗口注册 / 注销 / 关闭                                              */
/* ------------------------------------------------------------------ */

describe('窗口生命周期', () => {
  it('should reject registration when the window object is not usable', () => {
    const { manager, onWindowCreated } = createHarness()
    expect(manager.registerWindow(null as any).ok).toBe(false)
    expect(manager.registerWindow({} as any).ok).toBe(false)
    expect(manager.registerWindow({ id: 'x', webContents: { send() {} }, on() {} } as any).ok).toBe(false)
    expect(manager.registerWindow({ id: 1, webContents: {}, on() {} } as any).ok).toBe(false)
    expect(manager.registerWindow({ id: 1, webContents: { send() {} } } as any).ok).toBe(false)
    expect(onWindowCreated).not.toHaveBeenCalled()
    manager.dispose()
  })

  it('should register the window only once when the same window is registered twice', () => {
    const { manager, onWindowCreated } = createHarness()
    const win = new BrowserWindow()
    expect(manager.registerWindow(win)).toEqual({ ok: true, windowId: win.id })
    expect(manager.registerWindow(win)).toEqual({ ok: true, windowId: win.id })
    expect(manager.getWindowIds()).toEqual([win.id])
    expect(onWindowCreated).toHaveBeenCalledTimes(1)
    expect(win.listenerCount('closed')).toBe(1)
    manager.dispose()
  })

  it('should clean up and hand the state back to the host when the window is closed', async () => {
    const { manager, onWindowClosed } = createHarness()
    const win = new BrowserWindow()
    manager.registerWindow(win)
    const snapshot = makeSnapshot({ rev: 3 })
    await invoke(TABS_IPC.reportState, win.webContents, { snapshot })

    win.emit('closed')

    expect(onWindowClosed).toHaveBeenCalledTimes(1)
    const info = onWindowClosed.mock.calls[0][0]
    expect(info.windowId).toBe(win.id)
    expect(info.window).toBe(win)
    expect(info.state).toEqual(snapshot)
    expect(info.tabs).toEqual([makeTab()])
    expect(manager.hasWindow(win.id)).toBe(false)
    expect(manager.getState(win.id)).toBeNull()
    expect(manager.getWindowIds()).toEqual([])
    expect(win.listenerCount('closed')).toBe(0)

    // 再次触发 closed 不会重复回调
    win.emit('closed')
    expect(onWindowClosed).toHaveBeenCalledTimes(1)
    manager.dispose()
  })

  it('should hand pending tabs back when a window that never reported state is closed', async () => {
    const { manager, created, onWindowClosed } = createHarness()
    const source = new BrowserWindow()
    manager.registerWindow(source)
    const tab = makeTab({ id: 't9', title: '被拖出的标签' })
    await invoke(TABS_IPC.tearOff, source.webContents, { tabId: 't9', tab, x: 0, y: 0 })
    const newWindow = created[0].window

    newWindow.emit('closed')

    expect(onWindowClosed).toHaveBeenCalledTimes(1)
    const info = onWindowClosed.mock.calls[0][0]
    expect(info.windowId).toBe(newWindow.id)
    expect(info.state).toBeNull()
    expect(info.tabs).toEqual([tab])
    manager.dispose()
  })

  it('should return the last state and stop listening when the host unregisters a window', async () => {
    const { manager, onWindowClosed } = createHarness()
    const win = new BrowserWindow()
    manager.registerWindow(win)
    const snapshot = makeSnapshot({ rev: 5 })
    await invoke(TABS_IPC.reportState, win.webContents, { snapshot })

    const result = manager.unregisterWindow(win.id)
    expect(result.ok).toBe(true)
    expect(result.state).toEqual(snapshot)
    expect(result.tabs).toEqual([makeTab()])
    expect(manager.hasWindow(win.id)).toBe(false)
    expect(win.listenerCount('closed')).toBe(0)
    // 主动注销不触发 onWindowClosed（宿主自己处理）
    expect(onWindowClosed).not.toHaveBeenCalled()
    win.emit('closed')
    expect(onWindowClosed).not.toHaveBeenCalled()

    expect(manager.unregisterWindow(win.id).ok).toBe(false)
    manager.dispose()
  })

  it('should keep working when a host callback throws', () => {
    const onError = vi.fn()
    const { manager } = createHarness({
      onWindowClosed: () => {
        throw new Error('boom')
      },
      onError,
    })
    const win = new BrowserWindow()
    manager.registerWindow(win)

    expect(() => win.emit('closed')).not.toThrow()
    expect(onError).toHaveBeenCalledTimes(1)
    expect(manager.hasWindow(win.id)).toBe(false)
    manager.dispose()
  })
})

/* ------------------------------------------------------------------ */
/* dispose                                                             */
/* ------------------------------------------------------------------ */

describe('dispose', () => {
  it('should remove every ipc handler and window listener when dispose is called', () => {
    const { manager } = createHarness()
    const win = new BrowserWindow()
    manager.registerWindow(win)

    manager.dispose()

    expect(mockState.removeHandlerCalls).toEqual(
      expect.arrayContaining([TABS_IPC.tearOff, TABS_IPC.reportState, TABS_IPC.requestState]),
    )
    expect(ipcMain.__hasHandler(TABS_IPC.tearOff)).toBe(false)
    expect(ipcMain.__hasHandler(TABS_IPC.reportState)).toBe(false)
    expect(ipcMain.__hasHandler(TABS_IPC.requestState)).toBe(false)
    expect(win.listenerCount('closed')).toBe(0)
    expect(manager.getWindowIds()).toEqual([])
  })

  it('should no longer respond when a renderer invokes a channel after dispose', async () => {
    const { manager, created, onWindowClosed } = createHarness()
    const win = new BrowserWindow()
    manager.registerWindow(win)
    const tearOffHandler = mockState.handleCalls.find((c) => c.channel === TABS_IPC.tearOff)!.handler
    const reportHandler = mockState.handleCalls.find((c) => c.channel === TABS_IPC.reportState)!.handler

    manager.dispose()

    const lateTearOff = await tearOffHandler({ sender: win.webContents }, { tabId: 't1', tab: makeTab(), x: 1, y: 2 })
    expect(lateTearOff.ok).toBe(false)
    expect(created).toHaveLength(0)

    const lateReport = await reportHandler({ sender: win.webContents }, { snapshot: makeSnapshot() })
    expect(lateReport.ok).toBe(false)
    expect(manager.getState(win.id)).toBeNull()

    // handler 已被摘掉，渲染进程再 invoke 会像真机一样失败
    await expect(ipcMain.__invoke(TABS_IPC.tearOff, { sender: win.webContents })).rejects.toThrow()

    win.emit('closed')
    expect(onWindowClosed).not.toHaveBeenCalled()

    expect(manager.registerWindow(new BrowserWindow()).ok).toBe(false)
  })

  it('should be safe when dispose is called twice', () => {
    const { manager } = createHarness()
    manager.dispose()
    expect(() => manager.dispose()).not.toThrow()
  })

  it('should throw when createWindow is not provided', () => {
    expect(() => createTabsWindowManager({} as TabsWindowManagerOptions)).toThrow()
  })
})
