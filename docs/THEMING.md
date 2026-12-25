# electron-tabs · 主题与样式接入

> 唯一样式来源：`src/styles/tailwind.css`（Tailwind v4 CSS-first）。
> 构建产物：`dist/styles.css`（由 `npm run build:css` 生成，已压缩，`dist/` 被 gitignore）。
> 结构钩子与 DOM 约定见 `src/dom/INTERNAL.md`；整体规范见 `docs/ARCHITECTURE.md` §5 / §9。

---

## 1. 两种接入方式

| | 方式 A：直接用编译产物 | 方式 B：宿主自己也有 Tailwind v4 |
|---|---|---|
| 引入 | `import '@gws0920/electron-tabs/styles.css'` | 在宿主 CSS 入口里 `@import` 库的 `tailwind.css` |
| 宿主需要 Tailwind | 不需要 | 需要（v4） |
| 产物 | 一份独立 CSS（约 13.5 KB / gzip 3.7 KB） | 合并进宿主自己的 CSS 产物 |
| 库内工具类 | 已编译好 | 由宿主编译器根据库的 `@source` 生成 |
| 宿主设计系统冲突 | 无（库不引 preflight、不覆盖 Tailwind 默认命名空间） | 极低（见下方「命名空间」） |
| 已知影响 | 会带上库的三条全局 base 规则（见 §7） | 宿主自己的 preflight 仍然生效 |

### 方式 A

```ts
import '@gws0920/electron-tabs/styles.css'
import '@gws0920/electron-tabs/define'
```

零 Tailwind 依赖，`dist/styles.css` 已经把库用到的工具类编译进去了。

### 方式 B

宿主 CSS 入口（宿主已经 `@import "tailwindcss"`）：

```css
@import "tailwindcss";
@import "@gws0920/electron-tabs/tailwind.css";   /* 或相对路径 node_modules/@gws0920/electron-tabs/src/styles/tailwind.css */
```

库的 `tailwind.css` 自带两条 `@source`：

```css
@source "../dom/**/*.ts";        /* 库内 DOM 源码（仓库内构建时用） */
@source "../../dist/**/*.js";   /* 已构建产物（发布包安装后用） */
```

`@source` 路径**相对 `tailwind.css` 自身**解析，所以在宿主里 import 时依然指向库自己的目录。
已实测（tailwindcss v4.3.5）：

- 宿主 import 库的 `tailwind.css` 后，库的两条 `@source` 生效，`h-strip` / `rounded-t-tab` /
  `text-tab` / `font-et-ui` / `bg-separator` / `aria-selected:*` / `group-aria-selected:*` /
  `aria-pressed:*` 都能生成；
- 库的两条 `@import` 带 `source(none)`，**只关闭库自己的自动源探测**，宿主 `@import "tailwindcss"`
  的自动扫描不受影响（宿主的 `bg-red-500` 仍能生成）；
- 库的 token 命名避开了 Tailwind 默认命名空间（用 `--font-et-ui` / `--font-et-mono`，不用
  `--font-sans` / `--font-mono`），不会覆盖宿主的设计系统。

> **注意（打包）**：`package.json` 的 `files` 白名单里有 `src/styles/tailwind.css` 但**没有** `src/dom`。
> 所以发布包安装后 `../dom/**/*.ts` 扫不到任何文件 —— 方式 B 靠 `../../dist/**/*.js` 这一条兜底。
> 如果将来要改成发布 `src/dom`，两条 `@source` 可以同时保留（目录不存在不会报错）。

### ⚠️ 动态拼接的类名不会被生成

Tailwind v4 是**纯文本扫描**，不解析 JS 语义。只有**完整字面量**出现在被 `@source` 扫描的文件里
的类名才会生成工具类。实测：

```ts
const TAB = 'h-strip rounded-t-tab aria-selected:bg-content'   // ✅ 全部生成
const tone = 'sunken'
'bg-' + tone          // ❌ 不生成 .bg-sunken
`text-${tone}`        // ❌ 不生成 .text-sunken
`bg-${tone}/50`       // ❌ 不生成 .bg-sunken/50
```

**规避办法**（dom 层必须遵守）：

1. 状态用**变体**而不是拼接：`aria-selected:bg-content`、`group-aria-selected:opacity-100`、
   `group-hover:opacity-100`、`aria-pressed:bg-raised`、`data-[pinned=true]:...`；
2. 必须动态选类名时，用**完整类名的映射表**，让每个候选都以字面量出现：

```ts
const TONE_BG = { danger: 'bg-danger', accent: 'bg-accent', warning: 'bg-warning', success: 'bg-success' } as const
const cls = TONE_BG[tab.badge.tone ?? 'danger']   // ✅ 四个字面量都在源码里
```

3. 绝不要写 `bg-${x}` / `text-${x}` / `` `${base}-${size}` `` 这类拼接。

### ⚠️ 另一条扫描相关的坑

`tailwind.css` **自身**也会被 Tailwind 当作一个 `@source` 扫描。实测：在 CSS 注释里写形如
`animate-[et-pop_160ms_var(--ease-et)]` 的类名，会让被引用的主题变量被额外输出到 `@layer theme`
（不会产生多余的工具类规则，但产物会变）。所以**不要在 `tailwind.css` 的注释里写任意值形式的类名**。

---

## 2. 全部 `--et-*` 变量

浅色值写在 `:root, [data-theme="light"]`，深色值写在 `[data-theme="dark"]`。
两条选择器特异性相同（0,1,0），靠源码顺序决定胜负，所以：

- `<html data-theme="dark">` → 全局深色；
- 深色页面里的 `<et-tabs data-theme="light">` → 这一个标签条强制浅色（反之亦然）；
- 不写 `data-theme` → 浅色。

### 表面

| 变量 | 浅色 | 深色 | 作用 |
|---|---|---|---|
| `--et-chrome` | `#E4E5E8` | `#343944` | 窗口外框 / 标题栏底色 |
| `--et-strip` | `#EBEBEC` | `#2F343E` | 标签条底色（`bg-strip`） |
| `--et-content` | `#FAFAFA` | `#282C33` | 内容区底色；激活标签与之同色（`bg-content`） |
| `--et-raised` | `#FFFFFF` | `#31363F` | 浮起层：幽灵、卡片（`bg-raised`） |
| `--et-sunken` | `#F1F2F4` | `#23272F` | 下沉层：字母头像底色（`bg-sunken`，见 `src/dom/icons.ts`）；也可供宿主复用 |
| `--et-desktop` | `#DDE1E9` | `#121418` | 舞台 / 窗口外背景（`bg-desktop`） |

### 线

| 变量 | 浅色 | 深色 | 作用 |
|---|---|---|---|
| `--et-border` | `#C9C9CA` | `#464B57` | 常规描边（`border-line`） |
| `--et-border-subtle` | `#DFDFE0` | `#363C46` | 弱描边、分隔条细线（`border-line-subtle`） |
| `--et-separator` | `rgba(36,37,41,.14)` | `rgba(220,224,229,.13)` | 相邻标签之间的 1px 低对比分隔线（`bg-separator`） |

### 字

| 变量 | 浅色 | 深色 | 作用 |
|---|---|---|---|
| `--et-text` | `#242529` | `#DCE0E5` | 主文字（`text-ink`） |
| `--et-text-2` | `#58585A` | `#A9AFBC` | 次要文字（`text-ink-2`） |
| `--et-text-3` | `#5F6167` | `#949BA8` | 三级文字 / 图标 / 空面板占位（`text-ink-3`） |

### 强调与语义色

| 变量 | 浅色 | 深色 | 作用 |
|---|---|---|---|
| `--et-accent` | `#4A63D8` | `#74ADE8` | 强调色：激活描边、进度条、插入指示线、落点高亮（`bg-accent`） |
| `--et-accent-ink` | `#FFFFFF` | `#0B0C0E` | 强调色上的文字（`text-accent-ink`） |
| `--et-focus` | `#7D82E8` | `#47679E` | 焦点环、分隔条 hover（`bg-focus`） |
| `--et-danger` | `#D13438` | `#E5484D` | 徽标默认色、危险操作（`bg-danger`） |
| `--et-danger-ink` | `#FFFFFF` | `#0B0C0E` | 危险色上的文字（徽标默认前景，AA 对比度） |
| `--et-warning` | `#9A6200` | `#E3B341` | 徽标 `data-tone="warning"`（`bg-warning`） |
| `--et-warning-ink` | `#FFFFFF` | `#0B0C0E` | 警告色上的文字 |
| `--et-success` | `#1F7A45` | `#56C271` | 徽标 `data-tone="success"`（`bg-success`） |
| `--et-success-ink` | `#FFFFFF` | `#0B0C0E` | 成功色上的文字 |

### 阴影

| 变量 | 浅色 | 深色 | 作用 |
|---|---|---|---|
| `--et-shadow-ambient` | `rgba(15,23,42,.10)` | `rgba(0,0,0,.32)` | 弥散环境阴影（幽灵、激活标签） |
| `--et-shadow-key` | `rgba(15,23,42,.16)` | `rgba(0,0,0,.48)` | 关键阴影（幽灵、浮起层） |

### 尺寸

| 变量 | 默认 | 作用 |
|---|---|---|
| `--et-strip-height` | `34px` | 标签高度；映射为 token `--spacing-strip`（工具类 `h-strip`） |
| `--et-strip-padding` | `6px` | 标签条上下内边距（顶部布局） |
| `--et-radius` | `8px` | 圆角；映射为 token `--radius-tab`（`rounded-tab` / `rounded-t-tab`） |
| `--et-tab-min` | `56px` | 标签最小宽 |
| `--et-tab-max` | `264px` | 标签最大宽 |
| `--et-sidebar-width` | `208px` | **已声明但库内暂无规则引用**（留给宿主用）；侧栏标签条宽度实际由 `--et-tab-min` / `--et-tab-max` 决定 |
| `--et-gutter-size` | `6px` | 分屏分隔条的命中区宽度（`.et-gutter`）；dom 层按它的一半扣减分屏比例 |

### 层级

| 变量 | 默认 | 作用 |
|---|---|---|
| `--et-z-ghost` | `50` | 拖拽幽灵 `.et-ghost` 的 `z-index`（挂在 `body` 上） |
| `--et-z-drop-zone` | `40` | 分屏落点高亮 `.et-drop-zone` 的 `z-index` |
| `--et-z-shield` | `30` | 拖拽护盾 `.et-drag-shield` 的 `z-index`（拖拽期间盖住整个窗口，挡住内容区里的 iframe / webview） |

### 字体

| 变量 | 默认 | 作用 |
|---|---|---|
| `--et-font-size` | `12px` | 标签字号；映射为 token `--text-tab`（工具类 `text-tab`，行高 1.35） |
| `--et-font` | `system-ui, -apple-system, "Segoe UI Variable Text", "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif` | UI 字体；映射为 `--font-et-ui`（`font-et-ui`） |
| `--et-font-mono` | `ui-monospace, "SF Mono", Menlo, Consolas, monospace` | 等宽字体；映射为 `--font-et-mono`（`font-et-mono`） |

### 动效

| 变量 | 默认 | 作用 |
|---|---|---|
| `--et-ease` | `cubic-bezier(.25, .46, .45, .94)` | 全部过渡 / 动画曲线 |
| `--ease-et` | `var(--et-ease)` | 兼容别名，供 dom 层写在任意值里（`animate-[et-pop_160ms_var(--ease-et)]`） |
| `--et-pane-inactive-opacity` | `.78` | 非焦点面板（`.et-pane[data-active="false"]`）标签条的降级不透明度 |

### 窗口控制器留白（与系统「关闭 / 最小化」同一行）

标签条顶部布局的左右内边距由两个变量控制（**未声明时各为 `4px`**）：

| 变量 | 作用 |
|---|---|
| `--et-strip-inset-left` | 标签条左侧留白，给 macOS 红绿灯（`trafficLightPosition`）让位 |
| `--et-strip-inset-right` | 标签条右侧留白，给 Windows 原生 caption（`titleBarOverlay`）让位 |

```css
/* macOS：红绿灯在左上角 */
et-tabs { --et-strip-inset-left: 78px; }
/* Windows：控制器在右上角，宽度随系统 DPI 变化 */
et-tabs { --et-strip-inset-right: 138px; }
```

Electron 里更稳的做法是监听 `windowControlsOverlay.geometrychange`，
把 `titlebarAreaRect` 的宽度写进 `--et-strip-inset-right`。

> 分屏时只有**顶行**的标签条需要让位：把变量写到具体那条 `.et-strip` 上（而不是 `<et-tabs>`），
> 否则每个面板的标签条都会被缩进。示例见 `examples/demo/index.html` 的 `applyInsets()`。

### 宿主尺寸（必须给 `<et-tabs>` 一个尺寸）

组件层保证：

```css
et-tabs { display: block; }                                  /* 自定义元素默认是 inline */
.et-root { width: 100%; height: 100%; min-width: 0; min-height: 0; }
```

也就是说宿主**只要给 `<et-tabs>` 一个尺寸**即可，根节点会自动铺满：

```html
<et-tabs style="height: 100vh"></et-tabs>
<!-- 或放在 flex 容器里 -->
<div style="display:flex; flex-direction:column; height:100vh">
  <header>…</header>
  <et-tabs style="flex:1; min-height:0"></et-tabs>
</div>
```

宿主若要「随内容高度」，在自己的样式里覆盖 `.et-root { height: auto }` 即可。
不给尺寸时根节点会塌到标签条高度（内容区高度为 0）——这是最常见的接入问题。

### 如何覆盖

按特异性从低到高，任选其一：

```css
/* 1. 全局改一个变量（放在库的 styles.css 之后） */
:root { --et-accent: #0A84FF; }

/* 2. 局部改：包一层选择器，优先级高于库的 :root */
.my-app { --et-radius: 4px; --et-strip-height: 28px; }
```

```html
<!-- 3. 单个实例：行内 style -->
<et-tabs style="--et-accent:#0A84FF; --et-font-size:13px"></et-tabs>

<!-- 4. 单个实例换主题 -->
<et-tabs data-theme="dark"></et-tabs>
```

> **必须 `@theme inline`**：token 全部写成 `var(--et-*, fallback)`。如果去掉 `inline`，
> Tailwind 会在 token 定义处把值定死，宿主的深层覆盖（例如在 `.my-app` 上改 `--et-accent`）会失效。

---

## 3. `classNames` 槽位

Light DOM 不能用 `::part`，所以用**类名注入**（`src/types.ts` 的 `SlotName` / `ClassNames`）：

```ts
import type { ClassNames } from '@gws0920/electron-tabs'

const classNames: ClassNames = {
  tab: 'my-tab',
  tabActive: 'my-tab--active',
  close: 'my-close',
  badge: 'my-badge',
}

tabs.options = { classNames }
```

全部槽位（与 `src/types.ts` 的 `SlotName` 一一对应）：

| 槽位 | 作用元素 | 备注 |
|---|---|---|
| `root` | `.et-root` | 根容器 |
| `strip` | `.et-strip`（`<et-tab-bar>`） | 标签条 |
| `tabs` | `.et-tabs` | 可滚动容器 |
| `tab` | `.et-tab` | 每个标签 |
| `tabActive` | 激活的 `.et-tab` | **状态追加**槽位 |
| `tabPinned` | 固定的 `.et-tab` | **状态追加**槽位 |
| `tabIcon` | `.et-tab-icon` | 图标容器 |
| `tabTitle` | `.et-tab-title` | 标题（溢出时 dom 层写 `data-truncated="true"`） |
| `pin` | `.et-pin` | 固定标签右侧的图钉图标 |
| `close` | `.et-close` | 关闭按钮 |
| `badge` | `.et-badge` | 徽标 |
| `progress` | `.et-progress` | 进度条 |
| `spinner` | `.et-spinner` | loading 指示 |
| `newTab` | `.et-newtab` | 新建按钮 |
| `pane` | `.et-pane` | 面板 |
| `paneActive` | 焦点 `.et-pane` | **状态追加**槽位 |
| `content` | `.et-content` | 内容区容器 |
| `gutter` | `.et-gutter` | 分隔条 |
| `dropZone` | `.et-drop-zone` | 分屏落点高亮（`data-edge="left|right|top|bottom"` 半区分屏；`data-edge="center"` 整块面板 = 松手后标签移进该面板） |
| `insertLine` | `.et-insert-line` | 插入指示线 |
| `ghost` | `.et-ghost` | 拖拽幽灵 |
| `empty` | `.et-empty` | 空面板占位 |
| `sep` | `.et-sep` | 固定 / 普通标签之间的分隔 |

> 共 23 个槽位（含 `sep`）。

### ⚠️ `classNames` 必须是「追加」而不是「替换」

样式层的 `.et-*` 结构钩子承载了 components 层规则（分隔线、焦点环、标题 mask、spinner、进度条、
分隔条 6px 命中区、拖拽反馈的过渡……）。**如果 dom 层把 `classNames[slot]` 实现成「完全替换默认
类名」，这些规则会随 `.et-*` 一起消失。**

约定：`最终类名 = 默认类名 + ' ' + classNames[slot]`（追加在后，Tailwind 靠后者胜出）。
`tabActive` / `tabPinned` / `paneActive` 三个槽位是纯状态追加，不替换任何东西。

> 库内的状态默认已经由 `aria-selected:` / `group-aria-selected:` / `data-*` 变体表达，
> 一般不需要用这三个槽位；只有宿主想追加自己的状态类时才用。

---

## 4. `renderers`

`src/types.ts` 的 `TabsRenderers`：

```ts
tabs.options = {
  renderers: {
    icon: ({ tab, size }) => `<img src="${tab.icon}" width="${size}" height="${size}">`,
    tab: ({ tab, active, pinned, className }) => `<div class="${className}">…</div>`,
    empty: () => '<div class="et-empty">拖一个标签到这里</div>',
  },
}
```

| 渲染器 | 签名 | 约定 |
|---|---|---|
| `icon` | `(ctx: { tab, size }) => string \| Node \| null` | 返回 `null` 表示不渲染图标。渲染结果放在 `.et-tab-icon` 里 |
| `tab` | `(ctx: { tab, active, pinned, className }) => string \| Node` | `className` 是**已拼好的默认类名**（含 `.et-tab` 与全部状态变体）。**必须原样保留在根元素上**，并保留 `role="tab"` / `aria-selected` / `data-tab` / `tabindex`，否则样式与拖拽、无障碍全部失效 |
| `empty` | `() => string \| Node` | 空面板占位，渲染在 `.et-empty` 里 |

> 自定义 `tab` 渲染器时，`aria-selected` 必须保留 —— 组件层的分隔线隐藏规则
> （`.et-tab[aria-selected="true"]::before`）和 dom 层的 `aria-selected:` 变体都依赖它。

---

## 5. 组件层状态规则与工具类的优先级

层序：`theme < base < components < utilities`。
**`@layer components` 里的任何声明，都会被同名属性的工具类覆盖**（与特异性无关）。

因此本库的 components 层**只写基础态**，状态一律由 dom 层用变体工具类表达。
例外只有下面这些（都是「工具类表达不了」或「必须压过工具类」的场景）：

| 规则 | 位置 | 与工具类的关系 |
|---|---|---|
| `.et-root[data-dragging="true"] *` → `user-select: none` + 根上 `cursor: grabbing` | components | 工具类无法表达「覆盖任意后代」。宿主若在拖拽时需要选中，用更高特异性选择器覆盖 |
| `.et-pane[data-active="false"] > .et-strip` → `opacity` | components | dom 层**不要**给 `.et-strip` 写 `opacity-*`（会盖掉本规则）。用 `--et-pane-inactive-opacity` 调 |
| `.et-tab:hover::before` / `.et-tab[aria-selected="true"]::before`（及 `+ .et-tab::before`）→ `opacity: 0` | components | 只改 `::before` 的 `opacity`。`::before` 已被分隔线占用，**dom 层不得用 `before:*` 工具类**，状态层请用 `after:*` |
| `.et-gutter:hover::after` / `:focus-visible::after` → 细线加粗 + 焦点色 | components | 只改 `::after`。dom 层不要给 `.et-gutter` 写 `after:*` 工具类 |
| `@media (prefers-reduced-motion: reduce)` 作用域内的 `animation-*` / `transition-*` / `scroll-behavior` `!important` | components | **本文件唯一使用 `!important` 的地方**。必须压过 dom 层的 `duration-*` / `transition-*` 工具类（utilities 在 components 之后）。作用域限定在 `.et-root` 及其后代 + `.et-ghost` / `.et-drop-zone` / `.et-insert-line`，**绝不碰宿主的全局动画**。`.et-spinner` 例外保留转动（加载状态是信息） |
| `.et-content[hidden]` / `.et-insert-line[hidden]` / `.et-drop-zone[hidden]` / `.et-ghost[hidden]` / `.et-empty[hidden]` → `display: none` | components | 兜底：没有 preflight 时，dom 层的 `display` 工具类会盖掉 UA 的 `[hidden]`。dom 层**不要**给这几个元素写 `display` 工具类 |
| `.et-badge[data-tone]` → `background-color` | components | dom 层若写了 `bg-*` 工具类会盖掉本规则（同值，无害）。不写 `data-tone` 时按 `danger` |

---

## 6. dom 层必须遵守的类名 / 属性约定

1. **结构钩子一个都不能少**（`src/dom/INTERNAL.md`）：`.et-root` `.et-pane` `.et-strip` `.et-tabs`
   `.et-tab` `.et-tab-icon` `.et-tab-title` `.et-pin` `.et-close` `.et-badge` `.et-progress` `.et-spinner`
   `.et-newtab` `.et-insert-line` `.et-content` `.et-gutter` `.et-drop-zone` `.et-ghost` `.et-empty`
   `.et-sep` `.et-drag-shield`。
2. **状态走属性 / ARIA，不走拼类名**：`aria-selected="true"|"false"`（激活）、`data-pinned`、
   `data-loading`、`data-closable`、`data-active="true"|"false"`（`.et-pane`）、
   `data-layout="top"|"side"`（`.et-root` 与 `.et-strip`）、`data-dir="row"|"col"`（`.et-gutter`）、
   `data-edge="left|right|top|bottom|center"`（`.et-drop-zone`；`center` = 整块面板，松手后标签移进该面板）、
   `data-tone="danger|accent|warning|success"`（`.et-badge`）、
   `data-dragging="true"`（拖拽期间挂在 `.et-root` 上）、
   `data-truncated="true"`（`.et-tab-title` 真的被截断时才写，样式层据此加尾部渐隐）。
3. **`::before` 归组件层的分隔线**；hover / pressed 状态层必须用 `after:*` 工具类。
4. `.et-tab` 必须可定位（写 `relative`，或依赖组件层的兜底 `position: relative`）。
5. `.et-progress` 的宽度**只**由行内 `style="--et-progress: .62"` 驱动，**不要**写任何 width 工具类。
6. `.et-gutter` 的 6px 命中区由组件层给（`width`/`height` + `flex: none`），**不要**写
   `w-*` / `h-*` / `flex-*` 工具类。`data-dir="row"`（或缺省）= 竖线，`data-dir="col"` = 横线。
7. `.et-content` / `.et-insert-line` / `.et-drop-zone` / `.et-ghost` / `.et-empty` 用 `hidden` 属性
   控制显隐，**不要**写 `display` 工具类（`flex` / `grid` / `block`）。
8. `.et-strip` **不要**写 `opacity-*`（会被非焦点面板的降级规则需要）。
9. 类名必须是**完整字面量**（见 §1 的坑）；状态用 `aria-selected:` / `group-aria-selected:` /
   `group-hover:` / `aria-pressed:` / `data-[...]:` 变体。
10. 关闭按钮可见性由 dom 层负责：`opacity-0 group-hover:opacity-100 group-aria-selected:opacity-100`
    （组件层只放 `flex: none` + `touch-action: manipulation`）。
11. 幽灵用 `transform` 跟随指针，**不要**给 `transform` 加过渡（组件层已刻意排除）。
12. `user-select: none` 由样式层负责（`.et-strip` 常驻 + `.et-root[data-dragging="true"]` 全局），
    dom 层不需要写 `select-none`（写了也无害）。
13. 拖拽反馈元素（`.et-ghost` / `.et-drop-zone` / `.et-insert-line` / `.et-drag-shield`）可以挂在
    `body` 上，不必在 `.et-root` 内 —— 组件层与 reduced-motion 规则都已单独覆盖它们。
    `.et-drag-shield` 的定位 / 层级 / 光标全部由组件层给，dom 层**只**写这个类名。

---

## 7. 已知影响（方式 A）

`dist/styles.css` 里有三条**全局** base 规则（这是 `docs/ARCHITECTURE.md` §5 明确要求的最小清理）：

```css
html, body { height: 100%; margin: 0; }
button, input, select { font: inherit; color: inherit; }
button { background: none; border: 0; padding: 0; cursor: pointer; }
```

- 宿主的 `html, body` 会被拉满高度并去掉 margin；
- 宿主所有 `button` 的背景 / 边框 / 内边距会被清掉（`font` / `color` 继承宿主）。

如果宿主不能接受，用**方式 B**（自己控制 CSS 顺序），或者在库的样式之后重新声明宿主的规则。
库的样式**没有**引入 preflight，也**没有**输出 Tailwind 默认主题变量（已实测：产物里没有
`--color-red-500` 之类的默认 token），所以不会污染宿主的 `:root`。

---

## 8. 构建

```bash
npm run build:css          # → dist/styles.css（压缩），打印原始 / gzip 大小
node scripts/build-styles.mjs --no-minify
node scripts/build-styles.mjs --silent
```

- 入口：`src/styles/tailwind.css`；产物：`dist/styles.css`（`dist/` 已 gitignore）。
- `@source "../dom/**/*.ts"` 指向的目录**不存在或为空时构建依然成功**（已实测，退出码 0），
  脚本只会打一条警告。
- 当前产物（含 dom 层用到的工具类）：**13510 bytes / gzip 3766 bytes**。
