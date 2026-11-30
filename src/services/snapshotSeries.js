// 快照序列：按覆盖窗口去重（保留 fetched_at 最新），再按 window_end 升序。
// F1：原实现按 fetched_at 升序取前 30 条，超过 30 次导入后看不到新数据；
// 同一覆盖区间重复导入也会出现重复点。
export function normalizeSnapshotSeries(rows) {
  const list = Array.isArray(rows) ? rows : []
  const byWindow = new Map()
  for (const row of list) {
    if (!row) continue
    const key = `${row.window_start}|${row.window_end}`
    const prev = byWindow.get(key)
    if (!prev || String(row.fetched_at) > String(prev.fetched_at)) {
      byWindow.set(key, row)
    }
  }
  return [...byWindow.values()].sort((a, b) =>
    String(a.window_end).localeCompare(String(b.window_end)),
  )
}
