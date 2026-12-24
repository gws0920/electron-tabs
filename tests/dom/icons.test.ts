import { describe, expect, it } from 'vitest'
import { CLOSE_ICON_SVG, PLUS_ICON_SVG, isImageUrl, renderIcon } from '../../src/dom/icons'
import type { TabState } from '../../src/types'

const tab = (patch: Partial<TabState> = {}): TabState => ({ id: 't1', title: '标题', ...patch })
const SIZE = 16

describe('icons · isImageUrl', () => {
  it('should accept the usual URL shapes when the value points at an image', () => {
    expect(isImageUrl('https://x.dev/a.png')).toBe(true)
    expect(isImageUrl('http://x.dev/a')).toBe(true)
    expect(isImageUrl('data:image/svg+xml;base64,AAA')).toBe(true)
    expect(isImageUrl('/assets/a.svg')).toBe(true)
    expect(isImageUrl('./a.webp')).toBe(true)
    expect(isImageUrl('../a.ico')).toBe(true)
    expect(isImageUrl('file:///tmp/a.jpg')).toBe(true)
  })

  it('should reject emoji and short glyphs when the value is not a URL', () => {
    expect(isImageUrl('🚀')).toBe(false)
    expect(isImageUrl('A')).toBe(false)
    expect(isImageUrl('home')).toBe(false)
    expect(isImageUrl('')).toBe(false)
  })
})

describe('icons · 默认图标', () => {
  it('should render an <img> when the icon is an image URL', () => {
    const html = renderIcon(tab({ icon: 'https://x.dev/a.png' }), { tab: tab({ icon: 'https://x.dev/a.png' }), size: SIZE }) as string
    expect(html).toContain('<img')
    expect(html).toContain('src="https://x.dev/a.png"')
    expect(html).toContain('et-tab-icon-img')
    expect(html).toContain(`width="${SIZE}"`)
    expect(html).toContain(`height="${SIZE}"`)
  })

  it('should honour the requested size when a bigger icon is asked for', () => {
    const t = tab({ icon: '/a.png' })
    const html = renderIcon(t, { tab: t, size: 20 }) as string
    expect(html).toContain('width="20"')
    expect(html).toContain('height="20"')
  })

  it('should escape the URL when it contains quotes or angle brackets', () => {
    const t = tab({ icon: 'https://x.dev/a.png?x="><script>' })
    const html = renderIcon(t, { tab: t, size: SIZE }) as string
    expect(html).not.toContain('<script>')
    expect(html).toContain('&quot;')
  })

  it('should render a glyph span when the icon is an emoji', () => {
    const t = tab({ icon: '🚀' })
    const html = renderIcon(t, { tab: t, size: SIZE }) as string
    expect(html).not.toContain('<img')
    expect(html).toContain('et-tab-icon-glyph')
    expect(html).toContain('🚀')
  })

  it('should render a glyph span when the icon is a short character', () => {
    const t = tab({ icon: 'A' })
    const html = renderIcon(t, { tab: t, size: SIZE }) as string
    expect(html).toContain('et-tab-icon-glyph')
    expect(html).toContain('>A<')
  })

  it('should fall back to a letter avatar when the tab has no icon', () => {
    const t = tab({ title: 'apple' })
    const html = renderIcon(t, { tab: t, size: SIZE }) as string
    expect(html).toContain('et-tab-icon-letter')
    expect(html).toContain('>A<')
  })

  it('should uppercase the first character of a CJK-free title when building the avatar', () => {
    const t = tab({ title: 'zeta' })
    expect(renderIcon(t, { tab: t, size: SIZE }) as string).toContain('>Z<')
  })

  it('should keep the first character as-is when it is not a latin letter', () => {
    const t = tab({ title: '标签页' })
    const html = renderIcon(t, { tab: t, size: SIZE }) as string
    expect(html).toContain('>标<')
  })

  it('should escape the avatar character when the title starts with markup', () => {
    const t = tab({ title: '<b>x</b>' })
    const html = renderIcon(t, { tab: t, size: SIZE }) as string
    expect(html).toContain('&lt;')
    expect(html).not.toContain('<b>')
  })

  it('should return null when neither an icon nor a usable title is available', () => {
    const t = tab({ title: '   ' })
    expect(renderIcon(t, { tab: t, size: SIZE })).toBeNull()
  })
})

describe('icons · renderers.icon', () => {
  it('should use the renderer result when the renderer returns a string', () => {
    const t = tab({ icon: '🚀' })
    const out = renderIcon(t, { tab: t, size: SIZE }, { icon: () => '<i data-custom="1"></i>' })
    expect(out).toBe('<i data-custom="1"></i>')
  })

  it('should return the node itself when the renderer returns a Node', () => {
    const t = tab()
    const node = document.createElement('svg')
    const out = renderIcon(t, { tab: t, size: SIZE }, { icon: () => node })
    expect(out).toBe(node)
  })

  it('should receive the tab and the size when the renderer is called', () => {
    const t = tab({ title: 'x' })
    const seen: Array<{ id: string; size: number }> = []
    renderIcon(t, { tab: t, size: 24 }, {
      icon: ctx => {
        seen.push({ id: ctx.tab.id, size: ctx.size })
        return null
      },
    })
    expect(seen).toEqual([{ id: 't1', size: 24 }])
  })

  it('should return null when the renderer returns null', () => {
    const t = tab({ icon: '🚀' })
    expect(renderIcon(t, { tab: t, size: SIZE }, { icon: () => null })).toBeNull()
  })

  it('should fall back to the default icon when the renderer throws', () => {
    const t = tab({ icon: '🚀' })
    const out = renderIcon(t, { tab: t, size: SIZE }, {
      icon: () => {
        throw new Error('boom')
      },
    })
    expect(out).toContain('et-tab-icon-glyph')
  })

  it('should use the default icon when no renderer is given', () => {
    const t = tab({ icon: '🚀' })
    expect(renderIcon(t, { tab: t, size: SIZE }, undefined)).toContain('et-tab-icon-glyph')
    expect(renderIcon(t, { tab: t, size: SIZE }, {})).toContain('et-tab-icon-glyph')
  })
})

describe('icons · 内置按钮图标', () => {
  it('should expose a close glyph that inherits the current colour', () => {
    expect(CLOSE_ICON_SVG).toContain('<svg')
    expect(CLOSE_ICON_SVG).toContain('currentColor')
    expect(CLOSE_ICON_SVG).not.toContain('<script')
  })

  it('should expose a plus glyph that inherits the current colour', () => {
    expect(PLUS_ICON_SVG).toContain('<svg')
    expect(PLUS_ICON_SVG).toContain('currentColor')
    expect(PLUS_ICON_SVG).not.toContain('<script')
  })
})
