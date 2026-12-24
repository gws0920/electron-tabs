/**
 * electron 手工 mock（仅测试环境）
 *
 * 真实 electron 不作为 devDependency 安装（见 `vitest.config.ts` 的 `resolve.alias`：
 * `electron` → 本文件）。这里提供 `src/electron/main.ts` 与 `src/electron/preload.ts`
 * 依赖的最小能力：
 *
 *  - `ipcMain`：`handle` / `on` / `removeHandler` / `removeListener` / `removeAllListeners`，
 *    并可用 `__invoke` / `__send` 触发；
 *  - `BrowserWindow`：自增 `id`、`webContents.send` 记录、`on` / `emit('closed')`、
 *    静态 `fromWebContents` / `getAllWindows`；
 *  - `contextBridge`：记录 `exposeInMainWorld` 调用；
 *  - `ipcRenderer`：记录 `invoke` / `send` / `on` / `removeListener`；`invoke` 会转发到
 *    `ipcMain` 已注册的 handler，便于做「预加载 ↔ 主进程」的端到端测试。
 *
 * 所有记录都放在 `mockState` 里；`resetElectronMock()` 在用例之间**原地**清空，
 * 导出对象本身保持同一引用，源码里 `import { ipcMain } from 'electron'` 不会失效。
 */

/* eslint-disable @typescript-eslint/no-explicit-any */

export type MockFn = (...args: any[]) => any

export interface MockHandlerCall {
  channel: string
  handler: MockFn
}

export interface MockListenerCall {
  channel: string
  listener: MockFn
}

export interface MockWebContentsSend {
  windowId: number
  channel: string
  args: unknown[]
}

export interface MockExposeCall {
  key: string
  api: unknown
}

export interface MockRendererCall {
  channel: string
  args: unknown[]
}

export interface ElectronMockState {
  /** `ipcMain.handle` 当前生效的 handler */
  handlers: Map<string, MockFn>
  /** `ipcMain.handle` 的调用记录（按顺序） */
  handleCalls: MockHandlerCall[]
  /** `ipcMain.on` 当前生效的监听器 */
  mainListeners: Map<string, MockFn[]>
  /** `ipcMain.on` 的调用记录 */
  onCalls: MockListenerCall[]
  removeHandlerCalls: string[]
  removeAllListenersCalls: string[]
  removeListenerCalls: MockListenerCall[]
  /** 所有构造过的窗口（未销毁的在前） */
  windows: BrowserWindow[]
  /** `webContents.send` 的调用记录 */
  webContentsSends: MockWebContentsSend[]
  /** `contextBridge.exposeInMainWorld` 的调用记录 */
  exposed: MockExposeCall[]
  rendererInvokeCalls: MockRendererCall[]
  rendererSendCalls: MockRendererCall[]
  rendererOnCalls: MockListenerCall[]
  rendererRemoveListenerCalls: MockListenerCall[]
  /** `ipcRenderer.on` 当前生效的监听器 */
  rendererListeners: Map<string, MockFn[]>
}

let nextWindowId = 1

export const mockState: ElectronMockState = {
  handlers: new Map(),
  handleCalls: [],
  mainListeners: new Map(),
  onCalls: [],
  removeHandlerCalls: [],
  removeAllListenersCalls: [],
  removeListenerCalls: [],
  windows: [],
  webContentsSends: [],
  exposed: [],
  rendererInvokeCalls: [],
  rendererSendCalls: [],
  rendererOnCalls: [],
  rendererRemoveListenerCalls: [],
  rendererListeners: new Map(),
}

/** 清空所有记录与内部状态（用例之间调用） */
export function resetElectronMock(): void {
  mockState.handlers.clear()
  mockState.handleCalls.length = 0
  mockState.mainListeners.clear()
  mockState.onCalls.length = 0
  mockState.removeHandlerCalls.length = 0
  mockState.removeAllListenersCalls.length = 0
  mockState.removeListenerCalls.length = 0
  mockState.windows.length = 0
  mockState.webContentsSends.length = 0
  mockState.exposed.length = 0
  mockState.rendererInvokeCalls.length = 0
  mockState.rendererSendCalls.length = 0
  mockState.rendererOnCalls.length = 0
  mockState.rendererRemoveListenerCalls.length = 0
  mockState.rendererListeners.clear()
  nextWindowId = 1
}

/* ------------------------------------------------------------------ */
/* ipcMain                                                             */
/* ------------------------------------------------------------------ */

export const ipcMain = {
  /** 与真机一致：同一通道重复注册 handler 会抛错，便于发现忘记 dispose 的泄漏 */
  handle(channel: string, handler: MockFn): void {
    if (mockState.handlers.has(channel)) {
      throw new Error(`Attempted to register a second handler for '${channel}'`)
    }
    mockState.handleCalls.push({ channel, handler })
    mockState.handlers.set(channel, handler)
  },

  on(channel: string, listener: MockFn): void {
    mockState.onCalls.push({ channel, listener })
    const list = mockState.mainListeners.get(channel) ?? []
    list.push(listener)
    mockState.mainListeners.set(channel, list)
  },

  removeHandler(channel: string): void {
    mockState.removeHandlerCalls.push(channel)
    mockState.handlers.delete(channel)
  },

  removeListener(channel: string, listener: MockFn): void {
    mockState.removeListenerCalls.push({ channel, listener })
    const list = mockState.mainListeners.get(channel)
    if (!list) return
    const index = list.indexOf(listener)
    if (index >= 0) list.splice(index, 1)
    if (list.length === 0) mockState.mainListeners.delete(channel)
  },

  removeAllListeners(channel: string): void {
    mockState.removeAllListenersCalls.push(channel)
    mockState.mainListeners.delete(channel)
  },

  /* ---- 测试辅助 ---- */

  /** 模拟渲染进程 `ipcRenderer.invoke(channel, ...args)` */
  async __invoke(channel: string, event: unknown, ...args: unknown[]): Promise<unknown> {
    const handler = mockState.handlers.get(channel)
    if (!handler) throw new Error(`No handler registered for '${channel}'`)
    return await handler(event, ...args)
  },

  /** 模拟渲染进程 `ipcRenderer.send(channel, ...args)` */
  __send(channel: string, event: unknown, ...args: unknown[]): void {
    const list = [...(mockState.mainListeners.get(channel) ?? [])]
    for (const listener of list) listener(event, ...args)
  },

  __hasHandler(channel: string): boolean {
    return mockState.handlers.has(channel)
  },
}

/* ------------------------------------------------------------------ */
/* ipcRenderer                                                         */
/* ------------------------------------------------------------------ */

export interface MockIpcRenderer {
  /**
   * 当前渲染进程对应的 webContents。测试里可以改写它，
   * 用来模拟「不同窗口的渲染进程」作为 IPC 的 sender。
   */
  __webContents: unknown
  invoke(channel: string, ...args: unknown[]): Promise<unknown>
  send(channel: string, ...args: unknown[]): void
  on(channel: string, listener: MockFn): MockIpcRenderer
  removeListener(channel: string, listener: MockFn): MockIpcRenderer
  /** 测试辅助：模拟主进程 `webContents.send(channel, ...args)` 推给渲染进程 */
  __emit(channel: string, ...args: unknown[]): void
}

export const ipcRenderer: MockIpcRenderer = {
  __webContents: { id: 0 } as unknown,

  async invoke(channel: string, ...args: unknown[]): Promise<unknown> {
    mockState.rendererInvokeCalls.push({ channel, args })
    return await ipcMain.__invoke(channel, { sender: ipcRenderer.__webContents }, ...args)
  },

  send(channel: string, ...args: unknown[]): void {
    mockState.rendererSendCalls.push({ channel, args })
    ipcMain.__send(channel, { sender: ipcRenderer.__webContents }, ...args)
  },

  on(channel: string, listener: MockFn): MockIpcRenderer {
    mockState.rendererOnCalls.push({ channel, listener })
    const list = mockState.rendererListeners.get(channel) ?? []
    list.push(listener)
    mockState.rendererListeners.set(channel, list)
    return ipcRenderer
  },

  removeListener(channel: string, listener: MockFn): MockIpcRenderer {
    mockState.rendererRemoveListenerCalls.push({ channel, listener })
    const list = mockState.rendererListeners.get(channel)
    if (list) {
      const index = list.indexOf(listener)
      if (index >= 0) list.splice(index, 1)
      if (list.length === 0) mockState.rendererListeners.delete(channel)
    }
    return ipcRenderer
  },

  __emit(channel: string, ...args: unknown[]): void {
    const list = [...(mockState.rendererListeners.get(channel) ?? [])]
    for (const listener of list) listener({ sender: ipcRenderer.__webContents }, ...args)
  },
}

/* ------------------------------------------------------------------ */
/* contextBridge                                                       */
/* ------------------------------------------------------------------ */

export const contextBridge = {
  exposeInMainWorld(key: string, api: unknown): void {
    mockState.exposed.push({ key, api })
  },
}

/* ------------------------------------------------------------------ */
/* BrowserWindow                                                       */
/* ------------------------------------------------------------------ */

export interface MockWebContents {
  readonly id: number
  send(channel: string, ...args: unknown[]): void
}

export interface MockBrowserWindowOptions {
  /** 指定窗口 id；默认自增（从 1 开始） */
  id?: number
  /** true 时 `webContents.send` 会同时触发 ipcRenderer 的监听（模拟主进程 → 渲染进程推送） */
  linkRenderer?: boolean
  [key: string]: unknown
}

export class BrowserWindow {
  readonly id: number
  readonly webContents: MockWebContents
  destroyed = false
  private readonly listeners = new Map<string, MockFn[]>()

  constructor(options: MockBrowserWindowOptions = {}) {
    this.id = typeof options.id === 'number' ? options.id : nextWindowId++
    const linkRenderer = options.linkRenderer === true
    this.webContents = {
      id: this.id,
      send: (channel: string, ...args: unknown[]): void => {
        mockState.webContentsSends.push({ windowId: this.id, channel, args })
        if (linkRenderer) ipcRenderer.__emit(channel, ...args)
      },
    }
    mockState.windows.push(this)
  }

  on(event: string, listener: MockFn): this {
    const list = this.listeners.get(event) ?? []
    list.push(listener)
    this.listeners.set(event, list)
    return this
  }

  once(event: string, listener: MockFn): this {
    const wrapper: MockFn = (...args: any[]) => {
      this.removeListener(event, wrapper)
      return listener(...args)
    }
    return this.on(event, wrapper)
  }

  off(event: string, listener: MockFn): this {
    return this.removeListener(event, listener)
  }

  removeListener(event: string, listener: MockFn): this {
    const list = this.listeners.get(event)
    if (list) {
      const index = list.indexOf(listener)
      if (index >= 0) list.splice(index, 1)
      if (list.length === 0) this.listeners.delete(event)
    }
    return this
  }

  removeAllListeners(event?: string): this {
    if (typeof event === 'string') this.listeners.delete(event)
    else this.listeners.clear()
    return this
  }

  listenerCount(event: string): number {
    return this.listeners.get(event)?.length ?? 0
  }

  emit(event: string, ...args: unknown[]): boolean {
    const list = [...(this.listeners.get(event) ?? [])]
    for (const listener of list) listener(...args)
    return list.length > 0
  }

  /** 与真机一致：关闭会触发 `closed` */
  close(): void {
    if (this.destroyed) return
    this.destroyed = true
    this.emit('closed')
  }

  destroy(): void {
    if (this.destroyed) return
    this.destroyed = true
    this.emit('closed')
  }

  isDestroyed(): boolean {
    return this.destroyed
  }

  static fromWebContents(webContents: unknown): BrowserWindow | null {
    return mockState.windows.find((win) => win.webContents === webContents) ?? null
  }

  static getAllWindows(): BrowserWindow[] {
    return mockState.windows.filter((win) => !win.destroyed)
  }
}
