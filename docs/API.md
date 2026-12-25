# electron-tabs · API 参考

> 本文档以源码为准（`src/types.ts` / `src/core/*` / `src/dom/*` / `src/ai/*` / `src/electron/*` / `src/styles/tailwind.css`），
> 逐项列出**名称 / 类型 / 可选值 / 默认值 / 含义 / 备注**。
> 主题与样式细节见 [THEMING.md](THEMING.md)，AI 接入示例见 [AI.md](AI.md)，分层约定见 [ARCHITECTURE.md](ARCHITECTURE.md)。
>
> 标注 `（待确认）` 的条目表示源码里存在歧义或与现有文档不一致，详见文末「待确认清单」。

## 目录

1. [导出入口与注册](#1-导出入口与注册)
2. [自定义元素 `<et-tabs>` / `<et-tab-bar>`](#2-自定义元素-et-tabs--et-tab-bar)
3. [`el.options` 全部字段](#3-eloptions-全部字段)
4. [`TabsStore`](#4-tabsstore)
5. [状态模型](#5-状态模型)
6. [事件](#6-事件)
7. [AI 命令](#7-ai-命令)
8. [Electron 集成](#8-electron-集成)
9. [快捷键](#9-快捷键)
10. [CSS 变量索引](#10-css-变量索引)
11. [待确认清单](#11-待确认清单)

---

## 1. 导出入口与注册

`package.json` 的 `exports`（`type: module`，同时提供 ESM + CJS + `.d.ts`）：

| 入口 | 用途 | 主要导出 |
|---|---|---|
| `@gws0920/electron-tabs` | 主入口：状态 + 元素类 + AI 视图 + 全部类型 | `TabsStore` `isTabClosable` `isTabUserClosable` `EtTabs` `EtTabBar` `defineTabs` `defineTabBar` `getManifest` `exec` `describe` `getState` `createEventLog` `deepFreeze` `COMMAND_TYPES` `EVENT_TYPES` `DEFAULT_EVENT_LOG_LIMIT` `normalizeUrl` `createDedupeKey` `defaultDedupeKey` `DEDUPE_BASE` `MIN_RATIO` `MAX_RATIO` `clampRatio` `collectPanes` `collectTabIds` `findPane` `locateTab` `IdFactory` `createIdFactory` + `export type * from './types'` |
| `@gws0920/electron-tabs/define` | **副作用入口**：注册 `<et-tabs>` 与 `<et-tab-bar>` | `defineTabBar` `defineTabs`（同时执行一次注册） |
| `@gws0920/electron-tabs/core` | 零 DOM 的状态层（可在主进程 / Node / Worker 用） | `TabsStore` `isTabClosable` `isTabUserClosable` `Emitter` `IdFactory` `createIdFactory` `createDedupeKey` `defaultDedupeKey` `normalizeUrl` `hasDedupeUrl` `DEDUPE_BASE` + `tree.ts` 全部纯函数（`MIN_RATIO` `MAX_RATIO` `clampRatio` `cloneNode` `cloneTab` `collectPanes` `collectTabIds` `deepClone` `findOrphanTabs` `findPane` `findPaneOfTab` `findSplit` `isPane` `isSplit` `locateTab` `normalizeTree` `replaceNode`）+ 契约类型转发 |
| `@gws0920/electron-tabs/ai` | 零 DOM 的 AI 视图 | `getManifest` `exec` `describe` `getState` `createEventLog` `deepFreeze` `COMMAND_SPECS` `COMMAND_TYPES` `EVENT_TYPES` `MANIFEST_NAME` `MANIFEST_VERSION` `MANIFEST_DESCRIPTION` `DEFAULT_EVENT_LOG_LIMIT` + 类型 `CommandSpec` `FieldSpec` `JsonSchemaType` `TabsEventLog` `TabsEventLogEntry` |
| `@gws0920/electron-tabs/electron/main` | 主进程窗口管理器 | `createTabsWindowManager` `createTabsIpcChannels` `TABS_IPC` `DEFAULT_TABS_IPC_PREFIX` `isTabState` `isTabsSnapshot` + 全部结构化接口类型 |
| `@gws0920/electron-tabs/electron/preload` | 预加载白名单桥 | `exposeTabsBridge` `createTabsBridge` `createTabsBridgeChannels` `TABS_BRIDGE_CHANNELS` `resetTabsBridgeRegistry` + 类型 |
| `@gws0920/electron-tabs/styles.css` | 预编译样式（`dist/styles.css`，方式 A） | — |
| `@gws0920/electron-tabs/tailwind.css` | Tailwind v4 源文件（`src/styles/tailwind.css`，方式 B） | — |
| `@gws0920/electron-tabs/package.json` | 元信息 | — |

**注册约定**

- 元素**不会自动注册**：`import '@gws0920/electron-tabs/define'`（副作用入口，`sideEffects` 已声明），或手动 `defineTabs()` / `defineTabBar()`。
- `defineTabs(tag = 'et-tabs')` / `defineTabBar(tag = 'et-tab-bar')` 都是**幂等**的：标签名已注册则直接返回，不覆盖宿主已有的定义。
- `defineTabBar` 换标签名时自动退化成 `class extends EtTabBar`（同一构造器不能 define 两次）。
- `<et-tabs>` 渲染时若发现 `et-tab-bar` 未注册，会兜底调用一次 `defineTabBar('et-tab-bar')`。
- `src/dom/drag.ts` / `anim.ts` / `icons.ts` / `html.ts` **不在任何入口导出**（内部实现），拖拽阈值只能通过 `el.options` 配置。

---

## 2. 自定义元素 `<et-tabs>` / `<et-tab-bar>`

两者都是 **Light DOM** 自定义元素（不用 Shadow DOM），样式来自 `styles.css` / `tailwind.css`。

### 2.1 `<et-tabs>`

`static observedAttributes = ['layout', 'animate', 'data-theme']`（`src/dom/tabs.ts`）。

#### HTML attributes

| 属性 | 类型 / 可选值 | 默认 | 含义 | 备注 |
|---|---|---|---|---|
| `layout` | `"top"` \| `"side"` | 不写 = 不干预 | 标签条位置。属性变化时**调用 `store.setLayout(value)`**（仅当值合法且已绑定 store） | 渲染时**以 `store.getSnapshot().layout` 为准**；没有 store 时才回退到这个属性。非法值（如 `diagonal`）被忽略，不会调 store。**先设属性、后挂 store，属性不会补写到 store**（`待确认`） |
| `animate` | 任意字符串；只有 `"false"` 表示关闭 | 不写 = 看 `options.animate`（默认 `true`） | 是否启用动画（FLIP / 入场 / 折叠 / 淡入淡出） | 优先级：**属性 > `options.animate`**；`animate=""` / `animate="0"` 都算 `true`。属性值解析后下发给每个 `<et-tab-bar>` |
| `data-theme` | 任意字符串；样式层只定义 `"light"` / `"dark"` | 不写 = 继承祖先（`:root` 浅色） | 主题 | 只是**透传**：渲染时原样写到内部 `.et-root[data-theme]`，不改 store、不递增 `rev`。写在 `<html>` / 祖先上同样生效（CSS 选择器 `[data-theme="light"]` / `[data-theme="dark"]`） |
| `data-animate` | `"false"` 表示关闭 | 不写 | 动画开关（**任意祖先**都生效） | 由 `anim.animateEnabled()` 逐级向上检查 `animate="false"` / `data-animate="false"` / `.animate === false` / `.options.animate === false` |
| 任意其它属性 | — | — | 不被观察 | 宿主可自由加 `class` / `style`（必须给元素一个尺寸：`height` / `flex: 1` / 固定高度） |

#### DOM properties

| property | 类型 | 默认 | 含义 | 备注 |
|---|---|---|---|---|
| `store` | `TabsStoreApi \| null` | `null` | 状态源 | 赋值时自动（重新）订阅 `store.subscribe()` 并重绘；替换 store 会退订旧的。`null` 时只渲染空根（`.et-root`，无面板） |
| `options` | `TabsElementOptions \| null \| undefined` | `{}` | 定制项（见 §3） | 赋值即重绘；`null` / `undefined` 视为 `{}`。**同一个对象引用**才会下发给 tab-bar（换引用会触发 tab-bar 的 setter） |
| `drag` | `TabDragController`（只读） | 构造时创建 | 拖拽控制器实例 | 连接时 `attach()`、断开时 `detach()`；`el.drag.dragging` 表示是否正在拖拽 |
| `render()` | `() => void` | — | 手动重绘（公开方法） | 订阅已覆盖绝大多数场景 |

#### `<et-tabs>` 渲染出的结构与状态属性（宿主可依赖）

```
<et-tabs>
  <div class="et-root" data-layout="top|side" [data-theme] [data-dragging="true"]>
    <div class="et-split" data-split="s1" data-dir="row|col">
      <section class="et-pane" data-pane="p1" data-active="true|false">
        <et-tab-bar class="et-strip" data-pane="p1" role="tablist" data-layout="top|side" aria-orientation="horizontal|vertical">
          <div class="et-tabs" data-pane="p1">
            <div class="et-tab" role="tab" data-tab="t1" aria-selected="true|false" tabindex="0|-1"
                 data-pinned="true|false" data-loading="true|false" data-closable="true|false">
              <span class="et-tab-icon">…</span>
              <span class="et-tab-title" [data-truncated="true"]>…</span>
              <i class="et-badge" data-tone="danger|accent|warning|success" data-type="dot|count">…</i>
              <span class="et-pin" aria-hidden="true">…</span>   <!-- 仅固定标签 -->
              <button class="et-close" type="button" aria-label="关闭 t1">…</button>
              <span class="et-progress" style="--et-progress: .62"></span>
            </div>
            <div class="et-sep"></div>            <!-- 固定 / 普通标签之间，只出现一次 -->
            <div class="et-insert-line" data-index="0" hidden></div>
          </div>
          <button class="et-newtab" type="button" aria-label="新建标签">…</button>
        </et-tab-bar>
        <div class="et-content" role="tabpanel" data-pane="p1" data-tab="t1" [hidden]></div>
        <div class="et-empty">…</div>              <!-- 仅当面板没有标签 -->
      </section>
      <div class="et-gutter" data-split="s1" data-dir="row|col" role="separator"
           aria-orientation="vertical|horizontal" tabindex="0"></div>
      <section class="et-pane" …>…</section>
    </div>
  </div>
</et-tabs>
```

- 内容区只切 `hidden` 属性，**库不接管业务内容**；标签集合 / 顺序不变时内容区节点完全不动（iframe 不会重新加载）。
- 拖拽期间在 `.et-root` 上写 `data-dragging="true"`，并往 `document.body` 追加 `.et-ghost`（跟随指针）与 `.et-drop-zone[data-edge="left|right|top|bottom"]`（分屏落点高亮）。
- 分屏比例：a 侧 `flex: 0 0 calc(<ratio*100>% - var(--et-gutter-size, 6px) / 2)`，b 侧 `flex: 1 1 0%`。

#### 属性与 store 的优先级

| 维度 | 优先级 |
|---|---|
| 布局 | `store.getSnapshot().layout` **>** `layout` 属性 **>** `'top'` |
| 动画 | `animate` 属性（存在即胜）**>** `options.animate !== false` **>** 系统 `prefers-reduced-motion`（开启则全部降级为瞬时）**>** 祖先上的 `animate="false"` / `data-animate="false"` |
| 主题 | 就近的 `[data-theme]`（`data-theme="dark"` 在源码顺序上晚于 `light`，同特异性时深色胜）**>** `:root` 浅色 |
| 面板 / 标签 / 顺序 | **只有 store**（DOM 不持有状态） |

### 2.2 `<et-tab-bar>`

**没有 `observedAttributes`**：HTML 属性不会被观察，只有 property 生效。

| property | 类型 | 默认 | 含义 |
|---|---|---|---|
| `store` | `TabsStoreApi \| null` | `null` | 只读状态源；赋值后自动订阅并在变更时重绘自己（连接前不订阅） |
| `paneId` | `PaneId \| null` | `null` | 本标签条所属面板；为 `null` 时**回退到 `snapshot.activePaneId`**（方便单独使用） |
| `options` | `TabBarOptions \| null`（`{ classNames?, renderers?, animate? }`） | `null` | 定制项，由 `<et-tabs>` 下发；赋值即重绘 |

| 方法 | 签名 | 返回 / 备注 |
|---|---|---|
| `refresh()` | `() => void` | 手动重绘 |
| `insertIndexAt(clientX, clientY)` | `(x: number, y: number) => number` | 应插入到第几个位置之前（按面板内**全部**标签计，含固定标签）；点在标签条外返回 `-1`；空标签条返回 `0` |
| `showInsertLine(index)` | `(index: number) => void` | 显示插入指示线（写 `data-index` + `transform`）；`index < 0` 或非有限数等同隐藏 |
| `hideInsertLine()` | `() => void` | 隐藏插入指示线 |
| `tabRect(tabId)` | `(id: TabId) => DOMRect \| null` | 标签元素包围盒（视口坐标）；未渲染返回 `null` |
| `stripRect()` | `() => DOMRect` | 标签条自身包围盒 |
| `scrollTabIntoView(tabId)` | `(id: TabId) => void` | 只滚动内部 `.et-tabs` 容器（横向 / 纵向按布局），不动祖先滚动 |

**约束**：标签条**只读 store**，绝不调用写操作；激活 / 关闭 / 新建一律派发 kebab-case 事件交给 `<et-tabs>`。

**标签条写出的属性**：`role="tablist"`、`data-layout`、`aria-orientation`、`data-pane`（宿主元素与内部 `.et-tabs`）；每个标签写 `role="tab"` / `data-tab` / `aria-selected` / `tabindex`（roving：激活为 `0`，其余 `-1`）/ `data-pinned` / `data-loading` / `data-closable`。

**渲染规则**

- 关闭按钮在 `isTabUserClosable(tab)`（`closable !== false`，**固定标签也有**）时渲染；`data-closable` 用同一个判断。
- `loading === true` 时用 `.et-spinner` 顶替图标。
- 固定标签**照常显示标题**，标题右侧多一个 `.et-pin` 图钉（`aria-hidden`）；hover / 聚焦标签时图钉隐藏、关闭按钮（×）出现在同一位置。
- 标题真的溢出时在 `.et-tab-title` 上写 `data-truncated="true"`，样式层只在此时加尾部渐隐（没溢出的标题不会被遮掉一截）。
- 徽标：`type: 'dot'` 渲染空文本；`type: 'count'` 显示 `n`，`n > 99` 显示 `99+`；`tone` 缺省按 `danger`。
- 进度条：仅当 `progress` 是有限数时渲染，值夹到 `0..1`，宽度**只**由行内 `--et-progress` 驱动。
- 图标（`renderers.icon` → 默认）：图片 URL（`http(s)://` / `data:image/` / `file://` / `/` / `./` / `../` 前缀，或 `.png/.jpg/.jpeg/.gif/.svg/.webp/.avif/.ico/.bmp` 扩展名）→ `<img>`；其它字符串 → 字符 span（emoji / 字符）；没有 `icon` → 标题首个非空白字符（大写）字母头像；标题也为空 → 不渲染图标。默认尺寸 `16px`。
- DOM 节点按 `tabId` 复用（keyed reconcile），一次变更只重绘本标签条，焦点不丢。

### 2.3 `classNames` 槽位（追加语义）

`ClassNames = Partial<Record<SlotName, string>>`，共 **23** 个槽位（`src/types.ts`）：

| 槽位 | 作用元素 | 由谁写入 | 备注 |
|---|---|---|---|
| `root` | `.et-root` | tabs | 根容器 |
| `strip` | `<et-tab-bar>`（`.et-strip`） | tab-bar | 标签条 |
| `tabs` | `.et-tabs` | tab-bar | 可滚动容器 |
| `tab` | `.et-tab` | tab-bar | 每个标签 |
| `tabActive` | 激活的 `.et-tab` | tab-bar | **状态追加**槽位（仅激活时加） |
| `tabPinned` | 固定的 `.et-tab` | tab-bar | **状态追加**槽位（仅固定时加） |
| `tabIcon` | `.et-tab-icon` | tab-bar | 图标容器 |
| `tabTitle` | `.et-tab-title` | tab-bar | 标题 |
| `pin` | `.et-pin` | tab-bar | 固定标签右侧的图钉图标（仅固定标签渲染） |
| `close` | `.et-close` | tab-bar | 关闭按钮 |
| `badge` | `.et-badge` | tab-bar | 徽标 |
| `progress` | `.et-progress` | tab-bar | 进度条 |
| `spinner` | `.et-spinner` | tab-bar | loading 指示 |
| `newTab` | `.et-newtab` | tab-bar | 新建按钮 |
| `pane` | `.et-pane` | tabs | 面板 |
| `paneActive` | 焦点 `.et-pane` | tabs | **状态追加**槽位 |
| `content` | `.et-content` | tabs | 内容区容器 |
| `gutter` | `.et-gutter` | tabs | 分隔条 |
| `dropZone` | `.et-drop-zone` | drag | 分屏落点高亮 |
| `insertLine` | `.et-insert-line` | tab-bar | 插入指示线 |
| `ghost` | `.et-ghost` | drag | 拖拽幽灵 |
| `empty` | `.et-empty` | tabs | 空面板占位 |
| `sep` | `.et-sep` | tab-bar | 固定 / 普通标签之间的分隔（`THEMING.md` 说没有此槽位，与代码不一致，见待确认清单） |

**追加语义（不是替换）**

- 最终类名 = 库自带类名 + `' '` + `classNames[slot]`（`setClassNames` 增量维护：只清理**上一次由库写入**且这次不再需要的类，宿主自己加的类原样保留）。
- 库的结构钩子（`.et-*`）承载分隔线、焦点环、标题 mask、spinner、进度条、分隔条 6px 命中区、拖拽反馈过渡等组件层规则；整体替换会让这些能力失效。彻底换皮请改 `--et-*` 变量或用 `renderers`。
- 多个类名用空格分隔；`cls()` 会去重、忽略空串、归一空白。

---

## 3. `el.options` 全部字段

`TabsElementOptions`（`src/types.ts`）。**注意：这里没有 `store` 字段，状态源统一用 `el.store` property。**

| 字段 | 类型 | 可选值 / 默认 | 含义 | 备注 |
|---|---|---|---|---|
| `classNames` | `ClassNames` | 可选；默认 `{}` | 23 个槽位的追加类名（见 §2.3） | 同一引用才会重新下发；换引用会触发 tab-bar setter |
| `renderers` | `TabsRenderers` | 可选；默认无 | 重绘钩子（见下表） | — |
| `animate` | `boolean` | `true`（默认）/ `false` | 是否启用动画 | 被 `animate` 属性覆盖；系统 `prefers-reduced-motion: reduce` 时无论如何都降级为瞬时 |
| `tearOffThreshold` | `number`（px） | 默认 `24`（`DEFAULT_TEAR_OFF_THRESHOLD`） | 指针离开**所有** `.et-root` 且距离超过该值才判定「拖出窗口」 | 只影响拖拽命中，不影响状态 |
| `edgeThreshold` | `number`（px） | 默认 `28`（`DEFAULT_EDGE_THRESHOLD`） | 边缘分屏命中带的**最小**宽度；实际命中带 = `clamp(内容区该方向尺寸 × edgeZoneRatio, edgeThreshold, 尺寸 / 2)` | 多条边同时命中时取「距离 ÷ 命中带」最小的那条 |
| `edgeZoneRatio` | `number`（`0 ~ 0.5`） | 默认 `0.25`（`DEFAULT_EDGE_ZONE_RATIO`） | 边缘命中带占内容区该方向尺寸的比例 | 传 `0` = 退化成只有 `edgeThreshold` 宽的固定命中区；越界值夹到 `0 ~ 0.5`，非法值退回默认 |

### `renderers` 的每个钩子

| 钩子 | 签名 | 参数 | 返回值 | 备注 |
|---|---|---|---|---|
| `icon` | `(ctx: IconRenderContext) => string \| Node \| null` | `ctx.tab: TabState`；`ctx.size: number`（默认 `16`） | HTML 字符串 / DOM 节点 / `null` | `null` = 不渲染图标；返回 `undefined` 或**抛错** → 退回默认图标（一个图标渲染器不会打挂整条标签条）；字符串按 HTML 解析（`<template>`，不执行脚本），节点直接插入 `.et-tab-icon`；`loading` 时不调用（用 spinner 顶替） |
| `tab` | `(ctx: TabRenderContext) => string \| Node` | `ctx.tab: TabState`；`ctx.active: boolean`；`ctx.pinned: boolean`；`ctx.className: string`（**已拼好的默认类名**，含 `cn.tab` / `cn.tabActive` / `cn.tabPinned`） | 必须是**单个元素**（字符串取第一个元素子节点；`Node` 必须是 `nodeType === 1`） | 库随后对该元素 `setClassNames(el, className)`（追加）并补齐 `role="tab"` / `data-tab` / `aria-selected` / `tabindex` / `data-pinned` / `data-loading` / `data-closable`。抛错或返回不可用 → 退回默认标签渲染。**宿主需自行保证可关闭（保留 `.et-close`）与可拖拽（保留 `.et-tab` / `data-tab`）** |
| `empty` | `() => string \| Node` | 无 | 空面板占位内容 | 渲染进 `.et-empty`；仅当面板 `tabs.length === 0`；渲染器引用变化会重建占位节点 |

---

## 4. `TabsStore`

```ts
class TabsStore implements TabsStoreApi {
  constructor(options: TabsStoreOptions = {}, hooks: TabsStoreHooks = {})
}
```

**全局约定**

- 零 DOM 依赖；id 来自确定性计数器（`t1` / `p2` / `s1`，不用随机数 / 时间戳）。
- 每个写操作走同一条流水线：**校验 → 改状态 → normalize → `rev + 1` → 语义事件 → `pane-remove` → `pane-activate` → `change`**。
- **所有写操作永不抛异常**：非法输入返回 `false` / `null` / `''` / `[]`，状态不变、`rev` 不递增。
- `getSnapshot()` / `getTab()` / `getPane()` / 事件载荷里的 `tab` 都是**深拷贝**，外部改不动内部状态。
- 监听器抛错被隔离（不影响其它监听器，也不影响状态提交），错误交给 `hooks.onListenerError`，默认 `console.error`。

### 4.1 构造函数参数

`TabsStoreOptions`（第一参数；非普通对象时按 `{}` 处理，不抛异常）：

| 参数 | 类型 | 可选值 / 默认 | 含义 | 备注 |
|---|---|---|---|---|
| `layout` | `Layout` | `'top'`（默认）\| `'side'` | 标签条位置 | 只有 `'side'` 生效，其它值（含非法值）都归为 `'top'` |
| `tabs` | `TabInit[]` | 默认 `[]` | 初始标签 | 逐个走 `open()`；非对象条目被跳过。**构造不算变更：初始快照 `rev` 归零**（已消耗 id 计数器） |
| `dedupe` | `DedupeFn \| DedupeOptions \| false` | 默认按完整 URL；`false` 关闭；函数自定义 | 「已打开则复用」的去重键 | 见下表 |
| `idPrefix` | `{ tab?: string; pane?: string; split?: string }` | 默认 `{ tab: 't', pane: 'p', split: 's' }` | id 前缀 | 空串 / 非字符串回退到默认前缀 |
| `maxTabsPerPane` | `number` | 默认不限 | 单面板最大标签数 | 必须是**正整数**，否则视为不限。超出时丢弃**最旧的非固定标签**（刚打开的那个永不丢；全是固定标签时不再丢弃），每个被丢弃的标签发 `tab-close`（`reason: 'api'`），整次操作只 `rev + 1` |

`dedupe` 的三种形态：

| 形态 | 行为 |
|---|---|
| 省略 / 对象 `DedupeOptions` | 默认键 = `normalizeUrl(url, options)` = **`pathname + search + hash`（去掉尾部斜杠）**，**origin 被忽略**（`https://a.com/x` 与 `https://b.com/x` 视为同一个标签）；相对 URL 用内部基址 `https://et.local` 解析；解析失败退化为去首尾空白的原串 |
| `DedupeOptions` 字段 | `ignoreHash?: boolean`（默认 `false`）· `ignoreQuery?: boolean`（默认 `false`）· `trimTrailingSlash?: boolean`（默认 `true`） |
| 函数 `DedupeFn = (url: string, tab: TabState) => string \| null` | 完全接管。返回 `null` / 空串 / 非字符串 / **抛错** → 该标签不参与去重 |
| `false` | 关闭去重（`open` 永不复用）；`findTabByUrl` / `goto` 退化为 **url 完全相等**匹配 |

> **硬规则**：没有 `url`（`undefined` / 空串 / 纯空白）的标签**永远不参与去重**，即使传了自定义函数。

`TabsStoreHooks`（第二参数，附加能力，不属于 `TabsStoreOptions` 契约）：

| 参数 | 类型 | 默认 | 含义 |
|---|---|---|---|
| `onListenerError` | `(error: unknown, type: TabsEventType) => void` | `console.error('[electron-tabs] listener for "<type>" threw:', error)` | 事件监听器抛错时的回调（自身抛错被静默忽略） |

### 4.2 读取

| 方法 | 签名 | 返回 | 备注 |
|---|---|---|---|
| `getSnapshot` | `() => TabsSnapshot` | 全新深拷贝快照 | `order` = 深度优先遍历面板树得到的全局顺序 |
| `getTab` | `(tabId: TabId) => TabState \| undefined` | 标签副本 | 非字符串 / 不存在 → `undefined` |
| `getPane` | `(paneId: PaneId) => PaneNode \| undefined` | 面板副本（含 `tabs` 数组拷贝） | 不存在 → `undefined` |
| `findTabByUrl` | `(url: string) => TabState \| undefined` | 归一化后命中的标签副本 | 空串 / 非字符串 → `undefined`；去重关闭时退化为完全相等 |
| `locate` | `(tabId: TabId) => TabLocation \| undefined` | `{ paneId, index }` | 不在树里 → `undefined` |
| `canClose` | `(tabId: TabId) => boolean` | 该标签当前能否被 **API / 批量**关闭 | **附加能力**（不在 `TabsStoreApi` 里），等价于 `isTabClosable(getTab(id))`；固定标签返回 `false`（用户显式关闭不受此限） |
| `toJSON` | `() => TabsSnapshot` | 同 `getSnapshot()` | 可直接 `JSON.stringify` |

### 4.3 订阅

| 方法 | 签名 | 返回 | 备注 |
|---|---|---|---|
| `subscribe` | `(listener: (snapshot: TabsSnapshot) => void) => () => void` | 退订函数 | 监听 `change`，参数是最新快照；listener 非函数时返回空操作函数 |
| `on` | `<T extends TabsEventType>(type: T, listener: TabsListener<T>) => () => void` | 退订函数（可重复调用） | 同一个函数重复注册只算一次（Set 语义）；按注册顺序同步调用 |
| `off` | `<T>(type: T, listener: TabsListener<T>) => void` | — | 未注册过也不抛错 |

### 4.4 命令（写操作）

> 「事件」一栏按派发顺序列出；`change` 永远是最后一个且一定带最新快照。
> 「rev」一栏：成功提交 = `+1`；无变化 / 失败 = 不变。

| 方法 | 签名 | 成功返回 | 失败返回 | rev | 事件 | 关键行为 |
|---|---|---|---|---|---|---|
| `open` | `(input: OpenInput) => TabId` | 新建或**复用**的 `tabId` | `''` | `+1`（复用且焦点未变时不变） | `tab-open`（`reused` 标记）→ 被淘汰标签的 `tab-close` → `tab-activate` → `pane-remove` → `pane-activate` → `change('open')` | 见下方详述 |
| `close` | `(tabId: TabId, reason: 'api' \| 'user' = 'api') => boolean` | `true` | `false`（不存在 / 不可关闭 / 非字符串） | `+1` | `tab-close`（`reason`）→ `tab-activate`（激活项变化时）→ `pane-remove` → `pane-activate` → `change('close')` | `reason: 'api'`（默认）拒绝固定标签与 `closable: false`；`reason: 'user'`（用户点 × / Delete / Ctrl+W）只受 `closable` 约束，**固定标签也能关**；关掉激活标签后由「顶替它位置的 / 前一个」接替 |
| `closeOthers` | `(tabId: TabId) => TabId[]` | 被关闭的 id 数组 | `[]`（标签不存在 / 没有可关的） | 有变化才 `+1` | 每个 `tab-close`（`reason: 'api'`）→ `tab-activate`（若变化）→ … → `change('close-others')` | 只作用于该标签**所在面板**；跳过固定 / 不可关闭；成功时把目标标签设为面板激活项 |
| `closeAll` | `(paneId?: PaneId) => TabId[]` | 被关闭的 id 数组 | `[]`（面板不存在 / 没有可关的） | 有变化才 `+1` | 每个 `tab-close`（`reason: 'api'`）→ 各面板 `tab-activate` → `pane-remove` → `pane-activate` → `change('close-all')` | 省略 `paneId` = 所有面板；跳过固定 / 不可关闭；全部关光时保留一个空面板 |
| `activate` | `(tabId: TabId) => boolean` | `true` | `false`（不在树里） | 已是激活且焦点面板已是它 → **不变**；否则 `+1` | `tab-activate` → `pane-activate`（焦点面板变化时）→ `change('activate')` | 会把焦点面板移到该标签所在面板 |
| `update` | `(tabId: TabId, patch: Partial<TabState>) => boolean` | `true` | `false`（标签不存在 / patch 非对象 / 任一字段类型非法，**整体不生效**） | 有**实际变化**才 `+1` | `tab-update`（`patch` 只含真正生效的字段）→ `change('update')` | `patch.id` 被忽略；`progress` 夹到 `0..1`；`badge` / `meta` 深拷贝 + 深比较；`url` / `icon` 传 `undefined` 会移除字段；`pinned` 变化会触发 normalize（固定标签排到最前） |
| `move` | `(input: MoveInput) => boolean` | `true` | `false`（标签 / 目标面板不存在、`index` 非有限数、input 非对象） | 同面板同位置 → 不变；否则 `+1` | `tab-move` → `tab-activate`（**仅跨面板**且源面板激活项变化）→ `pane-remove`（源面板被搬空）→ `pane-activate` → `change('move')` | 同面板重排不改激活项；`index` 夹紧：固定标签 `[0, 固定数]`，普通标签 `[固定数, 长度]` |
| `split` | `(input: SplitInput) => PaneId \| null` | 新面板 id | `null`（面板不存在 / `edge` 非法 / `ratio` 非有限数 / `tabId` 缺失或不存在 / **源面板只剩这一个标签**） | `+1` | `pane-split` → `tab-activate`（源面板）→ `pane-activate` → `change('split')` | `ratio` 默认 `0.5`，夹到 `0.05..0.95`；`left`/`right` → `dir: 'row'`，`top`/`bottom` → `dir: 'col'`；`left`/`top` 新面板在 `a` 侧，`right`/`bottom` 在 `b` 侧；**新面板成为焦点面板**；`tabId` 可以来自别的面板 |
| `closePane` | `(paneId: PaneId) => boolean` | `true` | `false`（面板不存在） | 唯一面板且已空 → 不变；否则 `+1` | 每个 `tab-close`（`reason: 'api'`）→ `pane-remove`（`reason: 'api'`，仅当面板真的被移除）→ `pane-activate` → `change('close-pane')` | **连固定 / 不可关闭的标签一起关**；最后一个面板不会被移除，只会被清空 |
| `setRatio` | `(splitId: SplitId, ratio: number) => boolean` | `true` | `false`（split 不存在 / `ratio` 非有限数） | 值未变 → 不变；否则 `+1` | `pane-resize` → `change('resize')` | 夹到 `[0.05, 0.95]` |
| `setLayout` | `(layout: Layout) => void` | — | 非法值**静默忽略** | 值未变 / 非法 → 不变；否则 `+1` | `layout-change` → `change('layout')` | 只接受 `'top'` / `'side'` |
| `goto` | `(url: string, input?: Partial<Omit<OpenInput, 'url'>>) => TabId` | 最终激活的 `tabId` | `''`（url 非字符串 / 空串 / `open` 失败） | 复用且焦点未变 → 不变；否则 `+1` | 复用：`tab-open(reused: true)` → `tab-activate` / `pane-activate`（按需）→ `change('goto')`；新建同 `open` | `input.dedupe !== false` 时先按 `findTabByUrl` 找；命中则激活已有标签（可跨面板） |
| `requestTearOff` | `(tabId: TabId, x: number, y: number) => void` | — | 标签不存在 → 什么都不发 | **不变** | 只发 `tear-off`（**不发 `change`**） | 不改状态，由宿主决定如何处理；`x` / `y` 非有限数时归 `0` |
| `detach` | `(tabId: TabId) => TabState \| undefined` | 被摘下的标签副本 | `undefined`（不存在 / 不在树里） | `+1` | **不发 `tab-close`**；`tab-activate`（面板激活项变化）→ `pane-remove` → `pane-activate` → `change('detach')` | 用于跨窗口移交；固定标签也能 detach |

#### `open(input)` 详述

`OpenInput = Omit<TabState, 'id'> & { id?, paneId?, activate?, dedupe?, index? }`

| 字段 | 类型 | 默认 | 含义 / 校验 |
|---|---|---|---|
| `title` | `string` | 缺省用 `url`，再缺省 `''` | 非字符串 → 失败 |
| `url` | `string` | 无 | 去重键来源；非字符串 → 失败 |
| `icon` | `string` | 无 | emoji / 字符 / 图片 URL，交给 `renderers.icon` 解释 |
| `pinned` | `boolean` | `false` | 固定标签排在面板最前；API / 批量关闭跳过它，用户点 × 仍可关闭 |
| `loading` | `boolean` | `false` | 显示 spinner |
| `progress` | `number \| null` | 不显示 | `0~1`，超出自动夹紧；`null` = 不显示；非有限数 → 失败 |
| `badge` | `Badge \| null` | 无 | 结构非法 → 失败（见 §5） |
| `closable` | `boolean` | `true` | `false` 时不渲染关闭按钮且 `close()` 拒绝 |
| `meta` | `Record<string, unknown>` | 无 | 库不解释，深拷贝保存；非对象 → 失败 |
| `id` | `string` | 自动 `t<n>` | 必须非空且**未被占用**，否则失败（返回 `''`） |
| `paneId` | `PaneId` | 当前焦点面板 | 面板不存在 → 失败 |
| `activate` | `boolean` | `true` | 是否激活并把焦点移到该面板 |
| `dedupe` | `boolean` | 按 store 配置 | `false` 强制新建 |
| `index` | `number` | 追加到末尾 | 小数截断；固定标签夹到 `[0, 固定数]`，普通标签夹到 `[固定数, 长度]`（固定标签始终在前） |

失败（返回 `''`）的完整条件：input 不是普通对象；任一字段类型非法；`paneId` 不存在；`id` 已存在。

### 4.5 序列化

| 方法 | 签名 | 返回 | 备注 |
|---|---|---|---|
| `toJSON` | `() => TabsSnapshot` | 快照深拷贝 | 同 `getSnapshot()` |
| `restore` | `(snapshot: TabsSnapshot) => void` | — | **整份替换**：`rev + 1`，**只发 `change`（`reason: 'restore'`）**，不发任何语义事件。校验失败（不是对象 / `root` 非法 / 树深度 > 64 / `tabs` 不是对象）时**静默忽略**：不改状态、不发事件、`rev` 不变。`tabs` 里 `key !== tab.id` 的条目被丢弃；字段类型非法的值被净化（`progress` 夹紧、`badge` 校验、`meta` 深拷贝）；`layout` 非法时保留当前值；`activePaneId` 非字符串时置 `null`；恢复后 `normalize`（空面板 / 单孩子 split 会被修掉，孤儿标签被清掉）；恢复的 id 会被 `reserve`，后续新 id 不会撞车 |

### 4.6 core 层其它导出

| 导出 | 签名 / 值 | 说明 |
|---|---|---|
| `isTabClosable` | `(tab: Partial<TabState> \| null \| undefined) => boolean` | `closable !== false && pinned !== true`；`close` 默认 reason / `closeOthers` / `closeAll` / `canClose` 用它 |
| `isTabUserClosable` | `(tab: Partial<TabState> \| null \| undefined) => boolean` | `closable !== false`（固定标签也算可关）；`close(id, 'user')`、dom 层的关闭按钮与 `data-closable` 用它 |
| `MIN_RATIO` / `MAX_RATIO` | `0.05` / `0.95` | 分屏比例合法区间 |
| `clampRatio` | `(ratio: number) => number` | 非有限数 → `0.5`，否则夹到区间 |
| `collectPanes` / `collectTabIds` | `(root) => PaneNode[]` / `(root) => TabId[]` | 深度优先（左→右 / 上→下） |
| `findPane` / `findPaneOfTab` / `findSplit` / `locateTab` | — | 树查找 |
| `normalizeTree` | `(root, tabs, keepPaneId?) => { root, removedPanes }` | 不修改入参；保证四条不变量 + 固定标签排最前 |
| `replaceNode` | `(root, nodeId, next \| null) => { root, found }` | 不修改入参；只剩一个孩子的 split 自动折叠 |
| `cloneNode` / `cloneTab` / `deepClone` | — | 深拷贝（数组 / 普通对象递归，其它原样） |
| `findOrphanTabs` | `(root, tabs) => TabId[]` | 记录里存在但树里够不着的标签 |
| `isPane` / `isSplit` | 类型守卫 | — |
| `normalizeUrl` | `(url: string, options?: DedupeOptions) => string \| null` | 空 / 空白 / 非字符串 → `null` |
| `defaultDedupeKey` / `createDedupeKey` / `hasDedupeUrl` | — | 见 §4.1 去重 |
| `DEDUPE_BASE` | `'https://et.local'` | 相对 URL 的归一化基址（仅用于解析） |
| `IdFactory` / `createIdFactory` | `new IdFactory(prefix?, counters?)` | `nextTab()` / `nextPane()` / `nextSplit()` / `reserve(id)` / `reserveAll(ids)` / `counters()` / `reset()` |
| `Emitter` | `new Emitter<M>(onError?)` | `on` / `off` / `emit` / `count` / `clear`；监听器抛错隔离 |

---

## 5. 状态模型

### 5.1 `TabsSnapshot`

| 字段 | 类型 | 含义 | 备注 |
|---|---|---|---|
| `rev` | `number` | 状态版本号 | 初始 `0`；每次**真实**变更 `+1`；失败 / 无变化不递增。构造后的初始标签不计入（归零） |
| `layout` | `'top' \| 'side'` | 标签条位置 | — |
| `tabs` | `Record<TabId, TabState>` | 所有标签，key 为 tabId | — |
| `root` | `TabsNode` | 分屏树根节点 | `PaneNode \| SplitNode` |
| `activePaneId` | `PaneId \| null` | 当前焦点面板 | — |
| `order` | `TabId[]` | 全局标签顺序 | 深度优先遍历面板树；「全局第几个」用它 |

**树不变量**（core 与 dom 都保证）：

1. `pane.tabs` 里的 id 都存在于 `snapshot.tabs`，且**全局只出现一次**；
2. `pane.activeId` 为 `null` 或等于本面板的某个 id（非法值退化为最后一个标签）；
3. 不存在空面板（`tabs.length === 0` 的 pane 会被剪掉；**全部面板都空时保留 `activePaneId` 或第一个面板作为唯一空面板**）；
4. 不存在只有一个孩子的 split（自动折叠）；`ratio` 夹到 `[0.05, 0.95]`；
5. 固定标签（`pinned`）稳定地排在面板最前。

### 5.2 `TabState` / `TabInit`

| 字段 | 类型 | 可选值 / 默认 | 含义 | 备注 |
|---|---|---|---|---|
| `id` | `TabId`（`string`） | 必填 | 标签 id | 形如 `t1`；`TabInit` 里可省略（自动生成）；**不可修改**（`update` 的 `patch.id` 被忽略） |
| `title` | `string` | 必填（`open` 缺省用 url） | 标题 | — |
| `url` | `string` | 可选 | 去重键来源 | 空串 / 缺失 → 不参与去重 |
| `icon` | `string` | 可选 | 图标 | emoji / 字符 / 图片 URL；默认渲染器会区分图片与字符；无 `icon` 时用标题首字母头像 |
| `pinned` | `boolean` | 默认 `false` | 固定 | 排在面板最前；**不可关闭**（不渲染关闭按钮）；只显示图标 |
| `loading` | `boolean` | 默认 `false` | 加载中 | 用 `.et-spinner` 顶替图标 |
| `progress` | `number \| null` | `0 ~ 1`；`null` / `undefined` = 不显示 | 进度条 | store 与 dom 都会夹到 `0..1`；宽度由行内 `--et-progress` 驱动 |
| `badge` | `Badge \| null` | 可选 | 提醒标记 | 见下 |
| `closable` | `boolean` | 默认 `true` | 是否可关闭 | API / 批量关闭走 `isTabClosable`（固定标签也拒绝）；用户显式关闭走 `isTabUserClosable`（只看这个字段） |
| `meta` | `Record<string, unknown>` | 可选 | 宿主自定义数据 | 库不解释；深拷贝保存 / 比较 |

`Badge`：

| 字段 | 类型 | 可选值 / 默认 | 含义 |
|---|---|---|---|
| `type` | `'dot' \| 'count'` | 必填 | `dot` = 红点（无文本）；`count` = 数字提醒 |
| `n` | `number` | `count` 时使用；缺省按 `0` | 数字；`> 99` 显示 `99+`（store 接受任意有限数，**AI `exec` 只接受 ≥ 0 的整数**） |
| `tone` | `'danger' \| 'accent' \| 'warning' \| 'success'` | 默认 `'danger'` | 色调（写到 `.et-badge[data-tone]`） |

`TabLocation = { paneId: PaneId; index: number }`。

### 5.3 面板与分屏

`PaneNode`：

| 字段 | 类型 | 含义 |
|---|---|---|
| `type` | `'pane'` | 节点类型 |
| `id` | `PaneId`（形如 `p1`） | 面板 id |
| `tabs` | `TabId[]` | 面板内标签 id，固定标签在前 |
| `activeId` | `TabId \| null` | 面板内激活标签；空面板为 `null` |

`SplitNode`：

| 字段 | 类型 | 可选值 | 含义 |
|---|---|---|---|
| `type` | `'split'` | — | 节点类型 |
| `id` | `SplitId`（形如 `s1`） | — | 分屏 id |
| `dir` | `SplitDir` | `'row'`（左右并排）\| `'col'`（上下堆叠） | 方向 |
| `ratio` | `number` | `0.05 ~ 0.95`（默认 `0.5`） | **`a` 所占比例** |
| `a` / `b` | `TabsNode` | — | 第一侧（`row` = 左 / `col` = 上）/ 第二侧 |

### 5.4 输入类型

| 类型 | 字段 | 备注 |
|---|---|---|
| `OpenInput` | `TabState` 除 `id` 外全部字段 + `id?` `paneId?` `activate?`（默认 `true`）`dedupe?` `index?` | 见 §4.4 |
| `MoveInput` | `{ tabId: TabId; paneId?: PaneId; index?: number }` | 省略 `paneId` = 原面板内重排；省略 `index` = 追加到末尾 |
| `SplitInput` | `{ paneId: PaneId; edge: Edge; tabId: TabId; ratio?: number }` | `Edge = 'left' \| 'right' \| 'top' \| 'bottom'`；`tabId` **必填** |
| `DedupeFn` | `(url: string, tab: TabState) => string \| null` | 返回 `null` = 不参与去重 |
| `TabsStoreApi` | 最小接口（读 / 订阅 / 命令 / 序列化） | dom / ai / electron 只依赖它；`TabsStore` 是实现 |

---

## 6. 事件

### 6.1 store 侧事件（`store.on(type, listener)`，共 12 个）

同一命令内顺序：**语义事件 → `pane-remove`（normalize 剪掉空面板）→ `pane-activate` → `change`**。语义事件触发时状态已经落定。

| 事件 | 载荷 | 何时派发 |
|---|---|---|
| `change` | `{ snapshot: TabsSnapshot; reason: string }` | **任何状态变更**都会触发，且总是同一批事件的最后一个。`reason` 取值：`open` `close` `close-others` `close-all` `activate` `update` `move` `split` `close-pane` `resize` `layout` `detach` `restore` `goto` |
| `tab-open` | `{ tab: TabState; paneId: PaneId; index: number; reused: boolean }` | 标签被打开，或命中去重复用了已有标签（`reused: true`，此时**不新建**） |
| `tab-close` | `{ tabId: TabId; tab: TabState; paneId: PaneId; reason: 'api' \| 'user' }` | 标签被关闭（含 `maxTabsPerPane` 淘汰、`closePane`）。`tab` 是关闭前的副本 |
| `tab-activate` | `{ tabId: TabId; paneId: PaneId; prevTabId: TabId \| null }` | 面板内激活标签发生变化（含「焦点面板切换导致全局激活项变化」） |
| `tab-update` | `{ tabId: TabId; patch: Partial<TabState>; tab: TabState }` | 标签字段被修改；`patch` **只含真正生效的字段** |
| `tab-move` | `{ tabId: TabId; from: TabLocation; to: TabLocation }` | 标签被移动（同面板重排或跨面板） |
| `pane-split` | `{ paneId: PaneId; newPaneId: PaneId; splitId: SplitId; dir: SplitDir; edge: Edge; ratio: number }` | 面板被拆分 |
| `pane-remove` | `{ paneId: PaneId; reason: 'empty' \| 'api' }` | 面板被移除：`empty` = 最后一个标签被关掉 / 搬走后自动清理；`api` = `closePane()` |
| `pane-resize` | `{ splitId: SplitId; ratio: number }` | 分屏比例被调整（`ratio` 是夹紧后的实际值） |
| `pane-activate` | `{ paneId: PaneId; prevPaneId: PaneId \| null }` | 焦点面板发生变化 |
| `layout-change` | `{ layout: Layout; prev: Layout }` | 标签条位置发生变化 |
| `tear-off` | `{ tabId: TabId; tab: TabState; x: number; y: number }` | 请求把标签拖出成新窗口（**不改状态、不发 `change`**），由宿主处理 |

### 6.2 DOM 侧事件（`bubbles: true, composed: true`）

| 事件 | 派发者 | 载荷 | 何时派发 | `<et-tabs>` 的处理 |
|---|---|---|---|---|
| `et-content` | `<et-tabs>` | `{ paneId: PaneId; tabId: TabId; container: HTMLElement }` | **每个内容区容器新建时**（首次渲染、面板出现新标签）；容器已挂进 DOM 之后派发，宿主可直接往 `container` 里写内容。单纯激活 / 改标题**不会**重发 | 无（纯通知） |
| `tab-new` | `<et-tabs>` | `{ paneId: PaneId \| null }` | 用户点「+」按钮，或 `Ctrl/⌘ + T` | **库不调 `store.open`**：新标签的 url / title 由宿主决定 |
| `et-tab-activate` | `<et-tab-bar>` | `{ tabId: TabId; paneId: PaneId \| null }` | 用户点击标签，或键盘方向键 / `Home` / `End` 选中 | `store.activate(tabId)` |
| `et-tab-close` | `<et-tab-bar>` | `{ tabId: TabId; paneId: PaneId \| null }` | 用户点关闭按钮，或焦点在标签上按 `Delete` | `store.close(tabId, 'user')` |
| `et-tab-new` | `<et-tab-bar>` | `{ paneId: PaneId \| null }` | 用户点「+」 | 转成对外的 `tab-new`（`paneId` 缺省时用焦点面板） |
| `et-tab-pointerdown` | `<et-tab-bar>` | `{ tabId: TabId; paneId: PaneId \| null; event: PointerEvent }` | 在标签上按下指针（**拖拽入口**；点在关闭 / 新建按钮上不派发） | 交给 `TabDragController` |

> 宿主也可以自己在 `<et-tabs>` 上监听 `et-tab-*`（它们会冒泡），但通常只需要 `et-content` 与 `tab-new`。

### 6.3 拖拽行为（宿主可依赖的判定顺序）

1. 位移 `< 4px`（`DRAG_THRESHOLD`）不算拖拽；只处理主键（`button === 0`）；需要已绑定 store。
2. 指针在某个 `et-tab-bar` 的 `stripRect()` 内 → 插入指示线 + `store.move({ tabId, paneId, index })`。
3. 指针在某个**可见** `.et-content` 内：
   - 落在某条边的命中带内（`clamp(尺寸 × edgeZoneRatio, edgeThreshold, 尺寸 / 2)`，默认比例 `0.25`），
     且这次分屏**可行**（标签所在面板还剩别的标签）→ `.et-drop-zone[data-edge="left|right|top|bottom"]`
     + `store.split({ paneId, edge, tabId })`；分屏不可行时**不给**高亮，避免「亮了却没反应」；
   - 否则若这个面板**不是**标签所在的面板 → `.et-drop-zone[data-edge="center"]`（整块面板高亮）
     + `store.move({ tabId, paneId })`（追加到末尾，固定标签仍在前）；
   - 否则（本面板中间）→ 无指示、不改状态。
4. 指针离开**文档中所有** `.et-root` 且距离 `> tearOffThreshold`（默认 `24`）→ `store.requestTearOff(tabId, x, y)`。
5. 其余 → 无指示、不改状态。
6. 拖拽期间在 `body` 上盖一层 `.et-drag-shield`（`position: fixed; inset: 0; z-index: var(--et-z-shield, 30)`），
   内容区里的 iframe / webview 不会吞掉 `pointermove` / `pointerup`。
7. `Esc` 取消并回滚（不提交任何状态）；`pointercancel` 同理。
8. 状态**同步提交**，随后才做 FLIP / 入场动画；动画不可用或被禁用只影响视觉。

---

## 7. AI 命令

```ts
import { getManifest, exec, describe, getState, createEventLog, deepFreeze,
         COMMAND_TYPES, EVENT_TYPES, DEFAULT_EVENT_LOG_LIMIT } from '@gws0920/electron-tabs/ai'
```

### 7.1 `exec(store, command): TabsCommandResult`

**永不抛异常**。返回 `{ ok, data?, error?, rev }`：`ok: true` 一定有 `data`；`ok: false` 一定有 `error`（可直接给模型看的中文短句）；`rev` 是**执行后**的快照版本号（失败 / 无变化不递增；store 不可用时为 `0`）。

校验与 `getManifest()` 用**同一份** `COMMAND_SPECS`（单一事实来源）：未知命令、缺必填字段、类型不对、枚举 / 区间不符、**多传任何未声明字段**（含 `update.patch` 内部）都会变成一条可读的 `error`。

| `type` | 参数（必填加粗） | 可选值 / 约束 | 成功时的 `data` |
|---|---|---|---|
| `open` | `url?` `title?` `icon?` `pinned?` `activate?` `paneId?` `dedupe?` `meta?` | `paneId` 必须存在；**没有** `id` / `index` / `progress` / `badge` / `loading` / `closable` | `{ tabId, reused: boolean }` |
| `close` | **`tabId`** | 固定 / `closable: false` → 报错（提示先 `set-pinned`） | `{ tabId }` |
| `close-others` | **`tabId`** | 只关该标签所在面板的其它可关闭标签 | `{ tabId, closed: TabId[] }` |
| `close-all` | `paneId?` | 省略 = 所有面板 | `{ paneId: PaneId \| null, closed: TabId[] }` |
| `activate` | **`tabId`** | — | `{ tabId }` |
| `update` | **`tabId`**, **`patch`** | `patch` 只接受 `id`（忽略）`title` `url` `icon` `pinned` `loading` `progress` `badge` `closable` `meta`；多传字段报错 | `{ tabId }` |
| `set-title` | **`tabId`**, **`title`** | `title: string` | `{ tabId }` |
| `set-loading` | **`tabId`**, **`loading`** | `boolean` | `{ tabId }` |
| `set-progress` | **`tabId`**, **`progress`** | `number`（`0 ~ 1`）或 `null`；**越界直接报错**（不像 store 那样夹紧） | `{ tabId }` |
| `set-badge` | **`tabId`**, **`badge`** | `{ type: 'dot' \| 'count', n?: integer ≥ 0, tone?: 'danger' \| 'accent' \| 'warning' \| 'success' }` 或 `null`；多传字段报错 | `{ tabId }` |
| `set-pinned` | **`tabId`**, **`pinned`** | `boolean` | `{ tabId }` |
| `move` | **`tabId`**, `paneId?`, `index?` | `index` 为 `integer ≥ 0`；`paneId` 必须存在 | `{ tabId, paneId, index }`（移动后的实际位置） |
| `split` | **`paneId`**, **`edge`**, **`tabId`**, `ratio?` | `edge ∈ left/right/top/bottom`；`ratio ∈ [0.05, 0.95]`；目标标签所在面板必须还有别的标签 | `{ paneId: 新面板 id, splitId }` |
| `close-pane` | **`paneId`** | — | `{ paneId, closed: TabId[] }`（关闭前该面板的全部标签 id） |
| `resize` | **`splitId`**, **`ratio`** | `ratio ∈ [0.05, 0.95]`（越界报错） | `{ splitId, ratio }`（夹紧后的实际值） |
| `set-layout` | **`layout`** | `'top' \| 'side'` | `{ layout }`（实际值） |
| `goto` | **`url`**, `title?` | `url` 不能为空串 | `{ tabId, reused: boolean }` |
| `tear-off` | **`tabId`**, `x?`, `y?` | `x` / `y` 为 `number`，默认 `0` | `{ tabId, x, y }`（只发事件，不改状态） |
| `get-state` | — | — | `TabsSnapshot`（深冻结） |

`COMMAND_TYPES`（19 个，顺序即 manifest 顺序）：`open` `close` `close-others` `close-all` `activate` `update` `set-title` `set-loading` `set-progress` `set-badge` `set-pinned` `move` `split` `close-pane` `resize` `set-layout` `goto` `tear-off` `get-state`。

### 7.2 其它 AI 入口

| 导出 | 签名 | 返回 | 备注 |
|---|---|---|---|
| `getManifest` | `() => TabsManifest` | `{ name, version, description, commands, events, state }` | 每次返回**全新**纯数据对象，可直接 `JSON.stringify`。`name = 'electron-tabs'`，`version = '1.0.0'`（与 `package.json` 的 `0.1.0` 不一致，见待确认清单），`description` 为中文一句话。`commands[i] = { type, description, parameters }`，`parameters` 是 JSON Schema draft-07 兼容子集（`type: 'object'` + `properties` + `required`（含 `type`）+ `additionalProperties: false`）；`events[i] = { type, description, payload }`；`state = { description, schema }`（含 `definitions.tabsNode`） |
| `getState` | `(store: TabsStoreApi) => TabsSnapshot` | 递归 `Object.freeze` 的快照 | 模型 / 宿主改不动，也不影响 store |
| `describe` | `(source: TabsStoreApi \| TabsSnapshot) => string` | 确定性中文摘要 | 同样的状态永远得到完全相同的字符串（不依赖时间 / 随机数 / DOM）；输入既不是 store 也不是快照时返回一句说明（不抛异常）。输出含：布局、rev、焦点面板、面板 / 标签计数、缩进的面板树（分屏方向与比例、标签的 `[激活]` `[固定]` `[加载中]` `[进度 N%]` `[提醒 …]` `[不可关闭]`）、全局顺序、「需注意」清单 |
| `createEventLog` | `(store: TabsStoreApi, options?: { limit?: number }) => TabsEventLog` | `{ entries, dispose() }` | 订阅全部 12 类事件；`limit` 默认 `DEFAULT_EVENT_LOG_LIMIT = 50`（非正整数回落）；每条 `{ rev, type, summary, detail }`，`detail` 是纯 JSON 载荷（`change` 只保留 `reason`）；只保留最新 `limit` 条；`entries` 每次读取返回**新的深冻结数组**；`dispose()` 退订且可重复调用 |
| `deepFreeze` | `<T>(value: T) => T` | 递归冻结任意纯数据 | 其它值原样返回 |
| `EVENT_TYPES` | 只读数组（12 个） | — | 与 `TabsEventMap` 的键双向对齐 |
| `COMMAND_SPECS` / `MANIFEST_NAME` / `MANIFEST_VERSION` / `MANIFEST_DESCRIPTION` | — | — | 仅 `@gws0920/electron-tabs/ai` 导出 |

---

## 8. Electron 集成

### 8.1 主进程：`createTabsWindowManager(options): TabsWindowManager`

`options: TabsWindowManagerOptions`：

| 参数 | 类型 | 可选值 / 默认 | 含义 | 备注 |
|---|---|---|---|---|
| `createWindow` | `(ctx: TabsCreateWindowContext) => TabsBrowserWindowLike \| Promise<TabsBrowserWindowLike>` | **必填** | tear-off 时创建新窗口；返回的窗口会被自动注册 | `ctx = { tab, tabId, x, y, fromWindowId }`（`tab` 是深冻结副本，`fromWindowId` 在发送方未注册时为 `null`）。缺失时 `createTabsWindowManager` **抛 `TypeError`**（配置错误） |
| `prefix` | `string` | 默认 `'et-tabs'` | IPC 通道前缀 | 只允许 `[A-Za-z0-9._-]`；非法时 `createTabsIpcChannels` **抛 `TypeError`** |
| `ipcMain` | `TabsIpcMainLike` | 默认 electron 的 `ipcMain` | 可注入（测试 / 多实例隔离） | 拿不到可用 `ipcMain` 时**抛 `TypeError`** |
| `fromWebContents` | `(webContents: unknown) => TabsBrowserWindowLike \| null` | 默认 `BrowserWindow.fromWebContents` | 解析 IPC 发送方窗口 | — |
| `onWindowCreated` | `(info: { windowId, window, tab: TabState \| null }) => void` | 可选 | 窗口被注册（宿主注册或 tear-off 新建） | tear-off 新建的窗口 `tab` 非空，宿主注册的为 `null` |
| `onWindowClosed` | `(info: { windowId, window, state: TabsSnapshot \| null, tabs: TabState[] }) => void` | 可选 | 窗口关闭：把标签状态交还宿主 | 有快照时 `tabs` 取自快照，否则取尚未接管的标签 |
| `onTearOff` | `(info: { ok, tabId, tab, x, y, fromWindowId, windowId?, error? }) => void` | 可选 | tear-off 处理完成（成功 / 失败都回调；payload 非法时不回调） | — |
| `onError` | `(error: unknown) => void` | 默认 `console.error` | 宿主回调抛错时的兜底 | 自身抛错被忽略 |

返回值 `TabsWindowManager`：

| 成员 | 签名 | 返回 | 备注 |
|---|---|---|---|
| `channels` | `TabsIpcChannels`（只读） | `{ prefix, tearOff, reportState, requestState, restore }` | 默认 `et-tabs:tear-off` / `et-tabs:report-state` / `et-tabs:request-state` / `et-tabs:restore-state` |
| `registerWindow` | `(window: TabsBrowserWindowLike) => TabsRegisterResult` | `{ ok, windowId?, error? }` | 幂等（同一窗口重复注册不重复挂监听；同 id 不同对象会替换）；窗口必须有数值的 `id`、`webContents.send`、`on` |
| `unregisterWindow` | `(windowId: number) => TabsUnregisterResult` | `{ ok, windowId?, state, tabs, error? }` | 主动注销，**不触发** `onWindowClosed` |
| `hasWindow` | `(windowId: number) => boolean` | — | — |
| `getWindowIds` | `() => number[]` | — | — |
| `getState` | `(windowId: number) => TabsSnapshot \| null` | 最近一次上报的快照（深冻结） | — |
| `getPendingTabs` | `(windowId: number) => readonly TabState[]` | 待接管标签（深冻结） | — |
| `handleTearOff` | `(payload: unknown, fromWindowId?: number \| null) => Promise<TabsTearOffResult>` | `{ ok, windowId?, error? }` | IPC handler 内部也走这里；payload 必须 `{ tabId, tab, x, y }` 且 `tab.id === tabId`、`x`/`y` 为有限数 |
| `handleReportState` | `(payload: unknown, windowId: number \| null) => TabsReportStateResult` | `{ ok, rev?, error? }` | 兼容 `{ snapshot }` 信封与裸快照；窗口未注册 → 失败 |
| `handleRequestState` | `(windowId: number \| null) => TabsRequestStateResult` | `{ ok, snapshot, tabs, error? }` | — |
| `dispose` | `() => void` | — | 摘掉所有 IPC handler 与窗口监听器；之后所有方法返回 `{ ok: false, error: 'tabs 窗口管理器已 dispose' }` |

其它主进程导出：`TABS_IPC`（默认通道常量）、`DEFAULT_TABS_IPC_PREFIX`、`createTabsIpcChannels(prefix)`、
`isTabState(value)`、`isTabsSnapshot(value)`（结构校验；引用完整性另行检查；树深度上限 `32`）。

**安全**：渲染进程不可信——payload 先结构校验，再 JSON 净化（丢弃函数 / getter / `undefined`，循环引用报错），最后深冻结；非法输入一律 `{ ok: false, error }`，**不抛异常**（配置错误与 IPC 注册失败除外）。不需要 `nodeIntegration: true` / `contextIsolation: false`。

### 8.2 预加载：`exposeTabsBridge(options?): TabsBridge`

`options: TabsBridgeOptions`：

| 参数 | 类型 | 可选值 / 默认 | 含义 | 备注 |
|---|---|---|---|---|
| `prefix` | `string` | 默认 `'et-tabs'` | 通道前缀 | 规则与主进程一致；非法**抛 `TypeError`** |
| `apiKey` | `string` | 默认 `'electronTabs'` | 挂到 `window` 上的键名 | 空串 / 非字符串**抛 `TypeError`** |
| `contextBridge` | `TabsContextBridgeLike \| null` | 默认 electron 的 `contextBridge` | 可注入 | 不可用时**抛 `TypeError`**（提示开 `contextIsolation: true`） |
| `ipcRenderer` | `TabsIpcRendererLike \| null` | 默认 electron 的 `ipcRenderer` | 可注入 | 不可用时**抛 `TypeError`** |

**幂等**：同一 `(ipcRenderer 实例, apiKey)` 重复调用返回同一个 bridge，不重复 `exposeInMainWorld`、不重复注册监听。
`createTabsBridge(options?)` 只创建 bridge 对象、不暴露；`resetTabsBridgeRegistry()` 清空幂等注册表（测试 / HMR 用）。

`window.electronTabs`（默认键名）暴露的方法：

| 方法 | 签名 | 返回 | 备注 |
|---|---|---|---|
| `tearOff` | `(payload: TabsTearOffPayload) => Promise<TabsTearOffResult>` | `{ ok, windowId?, error? }` | payload 复制成冻结副本后发给主进程；**无论成功失败都 resolve，永不抛异常** |
| `reportState` | `(snapshot: TabsSnapshot) => Promise<TabsReportStateResult>` | `{ ok, rev?, error? }` | 自动包成 `{ snapshot }` 信封；永不抛异常 |
| `requestState` | `() => Promise<TabsRequestStateResult>` | `{ ok, snapshot, tabs, error? }` | 不带 payload，主进程按发送方窗口定位；永不抛异常 |
| `on` | `(channel: string, listener: (payload: unknown) => void) => () => void` | 取消订阅函数 | **只能订阅主进程 → 渲染进程的白名单通道**（默认只有 `et-tabs:restore-state`）；越权**抛 `Error`**，listener 非函数**抛 `TypeError`**；同一 `(channel, listener)` 幂等；监听器只收到 payload 的冻结副本，**拿不到 `IpcRendererEvent`** |

其它预加载导出：`createTabsBridgeChannels(prefix)`、`TABS_BRIDGE_CHANNELS`（默认通道常量）。
**绝不暴露 `ipcRenderer` 本体。**

主进程 → 渲染进程的 `restore` 通道载荷：`{ windowId, tabs: readonly TabState[], snapshot: TabsSnapshot | null }`（深冻结）。

---

## 9. 快捷键

| 按键 | 行为 | 触发条件 |
|---|---|---|
| `Ctrl/⌘ + T` | 派发 `tab-new`（`{ paneId: 焦点面板 }`），`preventDefault()` | keydown 冒泡到 `<et-tabs>`；已绑定 store；**不带 `Alt` / `Shift`**；`event.key` 大小写不敏感 |
| `Ctrl/⌘ + W` | 关闭焦点面板的激活标签（`store.close(id, 'user')`），`preventDefault()` | 同上 |
| `Ctrl/⌘ + 1..9` | 激活**全局顺序**（`snapshot.order`）第 N 个标签，`preventDefault()` | 同上；第 N 个不存在则什么都不做 |
| `←` / `→`（顶部布局）· `↑` / `↓`（侧栏布局） | 焦点移到相邻标签并**激活**它（`store.activate`），滚动到可见并 `focus()` | 焦点在某个 `.et-tab` 内；标签条先处理并 `preventDefault()`（`<et-tabs>` 见到 `defaultPrevented` 就不再重复处理）；到头 / 到尾时停在边界 |
| `Home` / `End` | 跳到本标签条第一个 / 最后一个标签并激活 | 焦点在 `.et-tab` 内（由 `<et-tab-bar>` 处理） |
| `Delete` | 关闭焦点所在标签（派发 `et-tab-close` → `store.close(id, 'user')`） | 焦点在 `.et-tab` 内（由 `<et-tab-bar>` 处理） |
| `←` / `↑` | 分屏比例 `-0.02`（夹到 `[0.05, 0.95]`，保留 3 位小数），`preventDefault()` | 焦点在 `.et-gutter` 上；该分隔条有 `data-split` |
| `→` / `↓` | 分屏比例 `+0.02` | 同上 |
| `Esc` | 取消进行中的拖拽并回滚（不提交任何状态） | 拖拽进行中（监听在 `document` 上） |
| 鼠标拖分隔条 | 实时 `store.setRatio`（按容器宽 / 高计算，夹到 `[0.05, 0.95]`） | 在 `.et-gutter` 上主键按下 |

> 说明：`Ctrl/⌘` 分支命中后**直接 return**，不会再走分隔条 / 标签方向键逻辑；不带修饰键时才处理方向键。

---

## 10. CSS 变量索引

完整取值与覆盖方式见 [THEMING.md](THEMING.md)。浅色值写在 `:root, [data-theme="light"]`，深色值写在 `[data-theme="dark"]`（深色块只覆盖颜色与阴影，尺寸 / 字体 / 动效继承浅色）。**不写 `data-theme` = 浅色。**

### 表面 / 线 / 字 / 语义色（浅色 → 深色）

| 变量 | 含义 | 默认（浅色） | 深色 | 可选值 |
|---|---|---|---|---|
| `--et-chrome` | 窗口外框 / 标题栏底色（token `--color-chrome`；**库内没有任何规则引用**，供宿主用） | `#E4E5E8` | `#343944` | 任意 `<color>` |
| `--et-strip` | 标签条底色（`bg-strip`） | `#EBEBEC` | `#2F343E` | `<color>` |
| `--et-content` | 内容区底色；激活标签与之同色（`bg-content`） | `#FAFAFA` | `#282C33` | `<color>` |
| `--et-raised` | 浮起层：拖拽幽灵（`bg-raised`） | `#FFFFFF` | `#31363F` | `<color>` |
| `--et-sunken` | 下沉层：字母头像（`bg-sunken`） | `#F1F2F4` | `#23272F` | `<color>` |
| `--et-desktop` | 舞台 / 窗口外背景（`bg-desktop`；库内未直接使用，供宿主用） | `#DDE1E9` | `#121418` | `<color>` |
| `--et-border` | 常规描边（幽灵描边） | `#C9C9CA` | `#464B57` | `<color>` |
| `--et-border-subtle` | 弱描边、分隔条细线 | `#DFDFE0` | `#363C46` | `<color>` |
| `--et-separator` | 相邻标签 1px 分隔线、`.et-sep` | `rgba(36, 37, 41, .14)` | `rgba(220, 224, 229, .13)` | `<color>` |
| `--et-text` | 主文字（`text-ink`；hover / pressed 状态层） | `#242529` | `#DCE0E5` | `<color>` |
| `--et-text-2` | 次要文字（`text-ink-2`；spinner 轨道） | `#58585A` | `#A9AFBC` | `<color>` |
| `--et-text-3` | 三级文字 / 图标 / 空面板占位（`text-ink-3`） | `#5F6167` | `#949BA8` | `<color>` |
| `--et-accent` | 强调色：进度条、插入指示线、落点高亮、spinner 顶边 | `#4A63D8` | `#74ADE8` | `<color>` |
| `--et-accent-ink` | 强调色上的文字 | `#FFFFFF` | `#0B0C0E` | `<color>` |
| `--et-focus` | 焦点环、分隔条 hover | `#7D82E8` | `#47679E` | `<color>` |
| `--et-danger` | 徽标默认色（`data-tone="danger"`） | `#D13438` | `#E5484D` | `<color>` |
| `--et-danger-ink` | 危险色上的文字（徽标默认前景） | `#FFFFFF` | `#0B0C0E` | `<color>` |
| `--et-warning` | 徽标 `data-tone="warning"` | `#9A6200` | `#E3B341` | `<color>` |
| `--et-warning-ink` | 警告色上的文字 | `#FFFFFF` | `#0B0C0E` | `<color>` |
| `--et-success` | 徽标 `data-tone="success"` | `#1F7A45` | `#56C271` | `<color>` |
| `--et-success-ink` | 成功色上的文字 | `#FFFFFF` | `#0B0C0E` | `<color>` |
| `--et-shadow-ambient` | 弥散环境阴影（幽灵） | `rgba(15, 23, 42, .10)` | `rgba(0, 0, 0, .32)` | `<color>` |
| `--et-shadow-key` | 关键阴影（幽灵） | `rgba(15, 23, 42, .16)` | `rgba(0, 0, 0, .48)` | `<color>` |

### 尺寸 / 层级 / 字体 / 动效（只在 `:root` 声明，深色继承）

| 变量 | 含义 | 默认 | 可选值 |
|---|---|---|---|
| `--et-strip-height` | 标签高度（token `--spacing-strip`，工具类 `h-strip`） | `34px` | `<length>` |
| `--et-strip-padding` | 标签条上下内边距（顶部布局） | `6px` | `<length>` |
| `--et-radius` | 圆角（token `--radius-tab`，`rounded-tab` / `rounded-t-tab`） | `8px` | `<length>` |
| `--et-tab-min` | 标签最小宽 | `56px` | `<length>` |
| `--et-tab-max` | 标签最大宽 | `264px` | `<length>` |
| `--et-sidebar-width` | 侧栏布局的标签条宽度（**已声明但当前没有任何规则引用**，见待确认清单） | `208px` | `<length>` |
| `--et-gutter-size` | 分隔条命中区宽度；dom 层按它的一半扣减分屏比例 | `6px` | `<length>` |
| `--et-z-ghost` | `.et-ghost` 的 `z-index`（挂在 `body` 上） | `50` | `<integer>` |
| `--et-z-drop-zone` | `.et-drop-zone` 的 `z-index` | `40` | `<integer>` |
| `--et-font-size` | 标签字号（token `--text-tab`，行高固定 `1.35`） | `12px` | `<length>` |
| `--et-font` | UI 字体（token `--font-et-ui`，`font-et-ui`） | `system-ui, -apple-system, "Segoe UI Variable Text", "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif` | `<font-family>` |
| `--et-font-mono` | 等宽字体（token `--font-et-mono`，`font-et-mono`；库内未直接使用） | `ui-monospace, "SF Mono", Menlo, Consolas, monospace` | `<font-family>` |
| `--et-ease` | 全部过渡 / 动画曲线 | `cubic-bezier(.25, .46, .45, .94)` | `<easing-function>` |
| `--ease-et` | 兼容别名（`= var(--et-ease)`），供写在任意值里的工具类使用 | `var(--et-ease)` | — |
| `--et-pane-inactive-opacity` | 非焦点面板（`.et-pane[data-active="false"] > .et-strip`）标签条的降级不透明度 | `.78` | `<number>` / `<percentage>` |

### 窗口控制器留白（未声明，缺省值写在工具类里）

| 变量 | 含义 | 默认 | 可选值 |
|---|---|---|---|
| `--et-strip-inset-left` | 顶部布局标签条左侧留白（给 macOS 红绿灯让位） | `4px` | `<length>` |
| `--et-strip-inset-right` | 顶部布局标签条右侧留白（给 Windows `titleBarOverlay` 让位） | `4px` | `<length>` |

### 由库写入、宿主一般不改

| 变量 | 含义 | 备注 |
|---|---|---|
| `--et-progress` | 单个标签进度条的进度（`0 ~ 1`） | 由 `<et-tab-bar>` 写成行内 `style`；`.et-progress { width: calc(var(--et-progress, 0) * 100%) }` |

> 覆盖方式（任选）：`:root { --et-accent: … }` → `.my-app { --et-radius: 4px }` → 行内 `style="--et-accent:#0A84FF"` → `<et-tabs data-theme="dark">`。
> 库**不引 preflight**、不写 `@apply`、不占用 `--font-sans` / `--font-mono` 等 Tailwind 默认命名空间；方式 A 会带上三条全局 base 规则（`html, body { height: 100%; margin: 0 }`、`button, input, select { font: inherit; color: inherit }`、`button { background: none; border: 0; padding: 0; cursor: pointer }`）。

---

## 11. 待确认清单

| # | 事项 | 源码依据 | 影响 |
|---|---|---|---|
| 1 | ~~`TabsElementOptions.store`~~ | **已处理**：该字段声明后从未被 `<et-tabs>` 读取，已从 `src/types.ts` 移除 | 状态源统一用 `el.store = store` |
| 2 | `--et-sidebar-width` 在 `:root` 声明（`208px`），但库内**没有任何规则引用它** | `src/styles/tailwind.css` | 该变量目前是空声明（留给宿主用），实际侧栏宽度由标签的 `min/max` 宽决定；`docs/THEMING.md` 已改为如实说明 |
| 3 | ~~`docs/THEMING.md` 说 `.et-sep` 没有槽位~~ | `src/types.ts` `SlotName`；`src/dom/tab-bar.ts` | **已处理**：`classNames.sep` 槽位存在，文档已补上 |
| 4 | `layout` 属性只在**属性变化的瞬间**调用 `store.setLayout`；渲染始终以 `snapshot.layout` 为准 | `src/dom/tabs.ts` `attributeChangedCallback` / `resolveLayout` | 「先写 `<et-tabs layout="side">` 再挂 store」不会生效；README 的「或直接给元素加 `layout="side"`」只在 store 已绑定时成立 |
| 5 | 默认去重键 = `pathname + search + hash`，**origin 被忽略** | `src/core/dedupe.ts` `normalizeUrl`；`tests/core/dedupe.test.ts` | 行为保留（不同域名的同路径会被当成同一个标签）；README 与本文档已改为如实描述，需要区分域名时传自定义 `dedupe` 函数 |
| 6 | `getManifest().version` 固定为 `'1.0.0'`，而 `package.json` 的 `version` 是 `0.1.0` | `src/ai/manifest.ts` `MANIFEST_VERSION` | 工具注册里显示的版本与包版本不一致 |
| 7 | ~~README 说方向键「漫游焦点」~~ | `src/dom/tab-bar.ts` `onKeyDown` | **已处理**：README 已改为「方向键会移动并激活」，并补 `Home` / `End` / `Delete` |
| 8 | `exec` 的 `set-progress` / `resize` / `split.ratio` 对越界值**直接报错**（JSON Schema `minimum` / `maximum`），而 store 层是**夹紧** | `src/ai/exec.ts` `validateValue` vs `src/core/store.ts` `clampRatio` / `clamp` | AI 侧与直接调 store 的行为不同 |
| 9 | `TabsStoreHooks`（构造第二参数 `onListenerError`）不在 `TabsStoreOptions` 契约里，也没写进 README | `src/core/store.ts` | 属于可用但未文档化的能力 |
| 10 | `<et-tab-bar>` 没有 `observedAttributes`，`data-pane` 等属性是**渲染输出**而非输入 | `src/dom/tab-bar.ts` | 宿主改这些属性不会触发重绘 |
