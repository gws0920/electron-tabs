/**
 * electron-tabs · 公共出口
 *
 * 只想注册自定义元素的话，用副作用入口：
 *   import '@gws0920/electron-tabs/define'
 * 这里导出的是「可编程」的部分：状态 store、元素类、AI 视图与全部类型。
 */

export type * from './types'

/* 状态与命令（零 DOM 依赖，可在主进程 / Node 里用） */
export { TabsStore, isTabClosable, isTabUserClosable } from './core/store'
export { normalizeUrl, createDedupeKey, defaultDedupeKey, DEDUPE_BASE } from './core/dedupe'
export { MIN_RATIO, MAX_RATIO, clampRatio, collectPanes, collectTabIds, findPane, locateTab } from './core/tree'
export { IdFactory, createIdFactory } from './core/ids'

/* 自定义元素（Light DOM，样式见 @gws0920/electron-tabs/styles.css） */
export { EtTabs, defineTabs } from './dom/tabs'
export { EtTabBar, defineTabBar } from './dom/tab-bar'
export type { TabBarOptions } from './dom/tab-bar'

/* AI 视图：manifest / exec / describe / 事件日志 */
export {
  getManifest,
  exec,
  describe,
  getState,
  createEventLog,
  deepFreeze,
  COMMAND_TYPES,
  EVENT_TYPES,
  DEFAULT_EVENT_LOG_LIMIT,
} from './ai'
export type { TabsEventLog, TabsEventLogEntry, CommandSpec, FieldSpec } from './ai'
