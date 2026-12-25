import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/**
 * 样式层契约测试：只读 `src/styles/tailwind.css` 文本，**不跑 CLI**（确定性、无外部依赖）。
 * 目的：把 docs/ARCHITECTURE.md §5 / §9 与 docs/THEMING.md 里的硬性约束钉死，
 * 防止后续改动悄悄破坏「不引 preflight / 不 @apply / 层序 / 结构钩子 / 变量完备性」。
 */

// 注意：不要写 `new URL('...', import.meta.url)` —— Vite 会把它当成静态资源 URL 改写，
// 在 jsdom 环境下会变成 http://localhost:3000/...。这里用 path 解析。
const here = dirname(fileURLToPath(import.meta.url))
const cssPath = resolve(here, '../../src/styles/tailwind.css')
const docPath = resolve(here, '../../docs/THEMING.md')
const raw = readFileSync(cssPath, 'utf8')
const doc = readFileSync(docPath, 'utf8')

/** 去掉 CSS 注释（正确跳过字符串，避免 @source 的 glob 里的星号+斜杠提前结束注释） */
function stripCssComments (src: string): string {
  let out = ''
  let i = 0
  let inComment = false
  let quote: string | null = null
  while (i < src.length) {
    const ch = src[i]!
    const next = src[i + 1]
    if (inComment) {
      if (ch === '*' && next === '/') { inComment = false; i += 2; continue }
      i++
      continue
    }
    if (quote) {
      out += ch
      if (ch === '\\') { out += next ?? ''; i += 2; continue }
      if (ch === quote) quote = null
      i++
      continue
    }
    if (ch === '"' || ch === "'") { quote = ch; out += ch; i++; continue }
    if (ch === '/' && next === '*') { inComment = true; i += 2; continue }
    out += ch
    i++
  }
  return out
}

const code = stripCssComments(raw)

/** 从 `header` 后的第一个 `{` 起做括号配对，返回块内容（不含外层花括号） */
function blockAfter (src: string, header: string): string {
  const i = src.indexOf(header)
  if (i < 0) return ''
  const start = src.indexOf('{', i)
  if (start < 0) return ''
  let depth = 0
  for (let j = start; j < src.length; j++) {
    const c = src[j]
    if (c === '{') depth++
    else if (c === '}') {
      depth--
      if (depth === 0) return src.slice(start + 1, j)
    }
  }
  return ''
}

interface Rule { selector: string; body: string }

/** 把一段 CSS 拆成顶层规则（选择器 + 块内容），`@media` 也算一条规则 */
function parseRules (src: string): Rule[] {
  const out: Rule[] = []
  let depth = 0
  let selStart = 0
  let bodyStart = 0
  for (let i = 0; i < src.length; i++) {
    const c = src[i]
    if (c === '{') {
      if (depth === 0) bodyStart = i + 1
      depth++
    } else if (c === '}') {
      depth--
      if (depth === 0) {
        out.push({ selector: src.slice(selStart, bodyStart - 1).trim(), body: src.slice(bodyStart, i) })
        selStart = i + 1
      }
    }
  }
  return out
}

/** 取「选择器完全等于 selector」的那条规则的块内容；不存在返回 null */
function ruleBody (src: string, selector: string): string | null {
  const hit = parseRules(src).find(r => r.selector === selector)
  return hit ? hit.body : null
}

const themeBlock = blockAfter(code, '@theme inline')
const baseBlock = blockAfter(code, '@layer base')
const componentsBlock = blockAfter(code, '@layer components')
const lightBlock = blockAfter(code, ':root,')
const darkBlock = blockAfter(code, '[data-theme="dark"]')
const componentRules = parseRules(componentsBlock)

/** 结构钩子：src/dom/INTERNAL.md 约定，components 层必须全部用到 */
const HOOKS = [
  'et-root', 'et-pane', 'et-strip', 'et-tabs', 'et-tab', 'et-tab-icon', 'et-tab-title',
  'et-pin', 'et-close', 'et-badge', 'et-progress', 'et-spinner', 'et-newtab', 'et-insert-line',
  'et-content', 'et-gutter', 'et-drop-zone', 'et-ghost', 'et-empty', 'et-sep',
  'et-drag-shield',
] as const

/** @theme inline 里必须存在的 token */
const TOKENS = [
  '--color-chrome', '--color-strip', '--color-content', '--color-raised', '--color-sunken',
  '--color-desktop', '--color-line', '--color-line-subtle', '--color-separator',
  '--color-ink', '--color-ink-2', '--color-ink-3',
  '--color-accent', '--color-accent-ink', '--color-focus',
  '--color-danger', '--color-warning', '--color-success',
  '--font-et-ui', '--font-et-mono',
  '--text-tab', '--text-tab--line-height',
  '--radius-tab', '--spacing-strip', '--ease-et',
] as const

/** 必须在浅色 / 深色两套里都给出的主题变量 */
const THEME_VARS_BOTH = [
  '--et-chrome', '--et-strip', '--et-content', '--et-raised', '--et-sunken', '--et-desktop',
  '--et-border', '--et-border-subtle', '--et-separator',
  '--et-text', '--et-text-2', '--et-text-3',
  '--et-accent', '--et-accent-ink', '--et-focus',
  '--et-danger', '--et-warning', '--et-success',
  '--et-shadow-ambient', '--et-shadow-key',
] as const

/** 只在浅色（:root）里给出的变量（尺寸 / 字体 / 动效，深色继承） */
const LIGHT_ONLY_VARS = [
  '--et-strip-height', '--et-strip-padding', '--et-radius',
  '--et-tab-min', '--et-tab-max', '--et-sidebar-width',
  '--et-font-size', '--et-font', '--et-font-mono',
  '--et-ease', '--ease-et', '--et-pane-inactive-opacity',
] as const

describe('tailwind.css · Tailwind v4 CSS-first 头部', () => {
  it('should 声明四层顺序 when 声明 @layer 语句', () => {
    expect(code).toContain('@layer theme, base, components, utilities;')
  })

  it('should 只引 theme 与 utilities when 写 @import', () => {
    expect(code).toContain('@import "tailwindcss/theme.css" layer(theme)')
    expect(code).toContain('@import "tailwindcss/utilities.css" layer(utilities)')
  })

  it('should 不引 preflight when 编译产物会被宿主直接加载', () => {
    expect(code).not.toContain('preflight')
    expect(code).not.toContain('@import "tailwindcss";')
  })

  it('should 关闭自动源探测 when 引入 theme / utilities', () => {
    // 两条 @import 都必须带 source(none)，否则会顺带扫描整个仓库
    expect(code).toMatch(/@import "tailwindcss\/theme\.css" layer\(theme\) source\(none\);/)
    expect(code).toMatch(/@import "tailwindcss\/utilities\.css" layer\(utilities\) source\(none\);/)
  })

  it('should 关闭 hover 变体的媒体查询门禁 when 标签的关闭按钮依赖 hover', () => {
    // Tailwind v4 默认把 hover: 包在 `@media (hover: hover)` 里：没有上报 hover 能力的桌面环境
    // （Xvfb / 部分远程桌面）里关闭按钮与「图钉 ↔ ×」永远不会出现，固定标签会关不掉。
    expect(code).toContain('@custom-variant hover (&:hover);')
  })

  it('should 不使用 @apply / @reference when 包内 CSS 会被宿主独立编译', () => {
    expect(code).not.toContain('@apply')
    expect(code).not.toContain('@reference')
  })

  it('should 用 glob 形式声明 @source when 扫描 dom 层与构建产物', () => {
    // 关键回归：@source 的 glob 里含 `*/`，注释里绝不能出现同样的字面量，
    // 否则会提前结束注释把 @source 吞掉（去注释后必须仍然存在）。
    expect(code).toContain('@source "../dom/**/*.ts";')
    expect(code).toContain('@source "../../dist/**/*.js";')
  })

  it('should 不在注释里写任意值形式的类名 when 文件自身会被当作 @source', () => {
    const comments = raw.match(/\/\*[\s\S]*?\*\//g) ?? []
    expect(comments.length).toBeGreaterThan(0)
    for (const c of comments) {
      expect(c, `注释里不要写 xxx-[...] 形式的类名：${c.slice(0, 60)}`).not.toMatch(/\w-\[[^\]]+\]/)
    }
  })
})

describe('tailwind.css · 设计 token', () => {
  it('should 用 @theme inline when 定义 token', () => {
    expect(code).toContain('@theme inline {')
    expect(themeBlock.length).toBeGreaterThan(0)
  })

  it('should 全部指向 --et-* 变量 when 写 token 值', () => {
    const lines = themeBlock.split('\n').map(l => l.trim()).filter(l => l.startsWith('--'))
    expect(lines.length).toBeGreaterThan(0)
    for (const line of lines) {
      // --text-tab--line-height 是唯一不带 var() 的派生值（固定行高）
      if (line.startsWith('--text-tab--line-height')) continue
      expect(line, `token 必须指向 --et-* 变量：${line}`).toMatch(/var\(--et-[a-z0-9-]+/)
    }
  })

  it('should 覆盖全部必需 token when 定义设计系统', () => {
    for (const t of TOKENS) expect(themeBlock, `缺少 token ${t}`).toContain(t)
  })

  it('should 不占用 Tailwind 默认字体命名空间 when 宿主以方式 B 接入', () => {
    expect(themeBlock).not.toContain('--font-sans:')
    expect(themeBlock).not.toContain('--font-mono:')
    expect(themeBlock).not.toContain('--font-serif:')
  })
})

describe('tailwind.css · 主题变量', () => {
  it('should 提供浅色与深色两套变量 when 写 :root 与 [data-theme="dark"]', () => {
    expect(lightBlock.length).toBeGreaterThan(0)
    expect(darkBlock.length).toBeGreaterThan(0)
    expect(code).toContain('[data-theme="light"]')
  })

  it('should 浅色块声明全部 --et-* 变量 when 宿主不覆盖', () => {
    for (const v of [...THEME_VARS_BOTH, ...LIGHT_ONLY_VARS]) {
      expect(lightBlock, `浅色缺少 ${v}`).toContain(`${v}:`)
    }
  })

  it('should 深色块覆盖所有表面 / 线 / 字 / 强调色 when 切换主题', () => {
    for (const v of THEME_VARS_BOTH) expect(darkBlock, `深色缺少 ${v}`).toContain(`${v}:`)
  })

  it('should 沿用 Demo v3 的强调色 when 定义 accent', () => {
    expect(lightBlock).toContain('--et-accent: #4A63D8')
    expect(darkBlock).toContain('--et-accent: #74ADE8')
  })

  it('should 沿用 Demo v3 的圆角 / 标签高度 / 字号 / 动效曲线 when 定义尺寸', () => {
    expect(lightBlock).toContain('--et-radius: 8px')
    expect(lightBlock).toContain('--et-strip-height: 34px')
    expect(lightBlock).toContain('--et-font-size: 12px')
    expect(lightBlock).toContain('--et-ease: cubic-bezier(.25, .46, .45, .94)')
  })

  it('should 不引用未声明的 --et-* 变量 when 写 components 规则', () => {
    const used = new Set<string>(code.match(/--et-[a-z0-9-]+/g) ?? [])
    const declared = new Set<string>([
      ...(lightBlock.match(/--et-[a-z0-9-]+(?=:)/g) ?? []),
      ...(darkBlock.match(/--et-[a-z0-9-]+(?=:)/g) ?? []),
    ])
    // --et-progress 由 dom 层行内 style 写入，不在 :root 声明
    const inlineOnly = new Set(['--et-progress'])
    for (const v of used) {
      if (inlineOnly.has(v)) continue
      expect(declared.has(v), `${v} 被引用但没有在 :root / [data-theme="dark"] 里声明`).toBe(true)
    }
  })

  it('should 在 THEMING.md 里记录每一个 --et-* 变量 when 文档与实现同步', () => {
    const declared = new Set(lightBlock.match(/--et-[a-z0-9-]+(?=:)/g) ?? [])
    expect(declared.size).toBeGreaterThan(20)
    for (const v of declared) expect(doc, `docs/THEMING.md 未记录 ${v}`).toContain(v)
  })
})

describe('tailwind.css · base 层', () => {
  it('should 只做最小清理 when 不引入 preflight', () => {
    expect(baseBlock).toContain('html, body { height: 100%; margin: 0; }')
    expect(baseBlock).toContain('button, input, select { font: inherit; color: inherit; }')
    expect(baseBlock).toContain('button { background: none; border: 0; padding: 0; cursor: pointer; }')
    // preflight 的典型特征：通配符重置 / box-sizing / 标题字号重置
    expect(baseBlock).not.toContain('box-sizing')
    expect(baseBlock).not.toContain('*,')
    expect(baseBlock).not.toContain('::backdrop')
    expect(baseBlock).not.toContain('line-height: 1.5')
  })

  it('should 只有这三条规则 when 避免污染宿主', () => {
    expect(parseRules(baseBlock).length).toBe(3)
  })
})

describe('tailwind.css · 宿主尺寸约定', () => {
  it('should 让 <et-tabs> 成为块级盒 when 宿主不写任何样式', () => {
    expect(componentsBlock).toContain('et-tabs { display: block; }')
  })

  it('should 让根节点铺满宿主 when 宿主只给 <et-tabs> 一个尺寸', () => {
    const root = ruleBody(componentsBlock, '.et-root')
    expect(root, '缺少 .et-root 规则').not.toBeNull()
    expect(root).toContain('width: 100%')
    expect(root).toContain('height: 100%')
  })
})

describe('tailwind.css · components 层', () => {
  it('should 用到全部结构钩子 when 写组件规则', () => {
    for (const h of HOOKS) expect(componentsBlock, `components 层没有用到 .${h}`).toContain(`.${h}`)
  })

  it('should 画相邻标签的 1px 低对比分隔线 when 标签相邻', () => {
    const sep = ruleBody(componentsBlock, '.et-tab + .et-tab::before')
    expect(sep, '缺少 .et-tab + .et-tab::before 规则').not.toBeNull()
    expect(sep).toContain('background: var(--et-separator)')
    expect(sep).toContain('width: 1px')
    expect(sep).toContain('position: absolute')
  })

  it('should 在 hover / 激活时隐藏分隔线 when 用属性选择器写状态', () => {
    expect(componentsBlock).toContain('.et-tab:hover::before')
    expect(componentsBlock).toContain('.et-tab[aria-selected="true"]::before')
    expect(componentsBlock).toContain('.et-tab[aria-selected="true"] + .et-tab::before')
    const hide = componentRules.find(r => r.selector.includes('[aria-selected="true"]::before'))
    expect(hide, '缺少隐藏分隔线的规则').toBeDefined()
    expect(hide!.body.trim()).toBe('opacity: 0;')
  })

  it('should 提供焦点环 when 键盘聚焦', () => {
    expect(componentsBlock).toContain('.et-tab:focus-visible')
    expect(componentsBlock).toContain('outline: 2px solid var(--et-focus)')
  })

  it('should 只在标题真的被截断时才让尾部渐隐 when 标题溢出', () => {
    const title = ruleBody(componentsBlock, '.et-tab-title[data-truncated="true"]')
    expect(title, '缺少 .et-tab-title[data-truncated="true"] 规则').not.toBeNull()
    expect(title).toContain('mask-image: linear-gradient')
    // 基础态不能带 mask：否则没溢出的标题右侧也会被渐隐吃掉一截
    expect(ruleBody(componentsBlock, '.et-tab-title')).toBeNull()
  })

  it('should 给固定图标一个不参与 flex 伸缩的基础态 when 固定标签', () => {
    const pin = ruleBody(componentsBlock, '.et-pin')
    expect(pin, '缺少 .et-pin 规则').not.toBeNull()
    expect(pin).toContain('flex: none')
  })

  it('should 提供 14px / 1.5px 的 spinner 与 et-spin 关键帧 when 标签加载中', () => {
    const spinner = ruleBody(componentsBlock, '.et-spinner')
    expect(spinner, '缺少 .et-spinner 规则').not.toBeNull()
    expect(spinner).toContain('width: 14px')
    expect(spinner).toContain('height: 14px')
    expect(spinner).toContain('border: 1.5px solid')
    expect(spinner).toContain('animation: et-spin 1s linear infinite')
    expect(code).toContain('@keyframes et-spin')
    expect(code).toContain('@keyframes et-pop')
    expect(code).toContain('@keyframes et-fade-up')
  })

  it('should 用 --et-progress 驱动进度条宽度并带渐变 when 显示进度', () => {
    const progress = ruleBody(componentsBlock, '.et-progress')
    expect(progress, '缺少 .et-progress 规则').not.toBeNull()
    expect(progress).toContain('width: calc(var(--et-progress, 0) * 100%)')
    expect(progress).toContain('background-image: linear-gradient')
  })

  it('should 给分隔条 1px 细线 + 6px 命中区并支持 col 变体 when 分屏', () => {
    const row = componentRules.find(r => r.selector.includes('[data-dir="row"]'))
    expect(row, '缺少 data-dir="row" 命中区规则').toBeDefined()
    // 命中区宽度走 --et-gutter-size（默认 6px）
    expect(row!.body).toContain('width: var(--et-gutter-size, 6px)')
    const col = componentRules.find(r => r.selector === '.et-gutter[data-dir="col"]')
    expect(col, '缺少 data-dir="col" 命中区规则').toBeDefined()
    expect(col!.body).toContain('height: var(--et-gutter-size, 6px)')
    const line = ruleBody(componentsBlock, '.et-gutter::after')
    expect(line, '缺少 .et-gutter::after 细线规则').not.toBeNull()
    expect(line).toContain('width: 1px')
    expect(componentsBlock).toContain('.et-gutter[data-dir="col"]::after')
  })

  it('should 给拖拽反馈加过渡 when 幽灵 / 落点 / 指示线出现', () => {
    for (const sel of ['.et-ghost', '.et-drop-zone', '.et-insert-line']) {
      const body = ruleBody(componentsBlock, sel)
      expect(body, `${sel} 缺少规则`).not.toBeNull()
      expect(body, `${sel} 缺少 transition`).toContain('transition')
    }
    // 幽灵跟随指针，不能给 transform 加过渡（会滞后）
    expect(ruleBody(componentsBlock, '.et-ghost')).not.toContain('transform')
  })

  it('should 降级非焦点面板 when data-active="false"', () => {
    expect(componentsBlock).toContain('.et-pane[data-active="false"] > .et-strip')
    expect(componentsBlock).toContain('var(--et-pane-inactive-opacity')
  })

  it('should 处理侧栏布局差异 when data-layout="side"', () => {
    expect(componentsBlock).toContain('.et-root[data-layout="side"] .et-tab + .et-tab::before')
    expect(componentsBlock).toContain('.et-strip[data-layout="side"] .et-tab + .et-tab::before')
  })

  it('should 尊重减弱动态效果 when prefers-reduced-motion', () => {
    const rm = ruleBody(componentsBlock, '@media (prefers-reduced-motion: reduce)')
    expect(rm, '缺少 prefers-reduced-motion 规则').not.toBeNull()
    expect(rm).toContain('transition-duration: .01ms !important')
    expect(rm).toContain('animation-duration: .01ms !important')
    // 作用域必须限定在库自己的元素上，不能碰宿主
    expect(rm).toContain('.et-root')
    expect(rm).not.toMatch(/^\s*\*\s*,/m)
  })

  it('should 只在 reduced-motion 里使用 !important when 写状态规则', () => {
    const rm = ruleBody(componentsBlock, '@media (prefers-reduced-motion: reduce)') ?? ''
    expect(rm).toContain('!important')
    const withoutRm = componentsBlock.replace(rm, '')
    expect(withoutRm).not.toContain('!important')
  })

  it('should 保证 hidden 属性生效 when 没有 preflight', () => {
    expect(componentsBlock).toContain('.et-content[hidden] { display: none; }')
    expect(componentsBlock).toContain('.et-insert-line[hidden]')
    expect(componentsBlock).toContain('.et-drop-zone[hidden]')
    expect(componentsBlock).toContain('.et-ghost[hidden]')
  })

  it('should 不写激活标签的底色 / 字重 / 阴影 when 交给 dom 层的 aria-selected: 变体', () => {
    // 状态覆盖基础态必须由工具类表达（utilities 在 components 之后，会覆盖 components）
    expect(componentsBlock).not.toMatch(/\.et-tab\[aria-selected="true"\]\s*\{/)
    expect(componentsBlock).not.toContain('aria-selected:bg-content')
    expect(componentsBlock).not.toContain('group-aria-selected:')
  })

  it('should 不给关闭按钮写可见性状态 when 交给 dom 层的 group-* 变体', () => {
    const close = ruleBody(componentsBlock, '.et-close')
    expect(close, '缺少 .et-close 规则').not.toBeNull()
    expect(close).not.toContain('opacity')
  })
})
