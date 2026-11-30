import { describe, expect, it } from 'vitest'
import {
  INDEX_KEY,
  MAX_TOTAL_CHARS,
  readIndex,
  rememberThumb,
  trimThumbCache,
} from './thumbCache.js'

function mockStorage() {
  const map = new Map()
  return {
    get length() {
      return map.size
    },
    key(index) {
      return [...map.keys()][index] ?? null
    },
    getItem(key) {
      return map.has(key) ? map.get(key) : null
    },
    setItem(key, value) {
      map.set(key, String(value))
    },
    removeItem(key) {
      map.delete(key)
    },
    _map: map,
  }
}

function fill(value, chars) {
  return value.padEnd(chars, 'x')
}

describe('thumbCache', () => {
  it('evicts oldest entries when total size exceeds 1MB', () => {
    const storage = mockStorage()
    const chunk = fill('a', 50 * 1024)
    for (let i = 0; i < 21; i += 1) rememberThumb(`gf_thumb_${i}`, chunk, storage)

    const total = [...storage._map.entries()]
      .filter(([key]) => key.startsWith('gf_thumb_') && key !== INDEX_KEY)
      .reduce((sum, [, value]) => sum + value.length, 0)
    expect(total).toBeLessThanOrEqual(MAX_TOTAL_CHARS)
    expect(storage.getItem('gf_thumb_0')).toBeNull()
    expect(storage.getItem('gf_thumb_20')).not.toBeNull()
  })

  it('removes unindexed thumb keys but keeps other keys', () => {
    const storage = mockStorage()
    storage.setItem('gf_thumb_orphan', 'x'.repeat(10))
    storage.setItem('other_app_key', 'keep')
    rememberThumb('gf_thumb_1', 'y'.repeat(10), storage)

    expect(storage.getItem('gf_thumb_orphan')).toBeNull()
    expect(storage.getItem('other_app_key')).toBe('keep')
    expect(readIndex(storage)).toContain('gf_thumb_1')
  })

  it('ignores other prefixes when trimming', () => {
    const storage = mockStorage()
    storage.setItem('other_app_key', 'z'.repeat(MAX_TOTAL_CHARS))
    rememberThumb('gf_thumb_1', 'y'.repeat(10), storage)

    expect(storage.getItem('other_app_key')).not.toBeNull()
    expect(storage.getItem('gf_thumb_1')).not.toBeNull()
  })

  it('does nothing when storage throws', () => {
    const broken = {
      get length() {
        throw new Error('denied')
      },
      key() {
        throw new Error('denied')
      },
      getItem() {
        throw new Error('denied')
      },
      setItem() {
        throw new Error('denied')
      },
      removeItem() {
        throw new Error('denied')
      },
    }
    expect(() => trimThumbCache(broken)).not.toThrow()
    expect(() => rememberThumb('gf_thumb_x', 'v', broken)).not.toThrow()
  })
})
