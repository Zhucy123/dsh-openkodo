/**
 * 上游新字段的口径测试。
 *
 * 这组用例对应参考实现 OpenKodo/OpenKodo-magpie-plugin 的做法：上游
 * `/api/plugin/usage` 现在直接回百分比（`plan_used_pct`、`window_5h_used_pct`、
 * `window_7d_used_pct`）与重置时刻（`resets_5h_at`、`resets_7d_at`），这些是账期
 * 自己的数字，应当优先于本地推算。
 *
 * 每条用例都写成"上游报了就照抄、没报才回落"，因为回落路径一旦被误当主路径，
 * 就会重现 `usage.charged_micros`（近 30 天滚动）被当成"本月已用"的偏差。
 */
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { parseInstant } from '../src/protocol.js'
import { deriveMonth, deriveSnapshot, deriveWindow, WINDOW_5H_MS } from '../src/protocol.js'
import { OFFICIAL_PAYLOAD, payloadWith } from './fixtures.mjs'

describe('月窗口：plan_used_pct 优先', () => {
  it('上游报了 plan_used_pct 就用它，不再从 usage.charged_micros 推', () => {
    // 真实账号上两者会分叉：账期不是 30 天前开始的，滚动 30 天用量偏大。
    const payload = payloadWith({
      plan_used_pct: 22.28,
      usage: { ...OFFICIAL_PAYLOAD.usage, charged_micros: 30503495, cost_micros: 30503495 },
    })
    const month = deriveMonth(payload)
    assert.equal(month.percent, 22.28)
    assert.equal(month.percentFromUpstream, true)
    assert.equal(month.usedFallback, false)
  })

  it('usedMicros 与 remainingMicros 跟着同一个百分比换算，三者描述同一账期', () => {
    const month = deriveMonth(payloadWith({ plan_used_pct: 22.28 }))
    // 22.28% of 100000000 = 22280000
    assert.equal(month.usedMicros, 22280000)
    assert.equal(month.remainingMicros, 100000000 - 22280000)
  })

  it('没有 plan_used_pct 时回落到 usage.charged_micros', () => {
    const month = deriveMonth(OFFICIAL_PAYLOAD)
    assert.equal(month.percentFromUpstream, false)
    assert.equal(month.usedMicros, 16402259)
    assert.equal(month.usedFallback, false, '有 charged_micros 就不算差额反推')
  })

  it('plan_used_pct 是 0 也算上报（0 是最紧的窗口读数，不能当作缺失）', () => {
    const month = deriveMonth(payloadWith({ plan_used_pct: 0 }))
    assert.equal(month.percent, 0)
    assert.equal(month.percentFromUpstream, true)
    assert.equal(month.usedMicros, 0)
  })

  it('plan_used_pct 非数字 / 负数按缺失处理，不许把 NaN 带进 UI', () => {
    for (const value of ['', 'abc', null, undefined, -1, Number.NaN]) {
      const month = deriveMonth(payloadWith({ plan_used_pct: value }))
      assert.equal(month.percentFromUpstream, false, `plan_used_pct=${String(value)} 不该被当成上报`)
      assert.ok(Number.isFinite(month.percent))
    }
  })
})

describe('5h / 7d 窗口：resets_*_at 与 window_*_used_pct 优先', () => {
  it('重置时刻用上游的 resets_5h_at，而不是 oldest_5h + 5h', () => {
    // 固定块从账期起点数，与"最后一次消费时间"无关，两者会分开。
    const payload = payloadWith({
      oldest_5h: '2026-12-09T05:00:00Z',
      resets_5h_at: '2026-12-09T10:00:00Z',
    })
    const snapshot = deriveSnapshot(payload)
    assert.equal(snapshot.window5h.resetsAt, '2026-12-09T10:00:00.000Z')
  })

  it('没有 resets_5h_at 时才回落到 oldest_5h + 窗口长度', () => {
    const window = deriveWindow({
      used: 1, limit: 10, oldest: '2026-12-06T03:22:15.552Z', spanMs: WINDOW_5H_MS,
    })
    assert.equal(window.resetsAt, '2026-12-06T08:22:15.552Z')
  })

  it('上游报了 window_7d_used_pct 就照抄，不再由金额相除', () => {
    const snapshot = deriveSnapshot(payloadWith({ window_7d_used_pct: 12.83 }))
    assert.equal(snapshot.window7d.percent, 12.83)
    assert.equal(snapshot.window7d.percentFromUpstream, true)
  })

  it('上游没报百分比时仍按 已用 / 上限 计算', () => {
    const snapshot = deriveSnapshot(OFFICIAL_PAYLOAD)
    assert.equal(snapshot.window5h.percentFromUpstream, false)
    assert.ok(Math.abs(snapshot.window5h.percent - 2.137792) < 1e-6)
  })

  it('只给了 resets 的窗口算作 active：有真实倒计时就不该当作未启用', () => {
    const snapshot = deriveSnapshot(payloadWith({
      oldest_5h: null,
      resets_5h_at: '2026-12-09T10:00:00Z',
    }))
    assert.equal(snapshot.window5h.active, true)
    assert.equal(snapshot.window5h.resetsAt, '2026-12-09T10:00:00.000Z')
  })

  it('resets 与 oldest 都没有时窗口仍不是 active，不编造倒计时', () => {
    const snapshot = deriveSnapshot(payloadWith({ oldest_7d: null, resets_7d_at: null }))
    assert.equal(snapshot.window7d.active, false)
    assert.equal(snapshot.window7d.resetsAt, null)
  })
})

describe('parseInstant 容错', () => {
  it('接受 ISO 串', () => {
    assert.equal(parseInstant('2026-12-09T10:00:00Z'), Date.parse('2026-12-09T10:00:00Z'))
  })

  it('接受秒级 epoch，按秒乘 1000', () => {
    assert.equal(parseInstant(1_766_000_000), 1_766_000_000_000)
    assert.equal(parseInstant('1766000000'), 1_766_000_000_000)
  })

  it('接受毫秒级 epoch，原样保留', () => {
    assert.equal(parseInstant(1_766_000_000_000), 1_766_000_000_000)
    assert.equal(parseInstant('1766000000000'), 1_766_000_000_000)
  })

  it('空值 / 非零非正数 / 无法解析的文本一律 null', () => {
    for (const value of ['', '   ', 'not-a-date', 0, -1, null, undefined, {}, []]) {
      assert.equal(parseInstant(value), null, `${String(value)} 应解析为 null`)
    }
  })
})

describe('model_window 单对象也读', () => {
  it('没有 model_windows 数组时用 model_window 单对象兜底', () => {
    const snapshot = deriveSnapshot(payloadWith({
      model_windows: [],
      model_window: { model: 'claude-haiku-5-5', used: 24, limit: 9302 },
    }))
    assert.equal(snapshot.modelWindows.length, 1)
    assert.equal(snapshot.modelWindows[0].model, 'claude-haiku-5-5')
    assert.equal(snapshot.modelWindows[0].used, 24)
  })

  it('两者都在时以数组为准，避免同一模型出现两行', () => {
    const snapshot = deriveSnapshot(payloadWith({
      model_windows: [{ model: 'a', used: 1, limit: 10 }],
      model_window: { model: 'b', used: 9, limit: 10 },
    }))
    assert.deepEqual(snapshot.modelWindows.map(row => row.model), ['a'])
  })

  it('model_window 是空对象时什么都不产出', () => {
    const snapshot = deriveSnapshot(payloadWith({ model_windows: [], model_window: {} }))
    assert.deepEqual(snapshot.modelWindows, [])
  })
})
