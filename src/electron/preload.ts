/**
 * electron-tabs · Electron 预加载（preload）集成层
 *
 * 职责（见 docs/ARCHITECTURE.md §7）：
 *  - 用 `contextBridge.exposeInMainWorld` 暴露一个**白名单 API**（`tearOff` / `reportState` /
 *    `requestState` / `on`），**绝不暴露 `ipcRenderer` 本体**；
 *  - `on(channel, cb)` 只能订阅主进程 → 渲染进程方向的白名单通道，越权直接抛错；
 *  - 幂等：重复调用 `exposeTabsBridge()` 不会重复 `exposeInMainWorld`，也不会重复注册监听。
 *
 * 冻结副本约定（重要）：
 *  `contextIsolation: true` 下，跨 bridge 的值由 contextBridge 复制；本文件在此之上再做一层
 *  **深冻结副本**——出站（渲染进程 → 主进程）与入站（主进程 → 渲染进程）的每一个值都是
 *  「JSON 净化 + 深冻结」的全新对象：
 *    - 出站：先复制再冻结，**不会冻结调用方自己的对象**；
 *    - 入站：监听器只收到 payload 副本，**永远拿不到 `IpcRendererEvent`**；
 *    - 渲染进程无法通过这些对象反向影响主进程 / 预加载上下文。
 *
 * 关于通道常量：预加载脚本不能 import 主进程模块（会把 `ipcMain` 打进预加载包），
 * 因此这里按同样的规则重新生成通道名，并用 `tests/electron/preload.test.ts`
 * 断言与 `TABS_IPC` 保持一致。
 */
import type { TabsSnapshot } from '../types'
import type {
  TabsIpcChannels,
  TabsReportStateResult,
  TabsRequestStateResult,
  TabsTearOffPayload,
  TabsTearOffResult,
} from './main'

// @ts-ignore -- 未安装 electron 的类型声明（测试里由 tests/electron/__mocks__/electron.ts 顶替）
import { contextBridge as electronContextBridge, ipcRenderer as electronIpcRenderer } from 'electron'

/* ------------------------------------------------------------------ */
/* 通道常量（与主进程保持一致）                                        */
/* ------------------------------------------------------------------ */

const DEFAULT_PREFIX = 'et-tabs'
const PREFIX_PATTERN = /^[A-Za-z0-9._-]+$/

/** 生成通道常量对象；规则与主进程 `createTabsIpcChannels` 完全一致 */
export function createTabsBridgeChannels(prefix: string = DEFAULT_PREFIX): TabsIpcChannels {
  if (typeof prefix !== 'string' || !PREFIX_PATTERN.test(prefix)) {
    throw new TypeError(`[electron-tabs] 非法的通道前缀：${String(prefix)}`)
  }
  return Object.freeze({
    prefix,
    tearOff: `${prefix}:tear-off`,
    reportState: `${prefix}:report-state`,
    requestState: `${prefix}:request-state`,
    restore: `${prefix}:restore-state`,
  })
}

/** 默认通道（前缀 `et-tabs`） */
export const TABS_BRIDGE_CHANNELS: TabsIpcChannels = createTabsBridgeChannels()

/* ------------------------------------------------------------------ */
/* 类型                                                                */
/* ------------------------------------------------------------------ */

/* eslint-disable @typescript-eslint/no-explicit-any */
export interface TabsIpcRendererLike {
  invoke(channel: string, ...args: any[]): Promise<any>
  on(channel: string, listener: (event: any, ...args: any[]) => void): unknown
  removeListener?(channel: string, listener: (event: any, ...args: any[]) => void): unknown
}
/* eslint-enable @typescript-eslint/no-explicit-any */

export interface TabsContextBridgeLike {
  exposeInMainWorld(apiKey: string, api: unknown): void
}

/** 监听器只收到 payload 的冻结副本 */
export type TabsBridgeListener = (payload: unknown) => void

export interface TabsBridgeOptions {
  /** 通道前缀，默认 `et-tabs` */
  prefix?: string
  /** 挂到 `window` 上的键名，默认 `electronTabs` */
  apiKey?: string
  /** 可选注入（测试），默认用 electron 的 `contextBridge`；传 `null` 表示不可用 */
  contextBridge?: TabsContextBridgeLike | null
  /** 可选注入（测试），默认用 electron 的 `ipcRenderer`；传 `null` 表示不可用 */
  ipcRenderer?: TabsIpcRendererLike | null
}

export interface TabsBridge {
  /**
   * 请求把标签拖成新窗口。payload 会被复制成冻结副本后发给主进程；
   * 无论成功失败都 resolve，永不抛异常。
   */
  tearOff(payload: TabsTearOffPayload): Promise<TabsTearOffResult>
  /** 上报当前窗口的标签快照（包成 `{ snapshot }` 信封）；永不抛异常。 */
  reportState(snapshot: TabsSnapshot): Promise<TabsReportStateResult>
  /** 请求当前窗口应恢复的快照与待接管标签；永不抛异常。 */
  requestState(): Promise<TabsRequestStateResult>
  /**
   * 订阅主进程 → 渲染进程的白名单通道，返回取消订阅函数。
   * @throws {Error} 通道不在白名单内
   * @throws {TypeError} listener 不是函数
   */
  on(channel: string, listener: TabsBridgeListener): () => void
}

/* ------------------------------------------------------------------ */
/* 净化 / 冻结                                                         */
/* ------------------------------------------------------------------ */

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * JSON 净化：丢弃函数 / getter / `undefined`，遇到循环引用直接抛错。
 * `JSON.parse` 用 `DefineOwnProperty` 还原字段，`__proto__` 不会被写到原型上。
 */
function cloneJson<T>(value: T): T {
  const text = JSON.stringify(value)
  if (typeof text !== 'string') throw new TypeError('payload 无法序列化为 JSON')
  return JSON.parse(text) as T
}

function deepFreeze<T>(value: T, seen: WeakSet<object> = new WeakSet()): T {
  if (typeof value !== 'object' || value === null) return value
  const obj = value as unknown as object
  if (seen.has(obj)) return value
  seen.add(obj)
  for (const key of Object.keys(obj)) {
    deepFreeze((obj as Record<string, unknown>)[key], seen)
  }
  return Object.freeze(value)
}

/** 跨 bridge 的值一律走这里：先复制（不共享引用），再深冻结 */
function freezeCopy<T>(value: T): T {
  return deepFreeze(cloneJson(value))
}

function toErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message) return error.message
  if (typeof error === 'string' && error) return error
  try {
    return JSON.stringify(error) ?? String(error)
  } catch {
    return String(error)
  }
}

type Prepared = { ok: true; value: unknown } | { ok: false; error: string }

/** 出站：复制 + 深冻结（调用方自己的对象不受影响） */
function prepareOutbound(value: unknown): Prepared {
  try {
    return { ok: true, value: freezeCopy(value) }
  } catch (error) {
    return { ok: false, error: `payload 无法序列化：${toErrorMessage(error)}` }
  }
}

function resolveIpcRenderer(injected?: TabsIpcRendererLike | null): TabsIpcRendererLike {
  const candidate = injected === undefined ? (electronIpcRenderer as unknown as TabsIpcRendererLike) : injected
  if (
    !candidate ||
    typeof candidate.invoke !== 'function' ||
    typeof candidate.on !== 'function'
  ) {
    throw new TypeError('[electron-tabs] 无法获取 ipcRenderer：请在预加载脚本中调用 exposeTabsBridge')
  }
  return candidate
}

function resolveContextBridge(injected?: TabsContextBridgeLike | null): TabsContextBridgeLike {
  const candidate = injected === undefined ? (electronContextBridge as unknown as TabsContextBridgeLike) : injected
  if (!candidate || typeof candidate.exposeInMainWorld !== 'function') {
    throw new TypeError(
      '[electron-tabs] 无法获取 contextBridge：请在 webPreferences 中开启 contextIsolation: true（不要使用 nodeIntegration）',
    )
  }
  return candidate
}

function normalizeApiKey(apiKey?: string): string {
  const key = apiKey === undefined ? 'electronTabs' : apiKey
  if (typeof key !== 'string' || key.length === 0) {
    throw new TypeError(`[electron-tabs] 非法的 apiKey：${String(key)}`)
  }
  return key
}

/* ------------------------------------------------------------------ */
/* createTabsBridge                                                    */
/* ------------------------------------------------------------------ */

/**
 * 只创建 bridge 对象，不调用 `exposeInMainWorld`。
 * 宿主如果想自己控制挂载时机 / 键名，可以用它再手动暴露。
 */
export function createTabsBridge(options: TabsBridgeOptions = {}): TabsBridge {
  const channels = createTabsBridgeChannels(options.prefix)
  const ipc = resolveIpcRenderer(options.ipcRenderer)
  /** 主进程 → 渲染进程方向的白名单通道 */
  const inbound = new Set<string>([channels.restore])
  /** channel → (listener → 取消订阅函数) */
  const subscriptions = new Map<string, Map<TabsBridgeListener, () => void>>()

  async function callMain<T extends object>(channel: string, args: unknown[], fallback: T): Promise<T> {
    try {
      const result = await ipc.invoke(channel, ...args)
      // 入站值同样是冻结副本
      const copy = freezeCopy(result)
      return isPlainObject(copy) ? (copy as unknown as T) : fallback
    } catch (error) {
      return deepFreeze({ ...fallback, ok: false, error: toErrorMessage(error) }) as unknown as T
    }
  }

  const api: TabsBridge = {
    async tearOff(payload) {
      const prepared = prepareOutbound(payload)
      if (!prepared.ok) return deepFreeze({ ok: false, error: prepared.error })
      if (!isPlainObject(prepared.value)) {
        return deepFreeze({ ok: false, error: 'tear-off payload 必须是对象' })
      }
      // 出站：冻结副本，主进程拿到的是纯 JSON
      return await callMain<TabsTearOffResult>(channels.tearOff, [prepared.value], {
        ok: false,
        error: '主进程没有响应 tear-off',
      })
    },

    async reportState(snapshot) {
      const prepared = prepareOutbound(snapshot)
      if (!prepared.ok) return deepFreeze({ ok: false, error: prepared.error })
      if (!isPlainObject(prepared.value)) {
        return deepFreeze({ ok: false, error: '快照必须是对象' })
      }
      const envelope = deepFreeze({ snapshot: prepared.value })
      return await callMain<TabsReportStateResult>(channels.reportState, [envelope], {
        ok: false,
        error: '主进程没有响应 report-state',
      })
    },

    async requestState() {
      // 不带任何 payload：主进程按发送方窗口定位状态
      return await callMain<TabsRequestStateResult>(channels.requestState, [], {
        ok: false,
        snapshot: null,
        tabs: [],
        error: '主进程没有响应 request-state',
      })
    },

    on(channel, listener) {
      if (typeof channel !== 'string' || !inbound.has(channel)) {
        throw new Error(
          `[electron-tabs] 非法通道：${String(channel)}（on() 只能订阅主进程 → 渲染进程的白名单通道）`,
        )
      }
      if (typeof listener !== 'function') {
        throw new TypeError('[electron-tabs] on(channel, listener) 的 listener 必须是函数')
      }

      const perChannel = subscriptions.get(channel) ?? new Map<TabsBridgeListener, () => void>()
      subscriptions.set(channel, perChannel)
      const existing = perChannel.get(listener)
      // 幂等：同一个 (channel, listener) 不重复注册
      if (existing) return existing

      const wrapper = (_event: unknown, payload: unknown): void => {
        let copy: unknown
        try {
          // 入站：只把 payload 的冻结副本交给渲染进程，绝不泄露 IpcRendererEvent
          copy = freezeCopy(payload)
        } catch (error) {
          try {
            console.error('[electron-tabs] 主进程推送的 payload 无法序列化：', error)
          } catch {
            /* ignore */
          }
          return
        }
        listener(copy)
      }

      ipc.on(channel, wrapper)
      const unsubscribe = (): void => {
        perChannel.delete(listener)
        if (typeof ipc.removeListener === 'function') ipc.removeListener(channel, wrapper)
      }
      perChannel.set(listener, unsubscribe)
      return unsubscribe
    },
  }

  return Object.freeze(api)
}

/* ------------------------------------------------------------------ */
/* exposeTabsBridge                                                    */
/* ------------------------------------------------------------------ */

/**
 * 幂等注册表：按「ipcRenderer 实例 → apiKey → bridge」记录已暴露的 API。
 * 用 WeakMap 是为了让不同的 ipcRenderer 实例（测试 / 多预加载上下文）互不干扰。
 */
let registry = new WeakMap<object, Map<string, TabsBridge>>()

/** 清空幂等注册表。仅供测试与热重载（HMR）使用。 */
export function resetTabsBridgeRegistry(): void {
  registry = new WeakMap()
}

/**
 * 在 `window[apiKey]`（默认 `electronTabs`）上暴露白名单 bridge。
 * 重复调用返回同一个 bridge，不会重复 `exposeInMainWorld`，也不会重复注册监听。
 *
 * @throws {TypeError} 拿不到 `contextBridge`（没开 `contextIsolation`）或 `ipcRenderer`
 */
export function exposeTabsBridge(options: TabsBridgeOptions = {}): TabsBridge {
  const apiKey = normalizeApiKey(options.apiKey)
  const ipc = resolveIpcRenderer(options.ipcRenderer)

  const perIpc = registry.get(ipc as unknown as object) ?? new Map<string, TabsBridge>()
  const existing = perIpc.get(apiKey)
  if (existing) return existing

  const bridge = createTabsBridge({ ...options, ipcRenderer: ipc })
  const bridgeApi = resolveContextBridge(options.contextBridge)
  bridgeApi.exposeInMainWorld(apiKey, bridge)

  perIpc.set(apiKey, bridge)
  registry.set(ipc as unknown as object, perIpc)
  return bridge
}
