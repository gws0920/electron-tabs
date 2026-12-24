/**
 * 动画工具：FLIP 重排 + WAAPI 入场 / 折叠 / 淡入淡出。
 *
 * 铁律：
 *  - 动画只做视觉，**不阻塞状态提交**（调用方先提交状态，再调这里的函数）；
 *  - `prefers-reduced-motion` 或 `animate=false` 时全部降级为瞬时；
 *  - 曲线默认取 `--et-ease`（宿主可覆盖），读不到时退回内置常量。
 */

/** 内置默认曲线（与 `--et-ease` 的默认值一致） */
export const ET_EASE = 'cubic-bezier(.25, .46, .45, .94)'
/** 默认时长（ms）：FLIP / 入场 / 折叠 */
export const DEFAULT_DURATION = 160
/** 淡入淡出时长（ms） */
export const FADE_DURATION = 120

/* ------------------------------------------------------------------ */
/* 开关                                                                */
/* ------------------------------------------------------------------ */

/** 系统是否开启了「减弱动态效果」 */
export function prefersReducedMotion(): boolean {
  const scope =
    typeof window !== 'undefined'
      ? (window as unknown as { matchMedia?: (q: string) => MediaQueryList })
      : (globalThis as unknown as { matchMedia?: (q: string) => MediaQueryList })
  const mm = scope?.matchMedia
  if (typeof mm !== 'function') return false
  try {
    return mm('(prefers-reduced-motion: reduce)').matches === true
  } catch {
    return false
  }
}

/**
 * 某个元素（及其祖先）上是否允许动画。
 *
 * 判定顺序：系统「减弱动态效果」→ 自身或祖先上的 `animate="false"` /
 * `data-animate="false"` → 元素上的 `animate` / `options.animate` 属性为 `false`。
 * `root` 为 `null` 时退回 `document.documentElement`。
 */
export function animateEnabled(root: HTMLElement | null): boolean {
  if (prefersReducedMotion()) return false
  let node: Element | null =
    root ?? (typeof document !== 'undefined' ? document.documentElement : null)
  while (node) {
    const getAttr = node.getAttribute
    if (typeof getAttr === 'function') {
      if (node.getAttribute('animate') === 'false') return false
      if (node.getAttribute('data-animate') === 'false') return false
    }
    if ((node as { animate?: unknown }).animate === false) return false
    const options = (node as { options?: { animate?: unknown } }).options
    if (options && options.animate === false) return false
    node = node.parentElement
  }
  return true
}

/* ------------------------------------------------------------------ */
/* 内部工具                                                            */
/* ------------------------------------------------------------------ */

/** FLIP 的 key：优先 `data-flip`，其次 `data-tab`，最后 `id` */
function flipKey(el: Element): string {
  return el.getAttribute('data-flip') ?? el.getAttribute('data-tab') ?? el.id ?? ''
}

function indexByKey(root: HTMLElement): Map<string, HTMLElement> {
  const out = new Map<string, HTMLElement>()
  root.querySelectorAll<HTMLElement>('[data-flip], [data-tab], [id]').forEach(node => {
    const key = flipKey(node)
    if (key && !out.has(key)) out.set(key, node)
  })
  return out
}

/** 读 `--et-ease`；读不到（jsdom / 宿主未引入样式）时退回内置常量 */
function readEasing(el: Element | null): string {
  if (el && typeof getComputedStyle === 'function') {
    try {
      const value = getComputedStyle(el).getPropertyValue('--et-ease').trim()
      if (value) return value
    } catch {
      // 忽略：退回默认曲线
    }
  }
  return ET_EASE
}

type AnimateFn = (keyframes: Keyframe[], options?: KeyframeAnimationOptions) => Animation

function startAnimation(
  el: Element,
  keyframes: Keyframe[],
  options: KeyframeAnimationOptions,
): Animation | null {
  const fn = (el as Element & { animate?: AnimateFn }).animate
  if (typeof fn !== 'function') return null
  try {
    return fn.call(el, keyframes, options)
  } catch {
    return null
  }
}

/** 去掉浮点噪声，保证 transform 字符串稳定 */
const px = (v: number): string => String(Math.round(v * 100) / 100)

/* ------------------------------------------------------------------ */
/* FLIP                                                                */
/* ------------------------------------------------------------------ */

/** 在状态变更**之前**记录一批元素的包围盒 */
export function captureFlip(root: HTMLElement, selector: string): Map<string, DOMRect> {
  const out = new Map<string, DOMRect>()
  root.querySelectorAll(selector).forEach(node => {
    const key = flipKey(node)
    if (!key) return
    out.set(key, node.getBoundingClientRect())
  })
  return out
}

/** 在状态变更**之后**把元素从旧位置动画到新位置 */
export function playFlip(
  root: HTMLElement,
  before: Map<string, DOMRect>,
  opts: { duration?: number } = {},
): void {
  if (before.size === 0) return
  if (!animateEnabled(root)) return
  const now = indexByKey(root)
  const duration = opts.duration ?? DEFAULT_DURATION
  const easing = readEasing(root)
  for (const [key, from] of before) {
    const el = now.get(key)
    if (!el) continue // 元素已经离开 DOM：跳过，不报错
    const to = el.getBoundingClientRect()
    const dx = from.left - to.left
    const dy = from.top - to.top
    if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) continue
    startAnimation(
      el,
      [
        { transform: `translate(${px(dx)}px, ${px(dy)}px)` },
        { transform: 'translate(0, 0)' },
      ],
      { duration, easing },
    )
  }
}

/* ------------------------------------------------------------------ */
/* 入场 / 折叠 / 淡入淡出                                               */
/* ------------------------------------------------------------------ */

/** 入场：从小 + 透明弹到正常尺寸 */
export function playEnter(el: Element, opts: { duration?: number } = {}): void {
  if (!animateEnabled(el as HTMLElement)) return
  startAnimation(
    el,
    [
      { opacity: 0, transform: 'scale(.5)' },
      { opacity: 1, transform: 'none' },
    ],
    { duration: opts.duration ?? DEFAULT_DURATION, easing: readEasing(el) },
  )
}

/**
 * 关闭折叠：把元素沿标签条方向压到 0，动画结束后回调 `done`。
 * 动画被禁用（或环境不支持 WAAPI）时**同步**回调，绝不阻塞状态提交。
 */
export function playCollapse(
  el: Element,
  done: () => void,
  opts: { duration?: number } = {},
): void {
  const node = el as HTMLElement
  const style = node.style
  if (!animateEnabled(node)) {
    done()
    return
  }
  const vertical = typeof el.closest === 'function' && el.closest('[data-layout="side"]') !== null
  const rect = el.getBoundingClientRect()
  const sizeProp = vertical ? 'height' : 'width'
  const from = vertical ? rect.height : rect.width
  const prevOverflow = style ? style.overflow : ''
  if (style) style.overflow = 'hidden'
  const anim = startAnimation(
    el,
    [
      { [sizeProp]: `${px(from)}px`, opacity: 1 },
      { [sizeProp]: '0px', opacity: 0 },
    ],
    { duration: opts.duration ?? DEFAULT_DURATION, easing: readEasing(el) },
  )
  if (!anim) {
    if (style) style.overflow = prevOverflow
    done()
    return
  }
  anim.onfinish = () => {
    if (style) style.overflow = prevOverflow
    anim.onfinish = null
    done()
  }
}

/** 淡入淡出到指定不透明度；最终值始终写进行内样式，动画只负责过渡 */
export function fade(el: Element, to: number, opts: { duration?: number } = {}): void {
  const node = el as HTMLElement
  const style = node.style
  const target = String(to)
  if (!animateEnabled(node)) {
    if (style) style.opacity = target
    return
  }
  let from = style?.opacity ?? ''
  if (!from && typeof getComputedStyle === 'function') {
    try {
      from = getComputedStyle(el).opacity
    } catch {
      from = ''
    }
  }
  if (style) style.opacity = target
  startAnimation(
    el,
    [{ opacity: from || '1' }, { opacity: target }],
    { duration: opts.duration ?? FADE_DURATION, easing: readEasing(el) },
  )
}
