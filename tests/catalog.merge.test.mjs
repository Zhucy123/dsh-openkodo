/**
 * 目录合并测试：账号 descriptor 与公共目录各答一半。
 *
 * 参考实现（OpenKodo/OpenKodo-magpie-plugin）的 mergeModel 原则：descriptor 覆盖
 * catalog，但 null / undefined / 空串不覆盖——否则一个只报 id 的账号列表会把公共
 * 目录里真实的上下文窗口和价格抹掉。
 *
 * 实测两边的 efforts 也不同（/v1/models 13 个模型带 levels，公共目录 16 个），
 * 所以这里断言的是并集，而不是某一方胜出。
 */
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { callableChatModels, readAccountModels, readPublicCatalog } from '../src/catalog.js'

const PUBLIC = {
  models: [
    { code: 'with-efforts', name: 'Catalogue A', kind: 'chat', reasoning_efforts: ['low', 'high'],
      context_window: 200000, max_output: 8000 },
    { code: 'no-efforts', name: 'Catalogue B', kind: 'chat', context_window: 128000, max_output: 4096 },
    { code: 'descriptor-only', name: 'Catalogue C', kind: 'chat', context_window: 1000000 },
  ],
}

const asCallable = (ids) => new Map(ids.map(id => [id, { vision: false }]))

describe('readAccountModels 读出 descriptor 的 efforts 与上限', () => {
  it('读嵌套 reasoning.efforts', () => {
    const models = readAccountModels({ data: [{ id: 'a', reasoning: { efforts: ['none', 'low', 'max'] } }] })
    assert.deepEqual(models.get('a').efforts, ['none', 'low', 'max'])
  })

  it('读平铺 reasoning_efforts，两种写法等价', () => {
    const models = readAccountModels({ data: [{ id: 'a', reasoning_efforts: ['low', 'medium'] }] })
    assert.deepEqual(models.get('a').efforts, ['low', 'medium'])
  })

  it('嵌套优先于平铺', () => {
    const models = readAccountModels({
      data: [{ id: 'a', reasoning: { efforts: ['nested'] }, reasoning_efforts: ['flat'] }],
    })
    assert.deepEqual(models.get('a').efforts, ['nested'])
  })

  it('去重并丢掉非字符串', () => {
    const models = readAccountModels({ data: [{ id: 'a', reasoning_efforts: ['low', 'low', '', 42, null] }] })
    assert.deepEqual(models.get('a').efforts, ['low'])
  })

  it('没有 efforts 时不写这个键，交由目录值保留', () => {
    const models = readAccountModels({ data: [{ id: 'a' }, { id: 'b', reasoning_efforts: [] }] })
    assert.equal('efforts' in models.get('a'), false)
    assert.equal('efforts' in models.get('b'), false, '空数组等于没报')
  })

  it('读出上下文窗口与输出上限', () => {
    const models = readAccountModels({
      data: [{ id: 'a', context_length: 1000000, max_completion_tokens: 65536 }],
    })
    assert.equal(models.get('a').contextWindow, 1000000)
    assert.equal(models.get('a').maxOutput, 65536)
  })
})

describe('callableChatModels 合并两边而不是互相覆盖', () => {
  it('目录有 efforts、descriptor 没有时保留目录的', () => {
    const rows = callableChatModels(readPublicCatalog(PUBLIC), asCallable(['with-efforts']))
    assert.deepEqual(rows[0].reasoningEfforts, ['low', 'high'])
  })

  it('descriptor 有 efforts、目录没有时补上', () => {
    const callable = new Map([['no-efforts', { vision: false, efforts: ['none', 'low', 'high', 'max'] }]])
    const rows = callableChatModels(readPublicCatalog(PUBLIC), callable)
    assert.deepEqual(rows[0].reasoningEfforts, ['none', 'low', 'high', 'max'])
  })

  it('两边都有时取并集，顺序为目录在前、descriptor 新增的在后', () => {
    const callable = new Map([['with-efforts', { vision: false, efforts: ['high', 'max'] }]])
    const rows = callableChatModels(readPublicCatalog(PUBLIC), callable)
    assert.deepEqual(rows[0].reasoningEfforts, ['low', 'high', 'max'])
  })

  it('descriptor 的 contextWindow 覆盖目录值', () => {
    const callable = new Map([['descriptor-only', { vision: false, contextWindow: 1000000 }]])
    const rows = callableChatModels(readPublicCatalog(PUBLIC), callable)
    assert.equal(rows[0].contextWindow, 1000000)
  })

  it('descriptor 没报上限时保留目录值，空 descriptor 不抹掉真实数据', () => {
    const callable = new Map([['no-efforts', { vision: false }]])
    const rows = callableChatModels(readPublicCatalog(PUBLIC), callable)
    assert.equal(rows[0].contextWindow, 128000)
    assert.equal(rows[0].maxOutput, 4096)
  })
})
