# AGENTS.md · 给接手本仓库的 AI / 工程师

框架无关的**多标签 + 分屏 UI 库**：标准自定义元素（Light DOM）+ Tailwind v4 构建产物，
宿主框架不限（Electron / Vue / React / Svelte / 纯 HTML），**库本身零运行时依赖**。

一句话状态模型：`TabsStore` 是唯一状态源，所有变更都走命令，DOM 只是它的渲染；
状态是纯 JSON 快照（`rev` 单调递增、id 确定可读），因此可回放、可测试、可被 AI 读写。

## 技术栈

| 项 | 事实 |
|---|---|
| 语言 | TypeScript 5.7（`strict` + `noUnusedLocals` + `noUnusedParameters`，target/lib ES2022） |
| 打包 | tsup（esm + cjs + d.ts，target es2022，`external: ['electron']`） |
| 样式 | Tailwind v4 **CSS-first**：`src/styles/tailwind.css` → `scripts/build-styles.mjs`（`@tailwindcss/cli`）→ `dist/styles.css` |
| 测试 | vitest + jsdom（`tests/**/*.test.ts`，`tests/setup.ts` 补 jsdom 缺失能力） |
| 冒烟 | Playwright Chromium 跑 `examples/demo`（`scripts/smoke.mjs`） |
| 运行时 | Node ≥ 20（Tailwind v4 原生扫描器 `@tailwindcss/oxide` 的硬要求） |
| 依赖 | `dependencies` **必须为空**；只有 devDependencies |

## 关键设计决策（改动前先理解这些，否则容易改坏）

1. **Light DOM，不用 Shadow DOM / `adoptedStyleSheets`**：宿主 Tailwind 穿不过 Shadow DOM；
   Electron 多窗口下 `adoptedStyleSheets` 会抛错。代价是样式必须靠 `--et-*` 变量 + `classNames` 追加 + `renderers` 定制。
2. **零框架依赖、零运行时依赖**：不写 Vue/React 适配层，只提供自定义元素 + store。
3. **确定性 id**：`t1` / `p1` / `s1` 由 `src/core/ids.ts` 的注入式计数器产生，**禁用 `Math.random` / `Date.now`**
   参与 id 或状态 → 同一串命令在任何机器、任何时刻得到同一份快照（可复现、可回放、AI 可引用）。
4. **纯 JSON 状态**：`TabsSnapshot` 可直接 `JSON.stringify`；`getSnapshot()` 每次返回**深拷贝**，
   外部改不动内部状态；`getState(store)` 再递归 `Object.freeze`。
5. **写操作永不抛异常**：core 层非法输入返回 `false` / `null` / `''` / `[]`，状态不变、`rev` 不递增；
   `src/ai/exec.ts` 把失败翻译成 `{ ok: false, error, rev }`（error 是可直接给模型看的中文短句）。
6. **Tailwind v4 CSS-first 且不含 preflight**：只 `@import` `theme.css` + `utilities.css`（都带 `source(none)`），
   **禁 `@apply` / `@reference`**，token 用 `@theme inline` 指向 `--et-*` 变量，不占用 `--font-sans` 等默认命名空间。
7. **单一类型来源**：`src/types.ts` 是唯一契约，core / dom / ai / electron 四层只依赖它，不跨层引用内部实现。
   core 与 ai 层**零 DOM 依赖**（不出现 `document` / `window`，可在主进程 / Node / Worker 里跑）。
8. **固定事件顺序**：每个写操作走同一条流水线
   「校验 → 改状态 → `normalizeTree` → `rev + 1` → 语义事件 → `pane-remove` → `pane-activate` → `change`」，
   `change` 永远是最后一个且一定带最新快照；单个监听器抛错被 `Emitter` 隔离，不影响其它监听器与状态提交。
9. **树不变量**（每次写入后由 `normalizeTree` 保证）：标签 id 全局唯一且只出现在一个面板；
   `pane.activeId` 合法；除最后一个面板外没有空面板；不存在只有一个孩子的 split；固定标签排在面板最前。

## 目录结构（以仓库实际文件为准）

```
src/
  types.ts            公共契约（唯一类型来源）
  index.ts            公共出口：TabsStore + 元素类 + AI 视图 + 类型
  define.ts           副作用入口：注册 <et-tabs> / <et-tab-bar>（幂等）
  core/               纯逻辑，零 DOM
    index.ts  ids.ts  emitter.ts  dedupe.ts  tree.ts  store.ts
  dom/                Light DOM 自定义元素
    tabs.ts           <et-tabs>：面板树 / 分隔条 / 内容区 / 快捷键（B 组）
    tab-bar.ts        <et-tab-bar>：单面板标签条（A 组）
    drag.ts           指针拖拽控制器：排序 / 分屏 / 拖出窗口（B 组）
    anim.ts  icons.ts  html.ts   动画 / 图标 / DOM 工具（A 组）
    INTERNAL.md       dom 层内部契约（A/B 组文件归属 + 事件表）
    NEEDS.md          dom → 样式层需求清单（历史记录）
  ai/                 AI 视图，零 DOM
    index.ts  manifest.ts  exec.ts  describe.ts
  electron/
    main.ts           createTabsWindowManager（窗口 ↔ 标签、tear-off）
    preload.ts        exposeTabsBridge（白名单 + 冻结副本）
  styles/
    tailwind.css      Tailwind v4 源文件（唯一样式来源）
tests/                与 src 同名目录一一对应：core/ dom/ ai/ electron/ styles/
scripts/
  build-styles.mjs    Tailwind CLI 编译
  smoke.mjs           真实 Chromium 冒烟
examples/electron/    最小 Electron 应用（引用 dist；含 verify.mjs 验收 / record-demo.mjs 录屏）
examples/demo/        纯网页接入示例（用 dist 构建产物）
examples/electron-vue/ 重构前的原始应用（只读参考，不属于库）
docs/                 ARCHITECTURE.md / THEMING.md / AI.md / AI-USAGE.md / API.md（完整 API 参考）
AGENTS.md             本文件
llms.txt              给外部 AI 的文档索引
```

> 文档已与代码对齐（`docs/ARCHITECTURE.md` 的内容区事件名与 `exec` / `describe` / `getState` 签名已修正）。
> 仍有疑问时**以 `src/types.ts` 与 `src/ai/*.ts` 的实际签名为准**。

## 改哪类需求该动哪个文件

| 需求 | 动这些文件 | 同步 / 验证 |
|---|---|---|
| 新增或修改 store 命令语义 | `src/core/store.ts`、`src/types.ts`（`TabsStoreApi` / `TabsCommand`） | `tests/core/store-*.test.ts`；非法输入必须返回 `false` / `null` / `''` / `[]` |
| 树不变量、纯函数工具 | `src/core/tree.ts` | 不修改入参；`tests/core/tree.test.ts` |
| 去重规则 | `src/core/dedupe.ts`、`src/types.ts`（`DedupeFn` / `DedupeOptions`） | `tests/core/dedupe.test.ts`、`store-dedupe.test.ts` |
| id 规则 / 前缀 | `src/core/ids.ts`、`TabsStoreOptions.idPrefix` | 禁随机；`tests/core/ids.test.ts` |
| 事件总线行为 | `src/core/emitter.ts` | 监听器错误隔离；`tests/core/emitter.test.ts` |
| AI 命令、参数 schema、校验 | `src/ai/manifest.ts`、`src/ai/exec.ts`、`src/types.ts` | `tests/ai/manifest.test.ts`（自动锁对齐）、`tests/ai/exec.test.ts`、`docs/AI.md` §3.1 |
| 自然语言摘要 | `src/ai/describe.ts` | 必须确定性；`tests/ai/describe.test.ts` |
| 事件日志 | `src/ai/exec.ts`（`createEventLog` / `summarize`） | `tests/ai/state.test.ts`（`getState` + `createEventLog` 都在这里） |
| 标签条 UI（单个面板） | `src/dom/tab-bar.ts`（**A 组**） | 类名必须字面量；`tests/dom/tab-bar.test.ts`；更新 `src/dom/INTERNAL.md` |
| 面板树 / 分隔条 / 快捷键 / 内容区 | `src/dom/tabs.ts`（**B 组**） | `tests/dom/tabs.test.ts` |
| 拖拽（排序 / 分屏 / 拖出） | `src/dom/drag.ts`（**B 组**） | `tests/dom/drag.test.ts`；状态提交与动画解耦 |
| 图标 / HTML 工具 / 动画 | `src/dom/icons.ts`、`html.ts`、`anim.ts`（**A 组**） | 对应 `tests/dom/*.test.ts` |
| 样式、主题变量、结构钩子 | `src/styles/tailwind.css`、`docs/THEMING.md` | `tests/styles/tailwind-css.test.ts`（会断言文档记录了每个变量） |
| Electron 主进程 / 桥接 | `src/electron/main.ts`、`preload.ts` | 白名单 + 结构校验 + 深冻结；`tests/electron/*` |
| 公共出口 / 新增子路径 | `src/index.ts`、`src/define.ts`、`tsup.config.ts` 的 entry、`package.json` 的 `exports` + `files` | 改完跑 `npm run build` 确认产物与 exports 对得上 |
| 构建 / 冒烟 | `tsup.config.ts`、`scripts/build-styles.mjs`、`scripts/smoke.mjs` | `tests/styles/build-script.test.ts` |

## 常用命令与验证要求

```bash
npm run build        # tsup（esm + cjs + d.ts）+ Tailwind CLI → dist/
npm run build:js     # 只跑 tsup
npm run build:css    # 只跑 Tailwind CLI（node scripts/build-styles.mjs）
npm run dev          # tsup --watch
npm test             # vitest run（jsdom）
npm run test:watch   # vitest 监听
npm run typecheck    # tsc --noEmit
npm run smoke        # 真实 Chromium 跑 examples/demo（需先 npm run build）
npx vitest run --coverage   # 覆盖率（v8 provider；include src/**/*.ts，exclude types.ts 与各 index.ts）
```

**验证要求（`docs/ARCHITECTURE.md` §8，强制）**

1. **TDD**：先在 `tests/**` 写会失败的用例，再写实现。
2. 测试必须**确定性**：不依赖时间、随机数、真实网络；id 由计数器产生。
3. 命名 `should <行为> when <条件>`。
4. **core 语句覆盖率 ≥ 90%**；dom 层覆盖关键交互（拖拽命中、键盘、事件派发）。
5. 每个 bug 修复先补一条能复现的失败用例。
6. 交付前 `npm run typecheck && npm test && npm run build` 必须全绿；改了 DOM 行为再跑一次 `npm run smoke`。
7. 改了命令 / 事件 / CSS 变量，必须同步文档：`docs/AI.md`、`docs/THEMING.md`、`docs/ARCHITECTURE.md`、README 的命令条数。

## 常见任务配方

### 1) 新增一个 store 事件

1. `src/types.ts`：在 `TabsEventMap` 里加一行 `'<name>': { ... }`。
   ⚠️ `tests/ai/manifest.test.ts` 用正则从源码解析 `TabsEventMap`（匹配 `key: {` 或 `'key': {` 开头的行），
   写成 `foo: SomePayload`（引用别名）会**识别不到**，测试直接失败。
2. `src/ai/manifest.ts`：`EVENT_TYPES` 加一项，并在 `EVENT_SPECS` 补一条 `{ type, description, payload }`。
   ⚠️ `satisfies readonly TabsEventType[]` 只拦「写了非法 / 多余的名字」；**漏写**由 `tests/ai/manifest.test.ts`
   锁住（它从 `src/types.ts` 解析真值做数组比对，并有 `Same<TabsEventType, …>` 编译期断言，`npm run typecheck` 会失败）。
3. `src/ai/exec.ts`：`summarize()` 里加 `case`（否则落到 `default`，摘要会变成「状态变更（原因 …）」，对非 `change` 事件是错的）；
   `createEventLog` 订阅的是 `EVENT_TYPES`，加进清单后自动记录。
4. `src/core/store.ts`：在对应命令的 `commit(reason, prevActivePaneId, [() => this.emitter.emit(...)])`
   **延迟闭包**里发（状态已落定，可按 id 重新定位）；语义事件必须在 `change` 之前。
5. 测试：`tests/core/store-events.test.ts`（顺序 + 载荷）、`tests/ai/manifest.test.ts`（自动锁对齐）、
   `tests/ai/exec.test.ts` / `state.test.ts`（事件日志摘要）。

### 2) 新增一条 AI 命令

1. `src/types.ts`：`TabsCommand` 联合里加一行 `| { type: 'x'; ... }`。
   ⚠️ **必须整条写在一行**（`tests/ai/manifest.test.ts` 用 `/^\s*\|\s*\{(.*)\}\s*$/` 逐行解析），
   字段用 `;` 分隔，字段类型里不能出现 `;`。
2. `src/ai/manifest.ts`：`COMMAND_TYPES` 加一项 + `COMMAND_SPECS` 加一条
   （`COMMAND_SPECS` 的 `satisfies Record<TabsCommand['type'], CommandSpec>` 漏写会直接 tsc 报错；
   `COMMAND_TYPES` 的 `satisfies` 只拦非法 / 多余名字，漏写由 `tests/ai/manifest.test.ts` 锁住；
   字段名集合必须与联合成员**完全一致**，含 `type`；`required` 必须覆盖联合里所有非可选字段）。
3. `src/ai/exec.ts`：`run()` 的 switch 加 `case`（有 `default: return fail('未知命令 …')`，TS **不会**强制穷尽，
   漏写只在运行时变成「未知命令」）；用 `pick()` 白名单取字段再交给 core；失败 `return fail('给模型看的短句')`。
4. 底层能力不存在时，先在 `src/core/store.ts` + `src/types.ts` 的 `TabsStoreApi` 加方法（非法输入返回 `false` / `null` / `''`）。
5. 测试：`tests/ai/exec.test.ts`（成功 `data` 形状 + 每类校验错误）、`tests/ai/manifest.test.ts`（自动）、`tests/core/*`；
   文档同步 `docs/AI.md` §3.1 表格与 README 的命令条数（当前 19 条）。

### 3) 新增一个 CSS 变量

1. `src/styles/tailwind.css`：在 `:root, [data-theme="light"]` 块声明 `--et-xxx: 值`；
   属于「表面 / 线 / 字 / 强调色」这类浅深两套都要的，还要在 `[data-theme="dark"]` 补一份；
   需要新工具类时在 `@theme inline` 里加 `--color-* / --radius-* / --spacing-*: var(--et-xxx, 兜底)`
   （必须 `inline`；必须指向 `--et-*`；不能占用 `--font-sans` / `--font-mono` / `--font-serif`）。
2. `docs/THEMING.md`：**必须**记录每一个在浅色块声明的 `--et-*`
   （`tests/styles/tailwind-css.test.ts` 会逐个断言文档里出现）。
3. `tests/styles/tailwind-css.test.ts`：要把它变成「必需」就加进 `THEME_VARS_BOTH` / `LIGHT_ONLY_VARS`（或 `TOKENS`）。
4. 坑：components 层不能引用未在 `:root` / `[data-theme="dark"]` 声明的 `--et-*`（`--et-progress` 例外，由 dom 行内写入）；
   base 层必须**恰好 3 条规则**（测试断言 `parseRules(baseBlock).length === 3`）；
   不许 `@apply` / `@reference` / preflight；**注释里不能写 `xxx-[...]` 形式的类名**，也不能出现会提前结束注释的 `*/`
   （`@source` 的 glob 会被吞掉）；类名必须以**字面量**出现在 `src/dom/**/*.ts` 或 `dist/**/*.js`。

### 4) 新增一个 DOM 事件

1. 派发方 `src/dom/tab-bar.ts`（A 组）：用私有 `emit(type, detail)`（`CustomEvent`，`bubbles: true, composed: true`），
   kebab-case `et-*` 命名。
2. 消费方 `src/dom/tabs.ts`（B 组）：`connectedCallback` 里 `addEventListener`、`disconnectedCallback` 里
   `removeEventListener`（成对，且用**同一个函数引用**）；要转给宿主时
   `dispatchEvent(new CustomEvent('tab-new' | 'et-content', { detail, bubbles: true, composed: true }))`。
3. `src/dom/INTERNAL.md`：更新事件表。**A 组不得改 B 组文件，B 组不得改 A 组文件**，只通过 INTERNAL.md 的接口调用。
4. 测试：`tests/dom/tab-bar.test.ts`（派发）、`tests/dom/tabs.test.ts`（映射到 store / 对外事件）；
   jsdom 缺的 PointerEvent / WAAPI / ResizeObserver / matchMedia 由 `tests/setup.ts` 兜底。
5. 坑：标签条**不直接调用** `store.activate/close/open`，统一交给 `<et-tabs>`；`et-tab-new` 只发事件，
   新标签的 url / title 由宿主决定。

## 禁止事项

- 不引入任何前端框架运行时依赖；`dependencies` 必须为空。
- 不使用 Shadow DOM、不使用 `adoptedStyleSheets`。
- 库代码里不用 `Math.random()` / `Date.now()` 参与 id 或状态。
- core / ai 层不出现 `document` / `window`。
- 不跨层引用内部实现；改契约先改 `src/types.ts` 再同步各层。
- 不跨组改 dom 文件（`src/dom/INTERNAL.md` 的 A / B 组归属）。
- 不在包内 CSS 用 `@apply` / `@reference`，不引 preflight，不动态拼接类名。
- 不提交 `node_modules` / `dist` / `coverage`（`.gitignore` 已忽略）；**不擅自 `git push`**（由主控统一提交）。
- `node_modules` 已就绪时不要跑 `npm ci`（会先删掉再装）。

## 易踩的坑（均以代码为准）

- **`split()` 必须带 `tabId`**，且该标签所在面板必须**还有别的标签**；否则返回 `null`
  （空面板会被不变量剪掉）。`exec` 会给出可读 error。
- **固定标签只挡 API / 批量关闭**：`isTabClosable` = `closable !== false && pinned !== true`（`close` 默认 reason、
  `closeOthers`、`closeAll`、`canClose` 用它）；用户显式关闭用 `isTabUserClosable` = `closable !== false`
  （dom 层的 × / Delete / Ctrl+W 走 `close(id, 'user')`，固定标签也能关）。固定标签永远排在面板最前，
  `open` / `move` 的 `index` 会被夹到固定区边界。
- **幂等即 `rev` 不变**：`update()` 无实际变化、`move()` 同面板同位置、`setRatio()` 同值、`setLayout()` 同值、
  `activate()` 已激活且已聚焦，都返回 `true` 但**不提交、不发事件、不递增 `rev`**；构造期的初始 `tabs` 也不算变更（`rev` 归零）。
- `getSnapshot()` 每次深拷贝，`getState()` 再深冻结 —— 不要缓存后依赖引用相等。
- `restore()` 整份替换：**只发 `change`**（`silent`），不发语义事件；树深度上限 64；
  `tabs` 记录里 key 与 `tab.id` 不一致的条目会被丢弃。
- `open()` / `goto()` 命中去重时**不新建**：激活已有标签并返回其 id，`tab-open` 的 `reused: true`；
  没有 url 的标签永不参与去重；命中去重不会白白消耗一个新 id。
- `maxTabsPerPane` 超限时丢弃最旧的非固定标签（刚 `open` 的那个不丢），并补发 `tab-close`。
- `tear-off` / `requestTearOff()` **只发事件、不改状态**，由宿主（Electron 主进程 / 浏览器弹窗）决定怎么处理。
- DOM：宿主**必须给 `<et-tabs>` 一个尺寸**（`height: 100%` / `flex: 1` / 固定高度），`.et-root` 会自动铺满；
  `et-content` 只在内容容器**新建**时派发一次（之后只切 `hidden`），所以**先挂监听再挂 `store`**；
  库不接管业务内容；位置正确的 DOM 节点完全不动（内容区里的 iframe 不会重载）。
- `exec` 严格字段（`additionalProperties: false`）：模型幻觉参数会立刻变成一条可读 `error`，而不是被静默忽略。
- 拖拽命中是**比例命中带**（`clamp(尺寸 × edgeZoneRatio, edgeThreshold, 尺寸 / 2)`），不是固定 28px；
  拖到**别的面板**内容区中间 = `store.move`（`data-edge="center"`），拖到本面板中间 = 无动作；
  源面板只剩一个标签时分屏不可行，**不给**落点高亮。拖拽期间 `body` 上有 `.et-drag-shield`
  挡着内容区（iframe / webview 会吞掉指针事件）——改拖拽时别把护盾删了。
