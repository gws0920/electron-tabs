# electron-tabs

框架无关、AI 友好的多标签 + 分屏 UI 库。标准自定义元素（Light DOM）+ Tailwind CSS 构建产物，
可以直接用在 Electron、Vue、React、Svelte 或纯 HTML 里——**宿主框架不限，库本身零运行时依赖**。

> 包名当前为占位名 `@gws0920/electron-tabs`（npm 上的 `electron-tabs` 已被占用），发布前请确认最终包名。

## 效果预览

![Electron 示例演示：拖拽排序 / 分屏 / 拖出窗口 / 布局与主题切换](docs/demo-electron.gif)

> 完整视频（1440×900，46 秒）：[docs/demo-electron.mp4](docs/demo-electron.mp4)
> 录屏来自 [`examples/electron`](examples/electron)：真实 Electron 应用、直接引用 `dist/` 产物，
> 标签条和红绿灯、应用名排在同一行，演示按钮都在页面里，拖出的新窗口由主进程真的新建 `BrowserWindow`。
> 怎么跑见 [Electron 示例](#electron-示例)。

## 特性

| 能力 | 说明 |
|---|---|
| 拖拽排序 | 标签条内拖动，插入指示线 + FLIP 动画 |
| 拖出成新窗口 | 指针离开所有面板且超过阈值 → `tear-off` 事件，Electron 侧由主进程开新窗口 |
| 拖入自动分屏 | 拖到内容区边缘命中带（默认按内容区尺寸的 25% 放大，最小 28px）→ 自动左右 / 上下分屏，支持无限嵌套；拖到别的面板中间 → 标签移进那个面板 |
| 标签状态 | 标题、图标、loading 转圈、进度条、红点 / 数字提醒、固定（pinned）、closable |
| 两种布局 | 顶部（可与系统「关闭 / 最小化」同一行）/ 左侧（Chrome 侧栏式） |
| 已打开则复用 | `store.goto(url)`：URL 已在任一面板打开 → 直接切换过去，不新建 |
| 完全可定制 | `--et-*` CSS 变量（颜色 / 字体 / 圆角 / 尺寸 / 动效）、`classNames` 追加、`renderers` 重绘 |
| AI 友好 | 静态文档（`llms.txt` / `AGENTS.md`）+ 自描述 schema（`getManifest()`）+ 单入口命令（`exec`） |
| 主题 | 浅色 / 深色（`data-theme`），对比度满足 WCAG AA |
| 动效 | 排序 / 入场 / 关闭 / 分屏均有过渡；系统开启「减弱动态效果」时自动降级 |
| Electron 集成 | 主进程窗口管理器 + preload 白名单桥接（不需要 `nodeIntegration`） |

## 安装

```bash
npm i @gws0920/electron-tabs
```

## 最小用法

```html
<link rel="stylesheet" href="node_modules/@gws0920/electron-tabs/dist/styles.css" />
<et-tabs id="tabs" style="height: 100vh"></et-tabs>

<script type="module">
  import '@gws0920/electron-tabs/define'          // 注册 <et-tabs> / <et-tab-bar>
  import { TabsStore } from '@gws0920/electron-tabs'

  const store = new TabsStore({ tabs: [{ title: '首页', url: '/home' }] })
  const el = document.getElementById('tabs')

  // 先挂监听，再挂 store（首次渲染就会派发 et-content）
  el.addEventListener('et-content', (e) => {
    e.detail.container.textContent = `页面 ${e.detail.tabId}`
  })
  el.store = store
</script>
```

三件事就够：**引 CSS → 建 store → 挂到 `<et-tabs>`**。

- 宿主只要给 `<et-tabs>` 一个尺寸（`height: 100%` / `flex: 1` / 固定高度），根节点会自动铺满。
- 库**不接管业务内容**：内容区只是容器，宿主通过 `et-content` 事件往里写。
- 点「+」时库只发 `tab-new` 事件，新标签的 url / title 由宿主决定。

两个可运行示例：[`examples/electron`](examples/electron)（Electron 应用）与 [`examples/demo`](examples/demo)（纯网页，先 `npm run build` 再用任意静态服务器打开）。

## 两种 CSS 接入方式

| 方式 | 做法 | 适用 |
|---|---|---|
| A · 预编译 | `import '@gws0920/electron-tabs/styles.css'`（约 13.5 KB，gzip 约 3.7 KB） | 宿主没用 Tailwind |
| B · 源码 | 在宿主 Tailwind v4 入口里 `@import "@gws0920/electron-tabs/tailwind.css";` | 宿主已在用 Tailwind v4，可共享主题 |

两种方式都**不含 preflight**、不写 `@apply`、不占用 `--font-sans` 等 Tailwind 默认命名空间，不会污染宿主。详见 [docs/THEMING.md](docs/THEMING.md)。

## API 参考

> 完整版见 [docs/API.md](docs/API.md)（含状态模型、树不变量、CSS 变量索引、已知限制清单）。
> 下表全部以源码为准；`（默认 xxx）` 表示不传时的行为。

### 1. 元素属性与 property

`<et-tabs>` —— 观察的属性只有 `layout` / `animate` / `data-theme`：

| 名称 | 类型 / 可选值 | 默认 | 含义 |
|---|---|---|---|
| `layout`（属性） | `"top"` \| `"side"` | 不干预 | 属性变化时调 `store.setLayout()`；**渲染以 `store` 快照为准**，没有 store 才回退到属性；非法值忽略 |
| `animate`（属性） | 任意值，仅 `"false"` 表示关 | 看 `options.animate`（默认 `true`） | 动画开关，**属性优先于 `options.animate`**；祖先上的 `animate="false"` / `data-animate="false"` 同样生效 |
| `data-theme`（属性） | `"light"` \| `"dark"` | 继承祖先（浅色） | 主题，透传到内部 `.et-root`，不改 store、不递增 `rev` |
| `store`（property） | `TabsStoreApi \| null` | `null` | 状态源，赋值即订阅 + 重绘 |
| `options`（property） | `TabsElementOptions \| null` | `{}` | 定制项（见 §2）；赋值即重绘 |
| `drag`（只读） | `TabDragController` | — | 拖拽控制器；`el.drag.dragging` |
| `render()` | `() => void` | — | 手动重绘 |

`<et-tab-bar>` —— **没有观察属性**（`data-pane` 等是渲染输出），只有 property 与方法：

| 名称 | 类型 / 可选值 | 默认 | 含义 |
|---|---|---|---|
| `store` | `TabsStoreApi \| null` | `null` | 只读状态源；标签条**从不调用写操作**，只派发事件 |
| `paneId` | `PaneId \| null` | `null`（回退到 `snapshot.activePaneId`） | 本标签条所属面板 |
| `options` | `TabBarOptions \| null` | `null` | `{ classNames?, renderers?, animate? }`，由 `<et-tabs>` 下发 |
| `refresh()` | `() => void` | — | 手动重绘 |
| `insertIndexAt(x, y)` | `=> number` | — | 拖拽落点应插入的位置（计全部标签，含固定）；条外返回 `-1` |
| `showInsertLine(index)` / `hideInsertLine()` | `=> void` | — | 插入指示线显隐 |
| `tabRect(tabId)` | `=> DOMRect \| null` | — | 标签包围盒（未渲染为 `null`） |
| `stripRect()` | `=> DOMRect` | — | 标签条包围盒 |
| `scrollTabIntoView(tabId)` | `=> void` | — | 只滚内部容器，不动祖先滚动 |

**属性与 store 的优先级**：布局 = store 快照 > `layout` 属性 > `'top'`；动画 = `animate` 属性 > `options.animate !== false` > 系统「减弱动态效果」；主题 = 就近的 `[data-theme]` > `:root` 浅色；面板 / 标签 / 顺序**只有 store**。

### 2. `el.options`

| 字段 | 类型 / 可选值 | 默认 | 含义 |
|---|---|---|---|
| `classNames` | `ClassNames` | `{}` | 23 个槽位的**追加**类名（不是替换）；同一引用才重新下发 |
| `renderers` | `TabsRenderers` | 无 | `icon` / `tab` / `empty` 三个重绘钩子 |
| `animate` | `boolean` | `true` | 动画总开关 |
| `tearOffThreshold` | `number`（px） | `24` | 指针离开**所有** `.et-root` 且超过该距离 → 判定拖出窗口 |
| `edgeThreshold` | `number`（px） | `28` | 边缘分屏命中带的**最小**宽度；实际命中带 = `clamp(内容区该方向尺寸 × edgeZoneRatio, edgeThreshold, 尺寸 / 2)` |
| `edgeZoneRatio` | `number`（`0 ~ 0.5`） | `0.25` | 边缘命中带占内容区该方向尺寸的比例；传 `0` 退化成「只有 `edgeThreshold` 宽」的固定命中区 |

**拖进窗口里会发生什么**（命中顺序）：

1. 指针在某个标签条上 → 插入指示线 → 排序 / 合并到该面板；
2. 指针在某个可见内容区的**边缘命中带**内 → 半区高亮 → 左右 / 上下分屏（源面板只剩这一个标签时**不**高亮，因为分屏会把它清空）；
3. 指针在**别的面板**内容区的中间 → 整块面板高亮（`data-edge="center"`）→ 松手把标签**移进那个面板**；
4. 指针在自己面板内容区的中间 → 无指示、不改状态；
5. 指针离开所有 `.et-root` 且超过 `tearOffThreshold` → 发 `tear-off` 事件，由宿主决定是否开新窗口。

拖拽期间库会在 `body` 上盖一层 `.et-drag-shield`（`pointer-events` 生效），内容区里的 iframe / webview 不会吞掉指针事件。

> 状态源不在 `options` 里：统一用 `el.store = store`。

`renderers`：

| 钩子 | 签名 | 返回 | 备注 |
|---|---|---|---|
| `icon` | `({ tab, size }) => string \| Node \| null` | `size` 默认 `16` | `null` = 不渲染图标；返回 `undefined` 或抛错 → 退回默认图标；`loading` 时不调用 |
| `tab` | `({ tab, active, pinned, className }) => string \| Node` | 必须是**单个元素** | `className` 已含 `classNames`；库随后补 `role="tab"` / `data-tab` / `aria-selected` / `tabindex` / `data-*`；抛错或不可用 → 退回默认；需自行保留 `.et-close` |
| `empty` | `() => string \| Node` | — | 渲染进 `.et-empty`（面板无标签时） |

`classNames` 槽位（追加语义，最终类名 = 库类名 + 空格 + 你的类名）：
`root`（根）· `strip`（标签条）· `tabs`（滚动容器）· `tab` · `tabActive`（仅激活时加）· `tabPinned`（仅固定时加）· `tabIcon` · `tabTitle` · `pin`（固定图标）· `close` · `badge` · `progress` · `spinner` · `newTab` · `pane` · `paneActive`（仅焦点面板加）· `content` · `gutter` · `dropZone` · `insertLine` · `ghost` · `empty` · `sep`（固定 / 普通标签分隔）。

### 3. `TabsStore`

```ts
new TabsStore(options?: TabsStoreOptions, hooks?: { onListenerError?: (error, type) => void })
```

| 构造参数 | 类型 / 可选值 | 默认 | 含义 |
|---|---|---|---|
| `layout` | `'top'` \| `'side'` | `'top'` | 标签条位置（非法值归为 `'top'`） |
| `tabs` | `TabInit[]` | `[]` | 初始标签；构造不计入 `rev`（初始 `rev = 0`） |
| `dedupe` | `DedupeFn \| DedupeOptions \| false` | 按 URL 去重 | 默认键 = **`pathname + search + hash`（去掉尾部斜杠，origin 被忽略）**；`{ ignoreHash?, ignoreQuery?, trimTrailingSlash? }`（默认 `false` / `false` / `true`）；函数 `(url, tab) => string \| null`（返回 `null` 不去重）；`false` 关闭。**没有 `url` 的标签永不去重** |
| `idPrefix` | `{ tab?, pane?, split? }` | `t` / `p` / `s` | id 前缀 |
| `maxTabsPerPane` | `number`（正整数） | 不限 | 超出丢弃**最旧的非固定标签**（刚打开的不丢），发 `tab-close` |

**读 / 订阅**（返回值都是深拷贝）：`getSnapshot()` → `TabsSnapshot`；`getTab(id)` → `TabState \| undefined`；`getPane(id)` → `PaneNode \| undefined`；`findTabByUrl(url)` → 归一化后命中的标签；`locate(id)` → `{ paneId, index } \| undefined`；`canClose(id)` → `boolean`；`toJSON()` = `getSnapshot()`；`subscribe(fn)` → 退订函数；`on(type, fn)` → 退订函数；`off(type, fn)`。

**命令**（写操作**永不抛异常**；失败返回 `false` / `null` / `''` / `[]`，状态不变、`rev` 不变；成功 `rev + 1`）：

| 方法 | 签名 | 成功返回 | 失败返回 | 备注 |
|---|---|---|---|---|
| `open` | `(input: OpenInput) => TabId` | 新建或复用的 id | `''` | 字段类型非法 / `paneId` 不存在 / `id` 已占用 → `''`；`title` 缺省用 `url`；`progress` 夹到 `0~1`；`activate`（默认 `true`）；`index` 夹紧（固定标签恒在前）；`dedupe: false` 强制新建 |
| `close` | `(tabId, reason: 'api' \| 'user' = 'api') => boolean` | `true` | `false` | `reason: 'api'`（默认）拒绝固定 / `closable: false`；`reason: 'user'`（用户点 × / 快捷键）只受 `closable` 约束，**固定标签也能关** |
| `closeOthers` | `(tabId) => TabId[]` | 被关的 id | `[]` | 只关**该标签所在面板**的其它可关闭标签 |
| `closeAll` | `(paneId?) => TabId[]` | 被关的 id | `[]` | 省略 `paneId` = 所有面板；跳过固定 / 不可关闭 |
| `activate` | `(tabId) => boolean` | `true` | `false` | 已激活且焦点面板已是它 → `true` 但不提交 |
| `update` | `(tabId, patch: Partial<TabState>) => boolean` | `true` | `false` | 任一字段类型非法 → 整体不生效；`patch.id` 被忽略；无实际变化 → `true` 不提交；`url` / `icon` 传 `undefined` 会移除字段 |
| `move` | `({ tabId, paneId?, index? }) => boolean` | `true` | `false` | 同面板同位置 → 不提交；跨面板搬空源面板会自动回收 |
| `split` | `({ paneId, edge, tabId, ratio? }) => PaneId \| null` | 新面板 id | `null` | `edge ∈ left/right/top/bottom`（左右 → `row`，上下 → `col`）；`ratio`（默认 `0.5`）夹到 `0.05~0.95`；**源面板只剩一个标签 → `null`**；新面板成为焦点 |
| `closePane` | `(paneId) => boolean` | `true` | `false` | **连固定 / 不可关闭的一起关**；最后一个面板只清空不移除 |
| `setRatio` | `(splitId, ratio) => boolean` | `true` | `false` | 夹到 `0.05~0.95`；值未变不提交 |
| `setLayout` | `(layout) => void` | — | 静默忽略 | 只接受 `'top'` / `'side'` |
| `goto` | `(url, input?) => TabId` | 最终激活的 id | `''` | 已打开（按去重键）则切过去，不新建 |
| `requestTearOff` | `(tabId, x, y) => void` | — | — | **不改状态、不递增 `rev`**，只发 `tear-off` |
| `detach` | `(tabId) => TabState \| undefined` | 标签副本 | `undefined` | 摘下标签但**不发 `tab-close`**（跨窗口移交用） |
| `restore` | `(snapshot) => void` | — | 静默忽略 | 整份替换，`rev + 1`，**只发 `change`**；树深度上限 64 |

**状态模型**：`TabsSnapshot { rev, layout, tabs: Record<TabId, TabState>, root, activePaneId, order }`；`TabState { id, title, url?, icon?, pinned?, loading?, progress?: number \| null（0~1，null 不显示）, badge?: { type: 'dot' \| 'count', n?（>99 显示 99+）, tone?: 'danger' \| 'accent' \| 'warning' \| 'success'（默认 danger） } \| null, closable?（默认 true）, meta? }`；`PaneNode { type: 'pane', id, tabs, activeId }`；`SplitNode { type: 'split', id, dir: 'row' \| 'col', ratio（a 所占比例）, a, b }`。

### 4. 事件

store 侧（`store.on(type, fn)`；顺序：语义事件 → `pane-remove` → `pane-activate` → `change`）：

| 事件 | 载荷 |
|---|---|
| `change` | `{ snapshot, reason }` —— 任何变更都发，且是最后一个。`reason`：`open` `close` `close-others` `close-all` `activate` `update` `move` `split` `close-pane` `resize` `layout` `detach` `restore` `goto` |
| `tab-open` | `{ tab, paneId, index, reused }` |
| `tab-close` | `{ tabId, tab, paneId, reason: 'api' \| 'user' }` |
| `tab-activate` | `{ tabId, paneId, prevTabId }` |
| `tab-update` | `{ tabId, patch（仅生效字段）, tab }` |
| `tab-move` | `{ tabId, from: { paneId, index }, to: { paneId, index } }` |
| `pane-split` | `{ paneId, newPaneId, splitId, dir, edge, ratio }` |
| `pane-remove` | `{ paneId, reason: 'empty' \| 'api' }` |
| `pane-resize` | `{ splitId, ratio }` |
| `pane-activate` | `{ paneId, prevPaneId }` |
| `layout-change` | `{ layout, prev }` |
| `tear-off` | `{ tabId, tab, x, y }` —— 请求宿主开新窗口，库不改状态 |

DOM 侧（都 `bubbles + composed`）：

| 事件 | 派发者 | 载荷 | 何时 |
|---|---|---|---|
| `et-content` | `<et-tabs>` | `{ paneId, tabId, container }` | **每个内容区容器新建时**（首次渲染 / 新标签）；单纯激活不重发 |
| `tab-new` | `<et-tabs>` | `{ paneId }` | 点「+」或 `Ctrl/⌘+T`；**库不调 `open`**，url / title 由宿主决定 |
| `et-tab-activate` | `<et-tab-bar>` | `{ tabId, paneId }` | 点击或键盘选中 → `<et-tabs>` 转 `store.activate` |
| `et-tab-close` | `<et-tab-bar>` | `{ tabId, paneId }` | 点关闭或 `Delete` → 转 `store.close(id, 'user')` |
| `et-tab-new` | `<et-tab-bar>` | `{ paneId }` | 点「+」→ 转成对外的 `tab-new` |
| `et-tab-pointerdown` | `<et-tab-bar>` | `{ tabId, paneId, event }` | 在标签上按下指针（拖拽入口） |

### 5. AI 命令

`exec(store, command)` —— **永不抛异常**，返回 `{ ok, data?, error?, rev }`（`rev` 为执行后的版本号）。校验与 `getManifest()` 共用同一份规格：未知命令、缺必填、类型 / 枚举 / 区间不符、**多传未声明字段**都会变成一句可读 `error`。

| `type` | 参数（**必填**） | 可选值 / 约束 | 成功 `data` |
|---|---|---|---|
| `open` | `url?` `title?` `icon?` `pinned?` `activate?` `paneId?` `dedupe?` `meta?` | 不支持 `id` / `index` / `progress` / `badge` / `loading` / `closable` | `{ tabId, reused }` |
| `close` | **`tabId`** | 固定 / 不可关闭 → 报错 | `{ tabId }` |
| `close-others` | **`tabId`** | — | `{ tabId, closed }` |
| `close-all` | `paneId?` | 省略 = 所有面板 | `{ paneId \| null, closed }` |
| `activate` | **`tabId`** | — | `{ tabId }` |
| `update` | **`tabId`**, **`patch`** | `patch` 仅 `title` `url` `icon` `pinned` `loading` `progress` `badge` `closable` `meta` | `{ tabId }` |
| `set-title` / `set-loading` / `set-pinned` | **`tabId`** + **`title`** / **`loading`** / **`pinned`** | `string` / `boolean` / `boolean` | `{ tabId }` |
| `set-progress` | **`tabId`**, **`progress`** | `0~1` 或 `null`；**越界报错**（store 层是夹紧） | `{ tabId }` |
| `set-badge` | **`tabId`**, **`badge`** | `{ type: 'dot' \| 'count', n?: 整数 ≥ 0, tone?: danger/accent/warning/success }` 或 `null` | `{ tabId }` |
| `move` | **`tabId`**, `paneId?`, `index?` | `index` 为整数 ≥ 0 | `{ tabId, paneId, index }` |
| `split` | **`paneId`**, **`edge`**, **`tabId`**, `ratio?` | `edge ∈ left/right/top/bottom`；`ratio ∈ [0.05, 0.95]` | `{ paneId: 新面板 id, splitId }` |
| `close-pane` | **`paneId`** | — | `{ paneId, closed }` |
| `resize` | **`splitId`**, **`ratio`** | `ratio ∈ [0.05, 0.95]` | `{ splitId, ratio }` |
| `set-layout` | **`layout`** | `'top'` \| `'side'` | `{ layout }` |
| `goto` | **`url`**, `title?` | `url` 不能为空串 | `{ tabId, reused }` |
| `tear-off` | **`tabId`**, `x?`, `y?` | 只发事件，不改状态 | `{ tabId, x, y }` |
| `get-state` | — | — | `TabsSnapshot`（深冻结） |

其它入口：`getManifest()` → `{ name, version, description, commands[{ type, description, parameters }], events, state }`（每次返回全新纯数据对象，JSON Schema draft-07 子集；`version` 是 **schema 版本**，与包版本独立）；`getState(store)` → 深冻结快照；`describe(storeOrSnapshot)` → 确定性中文摘要（同状态必得同字符串，不抛异常）；`createEventLog(store, { limit })` → `{ entries, dispose() }`（`limit` 默认 `50`，条目 `{ rev, type, summary, detail }`）；`deepFreeze`；`COMMAND_TYPES`（19 个）；`EVENT_TYPES`（12 个）。

### 6. Electron

`createTabsWindowManager(options)`（主进程）：

| 参数 | 可选值 / 默认 | 含义 |
|---|---|---|
| `createWindow` | **必填**，可 async | tear-off 时建窗，ctx = `{ tab, tabId, x, y, fromWindowId }`；缺失 → **抛 `TypeError`** |
| `prefix` | 默认 `'et-tabs'`（仅 `[A-Za-z0-9._-]`） | IPC 通道前缀；非法 → **抛 `TypeError`** |
| `ipcMain` / `fromWebContents` | 默认 electron 自带 | 可注入（测试 / 多实例） |
| `onWindowCreated` / `onWindowClosed` / `onTearOff` | 可选回调 | 窗口注册 / 关闭交还标签 / tear-off 结果 |
| `onError` | 默认 `console.error` | 宿主回调抛错的兜底 |

返回：`channels`、`registerWindow(win)` → `{ ok, windowId?, error? }`（幂等）、`unregisterWindow(id)` → `{ ok, state, tabs, error? }`、`hasWindow(id)`、`getWindowIds()`、`getState(id)` → 快照 | `null`、`getPendingTabs(id)`、`handleTearOff(payload, fromWindowId?)`、`handleReportState(payload, windowId)`、`handleRequestState(windowId)`、`dispose()`。

`exposeTabsBridge(options?)`（preload）：`prefix`（默认 `'et-tabs'`）、`apiKey`（默认 `'electronTabs'`）、`contextBridge` / `ipcRenderer`（可注入；不可用 → **抛 `TypeError`**）；同一 `(ipcRenderer, apiKey)` 幂等。`window.electronTabs` 暴露：

| 方法 | 返回 | 备注 |
|---|---|---|
| `tearOff(payload)` | `Promise<{ ok, windowId?, error? }>` | 永不抛异常 |
| `reportState(snapshot)` | `Promise<{ ok, rev?, error? }>` | 自动包 `{ snapshot }` 信封；永不抛异常 |
| `requestState()` | `Promise<{ ok, snapshot, tabs, error? }>` | 新窗口接管标签 / 重载恢复 |
| `on(channel, listener)` | 取消订阅函数 | **只能订阅白名单通道**（默认仅 `et-tabs:restore-state`）；越权抛 `Error`，listener 非函数抛 `TypeError` |

安全性：payload 先结构校验 → JSON 净化 → 深冻结；非法输入返回 `{ ok: false, error }`，不抛异常；**不暴露 `ipcRenderer` 本体**，不需要 `nodeIntegration: true` / `contextIsolation: false`。

**接入时要注意的四点**（`examples/electron` 已按此处理）：

1. **preload 需要能 `require` 相对路径**：`dist/electron/preload.cjs` 由宿主 preload `require`。沙箱（`sandbox: true`）下 preload 不能 require 相对模块，`window.electronTabs` 会直接缺失且**渲染进程没有报错**——要么 `sandbox: false`，要么用自己的打包器把 preload 打成一个文件。
2. **只提供 ESM 产物**：`dist/define.js` / `dist/index.js` 在 `file://` 下会被 Chromium 的 CORS 拦掉，页面需要走 http（哪怕是本机 `127.0.0.1` 的极简静态服务）。
3. **`tear-off` 的 `x` / `y` 是发起窗口的客户区坐标**，宿主要自己换算成屏幕坐标并按屏幕工作区钳制，否则新窗口会飞出屏幕。
4. **库只管 tear-off，不管「窗口关闭把标签交还」**：交还逻辑（IPC 通道 + 主窗口 `store.restore()`）由宿主自己写。

### 7. 快捷键

| 按键 | 行为 | 触发条件 |
|---|---|---|
| `Ctrl/⌘ + T` | 发 `tab-new` | keydown 冒泡到 `<et-tabs>`，已绑 store，**不带 Alt / Shift** |
| `Ctrl/⌘ + W` | 关闭焦点面板的激活标签（`reason: 'user'`） | 同上 |
| `Ctrl/⌘ + 1..9` | 激活 `snapshot.order` 第 N 个 | 同上；不存在则无操作 |
| `←` `→`（顶部）/ `↑` `↓`（侧栏） | 移到相邻标签并**激活** | 焦点在 `.et-tab` 内；到边界停住 |
| `Home` / `End` | 跳到本标签条首 / 尾并激活 | 焦点在 `.et-tab` 内 |
| `Delete` | 关闭焦点所在标签 | 焦点在 `.et-tab` 内 |
| `←` `↑` / `→` `↓` | 分屏比例 ∓`0.02`（夹到 `0.05~0.95`） | 焦点在 `.et-gutter` 上 |
| `Esc` | 取消拖拽并回滚 | 拖拽进行中 |
| 拖分隔条 | 实时 `setRatio` | 在 `.et-gutter` 上主键按下 |

> 快捷键挂在 `<et-tabs>` 的 keydown 上：焦点在宿主自己的工具栏 / `body` 上时收不到，需要宿主自己加 document 级兜底。

## 分屏模型

递归二叉树：`pane = { type:'pane', id, tabs, activeId }`，`split = { type:'split', id, dir:'row'|'col', ratio, a, b }`。
每次写入后都会跑一遍 `normalizeTree`，保证不变量：

- 标签 id 全局唯一，`pane.activeId` 合法；
- 不存在空面板（关掉最后一个标签，面板自动回收）；
- 不存在只有一个孩子的 split（自动折叠）；
- 根节点至少一个面板。

因此 `split()` 必须给出要移到新面板的 `tabId`，且源面板不能只剩一个标签——否则返回 `null`。

## 自定义 UI

```ts
el.options = {
  animate: true,
  classNames: { tab: 'rounded-none', badge: 'font-mono' },   // 追加到库自带类名之后
  renderers: {
    icon: ({ tab, size }) => `<img src="${tab.icon}" width="${size}">`,
    empty: () => '这里还没有标签',
  },
}
```

- **颜色 / 字体 / 圆角 / 尺寸 / 动效**：覆盖 `--et-*` CSS 变量（`--et-strip` `--et-accent` `--et-radius` `--et-font` `--et-strip-height` …），完整清单与深浅色取值见 [docs/THEMING.md](docs/THEMING.md)。
- **类名**：`classNames` 是**追加**语义，不是替换——库的结构钩子（`.et-*`）负责分隔线、焦点环、spinner、进度条、命中区，整体替换会让这些能力失效；要彻底换皮请改变量或用 `renderers`。23 个槽位见 [API 参考 §2](#2-eloptions)。
- **主题**：`document.documentElement.dataset.theme = 'dark'`（或给 `<et-tabs>` 加 `data-theme`）。
- **布局**：`store.setLayout('side')`；给元素加 `layout="side"` 只在 **store 已绑定**时生效（渲染以快照为准）。

## Electron 集成

主进程（`electron/main`）：

```ts
import { BrowserWindow } from 'electron'
import { createTabsWindowManager } from '@gws0920/electron-tabs/electron/main'

const tabs = createTabsWindowManager({
  createWindow: ({ tab, x, y }) => new BrowserWindow({
    width: 960, height: 640, x, y,
    titleBarStyle: 'hidden',
    trafficLightPosition: { x: 14, y: 11 },
    webPreferences: { preload: preloadPath, contextIsolation: true },
  }),
  onWindowClosed: ({ tabs: orphanTabs }) => { /* 把标签交还给主窗口 */ },
})
tabs.registerWindow(mainWindow)
```

preload（`electron/preload`）：

```ts
import { exposeTabsBridge } from '@gws0920/electron-tabs/electron/preload'
exposeTabsBridge()   // window.electronTabs（只暴露白名单通道，不暴露 ipcRenderer）
```

渲染进程：

```ts
const bridge = window.electronTabs
store.on('tear-off', ({ tabId, tab, x, y }) => bridge.tearOff({ tabId, tab, x, y }))
store.subscribe((snapshot) => bridge.reportState(snapshot))
const { snapshot, tabs } = await bridge.requestState()   // 新窗口接管标签 / 重载后恢复
```

与系统窗口控制器同一行：把控制器那一段让出来即可——macOS 设 `--et-strip-inset-left`（配合 `trafficLightPosition`），Windows 设 `--et-strip-inset-right`（配合 `titleBarOverlay`）。
`examples/electron` 就是这么做的：标题栏（红绿灯 + 应用名）压在左上角那条标签条上，宿主用 `--et-strip-inset-left` 把那一段让出来，标签条空白处设 `-webkit-app-region: drag` 可以拖窗口。

## Electron 示例

[`examples/electron`](examples/electron) 是一个按真实桌面应用写的 Electron 示例，直接引用仓库的 `dist/` 产物
（主进程 `dist/electron/main.cjs`、preload `dist/electron/preload.cjs`、渲染进程 `dist/define.js` + `dist/index.js` + `dist/styles.css`），
`contextIsolation: true`、不开 `nodeIntegration`，跨窗口走主进程 IPC。

- 标签条在窗口最上面，和红绿灯、应用名排在同一行（`titleBarStyle: 'hidden'` + `trafficLightPosition`）；
- 页面内容由宿主渲染，**演示用的按钮都在页面里**：每个页面头部有「本页标签」的 加载中 / 进度条 / 提醒 / 固定 / 关闭，
  设置页里有 标签位置 / 主题 / 动效；
- 页面有 首页 / 文档 / 设置 / 日志 / 用户 / 新标签页。

```bash
npm run build                  # 先在仓库根构建 dist
cd examples/electron
npm install
npm start                      # 启动示例
node verify.mjs                # 逐项验收（无显示环境会自动套 xvfb-run）
node record-demo.mjs           # 重新录制 docs/demo-electron.mp4 / .gif
```

`verify.mjs` 覆盖 33 项：初始渲染、标题栏与标签条同一行、内容区由宿主渲染、拖拽排序、**离边缘 80px 也能分屏**、
**拖到另一个面板中间并入该面板**、拖到自己的面板中间不动、拖拽护盾、嵌套分屏且标签不丢失、
源面板只剩一个标签时落到别的面板边缘是移动、loading / 进度条 / 数字 / 红点 / 固定、`goto` 复用、
顶部 / 左侧布局、浅色 / 深色、动效开关、`Ctrl+T` / `Ctrl+W` / `Ctrl+2`、
**拖出窗口真的新建 BrowserWindow 且新窗口里有该标签**、关闭新窗口后标签交还、控制台无报错。

## AI 友好：让 AI 快速理解并正确使用本库

本库的「AI 友好」是三层能力叠加，从静态到动态：

| 层 | 是什么 | 入口 |
|---|---|---|
| ① 静态文档 | 按 llms.txt 约定写的索引 + 分主题文档，AI 抓一次就能知道有哪些能力 | [`llms.txt`](llms.txt)、[`AGENTS.md`](AGENTS.md)、`docs/*` |
| ② 自描述 schema | 运行时拿到 JSON Schema / 自然语言摘要 / 纯 JSON 快照，不需要事先「背」API | `getManifest()`、`describe(store)`、`getState(store)`、`createEventLog(store)` |
| ③ 运行时命令 | 单入口命令驱动，永不抛异常，失败原因是可直接给模型看的短句 | `exec(store, command)` |

### 为什么模型能「准确」用对

- **状态是纯 JSON**：id 确定可读（`t1` / `p1` / `s1`，不依赖随机数），`rev` 单调递增，失败或无变化的操作不递增 —— `rev` 就是状态指纹。
- **命令是纯数据**：19 条命令覆盖 `open` / `close` / `activate` / `update` / `set-title` / `set-loading` / `set-progress` /
  `set-badge` / `set-pinned` / `move` / `split` / `close-pane` / `resize` / `set-layout` / `goto` / `tear-off` / `get-state` 等。
- **校验与 schema 同源**：`exec` 复用 `getManifest()` 用的同一份命令描述做校验，未声明的字段一律拒绝 ——
  模型的幻觉参数会立刻变成一条可读 `error`，而不是被静默忽略。
- **写操作永不抛异常**：core 返回 `false` / `null` / `''`，`exec` 返回 `{ ok: false, error, rev }`，AI 调用不会被异常打断。

### 最小示例

```ts
import { TabsStore } from '@gws0920/electron-tabs/core'
import { getManifest, exec, describe, getState, createEventLog } from '@gws0920/electron-tabs/ai'

const store = new TabsStore({ tabs: [{ title: '首页', url: '/home' }] })

// ① 自描述：manifest 的 parameters 直接就是 JSON Schema，一个命令一个工具
const tools = getManifest().commands.map(command => ({
  name: `tabs_${command.type.replace(/-/g, '_')}`,
  description: command.description,
  input_schema: command.parameters,
}))

// ② 读状态：摘要省 token，快照给精确 id
describe(store)   // 布局 / rev / 焦点面板 / 分屏树 / 全局顺序 / 需注意项
getState(store)   // 深冻结的纯 JSON 快照，模型与宿主都改不动

// ③ 下指令：单入口，永不抛异常
exec(store, { type: 'open', url: '/docs' })
// { ok: true, data: { tabId: 't2', reused: false }, rev: 1 }
// { ok: false, error: '命令 split 缺少必填字段 "tabId"', rev: 1 }

const log = createEventLog(store, { limit: 50 }) // { entries, dispose() }：最近事件的 { rev, type, summary, detail }
```

模型最容易踩的 5 条（写进系统提示即可）：

1. 先读状态再决定命令，**id 只能来自快照**，不要自己编造。
2. `split` 必须带 `tabId`，且它所在面板必须还有别的标签（空面板会被自动清理）。
3. `ratio` 只能取 `0.05 ~ 0.95`；`edge` 只能是 `left` / `right` / `top` / `bottom`；`layout` 只能是 `top` / `side`。
4. 固定（pinned）标签不能被 `close`（AI 走 api 通道），先 `set-pinned` 取消固定；用户在界面上点 × 则可以直接关掉。
5. `rev` 没变说明什么都没发生（幂等），不必重试；命令失败看 `error` 改参数重试即可。

### 边界

库**不内置任何模型调用、不联网、不存业务内容、不读 DOM**：AI 友好体现在「可读的状态 + 可执行的命令 + 自描述的 schema」。
是否需要人工确认破坏性命令（`close-all` / `close-pane`）、快照是否落盘，都由宿主决定。

### 继续读

- [`llms.txt`](llms.txt) —— 给外部 AI 的索引：文档清单、最小可运行代码、最容易踩错的点、运行时自描述摘要。
- [`AGENTS.md`](AGENTS.md) —— 给接手开发的 AI / 工程师：关键设计决策、「改哪类需求动哪个文件」对照表、常用命令、常见任务配方、坑。
- [`docs/AI-USAGE.md`](docs/AI-USAGE.md) —— 「AI 友好」的两个方向（开发侧 / 使用侧）、可直接复制的工具注册示例、宿主接入清单。
- [`docs/AI.md`](docs/AI.md) —— AI 接入指南：五个入口、命令与 `data` 形状、校验规则、`describe()` 读法、状态与事件模型、推荐系统提示片段。

## 开发

```bash
npm i
npm run build        # tsup（esm + cjs + d.ts）+ Tailwind CLI → dist/
npm test             # vitest（jsdom）
npm run typecheck
npm run smoke        # 真实 Chromium 跑 examples/demo（需先 npm run build）
```

> 构建 CSS 依赖 Tailwind v4 的原生扫描器（`@tailwindcss/oxide`），**需要 Node ≥ 20**。

仓库结构：

```
src/core      纯状态：ids / emitter / dedupe / tree / store（零 DOM）
src/dom       自定义元素：tab-bar / tabs / drag / anim / icons / html
src/ai        manifest / exec / describe（零 DOM）
src/electron  main / preload
src/styles    Tailwind v4 CSS-first 源文件
tests/        与 src 一一对应的测试（core / dom / ai / electron / styles）
scripts/      build-styles.mjs（Tailwind CLI）/ smoke.mjs（浏览器冒烟）
examples/electron     最小 Electron 应用（引用 dist，含 verify.mjs / record-demo.mjs）
examples/demo         纯网页接入示例（使用 dist 构建产物）
examples/electron-vue 重构前的原始 Demo 应用（保留备查）
docs/         ARCHITECTURE / THEMING / AI / AI-USAGE / API + demo-electron.gif、demo-electron.mp4
AGENTS.md     给接手开发的 AI / 工程师的项目说明
llms.txt      给外部 AI 的文档索引
```

约定：TDD（先写测试再实现）、core 语句覆盖率 ≥ 90%、子模块不跨文件改代码、**不引入任何框架依赖、不使用 Shadow DOM、不使用随机 id**（详见 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)）。

## CI 与发布

| 工作流 | 触发 | 做什么 |
|---|---|---|
| [CI](.github/workflows/ci.yml) | push / PR 到 `main` | Node 20 / 22 矩阵：`npm ci` → typecheck → test → build → `npm pack --dry-run`；另跑一次浏览器冒烟（`scripts/smoke.mjs`） |
| [Release](.github/workflows/release.yml) | **push tag `v*`** | 校验 tag 与 `package.json` 版本一致 → typecheck → test → build → 浏览器冒烟 → `npm publish --provenance --access public` → 建 GitHub Release |

发版步骤：

```bash
npm version patch          # 改 version 并生成 commit + tag（v0.1.1）
git push --follow-tags     # 推 tag → 触发 Release 流水线自动发布
```

前置条件（只需配一次）：

1. 仓库 Secret 加 `NPM_TOKEN`（npmjs.com → Access Tokens → Automation token）；scope 包还需要该 scope 的发布权限。
2. 想先试跑：Actions → Release → Run workflow（`dry_run` 默认 true，只校验打包不发布）。
3. 想改用 npm Trusted Publishing（OIDC）：删掉 workflow 里的 `NODE_AUTH_TOKEN` 即可，`id-token: write` 权限已就位。

## 待确认

- **包名**：npm 上 `electron-tabs` 已被占用，当前用 `@gws0920/electron-tabs` 占位。改名时需要动三处：`package.json` 的 `name`、本 README 与 `docs/` 里的导入示例、`src/index.ts` / `src/define.ts` 顶部注释。
- **去重键**：默认按 `pathname + search + hash` 去重（**忽略 origin**）；需要「同一页面不同参数算同一个」时传 `dedupe: { ignoreQuery: true, ignoreHash: true }`，需要区分域名时传自定义 `dedupe` 函数。

## License

MIT
