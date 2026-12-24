import { describe, expect, it } from 'vitest'
import { createDedupeKey, defaultDedupeKey, normalizeUrl } from '../../src/core/dedupe'
import type { TabState } from '../../src/types'

const tab = (url?: string, extra: Partial<TabState> = {}): TabState => ({
  id: 't1',
  title: 'x',
  ...(url === undefined ? {} : { url }),
  ...extra,
})

describe('normalizeUrl', () => {
  it('should keep pathname, search and hash when a full url is given', () => {
    expect(normalizeUrl('https://x.com/a/b?c=1#d')).toBe('/a/b?c=1#d')
  })

  it('should drop the trailing slash when the path ends with a slash', () => {
    expect(normalizeUrl('https://x.com/a/b/')).toBe('/a/b')
  })

  it('should keep the root slash when the path is the site root', () => {
    expect(normalizeUrl('https://x.com/')).toBe('/')
    expect(normalizeUrl('https://x.com')).toBe('/')
  })

  it('should keep the trailing slash when trimTrailingSlash is false', () => {
    expect(normalizeUrl('https://x.com/a/', { trimTrailingSlash: false })).toBe('/a/')
  })

  it('should drop the hash when ignoreHash is true', () => {
    expect(normalizeUrl('https://x.com/a?c=1#d', { ignoreHash: true })).toBe('/a?c=1')
  })

  it('should drop the query when ignoreQuery is true', () => {
    expect(normalizeUrl('https://x.com/a?c=1#d', { ignoreQuery: true })).toBe('/a#d')
  })

  it('should drop both query and hash when both options are true', () => {
    expect(normalizeUrl('https://x.com/a/?c=1#d', { ignoreHash: true, ignoreQuery: true })).toBe('/a')
  })

  it('should resolve a relative url against the internal base when no origin is given', () => {
    expect(normalizeUrl('/a/b')).toBe('/a/b')
    expect(normalizeUrl('a/b')).toBe('/a/b')
    expect(normalizeUrl('a/b/')).toBe('/a/b')
  })

  it('should treat a relative url and the equivalent absolute url as the same key', () => {
    expect(normalizeUrl('/a?x=1')).toBe(normalizeUrl('https://et.local/a?x=1'))
  })

  it('should return null when the url is empty or blank', () => {
    expect(normalizeUrl('')).toBeNull()
    expect(normalizeUrl('   ')).toBeNull()
  })

  it('should trim surrounding whitespace when the url has spaces around it', () => {
    expect(normalizeUrl('  /a/b/  ')).toBe('/a/b')
  })

  it('should fall back to the raw url when the url cannot be parsed', () => {
    expect(normalizeUrl('http://')).toBe('http://')
  })

  it('should return null when the url is not a string', () => {
    expect(normalizeUrl(undefined as unknown as string)).toBeNull()
    expect(normalizeUrl(42 as unknown as string)).toBeNull()
  })
})

describe('defaultDedupeKey', () => {
  it('should return the normalized url when a tab has a url', () => {
    expect(defaultDedupeKey('/a/', tab('/a/'))).toBe('/a')
  })

  it('should return null when the tab has no url', () => {
    expect(defaultDedupeKey('', tab())).toBeNull()
  })
})

describe('createDedupeKey', () => {
  it('should return null when dedupe is disabled with false', () => {
    expect(createDedupeKey(false)).toBeNull()
  })

  it('should return the default key function when no config is given', () => {
    const key = createDedupeKey()
    expect(key).toBeTypeOf('function')
    expect(key?.('/a/', tab('/a/'))).toBe('/a')
  })

  it('should honour the options when a DedupeOptions object is given', () => {
    const key = createDedupeKey({ ignoreHash: true, ignoreQuery: true })
    expect(key?.('/a?x=1#y', tab('/a?x=1#y'))).toBe('/a')
  })

  it('should wrap a custom function when a DedupeFn is given', () => {
    const key = createDedupeKey((url, t) => `${url}#${String(t.meta?.k ?? '')}`)
    expect(key?.('/a', tab('/a', { meta: { k: 'v' } }))).toBe('/a#v')
  })

  it('should pass the tab to a custom function when computing a key', () => {
    const seen: TabState[] = []
    const key = createDedupeKey((url, t) => {
      seen.push(t)
      return url
    })
    const t = tab('/a')
    key?.('/a', t)
    expect(seen).toEqual([t])
  })

  it('should return null when a custom function returns null', () => {
    const key = createDedupeKey(() => null)
    expect(key?.('/a', tab('/a'))).toBeNull()
  })

  it('should return null when a custom function throws', () => {
    const key = createDedupeKey(() => {
      throw new Error('boom')
    })
    expect(key?.('/a', tab('/a'))).toBeNull()
  })

  it('should return null when a custom function returns a non-string', () => {
    const key = createDedupeKey(() => 42 as unknown as string)
    expect(key?.('/a', tab('/a'))).toBeNull()
  })

  it('should not dedupe when the url is empty even with a custom function', () => {
    const key = createDedupeKey(url => url)
    expect(key?.('', tab())).toBeNull()
  })

  it('should fall back to the default key when the config is invalid', () => {
    const key = createDedupeKey(42 as unknown as undefined)
    expect(key?.('/a/', tab('/a/'))).toBe('/a')
  })
})
