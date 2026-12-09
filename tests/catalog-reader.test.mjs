import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { CATALOG_TTL_MS, createCatalogReader } from '../src/fetcher.js'

const PUBLIC = { models: [{
  code: 'm1', name: 'M1', kind: 'chat', is_active: true, coming_soon: false,
  input_price_micros_per_mtok: 100000, cached_input_price_micros_per_mtok: 10000,
  output_price_micros_per_mtok: 500000, context_window: 1000000, max_output: 64000, plan_codes: [],
}] }

/** A transport that serves one scripted answer per URL and records every call. */
function transportOf(script) {
  const calls = []
  const fn = async (url, init) => {
    calls.push({ url: String(url), auth: init && init.headers ? init.headers.authorization : undefined })
    const answer = script(String(url))
    if (answer instanceof Error) throw answer
    const { status = 200, body = {} } = answer
    return {
      ok: status >= 200 && status < 300,
      status,
      json: async () => body,
    }
  }
  fn.calls = calls
  return fn
}

const CONFIG = () => ({ endpoint: 'https://api.example.test/api/plugin/usage', timeoutMs: 5000 })
const KEY = async () => ({ key: 'ok_live_x', source: 'ref' })

describe('catalog reader', () => {
  it('reads the public list without a key and the account list with one', async () => {
    const transport = transportOf((url) => url.includes('/api/public/models')
      ? { body: PUBLIC }
      : { body: { data: [{ id: 'm1' }] } })
    const reader = createCatalogReader({ currentConfig: CONFIG, resolveKey: KEY, fetch: transport })
    const state = await reader.read()
    assert.equal(state.catalog.size, 1)
    assert.equal(state.callable.size, 1)
    assert.equal(state.failure, null)
    // The public read must carry no credential at all.
    const pub = transport.calls.find(c => c.url.includes('/api/public/models'))
    assert.equal(pub.auth, undefined, 'the public catalog must be read anonymously')
    const account = transport.calls.find(c => c.url.includes('/v1/models'))
    assert.equal(account.auth, 'Bearer ok_live_x')
    // Both endpoints resolve against the configured endpoint's origin.
    assert.ok(pub.url.startsWith('https://api.example.test/'))
  })

  it('caches within its TTL and re-reads only when forced or expired', async () => {
    let clock = 1000
    const transport = transportOf(() => ({ body: PUBLIC }))
    const reader = createCatalogReader({ currentConfig: CONFIG, resolveKey: KEY, fetch: transport, now: () => clock })
    await reader.read()
    const afterFirst = transport.calls.length
    await reader.read()
    assert.equal(transport.calls.length, afterFirst, 'a warm cache costs no request')
    clock += CATALOG_TTL_MS - 1
    await reader.read()
    assert.equal(transport.calls.length, afterFirst, 'still fresh just under the TTL')
    clock += 2
    await reader.read()
    assert.ok(transport.calls.length > afterFirst, 'expiry triggers a re-read')
  })

  it('keeps the previous catalog when a later read fails', async () => {
    let fail = false
    const transport = transportOf(() => (fail ? new Error('socket closed') : { body: PUBLIC }))
    const reader = createCatalogReader({ currentConfig: CONFIG, resolveKey: KEY, fetch: transport })
    const good = await reader.read()
    assert.equal(good.catalog.size, 1)
    fail = true
    const broken = await reader.read({ force: true })
    assert.equal(broken.catalog.size, 1, 'a failed refresh must not forget the prices')
    assert.equal(broken.stale, true)
    assert.equal(broken.failure.kind, 'network')
  })

  it('reports a rejected key without losing the public prices', async () => {
    const transport = transportOf((url) => url.includes('/api/public/models')
      ? { body: PUBLIC }
      : { status: 401 })
    const reader = createCatalogReader({ currentConfig: CONFIG, resolveKey: KEY, fetch: transport })
    const state = await reader.read()
    assert.equal(state.failure.kind, 'unauthorized')
    assert.equal(state.failure.status, 401)
    // The price list arrived before the account call failed, so it is kept.
    assert.equal(state.catalog.size, 1)
    assert.equal(state.callable, null, 'an unread account list stays unknown')
  })

  it('reads prices even when no key is configured', async () => {
    const transport = transportOf(() => ({ body: PUBLIC }))
    const reader = createCatalogReader({ currentConfig: CONFIG, resolveKey: async () => null, fetch: transport })
    const state = await reader.read()
    assert.equal(state.catalog.size, 1, 'prices do not need a credential')
    assert.equal(state.callable, null)
    assert.equal(transport.calls.filter(c => c.url.includes('/v1/models')).length, 0, 'no key, no account call')
  })

  it('never exposes a credential in a failure message', async () => {
    const transport = transportOf(() => new Error('upstream said Bearer ok_live_secret rejected'))
    const reader = createCatalogReader({ currentConfig: CONFIG, resolveKey: KEY, fetch: transport })
    const state = await reader.read()
    assert.ok(!JSON.stringify(state.failure).includes('ok_live_secret'))
  })
})

describe('catalog reader backoff regressions', () => {
  it('without a key the public catalog is cached, not re-fetched every poll', async () => {
    const transport = transportOf(() => ({ body: PUBLIC }))
    const reader = createCatalogReader({ currentConfig: CONFIG, resolveKey: async () => null, fetch: transport })
    await reader.read()
    const settled = transport.calls.length
    await reader.read()
    await reader.read()
    assert.equal(transport.calls.length, settled, 'no key must not re-fetch the public catalog each poll')
  })

  it('a 401 account read backs off instead of re-hitting both endpoints every poll', async () => {
    let clock = 1_700_000_000_000
    const transport = transportOf((url) => url.includes('/api/public/models')
      ? { body: PUBLIC }
      : { status: 401 })
    const reader = createCatalogReader({ currentConfig: CONFIG, resolveKey: KEY, fetch: transport, now: () => clock })
    const first = await reader.read()
    assert.equal(first.failure.kind, 'unauthorized')
    const settled = transport.calls.length
    clock += 1_000
    await reader.read()
    assert.equal(transport.calls.length, settled, 'inside the backoff window a poll must send nothing')
  })

  it('a throwing credential store is recorded, not mistaken for no key', async () => {
    const transport = transportOf(() => ({ body: PUBLIC }))
    const reader = createCatalogReader({
      currentConfig: CONFIG,
      resolveKey: async () => { throw new Error('store down') },
      fetch: transport,
    })
    const state = await reader.read()
    assert.equal(state.failure.kind, 'missing-key')
    assert.equal(state.stale, false, 'nothing cached yet, nothing stale to claim')
    assert.equal(transport.calls.length, 0, 'a broken store must not trigger a public fetch marked fresh')
  })
})

describe('catalog reader plans allowances', () => {
  const PLANS = { model_allowances: { go: { m1: 5000000, gone: 0 }, pro: { m1: 9000000 } } }

  /** A transport dispatching by URL: public prices, plans table, account list. */
  const byUrl = (plansAnswer) => transportOf((url) => {
    if (url.includes('/api/public/plans')) return plansAnswer
    if (url.includes('/api/public/models')) return { body: PUBLIC }
    return { body: { data: [{ id: 'm1' }] } }
  })

  it('reads the plans table anonymously alongside the public catalog', async () => {
    const transport = byUrl({ body: PLANS })
    const reader = createCatalogReader({ currentConfig: CONFIG, resolveKey: KEY, fetch: transport })
    const state = await reader.read()
    assert.equal(state.catalog.size, 1)
    assert.deepEqual([...state.planAllowances.get('go')], ['m1'], 'plans is the billing authority; zero amounts are dropped')
    assert.deepEqual([...state.planAllowances.get('pro')], ['m1'])
    assert.equal(state.failure, null)
    const plansCall = transport.calls.find(c => c.url.includes('/api/public/plans'))
    assert.ok(plansCall, 'the plans endpoint was read')
    assert.equal(plansCall.auth, undefined, 'the plans listing must be read anonymously')
    assert.ok(plansCall.url.startsWith('https://api.example.test/'))
  })

  it('a plans outage (500) degrades to no table without failing the catalog', async () => {
    const transport = byUrl({ status: 500 })
    const reader = createCatalogReader({ currentConfig: CONFIG, resolveKey: KEY, fetch: transport })
    const state = await reader.read()
    assert.equal(state.catalog.size, 1, 'prices still arrive when plans is down')
    assert.equal(state.planAllowances, null, 'no table read yet, so billing falls back to the catalogue rule')
    assert.equal(state.failure, null, 'a plans failure must not be recorded as a catalog failure')
    assert.equal(state.stale, false)
    // The degraded answer is still cached under the shared TTL: a poll sends nothing.
    const settled = transport.calls.length
    await reader.read()
    assert.equal(transport.calls.length, settled, 'a degraded plans read is not retried on every poll')
  })

  it('keeps the previous plans table when a later refresh fails', async () => {
    let plansDown = false
    const transport = transportOf((url) => {
      if (url.includes('/api/public/plans')) return plansDown ? { status: 503 } : { body: PLANS }
      if (url.includes('/api/public/models')) return { body: PUBLIC }
      return { body: { data: [{ id: 'm1' }] } }
    })
    const reader = createCatalogReader({ currentConfig: CONFIG, resolveKey: KEY, fetch: transport })
    const good = await reader.read()
    assert.deepEqual([...good.planAllowances.get('go')], ['m1'])
    plansDown = true
    const broken = await reader.read({ force: true })
    assert.equal(broken.catalog.size, 1)
    assert.deepEqual([...broken.planAllowances.get('go')], ['m1'], 'the last good table survives a plans outage')
    assert.equal(broken.failure, null)
  })
})