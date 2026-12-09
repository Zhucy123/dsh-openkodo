/**
 * 模型覆盖区：已接入的行是固定对勾，且能力取自官方目录。
 *
 * 三个要点，对应面板里那条"对话模型已接入 N / 可调用 M 个"：
 *   1. 已接入 = 完成状态，显示固定对勾，不再是一个待勾选的复选框；
 *   2. 只有还能动的行（未接入）才是控件；不可调用的行给固定叉号；
 *   3. 名称、上下文、思考档位、是否支持图片一律来自官方目录 / 账号 descriptor，
 *      本地路由里存了什么不影响这里显示什么。
 */
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { describeChatModels, readAccountModels, readPublicCatalog } from '../src/catalog.js'

const PUB = {
  models: [
    { code: 'wired', name: 'Official Wired', kind: 'chat', context_window: 111111, max_output: 1111,
      reasoning_efforts: ['official-low'], capabilities: ['vision'] },
    { code: 'orphan', name: 'Official Orphan', kind: 'chat', context_window: 222222, max_output: 2222,
      reasoning_efforts: ['official-high'] },
  ],
}

describe('已接入的行不再沿用本地配置', () => {
  it('行里的一切取自官方目录，而不是本地路由写过的值', () => {
    const catalog = readPublicCatalog(PUB)
    // 账号列表只报 id 和模态，其余都交给目录；这是刷新后的真实形状。
    const callable = new Map([['wired', { vision: true }]])
    const rows = describeChatModels(
      [{ ...catalog.get('wired'), vision: true }],
      ['wired'],
      catalog,
    )
    assert.equal(rows[0].state, 'declared')
    assert.equal(rows[0].name, 'Official Wired')
    assert.equal(rows[0].contextWindow, 111111)
    assert.equal(rows[0].maxOutput, 1111)
    assert.deepEqual(rows[0].efforts, ['official-low'])
    assert.equal(rows[0].vision, true)
  })

  it('不可调用的已声明模型也用官方目录描述，不给空白行', () => {
    const catalog = readPublicCatalog(PUB)
    const rows = describeChatModels([], ['orphan'], catalog)
    assert.equal(rows.length, 1)
    assert.equal(rows[0].state, 'extra')
    assert.equal(rows[0].name, 'Official Orphan')
    assert.equal(rows[0].contextWindow, 222222)
    assert.equal(rows[0].maxOutput, 2222)
    assert.deepEqual(rows[0].efforts, ['official-high'])
  })

  it('两个来源都不认识的已声明 id 才留空，且不编造能力', () => {
    const rows = describeChatModels([], ['mystery'], readPublicCatalog(PUB))
    assert.equal(rows[0].code, 'mystery')
    assert.equal(rows[0].name, 'mystery')
    assert.equal(rows[0].contextWindow, null)
    assert.deepEqual(rows[0].efforts, [])
    assert.equal(rows[0].vision, false)
  })

  it('没给目录时退回旧行为，不会抛错', () => {
    const rows = describeChatModels([], ['orphan'])
    assert.equal(rows[0].state, 'extra')
    assert.equal(rows[0].name, 'orphan')
  })
})

describe('账号 descriptor 描述的是当前 key 的能力', () => {
  it('图片支持来自账号列表而不是目录宣称', () => {
    const catalog = readPublicCatalog(PUB)
    // 目录说 wired 支持图片，但这一把 key 明确只给了纯文本。
    const callable = new Map([['wired', { vision: false }]])
    const rows = describeChatModels([{ ...catalog.get('wired'), vision: false }], ['wired'], catalog)
    assert.equal(rows[0].vision, false, 'key 自己说不能发图，就不能显示成支持图片')
  })

  it('descriptor 的思考档位会补进目录没有档位的模型', () => {
    const pub = { models: [{ code: 'x', name: 'X', kind: 'chat', context_window: 100, max_output: 10 }] }
    const catalog = readPublicCatalog(pub)
    const account = readAccountModels({ data: [{ id: 'x', reasoning: { efforts: ['low', 'high'] }, context_length: 100 }] })
    const facts = account.get('x')
    const rows = describeChatModels(
      [{ ...catalog.get('x'), reasoningEfforts: facts.efforts, contextWindow: facts.contextWindow }],
      ['x'],
      catalog,
    )
    assert.deepEqual(rows[0].efforts, ['low', 'high'])
  })
})
