import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { countText, formatUsd } from '../src/protocol.js'
import { normalizeKey } from '../src/credentials.js'

/**
 * Regression guards for two defects that used to live in `src/`.
 *
 * Both regexes in `protocol.js` were double-escaped, so thousands grouping never
 * matched; `normalizeKey` trims before validating, which is deliberate. These
 * assertions are now unconditional: they fail if either regresses.
 */
describe('回归守卫：已修复的两处正则 / 已验证的 trim 语义', () => {
  it('groupThousands 生效：countText 输出千位分隔符', () => {
    assert.equal(countText(122_889_939), '122,889,939')
    assert.equal(countText(1_234_567), '1,234,567')
    assert.equal(countText(1_000), '1,000')
    assert.equal(countText(999), '999', '三位数不加逗号')
    assert.equal(countText(0), '0')
  })

  it('formatUsd 的大额输出同时吃到分隔符与小数点裁剪', () => {
    assert.equal(formatUsd(123_456_789_012), '$123,456.79')
    assert.equal(formatUsd(1_234_567_890_000), '$1,234,567.89')
    // 小于 $1 的刻度不受分隔符影响，但受小数裁剪影响。
    assert.equal(formatUsd(5_000), '$0.005')
    assert.equal(formatUsd(534_448), '$0.5344')
  })

  it('normalizeKey 对结尾换行是有意 trim：剥掉后放行，残留值不含控制字符', () => {
    assert.equal(normalizeKey('ok_live_x\n'), 'ok_live_x', '粘贴带换行的 Key 是常见操作，剥掉即可')
    assert.equal(normalizeKey('ok_live_x\r\n'), 'ok_live_x')
    assert.equal(normalizeKey('ok_live_x\t'), 'ok_live_x')
    assert.equal(normalizeKey('\nok_live_x'), 'ok_live_x')
    assert.ok(!/[\u0000-\u001f\u007f]/u.test(normalizeKey('ok_live_x\n')), 'trim 后不得残留控制字符')
  })

  it('normalizeKey 对内部换行仍然是 null（这是安全边界）', () => {
    assert.equal(normalizeKey('ok_live_x\nInjected: evil'), null)
    assert.equal(normalizeKey('a\nb'), null)
    assert.equal(normalizeKey('a\u0000b'), null)
  })
})
