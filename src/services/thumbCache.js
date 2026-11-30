// 缩略图缓存：只处理 gf_thumb_ 前缀，按索引顺序淘汰，总量 ≤1MB。
export const MAX_ITEM_CHARS = 50 * 1024
export const MAX_TOTAL_CHARS = 1024 * 1024
export const INDEX_KEY = 'gf_thumbidx'

function defaultStorage() {
  return typeof globalThis !== 'undefined' ? globalThis.localStorage : null
}

export function readIndex(storage = defaultStorage()) {
  if (!storage) return []
  try {
    const raw = storage.getItem(INDEX_KEY)
    const parsed = raw ? JSON.parse(raw) : []
    return Array.isArray(parsed) ? parsed.filter((key) => typeof key === 'string') : []
  } catch {
    return []
  }
}

export function writeIndex(keys, storage = defaultStorage()) {
  if (!storage) return
  try {
    storage.setItem(INDEX_KEY, JSON.stringify(keys))
  } catch {
    // 索引写入失败：放弃缓存顺序，不影响页面
  }
}

/** 裁剪缓存：删除未索引的旧键，再按索引顺序淘汰到总量上限内。 */
export function trimThumbCache(storage = defaultStorage()) {
  if (!storage) return
  try {
    const index = readIndex(storage)
    const indexed = new Set(index)
    const sizes = new Map()
    let total = 0
    for (let i = 0; i < storage.length; i += 1) {
      const key = storage.key(i)
      if (!key || !key.startsWith('gf_thumb_') || key === INDEX_KEY) continue
      const value = storage.getItem(key) || ''
      if (!indexed.has(key)) {
        storage.removeItem(key)
        continue
      }
      sizes.set(key, value.length)
      total += value.length
    }
    const kept = []
    for (const key of index) {
      if (!sizes.has(key)) continue
      if (total > MAX_TOTAL_CHARS) {
        total -= sizes.get(key)
        storage.removeItem(key)
      } else {
        kept.push(key)
      }
    }
    writeIndex(kept, storage)
  } catch {
    // 尽力而为
  }
}

/** 写入一张缩略图并维护索引（写入失败静默）。 */
export function rememberThumb(key, value, storage = defaultStorage()) {
  if (!storage) return
  try {
    storage.setItem(key, value)
    const index = readIndex(storage).filter((entry) => entry !== key)
    index.push(key)
    writeIndex(index, storage)
    trimThumbCache(storage)
  } catch {
    // 存储已满或被禁用：忽略缓存
  }
}
