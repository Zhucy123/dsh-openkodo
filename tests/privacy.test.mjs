import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { deriveSnapshot, maskEmail } from '../src/protocol.js'
import { OFFICIAL_PAYLOAD, payloadWith } from './fixtures.mjs'

describe('I maskEmail：只让打码后的地址过线', () => {
  it('someone@example.com → s***@example.com，保留首字母与完整域名', () => {
    assert.equal(maskEmail('someone@example.com'), 's***@example.com')
    assert.equal(maskEmail('a@b.co'), 'a***@b.co', '单字符本地部分也要打码')
  })

  it('打码结果绝不含原地址的本地部分', () => {
    const masked = maskEmail('someone@example.com')
    assert.ok(!masked.includes('someone'), `结果不得含本地部分：${masked}`)
    assert.ok(!masked.includes('@example.com') || masked.endsWith('@example.com'), '域名保留，本地部分只留首字母')
    assert.equal(masked.split('@')[0], 's***')
  })

  it('非地址 / 空 / 无 @ 时返回 null', () => {
    assert.equal(maskEmail(''), null)
    assert.equal(maskEmail('   '), null)
    assert.equal(maskEmail('noatsign'), null)
    assert.equal(maskEmail('@example.com'), null, '没有本地部分不算地址')
    assert.equal(maskEmail('user@'), null, '没有域名不算地址')
    assert.equal(maskEmail(null), null)
    assert.equal(maskEmail(undefined), null)
    assert.equal(maskEmail(42), null)
    assert.equal(maskEmail({ email: 'a@b.co' }), null)
  })

  it('前后空白被 trim 后再打码', () => {
    assert.equal(maskEmail('  padded@example.com  '), 'p***@example.com')
  })

  it('多段 @ 时以最后一个 @ 切分，不会透出多余内容', () => {
    const masked = maskEmail('weird@name@example.com')
    assert.equal(masked, 'w***@example.com')
    assert.ok(!masked.includes('weird'))
    assert.ok(!masked.includes('name'))
  })
})

describe('I deriveSnapshot.emailMasked：明文 email 不外泄', () => {
  it('payload 带 email 时快照只留打码形式', () => {
    const snapshot = deriveSnapshot(payloadWith({ email: 'someone@example.com' }))
    assert.equal(snapshot.emailMasked, 's***@example.com')
    assert.ok(!JSON.stringify(snapshot).includes('someone@example.com'), '整个快照里不得出现明文地址')
  })

  it('payload 没有 email 时 emailMasked 为 null', () => {
    assert.equal(deriveSnapshot(OFFICIAL_PAYLOAD).emailMasked, null)
    assert.equal(deriveSnapshot({}).emailMasked, null)
    assert.equal(deriveSnapshot({ email: 'not-an-address' }).emailMasked, null)
    assert.equal(deriveSnapshot({ email: null }).emailMasked, null)
  })

  it('畸形 payload 也不会抛错', () => {
    assert.equal(deriveSnapshot(null).emailMasked, null)
    assert.equal(deriveSnapshot([]).emailMasked, null)
    assert.equal(deriveSnapshot('text').emailMasked, null)
  })
})
