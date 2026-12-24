/**
 * 预加载 ↔ 主进程 端到端测试
 *
 * 用 mock 的 ipcRenderer.invoke 转发到 ipcMain handler，
 * 验证「渲染进程调用 bridge → 主进程建窗口 → 标签状态回到渲染进程」整条链路。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { TabState, TabsSnapshot } from '../../src/types'
import { BrowserWindow, ipcRenderer, resetElectronMock } from './__mocks__/electron'
import { TABS_IPC, createTabsWindowManager } from '../../src/electron/main'
import { exposeTabsBridge, resetTabsBridgeRegistry } from '../../src/electron/preload'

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

describe('bridge ↔ 主进程', () => {
  it('should create a window and deliver the torn-off tab when the renderer calls bridge.tearOff', async () => {
    const created: BrowserWindow[] = []
    const manager = createTabsWindowManager({
      createWindow: () => {
        const win = new BrowserWindow({ linkRenderer: true })
        created.push(win)
        return win
      },
    })
    const source = new BrowserWindow()
    manager.registerWindow(source)
    ipcRenderer.__webContents = source.webContents

    const bridge = exposeTabsBridge()
    const restored: any[] = []
    bridge.on(TABS_IPC.restore, (payload) => {
      restored.push(payload)
    })

    const tab = makeTab({ id: 't9', title: '被拖出的标签' })
    const result = await bridge.tearOff({ tabId: 't9', tab, x: 100, y: 60 })

    expect(result).toEqual({ ok: true, windowId: created[0].id })
    expect(created).toHaveLength(1)
    expect(restored).toHaveLength(1)
    expect(restored[0]).toMatchObject({ windowId: created[0].id, tabs: [tab] })
    expect(Object.isFrozen(restored[0])).toBe(true)
    manager.dispose()
  })

  it('should reject the tear-off when the renderer sends an illegal payload', async () => {
    const created: BrowserWindow[] = []
    const manager = createTabsWindowManager({
      createWindow: () => {
        const win = new BrowserWindow()
        created.push(win)
        return win
      },
    })
    const source = new BrowserWindow()
    manager.registerWindow(source)
    ipcRenderer.__webContents = source.webContents
    const bridge = exposeTabsBridge()

    const result = await bridge.tearOff({ tabId: 't1', tab: { id: 't1' } as any, x: 1, y: 2 })

    expect(result.ok).toBe(false)
    expect(created).toHaveLength(0)
    manager.dispose()
  })

  it('should restore the reported snapshot when the window requests state through the bridge', async () => {
    const manager = createTabsWindowManager({ createWindow: () => new BrowserWindow() })
    const win = new BrowserWindow()
    manager.registerWindow(win)
    ipcRenderer.__webContents = win.webContents
    const bridge = exposeTabsBridge()

    const snapshot = makeSnapshot({ rev: 4 })
    const ack = await bridge.reportState(snapshot)
    expect(ack).toEqual({ ok: true, rev: 4 })

    const restored = await bridge.requestState()
    expect(restored.ok).toBe(true)
    expect((restored as any).snapshot).toEqual(snapshot)
    expect((restored as any).tabs).toEqual([])
    manager.dispose()
  })

  it('should hand the state back to the host when the window closes', async () => {
    const onWindowClosed = vi.fn()
    const manager = createTabsWindowManager({
      createWindow: () => new BrowserWindow(),
      onWindowClosed,
    })
    const win = new BrowserWindow()
    manager.registerWindow(win)
    ipcRenderer.__webContents = win.webContents
    const bridge = exposeTabsBridge()
    await bridge.reportState(makeSnapshot({ rev: 9 }))

    win.emit('closed')

    expect(onWindowClosed).toHaveBeenCalledTimes(1)
    expect(onWindowClosed.mock.calls[0][0]).toMatchObject({
      windowId: win.id,
      state: makeSnapshot({ rev: 9 }),
      tabs: [makeTab()],
    })
    manager.dispose()
  })

  it('should stop responding when the manager is disposed', async () => {
    const created: BrowserWindow[] = []
    const manager = createTabsWindowManager({
      createWindow: () => {
        const win = new BrowserWindow()
        created.push(win)
        return win
      },
    })
    const source = new BrowserWindow()
    manager.registerWindow(source)
    ipcRenderer.__webContents = source.webContents
    const bridge = exposeTabsBridge()

    manager.dispose()

    const result = await bridge.tearOff({ tabId: 't1', tab: makeTab(), x: 1, y: 2 })
    expect(result.ok).toBe(false)
    expect(created).toHaveLength(0)
  })
})
