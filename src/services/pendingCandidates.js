export function mergeCandidateOptions(item, knownItems = []) {
  const currentId = String(item?.item_id || '')
  const seen = new Set(currentId ? [currentId] : [])
  const rows = []
  const add = (candidate) => {
    const itemId = String(candidate?.itemId || '').trim()
    if (!itemId || seen.has(itemId)) return
    seen.add(itemId)
    rows.push({
      itemId,
      title: String(candidate.title || ''),
      price: String(candidate.price || ''),
      createTime: String(candidate.createTime || ''),
      picUrl: String(candidate.picUrl || ''),
    })
  }
  for (const candidate of item?.extra?.candidates || []) add(candidate)
  for (const candidate of knownItems || []) add(candidate)
  return rows.slice(0, 100)
}
