import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { deriveModelWindows, deriveSnapshot } from '../src/protocol.js'

describe('J deriveModelWindows 排序：最接近护栏的模型排最前', () => {
  it('按 percent 降序排列', () => {
    const rows = deriveModelWindows([
      { model: 'low', used: 1, limit: 100 },
      { model: 'high', used: 90, limit: 100 },
      { model: 'mid', used: 50, limit: 100 },
    ])
    assert.deepEqual(rows.map(row => row.model), ['high', 'mid', 'low'])
    assert.deepEqual(rows.map(row => row.percent), [90, 50, 1])
  })

  it('percent 相同时按模型名升序，保证轮询之间列表稳定', () => {
    const rows = deriveModelWindows([
      { model: 'zeta', used: 5, limit: 100 },
      { model: 'alpha', used: 5, limit: 100 },
      { model: 'mike', used: 5, limit: 100 },
    ])
    assert.deepEqual(rows.map(row => row.model), ['alpha', 'mike', 'zeta'])
  })

  it('百分比与名称都相同时输入顺序不影响结果（稳定排序）', () => {
    const forward = deriveModelWindows([
      { model: 'a', used: 1, limit: 10 },
      { model: 'b', used: 1, limit: 10 },
    ])
    const backward = deriveModelWindows([
      { model: 'b', used: 1, limit: 10 },
      { model: 'a', used: 1, limit: 10 },
    ])
    assert.deepEqual(forward.map(row => row.model), backward.map(row => row.model))
    assert.deepEqual(forward.map(row => row.model), ['a', 'b'])
  })

  it('没有上限（percent 为 0）的行沉到末尾，并按名字排序', () => {
    const rows = deriveModelWindows([
      { model: 'zulu', used: 7 },
      { model: 'bravo', used: 3 },
      { model: 'used-up', used: 10, limit: 10 },
    ])
    assert.deepEqual(rows.map(row => row.model), ['used-up', 'bravo', 'zulu'])
    assert.equal(rows[0].percent, 100)
    assert.equal(rows[1].percent, 0)
    assert.equal(rows[1].limit, null)
  })

  it('排序不改动每行的数值', () => {
    const rows = deriveModelWindows([{ model: 'x', used: 24, limit: 9302 }])
    assert.equal(rows.length, 1)
    assert.equal(rows[0].used, 24)
    assert.equal(rows[0].limit, 9302)
    assert.ok(Math.abs(rows[0].percent - (24 / 9302) * 100) < 1e-12)
  })

  it('单条对象输入仍被接受，并包装成数组', () => {
    const rows = deriveModelWindows({ model: 'solo', used: 5, limit: 10 })
    assert.equal(rows.length, 1)
    assert.equal(rows[0].model, 'solo')
    assert.equal(rows[0].percent, 50)
  })

  it('缺失 / 空 / 非法输入给空数组而不是抛错', () => {
    assert.deepEqual(deriveModelWindows(null), [])
    assert.deepEqual(deriveModelWindows(undefined), [])
    assert.deepEqual(deriveModelWindows([]), [])
    assert.deepEqual(deriveModelWindows('nope'), [])
    assert.deepEqual(deriveModelWindows([{ used: 1, limit: 2 }]), [], '没有 model 名的行被丢弃')
    assert.deepEqual(deriveModelWindows([null, 42, 'x']), [])
  })

  it('deriveSnapshot 里的 modelWindows 也带排序', () => {
    const snapshot = deriveSnapshot({
      model_windows: [
        { model: 'calm', used: 1, limit: 100 },
        { model: 'busy', used: 95, limit: 100 },
      ],
    })
    assert.deepEqual(snapshot.modelWindows.map(row => row.model), ['busy', 'calm'])
    assert.equal(snapshot.modelWindows[0].percent, 95)
  })
})
