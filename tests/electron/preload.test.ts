/**
 * 预加载集成层（src/electron/preload.ts）测试
 *
 * 覆盖：白名单 API、禁止暴露 ipcRenderer、跨 bridge 的冻结副本、
 * 非法通道越权、重复调用幂等。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { TabState, TabsSnapshot } from '../../src/types'
import { contextBridge, ipcMain, ipcRenderer, mockState, resetElectronMock } from './__mocks__/electron'
import { TABS_IPC, createTabsIpcChannels } from '../../src/electron/main'
import {
  TABS_BRIDGE_CHANNELS,
  createTabsBridge,
  createTabsBridgeChannels,
  exposeTabsBridge,
  resetTabsBridgeRegistry,
} from '../../src/electron/preload'

/* eslint-disable @typescript-eslint/no-explicit-any */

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

beforeEach(() => {
  resetElectronMock()
  resetTabsBridgeRegistry()
})

/* ------------------------------------------------------------------ */
/* 白名单 API                                                          */
/* ------------------------------------------------------------------ */

describe('exposeTabsBridge', () => {
  it('should expose a whitelisted api on the default key when exposeTabsBridge is called', () => {
    const bridge = exposeTabsBridge()

    expect(mockState.exposed).toHaveLength(1)
    expect(mockState.exposed[0].key).toBe('electronTabs')
    expect(mockState.exposed[0].api).toBe(bridge)
    expect(Object.keys(bridge).sort()).toEqual(['on', 'reportState', 'requestState', 'tearOff'])
    expect(Object.isFrozen(bridge)).toBe(true)
  })

  it('should not expose ipcRenderer when the bridge is installed', () => {
    const bridge = exposeTabsBridge()
    const api = bridge as unknown as Record<string, unknown>

    expect(api.ipcRenderer).toBeUndefined()
    expect(api.invoke).toBeUndefined()
    expect(api.send).toBeUndefined()
    expect(api.postMessage).toBeUndefined()
    expect(api.on).not.toBe(ipcRenderer.on)
    expect(Object.values(api).some((value) => value === ipcRenderer)).toBe(false)
    expect(
      Object.values(api).some(
        (value) => value === ipcRenderer.invoke || value === ipcRenderer.send || value === ipcRenderer.on,
      ),
    ).toBe(false)
    expect(contextBridge).toBeDefined()
  })

  it('should use a custom key and prefix when options are provided', () => {
    const bridge = exposeTabsBridge({ prefix: 'my-app', apiKey: 'tabs' })

    expect(mockState.exposed[0].key).toBe('tabs')
    const listener = vi.fn()
    expect(() => bridge.on('my-app:restore-state', listener)).not.toThrow()
    expect(() => bridge.on(TABS_BRIDGE_CHANNELS.restore, listener)).toThrow()
  })

  it('should not call exposeInMainWorld when createTabsBridge is used directly', () => {
    const bridge = createTabsBridge()

    expect(mockState.exposed).toHaveLength(0)
    expect(typeof bridge.on).toBe('function')
    expect(typeof bridge.tearOff).toBe('function')
  })

  it('should throw when contextBridge is unavailable', () => {
    expect(() => exposeTabsBridge({ contextBridge: null })).toThrow()
    expect(mockState.exposed).toHaveLength(0)
  })
})

/* ------------------------------------------------------------------ */
/* 渲染进程 → 主进程                                                   */
/* ------------------------------------------------------------------ */

describe('渲染进程 → 主进程', () => {
  it('should invoke the tear-off channel with a frozen copy when renderer calls tearOff', async () => {
    const bridge = exposeTabsBridge()
    const payload = { tabId: 't1', tab: makeTab(), x: 10, y: 20 }

    const result = await bridge.tearOff(payload)

    expect(mockState.rendererInvokeCalls).toHaveLength(1)
    const call = mockState.rendererInvokeCalls[0]
    expect(call.channel).toBe(TABS_BRIDGE_CHANNELS.tearOff)
    const sent = call.args[0] as any
    expect(sent).toEqual(payload)
    expect(sent).not.toBe(payload)
    expect(sent.tab).not.toBe(payload.tab)
    expect(Object.isFrozen(sent)).toBe(true)
    expect(Object.isFrozen(sent.tab)).toBe(true)
    // 调用方自己的对象不被冻结
    expect(Object.isFrozen(payload)).toBe(false)
    // 主进程没有 handler 时不抛异常
    expect(result.ok).toBe(false)
    expect(typeof result.error).toBe('string')
  })

  it('should return a frozen result when the main process responds to tear-off', async () => {
    ipcMain.handle(TABS_BRIDGE_CHANNELS.tearOff, () => ({ ok: true, windowId: 7 }))
    const bridge = exposeTabsBridge()

    const result = await bridge.tearOff({ tabId: 't1', tab: makeTab(), x: 1, y: 2 })

    expect(result).toEqual({ ok: true, windowId: 7 })
    expect(Object.isFrozen(result)).toBe(true)
  })

  it('should send the snapshot in an envelope when renderer reports state', async () => {
    ipcMain.handle(TABS_BRIDGE_CHANNELS.reportState, () => ({ ok: true, rev: 2 }))
    const bridge = exposeTabsBridge()
    const snapshot = makeSnapshot({ rev: 2 })

    const ack = await bridge.reportState(snapshot)

    const call = mockState.rendererInvokeCalls[0]
    expect(call.channel).toBe(TABS_BRIDGE_CHANNELS.reportState)
    const sent = call.args[0] as any
    expect(sent).toEqual({ snapshot })
    expect(sent.snapshot).not.toBe(snapshot)
    expect(Object.isFrozen(sent.snapshot)).toBe(true)
    expect(Object.isFrozen(sent.snapshot.tabs)).toBe(true)
    expect(ack).toEqual({ ok: true, rev: 2 })
  })

  it('should invoke the request-state channel without payload when renderer requests state', async () => {
    ipcMain.handle(TABS_BRIDGE_CHANNELS.requestState, () => ({
      ok: true,
      snapshot: makeSnapshot(),
      tabs: [],
    }))
    const bridge = exposeTabsBridge()

    const result = await bridge.requestState()

    expect(mockState.rendererInvokeCalls[0].channel).toBe(TABS_BRIDGE_CHANNELS.requestState)
    expect(mockState.rendererInvokeCalls[0].args).toEqual([])
    expect(result.ok).toBe(true)
    expect(Object.isFrozen(result)).toBe(true)
    expect(Object.isFrozen((result as any).snapshot)).toBe(true)
  })

  const invalidPayloads: Array<[string, unknown]> = [
    ['null', null],
    ['undefined', undefined],
    ['字符串', 'tear-off'],
    ['数组', []],
    ['循环引用', (() => {
      const cyclic: any = { tabId: 't1', tab: makeTab(), x: 1, y: 2 }
      cyclic.self = cyclic
      return cyclic
    })()],
  ]

  it.each(invalidPayloads)(
    'should return ok:false without invoking ipc when the tear-off payload is %s',
    async (_label, payload) => {
      const bridge = exposeTabsBridge()

      const result = await bridge.tearOff(payload as any)

      expect(result.ok).toBe(false)
      expect(typeof result.error).toBe('string')
      expect(mockState.rendererInvokeCalls).toHaveLength(0)
    },
  )

  it('should return ok:false without invoking ipc when the reported snapshot is not an object', async () => {
    const bridge = exposeTabsBridge()

    const result = await bridge.reportState('nope' as any)

    expect(result.ok).toBe(false)
    expect(mockState.rendererInvokeCalls).toHaveLength(0)
  })
})

/* ------------------------------------------------------------------ */
/* 主进程 → 渲染进程（on 白名单）                                      */
/* ------------------------------------------------------------------ */

describe('bridge.on', () => {
  it('should deliver a frozen copy to the listener when the main process pushes state', () => {
    const bridge = exposeTabsBridge()
    const listener = vi.fn()
    bridge.on(TABS_BRIDGE_CHANNELS.restore, listener)

    const pushed = { windowId: 3, tabs: [makeTab()], snapshot: null }
    ipcRenderer.__emit(TABS_BRIDGE_CHANNELS.restore, pushed)

    expect(mockState.rendererOnCalls).toHaveLength(1)
    expect(listener).toHaveBeenCalledTimes(1)
    // 只收到 payload，绝不泄露 IpcRendererEvent
    expect(listener.mock.calls[0]).toHaveLength(1)
    const received = listener.mock.calls[0][0]
    expect(received).toEqual(pushed)
    expect(received).not.toBe(pushed)
    expect(Object.isFrozen(received)).toBe(true)
    expect(Object.isFrozen(received.tabs[0])).toBe(true)
  })

  it('should stop delivering when the returned disposer is called', () => {
    const bridge = exposeTabsBridge()
    const listener = vi.fn()
    const dispose = bridge.on(TABS_BRIDGE_CHANNELS.restore, listener)

    dispose()

    expect(mockState.rendererRemoveListenerCalls).toHaveLength(1)
    ipcRenderer.__emit(TABS_BRIDGE_CHANNELS.restore, { windowId: 1, tabs: [] })
    expect(listener).not.toHaveBeenCalled()
  })

  it('should not register a duplicated listener when the same listener subscribes twice', () => {
    const bridge = exposeTabsBridge()
    const listener = vi.fn()

    const first = bridge.on(TABS_BRIDGE_CHANNELS.restore, listener)
    const second = bridge.on(TABS_BRIDGE_CHANNELS.restore, listener)

    expect(second).toBe(first)
    expect(mockState.rendererOnCalls).toHaveLength(1)
    ipcRenderer.__emit(TABS_BRIDGE_CHANNELS.restore, { windowId: 1, tabs: [] })
    expect(listener).toHaveBeenCalledTimes(1)
  })

  const illegalChannels: Array<[string, unknown]> = [
    ['tear-off 通道（主进程方向）', TABS_BRIDGE_CHANNELS.tearOff],
    ['report-state 通道（主进程方向）', TABS_BRIDGE_CHANNELS.reportState],
    ['request-state 通道（主进程方向）', TABS_BRIDGE_CHANNELS.requestState],
    ['ipcRenderer', 'ipcRenderer'],
    ['__proto__', '__proto__'],
    ['constructor', 'constructor'],
    ['toString', 'toString'],
    ['空串', ''],
    ['带空格的后缀', `${TABS_BRIDGE_CHANNELS.restore} `],
    ['数字', 42],
    ['null', null],
    ['undefined', undefined],
  ]

  it.each(illegalChannels)(
    'should throw and register nothing when on() is called with %s',
    (_label, channel) => {
      const bridge = exposeTabsBridge()

      expect(() => bridge.on(channel as any, vi.fn())).toThrow()
      expect(mockState.rendererOnCalls).toHaveLength(0)
    },
  )

  it('should throw when the listener is not a function', () => {
    const bridge = exposeTabsBridge()

    expect(() => bridge.on(TABS_BRIDGE_CHANNELS.restore, 'nope' as any)).toThrow()
    expect(mockState.rendererOnCalls).toHaveLength(0)
  })
})

/* ------------------------------------------------------------------ */
/* 幂等                                                                */
/* ------------------------------------------------------------------ */

describe('幂等', () => {
  it('should not expose twice or register duplicated listeners when exposeTabsBridge is called twice', () => {
    const first = exposeTabsBridge()
    const listener = vi.fn()
    first.on(TABS_BRIDGE_CHANNELS.restore, listener)

    const second = exposeTabsBridge()
    const third = exposeTabsBridge()

    expect(second).toBe(first)
    expect(third).toBe(first)
    expect(mockState.exposed).toHaveLength(1)
    expect(mockState.rendererOnCalls.filter((c) => c.channel === TABS_BRIDGE_CHANNELS.restore)).toHaveLength(1)

    ipcRenderer.__emit(TABS_BRIDGE_CHANNELS.restore, { windowId: 1, tabs: [] })
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it('should expose again when the api key differs', () => {
    const first = exposeTabsBridge()
    const second = exposeTabsBridge({ apiKey: 'otherTabs' })

    expect(second).not.toBe(first)
    expect(mockState.exposed.map((e) => e.key)).toEqual(['electronTabs', 'otherTabs'])
  })

  it('should keep bridge channels in sync with the main process channels', () => {
    expect({ ...TABS_BRIDGE_CHANNELS }).toEqual({ ...TABS_IPC })
    expect({ ...createTabsBridgeChannels('my-app') }).toEqual({ ...createTabsIpcChannels('my-app') })
  })
})
