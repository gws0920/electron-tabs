/**
 * core/ids · 确定性 id 生成
 *
 * id 形如 `t1` / `p1` / `s1`，由注入式计数器产生，**不使用** `Math.random` / `Date.now`，
 * 因此同一串命令在任何机器、任何时刻都会得到同一份快照（可复现、可回放、AI 可引用）。
 *
 * 零 DOM 依赖。
 */

import type { PaneId, SplitId, TabId } from '../types'

/** id 前缀，缺省为 `t` / `p` / `s` */
export interface IdPrefix {
  tab?: string
  pane?: string
  split?: string
}

/** 三类计数器当前值 */
export interface IdCounters {
  tab: number
  pane: number
  split: number
}

const DEFAULT_PREFIX: Required<IdPrefix> = { tab: 't', pane: 'p', split: 's' }

export class IdFactory {
  private readonly prefix: Required<IdPrefix>
  private tab = 0
  private pane = 0
  private split = 0

  constructor(prefix: IdPrefix = {}, counters: Partial<IdCounters> = {}) {
    const p = prefix ?? {}
    this.prefix = {
      tab: nonEmpty(p.tab, DEFAULT_PREFIX.tab),
      pane: nonEmpty(p.pane, DEFAULT_PREFIX.pane),
      split: nonEmpty(p.split, DEFAULT_PREFIX.split),
    }
    this.tab = toCount(counters.tab)
    this.pane = toCount(counters.pane)
    this.split = toCount(counters.split)
  }

  /** 下一个标签 id（`t1` / `t2` …） */
  nextTab(): TabId {
    this.tab += 1
    return `${this.prefix.tab}${this.tab}`
  }

  /** 下一个面板 id（`p1` / `p2` …） */
  nextPane(): PaneId {
    this.pane += 1
    return `${this.prefix.pane}${this.pane}`
  }

  /** 下一个分屏 id（`s1` / `s2` …） */
  nextSplit(): SplitId {
    this.split += 1
    return `${this.prefix.split}${this.split}`
  }

  /**
   * 占用一个已存在的 id（`restore` 用）：计数器只会前进，不会后退，
   * 保证后续新生成的 id 不会与快照里已有的 id 撞车。
   */
  reserve(id: string): void {
    if (typeof id !== 'string' || id === '') return
    const hit = this.parse(id)
    if (!hit) return
    if (hit.kind === 'tab') this.tab = Math.max(this.tab, hit.n)
    else if (hit.kind === 'pane') this.pane = Math.max(this.pane, hit.n)
    else this.split = Math.max(this.split, hit.n)
  }

  /** 批量占用 id */
  reserveAll(ids: Iterable<string>): void {
    for (const id of ids) this.reserve(id)
  }

  /** 计数器归零（仅测试用） */
  reset(): void {
    this.tab = 0
    this.pane = 0
    this.split = 0
  }

  /** 当前计数器的副本 */
  counters(): IdCounters {
    return { tab: this.tab, pane: this.pane, split: this.split }
  }

  /** 解析 `前缀+数字` 形式的 id；不匹配任何前缀时返回 null */
  private parse(id: string): { kind: keyof IdCounters; n: number } | null {
    const kinds: Array<keyof IdCounters> = ['tab', 'pane', 'split']
    for (const kind of kinds) {
      const prefix = this.prefix[kind]
      if (!id.startsWith(prefix)) continue
      const rest = id.slice(prefix.length)
      if (!/^\d+$/.test(rest)) continue
      const n = Number(rest)
      if (Number.isSafeInteger(n) && n > 0) return { kind, n }
    }
    return null
  }
}

/** 便捷工厂 */
export function createIdFactory(prefix?: IdPrefix): IdFactory {
  return new IdFactory(prefix)
}

function nonEmpty(value: string | undefined, fallback: string): string {
  return typeof value === 'string' && value !== '' ? value : fallback
}

function toCount(value: number | undefined): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0
}
