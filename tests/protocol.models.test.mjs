import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import {
  deriveModels,
  deriveSnapshot,
  filterModels,
  readModelLimits,
  readModelSpend,
} from '../src/protocol.js'
import { payloadWith } from './fixtures.mjs'

/** A month object shaped like deriveMonth's return, for direct deriveModels calls. */
const MONTH = Object.freeze({
  usedMicros: 16402259,
  limitMicros: 100000000,
  remainingMicros: 83597741,
  percent: 16.402259,
  resetsAt: '2026-12-29T00:00:00.000Z',
  usedFallback: false,
})

describe('E 未来扩展字段 model_spend / model_limits', () => {
  it('对象形式的两个字段被读出：两行、按模型名排序、a 为 25%、a 剩余 15000000、b 上限为 null', () => {
    const payload = payloadWith({
      model_spend: { b: 2_000_000, a: 5_000_000 },
      model_limits: { a: 20_000_000 },
    })
    const rows = deriveModels(payload, MONTH)

    assert.ok(Array.isArray(rows), 'deriveModels 应返回数组')
    assert.equal(rows.length, 2)
    assert.deepEqual(rows.map(row => row.model), ['a', 'b'], '行必须按模型名排序')

    const [a, b] = rows
    assert.equal(a.spentMicros, 5_000_000)
    assert.equal(a.limitMicros, 20_000_000)
    assert.equal(a.percent, 25, 'a 的 percent 应为 25%')
    assert.equal(a.remainingMicros, 15_000_000, 'a 的 remainingMicros = 20000000 - 5000000')
    assert.equal(a.usableMicros, 15_000_000)
    assert.equal(a.limitedByPlan, false)

    assert.equal(b.spentMicros, 2_000_000)
    assert.equal(b.limitMicros, null, 'b 没有单模型上限')
    assert.equal(b.percent, 0, '没有上限时百分比安全返回 0')
    assert.equal(b.remainingMicros, null)
    assert.equal(b.usableMicros, MONTH.remainingMicros, '没有模型上限时可用额取套餐剩余')
  })

  it('本月套餐剩余小于单模型剩余时：limitedByPlan 为 true，usableMicros 取套餐剩余', () => {
    const payload = payloadWith({
      model_spend: { a: 5_000_000 },
      model_limits: { a: 20_000_000 },
    })
    const tightMonth = { ...MONTH, remainingMicros: 1_000_000 }
    const rows = deriveModels(payload, tightMonth)

    assert.equal(rows.length, 1)
    const [a] = rows
    assert.equal(a.remainingMicros, 15_000_000, '单模型自身的剩余不变')
    assert.equal(a.limitedByPlan, true, '套餐剩余更小时应标注受套餐限制')
    assert.equal(a.usableMicros, 1_000_000, 'usableMicros 取两者较小值')
  })

  it('套餐剩余大于模型剩余时不标 limitedByPlan，usableMicros 为模型剩余', () => {
    const payload = payloadWith({ model_spend: { a: 19_000_000 }, model_limits: { a: 20_000_000 } })
    const [a] = deriveModels(payload, MONTH)
    assert.equal(a.remainingMicros, 1_000_000)
    assert.equal(a.usableMicros, 1_000_000)
    assert.equal(a.limitedByPlan, false)
  })

  it('数组形式 model_spend 也能被 readModelSpend 读到', () => {
    const listed = [
      { model: 'x', cost_micros: 1 },
      { model: 'y', spend_micros: 2 },
      { model: 'z', charged_micros: 3 },
    ]
    const spend = readModelSpend(listed)
    assert.ok(spend instanceof Map)
    assert.equal(spend.size, 3)
    assert.equal(spend.get('x'), 1)
    assert.equal(spend.get('y'), 2)
    assert.equal(spend.get('z'), 3)
    assert.deepEqual([...spend.entries()], [['x', 1], ['y', 2], ['z', 3]])
  })

  it('数组形式 model_limits 同样可读', () => {
    const limits = readModelLimits([{ model: 'm', limit_micros: 500 }, { model: 'n', credits_micros: 700 }])
    assert.ok(limits instanceof Map)
    assert.equal(limits.get('m'), 500)
    assert.equal(limits.get('n'), 700)
  })

  it('数组形式喂给 deriveModels 也能出完整行', () => {
    const payload = payloadWith({
      model_spend: [{ model: 'a', cost_micros: 5_000_000 }, { model: 'b', cost_micros: 2_000_000 }],
      model_limits: [{ model: 'a', limit_micros: 20_000_000 }],
    })
    const rows = deriveModels(payload, MONTH)
    assert.equal(rows.length, 2)
    assert.deepEqual(rows.map(row => row.model), ['a', 'b'])
    assert.equal(rows[0].percent, 25)
    assert.equal(rows[0].remainingMicros, 15_000_000)
    assert.equal(rows[1].limitMicros, null)
  })

  it('payload 没有这两个字段时 deriveModels 返回 null', () => {
    assert.equal(deriveModels({}, MONTH), null)
    assert.equal(deriveModels(payloadWith({}), MONTH), null)
    assert.equal(deriveModels({ plan: 'Go', cost_5h_micros: 1 }, MONTH), null)
    // 空对象 / 空数组等价于没有字段。
    assert.equal(deriveModels({ model_spend: {}, model_limits: {} }, MONTH), null)
    assert.equal(deriveModels({ model_spend: [], model_limits: [] }, MONTH), null)
  })

  it('readModelSpend / readModelLimits 对非对象、非数组返回 null', () => {
    assert.equal(readModelSpend(undefined), null)
    assert.equal(readModelSpend(null), null)
    assert.equal(readModelSpend('a:1'), null)
    assert.equal(readModelSpend(42), null)
    assert.equal(readModelLimits(undefined), null)
    assert.equal(readModelLimits('nope'), null)
  })

  it('非法金额被忽略，不会写出 NaN 行', () => {
    const spend = readModelSpend({ a: 'not-a-number', b: -1, c: Number.NaN, d: 1_000 })
    assert.deepEqual([...spend.entries()], [['d', 1_000]])
  })

  it('deriveSnapshot 把模型行接进去，并按 usedModelsOnly 过滤', () => {
    const payload = payloadWith({
      model_spend: { a: 5_000_000, b: 0 },
      model_limits: { a: 20_000_000 },
    })
    const snapshot = deriveSnapshot(payload)
    assert.equal(snapshot.models.length, 2, '快照里保留全部行')
    assert.deepEqual(snapshot.models.map(row => row.model), ['a', 'b'])
    assert.equal(snapshot.models[0].percent, 25)
    assert.equal(snapshot.models[0].usableMicros, Math.min(15_000_000, snapshot.month.remainingMicros))

    const used = filterModels(snapshot.models, true)
    assert.deepEqual(used.map(row => row.model), ['a'], 'usedModelsOnly 滤掉零消耗模型')
    assert.equal(filterModels(snapshot.models, false).length, 2)
    assert.equal(filterModels(null, true), null)
  })
})
