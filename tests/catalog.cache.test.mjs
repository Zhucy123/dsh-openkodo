/**
 * 目录缓存与 key 绑定：换 key 后不能继续显示上一个账号的可调用集合。
 *
 * 刷新（force）本来就会重读两个端点，这条测试守的是另一处更容易漏掉的路径：
 * 非强制的轮询在 TTL 内直接用缓存。如果缓存只按时间判断，换了 key 也要等一小时
 * 才更新，"可调用 N 个"就会短暂说谎。
 */
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { BACKOFF_BASE_MS, createCatalogReader } from '../src/fetcher.js'

const PUBLIC = { models: [
  { code: 'a', name: 'A', kind: 'chat', context_window: 1000, max_output: 100, reasoning_efforts: ['low'] },
  { code: 'b', name: 'B', kind: 'chat', context_window: 2000, max_output: 200, reasoning_efforts: ['high'] },
] }

const ACCOUNT_ONE = { data: [{ id: 'a', architecture: { input_modalities: ['text'] } }] }
const ACCOUNT_TWO = { data: [
  { id: 'a', architecture: { input_modalities: ['text'] } },
  { id: 'b', architecture: { input_modalities: ['text', 'image'] } },
] }

function json(value, status = 200) {
  return { ok: status >= 200 && status < 300, status, json: async () => value }
}

/** A transport that answers by URL and records every request. */
function transport(queue) {
  const calls = []
  const fetch = async (url, init) => {
    calls.push({ url: String(url), auth: init?.headers?.authorization ?? null })
    const match = queue.find(entry => String(url).includes(entry.part))
    if (match === undefined) return json({ error: 'not found' }, 404)
    // A body may be a producer: the fake has to answer with what the key implies
    // at call time, not with what it implied when the reader was built.
    return json(typeof match.body === 'function' ? match.body() : match.body)
  }
  return { calls, fetch, queue }
}

function readerWith(now, keyRef) {
  const wire = transport([
    { part: '/api/public/models', body: PUBLIC },
    { part: '/v1/models', body: () => (keyRef.current === 'ok_live_one' ? ACCOUNT_ONE : ACCOUNT_TWO) },
  ])
  const reader = createCatalogReader({
    currentConfig: () => ({}),
    resolveKey: async () => keyRef.current === null ? null : { key: keyRef.current, source: 'test' },
    fetch: wire.fetch,
    now: now ?? (() => 1_700_000_000_000),
  })
  return { wire, reader }
}

describe('catalog cache follows the credential', () => {
  it('reuses the answer while the key is unchanged', async () => {
    const keyRef = { current: 'ok_live_one' }
    const { wire, reader } = readerWith(null, keyRef)
    const first = await reader.read({})
    assert.equal(first.callable.size, 1)
    const before = wire.calls.length
    const second = await reader.read({})
    assert.equal(second.callable.size, 1)
    assert.equal(wire.calls.length, before, 'a fresh cache with the same key sends nothing')
  })

  it('re-reads as soon as a different key is configured', async () => {
    const keyRef = { current: 'ok_live_one' }
    const { wire, reader } = readerWith(null, keyRef)
    await reader.read({})
    keyRef.current = 'ok_live_two'
    const next = await reader.read({})
    assert.equal(next.callable.size, 2, 'the second key calls two models, and the cache must not hide that')
    assert.ok(wire.calls.some(call => call.auth === 'Bearer ok_live_two'), 'the new key reached the wire')
  })

  it('forgets the old account even if the replacement key fails or is cleared', async () => {
    const key = { current: 'ok_live_one' }
    const { reader, wire } = readerWith(null, key)
    await reader.read()
    key.current = 'ok_live_two'
    wire.queue[1].body = () => { throw new Error('offline') }
    const failed = await reader.read()
    assert.equal(failed.callable, null)
    assert.equal(failed.failure.kind, 'network')
    const calls = wire.calls.length
    assert.equal((await reader.read()).callable, null)
    assert.equal(wire.calls.length, calls, 'the new account has its own backoff')

    key.current = 'ok_live_one'
    wire.queue[1].body = ACCOUNT_ONE
    assert.equal((await reader.read()).callable.size, 1)
    key.current = null
    const cleared = await reader.read()
    assert.equal(cleared.callable, null)
    assert.equal(cleared.catalog.size, 2)
  })

  it('keeps a failed refresh stale and retries after backoff, not after the original TTL', async () => {
    let clock = 1_700_000_000_000
    const { reader, wire } = readerWith(() => clock, { current: 'ok_live_one' })
    const previous = await reader.read()
    clock += 1000
    wire.queue[1].body = () => { throw new Error('offline') }
    assert.equal((await reader.read({ force: true })).stale, true)
    const calls = wire.calls.length
    const cached = await reader.read()
    assert.equal(cached.stale, true)
    assert.equal(cached.fetchedAt, previous.fetchedAt)
    assert.equal(cached.callable.size, 1)
    assert.equal(wire.calls.length, calls)

    wire.queue[1].body = ACCOUNT_TWO
    clock += BACKOFF_BASE_MS
    const recovered = await reader.read()
    assert.equal(recovered.stale, false)
    assert.equal(recovered.failure, null)
    assert.equal(recovered.callable.size, 2)
  })

  it('reports an empty initial public catalogue as failed, not perpetually pending', async () => {
    const { reader, wire } = readerWith(null, { current: 'ok_live_one' })
    wire.queue[0].body = { models: [] }
    const result = await reader.read()
    assert.equal(result.failure.kind, 'bad-payload')
    assert.equal(result.stale, false)
    assert.equal(result.catalog, null)
  })

  it('a forced read always re-reads both endpoints', async () => {
    const keyRef = { current: 'ok_live_one' }
    const { wire, reader } = readerWith(null, keyRef)
    await reader.read({})
    const before = wire.calls.length
    await reader.read({ force: true })
    assert.ok(wire.calls.length > before, 'a refresh must not be answered from the cache')
  })

  it('does not coalesce a forced read behind an already running non-forced read', async () => {
    let releaseFirst
    let callCount = 0
    const reader = createCatalogReader({
      currentConfig: () => ({}),
      resolveKey: async () => ({ key: 'ok_live_one', source: 'test' }),
      fetch: async (url) => {
        if (String(url).includes('/api/public/models')) {
          callCount += 1
          if (callCount === 1) await new Promise(resolve => { releaseFirst = resolve })
          return json(PUBLIC)
        }
        return json(ACCOUNT_ONE)
      },
      now: () => 1_700_000_000_000,
    })
    const first = reader.read({})
    await new Promise(resolve => setTimeout(resolve, 0))
    const forced = reader.read({ force: true })
    releaseFirst()
    await Promise.all([first, forced])
    assert.equal(callCount, 2, 'forced read must execute its own fetch after the in-flight read finishes')
  })
})
