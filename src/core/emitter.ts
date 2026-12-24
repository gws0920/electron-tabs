/**
 * core/emitter · 极简类型化事件总线
 *
 * - 监听器按注册顺序同步调用；
 * - 同一个函数重复注册只算一次（Set 语义）；
 * - **单个监听器抛错不会影响其它监听器**，错误交给 `onError`（默认 `console.error`），
 *   这样「先改状态 → 发语义事件 → 最后发 change」的顺序不会被宿主监听器打断；
 * - 零 DOM 依赖。
 */

export type EmitterListener<M, K extends keyof M> = (detail: M[K]) => void

export type EmitterErrorHandler<M> = (error: unknown, type: keyof M) => void

type AnyListener = (detail: never) => void

export class Emitter<M extends object> {
  private readonly listeners = new Map<keyof M, Set<AnyListener>>()
  private readonly onError: EmitterErrorHandler<M>

  constructor(onError?: EmitterErrorHandler<M>) {
    this.onError =
      typeof onError === 'function'
        ? onError
        : (error, type) => {
            // eslint-disable-next-line no-console
            console.error(`[electron-tabs] listener for "${String(type)}" threw:`, error)
          }
  }

  /** 注册监听器，返回取消订阅函数（可重复调用） */
  on<K extends keyof M>(type: K, listener: EmitterListener<M, K>): () => void {
    if (typeof listener !== 'function') return () => {}
    let set = this.listeners.get(type)
    if (!set) {
      set = new Set<AnyListener>()
      this.listeners.set(type, set)
    }
    const stored = listener as unknown as AnyListener
    set.add(stored)
    return () => {
      this.off(type, listener)
    }
  }

  /** 取消订阅；未注册过也不会抛错 */
  off<K extends keyof M>(type: K, listener: EmitterListener<M, K>): void {
    const set = this.listeners.get(type)
    if (!set) return
    set.delete(listener as unknown as AnyListener)
    if (set.size === 0) this.listeners.delete(type)
  }

  /** 同步派发事件；监听器抛错被隔离 */
  emit<K extends keyof M>(type: K, detail: M[K]): void {
    const set = this.listeners.get(type)
    if (!set || set.size === 0) return
    // 复制一份，允许监听器在回调里增删监听器
    for (const listener of [...set]) {
      try {
        ;(listener as unknown as EmitterListener<M, K>)(detail)
      } catch (error) {
        this.report(error, type)
      }
    }
  }

  /** 某类事件当前的监听器数量 */
  count<K extends keyof M>(type: K): number {
    return this.listeners.get(type)?.size ?? 0
  }

  /** 清空所有监听器 */
  clear(): void {
    this.listeners.clear()
  }

  private report(error: unknown, type: keyof M): void {
    try {
      this.onError(error, type)
    } catch {
      // 错误处理器本身抛错时静默忽略，绝不影响状态提交
    }
  }
}
