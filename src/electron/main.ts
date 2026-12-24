/**
 * electron-tabs · Electron 主进程集成层
 *
 * 职责（见 docs/ARCHITECTURE.md §7）：
 *  - 管理「窗口 ↔ 标签」映射；
 *  - 处理渲染进程的 tear-off：调用宿主提供的 `createWindow` 新建窗口，并把标签状态带过去；
 *  - 保存每个窗口上报的 `TabsSnapshot`，供新窗口 / 重载后恢复；
 *  - 窗口关闭时把该窗口的标签状态通过回调交还宿主；
 *  - `dispose()` 摘掉所有 IPC handler 与窗口监听器。
 *
 * 安全约束：
 *  - 渲染进程不可信：payload 先做结构校验，再 JSON 净化（丢弃函数 / getter / 循环引用），
 *    最后深冻结后保存；非法输入一律返回 `{ ok:false, error }`，**绝不抛异常**；
 *  - 不使用 `nodeIntegration: true` / `contextIsolation: false`（那是原实现的做法）。
 *
 * 关于类型：`electron` 是外部依赖（`tsup.config.ts` 里 `external: ['electron']`），且不会作为
 * devDependency 安装，因此这里**不引入 electron 的类型声明**：运行时直接 import，
 * 形状由本文件的结构化接口（`TabsBrowserWindowLike` / `TabsIpcMainLike`）约束，
 * 真实的 `BrowserWindow` / `ipcMain` 结构上满足它们。
 */
import type { Badge, BadgeTone, TabId, TabState, TabsNode, TabsSnapshot } from '../types'

// @ts-ignore -- 未安装 electron 的类型声明（测试里由 tests/electron/__mocks__/electron.ts 顶替）
import { ipcMain as electronIpcMain, BrowserWindow as ElectronBrowserWindow } from 'electron'

/* ------------------------------------------------------------------ */
/* 通道常量                                                            */
/* ------------------------------------------------------------------ */

/** 默认通道前缀 */
export const DEFAULT_TABS_IPC_PREFIX = 'et-tabs'

export interface TabsIpcChannels {
  readonly prefix: string
  /** 渲染进程 → 主进程（invoke）：请求把标签拖成新窗口 */
  readonly tearOff: string
  /** 渲染进程 → 主进程（invoke）：上报当前窗口的标签快照 */
  readonly reportState: string
  /** 渲染进程 → 主进程（invoke）：请求当前窗口应恢复的快照 / 待接管标签 */
  readonly requestState: string
  /** 主进程 → 渲染进程（send）：把标签状态推给窗口 */
  readonly restore: string
}

const PREFIX_PATTERN = /^[A-Za-z0-9._-]+$/

/**
 * 生成通道常量对象。`prefix` 只允许 `[A-Za-z0-9._-]`，避免通道名被注入。
 * @throws {TypeError} 前缀非法（配置错误，不属于运行时 payload）
 */
export function createTabsIpcChannels(prefix: string = DEFAULT_TABS_IPC_PREFIX): TabsIpcChannels {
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

/** 默认通道（前缀 `et-tabs`）；需要自定义前缀时用 `createTabsIpcChannels(prefix)` */
export const TABS_IPC: TabsIpcChannels = createTabsIpcChannels()

/* ------------------------------------------------------------------ */
/* 结构化接口（不依赖 electron 的类型声明）                            */
/* ------------------------------------------------------------------ */

export interface TabsWebContentsLike {
  send(channel: string, ...args: unknown[]): void
}

/** 真实 `BrowserWindow` 结构上满足的最小接口 */
export interface TabsBrowserWindowLike {
  readonly id: number
  readonly webContents: TabsWebContentsLike
  on(event: 'closed', listener: () => void): unknown
  removeListener?(event: string, listener: (...args: never[]) => void): unknown
  off?(event: string, listener: (...args: never[]) => void): unknown
  isDestroyed?(): boolean
}

/* eslint-disable @typescript-eslint/no-explicit-any */
export interface TabsIpcMainLike {
  handle(channel: string, listener: (event: any, ...args: any[]) => any): void
  removeHandler(channel: string): void
  on?(channel: string, listener: (event: any, ...args: any[]) => void): void
  removeListener?(channel: string, listener: (event: any, ...args: any[]) => void): void
  removeAllListeners?(channel: string): void
}
/* eslint-enable @typescript-eslint/no-explicit-any */

/* ------------------------------------------------------------------ */
/* 结果与回调类型                                                      */
/* ------------------------------------------------------------------ */

export interface TabsTearOffPayload {
  tabId: TabId
  tab: TabState
  x: number
  y: number
}

export interface TabsTearOffResult {
  ok: boolean
  /** 新窗口 id（成功时） */
  windowId?: number
  error?: string
}

export interface TabsReportStateResult {
  ok: boolean
  /** 成功时返回上报快照的 rev */
  rev?: number
  error?: string
}

export interface TabsRequestStateResult {
  ok: boolean
  /** 该窗口最近一次上报的快照（没有则为 null） */
  snapshot: TabsSnapshot | null
  /** 主进程交给该窗口、但渲染进程还没接管的标签（tear-off 移交；深冻结） */
  tabs: readonly TabState[]
  error?: string
}

export interface TabsRegisterResult {
  ok: boolean
  windowId?: number
  error?: string
}

export interface TabsUnregisterResult {
  ok: boolean
  windowId?: number
  /** 该窗口最后的状态（交还宿主） */
  state: TabsSnapshot | null
  tabs: TabState[]
  error?: string
}

export interface TabsCreateWindowContext {
  /** 要带过去的标签（深冻结副本） */
  tab: TabState
  tabId: TabId
  x: number
  y: number
  /** 发起 tear-off 的窗口 id；发送方未注册时为 null */
  fromWindowId: number | null
}

export interface TabsWindowCreatedInfo {
  windowId: number
  window: TabsBrowserWindowLike
  /** tear-off 新建的窗口会带上标签；宿主自己注册的窗口为 null */
  tab: TabState | null
}

export interface TabsWindowClosedInfo {
  windowId: number
  window: TabsBrowserWindowLike
  /** 该窗口最后上报的快照；从未上报则为 null */
  state: TabsSnapshot | null
  /** 交还宿主的标签：有快照时取自快照，否则取尚未接管的标签 */
  tabs: TabState[]
}

export interface TabsTearOffInfo {
  ok: boolean
  tabId: TabId
  tab: TabState
  x: number
  y: number
  fromWindowId: number | null
  windowId?: number
  error?: string
}

export interface TabsWindowManagerOptions {
  /** 通道前缀，默认 `et-tabs` */
  prefix?: string
  /**
   * 宿主创建新窗口（tear-off 时调用）。返回的窗口会被自动注册。
   * 必须返回可用的窗口对象（`id` / `webContents.send` / `on('closed')`）。
   */
  createWindow: (ctx: TabsCreateWindowContext) => TabsBrowserWindowLike | Promise<TabsBrowserWindowLike>
  /** 可选注入（测试 / 多实例隔离），默认用 electron 的 `ipcMain` */
  ipcMain?: TabsIpcMainLike
  /** 可选注入，默认用 `BrowserWindow.fromWebContents` */
  fromWebContents?: (webContents: unknown) => TabsBrowserWindowLike | null
  /** 窗口被注册（宿主注册或 tear-off 新建） */
  onWindowCreated?: (info: TabsWindowCreatedInfo) => void
  /** 窗口关闭：把该窗口的标签状态交还宿主 */
  onWindowClosed?: (info: TabsWindowClosedInfo) => void
  /** tear-off 处理完成（成功或失败都会回调；payload 非法时不回调） */
  onTearOff?: (info: TabsTearOffInfo) => void
  /** 宿主回调抛错时的兜底；不提供则打印到 console.error */
  onError?: (error: unknown) => void
}

export interface TabsWindowManager {
  /** 本管理器使用的通道常量 */
  readonly channels: TabsIpcChannels
  /** 注册窗口（幂等：同一窗口重复注册不会重复挂监听） */
  registerWindow(window: TabsBrowserWindowLike): TabsRegisterResult
  /** 主动注销窗口；返回最后的状态，不触发 `onWindowClosed` */
  unregisterWindow(windowId: number): TabsUnregisterResult
  hasWindow(windowId: number): boolean
  getWindowIds(): number[]
  /** 该窗口最近一次上报的快照（深冻结），没有则为 null */
  getState(windowId: number): TabsSnapshot | null
  /** 主进程交给该窗口、尚未被接管的标签（深冻结） */
  getPendingTabs(windowId: number): readonly TabState[]
  /** 直接处理 tear-off（IPC handler 内部也走这里） */
  handleTearOff(payload: unknown, fromWindowId?: number | null): Promise<TabsTearOffResult>
  /** 直接处理状态上报 */
  handleReportState(payload: unknown, windowId: number | null): TabsReportStateResult
  /** 直接处理状态请求 */
  handleRequestState(windowId: number | null): TabsRequestStateResult
  /** 摘掉所有 IPC handler 与窗口监听器，之后不再响应 */
  dispose(): void
}

/* ------------------------------------------------------------------ */
/* 运行时校验                                                          */
/* ------------------------------------------------------------------ */

/** 树的最大嵌套深度，防止恶意 / 损坏的 payload 造成无限递归 */
const MAX_TREE_DEPTH = 32

const TONES: readonly BadgeTone[] = ['danger', 'accent', 'warning', 'success']

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function isBadge(value: unknown): value is Badge {
  if (!isPlainObject(value)) return false
  if (value.type !== 'dot' && value.type !== 'count') return false
  if (value.n !== undefined && !isFiniteNumber(value.n)) return false
  if (value.tone !== undefined && !TONES.includes(value.tone as BadgeTone)) return false
  return true
}

/** 校验单个标签（与 `src/types.ts` 的 `TabState` 一致，只做结构校验） */
export function isTabState(value: unknown): value is TabState {
  if (!isPlainObject(value)) return false
  if (!isNonEmptyString(value.id)) return false
  if (typeof value.title !== 'string') return false
  if (value.url !== undefined && typeof value.url !== 'string') return false
  if (value.icon !== undefined && typeof value.icon !== 'string') return false
  if (value.pinned !== undefined && typeof value.pinned !== 'boolean') return false
  if (value.loading !== undefined && typeof value.loading !== 'boolean') return false
  if (value.progress !== undefined && value.progress !== null && !isFiniteNumber(value.progress)) return false
  if (value.badge !== undefined && value.badge !== null && !isBadge(value.badge)) return false
  if (value.closable !== undefined && typeof value.closable !== 'boolean') return false
  if (value.meta !== undefined && !isPlainObject(value.meta)) return false
  return true
}

function isTabsNode(value: unknown, depth: number): value is TabsNode {
  if (depth > MAX_TREE_DEPTH) return false
  if (!isPlainObject(value)) return false
  if (value.type === 'pane') {
    if (!isNonEmptyString(value.id)) return false
    if (!Array.isArray(value.tabs) || !value.tabs.every(isNonEmptyString)) return false
    return value.activeId === null || isNonEmptyString(value.activeId)
  }
  if (value.type === 'split') {
    if (!isNonEmptyString(value.id)) return false
    if (value.dir !== 'row' && value.dir !== 'col') return false
    if (!isFiniteNumber(value.ratio)) return false
    return isTabsNode(value.a, depth + 1) && isTabsNode(value.b, depth + 1)
  }
  return false
}

/** 校验快照结构（与 `src/types.ts` 的 `TabsSnapshot` 一致；引用完整性另行检查） */
export function isTabsSnapshot(value: unknown): value is TabsSnapshot {
  if (!isPlainObject(value)) return false
  if (!isFiniteNumber(value.rev)) return false
  if (value.layout !== 'top' && value.layout !== 'side') return false
  if (!isPlainObject(value.tabs)) return false
  for (const [key, tab] of Object.entries(value.tabs)) {
    // key 必须是 tabId，避免 id 混淆
    if (!isTabState(tab) || tab.id !== key) return false
  }
  if (!isTabsNode(value.root, 0)) return false
  if (!(value.activePaneId === null || isNonEmptyString(value.activePaneId))) return false
  if (!Array.isArray(value.order) || !value.order.every(isNonEmptyString)) return false
  return true
}

/**
 * 引用完整性：面板引用的标签必须存在、全局唯一、`activeId` 合法、`order` 不引用未知标签。
 * （空面板 / 单孩子 split 这类归一化不变量交给 core 层，主进程不做归一化。）
 */
function checkSnapshotIntegrity(snapshot: TabsSnapshot): string | null {
  const seen = new Set<string>()
  const walk = (node: TabsNode): string | null => {
    if (node.type === 'pane') {
      for (const id of node.tabs) {
        if (!Object.prototype.hasOwnProperty.call(snapshot.tabs, id)) {
          return `面板 ${node.id} 引用了不存在的标签 ${id}`
        }
        if (seen.has(id)) return `标签 ${id} 在树中出现了多次`
        seen.add(id)
      }
      if (node.activeId !== null && !node.tabs.includes(node.activeId)) {
        return `面板 ${node.id} 的 activeId 不在面板内`
      }
      return null
    }
    return walk(node.a) ?? walk(node.b)
  }

  const problem = walk(snapshot.root)
  if (problem) return problem
  for (const id of snapshot.order) {
    if (!Object.prototype.hasOwnProperty.call(snapshot.tabs, id)) {
      return `order 引用了不存在的标签 ${id}`
    }
  }
  return null
}

/* ------------------------------------------------------------------ */
/* 净化 / 冻结                                                         */
/* ------------------------------------------------------------------ */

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

function toErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message) return error.message
  if (typeof error === 'string' && error) return error
  try {
    return JSON.stringify(error) ?? String(error)
  } catch {
    return String(error)
  }
}

type SanitizeResult = { ok: true; snapshot: TabsSnapshot } | { ok: false; error: string }

function sanitizeSnapshot(value: unknown): SanitizeResult {
  if (!isTabsSnapshot(value)) {
    return { ok: false, error: '快照结构不合法（与 src/types.ts 的 TabsSnapshot 不符）' }
  }
  let clone: TabsSnapshot
  try {
    clone = cloneJson(value)
  } catch (error) {
    return { ok: false, error: `快照无法序列化：${toErrorMessage(error)}` }
  }
  const problem = checkSnapshotIntegrity(clone)
  if (problem) return { ok: false, error: `快照不合法：${problem}` }
  return { ok: true, snapshot: deepFreeze(clone) }
}

function listTabs(snapshot: TabsSnapshot): TabState[] {
  const seen = new Set<string>()
  const out: TabState[] = []
  for (const id of snapshot.order) {
    const tab = snapshot.tabs[id]
    if (tab && !seen.has(id)) {
      seen.add(id)
      out.push(tab)
    }
  }
  for (const [id, tab] of Object.entries(snapshot.tabs)) {
    if (!seen.has(id)) {
      seen.add(id)
      out.push(tab)
    }
  }
  return out
}

function isUsableWindow(value: unknown): value is TabsBrowserWindowLike {
  if (typeof value !== 'object' || value === null) return false
  const win = value as Record<string, unknown>
  if (!isFiniteNumber(win.id)) return false
  const webContents = win.webContents
  if (typeof webContents !== 'object' || webContents === null) return false
  if (typeof (webContents as { send?: unknown }).send !== 'function') return false
  if (typeof win.on !== 'function') return false
  return true
}

const DISPOSED_ERROR = 'tabs 窗口管理器已 dispose'

/* ------------------------------------------------------------------ */
/* createTabsWindowManager                                             */
/* ------------------------------------------------------------------ */

export function createTabsWindowManager(options: TabsWindowManagerOptions): TabsWindowManager {
  if (!isPlainObject(options) || typeof options.createWindow !== 'function') {
    throw new TypeError('[electron-tabs] createTabsWindowManager 需要 options.createWindow 函数')
  }

  const channels = createTabsIpcChannels(options.prefix)
  const ipc = resolveIpcMain(options.ipcMain)
  const fromWebContents = options.fromWebContents ?? defaultFromWebContents

  /** windowId → 窗口条目 */
  const entries = new Map<number, { window: TabsBrowserWindowLike; onClosed: () => void }>()
  /** windowId → 最近一次上报的快照（深冻结） */
  const states = new Map<number, TabsSnapshot>()
  /** windowId → 交给该窗口但尚未被渲染进程接管的标签（深冻结） */
  const pending = new Map<number, readonly TabState[]>()
  /** 本管理器通过 `ipcMain.on` 注册的监听器（目前没有，保留给扩展用） */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const onListeners: Array<{ channel: string; listener: (event: any, ...args: any[]) => void }> = []
  let disposed = false

  function reportError(error: unknown): void {
    if (typeof options.onError === 'function') {
      try {
        options.onError(error)
        return
      } catch {
        /* onError 自己抛错：忽略，避免死循环 */
      }
    }
    try {
      console.error('[electron-tabs] 主进程回调异常：', error)
    } catch {
      /* ignore */
    }
  }

  function safeCallback<T>(callback: ((info: T) => void) | undefined, info: T): void {
    if (typeof callback !== 'function') return
    try {
      callback(info)
    } catch (error) {
      reportError(error)
    }
  }

  function detachClosedListener(entry: { window: TabsBrowserWindowLike; onClosed: () => void }): void {
    const win = entry.window
    try {
      if (typeof win.removeListener === 'function') win.removeListener('closed', entry.onClosed)
      else if (typeof win.off === 'function') win.off('closed', entry.onClosed)
    } catch (error) {
      reportError(error)
    }
  }

  /** 解析 IPC 事件的发送方窗口；未注册的窗口返回 null */
  function resolveWindowId(event: unknown): number | null {
    if (!isPlainObject(event)) return null
    const sender = (event as { sender?: unknown }).sender
    if (sender === undefined || sender === null) return null
    const win = fromWebContents(sender)
    if (win && isFiniteNumber(win.id) && entries.has(win.id)) return win.id
    for (const [id, entry] of entries) {
      if (entry.window.webContents === sender) return id
    }
    return null
  }

  function registerInternal(window: unknown, tab: TabState | null): TabsRegisterResult {
    if (disposed) return { ok: false, error: DISPOSED_ERROR }
    if (!isUsableWindow(window)) {
      return { ok: false, error: '窗口对象不合法（需要数值 id、webContents.send 与 on）' }
    }
    const windowId = window.id
    const existing = entries.get(windowId)
    if (existing) {
      // 同一窗口重复注册：幂等，不重复挂监听
      if (existing.window === window) return { ok: true, windowId }
      detachClosedListener(existing)
      entries.delete(windowId)
    }
    const entry = { window, onClosed: () => handleWindowClosed(windowId) }
    try {
      window.on('closed', entry.onClosed)
    } catch (error) {
      return { ok: false, error: `注册窗口监听失败：${toErrorMessage(error)}` }
    }
    entries.set(windowId, entry)
    safeCallback(options.onWindowCreated, { windowId, window, tab })
    return { ok: true, windowId }
  }

  function handleWindowClosed(windowId: number): void {
    const entry = entries.get(windowId)
    if (!entry) return
    entries.delete(windowId)
    detachClosedListener(entry)
    const state = states.get(windowId) ?? null
    const pendingTabs = pending.get(windowId) ?? []
    states.delete(windowId)
    pending.delete(windowId)
    safeCallback(options.onWindowClosed, {
      windowId,
      window: entry.window,
      state,
      tabs: state ? listTabs(state) : [...pendingTabs],
    })
  }

  /** 把「待接管标签 + 已保存快照」推给窗口（best-effort，渲染进程没准备好时由 requestState 兜底） */
  function pushRestore(windowId: number): void {
    const entry = entries.get(windowId)
    if (!entry) return
    const payload = deepFreeze({
      windowId,
      tabs: Object.freeze([...(pending.get(windowId) ?? [])]),
      snapshot: states.get(windowId) ?? null,
    })
    try {
      entry.window.webContents.send(channels.restore, payload)
    } catch (error) {
      reportError(error)
    }
  }

  async function handleTearOff(payload: unknown, fromWindowId: number | null = null): Promise<TabsTearOffResult> {
    if (disposed) return { ok: false, error: DISPOSED_ERROR }
    if (!isPlainObject(payload)) return { ok: false, error: 'tear-off payload 必须是对象' }

    const { tabId, tab, x, y } = payload
    if (!isNonEmptyString(tabId)) return { ok: false, error: 'tear-off payload 缺少合法的 tabId' }
    if (!isTabState(tab)) return { ok: false, error: 'tear-off payload 的 tab 不合法' }
    if (tab.id !== tabId) return { ok: false, error: 'tear-off payload 的 tabId 与 tab.id 不一致' }
    if (!isFiniteNumber(x) || !isFiniteNumber(y)) {
      return { ok: false, error: 'tear-off payload 的 x / y 必须是有限数字' }
    }

    let safeTab: TabState
    try {
      safeTab = deepFreeze(cloneJson(tab))
    } catch (error) {
      return { ok: false, error: `tear-off payload 无法序列化：${toErrorMessage(error)}` }
    }

    const base = { tabId, tab: safeTab, x, y, fromWindowId }

    let created: unknown
    try {
      created = await options.createWindow({ ...base })
    } catch (error) {
      const message = `创建窗口失败：${toErrorMessage(error)}`
      safeCallback(options.onTearOff, { ok: false, error: message, ...base })
      return { ok: false, error: message }
    }

    const registered = registerInternal(created, safeTab)
    if (!registered.ok || registered.windowId === undefined) {
      const message = registered.error ?? '新窗口不可用'
      safeCallback(options.onTearOff, { ok: false, error: message, ...base })
      return { ok: false, error: message }
    }

    const windowId = registered.windowId
    const list = [...(pending.get(windowId) ?? []), safeTab]
    pending.set(windowId, Object.freeze(list))
    pushRestore(windowId)
    safeCallback(options.onTearOff, { ok: true, windowId, ...base })
    return { ok: true, windowId }
  }

  function handleReportState(payload: unknown, windowId: number | null): TabsReportStateResult {
    if (disposed) return { ok: false, error: DISPOSED_ERROR }
    if (windowId === null || !entries.has(windowId)) {
      return { ok: false, error: '窗口未注册，无法上报状态' }
    }
    if (!isPlainObject(payload)) return { ok: false, error: 'state payload 必须是对象' }

    // 兼容 `{ snapshot }` 信封与裸快照两种写法
    const raw = 'snapshot' in payload ? payload.snapshot : payload
    const sanitized = sanitizeSnapshot(raw)
    if (!sanitized.ok) return { ok: false, error: sanitized.error }

    states.set(windowId, sanitized.snapshot)
    const waiting = pending.get(windowId)
    if (
      waiting &&
      waiting.length > 0 &&
      waiting.every((tab) => Object.prototype.hasOwnProperty.call(sanitized.snapshot.tabs, tab.id))
    ) {
      // 渲染进程已经把待接管标签并入自己的状态，移交完成
      pending.delete(windowId)
    }
    return { ok: true, rev: sanitized.snapshot.rev }
  }

  function handleRequestState(windowId: number | null): TabsRequestStateResult {
    if (disposed) return { ok: false, error: DISPOSED_ERROR, snapshot: null, tabs: [] }
    if (windowId === null || !entries.has(windowId)) {
      return { ok: false, error: '窗口未注册，无法请求状态', snapshot: null, tabs: [] }
    }
    return {
      ok: true,
      snapshot: states.get(windowId) ?? null,
      tabs: Object.freeze([...(pending.get(windowId) ?? [])]),
    }
  }

  /* ---- IPC 注册 ---- */

  const onTearOffMessage = async (event: unknown, payload: unknown): Promise<TabsTearOffResult> => {
    try {
      return await handleTearOff(payload, resolveWindowId(event))
    } catch (error) {
      reportError(error)
      return { ok: false, error: toErrorMessage(error) }
    }
  }

  const onReportStateMessage = (event: unknown, payload: unknown): TabsReportStateResult => {
    try {
      return handleReportState(payload, resolveWindowId(event))
    } catch (error) {
      reportError(error)
      return { ok: false, error: toErrorMessage(error) }
    }
  }

  const onRequestStateMessage = (event: unknown): TabsRequestStateResult => {
    try {
      return handleRequestState(resolveWindowId(event))
    } catch (error) {
      reportError(error)
      return { ok: false, error: toErrorMessage(error), snapshot: null, tabs: [] }
    }
  }

  const handleChannels = [channels.tearOff, channels.reportState, channels.requestState]
  const registered: string[] = []
  try {
    ipc.handle(channels.tearOff, onTearOffMessage)
    registered.push(channels.tearOff)
    ipc.handle(channels.reportState, onReportStateMessage)
    registered.push(channels.reportState)
    ipc.handle(channels.requestState, onRequestStateMessage)
    registered.push(channels.requestState)
  } catch (error) {
    // 注册失败（例如通道被占用）：把已经挂上的摘掉，避免泄漏
    for (const channel of registered) {
      try {
        ipc.removeHandler(channel)
      } catch {
        /* ignore */
      }
    }
    throw error
  }

  return {
    channels,

    registerWindow: (window) => registerInternal(window, null),

    unregisterWindow: (windowId) => {
      if (disposed) return { ok: false, error: DISPOSED_ERROR, state: null, tabs: [] }
      const entry = entries.get(windowId)
      if (!entry) return { ok: false, error: '窗口未注册', state: null, tabs: [] }
      entries.delete(windowId)
      detachClosedListener(entry)
      const state = states.get(windowId) ?? null
      const pendingTabs = pending.get(windowId) ?? []
      states.delete(windowId)
      pending.delete(windowId)
      return {
        ok: true,
        windowId,
        state,
        tabs: state ? listTabs(state) : [...pendingTabs],
      }
    },

    hasWindow: (windowId) => entries.has(windowId),

    getWindowIds: () => [...entries.keys()],

    getState: (windowId) => states.get(windowId) ?? null,

    getPendingTabs: (windowId) => Object.freeze([...(pending.get(windowId) ?? [])]),

    handleTearOff,

    handleReportState,

    handleRequestState,

    dispose: () => {
      if (disposed) return
      disposed = true
      for (const entry of entries.values()) detachClosedListener(entry)
      entries.clear()
      states.clear()
      pending.clear()
      for (const channel of handleChannels) {
        try {
          ipc.removeHandler(channel)
        } catch (error) {
          reportError(error)
        }
      }
      for (const { channel, listener } of onListeners) {
        try {
          if (typeof ipc.removeListener === 'function') ipc.removeListener(channel, listener)
          else if (typeof ipc.removeAllListeners === 'function') ipc.removeAllListeners(channel)
        } catch (error) {
          reportError(error)
        }
      }
      onListeners.length = 0
      // 这些通道名由本库独占：连同可能残留的 `ipcMain.on` 监听一起摘掉
      for (const channel of [channels.tearOff, channels.reportState, channels.requestState, channels.restore]) {
        try {
          if (typeof ipc.removeAllListeners === 'function') ipc.removeAllListeners(channel)
        } catch (error) {
          reportError(error)
        }
      }
    },
  }
}

/* ------------------------------------------------------------------ */
/* electron 运行时解析                                                 */
/* ------------------------------------------------------------------ */

function resolveIpcMain(injected?: TabsIpcMainLike): TabsIpcMainLike {
  const candidate = injected ?? (electronIpcMain as unknown as TabsIpcMainLike | undefined)
  if (
    !candidate ||
    typeof candidate.handle !== 'function' ||
    typeof candidate.removeHandler !== 'function'
  ) {
    throw new TypeError(
      '[electron-tabs] 无法获取 ipcMain：请在 Electron 主进程中调用 createTabsWindowManager，或通过 options.ipcMain 注入',
    )
  }
  return candidate
}

function defaultFromWebContents(webContents: unknown): TabsBrowserWindowLike | null {
  const holder = ElectronBrowserWindow as unknown as
    | { fromWebContents?: (webContents: unknown) => unknown }
    | undefined
  if (!holder || typeof holder.fromWebContents !== 'function') return null
  try {
    const win = holder.fromWebContents(webContents)
    return isUsableWindow(win) ? win : null
  } catch {
    return null
  }
}
