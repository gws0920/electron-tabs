/**
 * jsdom 缺失的浏览器能力补齐（仅测试环境）。
 * 真实行为在 Chromium 中验证，见 scripts/verify-browser.mjs。
 */

// matchMedia：主题 / prefers-reduced-motion 查询
if (!globalThis.matchMedia) {
  globalThis.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener() {},
    removeListener() {},
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent: () => false,
  })) as unknown as typeof globalThis.matchMedia
}

class NoopObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
  takeRecords() { return [] }
}
if (!('ResizeObserver' in globalThis)) {
  ;(globalThis as any).ResizeObserver = NoopObserver
}
if (!('IntersectionObserver' in globalThis)) {
  ;(globalThis as any).IntersectionObserver = NoopObserver
}

// WAAPI：jsdom 没有 Element.prototype.animate
if (typeof Element !== 'undefined' && !Element.prototype.animate) {
  const makeAnim = () => {
    const anim: any = {
      play() {},
      pause() {},
      cancel() {},
      finish() {},
      reverse() {},
      onfinish: null as null | (() => void),
      oncancel: null as null | (() => void),
      finished: Promise.resolve(),
      cancelable: true,
      currentTime: 0,
      effect: null,
      addEventListener() {},
      removeEventListener() {},
      commitStyles() {},
      persist() {},
    }
    // 立即触发 onfinish，方便测试「动画结束后提交状态」的路径
    queueMicrotask(() => anim.onfinish?.())
    return anim
  }
  ;(Element.prototype as any).animate = function animate() {
    return makeAnim()
  }
}

// PointerEvent：jsdom 没有构造器，用 MouseEvent + 指针字段兜底
if (typeof globalThis.PointerEvent === 'undefined') {
  class FakePointerEvent extends MouseEvent {
    pointerId: number
    pointerType: string
    isPrimary: boolean
    constructor(type: string, params: PointerEventInit = {}) {
      super(type, params)
      this.pointerId = params.pointerId ?? 1
      this.pointerType = params.pointerType ?? 'mouse'
      this.isPrimary = params.isPrimary ?? true
    }
  }
  ;(globalThis as any).PointerEvent = FakePointerEvent
}

// setPointerCapture / releasePointerCapture
if (typeof Element !== 'undefined') {
  const proto = Element.prototype as any
  if (!proto.setPointerCapture) proto.setPointerCapture = () => {}
  if (!proto.releasePointerCapture) proto.releasePointerCapture = () => {}
  if (!proto.hasPointerCapture) proto.hasPointerCapture = () => false
}

// scrollIntoView
if (typeof Element !== 'undefined' && !Element.prototype.scrollIntoView) {
  Element.prototype.scrollIntoView = function scrollIntoView() {}
}
