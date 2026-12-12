export function relistedBlockTitle(items = []) {
  const count = items.length
  const allStock =
    count > 0 && items.every((item) => String(item?.data?.reason || '') === 'stock')
  return allStock ? `补货上架 ${count} 件宝贝` : `重新上架 ${count} 件宝贝`
}

export function relistedDetail(event) {
  const reason = String(event?.data?.reason || '')
  if (reason === 'stock') return '售出后补货上架'
  if (reason === 'manual') return '下架后重新上架'
  return '重新回到在售'
}
