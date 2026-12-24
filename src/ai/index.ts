/**
 * ai 层的对外入口：把「AI 视图」一次性导出。
 *
 * 零 DOM 依赖；只依赖 `src/core` 与 `src/types`。
 *
 * 典型用法：
 * ```ts
 * import { TabsStore } from '@gws0920/electron-tabs/core'
 * import { getManifest, exec, describe, getState, createEventLog } from '@gws0920/electron-tabs/ai'
 *
 * const store = new TabsStore({ tabs: [{ title: '首页', url: '/home' }] })
 * tools.push(...getManifest().commands.map(toTool))       // 注册成工具
 * exec(store, { type: 'open', url: '/docs' })             // 下指令，永不抛异常
 * describe(store)                                         // 给模型看的摘要
 * getState(store)                                         // 深冻结的纯 JSON 快照
 * const log = createEventLog(store, { limit: 20 })        // 事件回放 / 调试
 * ```
 */

export {
  COMMAND_SPECS,
  COMMAND_TYPES,
  EVENT_TYPES,
  MANIFEST_DESCRIPTION,
  MANIFEST_NAME,
  MANIFEST_VERSION,
  getManifest,
} from './manifest'
export type { CommandSpec, FieldSpec, JsonSchemaType } from './manifest'

export {
  DEFAULT_EVENT_LOG_LIMIT,
  createEventLog,
  deepFreeze,
  exec,
  getState,
} from './exec'
export type { TabsEventLog, TabsEventLogEntry } from './exec'

export { describe } from './describe'

// 契约类型转发（定义在 src/types.ts）
export type {
  TabsCommand,
  TabsCommandResult,
  TabsEventMap,
  TabsEventType,
  TabsManifest,
  TabsSnapshot,
  TabsStoreApi,
} from '../types'
