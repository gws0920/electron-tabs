import { describe, expect, it, vi } from 'vitest'
import { Emitter } from '../../src/core/emitter'

interface TestMap {
  ping: { n: number }
  pong: { s: string }
}

describe('Emitter', () => {
  it('should call listeners in registration order when an event is emitted', () => {
    const emitter = new Emitter<TestMap>()
    const log: string[] = []
    emitter.on('ping', d => log.push(`a${d.n}`))
    emitter.on('ping', d => log.push(`b${d.n}`))
    emitter.emit('ping', { n: 1 })
    expect(log).toEqual(['a1', 'b1'])
  })

  it('should pass the detail object to listeners when an event is emitted', () => {
    const emitter = new Emitter<TestMap>()
    const spy = vi.fn()
    emitter.on('pong', spy)
    emitter.emit('pong', { s: 'x' })
    expect(spy).toHaveBeenCalledWith({ s: 'x' })
  })

  it('should not call listeners of other types when an event is emitted', () => {
    const emitter = new Emitter<TestMap>()
    const spy = vi.fn()
    emitter.on('ping', spy)
    emitter.emit('pong', { s: 'x' })
    expect(spy).not.toHaveBeenCalled()
  })

  it('should return an unsubscribe function when on is called', () => {
    const emitter = new Emitter<TestMap>()
    const spy = vi.fn()
    const off = emitter.on('ping', spy)
    emitter.emit('ping', { n: 1 })
    off()
    emitter.emit('ping', { n: 2 })
    expect(spy).toHaveBeenCalledTimes(1)
  })

  it('should not throw when the unsubscribe function is called twice', () => {
    const emitter = new Emitter<TestMap>()
    const off = emitter.on('ping', () => {})
    off()
    expect(() => off()).not.toThrow()
  })

  it('should stop calling a listener when off is called', () => {
    const emitter = new Emitter<TestMap>()
    const spy = vi.fn()
    emitter.on('ping', spy)
    emitter.off('ping', spy)
    emitter.emit('ping', { n: 1 })
    expect(spy).not.toHaveBeenCalled()
  })

  it('should not throw when off is called with an unknown listener', () => {
    const emitter = new Emitter<TestMap>()
    expect(() => emitter.off('ping', () => {})).not.toThrow()
    expect(() => emitter.off('nope' as keyof TestMap, () => {})).not.toThrow()
  })

  it('should register a listener only once when the same function is added twice', () => {
    const emitter = new Emitter<TestMap>()
    const spy = vi.fn()
    emitter.on('ping', spy)
    emitter.on('ping', spy)
    emitter.emit('ping', { n: 1 })
    expect(spy).toHaveBeenCalledTimes(1)
  })

  it('should not throw when an event without listeners is emitted', () => {
    const emitter = new Emitter<TestMap>()
    expect(() => emitter.emit('ping', { n: 1 })).not.toThrow()
  })

  it('should keep calling the remaining listeners when one listener throws', () => {
    const errors: unknown[] = []
    const emitter = new Emitter<TestMap>(err => errors.push(err))
    const spy = vi.fn()
    emitter.on('ping', () => {
      throw new Error('boom')
    })
    emitter.on('ping', spy)
    expect(() => emitter.emit('ping', { n: 1 })).not.toThrow()
    expect(spy).toHaveBeenCalledTimes(1)
    expect(errors).toHaveLength(1)
  })

  it('should report the failing event type to the error handler when a listener throws', () => {
    const seen: Array<[unknown, string]> = []
    const emitter = new Emitter<TestMap>((err, type) => seen.push([err, String(type)]))
    emitter.on('pong', () => {
      throw new Error('boom')
    })
    emitter.emit('pong', { s: 'x' })
    expect(seen).toHaveLength(1)
    expect(seen[0][1]).toBe('pong')
  })

  it('should not throw when a listener unsubscribes itself during emit', () => {
    const emitter = new Emitter<TestMap>()
    const spy = vi.fn()
    const off = emitter.on('ping', () => off())
    emitter.on('ping', spy)
    expect(() => emitter.emit('ping', { n: 1 })).not.toThrow()
    expect(spy).toHaveBeenCalledTimes(1)
  })

  it('should report the number of listeners when count is called', () => {
    const emitter = new Emitter<TestMap>()
    expect(emitter.count('ping')).toBe(0)
    const off = emitter.on('ping', () => {})
    emitter.on('ping', () => {})
    expect(emitter.count('ping')).toBe(2)
    off()
    expect(emitter.count('ping')).toBe(1)
  })

  it('should drop every listener when clear is called', () => {
    const emitter = new Emitter<TestMap>()
    const spy = vi.fn()
    emitter.on('ping', spy)
    emitter.on('pong', spy)
    emitter.clear()
    emitter.emit('ping', { n: 1 })
    emitter.emit('pong', { s: 'x' })
    expect(spy).not.toHaveBeenCalled()
    expect(emitter.count('ping')).toBe(0)
  })

  it('should ignore non-function listeners when on is called', () => {
    const emitter = new Emitter<TestMap>()
    const off = emitter.on('ping', undefined as unknown as () => void)
    expect(typeof off).toBe('function')
    expect(emitter.count('ping')).toBe(0)
    expect(() => emitter.emit('ping', { n: 1 })).not.toThrow()
  })
})
