/**
 * ai/exec · 命令单入口 + 状态 / 事件工具
 *
 * 约定：
 *  - `exec()` **永不抛异常**：成功 `{ ok: true, data, rev }`，失败 `{ ok: false, error, rev }`；
 *  - `error` 是可以直接给模型看的短句，写清楚是哪个字段不合法 / 哪个目标不存在；
 *  - 参数校验复用 `manifest.ts` 里的 `COMMAND_SPECS`，与工具调用注册的 JSON Schema 完全一致；
 *  - 零 DOM 依赖。
 */

import {
  deepClone,
  findPane,
  findPaneOfTab,
  findSplit,
  isTabClosable,
  locateTab,
} from '../core'
import { COMMAND_SPECS, COMMAND_TYPES, EVENT_TYPES } from './manifest'
import type { CommandSpec, FieldSpec, JsonSchemaType } from './manifest'
import type {
  OpenInput,
  PaneNode,
  SplitInput,
  SplitNode,
  TabId,
  TabsCommand,
  TabsCommandResult,
  TabsEventType,
  TabsSnapshot,
  TabsStoreApi,
  TabsNode,
  TabState,
} from '../types'

/* ------------------------------------------------------------------ */
/* 工具                                                                */
/* ------------------------------------------------------------------ */

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isStoreLike(value: unknown): value is TabsStoreApi {
  if (!isPlainObject(value)) return false
  const store = value as Partial<TabsStoreApi>
  return typeof store.getSnapshot === 'function' && typeof store.on === 'function'
}

/** 读取当前 rev；store 不可用时退化为 0（绝不抛异常） */
function safeRev(store: unknown): number {
  try {
    const snapshot = (store as TabsStoreApi).getSnapshot()
    const rev = (snapshot as TabsSnapshot | undefined)?.rev
    return typeof rev === 'number' && Number.isFinite(rev) ? rev : 0
  } catch {
    return 0
  }
}

function errorMessage(error: unknown): string {
  if (error instanceof Error && typeof error.message === 'string' && error.message !== '') return error.message
  return String(error)
}

/** 把一个值描述成模型看得懂的短串 */
function describeValue(value: unknown): string {
  if (value === null) return 'null'
  if (value === undefined) return 'undefined'
  if (Array.isArray(value)) return 'array'
  const type = typeof value
  if (type === 'number') return Number.isFinite(value as number) ? `number(${String(value)})` : String(value)
  if (type === 'string') return `string(${JSON.stringify(value)})`
  if (type === 'object') return 'object'
  return type
}

function matchesType(type: JsonSchemaType, value: unknown): boolean {
  switch (type) {
    case 'string':
      return typeof value === 'string'
    case 'boolean':
      return typeof value === 'boolean'
    case 'number':
      return typeof value === 'number' && Number.isFinite(value)
    case 'integer':
      return typeof value === 'number' && Number.isInteger(value)
    case 'object':
      return isPlainObject(value)
    case 'array':
      return Array.isArray(value)
    case 'null':
      return value === null
    default:
      return false
  }
}

/** 校验一个字段值；返回错误短句或 null */
function validateValue(field: FieldSpec, value: unknown, label: string): string | null {
  if (!field.types.some(type => matchesType(type, value))) {
    return `${label} 必须是 ${field.types.join(' / ')}，收到 ${describeValue(value)}`
  }
  if (field.enum && !field.enum.includes(value as string)) {
    return `${label} 必须是 ${field.enum.join(' / ')} 之一，收到 ${describeValue(value)}`
  }
  if (typeof value === 'number') {
    if (field.minimum !== undefined && value < field.minimum) {
      return `${label} 不能小于 ${field.minimum}，收到 ${value}`
    }
    if (field.maximum !== undefined && value > field.maximum) {
      return `${label} 不能大于 ${field.maximum}，收到 ${value}`
    }
  }
  if (field.properties && isPlainObject(value)) {
    for (const key of Object.keys(value)) {
      if (!Object.prototype.hasOwnProperty.call(field.properties, key)) {
        return `${label} 不接受字段 "${key}"；可用字段：${Object.keys(field.properties).join(', ')}`
      }
    }
    for (const name of field.required ?? []) {
      if (value[name] === undefined) return `${label} 缺少必填字段 "${name}"`
    }
    for (const [name, sub] of Object.entries(field.properties)) {
      const subValue = value[name]
      if (subValue === undefined) continue
      const error = validateValue(sub, subValue, `${label} 的 "${name}"`)
      if (error) return error
    }
  }
  return null
}

/** 校验整条命令的形状与字段；返回错误短句或 null */
function validateCommand(spec: CommandSpec, raw: Record<string, unknown>): string | null {
  const allowed = ['type', ...Object.keys(spec.fields)]
  for (const key of Object.keys(raw)) {
    if (!allowed.includes(key)) {
      return `命令 ${spec.type} 不接受字段 "${key}"；可用字段：${allowed.join(', ')}`
    }
  }
  for (const name of spec.required) {
    if (raw[name] === undefined) return `命令 ${spec.type} 缺少必填字段 "${name}"`
  }
  for (const [name, field] of Object.entries(spec.fields)) {
    const value = raw[name]
    if (value === undefined) continue
    const error = validateValue(field, value, `字段 "${name}"`)
    if (error) return `命令 ${spec.type} 的${error}`
  }
  return null
}

/** 只取白名单里的字段，避免把 `type` 之类的多余键透传给 core */
function pick(raw: Record<string, unknown>, names: readonly string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const name of names) {
    if (raw[name] !== undefined) out[name] = raw[name]
  }
  return out
}

function findParentSplit(root: TabsNode, nodeId: string): SplitNode | undefined {
  if (root.type !== 'split') return undefined
  if (root.a.id === nodeId || root.b.id === nodeId) return root
  return findParentSplit(root.a, nodeId) ?? findParentSplit(root.b, nodeId)
}

function tabId(raw: Record<string, unknown>): TabId {
  return raw.tabId as TabId
}

/* ------------------------------------------------------------------ */
/* getState                                                            */
/* ------------------------------------------------------------------ */

function freezeDeep(value: unknown, seen: WeakSet<object>): void {
  if (value === null || typeof value !== 'object') return
  const obj = value as object
  if (seen.has(obj)) return
  seen.add(obj)
  Object.freeze(obj)
  for (const item of Array.isArray(value) ? value : Object.values(value as Record<string, unknown>)) {
    freezeDeep(item, seen)
  }
}

/** 递归冻结任意纯数据（数组 / 普通对象）；其它值原样返回 */
export function deepFreeze<T>(value: T): T {
  freezeDeep(value, new WeakSet<object>())
  return value
}

/**
 * 给模型看的状态：深冻结的纯 JSON 快照。
 * 模型（或宿主）拿到后改不动，也影响不到 store 内部状态。
 */
export function getState(store: TabsStoreApi): TabsSnapshot {
  return deepFreeze(store.getSnapshot())
}

/* ------------------------------------------------------------------ */
/* exec                                                                */
/* ------------------------------------------------------------------ */

type Outcome = { data: unknown } | { error: string }

const fail = (error: string): Outcome => ({ error })

function requireTab(snapshot: TabsSnapshot, id: TabId): Outcome | TabId {
  if (!Object.prototype.hasOwnProperty.call(snapshot.tabs, id)) {
    return fail(`标签 "${id}" 不存在`)
  }
  return id
}

function requirePane(snapshot: TabsSnapshot, id: string): Outcome | string {
  if (!findPane(snapshot.root, id)) return fail(`面板 "${id}" 不存在`)
  return id
}

function run(
  store: TabsStoreApi,
  snapshot: TabsSnapshot,
  type: TabsCommand['type'],
  raw: Record<string, unknown>,
): Outcome {
  switch (type) {
    case 'open': {
      const paneId = raw.paneId as string | undefined
      if (paneId !== undefined && !findPane(snapshot.root, paneId)) {
        return fail(`面板 "${paneId}" 不存在`)
      }
      const before = new Set(Object.keys(snapshot.tabs))
      const input = pick(raw, ['url', 'title', 'icon', 'pinned', 'activate', 'paneId', 'dedupe', 'meta'])
      const id = store.open(input as unknown as OpenInput)
      if (id === '') return fail('open 失败：store 拒绝了该输入（请检查 url / paneId）')
      return { data: { tabId: id, reused: before.has(id) } }
    }

    case 'close': {
      const id = tabId(raw)
      const missing = requireTab(snapshot, id)
      if (typeof missing !== 'string') return missing
      const tab = snapshot.tabs[id]
      if (!isTabClosable(tab)) {
        return fail(
          tab.pinned === true
            ? `标签 "${id}" 已固定，无法关闭（先 set-pinned 取消固定）`
            : `标签 "${id}" 不可关闭（closable: false）`,
        )
      }
      if (!store.close(id)) return fail(`close 失败：标签 "${id}" 无法关闭`)
      return { data: { tabId: id } }
    }

    case 'close-others': {
      const id = tabId(raw)
      const missing = requireTab(snapshot, id)
      if (typeof missing !== 'string') return missing
      return { data: { tabId: id, closed: store.closeOthers(id) } }
    }

    case 'close-all': {
      const paneId = raw.paneId as string | undefined
      if (paneId !== undefined && !findPane(snapshot.root, paneId)) {
        return fail(`面板 "${paneId}" 不存在`)
      }
      return { data: { paneId: paneId ?? null, closed: store.closeAll(paneId) } }
    }

    case 'activate': {
      const id = tabId(raw)
      const missing = requireTab(snapshot, id)
      if (typeof missing !== 'string') return missing
      if (!store.activate(id)) return fail(`activate 失败：标签 "${id}" 不存在`)
      return { data: { tabId: id } }
    }

    case 'update': {
      const id = tabId(raw)
      const missing = requireTab(snapshot, id)
      if (typeof missing !== 'string') return missing
      const patch = raw.patch as Record<string, unknown>
      if (!store.update(id, patch)) return fail(`update 失败：标签 "${id}" 的字段类型不合法`)
      return { data: { tabId: id } }
    }

    case 'set-title':
    case 'set-loading':
    case 'set-progress':
    case 'set-badge':
    case 'set-pinned': {
      const id = tabId(raw)
      const missing = requireTab(snapshot, id)
      if (typeof missing !== 'string') return missing
      const field =
        type === 'set-title'
          ? 'title'
          : type === 'set-loading'
            ? 'loading'
            : type === 'set-progress'
              ? 'progress'
              : type === 'set-badge'
                ? 'badge'
                : 'pinned'
      const patch = { [field]: raw[field] } as unknown as Partial<TabState>
      if (!store.update(id, patch)) return fail(`${type} 失败：标签 "${id}" 的字段类型不合法`)
      return { data: { tabId: id } }
    }

    case 'move': {
      const id = tabId(raw)
      const missing = requireTab(snapshot, id)
      if (typeof missing !== 'string') return missing
      const paneId = raw.paneId as string | undefined
      if (paneId !== undefined && !findPane(snapshot.root, paneId)) {
        return fail(`面板 "${paneId}" 不存在`)
      }
      const input = pick(raw, ['tabId', 'paneId', 'index']) as { tabId: TabId; paneId?: string; index?: number }
      if (!store.move(input)) return fail(`move 失败：标签 "${id}" 无法移动到目标位置`)
      const location = locateTab(store.getSnapshot().root, id)
      return { data: { tabId: id, paneId: location?.paneId ?? null, index: location?.index ?? null } }
    }

    case 'split': {
      const paneId = raw.paneId as string
      const paneMissing = requirePane(snapshot, paneId)
      if (typeof paneMissing !== 'string') return paneMissing
      const id = tabId(raw)
      const tabMissing = requireTab(snapshot, id)
      if (typeof tabMissing !== 'string') return tabMissing
      const source = findPaneOfTab(snapshot.root, id) as PaneNode | undefined
      if (!source) return fail(`标签 "${id}" 不在任何面板里`)
      if (source.tabs.length <= 1) {
        return fail(`split 失败：标签 "${id}" 所在面板只剩它一个标签，拆出去会留下空面板（空面板会被自动清理）`)
      }
      const input = pick(raw, ['paneId', 'edge', 'tabId', 'ratio']) as unknown as SplitInput
      const newPaneId = store.split(input)
      if (newPaneId === null) return fail(`split 失败：面板 "${paneId}" 无法拆分`)
      const split = findParentSplit(store.getSnapshot().root, newPaneId)
      return { data: { paneId: newPaneId, splitId: split?.id ?? null } }
    }

    case 'close-pane': {
      const paneId = raw.paneId as string
      const paneMissing = requirePane(snapshot, paneId)
      if (typeof paneMissing !== 'string') return paneMissing
      const pane = findPane(snapshot.root, paneId) as PaneNode
      const closed = [...pane.tabs]
      if (!store.closePane(paneId)) return fail(`close-pane 失败：面板 "${paneId}" 无法关闭`)
      return { data: { paneId, closed } }
    }

    case 'resize': {
      const splitId = raw.splitId as string
      if (!findSplit(snapshot.root, splitId)) return fail(`分屏 "${splitId}" 不存在`)
      if (!store.setRatio(splitId, raw.ratio as number)) return fail(`resize 失败：分屏 "${splitId}" 无法调整`)
      const split = findSplit(store.getSnapshot().root, splitId)
      return { data: { splitId, ratio: split?.ratio ?? (raw.ratio as number) } }
    }

    case 'set-layout': {
      const layout = raw.layout as 'top' | 'side'
      store.setLayout(layout)
      return { data: { layout: store.getSnapshot().layout } }
    }

    case 'goto': {
      const url = raw.url as string
      if (url === '') return fail('命令 goto 的字段 "url" 不能为空')
      const before = new Set(Object.keys(snapshot.tabs))
      const input = pick(raw, ['title'])
      const id = store.goto(url, input)
      if (id === '') return fail(`goto 失败：无法打开 "${url}"`)
      return { data: { tabId: id, reused: before.has(id) } }
    }

    case 'tear-off': {
      const id = tabId(raw)
      const missing = requireTab(snapshot, id)
      if (typeof missing !== 'string') return missing
      const x = (raw.x as number | undefined) ?? 0
      const y = (raw.y as number | undefined) ?? 0
      store.requestTearOff(id, x, y)
      return { data: { tabId: id, x, y } }
    }

    case 'get-state':
      return { data: getState(store) }

    default:
      return fail(`未知命令 "${String(type)}"`)
  }
}

/**
 * 命令单入口：把一条 `TabsCommand` 应用到 store 上。
 * **永不抛异常** —— 未知命令 / 非法参数 / 目标不存在都会变成 `{ ok: false, error, rev }`。
 */
export function exec(store: TabsStoreApi, command: TabsCommand): TabsCommandResult {
  try {
    if (!isStoreLike(store)) {
      return { ok: false, error: 'store 不可用：需要 TabsStore 实例（或等价的 TabsStoreApi 实现）', rev: 0 }
    }
    const snapshot = store.getSnapshot()

    if (!isPlainObject(command)) {
      return { ok: false, error: `命令必须是对象，收到 ${describeValue(command)}`, rev: snapshot.rev }
    }
    const raw = command as unknown as Record<string, unknown>
    const type = raw.type
    if (typeof type !== 'string' || type === '') {
      return { ok: false, error: '命令缺少有效的 "type" 字段（字符串）', rev: snapshot.rev }
    }
    if (!Object.prototype.hasOwnProperty.call(COMMAND_SPECS, type)) {
      return {
        ok: false,
        error: `未知命令 "${type}"；可用命令：${COMMAND_TYPES.join(', ')}`,
        rev: snapshot.rev,
      }
    }
    const spec = (COMMAND_SPECS as unknown as Record<string, CommandSpec>)[type]
    const invalid = validateCommand(spec, raw)
    if (invalid) return { ok: false, error: invalid, rev: snapshot.rev }

    const outcome = run(store, snapshot, spec.type, raw)
    const rev = store.getSnapshot().rev
    if ('error' in outcome) return { ok: false, error: outcome.error, rev }
    return { ok: true, data: outcome.data, rev }
  } catch (error) {
    return { ok: false, error: `执行失败：${errorMessage(error)}`, rev: safeRev(store) }
  }
}

/* ------------------------------------------------------------------ */
/* 事件日志                                                            */
/* ------------------------------------------------------------------ */

/** 默认保留的事件条数 */
export const DEFAULT_EVENT_LOG_LIMIT = 50

/** 一条事件日志 */
export interface TabsEventLogEntry {
  /** 事件发生后的快照版本号 */
  rev: number
  type: TabsEventType
  /** 一句话摘要，给人 / 模型看 */
  summary: string
  /** 事件载荷的纯 JSON 副本（`change` 只保留 reason，不含整份快照） */
  detail: Record<string, unknown>
}

/** 事件日志：记录最近的事件，便于回放与调试 */
export interface TabsEventLog {
  /** 当前的日志条目（每次读取都返回新的深冻结数组） */
  readonly entries: TabsEventLogEntry[]
  /** 退订所有事件；可重复调用 */
  dispose(): void
}

function oneLine(value: unknown): string {
  const text = typeof value === 'string' ? value : String(value ?? '')
  return text.replace(/[\r\n]+/g, ' ').trim()
}

function percent(value: unknown): string {
  return typeof value === 'number' && Number.isFinite(value) ? `${Math.round(value * 100)}%` : String(value)
}

function tabLabel(tab: unknown): string {
  if (!isPlainObject(tab)) return '（未知标签）'
  const id = oneLine(tab.id)
  const title = oneLine(tab.title)
  return title === '' ? id : `${id}「${title}」`
}

function summarize(type: TabsEventType, detail: Record<string, unknown>, rev: number): string {
  switch (type) {
    case 'tab-open':
      return `打开标签 ${tabLabel(detail.tab)} 到面板 ${oneLine(detail.paneId)} 第 ${oneLine(detail.index)} 位${
        detail.reused === true ? '（复用已有标签）' : ''
      }`
    case 'tab-close':
      return `关闭标签 ${tabLabel(detail.tab)}（面板 ${oneLine(detail.paneId)}，原因 ${oneLine(detail.reason)}）`
    case 'tab-activate':
      return `激活标签 ${oneLine(detail.tabId)}（面板 ${oneLine(detail.paneId)}，原 ${oneLine(detail.prevTabId ?? '无')}）`
    case 'tab-update': {
      const patch = isPlainObject(detail.patch) ? Object.keys(detail.patch) : []
      return `更新标签 ${oneLine(detail.tabId)}：${patch.join(', ') || '（无变化）'}`
    }
    case 'tab-move': {
      const from = isPlainObject(detail.from) ? detail.from : {}
      const to = isPlainObject(detail.to) ? detail.to : {}
      return `移动标签 ${oneLine(detail.tabId)}：${oneLine(from.paneId)}[${oneLine(from.index)}] → ${oneLine(to.paneId)}[${oneLine(to.index)}]`
    }
    case 'pane-split':
      return `分屏：面板 ${oneLine(detail.paneId)} 的 ${oneLine(detail.edge)} 侧新建 ${oneLine(detail.newPaneId)}（${oneLine(detail.splitId)}，${oneLine(detail.dir)}，比例 ${percent(detail.ratio)}）`
    case 'pane-remove':
      return `移除面板 ${oneLine(detail.paneId)}（原因 ${oneLine(detail.reason)}）`
    case 'pane-resize':
      return `调整分屏 ${oneLine(detail.splitId)} 的比例到 ${percent(detail.ratio)}`
    case 'pane-activate':
      return `焦点面板 ${oneLine(detail.prevPaneId ?? '无')} → ${oneLine(detail.paneId)}`
    case 'layout-change':
      return `布局 ${oneLine(detail.prev)} → ${oneLine(detail.layout)}`
    case 'tear-off':
      return `请求拖出标签 ${tabLabel(detail.tab)}（x=${oneLine(detail.x)}, y=${oneLine(detail.y)}）`
    case 'change':
    default:
      return `状态变更（原因 ${oneLine(detail.reason)}，rev ${rev}）`
  }
}

function toDetail(type: TabsEventType, detail: unknown): Record<string, unknown> {
  if (!isPlainObject(detail)) return {}
  if (type === 'change') {
    const reason = detail.reason
    return typeof reason === 'string' ? { reason } : {}
  }
  return deepClone(detail)
}

function toLimit(value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) return DEFAULT_EVENT_LOG_LIMIT
  return value
}

/**
 * 事件日志：记录 store 最近发出的事件（`rev` / `type` / 摘要 / 载荷）。
 * 只保留最新的 `limit` 条；`entries` 是纯 JSON 数组的深冻结副本。
 */
export function createEventLog(
  store: TabsStoreApi,
  options: { limit?: number } = {},
): TabsEventLog {
  const limit = toLimit(isPlainObject(options) ? options.limit : undefined)
  const buffer: TabsEventLogEntry[] = []
  const offs: Array<() => void> = []

  const record = (type: TabsEventType, detail: unknown): void => {
    const payload = toDetail(type, detail)
    const rev = safeRev(store)
    buffer.push({ rev, type, summary: summarize(type, payload, rev), detail: payload })
    while (buffer.length > limit) buffer.shift()
  }

  if (isStoreLike(store)) {
    for (const type of EVENT_TYPES) {
      try {
        const off = store.on(type, (detail: unknown) => record(type, detail))
        if (typeof off === 'function') offs.push(off)
      } catch {
        // 单个事件订阅失败不影响其它事件
      }
    }
  }

  let disposed = false
  return {
    get entries(): TabsEventLogEntry[] {
      return deepFreeze(buffer.map(entry => ({ ...entry, detail: deepClone(entry.detail) })))
    },
    dispose(): void {
      if (disposed) return
      disposed = true
      for (const off of offs) {
        try {
          off()
        } catch {
          // 退订失败不影响调用方
        }
      }
      offs.length = 0
    },
  }
}
