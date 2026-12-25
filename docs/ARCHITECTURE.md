# electron-tabs · 架构与协作契约

> 本文件是所有协作者（人类与 subagent）的唯一规范来源。
> `src/types.ts` 是唯一的类型来源；本文件解释「为什么」和「怎么落地」。

## 1. 目标

把原 `electron-vue-vite` 模板里的 `PageTabs`（Vue 组件 + 主进程 `TabManager`）重构成一个**可发布到 npm 的库**：

| 要求 | 落地方式 |
|---|---|
| 不限制宿主框架 | 标准自定义元素（Custom Elements）+ Light DOM，**不写 Vue/React 适配层** |
| UI / CSS 用 Tailwind | Tailwind v4 源码 `src/styles/tailwind.css`，构建期编译成 `dist/styles.css` |
| 极少代码即可用 | `<et-tabs>` 一个标签 + `tabs.open()` 一行 |
| 稳定无 bug | 纯函数状态树 + 严格不变量 + TDD |
| UI 可自定义 | `--et-*` CSS 变量 + `classNames` 槽位 + `renderers` |
| AI 友好 | 纯 JSON 快照 + `rev` + 语义事件 + `exec(store, command)` + `getManifest()`（JSON Schema） |
| 高性能 | 增量渲染、FLIP 动画、50+ Tab 不卡 |

## 2. 目录与文件归属（**禁止跨区修改**）

```
src/
  types.ts              # 公共契约（任何人可读；修改需同步所有层，谨慎）
  index.ts              # 公共出口：TabsStore + 元素类 + 类型
  define.ts             # 副作用入口：注册自定义元素
  core/                 # 纯逻辑，零 DOM 依赖
    index.ts  tree.ts  store.ts  dedupe.ts  emitter.ts  ids.ts
  dom/                  # Light DOM 自定义元素
    index.ts  tabs.ts  tab-bar.ts  drag.ts  anim.ts  icons.ts  html.ts
  ai/                   # AI 视图
    index.ts  manifest.ts  describe.ts  exec.ts
  electron/             # Electron 集成
    main.ts  preload.ts
  styles/
    tailwind.css        # Tailwind v4 源码（唯一样式来源）
tests/
  core/ dom/ ai/ electron/     # 与 src 同名目录一一对应
scripts/
  build-styles.mjs      # Tailwind 编译
examples/electron-vue/  # 原应用，迁移为示例（只读参考，不属于库）
```

## 3. core 层

- **零 DOM 依赖**：不得出现 `document` / `window`（`id` 生成用自己的计数器）。
- **不可变更新**：`getSnapshot()` 每次返回**新的**对象（结构共享即可），便于比较与回放；`rev` 每次变更 +1。
- **树不变量**（见 `types.ts` 注释）：无空面板、无单孩子 split、tab 全局唯一、`activeId` 合法、根至少一个面板。所有写操作结束后必须跑一遍 `normalize`。
- **id**：`t1/t2…`、`p1/p2…`、`s1/s2…`，由 `ids.ts` 的计数器生成，**禁止 `Math.random` / `Date.now`**（保证测试可复现）。
- **固定标签**：`pinned` 的标签永远排在面板最前；标题照常显示，右侧是图钉图标，hover / 聚焦时换成关闭按钮（`closable: false` 时不出现）。API / 批量关闭（`close` 默认 reason、`closeOthers`、`closeAll`）仍然跳过固定标签，用户显式关闭（`close(id, 'user')`）可以关掉它。
- **去重**：`dedupe` 默认按完整 URL（`pathname + search + hash`，去掉尾部斜杠）；可用 `DedupeOptions` 或自定义函数覆盖；`open()` 命中已有标签时**激活它**并返回其 id，事件 `tab-open` 的 `reused: true`。
- **事件**：先改状态、再发事件；`change` 最后发。所有命令在非法输入时返回 `false` / `null`，**不抛异常**（AI 调用不能被异常打断），`exec` 层负责把失败转成 `{ ok:false, error }`。
- **`detach`**：跨窗口移交用，移除标签但不发 `tab-close`。

## 4. dom 层

- **Light DOM，不使用 Shadow DOM**（宿主 Tailwind 无法穿透 Shadow DOM；Electron 多窗口下 `adoptedStyleSheets` 会抛错）。
- 元素：
  - `<et-tabs>`：根元素。属性 `layout="top|side"`、`animate`、`data-theme`；property `store` / `options`。
  - `<et-tab-bar>`：单面板的标签条（内部使用，也可在外部单独使用）。
- **结构钩子**（class 与 data 属性同时提供，方便 CSS 与 AI 读取）：

```
<div class="et-root" data-layout="top|side">
  <section class="et-pane" data-pane="p1" data-active="true">
    <et-tab-bar class="et-strip" data-pane="p1" role="tablist">
      <div class="et-tab" role="tab" data-tab="t1" aria-selected="true" data-pinned="true" tabindex="0">
        <span class="et-tab-icon">…</span>
        <span class="et-tab-title">…</span>
        <i class="et-badge" data-tone="danger">12</i>
        <button class="et-close" aria-label="关闭">…</button>
        <span class="et-progress" style="--et-progress: .62"></span>
      </div>
      <button class="et-newtab" aria-label="新建标签">…</button>
    </et-tab-bar>
    <div class="et-content" data-pane="p1" data-tab="t1">…宿主内容…</div>
  </section>
  <div class="et-gutter" data-split="s1" data-dir="row|col" role="separator"></div>
  …
</div>
```

- **内容区**：库**不接管**业务内容。`et-content` 是容器，宿主通过 `et-content` 事件 / `renderers` 或直接操作子节点来填充；库只负责显示/隐藏（`hidden` 属性）。
- **拖拽**（Pointer Events，不用 HTML5 DnD —— 跨窗口与动画更可控）：
  - 阈值 4px 才判定为拖拽（避免误伤点击）；
  - 拖到标签条 → 插入指示线 → 排序 / 合并到该面板；
  - 拖到某面板内容区的边缘命中带（`clamp(尺寸 × edgeZoneRatio, edgeThreshold, 尺寸 / 2)`）→ 半区高亮 → 左右 / 上下分屏（**递归嵌套，Tab 不丢**；源面板只剩一个标签时不给落点）；
  - 拖到**别的面板**内容区的中间 → 整块面板高亮 → 标签移进那个面板；
  - 拖拽期间盖一层 `.et-drag-shield`，内容区里的 iframe / webview 不会吞掉指针事件；
  - 拖出窗口（离开所有 `et-root` 且超过 `tearOffThreshold`）→ 发 `tear-off` 事件，宿主决定是否开新窗口；
  - `Esc` 取消拖拽并回滚。
- **无障碍**：`role="tablist"` / `role="tab"` / `aria-selected` / `aria-controls`；键盘 `←/→`（或侧栏 `↑/↓`）切换、`Ctrl/⌘+W` 关闭、`Ctrl/⌘+T` 新建、`Ctrl/⌘+1..9` 跳转；焦点可见。
- **动画**：FLIP 做重排位移、WAAPI 做入场 / 关闭折叠 / 指示线 / 落点；`prefers-reduced-motion` 或 `animate=false` 时全部降级为瞬时。**动画期间不得阻塞状态提交**（动画只做视觉，状态先提交或结束后提交都要有测试覆盖）。
- **性能**：一次 store 变更只重绘受影响的 `et-tab-bar`（按 `data-pane` 定位），不要整树重建。

## 5. 样式层

- 唯一来源 `src/styles/tailwind.css`，**Tailwind v4**：
  - `@layer theme, base, components, utilities;` + 只引 `tailwindcss/theme.css` 与 `tailwindcss/utilities.css`（**不引 preflight**，避免污染宿主）；
  - 设计 token 用 `@theme inline` 指向 `--et-*` 变量（宿主覆盖变量即可换肤）；
  - `@source` 扫描 `src/dom/**/*.ts`（类名必须**字面量**出现，动态拼接不会被生成）；
  - **禁止在包内 CSS 使用 `@apply`**（v4 逐文件独立编译，宿主构建会失败）。
- 发布双入口：`dist/styles.css`（已编译，宿主零 Tailwind 依赖）与 `src/styles/tailwind.css`（宿主已有 Tailwind v4 时用 `@source` 引入）。
- 视觉规范（沿用已确认的 Demo v3）：Zed One Light/Dark 表面色、激活标签与内容区同色并做轮廓融合、状态层 hover 8% / pressed 10%、1px 低对比分隔线、动效 120–160ms `cubic-bezier(.25,.46,.45,.94)`、WCAG AA 对比度。

## 6. ai 层

- `getManifest(): TabsManifest` —— 机器可读的命令 / 事件 / 状态 JSON Schema。
- `exec(store: TabsStoreApi, command: TabsCommand): TabsCommandResult` —— 单入口，**永不抛异常**。
- `describe(storeOrSnapshot): string` —— 给人 / 模型看的自然语言摘要（含树形结构、激活项、异常项）。
- `getState(store): TabsSnapshot` —— 等价 `store.getSnapshot()`，但保证是深冻结的纯 JSON。

## 7. electron 层

- 主进程 `createTabsWindowManager(options)`：管理窗口 ↔ 标签的映射，处理 `tear-off`（新建 `BrowserWindow` 并把标签状态带过去）、窗口关闭时回收集合。
- 预加载 `exposeTabsBridge()`：**只暴露白名单 API**，禁止直接暴露 `ipcRenderer`；`contextIsolation: true` 下所有值都是冻结副本，读取要放在 `connectedCallback` 且幂等。
- 不再使用 `nodeIntegration: true` / `contextIsolation: false`。

## 8. TDD 规则（强制）

1. **先写测试再写实现**：每个模块先提交 `tests/**` 下会失败的用例，再实现。
2. 测试必须是**确定性**的：不依赖时间、随机数、真实网络；id 由注入的计数器产生。
3. 命名：`should <行为> when <条件>`。
4. core 覆盖率目标 **≥ 90% 语句**；dom 层覆盖关键交互（拖拽命中、键盘、事件派发）。
5. 每个 bug 修复必须先补一条能复现的失败用例。
6. 交付前 `npm run typecheck && npm test && npm run build` 必须全绿。

## 9. 禁止事项

- 不引入任何前端框架运行时依赖；`dependencies` 必须为空。
- 不使用 Shadow DOM、不使用 `adoptedStyleSheets`。
- 不在库代码里出现 `Math.random()` / `Date.now()` 参与 id 或状态。
- 不修改他人负责的文件；需要改契约时先说明再改 `src/types.ts`。
- 不提交 `node_modules` / `dist`；不擅自 `git push`（由主控统一提交）。
