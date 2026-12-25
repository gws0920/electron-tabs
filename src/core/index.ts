/**
 * core 的对外入口：dom / ai / electron 层只从这里 import。
 *
 * 零 DOM 依赖；不依赖 electron / ai。
 */

export { IdFactory, createIdFactory } from './ids'
export type { IdCounters, IdPrefix } from './ids'

export { Emitter } from './emitter'
export type { EmitterErrorHandler, EmitterListener } from './emitter'

export { DEDUPE_BASE, createDedupeKey, defaultDedupeKey, hasDedupeUrl, normalizeUrl } from './dedupe'

export {
  MAX_RATIO,
  MIN_RATIO,
  clampRatio,
  cloneNode,
  cloneTab,
  collectPanes,
  collectTabIds,
  deepClone,
  findOrphanTabs,
  findPane,
  findPaneOfTab,
  findSplit,
  isPane,
  isSplit,
  locateTab,
  normalizeTree,
  replaceNode,
} from './tree'
export type { NormalizeResult, ReplaceResult } from './tree'

export { TabsStore, isTabClosable, isTabUserClosable } from './store'
export type { TabsStoreHooks } from './store'

// 契约类型转发（定义在 src/types.ts，这里只做 re-export，方便上层一处引入）
export type {
  Badge,
  BadgeTone,
  DedupeFn,
  DedupeOptions,
  Edge,
  Layout,
  MoveInput,
  OpenInput,
  PaneId,
  PaneNode,
  SplitDir,
  SplitId,
  SplitInput,
  SplitNode,
  TabId,
  TabLocation,
  TabsEventMap,
  TabsEventType,
  TabsListener,
  TabsNode,
  TabsSnapshot,
  TabsStoreApi,
  TabsStoreOptions,
  TabState,
} from '../types'
