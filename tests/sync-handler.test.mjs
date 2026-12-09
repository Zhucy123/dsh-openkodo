import assert from 'node:assert/strict'
import { test } from 'node:test'
import { apply } from '../index.js'

const existing = { options: { id: 'openkodo' } }

function start(t) {
  const routes = new Map()
  const writes = []
  const upstream = { status: 200, ids: ['alpha', 'beta'], calls: 0 }
  t.mock.method(globalThis, 'fetch', async (url) => {
    upstream.calls++
    if (url.endsWith('/api/public/models')) {
      return Response.json({ models: ['alpha', 'beta'].map(code => ({ code, kind: 'chat' })) })
    }
    if (url.endsWith('/v1/models')) {
      return Response.json({ data: upstream.ids.map(id => ({ id })) }, { status: upstream.status })
    }
    return Response.json({})
  })
  const editor = {
    configuration: () => [{ entry: existing, override: {} }],
    editRow: async (entry, update) => writes.push({ entry, models: update().models.map(model => model.id) }),
    remove: async (entry) => writes.push({ entry, removed: true }),
  }
  apply({
    get: (service) => service === 'configEditor' ? editor : undefined,
    inject: (_services, bind) => bind({
      effect: (register) => register(),
      connection: { fetch: { register: (route) => routes.set(route.path, route.fetch) } },
    }),
  }, { apiKey: 'test-key' })
  const post = async (body) => {
    const response = await routes.get('/api/openkodo-usage/sync')(
      new Request('https://test.invalid/api/openkodo-usage/sync', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    )
    return [response.status, await response.json()]
  }
  return { post, writes, upstream }
}

test('sync only edits the provider when the selected models are available', async (t) => {
  const { post, writes, upstream } = start(t)

  assert.equal((await post({ models: ['beta'] }))[0], 200)
  assert.deepEqual(writes.pop(), { entry: existing, models: ['beta'] })

  // The account's catalogue can change between rendering and saving the UI.
  upstream.ids = ['alpha']
  assert.deepEqual(await post({ models: ['beta'] }), [409, { ok: false, reason: 'no-models' }])
  assert.deepEqual(await post({ models: ['alpha', 'beta'] }), [409, { ok: false, reason: 'no-models' }])
  assert.deepEqual(writes, [])

  // Omitting the selection still syncs all currently available chat models.
  assert.equal((await post({}))[0], 200)
  assert.deepEqual(writes.pop(), { entry: existing, models: ['alpha'] })

  upstream.ids = []
  assert.deepEqual(await post({}), [409, { ok: false, reason: 'no-models' }])
  assert.deepEqual(writes, [])
})

test('a failed refresh leaves the route alone, but explicitly clearing it works offline', async (t) => {
  const { post, writes, upstream } = start(t)

  assert.equal((await post({}))[0], 200)
  writes.length = 0
  upstream.status = 503

  assert.deepEqual(await post({ models: ['alpha'] }), [503, { ok: false, reason: 'catalog-unavailable' }])
  assert.deepEqual(writes, [])

  const callsBeforeClear = upstream.calls
  const [status, body] = await post({ models: [] })
  assert.equal(status, 200)
  assert.equal(body.outcome, 'removed')
  assert.deepEqual(writes, [{ entry: existing, removed: true }])
  assert.equal(upstream.calls, callsBeforeClear)
})
