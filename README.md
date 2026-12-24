# electron-tabs

框架无关、AI 友好的多标签 + 分屏 UI 库。标准自定义元素（Light DOM）+ Tailwind CSS 构建产物，
可以直接用在 Electron、Vue、React、Svelte 或纯 HTML 里——**宿主框架不限，库本身零运行时依赖**。

> 包名当前为占位名 `@gws0920/electron-tabs`（npm 上的 `electron-tabs` 已被占用），发布前请确认最终包名。

## 效果预览

![拖拽排序 / 分屏 / 拖出窗口 / 布局与主题切换](docs/demo.gif)

> 完整录屏：[docs/demo.mp4](docs/demo.mp4)（约 20 秒，1440×900）；下面截图均来自 `examples/demo`（真实构建产物）。

| 顶部标签 + 窗口控制器同行 | 嵌套分屏（先左右再上下） |
|---|---|
| ![总览](docs/screenshots/01-overview.png) | ![嵌套分屏](docs/screenshots/04-nested-split.png) |
| **左侧标签（Chrome 侧栏式）** | **深色主题 + macOS 红绿灯** |
| ![左侧布局](docs/screenshots/07-side-layout.png) | ![深色 macOS](docs/screenshots/08-dark-macos.png) |

| 拖拽中的幽灵与插入指示线 | 拖出窗口 → 新窗口 | 50+ 标签 |
|---|---|---|
| ![拖拽排序](docs/screenshots/02-drag-reorder.png) | ![拖出窗口](docs/screenshots/06-tear-off.png) | ![大量标签](docs/screenshots/09-many-tabs.png) |

其余截图见 [docs/screenshots/](docs/screenshots/)。

## 特性

| 能力 | 说明 |
|---|---|
| 拖拽排序 | 标签条内拖动，插入指示线 + FLIP 动画 |
| 拖出成新窗口 | 指针离开所有面板且超过阈值 → `tear-off` 事件，Electron 侧由主进程开新窗口 |
| 拖入自动分屏 | 拖到内容区边缘（默认 28px 命中区）→ 自动左右 / 上下分屏，支持无限嵌套 |
| 标签状态 | 标题、图标、loading 转圈、进度条、红点 / 数字提醒、固定（pinned）、closable |
| 两种布局 | 顶部（可与系统「关闭 / 最小化」同一行）/ 左侧（Chrome 侧栏式） |
| 已打开则复用 | `store.goto(url)`：URL 已在任一面板打开 → 直接切换过去，不新建 |
| 完全可定制 | `--et-*` CSS 变量（颜色 / 字体 / 圆角 / 尺寸 / 动效）、`classNames` 追加、`renderers` 重绘 |
| AI Native | 纯 JSON 快照 + 单调 `rev` + 语义化事件 + `exec(store, command)` 单入口 + `getManifest()` JSON Schema |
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

完整可运行示例见 [`examples/demo/index.html`](examples/demo/index.html)（先 `npm run build`，再用任意静态服务器打开）。

## 两种 CSS 接入方式

| 方式 | 做法 | 适用 |
|---|---|---|
| A · 预编译 | `import '@gws0920/electron-tabs/styles.css'`（约 13 KB，gzip 约 3.7 KB） | 宿主没用 Tailwind |
| B · 源码 | 在宿主 Tailwind v4 入口里 `@import "@gws0920/electron-tabs/tailwind.css";` | 宿主已在用 Tailwind v4，可共享主题 |

两种方式都**不含 preflight**、不写 `@apply`、不占用 `--font-sans` 等 Tailwind 默认命名空间，不会污染宿主。详见 [docs/THEMING.md](docs/THEMING.md)。

## 状态与命令

`TabsStore` 是唯一状态源，所有变更都走它；DOM 只是它的渲染。

```ts
const store = new TabsStore({
  layout: 'top',                       // 'top' | 'side'
  tabs: [{ title: '首页', url: '/home', pinned: true }],
  dedupe: { ignoreHash: true },        // 或 false 关闭 / 或 (url, tab) => key | null
  maxTabsPerPane: 20,                  // 超出丢弃最旧的非固定标签
})
```

| 分类 | API |
|---|---|
| 读 | `getSnapshot()` `getTab(id)` `getPane(id)` `findTabByUrl(url)` `locate(id)` `toJSON()` |
| 订阅 | `subscribe(fn)` `on(type, fn)` `off(type, fn)` |
| 标签 | `open(input)` `close(id, reason?)` `closeOthers(id)` `closeAll(paneId?)` `activate(id)` `update(id, patch)` `goto(url, input?)` |
| 布局 | `move({tabId, paneId?, index?})` `split({paneId, edge, tabId, ratio?})` `closePane(id)` `setRatio(splitId, ratio)` `setLayout(layout)` |
| 跨窗口 | `requestTearOff(id, x, y)` `detach(id)` `restore(snapshot)` |

所有写操作**永不抛异常**：非法输入返回 `false` / `null` / `''`，状态保持不变，`rev` 不递增。

### 分屏模型

递归二叉树：`pane = { type:'pane', id, tabs, activeId }`，`split = { type:'split', id, dir:'row'|'col', ratio, a, b }`。
每次写入后都会跑一遍 `normalizeTree`，保证不变量：

- 标签 id 全局唯一，`pane.activeId` 合法；
- 不存在空面板（关掉最后一个标签，面板自动回收）；
- 不存在只有一个孩子的 split（自动折叠）；
- 根节点至少一个面板。

因此 `split()` 必须给出要移到新面板的 `tabId`，且源面板不能只剩一个标签——否则返回 `null`。

### 事件

| 事件 | 载荷 |
|---|---|
| `change` | `{ snapshot, reason }` |
| `tab-open` / `tab-close` / `tab-activate` / `tab-update` / `tab-move` | 见 `src/types.ts` |
| `pane-split` / `pane-remove` / `pane-resize` / `pane-activate` | 分屏生命周期 |
| `layout-change` | `{ layout, prev }` |
| `tear-off` | `{ tabId, tab, x, y }` —— 请求宿主开新窗口，库不改状态 |

DOM 侧另有 `et-content`（`{ paneId, tabId, container }`）与 `tab-new`（`{ paneId }`）。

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
- **类名**：`classNames` 是**追加**语义，不是替换——库的结构钩子（`.et-*`）负责分隔线、焦点环、spinner、进度条、命中区，整体替换会让这些能力失效；要彻底换皮请改变量或用 `renderers`。
- **主题**：`document.documentElement.dataset.theme = 'dark'`（或给 `<et-tabs>` 加 `data-theme`）。
- **布局**：`store.setLayout('side')`，或直接给元素加 `layout="side"`。
- **与系统窗口控制器同一行**：把控制器那一段让出来即可——macOS 设 `--et-strip-inset-left`（配合 `trafficLightPosition`），Windows 设 `--et-strip-inset-right`（配合 `titleBarOverlay`）。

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

安全性：payload 先结构校验、再 JSON 净化（丢弃函数 / getter / 循环引用）、最后深冻结；非法输入返回 `{ ok:false, error }`，不抛异常。不需要 `nodeIntegration: true` 或 `contextIsolation: false`。

## AI 接入

```ts
import { getManifest, exec, describe, getState, createEventLog } from '@gws0920/electron-tabs/ai'

getManifest()                                   // 命令 / 事件 / 状态的 JSON Schema
exec(store, { type: 'open', url: '/docs' })     // 单入口，永不抛异常，返回 { ok, data?, error?, rev }
describe(store)                                 // 给模型看的确定性自然语言摘要
getState(store)                                 // 深冻结的纯 JSON 快照
const log = createEventLog(store, { limit: 50 }) // { entries, dispose() }
```

- 状态是纯 JSON：id 确定可读（`t1` / `p1` / `s1`，不依赖随机数），`rev` 单调递增，失败操作不递增。
- 19 条命令覆盖 open / close / activate / update / set-title / set-loading / set-progress / set-badge / set-pinned / move / split / close-pane / resize / set-layout / goto / tear-off / get-state 等。
- 完整说明与工具注册示例见 [docs/AI.md](docs/AI.md)。

## 快捷键

`Ctrl/⌘ + T` 新建（发 `tab-new`）、`Ctrl/⌘ + W` 关闭当前、`Ctrl/⌘ + 1..9` 切到第 N 个、标签条内方向键漫游焦点、分隔条聚焦后方向键调比例、`Esc` 取消拖拽。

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
examples/demo 库接入示例（使用 dist 构建产物）
examples/electron-vue  重构前的原始 Demo 应用（保留备查）
docs/         ARCHITECTURE / THEMING / AI + screenshots/、demo.gif、demo.mp4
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
- **去重键**：默认按完整 URL（含 query / hash）去重；需要「同一页面不同参数算同一个」时传 `dedupe: { ignoreQuery: true, ignoreHash: true }`。

## License

MIT
