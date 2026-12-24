import { describe, expect, it } from 'vitest'
import { cls, esc, setClassNames, setContent, toElement } from '../../src/dom/html'

describe('html · esc', () => {
  it('should escape the five HTML-significant characters when the input contains them', () => {
    expect(esc(`<a href="x">&'</a>`)).toBe('&lt;a href=&quot;x&quot;&gt;&amp;&#39;&lt;/a&gt;')
  })

  it('should return an empty string when the input is null or undefined', () => {
    expect(esc(null)).toBe('')
    expect(esc(undefined)).toBe('')
  })

  it('should stringify the value when the input is not a string', () => {
    expect(esc(0)).toBe('0')
    expect(esc(false)).toBe('false')
    expect(esc(42)).toBe('42')
  })

  it('should leave the text untouched when there is nothing to escape', () => {
    expect(esc('标签 title 12')).toBe('标签 title 12')
  })

  it('should escape the ampersand first when the input already looks like an entity', () => {
    expect(esc('&amp;')).toBe('&amp;amp;')
    expect(esc('&lt;')).toBe('&amp;lt;')
  })
})

describe('html · cls', () => {
  it('should join the truthy parts with a single space when several are given', () => {
    expect(cls('a', 'b', 'c')).toBe('a b c')
  })

  it('should skip the falsy parts when they are false, null, undefined or empty', () => {
    expect(cls('a', false, null, undefined, '', 'b')).toBe('a b')
  })

  it('should trim and collapse whitespace when a part has stray spaces', () => {
    expect(cls('  a   b  ', ' c ')).toBe('a b c')
  })

  it('should drop duplicated tokens when the same class appears twice', () => {
    expect(cls('a b', 'b c')).toBe('a b c')
  })

  it('should return an empty string when every part is falsy', () => {
    expect(cls(false, null, undefined, '')).toBe('')
  })
})

describe('html · setClassNames', () => {
  it('should keep the classes it does not own when writing the library classes', () => {
    const el = document.createElement('div')
    el.className = 'host-own'
    setClassNames(el, 'et-tab group', 'my-tab')
    expect(el.className).toBe('host-own et-tab group my-tab')
  })

  it('should append the extra classes after the defaults when an extra is given', () => {
    const el = document.createElement('div')
    setClassNames(el, 'et-tab', 'my-tab my-tab--dense')
    expect(el.className).toBe('et-tab my-tab my-tab--dense')
  })

  it('should never drop the structural hook when the extra is empty', () => {
    const el = document.createElement('div')
    setClassNames(el, 'et-tab', null)
    expect(el.classList.contains('et-tab')).toBe(true)
    setClassNames(el, 'et-tab')
    expect(el.className).toBe('et-tab')
  })

  it('should drop a previously managed class when it is no longer requested', () => {
    const el = document.createElement('div')
    setClassNames(el, 'et-tab', 'first')
    setClassNames(el, 'et-tab', 'second')
    expect(el.classList.contains('first')).toBe(false)
    expect(el.classList.contains('second')).toBe(true)
    expect(el.classList.contains('et-tab')).toBe(true)
  })

  it('should not duplicate a class when it is already present on the element', () => {
    const el = document.createElement('div')
    el.className = 'et-tab'
    setClassNames(el, 'et-tab group', 'et-tab')
    expect(el.className).toBe('et-tab group')
  })
})

describe('html · setContent', () => {
  it('should parse the markup into child nodes when a string is given', () => {
    const el = document.createElement('span')
    setContent(el, '<i class="x">1</i>')
    expect(el.childElementCount).toBe(1)
    expect(el.firstElementChild?.className).toBe('x')
  })

  it('should append the node itself when a Node is given', () => {
    const el = document.createElement('span')
    const node = document.createElement('img')
    setContent(el, node)
    expect(el.firstElementChild).toBe(node)
  })

  it('should clear the container when the value is null or undefined', () => {
    const el = document.createElement('span')
    el.innerHTML = '<b>old</b>'
    setContent(el, null)
    expect(el.childNodes.length).toBe(0)
    setContent(el, undefined)
    expect(el.childNodes.length).toBe(0)
  })

  it('should replace the previous children when it is called twice', () => {
    const el = document.createElement('span')
    setContent(el, '<b>1</b>')
    setContent(el, '<i>2</i>')
    expect(el.childElementCount).toBe(1)
    expect(el.textContent).toBe('2')
  })
})

describe('html · toElement', () => {
  it('should return the first element when a markup string is given', () => {
    const el = toElement('<div class="et-tab" data-tab="t1">x</div>')
    expect(el?.getAttribute('data-tab')).toBe('t1')
  })

  it('should return the node itself when an Element is given', () => {
    const node = document.createElement('div')
    expect(toElement(node)).toBe(node)
  })

  it('should return null when the string carries no element', () => {
    expect(toElement('')).toBeNull()
    expect(toElement('   ')).toBeNull()
  })
})
