/**
 * Multi-account metadata and host routes.
 *
 * Focus: the ordered list is metadata only, keys stay in the credential store,
 * legacy single-key profiles keep working, and switching accounts retargets the
 * managed openkodo route.
 */
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { ACCOUNT_REF_PREFIX, createAccountStore, isOwnedAccount, legacyAccountFor, MAX_ACCOUNTS, newAccountId, normalizeAccountName, normalizeStoredAccounts } from '../src/accounts.js'
import { apply } from '../index.js'

function jsonOk(value, status = 200) {
  return Response.json(value, { status })
}

async function start(t, options = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'okodo-accounts-'))
  const previousHome = process.env.DSH_HOME
  process.env.DSH_HOME = dir
  t.after(async () => {
    if (previousHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previousHome
    await rm(dir, { recursive: true, force: true })
  })
  const keys = new Map(options.keys ?? [['OPENKODO_API_KEY', 'ok_live_legacy']])
  const credentialCalls = []
  const store = {
    resolve: async (ref) => { credentialCalls.push(['resolve', ref]); return keys.has(ref) ? { value: keys.get(ref), source: 'store' } : undefined },
    set: async (ref, value) => { credentialCalls.push(['set', ref]); keys.set(ref, value) },
    unset: async (ref) => { credentialCalls.push(['unset', ref]); keys.delete(ref) },
  }
  let override = options.route === false ? null : {
    provider: 'openkodo', displayName: 'OpenKodo', apiKeyEnv: 'OPENKODO_API_KEY',
    api: 'openai-completions', baseURL: 'https://api.openkodo.dev/v1', models: [{ id: 'alpha' }],
  }
  const writes = []
  const editor = {
    configuration: () => [{ entry: { options: { id: 'openkodo' } }, override }],
    editRow: async (_entry, update) => { const next = update(); writes.push({ apiKeyEnv: next.apiKeyEnv, models: next.models }); override = next },
    remove: async () => { writes.push({ removed: true }); override = null },
    insert: async (row) => { writes.push({ inserted: true, row }); override = row.config },
  }
  const routes = new Map()
  const fetchCalls = []
  t.mock.method(globalThis, 'fetch', async (url, init = {}) => {
    fetchCalls.push({ url: String(url), auth: init.headers?.authorization ?? null })
    if (String(url).endsWith('/api/plugin/usage')) return new Response(null, { status: 503 })
    if (String(url).endsWith('/api/public/models')) return jsonOk({ models: [{ code: 'alpha', kind: 'chat', name: 'Alpha' }] })
    if (String(url).endsWith('/api/public/plans')) return jsonOk({})
    if (String(url).endsWith('/v1/models')) return jsonOk({ data: [{ id: 'alpha' }, { id: 'retired' }] })
    return jsonOk({})
  })
  const llm = { listModels: async () => [{ id: 'alpha' }] }
  apply({
    get: (service) => ({ configEditor: editor, credentials: store, llm })[service],
    inject: (_services, bind) => bind({
      effect: (register) => register(),
      connection: { fetch: { register: (route) => routes.set(route.path, route.fetch) } },
    }),
  }, options.config ?? { apiKeyEnv: 'OPENKODO_API_KEY', endpoint: 'https://test.invalid/api/plugin/usage' })
  const post = async (path, body) => {
    const response = await routes.get(path)(new Request('https://test.invalid' + path, { method: 'POST', body: JSON.stringify(body) }))
    return [response.status, await response.json()]
  }
  const accounts = (body) => post('/api/openkodo-usage/accounts', body)
  const credential = (body) => post('/api/openkodo-usage/credential', body)
  const summary = async (query = '?force=1') => {
    const path = '/api/openkodo-usage/summary'
    const response = await routes.get(path)(new Request('https://test.invalid' + path + query))
    return response.json()
  }
  const del = async (path) => {
    const response = await routes.get(path)(new Request('https://test.invalid' + path, { method: 'DELETE' }))
    return [response.status, await response.json()]
  }
  const accountsFile = () => join(dir, 'openkodo-usage', 'accounts.json')
  const savedAccounts = async () => JSON.parse(await readFile(accountsFile(), 'utf8')).accounts
  return { dir, keys, store, credentialCalls, writes, override: () => override, fetchCalls, editor, routes, post, accounts, credential, summary, del, accountsFile, savedAccounts }
}

test('normalizeStoredAccounts validates generated accounts and rebinds the legacy row', () => {
  const id = newAccountId()
  const stored = [
    { id: 'legacy:OLD_REF', name: '', ref: 'OLD_REF' },
    { id, name: 'Work', ref: ACCOUNT_REF_PREFIX + id.toUpperCase() },
  ]
  const accounts = normalizeStoredAccounts({ version: 1, accounts: stored }, 'OPENKODO_API_KEY')
  assert.deepEqual(accounts, [
    { id: 'legacy:OPENKODO_API_KEY', name: '', ref: 'OPENKODO_API_KEY' },
    { id, name: 'Work', ref: ACCOUNT_REF_PREFIX + id.toUpperCase() },
  ])
  assert.equal(isOwnedAccount(accounts[1]), true)
  assert.equal(isOwnedAccount(accounts[0]), false, 'the legacy reference is never owned by an added account')
  assert.equal(normalizeStoredAccounts({ version: 1, accounts: [] }), null, 'empty list falls back to legacy')
  assert.equal(normalizeStoredAccounts({ version: 1, accounts: new Array(MAX_ACCOUNTS + 1).fill(stored[1]) }), null)
  assert.equal(normalizeStoredAccounts({ version: 1, accounts: [{ id: 'abc', name: 'Bad', ref: 'BAD_REF' }] }), null)
  assert.equal(normalizeAccountName('  Work  '), 'Work')
  assert.equal(normalizeAccountName('   '), null)
  assert.equal(normalizeAccountName('x'.repeat(81)), null)
  assert.deepEqual(legacyAccountFor('OPENKODO_API_KEY'), { id: 'legacy:OPENKODO_API_KEY', name: '', ref: 'OPENKODO_API_KEY' })
})

test('account store load/save is atomic-ish and lists the legacy account when no file exists', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'okodo-accounts-store-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const store = createAccountStore({ path: join(dir, 'accounts.json'), legacyRef: () => 'OPENKODO_API_KEY' })
  assert.deepEqual((await store.load()).accounts, [legacyAccountFor('OPENKODO_API_KEY')])
  assert.equal((await store.load()).persisted, false)
  const id = newAccountId()
  const accounts = [{ id, name: 'Work', ref: ACCOUNT_REF_PREFIX + id.toUpperCase() }]
  assert.equal(await store.save(accounts), true)
  assert.deepEqual((await store.load()).accounts, accounts)
  await writeFile(join(dir, 'accounts.json'), '{ not json', 'utf8')
  assert.deepEqual(await store.list(), [legacyAccountFor('OPENKODO_API_KEY')], 'lenient listing falls back to legacy')
  await assert.rejects(() => store.load(), (error) => error.code === 'accounts-unreadable', 'strict load refuses to overwrite corruption')
})

test('summary exposes the implicit legacy account without touching any file', async (t) => {
  const h = await start(t)
  const body = await h.summary()
  assert.equal(body.accountsLimit, MAX_ACCOUNTS)
  assert.equal(body.accounts.length, 1)
  assert.deepEqual(body.accounts[0], {
    id: 'legacy:OPENKODO_API_KEY', name: '', ref: 'OPENKODO_API_KEY', legacy: true, current: true, configured: true, source: 'ref',
  })
  await assert.rejects(() => readFile(h.accountsFile(), 'utf8'))

  const unconfigured = await start(t, { keys: [] })
  const empty = await unconfigured.summary()
  assert.equal(empty.accounts[0].configured, false)
})

test('add keeps the configured legacy account current, stores only the reference, and select retargets the route', async (t) => {
  const h = await start(t)
  const [status, added] = await h.accounts({ action: 'add', name: '  Backup  ', key: 'ok_live_backup' })
  assert.equal(status, 200)
  assert.equal(added.ok, true)
  assert.equal(added.activeRef, 'OPENKODO_API_KEY', 'configured legacy stays the current account')
  assert.equal(added.activeChanged, false)
  assert.equal(h.writes.length, 0, 'the route already points at the active legacy reference')

  const saved = await h.savedAccounts()
  assert.equal(saved.length, 2)
  assert.deepEqual(saved[0], { id: 'legacy:OPENKODO_API_KEY', name: '', ref: 'OPENKODO_API_KEY' })
  const backup = saved[1]
  assert.match(backup.id, /^[a-f0-9]{32}$/)
  assert.equal(backup.name, 'Backup')
  assert.equal(backup.ref, ACCOUNT_REF_PREFIX + backup.id.toUpperCase())
  assert.equal(h.keys.get(backup.ref), 'ok_live_backup')
  assert.equal(await readFile(h.accountsFile(), 'utf8').then(text => text.includes('ok_live_backup')), false, 'the key never enters metadata')

  let body = await h.summary()
  assert.equal(body.accounts.length, 2)
  assert.equal(body.accounts[1].configured, true)
  assert.equal(body.accounts[1].source, 'ref')
  assert.equal(body.accounts[1].current, false)
  assert.equal(h.fetchCalls.filter(c => c.url.endsWith('/api/plugin/usage')).at(-1).auth, 'Bearer ok_live_legacy')

  const [selectStatus, selected] = await h.accounts({ action: 'select', ref: backup.ref })
  assert.equal(selectStatus, 200)
  assert.equal(selected.activeChanged, true)
  assert.equal(selected.activeRef, backup.ref)
  assert.equal(h.writes.length, 1)
  assert.equal(h.writes[0].apiKeyEnv, backup.ref)
  assert.deepEqual(h.writes[0].models, [{ id: 'alpha' }], 'retargeting preserves the model list')

  body = await h.summary()
  assert.equal(body.accounts.find(a => a.current).ref, backup.ref)
  assert.equal(body.accounts.find(a => a.current).configured, true)
  assert.equal(h.fetchCalls.filter(c => c.url.endsWith('/api/plugin/usage')).at(-1).auth, 'Bearer ok_live_backup')
  assert.deepEqual((await h.savedAccounts()).map(a => a.ref), [backup.ref, 'OPENKODO_API_KEY'], 'select moves the account to the front')
})

test('adding the first real account with no configured legacy key drops the implicit legacy row and becomes current', async (t) => {
  const h = await start(t, { keys: [] })
  const before = await h.summary()
  assert.equal(before.accounts[0].configured, false)
  const [status, added] = await h.accounts({ action: 'add', name: 'Main', key: 'ok_live_main' })
  assert.equal(status, 200)
  assert.equal(added.activeChanged, true)
  const saved = await h.savedAccounts()
  assert.equal(saved.length, 1, 'empty implicit legacy row is not persisted')
  assert.equal(saved[0].name, 'Main')
  assert.equal(added.activeRef, saved[0].ref)
  assert.equal(h.writes.length, 1)
  assert.equal(h.writes[0].apiKeyEnv, saved[0].ref)
})

test('rename, move, remove and legacy-credential safety', async (t) => {
  const h = await start(t)
  const [, one] = await h.accounts({ action: 'add', name: 'One', key: 'ok_live_one' })
  const [, two] = await h.accounts({ action: 'add', name: 'Two', key: 'ok_live_two' })
  let saved = await h.savedAccounts()
  const [legacy, oneAccount, twoAccount] = saved
  assert.equal(saved.length, 3)
  assert.equal(one.activeChanged, false)
  assert.equal(two.activeChanged, false)

  let [status, result] = await h.accounts({ action: 'rename', ref: oneAccount.ref, name: 'Primary' })
  assert.equal(status, 200)
  assert.equal(result.ok, true)
  saved = await h.savedAccounts()
  assert.equal(saved[1].name, 'Primary')
  assert.equal(saved[0].ref, legacy.ref)

  ;[status, result] = await h.accounts({ action: 'move', ref: oneAccount.ref, toIndex: 0 })
  assert.equal(status, 200)
  assert.equal(result.activeChanged, true)
  assert.equal(h.writes.at(-1).apiKeyEnv, oneAccount.ref)
  saved = await h.savedAccounts()
  assert.deepEqual(saved.map(a => a.ref), [oneAccount.ref, legacy.ref, twoAccount.ref])

  ;[status, result] = await h.accounts({ action: 'remove', ref: oneAccount.ref })
  assert.equal(status, 200)
  assert.equal(result.activeChanged, true)
  assert.equal(h.keys.has(oneAccount.ref), false, 'owned credential is removed with the account')
  assert.equal(h.keys.get('OPENKODO_API_KEY'), 'ok_live_legacy', 'legacy credential is not removed')
  saved = await h.savedAccounts()
  assert.deepEqual(saved.map(a => a.ref), [legacy.ref, twoAccount.ref])
  assert.equal(h.writes.at(-1).apiKeyEnv, legacy.ref)

  ;[status, result] = await h.accounts({ action: 'remove', ref: legacy.ref })
  assert.equal(status, 200)
  saved = await h.savedAccounts()
  assert.deepEqual(saved.map(a => a.ref), [twoAccount.ref])
  assert.equal(h.keys.get('OPENKODO_API_KEY'), 'ok_live_legacy', 'removing the legacy row never deletes its external credential')

  ;[status, result] = await h.accounts({ action: 'remove', ref: twoAccount.ref })
  assert.equal(status, 409)
  assert.equal(result.reason, 'last-account')
  assert.equal(h.keys.get(twoAccount.ref), 'ok_live_two', 'a refused removal leaves the credential intact')
})

test('credential route edits the active account reference, not always the legacy one', async (t) => {
  const h = await start(t)
  await h.accounts({ action: 'add', name: 'Backup', key: 'ok_live_backup' })
  const backup = (await h.savedAccounts())[1]
  await h.accounts({ action: 'select', ref: backup.ref })

  const [status, changed] = await h.credential({ key: 'ok_live_rotated' })
  assert.equal(status, 200)
  assert.equal(changed.ok, true)
  assert.equal(h.keys.get(backup.ref), 'ok_live_rotated')
  assert.equal(h.keys.get('OPENKODO_API_KEY'), 'ok_live_legacy')

  const [delStatus, cleared] = await h.del('/api/openkodo-usage/credential')
  assert.equal(delStatus, 200)
  assert.equal(cleared.ok, true)
  assert.equal(h.keys.has(backup.ref), false)
  assert.equal(h.keys.get('OPENKODO_API_KEY'), 'ok_live_legacy', 'clearing the active added account never touches the legacy key')
})

test('validation failures and corrupt metadata are reported without writing', async (t) => {
  const h = await start(t)
  let [status, body] = await h.accounts({ action: 'add', name: '   ', key: 'ok_live_x' })
  assert.equal(status, 400)
  assert.equal(body.reason, 'invalid-name')
  ;[status, body] = await h.accounts({ action: 'add', name: 'X', key: '   ' })
  assert.equal(status, 400)
  assert.equal(body.reason, 'invalid-key')
  ;[status, body] = await h.accounts({ action: 'nope' })
  assert.equal(status, 400)
  assert.equal(body.reason, 'invalid-action')
  ;[status, body] = await h.accounts({ action: 'select', ref: 'NO_SUCH_REF' })
  assert.equal(status, 404)
  assert.equal(body.reason, 'not-found')
  ;[status, body] = await h.accounts({ action: 'move', ref: 'OPENKODO_API_KEY', toIndex: 5 })
  assert.equal(status, 400)
  assert.equal(body.reason, 'invalid-position')
  assert.equal(h.keys.size, 1)
  assert.equal(h.writes.length, 0)

  await mkdir(join(h.dir, 'openkodo-usage'), { recursive: true })
  await writeFile(h.accountsFile(), '{ broken', 'utf8')
  ;[status, body] = await h.accounts({ action: 'add', name: 'X', key: 'ok_live_x' })
  assert.equal(status, 409)
  assert.equal(body.reason, 'accounts-unreadable')
  assert.equal(await readFile(h.accountsFile(), 'utf8'), '{ broken', 'a corrupt metadata file is never overwritten')
  const fallback = await h.summary()
  assert.equal(fallback.accounts.length, 1, 'summary stays usable with the legacy account')
  assert.equal(fallback.accounts[0].legacy, true)
})

test('route retargeting reports failure without undoing the account selection', async (t) => {
  const h = await start(t)
  await h.accounts({ action: 'add', name: 'Backup', key: 'ok_live_backup' })
  const backup = (await h.savedAccounts())[1]
  h.editor.editRow = async () => { throw new Error('editor is busy') }
  const [status, result] = await h.accounts({ action: 'select', ref: backup.ref })
  assert.equal(status, 200)
  assert.equal(result.ok, true)
  assert.equal(result.activeChanged, true)
  assert.equal(result.route.ok, false)
  assert.equal(result.route.reason, 'write-failed')
  assert.equal((await h.savedAccounts())[0].ref, backup.ref)
})
