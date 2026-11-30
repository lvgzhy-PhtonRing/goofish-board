// 图表横轴换算：主图与事件行共用，保证点击/悬停落在同一日。
// 末尾多留 3 天空白（不对应真实数据），让最后一天（今天）不贴边、右侧标签有处显示。
export const TAIL_DAYS = 3
export function makeXScale(length, plotWidth, left) {
  // 分母用 length + TAIL_DAYS - 1：索引 length-1（最后真实日）之后还有 TAIL_DAYS 段空白。
  const total = length + TAIL_DAYS
  return (index) => {
    if (total <= 1) return left + plotWidth / 2
    return left + (index / (total - 1)) * plotWidth
  }
}
