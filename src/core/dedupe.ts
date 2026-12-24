/**
 * core/dedupe · 「已打开则复用」的去重键
 *
 * 默认键 = `pathname + search + hash`（去掉尾部斜杠），相对 URL 用内部基址
 * `https://et.local` 归一化，因此 `/a?x=1` 与 `https://et.local/a?x=1` 视为同一个标签。
 *
 * - `DedupeOptions` 可以关掉 hash / query / 尾部斜杠的处理；
 * - 自定义 `DedupeFn` 完全接管（返回 `null` 表示该标签不参与去重）；
 * - `false` 关闭去重（`createDedupeKey` 返回 `null`）。
 *
 * 约定：**没有 url（`undefined` / 空串）的标签永远不参与去重**，即使传了自定义函数，
 * 避免「纯静态标签」被误合并成一个。
 *
 * 零 DOM 依赖。
 */

import type { DedupeFn, DedupeOptions, TabState } from '../types'

/** 相对 URL 的归一化基址（仅用于解析，不会被当作真实站点） */
export const DEDUPE_BASE = 'https://et.local'

/**
 * 把 url 归一化成去重键；空 url 返回 `null`（不参与去重）。
 * 解析失败（如 `http://`）时退化为「去掉首尾空白的原串」，保证不抛异常。
 */
export function normalizeUrl(url: string, options: DedupeOptions = {}): string | null {
  if (typeof url !== 'string') return null
  const raw = url.trim()
  if (raw === '') return null

  const ignoreHash = options?.ignoreHash === true
  const ignoreQuery = options?.ignoreQuery === true
  const trimTrailingSlash = options?.trimTrailingSlash !== false

  let parsed: URL
  try {
    parsed = new URL(raw, DEDUPE_BASE)
  } catch {
    return raw
  }

  let pathname = parsed.pathname
  if (trimTrailingSlash && pathname.length > 1) {
    pathname = pathname.replace(/\/+$/, '')
    if (pathname === '') pathname = '/'
  }

  return `${pathname}${ignoreQuery ? '' : parsed.search}${ignoreHash ? '' : parsed.hash}`
}

/** 默认去重键：完整 URL（pathname + search + hash，去掉尾部斜杠） */
export const defaultDedupeKey: DedupeFn = (url, tab) => {
  const source = typeof url === 'string' && url !== '' ? url : (tab?.url ?? '')
  return normalizeUrl(source)
}

/**
 * 把 store 的 `dedupe` 配置解析成一个去重键函数：
 * - `false` → `null`（关闭去重）；
 * - 函数 → 包一层安全壳（抛错 / 非字符串 / 空 url 都退化为 `null`）；
 * - 对象 / `undefined` / 其它非法值 → 默认实现（带 `DedupeOptions`）。
 */
export function createDedupeKey(config?: DedupeFn | DedupeOptions | false): DedupeFn | null {
  if (config === false) return null
  if (typeof config === 'function') {
    return (url, tab) => {
      const source = typeof url === 'string' && url !== '' ? url : (tab?.url ?? '')
      if (typeof source !== 'string' || source === '') return null
      try {
        const key = config(source, tab)
        return typeof key === 'string' && key !== '' ? key : null
      } catch {
        return null
      }
    }
  }
  const options: DedupeOptions = config && typeof config === 'object' ? config : {}
  return (url, tab) => {
    const source = typeof url === 'string' && url !== '' ? url : (tab?.url ?? '')
    return normalizeUrl(source, options)
  }
}

/** 内部工具：判断一个标签是否有可用于去重的 url */
export function hasDedupeUrl(tab: Pick<TabState, 'url'> | null | undefined): boolean {
  return typeof tab?.url === 'string' && tab.url !== ''
}
