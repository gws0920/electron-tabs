/**
 * electron-tabs · 公共契约
 *
 * 这是整个库唯一的类型来源：core / dom / ai / electron 四层都只依赖本文件，
 * 不允许跨层直接引用对方的内部实现。
 *
 * 设计原则（AI Native）：
 *  1. 状态是纯 JSON —— `TabsSnapshot` 可以直接 `JSON.stringify` 给模型看；
 *  2. 一切变更都通过命令（`TabsCommand`）完成，命令是纯数据，可由工具调用驱动；
 *  3. 每次变更都有单调递增的 `rev` 与语义化事件，便于回放与校验；
 *  4. id 确定且可读（`t1` / `p1` / `s1`），不依赖随机数，便于测试与 AI 引用。
 */

/* ------------------------------------------------------------------ */
/* 基础类型                                                            */
/* ------------------------------------------------------------------ */

export type TabId = string
export type PaneId = string
export type SplitId = string

/** `row` = 左右并排（左右分屏）；`col` = 上下堆叠（上下分屏） */
export type SplitDir = 'row' | 'col'

/** 拖拽落点：面板的哪一条边 */
export type Edge = 'left' | 'right' | 'top' | 'bottom'

/** 标签条位置：顶部（与窗口控制器同一行）/ 左侧（Chrome 侧栏式） */
export type Layout = 'top' | 'side'

export type BadgeTone = 'danger' | 'accent' | 'warning' | 'success'

export interface Badge {
  /** `dot` = 红点；`count` = 数字提醒 */
  type: 'dot' | 'count'
  /** `count` 时的数字，超过 99 显示 99+ */
  n?: number
  tone?: BadgeTone
}

export interface TabState {
  id: TabId
  title: string
  /** 用于「已打开则复用」的去重键来源；可为空（纯静态标签） */
  url?: string
  /** 图标：emoji / 字符 / 图片 URL，交给 `renderers.icon` 解释 */
  icon?: string
  pinned?: boolean
  loading?: boolean
  /** 0~1；`null` / `undefined` 表示不显示进度条 */
  progress?: number | null
  badge?: Badge | null
  /** 默认 true；固定标签默认 false */
  closable?: boolean
  /** 使用者自定义数据，库不做解释 */
  meta?: Record<string, unknown>
}

export interface TabInit extends Omit<TabState, 'id'> {
  id?: TabId
}

/* ------------------------------------------------------------------ */
/* 分屏树                                                              */
/* ------------------------------------------------------------------ */

export interface PaneNode {
  type: 'pane'
  id: PaneId
  tabs: TabId[]
  /** `null` 表示空面板（空面板会被自动清理，见不变量） */
  activeId: TabId | null
}

export interface SplitNode {
  type: 'split'
  id: SplitId
  dir: SplitDir
  /** `a` 所占比例，0.05 ~ 0.95 */
  ratio: number
  a: TabsNode
  b: TabsNode
}

export type TabsNode = PaneNode | SplitNode

/**
 * 树不变量（core 与 dom 都必须保证）：
 *  - 任何 `pane.tabs` 中的 id 都存在于 `snapshot.tabs`，且只出现一次（全局唯一）；
 *  - `pane.activeId` 为 `null` 或等于 `pane.tabs` 中的某个 id；
 *  - 不存在空面板（`tabs.length === 0` 的 pane 会被剪掉）；
 *  - 不存在只有一个孩子的 split（会被折叠成那个孩子）；
 *  - 根节点至少包含一个面板。
 */
export interface TabsSnapshot {
  /** 初始为 0；每次**真实**变更 +1（失败 / 无变化的操作不递增） */
  rev: number
  layout: Layout
  /** 所有标签，key 为 tabId */
  tabs: Record<TabId, TabState>
  root: TabsNode
  /** 当前焦点面板 */
  activePaneId: PaneId | null
  /** 标签顺序在树中已体现；此字段仅供 AI 快速读取「全局第几个」 */
  order: TabId[]
}

/* ------------------------------------------------------------------ */
/* 事件                                                                */
/* ------------------------------------------------------------------ */

export interface TabLocation {
  paneId: PaneId
  index: number
}

export interface TabsEventMap {
  /** 任何状态变更都会触发，参数是最新快照 */
  change: { snapshot: TabsSnapshot; reason: string }
  'tab-open': { tab: TabState; paneId: PaneId; index: number; reused: boolean }
  'tab-close': { tabId: TabId; tab: TabState; paneId: PaneId; reason: 'api' | 'user' }
  'tab-activate': { tabId: TabId; paneId: PaneId; prevTabId: TabId | null }
  'tab-update': { tabId: TabId; patch: Partial<TabState>; tab: TabState }
  'tab-move': { tabId: TabId; from: TabLocation; to: TabLocation }
  'pane-split': {
    paneId: PaneId
    newPaneId: PaneId
    splitId: SplitId
    dir: SplitDir
    edge: Edge
    ratio: number
  }
  'pane-remove': { paneId: PaneId; reason: 'empty' | 'api' }
  'pane-resize': { splitId: SplitId; ratio: number }
  'pane-activate': { paneId: PaneId; prevPaneId: PaneId | null }
  'layout-change': { layout: Layout; prev: Layout }
  /** 请求把标签拖出成新窗口；由宿主（Electron 主进程 / 浏览器弹窗）处理 */
  'tear-off': { tabId: TabId; tab: TabState; x: number; y: number }
}

export type TabsEventType = keyof TabsEventMap

export type TabsListener<T extends TabsEventType = TabsEventType> = (
  detail: TabsEventMap[T],
) => void

/* ------------------------------------------------------------------ */
/* Store 契约                                                          */
/* ------------------------------------------------------------------ */

/** URL 归一化：返回去重键。返回 `null` 表示该 url 不参与去重 */
export type DedupeFn = (url: string, tab: TabState) => string | null

export interface DedupeOptions {
  /** 忽略 hash（默认 false：hash 参与去重，兼容 hash 路由） */
  ignoreHash?: boolean
  /** 忽略 query（默认 false） */
  ignoreQuery?: boolean
  /** 去掉尾部斜杠（默认 true） */
  trimTrailingSlash?: boolean
}

export interface TabsStoreOptions {
  layout?: Layout
  tabs?: TabInit[]
  /** 默认按完整 URL 去重；传 `false` 关闭去重；传函数自定义 */
  dedupe?: DedupeFn | DedupeOptions | false
  /** id 前缀，默认 `t` / `p` / `s` */
  idPrefix?: { tab?: string; pane?: string; split?: string }
  /** 单个面板最大标签数，超出时丢弃最旧的非固定标签；默认不限 */
  maxTabsPerPane?: number
}

export interface OpenInput extends Omit<TabState, 'id'> {
  id?: TabId
  /** 目标面板，默认当前焦点面板 */
  paneId?: PaneId
  /** 默认 true */
  activate?: boolean
  /** 默认按 store 的 dedupe 配置；`false` 强制新建 */
  dedupe?: boolean
  /** 插入位置，默认追加到末尾（固定标签始终排在前面） */
  index?: number
}

export interface MoveInput {
  tabId: TabId
  paneId?: PaneId
  index?: number
}

export interface SplitInput {
  paneId: PaneId
  edge: Edge
  /**
   * 要移到新面板的标签（必填）。
   * 空面板会被不变量剪掉，因此不给 tabId、或源面板只剩这一个标签时 `split()` 返回 `null`。
   */
  tabId: TabId
  ratio?: number
}

/** 供 dom / ai / electron 层依赖的最小接口；`TabsStore` 是它的实现 */
export interface TabsStoreApi {
  /* 读取 */
  getSnapshot(): TabsSnapshot
  getTab(tabId: TabId): TabState | undefined
  getPane(paneId: PaneId): PaneNode | undefined
  findTabByUrl(url: string): TabState | undefined
  /** 标签所在位置；不存在返回 undefined */
  locate(tabId: TabId): TabLocation | undefined

  /* 订阅 */
  subscribe(listener: (snapshot: TabsSnapshot) => void): () => void
  on<T extends TabsEventType>(type: T, listener: TabsListener<T>): () => void
  off<T extends TabsEventType>(type: T, listener: TabsListener<T>): void

  /* 命令 */
  /** 成功返回 tabId；非法输入返回空串 `''`（不抛异常） */
  open(input: OpenInput): TabId
  /** `reason` 默认 `'api'`；dom 层用户点击关闭按钮时应传 `'user'` */
  close(tabId: TabId, reason?: 'api' | 'user'): boolean
  closeOthers(tabId: TabId): TabId[]
  closeAll(paneId?: PaneId): TabId[]
  activate(tabId: TabId): boolean
  update(tabId: TabId, patch: Partial<TabState>): boolean
  move(input: MoveInput): boolean
  split(input: SplitInput): PaneId | null
  /** 关闭一个面板（连同其中的标签） */
  closePane(paneId: PaneId): boolean
  setRatio(splitId: SplitId, ratio: number): boolean
  setLayout(layout: Layout): void
  /** 已打开则激活，否则新建；返回最终激活的 tabId */
  goto(url: string, input?: Partial<Omit<OpenInput, 'url'>>): TabId
  /** 发出 tear-off 请求（不修改状态，由宿主决定如何处理） */
  requestTearOff(tabId: TabId, x: number, y: number): void
  /** 从 store 中移除标签但不触发关闭事件（用于跨窗口移交） */
  detach(tabId: TabId): TabState | undefined

  /* 序列化 */
  toJSON(): TabsSnapshot
  /** 用快照替换全部状态（用于跨窗口恢复 / 撤销）；rev 继续递增 */
  restore(snapshot: TabsSnapshot): void
}

/* ------------------------------------------------------------------ */
/* AI / 工具调用命令                                                   */
/* ------------------------------------------------------------------ */

export type TabsCommand =
  | { type: 'open'; url?: string; title?: string; icon?: string; pinned?: boolean; activate?: boolean; paneId?: PaneId; dedupe?: boolean; meta?: Record<string, unknown> }
  | { type: 'close'; tabId: TabId }
  | { type: 'close-others'; tabId: TabId }
  | { type: 'close-all'; paneId?: PaneId }
  | { type: 'activate'; tabId: TabId }
  | { type: 'update'; tabId: TabId; patch: Partial<TabState> }
  | { type: 'set-title'; tabId: TabId; title: string }
  | { type: 'set-loading'; tabId: TabId; loading: boolean }
  | { type: 'set-progress'; tabId: TabId; progress: number | null }
  | { type: 'set-badge'; tabId: TabId; badge: Badge | null }
  | { type: 'set-pinned'; tabId: TabId; pinned: boolean }
  | { type: 'move'; tabId: TabId; paneId?: PaneId; index?: number }
  | { type: 'split'; paneId: PaneId; edge: Edge; tabId: TabId; ratio?: number }
  | { type: 'close-pane'; paneId: PaneId }
  | { type: 'resize'; splitId: SplitId; ratio: number }
  | { type: 'set-layout'; layout: Layout }
  | { type: 'goto'; url: string; title?: string }
  | { type: 'tear-off'; tabId: TabId; x?: number; y?: number }
  | { type: 'get-state' }

export interface TabsCommandResult {
  ok: boolean
  /** 成功时返回的数据（如 tabId / paneId / snapshot） */
  data?: unknown
  /** 失败原因，可直接展示给模型 */
  error?: string
  /** 执行后的快照版本号 */
  rev: number
}

/** 机器可读的 API 描述，供 Agent / 工具调用注册 */
export interface TabsManifest {
  name: string
  version: string
  description: string
  commands: Array<{
    type: TabsCommand['type']
    description: string
    /** JSON Schema（draft-07 兼容子集） */
    parameters: Record<string, unknown>
  }>
  events: Array<{ type: TabsEventType; description: string; payload: string }>
  /** 状态结构说明 */
  state: { description: string; schema: Record<string, unknown> }
}

/* ------------------------------------------------------------------ */
/* DOM 定制                                                            */
/* ------------------------------------------------------------------ */

/** 可被使用者覆盖类名的槽位（Light DOM，无法用 ::part，故用类名注入） */
export type SlotName =
  | 'root'
  | 'strip'
  | 'tabs'
  | 'tab'
  | 'tabActive'
  | 'tabPinned'
  | 'tabIcon'
  | 'tabTitle'
  | 'pin'
  | 'close'
  | 'badge'
  | 'progress'
  | 'spinner'
  | 'newTab'
  | 'pane'
  | 'paneActive'
  | 'content'
  | 'gutter'
  | 'dropZone'
  | 'insertLine'
  | 'ghost'
  | 'empty'
  | 'sep'

/**
 * 槽位类名**追加**到库自带类名之后（不是替换）——
 * 库的结构钩子（`.et-*`）承担分隔线、焦点环、spinner、进度条、命中区等行为，
 * 整体替换会让这些能力失效。需要彻底换皮请改 `--et-*` 变量或用 `renderers`。
 */
export type ClassNames = Partial<Record<SlotName, string>>

export interface IconRenderContext {
  tab: TabState
  size: number
}

export interface TabRenderContext {
  tab: TabState
  active: boolean
  pinned: boolean
  /** 已拼好的默认类名，渲染器可以追加 */
  className: string
}

export interface TabsRenderers {
  /** 返回 HTML 字符串或 DOM 节点；返回 null 则不渲染图标 */
  icon?: (ctx: IconRenderContext) => string | Node | null
  /** 完全自定义标签内容（需自行保证可拖拽与可关闭） */
  tab?: (ctx: TabRenderContext) => string | Node
  /** 空面板占位 */
  empty?: () => string | Node
}

export interface TabsElementOptions {
  classNames?: ClassNames
  renderers?: TabsRenderers
  /** 默认 true；系统开启「减弱动态效果」时自动降级 */
  animate?: boolean
  /** 拖出窗口阈值（px），默认 24 */
  tearOffThreshold?: number
  /**
   * 边缘分屏命中带的**最小**宽度（px），默认 28。
   * 实际命中带 = `clamp(内容区该方向尺寸 × edgeZoneRatio, edgeThreshold, 尺寸 / 2)`。
   */
  edgeThreshold?: number
  /**
   * 边缘分屏命中带占内容区该方向尺寸的比例（`0 ~ 0.5`），默认 `0.25`。
   * 传 `0` 退化成「只有 `edgeThreshold` 这么宽」的固定像素命中区。
   */
  edgeZoneRatio?: number
}
