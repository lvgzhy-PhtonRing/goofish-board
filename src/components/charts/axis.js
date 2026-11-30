// 图表横轴换算：主图与事件行共用，保证点击/悬停落在同一日。
export function makeXScale(length, plotWidth, left) {
  return (index) => {
    if (length <= 1) return left + plotWidth / 2
    return left + (index / (length - 1)) * plotWidth
  }
}
