/**
 * ai/manifest · 机器可读的 API 描述（工具调用注册用）
 *
 * 这里是 **单一事实来源**：`COMMAND_SPECS` 既用来生成 `getManifest()` 的 JSON Schema，
 * 也被 `exec()` 用来做参数校验 —— 两者不可能各写一份而互相漂移。
 *
 * 约束：
 *  - 纯数据，可 `JSON.stringify`；每次调用都返回全新的对象（外部改不动内部常量）；
 *  - 与 `src/types.ts` 的 `TabsCommand` / `TabsEventMap` 逐项对齐（由 tests/ai/manifest.test.ts 锁住）；
 *  - 零 DOM 依赖。
 */

import { MAX_RATIO, MIN_RATIO } from '../core'
import type { TabsCommand, TabsEventType, TabsManifest } from '../types'

/* ------------------------------------------------------------------ */
/* 字段描述（JSON Schema draft-07 兼容子集）                           */
/* ------------------------------------------------------------------ */

/** draft-07 里 `type` 允许的取值 */
export type JsonSchemaType = 'string' | 'boolean' | 'number' | 'integer' | 'object' | 'array' | 'null'

/** 单个字段的描述；`exec` 用同一份描述做校验 */
export interface FieldSpec {
  description: string
  /** 允许的类型；多于一个时在 Schema 里输出成数组（如 `['number', 'null']`） */
  types: readonly JsonSchemaType[]
  enum?: readonly string[]
  minimum?: number
  maximum?: number
  /** object 类型的子字段；给出后按 `additionalProperties: false` 严格校验 */
  properties?: Record<string, FieldSpec>
  required?: readonly string[]
  /** 允许任意字段（meta 这类自由数据） */
  freeform?: boolean
}

/** 一个命令的描述 */
export interface CommandSpec {
  type: TabsCommand['type']
  description: string
  /** 除 `type` 以外的字段 */
  fields: Record<string, FieldSpec>
  /** 必填字段（不含 `type`，`type` 永远必填） */
  required: readonly string[]
}

export const MANIFEST_NAME = 'electron-tabs'
export const MANIFEST_VERSION = '1.0.0'
export const MANIFEST_DESCRIPTION =
  '多标签 + 分屏面板的状态机。所有变更都通过命令完成；状态是纯 JSON 快照，每次真实变更 rev +1。'

/** 命令清单（顺序即 manifest 里的顺序）；与 `TabsCommand['type']` 双向对齐 */
export const COMMAND_TYPES = [
  'open',
  'close',
  'close-others',
  'close-all',
  'activate',
  'update',
  'set-title',
  'set-loading',
  'set-progress',
  'set-badge',
  'set-pinned',
  'move',
  'split',
  'close-pane',
  'resize',
  'set-layout',
  'goto',
  'tear-off',
  'get-state',
] as const satisfies readonly TabsCommand['type'][]

/** 事件清单；与 `TabsEventMap` 的键双向对齐 */
export const EVENT_TYPES = [
  'change',
  'tab-open',
  'tab-close',
  'tab-activate',
  'tab-update',
  'tab-move',
  'pane-split',
  'pane-remove',
  'pane-resize',
  'pane-activate',
  'layout-change',
  'tear-off',
] as const satisfies readonly TabsEventType[]

/* ------------------------------------------------------------------ */
/* 复用字段                                                            */
/* ------------------------------------------------------------------ */

const TAB_ID: FieldSpec = { description: '目标标签 id（形如 "t1"）', types: ['string'] }
const PANE_ID: FieldSpec = { description: '目标面板 id（形如 "p1"）', types: ['string'] }
const SPLIT_ID: FieldSpec = { description: '目标分屏 id（形如 "s1"）', types: ['string'] }
const TITLE: FieldSpec = { description: '标签标题', types: ['string'] }
const ICON: FieldSpec = { description: '图标：emoji / 字符 / 图片 URL，交给宿主解释', types: ['string'] }
const PINNED: FieldSpec = { description: '是否固定；固定标签排在面板最前且不可关闭', types: ['boolean'] }
const LOADING: FieldSpec = { description: '是否加载中', types: ['boolean'] }
const PROGRESS: FieldSpec = {
  description: '加载进度 0 ~ 1；null 表示不显示进度条',
  types: ['number', 'null'],
  minimum: 0,
  maximum: 1,
}
const BADGE: FieldSpec = {
  description: '提醒标记；null 表示清除',
  types: ['object', 'null'],
  properties: {
    type: { description: 'dot = 红点；count = 数字提醒', types: ['string'], enum: ['dot', 'count'] },
    n: { description: 'count 时的数字，超过 99 显示 99+', types: ['integer'], minimum: 0 },
    tone: {
      description: '提醒色调',
      types: ['string'],
      enum: ['danger', 'accent', 'warning', 'success'],
    },
  },
  required: ['type'],
}
const META: FieldSpec = {
  description: '使用者自定义数据，库不做解释（任意 JSON 对象）',
  types: ['object'],
  freeform: true,
}
const RATIO: FieldSpec = {
  description: `分屏比例：a（第一侧）所占比例，${MIN_RATIO} ~ ${MAX_RATIO}`,
  types: ['number'],
  minimum: MIN_RATIO,
  maximum: MAX_RATIO,
}
const PATCH: FieldSpec = {
  description: '要修改的字段集合（只写需要改的键；id 会被忽略）',
  types: ['object'],
  properties: {
    id: { description: '只读，传入会被忽略', types: ['string'] },
    title: TITLE,
    url: { description: '标签地址', types: ['string'] },
    icon: ICON,
    pinned: PINNED,
    loading: LOADING,
    progress: PROGRESS,
    badge: BADGE,
    closable: { description: '是否可关闭', types: ['boolean'] },
    meta: META,
  },
  required: [],
}

/* ------------------------------------------------------------------ */
/* 命令描述                                                            */
/* ------------------------------------------------------------------ */

/** 每个命令都必须在这里有一条描述；多写或漏写都会被 `satisfies` 拦下 */
export const COMMAND_SPECS = {
  open: {
    type: 'open',
    description: '新建一个标签；url 命中已打开的标签时改为激活它（去重）',
    fields: {
      url: { description: '标签地址；用于「已打开则复用」的去重键', types: ['string'] },
      title: { description: '标签标题；省略时用 url', types: ['string'] },
      icon: ICON,
      pinned: PINNED,
      activate: { description: '是否激活新标签，默认 true', types: ['boolean'] },
      paneId: { description: '目标面板，默认当前焦点面板', types: ['string'] },
      dedupe: { description: '是否参与去重，默认按 store 配置；false 强制新建', types: ['boolean'] },
      meta: META,
    },
    required: [],
  },
  close: {
    type: 'close',
    description: '关闭一个标签（固定标签与 closable: false 的标签不可关闭）',
    fields: { tabId: TAB_ID },
    required: ['tabId'],
  },
  'close-others': {
    type: 'close-others',
    description: '关闭目标标签所在面板里的其它可关闭标签',
    fields: { tabId: TAB_ID },
    required: ['tabId'],
  },
  'close-all': {
    type: 'close-all',
    description: '关闭所有面板（或指定面板）里可关闭的标签',
    fields: { paneId: { description: '只关闭这个面板；省略则关闭全部面板', types: ['string'] } },
    required: [],
  },
  activate: {
    type: 'activate',
    description: '激活一个标签，并把焦点移到它所在的面板',
    fields: { tabId: TAB_ID },
    required: ['tabId'],
  },
  update: {
    type: 'update',
    description: '批量修改一个标签的字段（只写需要改的键）',
    fields: { tabId: TAB_ID, patch: PATCH },
    required: ['tabId', 'patch'],
  },
  'set-title': {
    type: 'set-title',
    description: '修改标签标题',
    fields: { tabId: TAB_ID, title: TITLE },
    required: ['tabId', 'title'],
  },
  'set-loading': {
    type: 'set-loading',
    description: '设置标签的加载中状态',
    fields: { tabId: TAB_ID, loading: LOADING },
    required: ['tabId', 'loading'],
  },
  'set-progress': {
    type: 'set-progress',
    description: '设置标签的加载进度（null 表示隐藏进度条）',
    fields: { tabId: TAB_ID, progress: PROGRESS },
    required: ['tabId', 'progress'],
  },
  'set-badge': {
    type: 'set-badge',
    description: '设置标签的提醒标记（null 表示清除）',
    fields: { tabId: TAB_ID, badge: BADGE },
    required: ['tabId', 'badge'],
  },
  'set-pinned': {
    type: 'set-pinned',
    description: '固定 / 取消固定一个标签',
    fields: { tabId: TAB_ID, pinned: PINNED },
    required: ['tabId', 'pinned'],
  },
  move: {
    type: 'move',
    description: '把标签移动到某个面板的某个位置（省略 paneId 则在原面板内重排）',
    fields: {
      tabId: TAB_ID,
      paneId: { description: '目标面板，默认标签当前所在面板', types: ['string'] },
      index: { description: '目标位置（0 起）；省略则追加到末尾', types: ['integer'], minimum: 0 },
    },
    required: ['tabId'],
  },
  split: {
    type: 'split',
    description: '把一个标签拖到目标面板的某条边，拆出新的面板（tabId 必填：空面板会被自动清理）',
    fields: {
      paneId: PANE_ID,
      edge: {
        description: '新面板出现在目标面板的哪一条边（left/right = 左右并排；top/bottom = 上下堆叠）',
        types: ['string'],
        enum: ['left', 'right', 'top', 'bottom'],
      },
      tabId: { description: '要移到新面板的标签（必填）', types: ['string'] },
      ratio: RATIO,
    },
    required: ['paneId', 'edge', 'tabId'],
  },
  'close-pane': {
    type: 'close-pane',
    description: '关闭一个面板，连同其中的所有标签',
    fields: { paneId: PANE_ID },
    required: ['paneId'],
  },
  resize: {
    type: 'resize',
    description: '调整某个分屏的比例',
    fields: { splitId: SPLIT_ID, ratio: RATIO },
    required: ['splitId', 'ratio'],
  },
  'set-layout': {
    type: 'set-layout',
    description: '切换标签条位置：top = 顶部；side = 左侧',
    fields: {
      layout: {
        description: '标签条位置',
        types: ['string'],
        enum: ['top', 'side'],
      },
    },
    required: ['layout'],
  },
  goto: {
    type: 'goto',
    description: '跳转到某个地址：已打开则激活已有标签，否则新建',
    fields: {
      url: { description: '要跳转的地址（不能为空）', types: ['string'] },
      title: { description: '新建时的标题；省略时用 url', types: ['string'] },
    },
    required: ['url'],
  },
  'tear-off': {
    type: 'tear-off',
    description: '请求把标签拖出成新窗口（只发事件，不改状态；由宿主决定如何处理）',
    fields: {
      tabId: TAB_ID,
      x: { description: '拖出位置的水平坐标（px），默认 0', types: ['number'] },
      y: { description: '拖出位置的垂直坐标（px），默认 0', types: ['number'] },
    },
    required: ['tabId'],
  },
  'get-state': {
    type: 'get-state',
    description: '读取当前状态快照（深冻结的纯 JSON）',
    fields: {},
    required: [],
  },
} satisfies Record<TabsCommand['type'], CommandSpec>

/* ------------------------------------------------------------------ */
/* 事件描述                                                            */
/* ------------------------------------------------------------------ */

const EVENT_SPECS: ReadonlyArray<{ type: TabsEventType; description: string; payload: string }> = [
  {
    type: 'change',
    description: '任何状态变更都会触发，且总是同一批事件的最后一个',
    payload: '{ snapshot: TabsSnapshot, reason: string } —— 最新快照与触发原因（open / close / move / split …）',
  },
  {
    type: 'tab-open',
    description: '标签被打开，或命中去重复用了已有标签',
    payload: '{ tab: TabState, paneId, index, reused: boolean } —— reused 为 true 表示复用了已有标签',
  },
  {
    type: 'tab-close',
    description: '标签被关闭',
    payload: '{ tabId, tab: TabState, paneId, reason: "api" | "user" } —— 关闭前的标签副本',
  },
  {
    type: 'tab-activate',
    description: '面板内的激活标签发生变化',
    payload: '{ tabId, paneId, prevTabId: TabId | null }',
  },
  {
    type: 'tab-update',
    description: '标签字段被修改',
    payload: '{ tabId, patch: Partial<TabState>, tab: TabState } —— patch 只含真正生效的字段',
  },
  {
    type: 'tab-move',
    description: '标签被移动（重排或跨面板）',
    payload: '{ tabId, from: { paneId, index }, to: { paneId, index } }',
  },
  {
    type: 'pane-split',
    description: '面板被拆分',
    payload: '{ paneId, newPaneId, splitId, dir: "row" | "col", edge, ratio }',
  },
  {
    type: 'pane-remove',
    description: '面板被移除',
    payload: '{ paneId, reason: "empty" | "api" } —— empty 表示最后一个标签被关掉后自动清理',
  },
  {
    type: 'pane-resize',
    description: '分屏比例被调整',
    payload: '{ splitId, ratio }',
  },
  {
    type: 'pane-activate',
    description: '焦点面板发生变化',
    payload: '{ paneId, prevPaneId: PaneId | null }',
  },
  {
    type: 'layout-change',
    description: '标签条位置发生变化',
    payload: '{ layout: "top" | "side", prev }',
  },
  {
    type: 'tear-off',
    description: '请求把标签拖出成新窗口（不改状态）',
    payload: '{ tabId, tab: TabState, x, y } —— 由宿主（Electron 主进程 / 浏览器弹窗）处理',
  },
]

/* ------------------------------------------------------------------ */
/* 状态结构                                                            */
/* ------------------------------------------------------------------ */

const STATE_DESCRIPTION =
  'TabsSnapshot：纯 JSON 状态快照。树不变量 —— 标签 id 全局唯一、面板不为空（最后一个面板除外）、' +
  '不存在只有一个孩子的 split、固定标签排在面板最前。order 是深度优先遍历面板树得到的全局顺序。'

function tabStateSchema(): Record<string, unknown> {
  return {
    type: 'object',
    description: '一个标签',
    properties: {
      id: { type: 'string', description: '标签 id（形如 "t1"）' },
      title: { type: 'string', description: '标题' },
      url: { type: 'string', description: '地址；去重键来源，可缺省' },
      icon: { type: 'string', description: '图标：emoji / 字符 / 图片 URL' },
      pinned: { type: 'boolean', description: '是否固定' },
      loading: { type: 'boolean', description: '是否加载中' },
      progress: { type: ['number', 'null'], description: '加载进度 0 ~ 1；null / 缺省表示不显示' },
      badge: {
        description: '提醒标记',
        oneOf: [
          { type: 'null' },
          {
            type: 'object',
            properties: {
              type: { type: 'string', enum: ['dot', 'count'], description: 'dot = 红点；count = 数字' },
              n: { type: 'number', description: 'count 时的数字' },
              tone: {
                type: 'string',
                enum: ['danger', 'accent', 'warning', 'success'],
                description: '色调',
              },
            },
            required: ['type'],
            additionalProperties: false,
          },
        ],
      },
      closable: { type: 'boolean', description: '是否可关闭；默认 true，固定标签默认不可关闭' },
      meta: { type: 'object', description: '使用者自定义数据，库不做解释' },
    },
    required: ['id', 'title'],
    additionalProperties: false,
  }
}

function stateSchema(): Record<string, unknown> {
  const paneSchema: Record<string, unknown> = {
    type: 'object',
    description: '面板：持有一组标签',
    properties: {
      type: { type: 'string', const: 'pane', enum: ['pane'], description: '节点类型' },
      id: { type: 'string', description: '面板 id（形如 "p1"）' },
      tabs: { type: 'array', items: { type: 'string' }, description: '面板内的标签 id，固定标签在前' },
      activeId: { type: ['string', 'null'], description: '面板内激活的标签 id；空面板为 null' },
    },
    required: ['type', 'id', 'tabs', 'activeId'],
    additionalProperties: false,
  }
  const splitSchema: Record<string, unknown> = {
    type: 'object',
    description: '分屏：把空间分成 a / b 两侧',
    properties: {
      type: { type: 'string', const: 'split', enum: ['split'], description: '节点类型' },
      id: { type: 'string', description: '分屏 id（形如 "s1"）' },
      dir: { type: 'string', enum: ['row', 'col'], description: 'row = 左右并排；col = 上下堆叠' },
      ratio: {
        type: 'number',
        minimum: MIN_RATIO,
        maximum: MAX_RATIO,
        description: 'a 所占比例',
      },
      a: { $ref: '#/definitions/tabsNode', description: '第一侧（row = 左；col = 上）' },
      b: { $ref: '#/definitions/tabsNode', description: '第二侧（row = 右；col = 下）' },
    },
    required: ['type', 'id', 'dir', 'ratio', 'a', 'b'],
    additionalProperties: false,
  }

  return {
    type: 'object',
    description: 'TabsSnapshot',
    properties: {
      rev: {
        type: 'number',
        description: '状态版本号：每次真实变更 +1，初始为 0；失败或无变化的操作不递增',
      },
      layout: { type: 'string', enum: ['top', 'side'], description: '标签条位置' },
      tabs: {
        type: 'object',
        description: '所有标签，key 为 tabId',
        additionalProperties: tabStateSchema(),
      },
      root: { $ref: '#/definitions/tabsNode', description: '分屏树根节点' },
      activePaneId: { type: ['string', 'null'], description: '当前焦点面板 id' },
      order: {
        type: 'array',
        items: { type: 'string' },
        description: '全局标签顺序（深度优先遍历面板树）',
      },
    },
    required: ['rev', 'layout', 'tabs', 'root', 'activePaneId', 'order'],
    additionalProperties: false,
    definitions: {
      tabsNode: { description: '分屏树节点：面板或分屏', oneOf: [paneSchema, splitSchema] },
    },
  }
}

/* ------------------------------------------------------------------ */
/* 生成                                                                */
/* ------------------------------------------------------------------ */

function toSchema(field: FieldSpec): Record<string, unknown> {
  const schema: Record<string, unknown> = {
    type: field.types.length === 1 ? field.types[0] : [...field.types],
    description: field.description,
  }
  if (field.enum) schema.enum = [...field.enum]
  if (field.minimum !== undefined) schema.minimum = field.minimum
  if (field.maximum !== undefined) schema.maximum = field.maximum
  if (field.properties) {
    const properties: Record<string, unknown> = {}
    for (const [name, sub] of Object.entries(field.properties)) properties[name] = toSchema(sub)
    schema.properties = properties
    schema.required = [...(field.required ?? [])]
    schema.additionalProperties = field.freeform === true
  } else if (field.freeform === true) {
    schema.additionalProperties = true
  }
  return schema
}

/**
 * 机器可读的 API 描述：命令（JSON Schema）、事件、状态结构。
 * 每次调用都返回全新的纯数据对象，可直接 `JSON.stringify` 交给模型。
 */
export function getManifest(): TabsManifest {
  return {
    name: MANIFEST_NAME,
    version: MANIFEST_VERSION,
    description: MANIFEST_DESCRIPTION,
    commands: COMMAND_TYPES.map(type => {
      const spec: CommandSpec = COMMAND_SPECS[type]
      const properties: Record<string, unknown> = {
        type: {
          type: 'string',
          const: type,
          enum: [type],
          description: `命令名，固定为 "${type}"`,
        },
      }
      for (const [name, field] of Object.entries(spec.fields)) properties[name] = toSchema(field)
      return {
        type,
        description: spec.description,
        parameters: {
          type: 'object',
          description: `${spec.description}（参数）`,
          properties,
          required: ['type', ...spec.required],
          additionalProperties: false,
        },
      }
    }),
    events: EVENT_SPECS.map(event => ({ ...event })),
    state: { description: STATE_DESCRIPTION, schema: stateSchema() },
  }
}
