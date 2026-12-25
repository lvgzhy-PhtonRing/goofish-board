// 重发看板服务 —— 由 Python RepublishService 移植。
// 持久化改为整块 JSONB 快照（pool + logs），乐观锁由外层 writeState 负责。
import {
  RepublishError,
  apiRow,
  diagnoseItems,
  emptyDiagnosis,
  formatIso,
  formatLocalDay,
  parseDateTime,
  parseVitalityCache,
} from './republish.js'
import { computeCtrLines } from './ctrThreshold.js'
import { withRetry } from '../services/supabaseClient.js'

const QUEUE_STATUSES = new Set(['RETESTING', 'QUEUING'])
const TERMINAL_STATUSES = new Set(['REPOSTED', 'CANCELED', 'ARCHIVED'])
const POOL_CAPACITY = 15

function normalizeState(payload) {
  const logs = Array.isArray(payload?.logs) ? payload.logs : []
  const nextLogId = Number.isFinite(payload?.nextLogId)
    ? payload.nextLogId
    : logs.reduce((max, log) => Math.max(max, Number(log?.logId) || 0), 0) + 1
  return {
    pool: payload?.pool && typeof payload.pool === 'object' ? { ...payload.pool } : {},
    logs: [...logs],
    nextLogId,
  }
}

export function createRepublishStore({ readState, writeState, readVitality, readShopStatus }) {
  const UNAVAILABLE_LINES = {
    available: false,
    reason: 'STATUS_UNAVAILABLE',
    sampleSize: 0,
    low: null,
    veryLow: null,
  }

  async function resolveLines(cache) {
    if (!cache.available || typeof readShopStatus !== 'function') {
      return { ...UNAVAILABLE_LINES }
    }
    let status = null
    try {
      status = await readShopStatus()
    } catch {
      status = null
    }
    // 允许调用方直接给出阈值（测试/外部计算），生产接口不返回该字段
    if (status?.lines && typeof status.lines === 'object') {
      return { ...UNAVAILABLE_LINES, ...status.lines }
    }
    const items = (status?.payload?.items || []).filter((item) => item && item.itemId)
    if (!status || !items.length) {
      return { ...UNAVAILABLE_LINES, reason: items.length ? 'STATUS_UNAVAILABLE' : 'EMPTY_SNAPSHOT' }
    }
    const onSaleIds = new Set(items.map((item) => String(item.itemId)))
    const lines = computeCtrLines(cache.items, onSaleIds)
    const captured = status.captured_at ? new Date(status.captured_at) : null
    lines.stale = captured && Number.isFinite(captured.getTime())
      ? Date.now() - captured.getTime() > 36 * 3_600_000
      : false
    return lines
  }

  function log(state, { itemId, relatedItemId = null, title = '', repostRound = 0, action, now, remark = '', data = null }) {
    state.logs.push({
      logId: state.nextLogId++,
      itemId,
      relatedItemId,
      title,
      repostRound,
      action,
      createdAt: formatIso(now),
      remark,
      data: data || {},
    })
  }

  function updateRow(state, item, { status, lineageId, repostRound, now, inPoolAt, protectionReason, overLimit }) {
    const prev = state.pool[item.itemId] || {}
    const next = {
      itemId: item.itemId,
      lineageId,
      title: item.title ?? '',
      price: item.price ?? '',
      stock: item.stock ?? '',
      sales: item.sales ?? '',
      createTime: item.createTime ?? null,
      listingAgeDays: item.listingAgeDays ?? null,
      priorityLevel: item.priority ?? prev.priorityLevel ?? null,
      // 有意偏差：PRD 要求中性/回升指标保留现有优先级标签，直到用户明确移出。
      // Python _update_row 会把 priority 写为 NULL；这里保留旧标签以匹配 PRD 展示语义。
      queueKind: item.queueKind ?? prev.queueKind ?? null,
      exposure7d: Math.trunc(Number(item.exposure7d) || 0),
      views7d: Math.trunc(Number(item.views7d) || 0),
      ctr7d: Number(item.ctr7d) || 0,
      inquiryCount: Math.trunc(Number(item.inquiryCount) || 0),
      orderCount: Math.trunc(Number(item.orderCount) || 0),
      inPoolAt: inPoolAt !== undefined ? inPoolAt : prev.inPoolAt ?? null,
      status,
      republishRound: repostRound,
      offlinedAt: prev.offlinedAt ?? null,
      optimizationStartedAt: prev.optimizationStartedAt ?? null,
      optimizationBaselineCtr: prev.optimizationBaselineCtr ?? null,
      lastDiagnosis: item.advice ?? prev.lastDiagnosis ?? '',
      protectionReason: protectionReason !== undefined ? protectionReason : prev.protectionReason ?? null,
      overLimit: overLimit !== undefined ? Boolean(overLimit) : Boolean(prev.overLimit),
      skippedDay: prev.skippedDay ?? null,
      dataUpdatedAt: formatIso(now),
      picUrl: item.picUrl ?? prev.picUrl ?? '',
    }
    // 内容（除 dataUpdatedAt 外）未变化时不触碰行，避免只读加载每次都推高 revision
    const strip = (row) => ({ ...row, dataUpdatedAt: undefined })
    if (prev.itemId && JSON.stringify(strip(prev)) === JSON.stringify(strip(next))) {
      return prev
    }
    state.pool[item.itemId] = next
    return next
  }

  function syncCandidates(state, diagnosed, now, lines = null) {
    const low = lines?.available ? lines.low : null
    // 与 Python 一致：状态判断基于进入时的池快照，_updateRow 改动不回流到判断
    const snapshot = Object.fromEntries(
      Object.entries(state.pool).map(([itemId, row]) => [itemId, { ...row }]),
    )
    const waitlist = []

    const byId = (rows) => Object.fromEntries(rows.filter((row) => row.itemId).map((row) => [row.itemId, row]))
    const candidates = byId(diagnosed.candidates)
    const vetoes = byId(diagnosed.protected)
    const incomplete = byId(diagnosed.data_incomplete)
    const observed = byId(diagnosed.observed)
    const healthy = byId(diagnosed.healthy || [])

    // 用最新有效快照更新或保护现有非终态记录；下架区保持稳定，不参与排队
    for (const [itemId, row] of Object.entries(snapshot)) {
      if (row.status === 'OFFLINED') {
        // 只同步否决/数据不足标记，保留上下架时间与暂存状态
        const flagged = vetoes[itemId] || incomplete[itemId]
        const current = state.pool[itemId]
        if (flagged && current && current.protectionReason !== flagged.protectionReason) {
          current.protectionReason = flagged.protectionReason
          current.dataUpdatedAt = formatIso(now)
        }
        continue
      }
      if (!QUEUE_STATUSES.has(row.status) && row.status !== 'PROTECTED') continue
      const item = candidates[itemId] || vetoes[itemId] || incomplete[itemId] || observed[itemId]
      if (!item) {
        if (row.status === 'QUEUING' || row.status === 'RETESTING') {
          const current = state.pool[itemId]
          if (current) {
            current.status = 'PROTECTED'
            current.protectionReason = 'ITEM_NOT_IN_CACHE'
            current.dataUpdatedAt = formatIso(now)
          }
          log(state, {
            itemId,
            title: row.title,
            repostRound: row.republishRound,
            action: 'PROTECT',
            now,
            remark: '商品未出现在最新完整活力缓存中，暂停出库',
          })
        }
        continue
      }
      if (vetoes[itemId] || incomplete[itemId]) {
        let reason = item.protectionReason || 'METRICS_INCOMPLETE'
        // 已改判为重发的新商品：新品保护不再改写重发血缘的保护原因
        if (reason === 'NEW_LISTING' && row.lineageId && row.lineageId !== itemId) {
          reason = row.protectionReason || 'WAITING_NEW_LISTING_DATA'
        }
        const newStatus = reason === 'ROUND_LIMIT' ? 'ARCHIVED' : 'PROTECTED'
        if (row.status !== newStatus || row.protectionReason !== reason) {
          log(state, {
            itemId,
            title: row.title,
            repostRound: row.republishRound,
            action: newStatus === 'ARCHIVED' ? 'ARCHIVE' : 'PROTECT',
            now,
            remark: reason,
          })
        }
        updateRow(state, item, {
          status: newStatus,
          lineageId: row.lineageId,
          repostRound: row.republishRound,
          now,
          protectionReason: reason,
        })
        continue
      }

      // 点击健康：曝光充足且 CTR 正常 → 移出重发队列（复测中与周日复核除外）
      if (healthy[itemId] && row.status !== 'RETESTING') {
        const isSunday = now.getDay() === 0
        if (row.status === 'QUEUING' && isSunday) {
          // 周日复核：保留队列，由用户手动确认移出
          updateRow(state, healthy[itemId], {
            status: 'QUEUING',
            lineageId: row.lineageId,
            repostRound: row.republishRound,
            now,
            inPoolAt: row.inPoolAt,
            protectionReason: null,
          })
          continue
        }
        if (row.status !== 'PROTECTED' || row.protectionReason !== 'HEALTHY') {
          updateRow(state, healthy[itemId], {
            status: 'PROTECTED',
            lineageId: row.lineageId,
            repostRound: row.republishRound,
            now,
            protectionReason: 'HEALTHY',
          })
          log(state, {
            itemId,
            title: row.title,
            repostRound: row.republishRound,
            action: 'PROTECT',
            now,
            remark: '点击健康（曝光充足且 CTR 正常），移出重发队列',
          })
        } else {
          updateRow(state, healthy[itemId], {
            status: 'PROTECTED',
            lineageId: row.lineageId,
            repostRound: row.republishRound,
            now,
            protectionReason: 'HEALTHY',
          })
        }
        continue
      }

      // 保留当前运营状态；刷新指标不得重置静置倒计时
      if (!('priority' in item)) item.priority = row.priorityLevel
      if (row.status === 'PROTECTED' && !candidates[itemId]) item.priority = row.priorityLevel
      updateRow(state, item, {
        status: row.status,
        lineageId: row.lineageId,
        repostRound: row.republishRound,
        now,
        inPoolAt: row.inPoolAt,
        protectionReason: null,
      })

      if (row.status === 'RETESTING' && row.optimizationStartedAt) {
        const started = parseDateTime(row.optimizationStartedAt)
        const elapsed = started ? now.getTime() - started.getTime() : 0
        if (elapsed >= 72 * 3_600_000) {
          const latest = { ...item }
          if (low !== null && latest.ctr7d >= low) {
            updateRow(state, latest, {
              status: 'PROTECTED',
              lineageId: row.lineageId,
              repostRound: row.republishRound,
              now,
              inPoolAt: row.inPoolAt,
              protectionReason: 'RETEST_PASSED',
            })
            log(state, {
              itemId,
              title: row.title,
              repostRound: row.republishRound,
              action: 'RETEST_PASS',
              now,
              remark: `优化满 72 小时后点击率已回升至偏低线 ${low?.toFixed(2) ?? '—'}% 或以上`,
            })
          } else {
            latest.priority = 'P2'
            latest.advice = `【P2 | 复测失败】优化满 3 天后点击率仍低于偏低线 ${low?.toFixed(2) ?? '—'}%，可进入重发队列。`
            updateRow(state, latest, {
              status: 'QUEUING',
              lineageId: row.lineageId,
              repostRound: row.republishRound,
              now,
              inPoolAt: formatIso(now),
              protectionReason: null,
            })
            log(state, {
              itemId,
              title: row.title,
              repostRound: row.republishRound,
              action: 'RETEST_FAIL',
              now,
              remark: `优化满 72 小时后点击率仍低于偏低线 ${low?.toFixed(2) ?? '—'}%`,
              data: { ctr7d: latest.ctr7d, baselineCtr: row.optimizationBaselineCtr },
            })
          }
        }
      }
    }

    // 入池顺序与看板一致：高曝光低点击 → 正常衰退 → 待激活（曝光升序），层内按指数降序
    const LAYER_ORDER = { high_exposure: 0, reborn: 1, activate: 2 }
    const layerOf = (item) => LAYER_ORDER[item.queueKind] ?? 9
    const ordered = [...diagnosed.candidates].sort((a, b) => {
      const byLayer = layerOf(a) - layerOf(b)
      if (byLayer !== 0) return byLayer
      if (a.queueKind === 'activate') return (a.exposure7d || 0) - (b.exposure7d || 0)
      return (b.republishScore || 0) - (a.republishScore || 0)
    })

    // 目标队列 = 分层排序前 N 件（扣除复测/周日复核占位；下架区不占位）
    const nonQueueActive = Object.values(state.pool).filter((row) => row.status === 'RETESTING').length
    const heldQueued = Object.values(state.pool).filter(
      (row) => row.status === 'QUEUING' && !candidates[row.itemId],
    ).length
    const queueCapacity = Math.max(0, POOL_CAPACITY - nonQueueActive - heldQueued)
    const eligible = ordered.filter((item) => {
      const row = state.pool[item.itemId] || snapshot[item.itemId]
      if (!row) return true
      if (TERMINAL_STATUSES.has(row.status)) return false
      if (row.status === 'OFFLINED' || row.status === 'RETESTING') return false
      return true
    })
    const desired = eligible.slice(0, queueCapacity)
    const desiredIds = new Set(desired.map((item) => item.itemId))

    // 队列按优先级重新平衡：低优先级候选让位给更高优先级候选
    for (const row of Object.values(state.pool)) {
      if (row.status !== 'QUEUING' || desiredIds.has(row.itemId) || !candidates[row.itemId]) continue
      updateRow(state, candidates[row.itemId], {
        status: 'PROTECTED',
        lineageId: row.lineageId,
        repostRound: row.republishRound,
        now,
        protectionReason: 'CAPACITY_WAITLIST',
      })
      log(state, {
        itemId: row.itemId,
        title: row.title,
        repostRound: row.republishRound,
        action: 'PROTECT',
        now,
        remark: '容量候补（按分层优先级让位）',
      })
    }

    for (const item of desired) {
      const itemId = item.itemId
      const row = state.pool[itemId] || snapshot[itemId]
      if (row && TERMINAL_STATUSES.has(row.status)) continue
      if (row && QUEUE_STATUSES.has(row.status)) continue
      if (row && row.status === 'OFFLINED') continue
      const lineage = row ? row.lineageId : itemId
      const repostRound = row ? row.republishRound || 0 : 0
      const reentry = Boolean(row && row.status === 'PROTECTED')
      updateRow(state, item, {
        status: 'QUEUING',
        lineageId: lineage,
        repostRound,
        now,
        inPoolAt: reentry ? row.inPoolAt || formatIso(now) : formatIso(now),
      })
      if (reentry) {
        log(state, {
          itemId,
          title: item.title || '',
          repostRound,
          action: 'REENTRY',
          now,
          remark: '保护条件解除且仍符合入池条件',
        })
      }
    }

    for (const item of ordered) {
      if (desiredIds.has(item.itemId)) continue
      const row = state.pool[item.itemId] || snapshot[item.itemId]
      if (row && TERMINAL_STATUSES.has(row.status)) continue
      if (row && QUEUE_STATUSES.has(row.status)) continue
      if (row && row.status === 'OFFLINED') continue
      waitlist.push(item)
    }

    return waitlist
  }

  function buildDashboard(state, diagnosed, waitlist, cache, now, lines = null) {
    const low = lines?.available ? lines.low : null
    const stored = Object.values(state.pool)
    const bucket = (status) => stored.filter((row) => row.status === status).map((row) => apiRow(row))

    const blockedOptimization = new Set(
      stored
        .filter(
          (row) =>
            QUEUE_STATUSES.has(row.status) ||
            row.status === 'OFFLINED' ||
            TERMINAL_STATUSES.has(row.status),
        )
        .map((row) => row.itemId),
    )
    const optimizationCandidates = cache.available
      ? diagnosed.retest_eligible.filter((row) => !blockedOptimization.has(row.itemId))
      : []

    const recoveredIds = new Set(
      diagnosed.observed.filter((row) => now.getDay() === 0 && low !== null && row.ctr7d >= low).map((row) => row.itemId),
    )

    const today = formatLocalDay(now)
    const queue = stored
      .filter((row) => row.status === 'QUEUING' && row.skippedDay !== today)
      .map((row) => apiRow(row, { recovered: recoveredIds.has(row.itemId) }))
    // 排队展示顺序按重发更新指数（权重）降序；成员仍由分层规则决定
    queue.sort((a, b) => {
      const byScore = (b.republishScore || 0) - (a.republishScore || 0)
      if (byScore !== 0) return byScore
      const byExposure = (a.exposure7d || 0) - (b.exposure7d || 0)
      if (byExposure !== 0) return byExposure
      return String(a.itemId).localeCompare(String(b.itemId))
    })

    const protectedMap = new Map()
    for (const row of diagnosed.protected) {
      const key = row.diagnosticKey || row.itemId
      if (key && !protectedMap.has(key)) protectedMap.set(key, row)
    }
    // 改判为重发的新商品：血缘行优先于诊断行，避免继续显示「新品保护」
    const repostLineageIds = new Set(
      stored
        .filter((row) => row.status === 'PROTECTED' && row.lineageId && row.lineageId !== row.itemId)
        .map((row) => row.itemId),
    )
    for (const row of bucket('PROTECTED')) {
      if (!protectedMap.has(row.itemId) || repostLineageIds.has(row.itemId)) protectedMap.set(row.itemId, row)
    }
    for (const row of diagnosed.healthy || []) {
      const key = row.diagnosticKey || row.itemId
      if (key && !protectedMap.has(key)) {
        protectedMap.set(key, {
          ...row,
          protectionReason: 'HEALTHY',
          advice: `点击率健康（曝光充足且不低于偏低线 ${low?.toFixed(2) ?? '—'}%）：建议改价格/详情，不做重发。`,
        })
      }
    }
    for (const row of diagnosed.data_incomplete) {
      const key = row.diagnosticKey || row.itemId
      if (key && !protectedMap.has(key)) protectedMap.set(key, row)
    }
    const protectedList = [...protectedMap.values()]

    const retesting = stored
      .filter((row) => row.status === 'RETESTING')
      .map((row) => apiRow(row, { recovered: recoveredIds.has(row.itemId) }))
    const offlined = bucket('OFFLINED')
    const archived = stored
      .filter((row) => row.status === 'ARCHIVED')
      .map((row) => apiRow(row))

    const picById = {}
    if (cache.available) {
      for (const item of cache.items) {
        if (item && item.itemId) picById[String(item.itemId)] = String(item.picUrl || '')
      }
    }
    for (const rows of [queue, retesting, offlined, protectedList, optimizationCandidates, waitlist]) {
      for (const row of rows) {
        if (!row.picUrl) row.picUrl = picById[String(row.itemId || '')] || ''
      }
    }

    return {
      data_status: {
        available: cache.available,
        reason: cache.reason,
        range: cache.range || '7',
        complete: cache.complete || false,
        fetched_at: cache.fetchedAt ?? null,
        age_hours: cache.ageHours ?? null,
      },
      healthy_count: (diagnosed.healthy || []).length,
      unjudged: (diagnosed.unjudged || []).map((row) => apiRow(row)),
      ctr_lines: lines,
      pool_statuses: Object.fromEntries(stored.map((row) => [row.itemId, row.status])),
      pool_rounds: Object.fromEntries(stored.map((row) => [row.itemId, row.republishRound || 0])),
      top_action_queue: queue.slice(0, 4),
      queue,
      retesting,
      optimization_candidates: optimizationCandidates,
      offlined,
      archived,
      protected: protectedList,
      capacity_waitlist: waitlist,
      new_listing_ids: [
        ...new Set(
          state.logs
            .filter((entry) => entry.action === 'NEW_LISTING' && !entry.data?.changedToRepost)
            .map((entry) => String(entry.itemId || '').trim())
            .filter(Boolean),
        ),
      ],
    }
  }

  async function mutate(fn, { skipWriteIfUnchanged = false } = {}) {
    return withRetry(async () => {
      const { payload, revision, exists } = await readState()
      const state = normalizeState(payload)
      const before = skipWriteIfUnchanged ? JSON.stringify(state) : null
      const result = await fn(state)
      // 只读加载若无任何诊断/池变化，不写云端（避免只读访问推高 revision 与制造冲突）
      if (skipWriteIfUnchanged && JSON.stringify(state) === before) return result
      await writeState(state, revision, exists !== false)
      return result
    })
  }

  async function getDashboard(now = new Date()) {
    const cache = parseVitalityCache(await readVitality(), now)
    const lines = await resolveLines(cache)
    if (!cache.available) {
      const { payload } = await readState()
      return buildDashboard(normalizeState(payload), emptyDiagnosis(), [], cache, now, lines)
    }
    const { state, diagnosed, waitlist } = await mutate(async (draft) => {
      const roundById = {}
      for (const row of Object.values(draft.pool)) roundById[row.itemId] = row.republishRound || 0
      const diagnosis = diagnoseItems(cache.items, now, roundById, lines)
      const waiting = syncCandidates(draft, diagnosis, now, lines)
      return { state: draft, diagnosed: diagnosis, waitlist: waiting }
    }, { skipWriteIfUnchanged: true })
    return buildDashboard(state, diagnosed, waitlist, cache, now, lines)
  }

  async function startOptimization(itemId, now = new Date()) {
    const cache = parseVitalityCache(await readVitality(), now)
    const lines = await resolveLines(cache)
    if (!cache.available) {
      throw new RepublishError('DATA_UNAVAILABLE', '需要新鲜、完整的近 7 天商品活力数据才能开始复测。')
    }
    return mutate(async (state) => {
      const old = state.pool[itemId]
      if (old && ['RETESTING', 'OFFLINED', ...TERMINAL_STATUSES].includes(old.status)) {
        throw new RepublishError('INVALID_STATE', '该商品当前状态不能开始 3 天复测。')
      }
      const roundById = {}
      for (const row of Object.values(state.pool)) roundById[row.itemId] = row.republishRound || 0
      const diagnosed = diagnoseItems(cache.items, now, roundById, lines)
      const item = diagnosed.retest_eligible.find((row) => row.itemId === itemId)
      if (!item) {
        throw new RepublishError(
          'NOT_ELIGIBLE',
          `仅 7 至不足 14 天、点击率为 ${lines?.veryLow?.toFixed(2) ?? '—'}% 至不足 ${lines?.low?.toFixed(2) ?? '—'}% 且无否决项的商品可开始复测。`,
        )
      }
      const active = Object.values(state.pool).filter((row) => QUEUE_STATUSES.has(row.status)).length
      if (active >= POOL_CAPACITY) {
        throw new RepublishError('POOL_FULL', '重发池已满（15 件），当前不能开始复测。')
      }
      const lineageId = old ? old.lineageId : itemId
      const repostRound = old ? old.republishRound || 0 : roundById[itemId] || 0
      const startedAt = formatIso(now)
      state.pool[itemId] = {
        ...(old || {}),
        itemId,
        lineageId,
        title: item.title,
        price: item.price,
        stock: item.stock,
        sales: item.sales,
        createTime: item.createTime,
        listingAgeDays: item.listingAgeDays,
        priorityLevel: 'P2',
        exposure7d: item.exposure7d,
        views7d: item.views7d,
        ctr7d: item.ctr7d,
        inquiryCount: item.inquiryCount,
        orderCount: item.orderCount,
        inPoolAt: old?.inPoolAt || null,
        status: 'RETESTING',
        republishRound: repostRound,
        offlinedAt: old?.offlinedAt || null,
        optimizationStartedAt: startedAt,
        optimizationBaselineCtr: item.ctr7d,
        lastDiagnosis: item.advice,
        protectionReason: null,
        dataUpdatedAt: startedAt,
        picUrl: old?.picUrl || '',
      }
      log(state, {
        itemId,
        title: item.title,
        repostRound,
        action: 'OPTIMIZE',
        now,
        remark: '原位优化已标记，开始 72 小时复测',
        data: { baselineCtr: item.ctr7d },
      })
      return apiRow(state.pool[itemId])
    })
  }

  async function confirmNewListing(itemId, extra = {}, now = new Date()) {
    const id = String(itemId || '').trim()
    if (!id) throw new RepublishError('ITEM_ID_MISSING', '缺少商品 ID，无法确认上新。')
    return mutate(async (state) => {
      // W0-6：已记录过上新，或该 ID 已被记录为某次重发的新商品 → 直接返回现状，不改任何数据
      const alreadyNew = state.logs.some(
        (entry) => entry.action === 'NEW_LISTING' && String(entry.itemId) === id,
      )
      const alreadyRepostedTo = state.logs.some(
        (entry) => entry.action === 'REPOST' && String(entry.relatedItemId) === id,
      )
      if (alreadyNew || alreadyRepostedTo) {
        return apiRow(state.pool[id] || { itemId: id })
      }
      const old = state.pool[id]
      const lineageId = old?.lineageId || id
      const repostRound = old?.republishRound || 0
      const item = {
        itemId: id,
        title: extra.title ?? old?.title ?? '',
        price: extra.price ?? old?.price ?? '',
        stock: extra.stock ?? old?.stock ?? '',
        sales: extra.sales ?? old?.sales ?? '',
        createTime: extra.createTime ?? old?.createTime ?? null,
        listingAgeDays: 0,
        exposure7d: 0,
        views7d: 0,
        ctr7d: 0,
        inquiryCount: 0,
        orderCount: 0,
        queueKind: null,
        priority: null,
        advice: 'CDP 新增确认：真实上新，等待新商品数据',
        picUrl: extra.picUrl ?? old?.picUrl ?? '',
      }
      updateRow(state, item, {
        status: 'PROTECTED',
        lineageId,
        repostRound,
        now,
        inPoolAt: old?.inPoolAt ?? null,
        protectionReason: 'WAITING_NEW_LISTING_DATA',
      })
      log(state, {
        itemId: id,
        title: item.title,
        repostRound,
        action: 'NEW_LISTING',
        now,
        remark: 'CDP 新增确认：真实上新',
      })
      return apiRow(state.pool[id])
    })
  }

  /** 把已确认成新品上架的记录改判为重发（复用 recordRepost 的合并语义）。 */
  async function reclassifyAsRepost(newItemId, oldItemId, extra = {}, now = new Date()) {
    return recordRepost(oldItemId, newItemId, { extra, confirmMerge: true }, now)
  }

  /**
   * 记录一次重发（照实记录，不因 24 小时 / 新 ID 已抓到 / 轮次超限而拒绝）。
   * confirmCdpRepost 与 confirmRepost 都走这里。
   */
  async function recordRepost(oldItemId, newItemId, options = {}, now = new Date()) {
    const prevId = String(oldItemId || '').trim()
    const nextId = String(newItemId || '').trim()
    if (!prevId || !nextId) {
      throw new RepublishError('ITEM_ID_INVALID', '请选择新旧商品 ID。')
    }
    if (prevId === nextId) {
      throw new RepublishError('ITEM_ID_INVALID', '旧商品与新商品 ID 不能相同。')
    }
    if (nextId.length > 64) {
      throw new RepublishError('INVALID_NEW_ITEM_ID', '新商品 ID 过长。')
    }

    const extra = options.extra || {}
    const confirmMerge = Boolean(options.confirmMerge)
    const occurred = options.occurredAt ? parseDateTime(options.occurredAt) || now : now
    const cache = parseVitalityCache(await readVitality(), now)

    return mutate(async (state) => {
      // 同一对（旧、新）已记录 → 不新增（W0-6）
      const existing = state.logs.find(
        (entry) =>
          entry.action === 'REPOST' &&
          !entry.data?.revoked &&
          String(entry.itemId) === prevId &&
          String(entry.relatedItemId) === nextId,
      )
      if (existing) {
        return apiRow(state.pool[nextId] || { itemId: nextId })
      }

      const old = state.pool[prevId]
      const lineageId = old?.lineageId || prevId

      // 旧商品已关联到其他新 ID → 拒绝
      if (old && old.status === 'REPOSTED') {
        const other = state.logs.find(
          (entry) =>
            entry.action === 'REPOST' &&
            !entry.data?.revoked &&
            String(entry.itemId) === prevId &&
            String(entry.relatedItemId) !== nextId,
        )
        if (other) {
          throw new RepublishError(
            'ALREADY_REPOSTED',
            `旧商品已重发到 ${other.relatedItemId}，不能再关联其他新商品。`,
          )
        }
      }

      // 新 ID 已在池中
      const nextRow = state.pool[nextId]
      if (nextRow && nextRow.lineageId !== lineageId) {
        const independent =
          nextRow.lineageId === nextId &&
          (nextRow.republishRound || 0) === 0 &&
          ['QUEUING', 'PROTECTED', 'RETESTING'].includes(nextRow.status)
        if (independent && !confirmMerge) {
          throw new RepublishError(
            'NEEDS_MERGE_CONFIRM',
            '新商品已作为独立上新记录存在，确认并入旧商品血缘吗？',
          )
        }
        if (independent && confirmMerge) {
          // 原“上新”日志保留并标注已改为重发
          const newListingLog = state.logs.find(
            (entry) => entry.action === 'NEW_LISTING' && String(entry.itemId) === nextId,
          )
          if (newListingLog) {
            newListingLog.remark = `${newListingLog.remark || ''}（已改为重发）`
            newListingLog.data = { ...(newListingLog.data || {}), changedToRepost: true }
          }
        } else if (!independent) {
          throw new RepublishError('ITEM_ID_EXISTS', '新商品 ID 已存在于其他重发记录中。')
        }
      }

      // 新商品信息：活力缓存 → extra → 旧记录
      const cached = cache.available
        ? cache.items.find((item) => String(item?.itemId || '').trim() === nextId)
        : null
      const title = cached?.title ?? extra.title ?? old?.title ?? ''
      const price = cached?.price ?? extra.price ?? old?.price ?? ''
      const picUrl = cached?.picUrl ?? extra.picUrl ?? old?.picUrl ?? ''
      const createTime = cached?.createTime ?? extra.createTime ?? null

      const beforeOld = old ? { ...old } : null
      const beforeNew = nextRow ? { ...nextRow } : null

      const newRound = (old?.republishRound || 0) + 1
      const overLimit = newRound > 2
      const noOfflineRecord = !old || old.status !== 'OFFLINED'
      const offlined = old?.offlinedAt ? parseDateTime(old.offlinedAt) : null
      const cooldownActive = Boolean(
        offlined && occurred.getTime() - offlined.getTime() < 24 * 3_600_000,
      )

      // 旧商品 → REPOSTED
      if (old) {
        old.status = 'REPOSTED'
        old.republishRound = newRound
        old.protectionReason = null
        old.dataUpdatedAt = formatIso(occurred)
      } else {
        state.pool[prevId] = {
          itemId: prevId,
          lineageId,
          title: extra.matchedTitle ?? '',
          price: extra.matchedPrice ?? '',
          stock: '',
          sales: '',
          createTime: extra.matchedCreateTime ?? null,
          listingAgeDays: null,
          priorityLevel: null,
          queueKind: null,
          exposure7d: 0,
          views7d: 0,
          ctr7d: 0,
          inquiryCount: 0,
          orderCount: 0,
          inPoolAt: null,
          status: 'REPOSTED',
          republishRound: newRound,
          offlinedAt: null,
          optimizationStartedAt: null,
          optimizationBaselineCtr: null,
          lastDiagnosis: '',
          protectionReason: null,
          overLimit: false,
          dataUpdatedAt: formatIso(occurred),
          picUrl: '',
        }
      }

      // 新商品
      const newStatus = newRound >= 2 ? 'ARCHIVED' : 'PROTECTED'
      const newReason = newRound >= 2 ? 'ROUND_LIMIT' : 'WAITING_NEW_LISTING_DATA'
      const item = {
        itemId: nextId,
        title,
        price,
        stock: '',
        sales: '',
        createTime,
        listingAgeDays: 0,
        exposure7d: 0,
        views7d: 0,
        ctr7d: 0,
        inquiryCount: 0,
        orderCount: 0,
        queueKind: null,
        priority: null,
        advice: '重发记录：已记录新版上架，等待新商品数据',
        picUrl,
      }
      updateRow(state, item, {
        status: newStatus,
        lineageId,
        repostRound: newRound,
        now: occurred,
        inPoolAt: null,
        protectionReason: newReason,
        overLimit,
      })

      log(state, {
        itemId: prevId,
        relatedItemId: nextId,
        title,
        repostRound: newRound,
        action: 'REPOST',
        now: occurred,
        remark: overLimit ? '重发照实记录（超过两轮，标为超限）' : '重发照实记录',
        data: {
          ...(overLimit ? { overLimit: true } : {}),
          ...(noOfflineRecord ? { offlineUnknown: true } : {}),
          ...(cooldownActive ? { cooldownActive: true } : {}),
          before: { old: beforeOld, new: beforeNew },
        },
      })
      if (newRound >= 2) {
        log(state, {
          itemId: nextId,
          title,
          repostRound: newRound,
          action: 'ARCHIVE',
          now: occurred,
          remark: overLimit ? '重发轮次超过两轮，标为超限' : 'lineage 已达到两轮重发上限',
          data: overLimit ? { overLimit: true } : {},
        })
      }
      return apiRow(state.pool[nextId])
    })
  }

  async function confirmCdpRepost(newItemId, oldItemId, extra = {}, now = new Date(), options = {}) {
    return recordRepost(oldItemId, newItemId, { extra, ...options }, now)
  }

  async function confirmOffline(itemId, { offlineConfirmed, materialsPrepared } = {}, now = new Date()) {
    if (!offlineConfirmed || !materialsPrepared) {
      throw new RepublishError('CHECKLIST_REQUIRED', '请先确认已在闲鱼下架且新版首图/标题已准备。')
    }
    const cache = parseVitalityCache(await readVitality(), now)
    const lines = await resolveLines(cache)
    if (!cache.available) {
      throw new RepublishError('DATA_UNAVAILABLE', '需要新鲜、完整的近 7 天数据才能开始下架静置。')
    }
    const diagnosed = diagnoseItems(cache.items, now, {}, lines)
    const candidate = diagnosed.candidates.find((row) => row.itemId === itemId)
    const retestCandidate = diagnosed.retest_eligible.find((row) => row.itemId === itemId)

    return mutate(async (state) => {
      const row = state.pool[itemId]
      if (!row || row.status !== 'QUEUING') {
        throw new RepublishError('INVALID_STATE', '该商品不在排队状态，不能确认下架静置。')
      }
      let resolved = candidate
      if (!resolved) {
        const failedRetest = state.logs.some((entry) => entry.itemId === itemId && entry.action === 'RETEST_FAIL')
        if (retestCandidate && row.priorityLevel === 'P2' && failedRetest) {
          resolved = { ...retestCandidate, priority: 'P2' }
        } else {
          throw new RepublishError('NOT_ELIGIBLE', '该商品当前不符合重发候选条件。')
        }
      }
      const merged = {
        ...resolved,
        priority: row.priorityLevel || resolved.priority,
        advice: resolved.advice || row.lastDiagnosis || '',
      }
      updateRow(state, merged, {
        status: 'OFFLINED',
        lineageId: row.lineageId,
        repostRound: row.republishRound,
        now,
        inPoolAt: row.inPoolAt,
      })
      state.pool[itemId].offlinedAt = formatIso(now)
      log(state, {
        itemId,
        title: row.title,
        repostRound: row.republishRound,
        action: 'OFFLINE',
        now,
        remark: '用户确认闲鱼端已下架且新版物料已准备',
      })
      return apiRow(state.pool[itemId])
    })
  }

  async function manualOffline(item, { offlinedAt } = {}, now = new Date()) {
    const itemId = String(item?.itemId || '').trim()
    if (!itemId) {
      throw new RepublishError('ITEM_ID_MISSING', '缺少商品 ID，无法下架。')
    }
    const rawDate = typeof offlinedAt === 'string' ? parseDateTime(offlinedAt) : offlinedAt
    const offlineDate = rawDate instanceof Date && !Number.isNaN(rawDate.getTime()) ? rawDate : now
    if (offlineDate.getTime() > now.getTime() + 5 * 60_000) {
      throw new RepublishError('OFFLINE_TIME_INVALID', '下架日期不能晚于当前时间。')
    }

    return mutate(async (state) => {
      const old = state.pool[itemId]
      if (old && TERMINAL_STATUSES.has(old.status)) {
        throw new RepublishError('INVALID_STATE', '该商品已归档或已重发，不能再次下架。')
      }
      if (old && old.status === 'OFFLINED') {
        old.offlinedAt = formatIso(offlineDate)
        old.dataUpdatedAt = formatIso(now)
        return apiRow(old)
      }

      const exposure = Math.trunc(Number(item.exposure7d ?? item.exposure) || 0)
      const views = Math.trunc(Number(item.views7d ?? item.viewCount) || 0)
      const ctr = item.ctr7d ?? (exposure > 0 ? (views / exposure) * 100 : 0)
      const merged = {
        ...item,
        itemId,
        title: item.title ?? old?.title ?? '',
        price: item.price ?? old?.price ?? '',
        stock: item.stock ?? old?.stock ?? '',
        sales: item.sales ?? old?.sales ?? '',
        createTime: item.createTime ?? old?.createTime ?? null,
        listingAgeDays: item.listingAgeDays ?? old?.listingAgeDays ?? null,
        exposure7d: exposure,
        views7d: views,
        ctr7d: ctr,
        inquiryCount: Math.trunc(Number(item.inquiryCount ?? item.inquiry) || 0),
        orderCount: Math.trunc(Number(item.orderCount ?? item.payCount) || 0),
        advice: item.advice || old?.lastDiagnosis || '',
        picUrl: item.picUrl ?? old?.picUrl ?? '',
      }
      updateRow(state, merged, {
        status: 'OFFLINED',
        lineageId: old?.lineageId || itemId,
        repostRound: old?.republishRound || 0,
        now,
        inPoolAt: old?.inPoolAt ?? formatIso(now),
        protectionReason: null,
      })
      state.pool[itemId].offlinedAt = formatIso(offlineDate)
      log(state, {
        itemId,
        title: merged.title,
        repostRound: old?.republishRound || 0,
        action: 'OFFLINE',
        now,
        remark: '用户手动下架（暂存）',
        data: { manual: true, offlinedAt: formatIso(offlineDate) },
      })
      return apiRow(state.pool[itemId])
    })
  }

  async function removeOffline(itemId, now = new Date()) {
    return mutate(async (state) => {
      const row = state.pool[itemId]
      if (!row || row.status !== 'OFFLINED') {
        throw new RepublishError('INVALID_STATE', '该商品不在下架区。')
      }
      row.status = 'CANCELED'
      row.protectionReason = 'USER_REMOVED_OFFLINE'
      row.dataUpdatedAt = formatIso(now)
      log(state, {
        itemId,
        title: row.title,
        repostRound: row.republishRound,
        action: 'OFFLINE_REMOVE',
        now,
        remark: '用户从下架区移出',
      })
      return apiRow(row)
    })
  }

  async function confirmRepost(itemId, newItemId, now = new Date(), options = {}) {
    return recordRepost(itemId, newItemId, options, now)
  }

  async function skipItem(itemId, now = new Date()) {
    const day = formatLocalDay(now)
    return mutate(async (state) => {
      const row = state.pool[itemId]
      if (!row) throw new RepublishError('INVALID_STATE', '该商品不在看板中。')
      row.skippedDay = day
      row.dataUpdatedAt = formatIso(now)
      return apiRow(row)
    })
  }

  async function cancelItem(itemId, now = new Date()) {
    if (now.getDay() !== 0) {
      throw new RepublishError('REVIEW_DAY_ONLY', '数据回升复核只在星期日开放移出操作。')
    }
    const cache = parseVitalityCache(await readVitality(), now)
    const lines = await resolveLines(cache)
    if (!cache.available) {
      throw new RepublishError('DATA_UNAVAILABLE', '需要新鲜、完整的近 7 天数据才能复核回升。')
    }
    const observed = diagnoseItems(cache.items, now, {}, lines).observed.find((row) => row.itemId === itemId)
    if (!observed || !lines.available || observed.ctr7d < lines.low) {
      throw new RepublishError('NOT_RECOVERED', `当前没有有效数据证明点击率已回升至偏低线 ${lines?.low?.toFixed(2) ?? '—'}%。`)
    }
    return mutate(async (state) => {
      const row = state.pool[itemId]
      if (!row || !['QUEUING', 'RETESTING'].includes(row.status)) {
        throw new RepublishError('INVALID_STATE', '只有排队中或复测中的商品可以因数据回升而移出。')
      }
      row.status = 'CANCELED'
      row.protectionReason = 'CTR_RECOVERED'
      row.dataUpdatedAt = formatIso(now)
      log(state, {
        itemId,
        title: row.title,
        repostRound: row.republishRound,
        action: 'CANCEL',
        now,
        remark: `星期日复核：近 7 天点击率已回升至偏低线 ${lines?.low?.toFixed(2) ?? '—'}% 或以上`,
      })
      return apiRow(row)
    })
  }

  return {
    getDashboard,
    startOptimization,
    confirmNewListing,
    reclassifyAsRepost,
    recordRepost,
    confirmCdpRepost,
    confirmOffline,
    manualOffline,
    removeOffline,
    confirmRepost,
    skipItem,
    cancelItem,
  }
}
