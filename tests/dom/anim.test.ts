import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  ET_EASE,
  animateEnabled,
  captureFlip,
  fade,
  playCollapse,
  playEnter,
  playFlip,
  prefersReducedMotion,
} from '../../src/dom/anim'

/** 造一个带固定包围盒的元素（jsdom 的 getBoundingClientRect 全是 0） */
const box = (left: number, top = 0, width = 100, height = 34): HTMLElement => {
  const el = document.createElement('div')
  el.getBoundingClientRect = () => new DOMRect(left, top, width, height)
  return el
}

const reducedMotion = (on: boolean): void => {
  vi.spyOn(window, 'matchMedia').mockImplementation(
    (query: string) =>
      ({
        matches: on && query.includes('prefers-reduced-motion'),
        media: query,
        onchange: null,
        addListener() {},
        removeListener() {},
        addEventListener() {},
        removeEventListener() {},
        dispatchEvent: () => false,
      }) as unknown as MediaQueryList,
  )
}

/** 记录 animate 调用，并在微任务里触发 onfinish（与 tests/setup.ts 的存根行为一致） */
const spyAnimate = () =>
  vi.spyOn(Element.prototype, 'animate').mockImplementation(() => {
    const anim = {
      onfinish: null as null | (() => void),
      cancel() {},
      finish() {},
      pause() {},
      play() {},
    }
    queueMicrotask(() => anim.onfinish?.())
    return anim as unknown as Animation
  })

const tick = (): Promise<void> => new Promise(resolve => setTimeout(resolve, 0))

afterEach(() => {
  document.body.innerHTML = ''
})

describe('anim · prefersReducedMotion', () => {
  it('should report false when the media query does not match', () => {
    reducedMotion(false)
    expect(prefersReducedMotion()).toBe(false)
  })

  it('should report true when the user asked for reduced motion', () => {
    reducedMotion(true)
    expect(prefersReducedMotion()).toBe(true)
  })

  it('should report false when matchMedia is unavailable', () => {
    const original = window.matchMedia
    // @ts-expect-error —— 故意制造「没有 matchMedia」的环境
    window.matchMedia = undefined
    expect(prefersReducedMotion()).toBe(false)
    window.matchMedia = original
  })
})

describe('anim · animateEnabled', () => {
  it('should enable animations when nothing opts out', () => {
    reducedMotion(false)
    const el = box(0)
    document.body.appendChild(el)
    expect(animateEnabled(el)).toBe(true)
  })

  it('should disable animations when the user asked for reduced motion', () => {
    reducedMotion(true)
    const el = box(0)
    document.body.appendChild(el)
    expect(animateEnabled(el)).toBe(false)
  })

  it('should disable animations when the element itself carries animate="false"', () => {
    reducedMotion(false)
    const el = box(0)
    el.setAttribute('animate', 'false')
    document.body.appendChild(el)
    expect(animateEnabled(el)).toBe(false)
  })

  it('should disable animations when an ancestor carries animate="false"', () => {
    reducedMotion(false)
    const parent = document.createElement('div')
    parent.setAttribute('data-animate', 'false')
    const el = box(0)
    parent.appendChild(el)
    document.body.appendChild(parent)
    expect(animateEnabled(el)).toBe(false)
  })

  it('should stay enabled when the element only carries a bare animate attribute', () => {
    reducedMotion(false)
    const el = box(0)
    el.setAttribute('animate', '')
    document.body.appendChild(el)
    expect(animateEnabled(el)).toBe(true)
  })

  it('should disable animations when the animate property is false', () => {
    reducedMotion(false)
    const el = box(0)
    ;(el as unknown as { animate: unknown }).animate = false
    document.body.appendChild(el)
    expect(animateEnabled(el)).toBe(false)
  })

  it('should fall back to the document element when root is null', () => {
    reducedMotion(false)
    expect(animateEnabled(null)).toBe(true)
    document.documentElement.setAttribute('animate', 'false')
    expect(animateEnabled(null)).toBe(false)
    document.documentElement.removeAttribute('animate')
  })
})

describe('anim · captureFlip / playFlip', () => {
  const buildRoot = (): HTMLElement => {
    const root = document.createElement('div')
    for (const [id, left] of [['t1', 0], ['t2', 100], ['t3', 200]] as const) {
      const el = box(left)
      el.setAttribute('data-tab', id)
      root.appendChild(el)
    }
    document.body.appendChild(root)
    return root
  }

  it('should key the captured rects by data-tab when capturing', () => {
    const root = buildRoot()
    const before = captureFlip(root, '.et-tab, [data-tab]')
    expect([...before.keys()]).toEqual(['t1', 't2', 't3'])
    expect(before.get('t2')?.left).toBe(100)
  })

  it('should skip elements without a key when capturing', () => {
    const root = document.createElement('div')
    root.appendChild(box(0))
    document.body.appendChild(root)
    expect(captureFlip(root, 'div').size).toBe(0)
  })

  it('should animate the delta when an element moved', () => {
    reducedMotion(false)
    const animate = spyAnimate()
    const root = buildRoot()
    const before = captureFlip(root, '[data-tab]')
    const t2 = root.querySelector('[data-tab="t2"]') as HTMLElement
    t2.getBoundingClientRect = () => new DOMRect(0, 0, 100, 34)
    playFlip(root, before)
    expect(animate).toHaveBeenCalledTimes(1)
    const [keyframes, options] = animate.mock.calls[0] as [Keyframe[], KeyframeAnimationOptions]
    expect(String(keyframes[0].transform)).toContain('translate(100px')
    expect(String(keyframes[1].transform)).toContain('translate(0')
    expect(typeof options.duration).toBe('number')
    expect(options.easing).toBe(ET_EASE)
  })

  it('should not animate when nothing moved', () => {
    reducedMotion(false)
    const animate = spyAnimate()
    const root = buildRoot()
    playFlip(root, captureFlip(root, '[data-tab]'))
    expect(animate).not.toHaveBeenCalled()
  })

  it('should not animate when animations are disabled', () => {
    reducedMotion(false)
    const animate = spyAnimate()
    const root = buildRoot()
    root.setAttribute('animate', 'false')
    const before = captureFlip(root, '[data-tab]')
    const t2 = root.querySelector('[data-tab="t2"]') as HTMLElement
    t2.getBoundingClientRect = () => new DOMRect(0, 0, 100, 34)
    playFlip(root, before)
    expect(animate).not.toHaveBeenCalled()
  })

  it('should not animate when the user asked for reduced motion', () => {
    reducedMotion(true)
    const animate = spyAnimate()
    const root = buildRoot()
    const before = captureFlip(root, '[data-tab]')
    const t2 = root.querySelector('[data-tab="t2"]') as HTMLElement
    t2.getBoundingClientRect = () => new DOMRect(0, 0, 100, 34)
    playFlip(root, before)
    expect(animate).not.toHaveBeenCalled()
  })

  it('should skip the elements that left the DOM when playing', () => {
    reducedMotion(false)
    const animate = spyAnimate()
    const root = buildRoot()
    const before = captureFlip(root, '[data-tab]')
    ;(root.querySelector('[data-tab="t2"]') as HTMLElement).remove()
    expect(() => playFlip(root, before)).not.toThrow()
    expect(animate).not.toHaveBeenCalled()
  })

  it('should honour an explicit duration when one is given', () => {
    reducedMotion(false)
    const animate = spyAnimate()
    const root = buildRoot()
    const before = captureFlip(root, '[data-tab]')
    const t1 = root.querySelector('[data-tab="t1"]') as HTMLElement
    t1.getBoundingClientRect = () => new DOMRect(300, 0, 100, 34)
    playFlip(root, before, { duration: 42 })
    const [, options] = animate.mock.calls[0] as [Keyframe[], KeyframeAnimationOptions]
    expect(options.duration).toBe(42)
  })
})

describe('anim · playEnter', () => {
  it('should animate from transparent when animations are enabled', () => {
    reducedMotion(false)
    const animate = spyAnimate()
    const el = box(0)
    document.body.appendChild(el)
    playEnter(el)
    expect(animate).toHaveBeenCalledTimes(1)
    const [keyframes] = animate.mock.calls[0] as [Keyframe[]]
    expect(keyframes[0].opacity).toBe(0)
  })

  it('should do nothing when animations are disabled', () => {
    reducedMotion(false)
    const animate = spyAnimate()
    const el = box(0)
    el.setAttribute('animate', 'false')
    document.body.appendChild(el)
    playEnter(el)
    expect(animate).not.toHaveBeenCalled()
  })

  it('should do nothing when the user asked for reduced motion', () => {
    reducedMotion(true)
    const animate = spyAnimate()
    const el = box(0)
    document.body.appendChild(el)
    playEnter(el)
    expect(animate).not.toHaveBeenCalled()
  })
})

describe('anim · playCollapse', () => {
  it('should animate and call done after the animation when animations are enabled', async () => {
    reducedMotion(false)
    const animate = spyAnimate()
    const el = box(0)
    document.body.appendChild(el)
    const done = vi.fn()
    playCollapse(el, done)
    expect(animate).toHaveBeenCalledTimes(1)
    expect(done).not.toHaveBeenCalled()
    await tick()
    expect(done).toHaveBeenCalledTimes(1)
  })

  it('should call done synchronously when animations are disabled', () => {
    reducedMotion(false)
    const animate = spyAnimate()
    const el = box(0)
    el.setAttribute('animate', 'false')
    document.body.appendChild(el)
    const done = vi.fn()
    playCollapse(el, done)
    expect(animate).not.toHaveBeenCalled()
    expect(done).toHaveBeenCalledTimes(1)
  })

  it('should call done synchronously when the user asked for reduced motion', () => {
    reducedMotion(true)
    const animate = spyAnimate()
    const el = box(0)
    document.body.appendChild(el)
    const done = vi.fn()
    playCollapse(el, done)
    expect(animate).not.toHaveBeenCalled()
    expect(done).toHaveBeenCalledTimes(1)
  })

  it('should collapse along the vertical axis when the strip is a sidebar', () => {
    reducedMotion(false)
    const animate = spyAnimate()
    const strip = document.createElement('div')
    strip.setAttribute('data-layout', 'side')
    const el = box(0)
    strip.appendChild(el)
    document.body.appendChild(strip)
    playCollapse(el, () => {})
    const [keyframes] = animate.mock.calls[0] as [Keyframe[]]
    expect(Object.keys(keyframes[0])).toContain('height')
  })
})

describe('anim · fade', () => {
  it('should animate and keep the target opacity when animations are enabled', () => {
    reducedMotion(false)
    const animate = spyAnimate()
    const el = box(0)
    document.body.appendChild(el)
    fade(el, 0.5)
    expect(animate).toHaveBeenCalledTimes(1)
    expect(el.style.opacity).toBe('0.5')
  })

  it('should only write the opacity when animations are disabled', () => {
    reducedMotion(false)
    const animate = spyAnimate()
    const el = box(0)
    el.setAttribute('animate', 'false')
    document.body.appendChild(el)
    fade(el, 0)
    expect(animate).not.toHaveBeenCalled()
    expect(el.style.opacity).toBe('0')
  })

  it('should only write the opacity when the user asked for reduced motion', () => {
    reducedMotion(true)
    const animate = spyAnimate()
    const el = box(0)
    document.body.appendChild(el)
    fade(el, 1)
    expect(animate).not.toHaveBeenCalled()
    expect(el.style.opacity).toBe('1')
  })
})
