# dom 层 → 样式层需求清单

> dom 层**不改** `src/styles/tailwind.css`；需要新增 token 或组件层规则时写在这里，由样式层 owner 决定。
> 下面每一条都标注了「是否阻塞」：不阻塞的条目 dom 层已经用工具类兜住了，样式层接手后 dom 层会删掉对应工具类。

## 处理结果（集成阶段，样式层已接手）

| 条目 | 结论 | 落地位置 |
|---|---|---|
| A1 徽标前景色 | ✅ 已新增 `--et-danger-ink` / `--et-warning-ink` / `--et-success-ink`（浅 / 深各一组），浅色 `--et-danger` 压深到 `#D13438`（白字 4.93:1，满足 AA）；dom 的 `BADGE_BASE` 已去掉 `text-accent-ink` | `src/styles/tailwind.css`、`.et-badge[data-tone]` |
| A2 固定标签宽度 | ⏸ 保持现状：dom 的三个 `data-[pinned=true]:*` 变体已能工作，不再补组件层规则 |
| A3 `.et-sep` 尺寸 | ⏸ 明确「尺寸归 dom 层」，样式层不动 |
| A4 指示线定位兜底 | ✅ 已补 `.et-tabs { position: relative }` 与 `.et-insert-line { position: absolute }` | `src/styles/tailwind.css` |
| A5 `.et-newtab` 尺寸 | ⏸ 保持现状（dom 工具类） |
| A6 固定标签隐藏标题 | ✅ 维持 dom 方案：标题节点保留在 DOM（`textContent` 可读），pinned 时加 `hidden`；样式层不写 `display: none`，避免 AI / 宿主读不到标题 |
| A7 `--et-strip-padding` | ✅ 现状说明，无需改动 |
| B1 分隔条尺寸 token | ✅ 已新增 `--et-gutter-size`（默认 6px）；`tabs.ts` 的比例已改成 `calc(<ratio>% - var(--et-gutter-size, 6px) / 2)` | `src/styles/tailwind.css`、`src/dom/tabs.ts` |
| B2 `.et-split` 兜底 | ✅ 已补 `.et-split { display: flex; min-width: 0; min-height: 0; }` + `[data-dir="col"] { flex-direction: column }` | `src/styles/tailwind.css` |
| B3 `.et-empty` 排版 | ✅ 组件层已接手居中 + 内边距 | `src/styles/tailwind.css` |
| B4 拖拽反馈层级 | ✅ 已新增 `--et-z-ghost`（50）/ `--et-z-drop-zone`（40）；dom 的 `GHOST_BASE` / `DROP_ZONE_BASE` 已去掉 `z-50` / `z-40` | `src/styles/tailwind.css`、`src/dom/drag.ts` |
| B5 现状说明 | ✅ 无需改动 |

集成阶段新增的一条宿主约定（不属于本清单，但与 dom / 样式都相关）：
`<et-tabs>` 兜成 `display: block`，`.et-root` 默认 `width/height: 100%`——宿主只要给 `<et-tabs>` 一个尺寸即可，
不需要再为根节点写样式（回归测试见 `tests/styles/tailwind-css.test.ts` 的「宿主尺寸约定」）。

---

## A 组（`html.ts` / `icons.ts` / `anim.ts` / `tab-bar.ts`）

### A1. 徽标前景色 token（不阻塞，但影响对比度）

组件层只给了 `.et-badge[data-tone]` 的**背景色**，没有前景色。dom 层目前统一写 `text-accent-ink`
（浅色 `#FFFFFF` / 深色 `#0B0C0E`）兜底：

- 浅色下 danger 红底白字 ≈ 3.5:1，12px 以下小字偏弱；
- 深色下 danger 红底近黑字 ≈ 5.5:1，可读，但语义上「accent 的 ink」用在 danger / warning / success 上并不贴切。

**希望新增**：`--et-danger-ink` / `--et-warning-ink` / `--et-success-ink`（浅色深色各一组），
或组件层补一条 `.et-badge { color: var(--et-badge-ink) }`。拿到后 dom 层把 `text-accent-ink` 换成对应类名。

### A2. 固定标签宽度（不阻塞）

`--et-tab-min`（44px）会顶掉 `--et-tab-pinned`（38px），dom 层现在用三个变体压过去：

```
data-[pinned=true]:w-[var(--et-tab-pinned)]
data-[pinned=true]:min-w-[var(--et-tab-pinned)]
data-[pinned=true]:max-w-[var(--et-tab-pinned)]
```

**希望组件层补**：`.et-tab[data-pinned="true"] { width/min-width/max-width: var(--et-tab-pinned) }`。
补上后 dom 层删掉这三个变体类。

### A3. `.et-sep` 的尺寸（不阻塞）

组件层只给了 `flex: none` + 背景色，尺寸由 dom 层工具类给：

- 顶部布局：`mx-1 h-4 w-px self-center`
- 侧栏布局：`my-1 h-px w-full self-stretch`

**希望组件层补**尺寸规则（或明确「尺寸归 dom 层」——那就不动）。

### A4. `.et-insert-line` 的定位基准（不阻塞）

指示线的定位与尺寸由 dom 层工具类给（`absolute` + `top-1 bottom-1 left-0 w-0.5`，
侧栏 `left-1 right-1 top-0 h-0.5`），位移走行内 `style.transform`（组件层已给 transform / opacity 过渡）。
`.et-tabs` 由 dom 层写 `relative` 作定位基准。

**希望组件层补兜底**：`.et-tabs { position: relative }` 与 `.et-insert-line { position: absolute }`
（防止宿主裁剪/覆盖工具类时指示线飞到左上角）。

### A5. `.et-newtab` 尺寸（不阻塞）

`h-6 w-6 rounded-tab text-ink-3 hover:bg-ink/10 hover:text-ink` 由 dom 层给；
组件层若想统一按钮尺寸（与 `.et-close` 一起），可以接手。

### A6. 固定标签是否隐藏标题（需要样式层确认）

固定标签宽度只有 38px，Chrome 式的固定标签只显示图标。dom 层现在的做法是：
**标题节点仍在 DOM 里（`textContent` 保留），但加 `hidden` 属性**（pinned 时）。

这样 AI / 宿主仍能读到标题，视觉上只有图标。如果样式层更希望用 CSS 表达
（`.et-tab[data-pinned="true"] .et-tab-title { display: none }`），告诉我，dom 层改回不写 `hidden`。

### A7. `--et-strip-padding` 无 fallback（现状说明，不需要改）

顶部布局的标签条内边距写成 `py-[var(--et-strip-padding)]`（没有 fallback 值）。
宿主只要引入库的 CSS（方式 A / B）就一定有这条变量；纯 jsdom / 未引入样式时不生效，符合预期。

---

## B 组（`tabs.ts` / `drag.ts`）

> 现状：全部需求都**不阻塞**——B 组已经用工具类 / 行内样式兜住，样式层接手后 B 组会删掉对应兜底。

### B1. 分隔条命中区尺寸 token（不阻塞，但有硬编码）

`tabs.ts` 用行内 `style.flex` 表达分屏比例：

```
a: flex: 0 0 calc(<ratio>% - 3px)      /* 3px = 分隔条 6px 命中区的一半 */
b: flex: 1 1 0%
```

`3px` 是照着组件层 `.et-gutter` 的 6px 命中区写死的。**希望新增** `--et-gutter-size`（默认 `6px`），
或由组件层直接给一条 `.et-split > *` 的比例规则；拿到后 B 组把 `3px` 换成 `calc(var(--et-gutter-size) / 2)`。

### B2. `.et-split` 结构钩子（不阻塞）

B 组新增了一个 INTERNAL.md 里没有的容器：`div.et-split[data-split][data-dir]`
（分屏的 flex 容器，`.et-pane` / 嵌套 `.et-split` / `.et-gutter` 是它的孩子）。
组件层目前没有它的规则，B 组用工具类兜底：

```
row: et-split flex min-w-0 min-h-0 flex-row
col: et-split flex min-w-0 min-h-0 flex-col
```

**希望组件层补兜底**：`.et-split { display: flex; min-width: 0; min-height: 0; }`（防止宿主裁剪工具类时布局塌掉）。

### B3. `.et-empty` 的排版（不阻塞）

按 THEMING.md §6.7，dom 层不给 `.et-empty` 写 display 工具类，所以 B 组只写了
`flex-1 p-4 text-center font-et-ui text-tab`（居中靠 `text-align`）。
**希望组件层接手**空面板占位的排版（居中 + 内边距），接手后 B 组删掉这几个工具类。

### B4. 拖拽反馈元素的层级（不阻塞）

`.et-ghost` / `.et-drop-zone` 挂在 `document.body` 上，B 组用 `fixed` + `z-50` / `z-40`
加行内 `left/top/width/height`（落点覆盖目标内容区的一半）。**希望新增** `--et-z-ghost` / `--et-z-drop-zone`
（默认 50 / 40），避免和宿主自己的浮层层级打架；组件层的 `pointer-events: none` 已经够用，无需改动。

### B5. 现状说明（不需要改）

- B 组**没有**给 `.et-strip` 写 `opacity-*`、没有给 `.et-gutter` 写 `w-*`/`h-*`/`flex-*`、
  没有给 `.et-content` / `.et-empty` / `.et-ghost` / `.et-drop-zone` 写 display 工具类，
  没有写 `user-select`，没有占用 `::before`（状态层未使用，标签条侧由 A 组负责）。
- 拖拽期间 `data-dragging="true"` 只打在**宿主自己的** `.et-root` 上（不污染页面上其它实例）。
- `.et-content[data-pane][data-tab]` 与 `.et-tab[data-tab]` 共用 `data-tab` 值；
  `anim.ts` 的 `captureFlip` 用选择器 `.et-tab[data-tab]`，`indexByKey` 按文档顺序取第一个，
  因此不会被内容区抢走 key（内容区在标签条之后）。
