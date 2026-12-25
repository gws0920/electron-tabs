/**
 * 默认图标渲染 + `renderers.icon` 兜底。
 *
 * 优先级：`renderers.icon` → 默认图标（图片 URL / emoji 字符 / 标题首字母头像）。
 * 渲染器返回 `null` 表示「不渲染图标」；渲染器抛错时退回默认图标，
 * 避免一个图标渲染器打挂整条标签条。
 */

import type { IconRenderContext, TabState, TabsRenderers } from '../types'
import { esc } from './html'

/** 默认图标尺寸（px） */
export const DEFAULT_ICON_SIZE = 16

/** 形如 `/a.png`、`./a.svg`、`https://x/a.webp?x=1` 的都当图片处理 */
const IMAGE_EXT = /\.(png|jpe?g|gif|svg|webp|avif|ico|bmp)(\?.*)?(#.*)?$/i
const URL_PREFIX = /^(https?:\/\/|data:image\/|file:\/\/|\/|\.{1,2}\/)/i

/** 判断 `tab.icon` 是不是图片地址（决定渲染 `<img>` 还是字符） */
export function isImageUrl(value: string): boolean {
  if (typeof value !== 'string') return false
  const v = value.trim()
  if (!v) return false
  if (URL_PREFIX.test(v)) return true
  return IMAGE_EXT.test(v)
}

/** 取标题的第一个非空白字符（大写），用于字母头像 */
function firstChar(title: unknown): string {
  if (typeof title !== 'string') return ''
  const trimmed = title.trim()
  if (!trimmed) return ''
  const ch = [...trimmed][0] ?? ''
  return ch.toUpperCase()
}

/** 默认图标：图片 URL → `<img>`；emoji / 字符 → 字符 span；没有 icon → 标题首字母头像 */
function defaultIcon(tab: TabState, size: number): string | null {
  const icon = typeof tab.icon === 'string' ? tab.icon.trim() : ''
  if (icon) {
    if (isImageUrl(icon)) {
      return (
        `<img class="et-tab-icon-img block shrink-0 object-contain" src="${esc(icon)}" alt=""` +
        ` width="${size}" height="${size}" style="width:${size}px;height:${size}px">`
      )
    }
    return (
      `<span class="et-tab-icon-glyph block shrink-0 text-center leading-none"` +
      ` style="width:${size}px;height:${size}px;line-height:${size}px">${esc(icon)}</span>`
    )
  }
  const ch = firstChar(tab.title)
  if (!ch) return null
  return (
    `<span class="et-tab-icon-letter flex shrink-0 items-center justify-center rounded-full bg-sunken text-ink-2"` +
    ` style="width:${size}px;height:${size}px;font-size:${Math.round(size * 0.62)}px">${esc(ch)}</span>`
  )
}

/**
 * 渲染一个标签的图标。
 *
 * @returns HTML 字符串、DOM 节点，或 `null`（不渲染图标）
 */
export function renderIcon(
  tab: TabState,
  ctx: IconRenderContext,
  renderers?: TabsRenderers,
): string | Node | null {
  const size = Number.isFinite(ctx?.size) && ctx.size > 0 ? ctx.size : DEFAULT_ICON_SIZE
  const renderer = renderers?.icon
  if (typeof renderer === 'function') {
    try {
      const out = renderer({ tab, size })
      if (out === null) return null
      if (out !== undefined) return out
    } catch {
      // 渲染器抛错：退回默认图标，标签条本身不能因此不渲染
    }
  }
  return defaultIcon(tab, size)
}

/** 关闭按钮图标（继承 currentColor，尺寸由按钮的类名控制） */
export const CLOSE_ICON_SVG =
  '<svg class="block h-3 w-3" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg>'

/** 新建标签按钮图标 */
export const PLUS_ICON_SVG =
  '<svg class="block h-3 w-3" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><path d="M8 3v10M3 8h10"/></svg>'

/** 固定标签右侧的图钉图标（hover / 聚焦时由 dom 层换成关闭按钮） */
export const PIN_ICON_SVG =
  '<svg class="block h-3 w-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 1 1 0 0 0 1-1V4a1 1 0 0 0-1-1H4a1 1 0 0 0-1 1v1a1 1 0 0 0 1 1 1 1 0 0 1 1 1z"/></svg>'
