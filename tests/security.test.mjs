import assert from 'node:assert/strict'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { describe, it } from 'node:test'

import {
  DEFAULT_KEY_REF,
  dshHome,
  normalizeKey,
  readRefFromYaml,
} from '../src/credentials.js'
import { redact } from '../src/protocol.js'

describe('G 安全：脱敏与凭据格式校验', () => {
  it("redact('Bearer ok_live_abcdefgh') 不得包含 'abcdefgh'", () => {
    const masked = redact('Bearer ok_live_abcdefgh')
    assert.ok(!masked.includes('abcdefgh'), `脱敏后仍含密钥片段：${masked}`)
    assert.ok(!masked.includes('ok_live_abcdefgh'), `脱敏后仍含完整密钥：${masked}`)
    assert.equal(masked, 'Bearer ***')
  })

  it("redact('user@example.com') 不得包含 'user@example.com'", () => {
    const masked = redact('user@example.com')
    assert.ok(!masked.includes('user@example.com'), `脱敏后仍含邮箱：${masked}`)
    assert.ok(!masked.includes('user@example'), `脱敏后仍含邮箱本地部分：${masked}`)
    assert.equal(masked, '***@***')
  })

  it('redact 同时抹掉日志行里的裸 key、Bearer 头与邮箱', () => {
    const masked = redact('key ok_live_abc123 sent Bearer tok_xyz for a.b@c.co')
    assert.equal(masked, 'key ok_live_*** sent Bearer *** for ***@***')
    assert.ok(!masked.includes('abc123'))
    assert.ok(!masked.includes('tok_xyz'))
    assert.ok(!masked.includes('a.b@c.co'))
  })

  it('redact 覆盖 Bearer: 冒号形式、api_key= 形式与无 TLD 邮箱', () => {
    assert.equal(redact('auth Bearer: sk-secret-123'), 'auth Bearer ***')
    assert.ok(!redact('api_key=abc123').includes('abc123'))
    assert.ok(redact('api_key=abc123').includes('***'))
    assert.ok(!redact('mail user@localhost end').includes('user@localhost'))
    assert.ok(!redact('tok ok_test_xyz9').includes('xyz9'))
  })

  it('redact 对空值与非字符串输入返回空串而不是抛错', () => {
    assert.equal(redact(''), '')
    assert.equal(redact(null), '')
    assert.equal(redact(undefined), '')
    assert.equal(typeof redact(42), 'string')
  })

  it('normalizeKey 拒绝空串、纯空白、内部换行与控制字节', () => {
    assert.equal(normalizeKey(''), null, '空串必须被拒绝')
    assert.equal(normalizeKey('   '), null, '纯空白必须被拒绝')
    assert.equal(normalizeKey('line1\r\nline2'), null, 'CRLF 必须被拒绝')
    assert.equal(normalizeKey('a\nb'), null, '内部换行必须被拒绝')
    assert.equal(normalizeKey('ok_live_x\nX-Injected: evil'), null, '内部换行不得夹带额外 header')
    assert.equal(normalizeKey('a\u0000b'), null, '控制字节必须被拒绝')
    assert.equal(normalizeKey('ok_live_x\u0007'), null, 'BEL 必须被拒绝')
  })

  it('normalizeKey 对结尾换行/制表符只做 trim，结果里绝不残留控制字符', () => {
    // 实现先 trim 再校验，因此结尾换行被剥掉后放行（见 tests/known-bugs.test.mjs）。
    for (const raw of ['ok_live_x\n', 'ok_live_x\r\n', 'ok_live_x\t', '\nok_live_x']) {
      const key = normalizeKey(raw)
      if (key === null) continue
      assert.equal(key, 'ok_live_x', `应剥掉首尾空白，实际 ${JSON.stringify(key)}`)
      assert.ok(!/[\u0000-\u001f\u007f]/u.test(key), `输出里不得残留控制字符：${JSON.stringify(key)}`)
    }
  })

  it('normalizeKey 拒绝非字符串，并对合法值去空白后返回', () => {
    assert.equal(normalizeKey(null), null)
    assert.equal(normalizeKey(undefined), null)
    assert.equal(normalizeKey(123), null)
    assert.equal(normalizeKey({ key: 'ok_live_x' }), null)
    assert.equal(normalizeKey('ok_live_x'), 'ok_live_x')
    assert.equal(normalizeKey('  ok_live_x  '), 'ok_live_x')
    assert.equal(normalizeKey('\tok_live_y'), 'ok_live_y')
  })

  it('readRefFromYaml 能从 refs 段读到键值', () => {
    const text = 'refs:\n  OPENKODO_API_KEY: ok_live_x\nrecords:\n'
    assert.equal(readRefFromYaml(text, 'OPENKODO_API_KEY'), 'ok_live_x')
    assert.equal(readRefFromYaml(text, DEFAULT_KEY_REF), 'ok_live_x')
  })

  it('readRefFromYaml 在只有 records 段时返回 null', () => {
    const text = 'records:\n  r1:\n    payload: ok_live_y\n'
    assert.equal(readRefFromYaml(text, 'OPENKODO_API_KEY'), null, 'records 段里的值不得被当作 ref')
  })

  it('readRefFromYaml 在 refs 段里没有该名字时返回 null', () => {
    const text = 'refs:\n  OPENKODO_API_KEY: ok_live_x\nrecords:\n'
    assert.equal(readRefFromYaml(text, 'OTHER_KEY'), null)
    assert.equal(readRefFromYaml('refs:\n', DEFAULT_KEY_REF), null)
    assert.equal(readRefFromYaml('', DEFAULT_KEY_REF), null)
    assert.equal(readRefFromYaml(null, DEFAULT_KEY_REF), null)
  })

  it('readRefFromYaml 支持引号值与行尾注释，并对非法值返回 null', () => {
    assert.equal(readRefFromYaml('refs:\n  A: "ok_live_q"\n', 'A'), 'ok_live_q')
    assert.equal(readRefFromYaml('refs:\n  B: ok_live_r # rotated\n', 'B'), 'ok_live_r')
    assert.equal(readRefFromYaml('refs:\n  C:   \n', 'C'), null, '空值不算命中')
    assert.equal(readRefFromYaml('refs:\n  D: # only-a-comment\n', 'D'), null)
    assert.equal(readRefFromYaml('refs:\n  E: ok_live_x\n  F: ok_live_y\n', 'F'), 'ok_live_y', '同一 refs 段里逐行读取')
  })

  it('readRefFromYaml 只读 refs 段：下一个顶层键之后的内容不算 ref', () => {
    const text = 'refs:\n  A: ok_live_x\nother:\n  A: ok_live_z\n'
    assert.equal(readRefFromYaml(text, 'A'), 'ok_live_x', 'refs 段结束于下一个顶层键')
  })

  it('dshHome 读 $DSH_HOME，缺省时回落到 ~/.dsh', () => {
    assert.equal(dshHome({ DSH_HOME: 'C:\\tmp\\home' }), 'C:\\tmp\\home')
    assert.equal(dshHome({}), join(homedir(), '.dsh'))
    assert.equal(dshHome({ DSH_HOME: '   ' }), join(homedir(), '.dsh'))
  })
})