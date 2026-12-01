// 抓取状态推导（纯函数，便于单测）。
export const OFFLINE_AFTER_MINUTES = 3

export function heartbeatAgeMinutes(heartbeat, now = Date.now()) {
  const updated = heartbeat?.updated_at ? new Date(heartbeat.updated_at).getTime() : NaN
  if (!Number.isFinite(updated)) return Infinity
  return (now - updated) / 60_000
}

/**
 * 四种主状态 + 排队/失败：
 * offline / capturing / login-required / queued / failed / partial / done / idle
 */
export function deriveCaptureStatus({ heartbeat, latestCommand, todaySuccess, capture, now = Date.now() }) {
  const age = heartbeatAgeMinutes(heartbeat, now)
  if (!heartbeat || age > OFFLINE_AFTER_MINUTES) {
    return { mode: 'offline', label: '本地程序离线', detail: '请在电脑上启动本地程序' }
  }
  const state = String(heartbeat.payload?.state || '')
  if (state === 'capturing' || latestCommand?.status === 'running') {
    return {
      mode: 'capturing',
      label: '抓取中',
      detail: String(latestCommand?.progress || heartbeat.payload?.progress || '正在抓取…'),
    }
  }
  if (heartbeat.payload?.xianyu_login === false) {
    return { mode: 'login-required', label: '未登录闲鱼', detail: '请在电脑浏览器登录闲鱼' }
  }
  if (latestCommand?.status === 'pending') {
    return { mode: 'queued', label: '已排队', detail: '本地程序启动后将执行' }
  }
  // 统一抓取分项模型优先：总状态直接来自本地端各分项的真实成败
  const failedStep = (capture?.steps
    ? Object.values(capture.steps).find((step) => step && step.ok === false)
    : null)
  if (capture?.overall === 'failed') {
    return {
      mode: 'failed',
      label: '上次抓取失败',
      detail: failedStep?.label ? `${failedStep.label}失败` : '请重试',
    }
  }
  if (capture?.overall === 'partial') {
    return {
      mode: 'partial',
      label: '上次抓取部分成功',
      detail: failedStep?.label ? `${failedStep.label}失败` : '部分分项失败',
    }
  }
  if (capture?.overall === 'success') {
    return { mode: 'done', label: '上次抓取成功', detail: '全部分项成功' }
  }
  if (latestCommand?.status === 'failed') {
    return {
      mode: 'failed',
      label: '上次抓取失败',
      detail: String(latestCommand.error || '请重试'),
    }
  }
  if (todaySuccess) {
    return { mode: 'done', label: '今天已抓取', detail: '无需重复抓取' }
  }
  return { mode: 'idle', label: '今天还没有抓取', detail: '建议立即抓取一次' }
}

export function startOfTodayIso(now = new Date()) {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate()).toISOString()
}
