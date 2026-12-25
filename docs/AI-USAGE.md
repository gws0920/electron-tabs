# electron-tabs · AI 友好：两个方向

「AI 友好」在本项目里指**两件不同的事**，本文分别讲清楚：

1. **开发侧**：AI 接手这个仓库开发时，能快速看懂结构、约定、怎么改、改完怎么验。
2. **使用侧**：AI / Agent 在**宿主应用**里接入本库时，能准确、快速地知道怎么用。

本文只描述现状（`src/ai/`、`src/core/`、`src/dom/` 的实际能力），不承诺尚未实现的东西；边界见第 4 节。

---

## 1. 开发侧：AI 如何快速理解并改动本项目

| 入口 | 作用 |
|---|---|
| [AGENTS.md](../AGENTS.md) | 一页看完：技术栈、关键设计决策、目录结构、「改哪类需求该动哪个文件」对照表、常用命令、四个常见任务配方（新增 store 事件 / AI 命令 / CSS 变量 / DOM 事件）、禁止事项与坑 |
| [docs/ARCHITECTURE.md](ARCHITECTURE.md) | 架构与协作契约：分层归属、core / dom / ai / electron 约定、样式层约束、TDD 规则、禁止事项 |
| [src/types.ts](../src/types.ts) | **唯一类型来源**：`TabState` / `TabsSnapshot` / `TabsEventMap` / `TabsStoreApi` / `TabsCommand` / `TabsCommandResult` / `TabsManifest`。想知道「有哪些字段、哪些命令、哪些事件」，读这一个文件就够 |
| `tests/**` | **测试即规格**：`tests/` 与 `src/` 目录一一对应（`core` / `dom` / `ai` / `electron` / `styles`），用例名是 `should <行为> when <条件>`，先读测试比先读实现更快知道「什么算对」 |
| [src/dom/INTERNAL.md](../src/dom/INTERNAL.md) | dom 层内部契约：A / B 组文件归属、`<et-tab-bar>` 必须提供的接口与派发的事件 |

几条让 AI 改得对的硬约定（都在代码里，不是口号）：

- **确定性 id**：`t1` / `p1` / `s1` 来自 `src/core/ids.ts` 的计数器，禁用 `Math.random` / `Date.now`。
  同一串命令在任何机器、任何时刻得到同一份快照 —— 所以 AI 写的测试可复现、失败可复现、快照可逐字比对。
- **写操作永不抛异常**：core 返回 `false` / `null` / `''` / `[]`，`exec()` 返回 `{ ok: false, error, rev }`。
  AI 改 core 时不需要处理异常分支，也不需要担心「一个坏输入把宿主打断」。
- **不变量由 `normalizeTree` 统一保证**：空面板被剪掉、单孩子 split 被折叠、固定标签排最前。
  AI 写新命令时不用自己维护树，只要走 `commit()` 流水线。
- **契约有测试锁住**：`tests/ai/manifest.test.ts` 直接从 `src/types.ts` 源码解析 `TabsCommand` / `TabsEventMap` 作为真值，
  manifest 漂移会立刻失败（即使只跑 vitest、不做类型检查）；`tests/styles/tailwind-css.test.ts` 断言「不引 preflight /
  不用 `@apply` / 层序 / 每个 `--et-*` 变量都在 `docs/THEMING.md` 里记录」。
- **验证闭环固定**：`npm run typecheck && npm test && npm run build`（改了 DOM 行为再加 `npm run smoke`），
  core 语句覆盖率目标 ≥ 90%，TDD（先写失败用例）。

---

## 2. 使用侧：AI / Agent 如何在宿主应用里准确使用本库

三条路径，从「静态」到「动态」，可以叠加使用。

### 路径 ① 读静态文档（零代码）

`llms.txt`（仓库根）→ `README.md` / `docs/API.md` / `docs/AI.md` / `docs/THEMING.md` / `docs/ARCHITECTURE.md`。
`llms.txt` 是按 llms.txt 约定写的索引：一句话简介 + 文档清单 + 最小可运行代码 + 最容易踩错的 5 条 + 运行时自描述的一行摘要。
适合放进模型的上下文或作为抓取入口。

### 路径 ② 运行时自描述（拿到就能用的 JSON）

```ts
import { TabsStore } from '@gws0920/electron-tabs/core'
import { getManifest, describe, getState, createEventLog } from '@gws0920/electron-tabs/ai'

const store = new TabsStore({ tabs: [{ title: '首页', url: '/home' }] })

getManifest()   // 命令 / 事件 / 状态的 JSON Schema（纯数据，可 JSON.stringify）
describe(store) // 确定性自然语言摘要：布局 / rev / 焦点面板 / 分屏树 / 全局顺序 / 需注意项
getState(store) // 深冻结的纯 JSON 快照（模型与宿主都改不动）
const log = createEventLog(store, { limit: 20 }) // { entries, dispose() }：最近事件的 { rev, type, summary, detail }
```

要点：

- `getManifest().commands[i].parameters` 就是 **JSON Schema（draft-07 兼容子集）**：`type: 'object'` + `properties` +
  `required` + `additionalProperties: false`，每个字段都带 `description`；`events[i]` 给事件载荷说明；`state.schema` 给状态结构。
- `describe()` 与 `getState()` 的区别：前者是**给人 / 模型读的短文本**（省 token、不易看漏），后者是**精确 JSON**（要拿 id、算比例时用）。
  两者都确定：同样的状态永远得到同样的输出。
- `createEventLog` 订阅全部事件类型；`change` 只保留 `reason`，不重复整份快照；`entries` 每次读取都是新的深冻结数组。
  失败的命令不产生任何事件。

### 路径 ③ 运行时驱动（单入口命令）

```ts
import { exec } from '@gws0920/electron-tabs/ai'
import type { TabsCommand } from '@gws0920/electron-tabs'

const result = exec(store, { type: 'split', paneId: 'p1', edge: 'right', tabId: 't3', ratio: 0.6 })
// 成功：{ ok: true, data: { paneId: 'p2', splitId: 's1' }, rev: 4 }
// 失败：{ ok: false, error: '命令 split 缺少必填字段 "tabId"', rev: 4 }
```

- **单入口**：19 条命令（`open` / `close` / `close-others` / `close-all` / `activate` / `update` / `set-title` /
  `set-loading` / `set-progress` / `set-badge` / `set-pinned` / `move` / `split` / `close-pane` / `resize` /
  `set-layout` / `goto` / `tear-off` / `get-state`）全部走 `exec(store, command)`。
- **永不抛异常**：未知命令、非法参数、目标不存在都变成 `{ ok: false, error, rev }`；`error` 是可直接给模型看的中文短句
  （写清是哪个字段不合法 / 哪个目标不存在 / 为什么被语义拒绝）。
- **校验与 schema 同源**：`exec` 复用 `src/ai/manifest.ts` 的 `COMMAND_SPECS` 做校验，和工具注册用的 JSON Schema 是同一份数据，
  不可能各写一份互相漂移；未声明的字段一律拒绝（模型的幻觉参数会立刻变成可读 `error`，而不是被静默忽略）。
- **失败不递增 `rev`**：把 `rev` 当状态指纹 —— 重放同一条命令，`rev` 不变就说明没有副作用，不必重试。
- 命令与 `data` 形状、校验规则全文见 [docs/AI.md](AI.md) §3。

### 可直接复制的工具注册示例

```ts
import { TabsStore } from '@gws0920/electron-tabs/core'
import { getManifest, exec, describe, getState, createEventLog } from '@gws0920/electron-tabs/ai'
import type { TabsCommand } from '@gws0920/electron-tabs'

const store = new TabsStore({ tabs: [{ title: '首页', url: '/home' }] })
const manifest = getManifest()
const log = createEventLog(store, { limit: 20 }) // 只建一次；不用时 log.dispose()

/** 1) 一个命令一个工具：manifest 的 parameters 直接就是 JSON Schema */
export const tools = manifest.commands.map(command => ({
  name: `tabs_${command.type.replace(/-/g, '_')}`, // tabs_close_others
  description: command.description,
  input_schema: command.parameters,                 // 字段名按 SDK 换（OpenAI 风格叫 parameters），内容同一份
}))

/** 2) 工具被调用：把 arguments 原样交给 exec（schema 里已经带 type 字段） */
export function callTool(args: unknown) {
  const result = exec(store, args as TabsCommand)
  return result.ok
    ? { ok: true, rev: result.rev, data: result.data }
    : { ok: false, rev: result.rev, error: result.error } // 原样回给模型，让它改参数重试
}

/** 3) 给模型的上下文：摘要省 token，快照给精确 id，事件日志给「刚刚发生了什么」 */
export function buildContext() {
  return {
    summary: describe(store),
    state: getState(store),
    recent: log.entries,
  }
}
```

工具太多时也可以只注册一个工具、用 `type` 字段判别（`enum: manifest.commands.map(c => c.type)`），
但**一个命令一个工具**模型最容易选对；想省 token 就把 `describe(store)` 的输出作为工具结果一起给模型。
系统提示片段（约束 ratio / edge / layout 取值、split 必须带 `tabId`、pinned 不可 close、`rev` 幂等）见 [docs/AI.md](AI.md) §6。

---

## 3. 给宿主应用作者的接入清单

想让 AI 用好这个库，宿主至少要做这几件事（库不会替你做）：

1. **订阅事件**：用 `store.subscribe(fn)` 或 `store.on(type, fn)` 把状态变化同步给自己的 UI / 持久化 / 埋点。
   `change` 永远是最后一个且带最新快照；`tear-off` **只发事件、不改状态**，必须由宿主决定是否开新窗口。
2. **把业务动作映射成命令**：点「+」时库只发 `tab-new` 事件，新标签的 url / title 由宿主决定（库不调 `store.open`）；
   业务动作（打开某页、标记已读、加载进度）要么直接调 store 方法，要么包一层 `exec` 命令交给模型。
3. **把状态暴露给模型**：给 `describe(store)`（默认）与 `getState(store)`（需要精确 id 时）。
   **不要让模型凭记忆猜 id** —— id 只能来自快照（`t1` / `p1` / `s1`）。
4. **注册工具并写清约束**：把 `getManifest().commands` 转成工具（见上面的示例），并在系统提示里写清
   `ratio` 0.05 ~ 0.95、`edge` / `layout` 枚举、`split` 必须带 `tabId`、pinned 不可 close、`rev` 不变即幂等。
5. **填内容区**：库不接管业务内容，宿主在 `et-content`（`{ paneId, tabId, container }`）里写内容；
   **先挂监听再挂 `store`**。需要让 AI 读页面内容时，由宿主自己提供（库不读 DOM）。
6. **给破坏性命令加确认**：`close-all` / `close-pane` / `detach` / `restore` 这类命令 `exec` 不会替你拦，
   是否需要人工确认由宿主决定。
7. **观测与回放**：`createEventLog(store, { limit })` 拿最近事件做调试 / 审计；失败的命令不产生事件。
8. **Electron 宿主**：主进程用 `createTabsWindowManager`、preload 用 `exposeTabsBridge`（只暴露白名单通道、
   值是结构校验 + JSON 净化后的冻结副本）；不要 `nodeIntegration: true` / `contextIsolation: false`。

---

## 4. 当前实现的边界（不要误解）

- **不内置任何模型调用**：没有 LLM SDK、没有 prompt 模板、没有工具编排循环。
- **不联网**：`src/ai/` 与 `src/core/` 零 DOM 依赖、零网络依赖，可在主进程 / Node / Worker 里跑。
- **不存业务内容**：状态里只有标签元数据（标题 / url / 图标 / loading / 进度 / 提醒 / `meta`）与分屏树；
  页面内容由宿主放在内容区，库不读、不存、不索引。
- **不做权限 / 审批 / 持久化**：命令是否需要确认、快照是否落盘，都由宿主决定。
- **没有 MCP server / CLI**：AI 接入靠「静态文档 + 运行时自描述 + 单入口命令」三件事。

也就是说，本库的「AI 友好」落在三个可验证的事实上：

1. **可读的状态**：纯 JSON 快照 + 单调 `rev` + 确定性 id + 语义化事件（`describe` / `getState` / `createEventLog`）；
2. **可执行的命令**：`exec(store, command)` 单入口、永不抛异常、严格校验、错误信息可直接给模型（`src/ai/exec.ts`）；
3. **自描述的 schema**：`getManifest()` 的命令 / 事件 / 状态 JSON Schema，与 `exec` 的校验同源（`src/ai/manifest.ts`）。

实现细节与完整命令表见 [docs/AI.md](AI.md)；开发侧约定见 [AGENTS.md](../AGENTS.md)。
