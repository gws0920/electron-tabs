# electron-tabs · AI 接入指南

> 这份文档写给「用 AI 驱动这个库的人」：怎么把标签 / 分屏能力注册成工具、怎么下指令、
> 模型看到的状态长什么样、有哪些坑。
>
> 对应实现：`src/ai/`（`manifest.ts` / `exec.ts` / `describe.ts` / `index.ts`）。
> 零 DOM 依赖，只依赖 `src/core` 与 `src/types`。

## 1. 五个入口

```ts
import { TabsStore } from '@gws0920/electron-tabs/core'
import { getManifest, exec, describe, getState, createEventLog } from '@gws0920/electron-tabs/ai'

const store = new TabsStore({ tabs: [{ title: '首页', url: '/home' }] })

getManifest()                                   // 机器可读描述（JSON Schema）
exec(store, { type: 'open', url: '/docs' })     // 单入口命令，永不抛异常
describe(store)                                 // 给人 / 模型看的自然语言摘要
getState(store)                                 // 深冻结的纯 JSON 快照
const log = createEventLog(store, { limit: 50 }) // 最近事件（rev / type / 摘要 / 载荷）
log.dispose()
```

| 导出 | 签名 | 说明 |
|---|---|---|
| `getManifest` | `() => TabsManifest` | 命令 / 事件 / 状态结构；纯数据，每次返回新对象 |
| `exec` | `(store, command) => TabsCommandResult` | 单入口；**永不抛异常** |
| `describe` | `(store \| snapshot) => string` | 确定性摘要，不依赖 DOM |
| `getState` | `(store) => TabsSnapshot` | 深冻结（`Object.freeze` 递归）的纯 JSON |
| `createEventLog` | `(store, { limit }) => { entries, dispose() }` | 事件回放 / 调试 |
| `deepFreeze` | `<T>(value: T) => T` | 递归冻结任意纯数据 |
| `COMMAND_TYPES` / `EVENT_TYPES` | 只读数组 | 命令 / 事件清单（与 `src/types.ts` 对齐） |

## 2. 把 `getManifest()` 注册成工具

`getManifest().commands` 的每一项都是 `{ type, description, parameters }`，
`parameters` 是 **JSON Schema draft-07 兼容子集**：`type: 'object'` + `properties` + `required` +
`additionalProperties: false`，每个字段都有 `description`。

### 2.1 一个命令一个工具（推荐，模型最容易选对）

```ts
const manifest = getManifest()

const tools = manifest.commands.map(command => ({
  name: `tabs_${command.type.replace(/-/g, '_')}`, // tabs_close_others
  description: command.description,
  input_schema: command.parameters,                  // 直接就是 JSON Schema
}))

// 工具被调用时：把 arguments 原样交给 exec
function callTool(name: string, args: unknown) {
  return exec(store, args as TabsCommand) // parameters 里已经带了 type 字段
}
```

### 2.2 一个工具 + `type` 判别（工具太多时用）

```ts
const tool = {
  name: 'tabs',
  description: manifest.description,
  input_schema: {
    type: 'object',
    required: ['type'],
    properties: {
      type: { type: 'string', enum: manifest.commands.map(c => c.type) },
    },
    // 其余字段随 type 变化，逐条说明写进 description
  },
}
```

> 想省 token 又不想牺牲准确度：把 `describe(store)` 的输出作为工具结果一起给模型，
> 比每次塞整份快照更短、也更不容易看漏。

## 3. 用 `exec` 下指令

```ts
const result = exec(store, { type: 'split', paneId: 'p1', edge: 'right', tabId: 't3', ratio: 0.6 })
// 成功：{ ok: true, data: { paneId: 'p2', splitId: 's1' }, rev: 4 }
// 失败：{ ok: false, error: '命令 split 缺少必填字段 "tabId"', rev: 4 }
```

- `ok: false` 时**一定**有 `error`（可直接展示给模型的中文短句，写清是哪个字段 / 哪个目标）；
  `ok: true` 时一定有 `data`。
- `rev` 是**执行后**的快照版本号：失败或无变化的操作不会让它递增。

### 3.1 命令与 `data` 形状

| 命令 | 必填参数 | 成功时的 `data` |
|---|---|---|
| `open` | — | `{ tabId, reused }`（`reused: true` = 命中去重、激活了已有标签） |
| `close` | `tabId` | `{ tabId }` |
| `close-others` | `tabId` | `{ tabId, closed: TabId[] }` |
| `close-all` | — | `{ paneId: PaneId \| null, closed: TabId[] }` |
| `activate` | `tabId` | `{ tabId }` |
| `update` | `tabId`, `patch` | `{ tabId }` |
| `set-title` | `tabId`, `title` | `{ tabId }` |
| `set-loading` | `tabId`, `loading` | `{ tabId }` |
| `set-progress` | `tabId`, `progress`（0~1 或 `null`） | `{ tabId }` |
| `set-badge` | `tabId`, `badge`（`{ type: 'dot' \| 'count', n?, tone? }` 或 `null`） | `{ tabId }` |
| `set-pinned` | `tabId`, `pinned` | `{ tabId }` |
| `move` | `tabId`（可选 `paneId` / `index`） | `{ tabId, paneId, index }`（移动后的位置） |
| `split` | `paneId`, `edge`, `tabId`（可选 `ratio`） | `{ paneId: 新面板, splitId }` |
| `close-pane` | `paneId` | `{ paneId, closed: TabId[] }` |
| `resize` | `splitId`, `ratio` | `{ splitId, ratio }`（夹紧后的实际值） |
| `set-layout` | `layout`（`top` / `side`） | `{ layout }` |
| `goto` | `url`（可选 `title`） | `{ tabId, reused }` |
| `tear-off` | `tabId`（可选 `x` / `y`） | `{ tabId, x, y }`（只发事件，不改状态） |
| `get-state` | — | `TabsSnapshot`（深冻结） |

### 3.2 校验规则（模型最容易踩的）

- **未知命令**：`未知命令 "nope"；可用命令：open, close, …`
- **缺字段**：`命令 split 缺少必填字段 "tabId"`
- **类型不对**：`命令 close 的字段 "tabId" 必须是 string，收到 number(42)`
- **多传字段**：`命令 close 不接受字段 "paneId"；可用字段：type, tabId`（`additionalProperties: false`）
- **枚举 / 区间**：`命令 resize 的字段 "ratio" 不能大于 0.95，收到 2`、
  `命令 split 的字段 "edge" 必须是 left / right / top / bottom 之一`
- **目标不存在**：`标签 "t9" 不存在` / `面板 "p9" 不存在` / `分屏 "s9" 不存在`
- **语义拒绝**：`标签 "t1" 已固定，无法关闭（先 set-pinned 取消固定）`、
  `split 失败：标签 "t1" 所在面板只剩它一个标签，拆出去会留下空面板`
- `update.patch` 只接受 `TabState` 的字段（`id` 会被忽略），多传字段会报错并列出可用字段。

## 4. `describe()` 输出示例

`describe(store)` 与 `describe(store.getSnapshot())` 输出**完全一致**（确定性、无 DOM 依赖），
可以直接塞进 prompt：

```
布局：top（标签条在顶部）
版本：rev 6
焦点面板：p1
面板 2 个 · 标签 4 个
面板树：
- 分屏 s1 · 左右并排 · 比例 60% / 40%
  - 面板 p1 [焦点]
    - t1 「首页」 url=/home icon=🏠 [固定]
    - t2 「文档」 url=/docs [提醒 3/danger]
    - t4 「定价」 url=/pricing [激活]
  - 面板 p2
    - t3 「设置」 url=/settings [激活] [加载中] [进度 62%]
全局顺序：t1 → t2 → t4 → t3
需注意：
- t2「文档」 提醒 3/danger
- t3「设置」 加载中、进度 62%
```

读法：

- **缩进 = 嵌套**：每深一层多两个空格；`- 分屏 sN` 后面是方向与 `a / b` 两侧的比例。
- **标签行**：`id 「标题」 url=… icon=…` + 方括号标记：`[激活]` `[固定]` `[加载中]`
  `[进度 62%]` `[提醒 3/danger]` `[提醒 dot]` `[不可关闭]`。
- **面板行**：`[焦点]` 标当前焦点面板；空面板标 `（空）`。
- **全局顺序**：深度优先遍历面板树得到的 `order`，即「第几个标签」。
- **需注意**：只在有 loading / 进度 / 提醒时出现，模型可以据此决定要不要提示用户。
- 标题里的换行会被压成空格，保证一行一个条目。

## 5. 状态与事件模型

### 5.1 状态（`getState`）

`getState(store)` 返回 `TabsSnapshot`，**递归 `Object.freeze`**：模型 / 宿主改不动，
也不会影响 store 内部状态（core 每次 `getSnapshot()` 都给深拷贝）。

```json
{
  "rev": 6,
  "layout": "top",
  "tabs": {
    "t1": { "id": "t1", "title": "首页", "url": "/home", "icon": "🏠", "pinned": true },
    "t3": { "id": "t3", "title": "设置", "url": "/settings", "loading": true, "progress": 0.62 }
  },
  "root": {
    "type": "split", "id": "s1", "dir": "row", "ratio": 0.6,
    "a": { "type": "pane", "id": "p1", "tabs": ["t1", "t2", "t4"], "activeId": "t4" },
    "b": { "type": "pane", "id": "p2", "tabs": ["t3"], "activeId": "t3" }
  },
  "activePaneId": "p1",
  "order": ["t1", "t2", "t4", "t3"]
}
```

不变量（模型可以放心依赖）：标签 id 全局唯一且只出现在一个面板里；除最后一个面板外没有空面板；
不存在只有一个孩子的 split；固定标签排在面板最前；`order` 等于深度优先遍历面板树。

完整结构见 `getManifest().state.schema`（含 `definitions.tabsNode`）。

### 5.2 事件

命令的执行顺序固定为：**语义事件 → `pane-remove` → `pane-activate` → `change`**，
`change` 永远是最后一个，且一定带最新快照。事件清单与载荷说明见 `getManifest().events`
（`tab-open` / `tab-close` / `tab-activate` / `tab-update` / `tab-move` / `pane-split` /
`pane-remove` / `pane-resize` / `pane-activate` / `layout-change` / `tear-off` / `change`）。

### 5.3 事件日志

```ts
const log = createEventLog(store, { limit: 4 })
exec(store, { type: 'goto', url: '/docs' })
log.entries
// [
//   { rev: 5, type: 'change', summary: '状态变更（原因 goto，rev 5）', detail: { reason: 'goto' } },
//   { rev: 6, type: 'tab-open', summary: '打开标签 t4「定价」 到面板 p1 第 2 位',
//     detail: { tab: { id: 't4', title: '定价', url: '/pricing' }, paneId: 'p1', index: 2, reused: false } },
//   ...
// ]
log.dispose() // 退订，可重复调用
```

- 每条：`{ rev, type, summary, detail }`；`detail` 是纯 JSON 载荷（`change` 只保留 `reason`，
  不重复整份快照）。
- 只保留最新 `limit` 条；`limit` 非法（非正整数）时回落到 `DEFAULT_EVENT_LOG_LIMIT`（50）。
- `entries` 每次读取都返回**新的深冻结数组**，随便存、随便传。
- 失败的命令不产生任何事件；`tear-off` 只发事件、不改状态（`rev` 不变）。

## 6. 推荐的系统提示片段

```
你可以操作一个多标签 + 分屏面板的界面。

- 先用 { "type": "get-state" } 或 describe() 读状态，再决定命令；不要凭记忆猜 id。
- 所有 id 都是形如 t1 / p1 / s1 的短串，来自状态快照，不要自己编造。
- split 必须带 tabId（要移到新面板的那个标签），且它所在面板必须还有别的标签。
- ratio 只能取 0.05 ~ 0.95；edge 只能是 left / right / top / bottom；layout 只能是 top / side。
- 固定（pinned）标签不能 close，先 set-pinned 取消固定。
- 每次命令都会返回 rev：rev 没变说明什么都没发生（幂等），不必重试。
- 命令失败时不会抛异常，看 error 字段改参数重试即可。
```

## 7. 注意事项

1. **`rev` 幂等**：失败 / 无变化的操作**不**递增 `rev`。
   把 `rev` 当作「状态指纹」：同样的命令重放一次，`rev` 不变就说明没有副作用。
2. **失败不抛异常**：`exec` 永远返回 `{ ok, ... }`；core 层的命令在非法输入时返回
   `false` / `null` / `''` / `[]`，ai 层负责把它们翻译成给模型看的 `error`。
3. **`split` 必须带 `tabId`**：空面板会被不变量自动剪掉，所以不给 `tabId`、
   或源面板只剩这一个标签时，分屏会被拒绝（`ok: false`）。
4. **去重**：`open` / `goto` 命中相同 URL 时不会新建，而是激活已有标签，
   `data.reused === true`；`open` 传 `dedupe: false` 可强制新建。
5. **`tear-off` 不改状态**：它只发事件，由宿主（Electron 主进程 / 浏览器弹窗）决定是否开新窗口。
6. **严格字段**：`exec` 拒绝任何未在 `parameters.properties` 里声明的字段（含 `update.patch`），
   这样模型的幻觉参数会立刻变成一条可读的 `error`，而不是被静默忽略。
7. **零 DOM**：ai 层不碰 `document` / `window`，可以在主进程、Node、Worker 里跑。
