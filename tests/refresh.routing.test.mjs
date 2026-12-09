/**
 * 面板两条刷新路径的路由约定。
 *
 *   GET  summary            只取用量（轮询走这里）
 *   GET  summary?force=1    立刻重取用量（右上角"刷新"）
 *   GET  summary?models=1   立刻重读模型目录（覆盖区"从官网刷新模型"）
 *
 * 两个参数各管一件事，互不牵连：这是用户明确要的边界，所以按字符串核对，避免
 * 某次改动把两者又合成一个开关。
 */
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { readFileSync } from 'node:fs'

const CLIENT = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
const SERVER = readFileSync(new URL('../index.js', import.meta.url), 'utf8')

describe('refresh routing contract', () => {
  it('the client sends ?models=1 for a catalogue refresh, not ?force=1', () => {
    assert.ok(
      CLIENT.includes("models === true ? '?models=1'"),
      'the catalogue refresh must use its own query key',
    )
    assert.ok(
      CLIENT.includes("force === true ? '?force=1'"),
      'the usage refresh must keep its own query key',
    )
  })

  it('the client never reuses force for both', () => {
    assert.ok(
      !/force \? '\?force=1' : '\?models=1'/.test(CLIENT),
      'a single flag for both would merge two independent refreshes',
    )
  })

  it('the host reads them as two separate triggers', () => {
    assert.ok(SERVER.includes("searchParams.get('force') === '1'"), 'the usage trigger is read')
    assert.ok(SERVER.includes("searchParams.get('models') === '1'"), 'the catalogue trigger is read')
    // The catalogue read must be driven by its own flag, never by the usage one.
    assert.ok(
      SERVER.includes('catalog.read({ force: modelsForced })'),
      'the catalogue must not be forced by a usage refresh',
    )
  })
})
