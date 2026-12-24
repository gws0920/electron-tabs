/**
 * dom 层无状态工具：HTML 转义、类名拼装、内容写入。
 *
 * 约定：
 *  - 类名一律「追加」而不是替换（见 docs/THEMING.md §3），`setClassNames` 会保留
 *    元素上不属于库管理的其它类名（宿主自己加的类不会被打扫掉）；
 *  - 所有类名都必须是**完整字面量**（Tailwind 只扫描字面量），本文件不拼动态类名。
 */

/* ------------------------------------------------------------------ */
/* 转义                                                                */
/* ------------------------------------------------------------------ */

const ESCAPE_MAP: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
}

/** HTML 转义：`null` / `undefined` → 空串，其余按 `String()` 处理 */
export function esc(s: unknown): string {
  if (s === null || s === undefined) return ''
  return String(s).replace(/[&<>"']/g, ch => ESCAPE_MAP[ch] as string)
}

/* ------------------------------------------------------------------ */
/* 类名                                                                */
/* ------------------------------------------------------------------ */

/** 拼类名：忽略 falsy，去掉重复 token，空白归一 */
export function cls(...parts: Array<string | false | null | undefined>): string {
  const out: string[] = []
  const seen = new Set<string>()
  for (const part of parts) {
    if (!part) continue
    for (const token of String(part).split(/\s+/)) {
      if (!token || seen.has(token)) continue
      seen.add(token)
      out.push(token)
    }
  }
  return out.join(' ')
}

/** 记录每个元素上「由库管理」的类名，用于增量替换而不误删宿主的类 */
const MANAGED = new WeakMap<Element, Set<string>>()

/**
 * 把「库自带类名 + 追加类名」写回元素。
 *
 * 追加语义：`extra` 拼在 `base` 之后，绝不替换 `.et-*` 结构钩子；
 * 同时只清理本函数上一次写进去、这次不再需要的类，宿主自己加的类原样保留。
 */
export function setClassNames(el: Element, base: string, extra?: string | null): void {
  const next = new Set(cls(base, extra ?? undefined).split(' ').filter(Boolean))
  const prev = MANAGED.get(el)
  if (prev) {
    for (const token of prev) if (!next.has(token)) el.classList.remove(token)
  }
  for (const token of next) if (!el.classList.contains(token)) el.classList.add(token)
  MANAGED.set(el, next)
}

/* ------------------------------------------------------------------ */
/* 内容                                                                */
/* ------------------------------------------------------------------ */

/** 把 HTML 字符串解析成 DocumentFragment（不执行脚本） */
export function toFragment(html: string): DocumentFragment {
  const tpl = document.createElement('template')
  tpl.innerHTML = html
  return tpl.content
}

/** 把 `string | Node` 归一成单个元素；字符串里没有元素时返回 `null` */
export function toElement(value: string | Node): Element | null {
  if (typeof value !== 'string') {
    return value.nodeType === 1 ? (value as Element) : null
  }
  const tpl = document.createElement('template')
  tpl.innerHTML = value
  return tpl.content.firstElementChild
}

/** 清空容器后写入新内容：`null` / `undefined` 表示只清空 */
export function setContent(el: Element, value: string | Node | null | undefined): void {
  el.textContent = ''
  if (value === null || value === undefined) return
  if (typeof value === 'string') {
    el.appendChild(toFragment(value))
    return
  }
  el.appendChild(value)
}
