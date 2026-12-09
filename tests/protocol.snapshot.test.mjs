import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import {
  WINDOW_5H_MS,
  WINDOW_7D_MS,
  deriveSnapshot,
  deriveWindow,
  percentText,
} from '../src/protocol.js'
import { OFFICIAL_PAYLOAD, payloadWith } from './fixtures.mjs'

describe('A 正常响应：官方 Go 套餐样例走 deriveSnapshot', () => {
  const snapshot = deriveSnapshot(OFFICIAL_PAYLOAD)

  it('plan / planCode 原样读出，余额与套餐额度按整数微美元保留', () => {
    assert.equal(snapshot.plan, 'Go')
    assert.equal(snapshot.planCode, 'go')
    assert.equal(snapshot.balanceMicros, 93585866)
    assert.equal(snapshot.includedMicros, 100000000)
    assert.equal(snapshot.apiVersion, 1)
  })

  it('5h 窗口已用 534448 / 上限 25000000，百分比约 2.14%', () => {
    assert.equal(snapshot.window5h.usedMicros, 534448)
    assert.equal(snapshot.window5h.limitMicros, 25000000)
    assert.ok(Math.abs(snapshot.window5h.percent - 2.137792) < 1e-6, `5h 百分比应约 2.1378，实际 ${snapshot.window5h.percent}`)
    assert.ok(snapshot.window5h.percent > 2.13 && snapshot.window5h.percent < 2.15)
    assert.equal(percentText(snapshot.window5h.percent), '2.1%')
    assert.equal(snapshot.window5h.active, true)
    assert.equal(snapshot.window5h.tone, 'normal')
  })

  it('7d 窗口已用 16402259 / 上限 50000000，百分比约 32.8%', () => {
    assert.equal(snapshot.window7d.usedMicros, 16402259)
    assert.equal(snapshot.window7d.limitMicros, 50000000)
    assert.ok(Math.abs(snapshot.window7d.percent - 32.804518) < 1e-6, `7d 百分比应约 32.8045，实际 ${snapshot.window7d.percent}`)
    assert.ok(snapshot.window7d.percent > 32.7 && snapshot.window7d.percent < 32.9)
    assert.equal(percentText(snapshot.window7d.percent), '32.8%')
    assert.equal(snapshot.window7d.active, true)
  })

  it('本月窗口约 16.4%，remainingMicros 由整数减法得到', () => {
    assert.equal(snapshot.month.usedMicros, 16402259)
    assert.equal(snapshot.month.limitMicros, 100000000)
    assert.ok(Math.abs(snapshot.month.percent - 16.402259) < 1e-6, `本月百分比应约 16.4023，实际 ${snapshot.month.percent}`)
    assert.ok(snapshot.month.percent > 16.3 && snapshot.month.percent < 16.5)
    assert.equal(percentText(snapshot.month.percent), '16.4%')
    assert.equal(snapshot.month.remainingMicros, 100000000 - 16402259)
    assert.equal(snapshot.month.remainingMicros, 83597741)
    // usage.charged_micros 存在，所以不走差额反推。
    assert.equal(snapshot.month.usedFallback, false)
  })

  it('3 个窗口的重置时刻来自 oldest + 窗口长度，而不是现在 + 长度', () => {
    assert.equal(snapshot.window5h.resetsAt, '2026-12-06T08:22:15.552Z')
    assert.equal(snapshot.window7d.resetsAt, '2026-12-06T10:21:52.288Z')
    assert.equal(snapshot.month.resetsAt, '2026-12-29T00:00:00.000Z')
  })

  it('usage 成功率 714/737 与 token 合计正确', () => {
    assert.equal(snapshot.usage.requests, 737)
    assert.equal(snapshot.usage.succeeded, 714)
    assert.equal(snapshot.usage.failed, 23)
    assert.ok(Math.abs(snapshot.usage.successPercent - (714 / 737) * 100) < 1e-9)
    assert.ok(snapshot.usage.successPercent > 96.8 && snapshot.usage.successPercent < 97.0)
  })

  it('totalTokens = input + output，且是整数相加（无浮点误差）', () => {
    assert.equal(snapshot.usage.totalTokens, 122889939 + 324654)
    assert.equal(snapshot.usage.totalTokens, 123214593)
    assert.equal(snapshot.usage.inputTokens, 122889939)
    assert.equal(snapshot.usage.outputTokens, 324654)
    assert.equal(snapshot.usage.cachedTokens, 112238830)
    assert.equal(snapshot.usage.cacheWriteTokens, 4102337)
  })

  it('cacheHitPercent 直接取 usage.cache_hit_pct（约 91.333），不用 cached/input 重算', () => {
    assert.equal(snapshot.usage.cacheHitPercent, 91.3331146)
    assert.ok(snapshot.usage.cacheHitPercent > 91.3 && snapshot.usage.cacheHitPercent < 91.4)
    const recomputed = (112238830 / 122889939) * 100
    assert.notEqual(snapshot.usage.cacheHitPercent, recomputed, '上报值优先于重算值')
    assert.equal(snapshot.usage.costMicros, 16402259)
  })

  it('请求护栏 h5 = 24/70000，d7 = 717 无上限', () => {
    assert.equal(snapshot.requests.h5.used, 24)
    assert.equal(snapshot.requests.h5.limit, 70000)
    assert.ok(Math.abs(snapshot.requests.h5.percent - (24 / 70000) * 100) < 1e-12)
    assert.equal(snapshot.requests.d7.used, 717)
    assert.equal(snapshot.requests.d7.limit, null)
    assert.equal(snapshot.requests.d7.percent, 0)
  })

  it('7d 请求上限：别名字段顺序读取，缺失时保持 null（不编造数值）', () => {
    assert.equal(deriveSnapshot(payloadWith({ requests_limit_7d: 10000 })).requests.d7.limit, 10000)
    assert.equal(deriveSnapshot(payloadWith({ requests_limit_week: 20000 })).requests.d7.limit, 20000)
    assert.equal(deriveSnapshot(payloadWith({ request_limit_7d: 30000 })).requests.d7.limit, 30000)
    assert.equal(deriveSnapshot(payloadWith({ requests_7d_limit: 40000 })).requests.d7.limit, 40000)
    assert.equal(deriveSnapshot(payloadWith({ requests_limit_7d: 10000, requests_7d_limit: 40000 })).requests.d7.limit, 10000)
    // 上游未补字段时维持 null、百分比 0%（既有行为），不编造。
    assert.equal(deriveSnapshot(payloadWith({})).requests.d7.limit, null)
    assert.equal(deriveSnapshot(payloadWith({})).requests.d7.percent, 0)
    // 读到时百分比按 used/limit 计算：717/10000 = 7.17%。
    const snap = deriveSnapshot(payloadWith({ requests_limit_7d: 10000 }))
    assert.ok(Math.abs(snap.requests.d7.percent - 7.17) < 1e-9)
    // 非法值按 asCount 语义视为缺失，继续尝试下一个别名。
    assert.equal(deriveSnapshot(payloadWith({ requests_limit_7d: 'bad', requests_limit_week: 20000 })).requests.d7.limit, 20000)
  })

  it('modelWindows 长度 1 且保留 claude-haiku-5-5 的 24/9302', () => {
    assert.equal(snapshot.modelWindows.length, 1)
    const [row] = snapshot.modelWindows
    assert.equal(row.model, 'claude-haiku-5-5')
    assert.equal(row.used, 24)
    assert.equal(row.limit, 9302)
    assert.ok(Math.abs(row.percent - (24 / 9302) * 100) < 1e-12)
  })

  it('正常响应的 warnings 为空，per_model_limits_enforced 透传，models 为 null', () => {
    assert.deepEqual(snapshot.warnings, [])
    assert.equal(snapshot.perModelLimitsEnforced, true)
    assert.equal(snapshot.models, null, '上游没给 model_spend/model_limits 时没有模型行')
  })
})

describe('B 空窗口：oldest 为 null 时不伪造倒计时', () => {
  it('oldest_5h = null → window5h.active === false 且 resetsAt === null', () => {
    const snapshot = deriveSnapshot(payloadWith({ oldest_5h: null }))
    assert.equal(snapshot.window5h.active, false)
    assert.equal(snapshot.window5h.resetsAt, null, '窗口未激活时严禁伪造倒计时')
    // 同一 payload 的 7d 仍然激活，用来证明不是整体失效。
    assert.equal(snapshot.window7d.active, true)
  })

  it('oldest_7d = null → window7d.active === false 且 resetsAt === null', () => {
    const snapshot = deriveSnapshot(payloadWith({ oldest_7d: null }))
    assert.equal(snapshot.window7d.active, false)
    assert.equal(snapshot.window7d.resetsAt, null)
    assert.equal(snapshot.window5h.active, true)
  })

  it('两个 oldest 都为 null 时 warnings 含 window5hInactive 与 window7dInactive', () => {
    const snapshot = deriveSnapshot(payloadWith({ oldest_5h: null, oldest_7d: null }))
    assert.ok(snapshot.warnings.includes('window5hInactive'), `warnings 应含 window5hInactive，实际 ${JSON.stringify(snapshot.warnings)}`)
    assert.ok(snapshot.warnings.includes('window7dInactive'), `warnings 应含 window7dInactive，实际 ${JSON.stringify(snapshot.warnings)}`)
    assert.equal(snapshot.window5h.resetsAt, null)
    assert.equal(snapshot.window7d.resetsAt, null)
  })

  it('窗口未激活但已用额度照常读出（不清零已发生的数据）', () => {
    const snapshot = deriveSnapshot(payloadWith({ oldest_5h: null }))
    assert.equal(snapshot.window5h.usedMicros, 534448)
    assert.equal(snapshot.window5h.limitMicros, 25000000)
    assert.equal(snapshot.window5h.percent, 2.137792)
  })

  it('oldest_5h 有值时 resetsAt 毫秒级等于 oldest + 5 小时', () => {
    const oldest = '2026-12-06T03:22:15.552406Z'
    const window = deriveWindow({ used: 1, limit: 10, oldest, spanMs: WINDOW_5H_MS })
    assert.equal(window.active, true)
    assert.equal(Date.parse(window.resetsAt), Date.parse(oldest) + WINDOW_5H_MS)
    assert.equal(Date.parse(window.resetsAt) - Date.parse(oldest), 18_000_000)
  })

  it('oldest_7d 有值时 resetsAt 毫秒级等于 oldest + 7 天', () => {
    const oldest = '2026-11-29T10:21:52.288727Z'
    const window = deriveWindow({ used: 1, limit: 10, oldest, spanMs: WINDOW_7D_MS })
    assert.equal(window.active, true)
    assert.equal(Date.parse(window.resetsAt), Date.parse(oldest) + WINDOW_7D_MS)
    assert.equal(Date.parse(window.resetsAt) - Date.parse(oldest), 604_800_000)
  })

  it('deriveSnapshot 里 5h/7d 的 resetsAt 与 oldest + span 严格相等', () => {
    const snapshot = deriveSnapshot(OFFICIAL_PAYLOAD)
    assert.equal(Date.parse(snapshot.window5h.resetsAt), Date.parse(OFFICIAL_PAYLOAD.oldest_5h) + WINDOW_5H_MS)
    assert.equal(Date.parse(snapshot.window7d.resetsAt), Date.parse(OFFICIAL_PAYLOAD.oldest_7d) + WINDOW_7D_MS)
  })

  it('oldest 不是合法时间时同样按未激活处理', () => {
    const snapshot = deriveSnapshot(payloadWith({ oldest_5h: 'not-a-date', oldest_7d: '' }))
    assert.equal(snapshot.window5h.active, false)
    assert.equal(snapshot.window5h.resetsAt, null)
    assert.equal(snapshot.window7d.active, false)
    assert.equal(snapshot.window7d.resetsAt, null)
  })
})
