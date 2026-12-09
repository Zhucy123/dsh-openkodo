import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { BACKOFF_BASE_MS, DEFAULT_ENDPOINT, createUsageReader } from '../src/fetcher.js'
import { createTransport, payloadWith, OFFICIAL_PAYLOAD } from './fixtures.mjs'

const TEST_KEY = 'ok_live_testkey'

/**
 * Find one request header without depending on the casing the caller used.
 * @param {Record<string, string>} headers - headers as sent.
 * @param {string} name - lower-case header name.
 * @returns {string | undefined} the value, or undefined.
 */
function header(headers, name) {
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === name) return value
  }
  return undefined
}

/**
 * Build a reader over the recording transport.
 * @param {ReturnType<typeof createTransport>} transport - fake transport.
 * @param {object} [extra] - extra reader options.
 * @returns {object} the reader.
 */
function makeReader(transport, extra = {}) {
  return createUsageReader({
    currentConfig: () => ({ endpoint: DEFAULT_ENDPOINT, pollSeconds: 60, warnAt: 70, dangerAt: 90 }),
    resolveKey: async () => ({ key: TEST_KEY, source: 'ref' }),
    fetch: transport.fetch,
    now: transport.now,
    ...extra,
  })
}

describe('C 401 / 429 降级：失败不清空上次成功快照', () => {
  it('先成功读一次：快照就位、stale 为 false、Authorization 是 Bearer <key>', async () => {
    const transport = createTransport([async () => Response.json(OFFICIAL_PAYLOAD)])
    const reader = makeReader(transport)
    const state = await reader.read()

    assert.equal(state.stale, false)
    assert.equal(state.failure, null)
    assert.equal(state.snapshot.plan, 'Go')
    assert.equal(state.snapshot.balanceMicros, 93585866)
    assert.equal(state.keySource, 'ref')
    assert.equal(state.intervalMs, 60_000)
    assert.equal(state.consecutiveFailures, 0)
    assert.equal(state.nextAttemptAt, null)

    assert.equal(transport.calls.length, 1)
    const [call] = transport.calls
    assert.equal(call.url, DEFAULT_ENDPOINT)
    assert.equal(call.init.method, 'GET')
    assert.equal(header(call.headers, 'authorization'), `Bearer ${TEST_KEY}`)
    assert.equal(header(call.headers, 'accept'), 'application/json')
    assert.equal(call.init.redirect, 'error', '带凭据的请求不得跟随重定向')
  })

  it('随后 401：仍返回上一次的 snapshot，stale 为 true，failure.kind 为 unauthorized', async () => {
    const transport = createTransport([
      async () => Response.json(OFFICIAL_PAYLOAD),
      async () => new Response('invalid key', { status: 401 }),
    ])
    const reader = makeReader(transport)
    const good = await reader.read()
    assert.equal(good.stale, false)

    transport.advance(1_000)
    const degraded = await reader.read({ force: true })

    assert.equal(degraded.stale, true)
    assert.notEqual(degraded.snapshot, null, '401 不得清空已有快照')
    assert.deepEqual(degraded.snapshot, good.snapshot, '保留的必须是上一次成功的那份快照')
    assert.equal(degraded.snapshot.plan, 'Go')
    assert.equal(degraded.failure.kind, 'unauthorized')
    assert.equal(degraded.failure.status, 401)
    assert.equal(degraded.failure.retryable, false)
    assert.equal(degraded.consecutiveFailures, 1)
    assert.equal(transport.calls.length, 2)
  })

  it('402 → kind 为 payment-required、retryable 为 true（不当作需要改 Key）', async () => {
    const { failureKindForStatus } = await import('../src/fetcher.js')
    assert.equal(failureKindForStatus(402), 'payment-required')
    const transport = createTransport([
      async () => Response.json(OFFICIAL_PAYLOAD),
      async () => new Response('payment required', { status: 402 }),
    ])
    const reader = makeReader(transport)
    await reader.read()
    transport.advance(1_000)
    const state = await reader.read({ force: true })
    assert.equal(state.failure.kind, 'payment-required')
    assert.equal(state.failure.status, 402)
    assert.equal(state.failure.retryable, true)
    assert.equal(state.stale, true)
    assert.equal(state.snapshot.plan, 'Go', '402 时保留上一次成功快照')
  })

  it('429 + retry-after: 120 → kind 为 rate-limited、nextAttemptAt 约为 now + 120000', async () => {
    const transport = createTransport([
      async () => Response.json(OFFICIAL_PAYLOAD),
      async () => new Response('slow down', { status: 429, headers: { 'retry-after': '120' } }),
    ])
    const reader = makeReader(transport)
    await reader.read()

    transport.advance(5_000)
    const nowAtCall = transport.at()
    const limited = await reader.read({ force: true })

    assert.equal(limited.stale, true)
    assert.equal(limited.snapshot.plan, 'Go', '限流时缓存继续可见')
    assert.equal(limited.failure.kind, 'rate-limited')
    assert.equal(limited.failure.status, 429)
    assert.equal(limited.failure.retryable, true)
    assert.equal(limited.nextAttemptAt - nowAtCall, 120_000)
    assert.ok(Math.abs(limited.nextAttemptAt - (nowAtCall + 120_000)) <= 1_000, 'nextAttemptAt 应约等于 now + 120000')
    assert.equal(limited.nextAttemptAt, nowAtCall + 120_000)
  })

  it('退避窗口内的无 force read() 不再调用 transport，force:true 才重试', async () => {
    const transport = createTransport([
      async () => Response.json(OFFICIAL_PAYLOAD),
      async () => new Response('slow down', { status: 429, headers: { 'retry-after': '120' } }),
      async () => Response.json(payloadWith({ cost_5h_micros: 1_000_000 })),
    ])
    const reader = makeReader(transport)
    await reader.read()
    transport.advance(1_000)
    await reader.read({ force: true })
    assert.equal(transport.calls.length, 2)

    // 明显的退避期内：不加 force 的三次读取都必须一次网络都不发。
    transport.advance(10_000)
    const suppressed = []
    for (let attempt = 0; attempt < 3; attempt += 1) {
      suppressed.push(await reader.read())
      transport.advance(1_000)
    }
    assert.equal(transport.calls.length, 2, '无 force 的 read() 在退避期内不得触碰 transport')
    for (const state of suppressed) {
      assert.equal(state.stale, true)
      assert.equal(state.failure.kind, 'rate-limited')
      assert.equal(state.snapshot.plan, 'Go')
    }

    // force:true 立刻允许一次真实重试，第四次成功。
    const recovered = await reader.read({ force: true })
    assert.equal(transport.calls.length, 3)
    assert.equal(recovered.stale, false)
    assert.equal(recovered.failure, null)
    assert.equal(recovered.consecutiveFailures, 0)
    assert.equal(recovered.nextAttemptAt, null)
    assert.equal(recovered.snapshot.window5h.usedMicros, 1_000_000, '成功后快照换成新的那份')
  })

  it('退避到点后无 force 的 read() 会自己重试，成功即恢复 stale=false / failure=null', async () => {
    const transport = createTransport([
      async () => Response.json(OFFICIAL_PAYLOAD),
      async () => new Response('nope', { status: 429, headers: { 'retry-after': '30' } }),
      async () => Response.json(OFFICIAL_PAYLOAD),
    ])
    const reader = makeReader(transport)
    await reader.read()
    transport.advance(1_000)
    const limited = await reader.read({ force: true })
    assert.equal(limited.failure.kind, 'rate-limited')

    transport.advance(30_001)
    const retried = await reader.read()
    assert.equal(transport.calls.length, 3)
    assert.equal(retried.stale, false)
    assert.equal(retried.failure, null)
  })

  it('不带 Retry-After 的 429 走指数退避阶梯（首个间隔 = BACKOFF_BASE_MS）', async () => {
    const transport = createTransport([
      async () => new Response('slow down', { status: 429 }),
    ])
    const reader = makeReader(transport)
    const nowAtCall = transport.at()
    const state = await reader.read()
    assert.equal(state.failure.kind, 'rate-limited')
    assert.equal(state.nextAttemptAt - nowAtCall, BACKOFF_BASE_MS)
  })

  it('第一次就读失败且从未成功过：snapshot 为 null 但仍给出 failure', async () => {
    const transport = createTransport([async () => new Response('boom', { status: 503 })])
    const reader = makeReader(transport)
    const state = await reader.read()
    assert.equal(state.snapshot, null, '没有可保留的旧快照时只能是 null')
    assert.equal(state.stale, false)
    assert.equal(state.failure.kind, 'server')
    assert.equal(state.failure.status, 503)
  })
})

describe('D 未配置 Key：不发请求、直接报 missing-key', () => {
  it('resolveKey 返回 null → snapshot 为 null、kind 为 missing-key、transport 零调用', async () => {
    const transport = createTransport([
      async () => { throw new Error('no key means no upstream call') },
    ])
    const reader = createUsageReader({
      currentConfig: () => ({ endpoint: DEFAULT_ENDPOINT, pollSeconds: 60 }),
      resolveKey: async () => null,
      fetch: transport.fetch,
      now: transport.now,
    })
    const state = await reader.read()

    assert.equal(state.snapshot, null)
    assert.equal(state.failure.kind, 'missing-key')
    assert.equal(state.failure.retryable, false)
    assert.equal(state.keySource, null)
    assert.equal(state.stale, false)
    assert.equal(state.nextAttemptAt, null, '缺少 Key 时不排退避，等用户配置')
    assert.equal(transport.calls.length, 0, '没有 Key 就绝不能调用 transport')
  })

  it('missing-key 不被退避压制：第二次无 force 的 read() 也会重新解析凭据', async () => {
    let resolutions = 0
    const transport = createTransport([])
    const reader = createUsageReader({
      currentConfig: () => ({}),
      resolveKey: async () => { resolutions += 1; return null },
      fetch: transport.fetch,
      now: transport.now,
    })
    await reader.read()
    await reader.read()
    assert.equal(resolutions, 2, '缺少 Key 不是退避状态，应该每次都能立刻重新检查')
    assert.equal(transport.calls.length, 0)
  })

  it('成功后 Key 被清掉：保留旧快照但标 stale，且不再发请求', async () => {
    const transport = createTransport([async () => Response.json(OFFICIAL_PAYLOAD)])
    let credential = { key: TEST_KEY, source: 'ref' }
    const reader = createUsageReader({
      currentConfig: () => ({ endpoint: DEFAULT_ENDPOINT, pollSeconds: 60 }),
      resolveKey: async () => credential,
      fetch: transport.fetch,
      now: transport.now,
    })
    const good = await reader.read()
    assert.equal(good.stale, false)

    credential = null
    transport.advance(1_000)
    const after = await reader.read()
    assert.equal(transport.calls.length, 1, '没有 Key 就不能再发请求')
    assert.equal(after.stale, true)
    assert.equal(after.failure.kind, 'missing-key')
    assert.deepEqual(after.snapshot, good.snapshot, '旧快照必须留着')
    assert.equal(after.keySource, 'ref', 'keySource 记录的是上次成功读的来源')
  })

  it('凭据解析抛错也归为 missing-key（配置问题，不当作瞬时故障）', async () => {
    const transport = createTransport([])
    const reader = createUsageReader({
      currentConfig: () => ({}),
      resolveKey: async () => { throw new Error('store unavailable') },
      fetch: transport.fetch,
      now: transport.now,
    })
    const state = await reader.read()
    assert.equal(state.failure.kind, 'missing-key')
    assert.equal(transport.calls.length, 0)
  })
})

describe('回归：极端时间戳不抛错、并发去重、Retry-After 钳制', () => {
  it('deriveSnapshot 对 1e18 与远未来 ISO 时间戳降级为 null 而非抛 RangeError', async () => {
    const { deriveSnapshot, deriveWindow } = await import('../src/protocol.js')
    const snap = deriveSnapshot({ period_end: 1e18, oldest_5h: 1e18, resets_5h_at: '9999-01-01T00:00:00Z', credits_included_micros: 100 })
    assert.equal(snap.month.resetsAt, null)
    assert.equal(snap.window5h.resetsAt, null)
    assert.equal(snap.window5h.active, false)
    const w = deriveWindow({ used: 1, limit: 10, oldest: 1e18, spanMs: 18_000_000 })
    assert.equal(w.resetsAt, null)
  })

  it('retryAfterMs 只认非负整数 delta-seconds，畸形数值返回 null', async () => {
    const { retryAfterMs } = await import('../src/fetcher.js')
    const h = (v) => ({ get: () => v })
    assert.equal(retryAfterMs(h('120'), 0), 120_000)
    assert.equal(retryAfterMs(h('0'), 0), 0)
    assert.equal(retryAfterMs(h('-5'), 0), null)
    assert.equal(retryAfterMs(h('1e3'), 0), null)
    assert.equal(retryAfterMs(h('  45 '), 0), 45_000)
  })

  it('Retry-After: 0 不得绕过退避阶梯', async () => {
    const transport = createTransport([
      async () => new Response('slow down', { status: 429, headers: { 'retry-after': '0' } }),
    ])
    const reader = makeReader(transport)
    const nowAtCall = transport.at()
    const state = await reader.read()
    assert.equal(state.failure.kind, 'rate-limited')
    assert.ok(state.nextAttemptAt - nowAtCall >= BACKOFF_BASE_MS, '至少等满一档退避')
  })

  it('并发 read 只发一次请求，失败也只计一次', async () => {
    let release
    const gate = new Promise(resolve => { release = resolve })
    const transport = createTransport([
      async () => { await gate; return new Response('boom', { status: 503 }) },
    ])
    const reader = makeReader(transport)
    const a = reader.read()
    const b = reader.read({ force: true })
    release()
    const [sa, sb] = await Promise.all([a, b])
    assert.equal(transport.calls.length, 1, '并发调用合并为一次上游请求')
    assert.equal(sa.consecutiveFailures, 1)
    assert.equal(sb.consecutiveFailures, 1)
  })

  it('换 Key 后旧退避不再挡路', async () => {
    const transport = createTransport([
      async () => new Response('slow down', { status: 429, headers: { 'retry-after': '120' } }),
      async () => Response.json(OFFICIAL_PAYLOAD),
    ])
    let credential = { key: TEST_KEY, source: 'ref' }
    const reader = createUsageReader({
      currentConfig: () => ({ endpoint: DEFAULT_ENDPOINT, pollSeconds: 60 }),
      resolveKey: async () => credential,
      fetch: transport.fetch,
      now: transport.now,
    })
    await reader.read()
    assert.equal(transport.calls.length, 1)
    credential = { key: 'ok_live_newkey', source: 'ref' }
    const recovered = await reader.read()
    assert.equal(transport.calls.length, 2, '新 Key 不该被旧 Key 的退避挡住')
    assert.equal(recovered.stale, false)
  })
})
