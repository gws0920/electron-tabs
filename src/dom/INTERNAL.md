# dom 层内部契约（tab-bar ↔ tabs ↔ drag）

> 只约束 `src/dom/*` 内部。公共契约仍以 `src/types.ts` 为准。
> 目的：让「标签条」与「面板树 + 拖拽」可以由两个协作者并行实现而不互相踩踏。

## 文件归属

| 文件 | 归属 | 职责 |
|---|---|---|
| `html.ts` | A 组 | `esc()`、模板拼装、`setClassNames()` 等无状态工具 |
| `icons.ts` | A 组 | 默认图标渲染（emoji / 字母头像 / 图片 URL）+ `renderers.icon` 兜底 |
| `anim.ts` | A 组 | FLIP、WAAPI 封装、`prefersReducedMotion()`、`animateEnabled()` |
| `tab-bar.ts` | A 组 | `<et-tab-bar>`：单个面板的标签条 |
| `tabs.ts` | B 组 | `<et-tabs>`：面板树、分隔条、内容区、快捷键、布局 |
| `drag.ts` | B 组 | 指针拖拽控制器：排序 / 分屏 / 拖出窗口 |

**A 组不得改 B 组的文件，B 组不得改 A 组的文件。** 需要对方能力时只通过下述接口调用。

## `<et-tab-bar>`（A 组）必须提供的接口

```ts
export class EtTabBar extends HTMLElement {
  /** 绑定的 store；设置后自动订阅并在变更时重绘自己 */
  store: TabsStoreApi | null
  /** 本标签条所属面板 */
  paneId: PaneId | null
  /** 来自 <et-tabs> 的定制项；设置后重绘 */
  options: { classNames?: ClassNames; renderers?: TabsRenderers; animate?: boolean } | null

  /** 手动重绘（store 订阅已覆盖绝大多数场景） */
  refresh(): void

  /** 拖拽用：按视口坐标求「应该插入到第几个位置之前」；点在标签条外返回 -1 */
  insertIndexAt(clientX: number, clientY: number): number
  /** 显示 / 隐藏插入指示线（index 为 insertIndexAt 的返回值） */
  showInsertLine(index: number): void
  hideInsertLine(): void
  /** 某个标签元素的包围盒（视口坐标）；不存在返回 null */
  tabRect(tabId: TabId): DOMRect | null
  /** 标签条自身的包围盒（视口坐标） */
  stripRect(): DOMRect
  /** 把某个标签滚动到可见 */
  scrollTabIntoView(tabId: TabId): void
}
```

### `<et-tab-bar>` 的 DOM 约定（B 组依赖）

```
<et-tab-bar class="et-strip" data-pane="p1" role="tablist" data-layout="top|side">
  <div class="et-tabs" data-pane="p1">          <!-- 可横向/纵向滚动的容器 -->
    <div class="et-tab" role="tab" data-tab="t1" aria-selected="true" tabindex="0"
         data-pinned="true" data-loading="true" data-closable="false">
      <span class="et-tab-icon">…</span>
      <span class="et-tab-title" [data-truncated="true"]>…</span>
      <i class="et-badge" data-tone="danger">12</i>
      <span class="et-pin" aria-hidden="true">…</span>   <!-- 仅固定标签 -->
      <button class="et-close" type="button" aria-label="关闭 t1">…</button>
      <span class="et-progress" style="--et-progress: .62"></span>
    </div>
    …
    <div class="et-insert-line" hidden></div>   <!-- 插入指示线，showInsertLine 时取消 hidden -->
  </div>
  <button class="et-newtab" type="button" aria-label="新建标签">…</button>
</et-tab-bar>
```

- 固定标签在前，非固定标签在后，二者之间有 `.et-sep` 分隔（可选）。
- 关闭按钮 `.et-close` 在 `closable !== false` 时渲染（**固定标签也有**）：
  普通标签靠 `opacity-0` / `group-hover:opacity-100` 显隐；固定标签平时只显示 `.et-pin`，
  关闭按钮写 `hidden` + `group-hover:flex` / `group-focus-within:flex`，hover / 聚焦时图钉换成 ×。
- 固定标签**照常显示标题**（固定只影响排序与批量关闭语义）。
- 标题真的溢出时 dom 层在 `.et-tab-title` 上写 `data-truncated="true"`（样式层据此加尾部渐隐 mask）。
- `aria-selected` 必须在激活标签上为 `"true"`，其余为 `"false"`（样式用 `aria-selected:` 变体）。
- 标签元素必须 `touch-action: none`（Tailwind `touch-none`），否则触屏拖拽会被滚动抢走。

### `<et-tab-bar>` 派发的事件（kebab-case，`bubbles: true, composed: true`）

| 事件 | detail | 触发时机 |
|---|---|---|
| `et-tab-activate` | `{ tabId, paneId }` | 用户点击 / 键盘选中标签 |
| `et-tab-close` | `{ tabId, paneId }` | 用户点击关闭按钮 |
| `et-tab-new` | `{ paneId }` | 用户点击「新建」按钮 |
| `et-tab-pointerdown` | `{ tabId, paneId, event: PointerEvent }` | 标签上按下指针（**B 组拖拽的入口**） |

> 标签条**不直接调用** `store.activate/close/open`——统一交给 `<et-tabs>`（B 组）处理，
> 这样宿主只在一处监听事件即可；`et-tab-new` 由宿主决定新标签的 url / title。

## `<et-tabs>`（B 组）职责

- 订阅 store，按树渲染 `section.et-pane` / `div.et-gutter`；**一次变更只重绘受影响的 tab-bar**。
- 监听上表事件并调用 store：`et-tab-activate` → `store.activate`；`et-tab-close` → `store.close`；
  `et-tab-new` → 派发对外事件 `tab-new`（detail `{ paneId }`，宿主决定内容）。
- 把 `options`（`classNames` / `renderers` / `animate`）下发给每个 `et-tab-bar`。
- 内容区：`div.et-content[data-pane][data-tab]`；只切换 `hidden`，不接管内容；宿主用
  `et-content` 事件（detail `{ paneId, tabId, container }`）或直接操作子节点填充。
- 分隔条拖拽 → `store.setRatio`。
- 键盘：`Ctrl/⌘+T` / `Ctrl/⌘+W` / `Ctrl/⌘+1..9` / `←→↑↓`（焦点在标签上时）。
- 拖出窗口 → `store.requestTearOff(tabId, x, y)`。

## `drag.ts`（B 组）行为约定

- 入口：监听 `et-tab-pointerdown`；位移 < 4px 不算拖拽；`Esc` 取消并回滚。
- 拖拽中创建 `.et-ghost`（跟随指针，`pointer-events: none`）与 `.et-drag-shield`
  （盖住整个窗口；内容区里的 iframe / webview 会吞掉 `pointermove` / `pointerup`）。
- 命中判定顺序：
  1. 指针在某个 `et-tab-bar` 的 `stripRect()` 内 → 调该 bar 的 `insertIndexAt` / `showInsertLine`；
  2. 指针在某个可见 `et-content` 内：
     - 落在某条边的命中带内（`clamp(尺寸 × edgeZoneRatio, edgeThreshold, 尺寸 / 2)`）且分屏可行
       （标签所在面板还剩别的标签）→ `.et-drop-zone[data-edge]` → `store.split`；
     - 否则若是**别的**面板 → `.et-drop-zone[data-edge="center"]` → `store.move({ tabId, paneId })`；
     - 否则（本面板中间）→ 无指示；
  3. 指针离开所有 `et-root` 且超过 `tearOffThreshold` → 触发 tear-off；
  4. 其余 → 无指示。
- 结束：按命中结果调用 `store.move` / `store.split` / `store.requestTearOff`；**状态提交与动画解耦**
  （先提交状态，再让 `anim.ts` 做 FLIP / 入场动画）。
- 拖拽全程不得阻止 `click` 之外的默认行为导致文本选中（`user-select: none` 由样式层负责）。

## 共享工具（A 组提供，B 组只读调用）

```ts
// html.ts
export function esc(s: unknown): string
export function cls(...parts: Array<string | false | null | undefined>): string

// anim.ts
export function prefersReducedMotion(): boolean
export function animateEnabled(root: HTMLElement | null): boolean
export function captureFlip(root: HTMLElement, selector: string): Map<string, DOMRect>
export function playFlip(root: HTMLElement, before: Map<string, DOMRect>, opts?: { duration?: number }): void
export function playEnter(el: Element, opts?: { duration?: number }): void
export function playCollapse(el: Element, done: () => void, opts?: { duration?: number }): void
export function fade(el: Element, to: number, opts?: { duration?: number }): void

// icons.ts
export function renderIcon(tab: TabState, ctx: IconRenderContext, renderers?: TabsRenderers): string | Node | null
```
