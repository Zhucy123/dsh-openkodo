/**
 * 两条刷新路径必须分开：常规刷新只取用量，模型目录只在点了按钮之后重读。
 *
 * 这条边界是用户明确要求的：用量数字可以按轮询节奏更新，但"可用模型 / 思考档位 /
 * 是否支持图片"这份列表不该在没人要求的时候被换掉 —— 否则读者正在看的内容会自己变。
 */
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { CATALOG_TTL_MS, createCatalogReader } from '../src/fetcher.js'

const PUBLIC = { models: [{
  code: 'm1', name: 'M1', kind: 'chat', is_active: true, coming_soon: false,
  input_price_micros_per_mtok: 100000, output_price_micros_per_mtok: 500000,
  context_window: 1000000, max_output: 64000, plan_codes: [],
}] }

const CONFIG = () => ({ endpoint: 'https://api.example.test/api/plugin/usage', timeoutMs: 5000 })
const KEY = async () => ({ key: 'ok_live_x', source: 'ref' })

/** A transport that records each call, serving a body chosen per test. */
function recorder(bodyFor = () => ({ body: PUBLIC })) {
  const calls = []
  const fetch = async (url, init) => {
    calls.push(String(url))
    const { status = 200, body = {} } = bodyFor(String(url))
    return { ok: status >= 200 && status < 300, status, json: async () => body }
  }
  return { calls, fetch }
}

describe('不主动重读模型目录', () => {
  it('非强制读取命中缓存，不发任何请求', async () => {
    const wire = recorder()
    const reader = createCatalogReader({ currentConfig: CONFIG, resolveKey: KEY, fetch: wire.fetch })
    await reader.read()
    const settled = wire.calls.length
    // 这是轮询路径：面板每 60 秒拉一次 summary，但目录不该跟着被拉。
    await reader.read()
    await reader.read()
    assert.equal(wire.calls.length, settled, 'a poll must not re-fetch the catalogue')
  })

  it('缓存生命周期远长于轮询间隔，不会中途自己过期', async () => {
    // 一小时是兜底值，不是刷新节奏：60 秒的轮询在它之内，永远不会触发重读。
    assert.ok(CATALOG_TTL_MS >= 60 * 60 * 1000, `catalogue TTL should be a backstop, got ${CATALOG_TTL_MS}`)
  })

  it('强制读取才真的重读两端点', async () => {
    const wire = recorder((url) => url.includes('/api/public/models')
      ? { body: PUBLIC }
      : { body: { data: [{ id: 'm1' }] } })
    const reader = createCatalogReader({ currentConfig: CONFIG, resolveKey: KEY, fetch: wire.fetch })
    await reader.read()
    const settled = wire.calls.length
    await reader.read({ force: true })
    assert.ok(wire.calls.length > settled, 'the refresh action must reach the upstream')
    const refreshed = wire.calls.slice(settled)
    assert.equal(refreshed.length, 3, 'public catalog, plans listing and account list are each re-read once')
    assert.equal(refreshed.filter(url => url.includes('/api/public/models')).length, 1)
    assert.equal(refreshed.filter(url => url.includes('/api/public/plans')).length, 1, 'the plans listing shares the forced refresh')
    assert.equal(refreshed.filter(url => url.includes('/v1/models')).length, 1)
  })

  it('强制读取拿到的新内容替换旧内容', async () => {
    let body = { models: [PUBLIC.models[0]] }
    const wire = recorder((url) => url.includes('/api/public/models')
      ? { body }
      : { body: { data: [{ id: 'm1' }] } })
    const reader = createCatalogReader({ currentConfig: CONFIG, resolveKey: KEY, fetch: wire.fetch })
    const first = await reader.read()
    assert.equal(first.catalog.size, 1)
    body = { models: [PUBLIC.models[0], { ...PUBLIC.models[0], code: 'm2', name: 'M2' }] }
    const refreshed = await reader.read({ force: true })
    assert.equal(refreshed.catalog.size, 2, 'the refreshed list is the one on screen')
  })
})
