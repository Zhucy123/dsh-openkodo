import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { buildProviderConfig, DEFAULT_BASE_URL, deriveBaseURL, sameProviderConfig, SYNC_PROVIDER, SYNC_ROW_ID, SYNC_ROW_MODULE } from '../src/sync.js'

const CHAT = [
  { code: 'a-model', name: 'A Model', contextWindow: 1000000, maxOutput: 64000, efforts: ['none', 'low', 'high', 'max'] },
  { code: 'b-model', name: 'B Model', contextWindow: 131072, maxOutput: 98304, efforts: ['low', 'medium', 'high'] },
  { code: 'c-names', name: 'c-names', maxOutput: null, efforts: [] },
]

describe('provider row config', () => {
  it('rejects non-finite capacities and rounds fractional ones', () => {
    const row = buildProviderConfig({
      models: [
        { code: 'nf', name: 'NF', contextWindow: Infinity, maxOutput: NaN },
        { code: 'neg-inf', name: 'NegInf', contextWindow: -Infinity, maxOutput: -Infinity },
        { code: 'frac', name: 'Frac', contextWindow: 131072.6, maxOutput: 64000.4 },
        { code: 'zero', name: 'Zero', contextWindow: 0, maxOutput: -5 },
      ],
      apiKeyEnv: 'k',
    })
    const byId = Object.fromEntries(row.models.map(m => [m.id, m]))
    assert.ok(!('contextWindow' in byId.nf), 'Infinity context window is omitted, not serialized as null')
    assert.ok(!('maxTokens' in byId.nf), 'NaN max output is omitted')
    assert.ok(!('contextWindow' in byId['neg-inf']) && !('maxTokens' in byId['neg-inf']), '-Infinity is omitted')
    assert.equal(byId.frac.contextWindow, 131073, 'fractional context window is rounded to an integer')
    assert.equal(byId.frac.maxTokens, 64000, 'fractional max output is rounded to an integer')
    assert.ok(!('contextWindow' in byId.zero) && !('maxTokens' in byId.zero), 'zero/negative capacities stay omitted')
  })

  it('trims effort levels before mapping, keeping case-sensitive matching', () => {
    const row = buildProviderConfig({
      models: [{ code: 'sp', name: 'Sp', efforts: [' high ', ' none ', '  ', ' low'] }],
      apiKeyEnv: 'k',
    })
    assert.deepEqual(row.models[0].reasoningEfforts, { high: 'high', off: 'none' , low: 'low'}, "' none ' trims to none and maps to off; blank trims away")
    // Case is NOT folded: upstream reports lowercase, so 'NONE'/'None' are
    // unknown levels and dropped rather than silently accepted.
    const upper = buildProviderConfig({
      models: [{ code: 'up', name: 'Up', efforts: ['NONE', 'None', 'HIGH'] }],
      apiKeyEnv: 'k',
    })
    assert.ok(!('reasoningEfforts' in upper.models[0]), 'uppercase variants are dropped, not case-folded')
  })

  it('lets the later of none/off win the shared off key (array order is priority)', () => {
    const noneFirst = buildProviderConfig({
      models: [{ code: 'a', name: 'A', efforts: ['none', 'off'] }],
      apiKeyEnv: 'k',
    })
    assert.equal(noneFirst.models[0].reasoningEfforts.off, 'off', 'later off overwrites none')
    const offFirst = buildProviderConfig({
      models: [{ code: 'b', name: 'B', efforts: ['off', 'none'] }],
      apiKeyEnv: 'k',
    })
    assert.equal(offFirst.models[0].reasoningEfforts.off, 'none', 'later none overwrites off')
  })

  it('names the route this plugin owns', () => {
    const row = buildProviderConfig({ models: CHAT, apiKeyEnv: 'OPENKODO_API_KEY' })
    assert.equal(row.provider, SYNC_PROVIDER)
    assert.equal(SYNC_PROVIDER, 'openkodo')
    assert.equal(SYNC_ROW_ID, 'openkodo')
    assert.equal(SYNC_ROW_MODULE, '@deepseek-ai/dsh-llm-pi-ai/provider')
  })

  it('declares the OpenAI-compatible protocol and the public endpoint', () => {
    const row = buildProviderConfig({ models: CHAT, apiKeyEnv: 'OPENKODO_API_KEY' })
    assert.equal(row.api, 'openai-completions')
    assert.equal(row.baseURL, 'https://api.openkodo.dev/v1')
    assert.equal(row.apiKeyEnv, 'OPENKODO_API_KEY')
  })

  it('maps upstream \"none\" onto the schema\'s \"off\"', () => {
    // The profile schema accepts off/minimal/low/medium/high/xhigh/max only; a
    // written `none` is refused and the whole row fails to start.
    const row = buildProviderConfig({ models: CHAT, apiKeyEnv: 'k' })
    const efforts = row.models[0].reasoningEfforts
    assert.deepEqual(Object.keys(efforts), ['off', 'low', 'high', 'max'])
    assert.equal(efforts.off, 'none', 'the wire spelling stays upstream\'s own')
    assert.equal(efforts.max, 'max')
  })

  it('never writes a level the schema does not know', () => {
    const LEVELS = new Set(['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'])
    const row = buildProviderConfig({
      models: [{ code: 'x', name: 'X', efforts: ['none', 'low', 'turbo', 'max'] }],
      apiKeyEnv: 'k',
    })
    for (const key of Object.keys(row.models[0].reasoningEfforts)) {
      assert.ok(LEVELS.has(key), `unexpected effort key ${key}`)
    }
    assert.ok(!('turbo' in row.models[0].reasoningEfforts), 'an unknown level is dropped')
  })

  it('omits capacities upstream did not publish', () => {
    const row = buildProviderConfig({ models: CHAT, apiKeyEnv: 'k' })
    const third = row.models.find(m => m.id === 'c-names')
    assert.ok(!('contextWindow' in third), 'no invented context window')
    assert.ok(!('maxTokens' in third), 'no invented output cap')
    assert.ok(!('reasoningEfforts' in third), 'no invented effort ladder')
  })

  it('omits a name that merely repeats the id', () => {
    const row = buildProviderConfig({ models: CHAT, apiKeyEnv: 'k' })
    const third = row.models.find(m => m.id === 'c-names')
    assert.equal(third.name, undefined)
  })

  it('declares image input only for models that accept it', () => {
    const row = buildProviderConfig({
      models: [
        { code: 'sees', name: 'Sees', vision: true },
        { code: 'blind', name: 'Blind', vision: false },
        { code: 'silent', name: 'Silent' },
      ],
      apiKeyEnv: 'k',
    })
    assert.deepEqual(row.models.find(m => m.id === 'sees').input, ['text', 'image'])
    assert.deepEqual(row.models.find(m => m.id === 'blind').input, ['text'])
    // An unreported modality is not a claim of vision.
    assert.deepEqual(row.models.find(m => m.id === 'silent').input, ['text'])
  })

  it('skips entries without a usable id', () => {
    const row = buildProviderConfig({ models: [{ code: '' }, { name: 'NoId' }, { code: 'ok', name: 'OK' }], apiKeyEnv: 'k' })
    assert.deepEqual(row.models.map(m => m.id), ['ok'])
  })

  it('produces an empty model list for unusable input', () => {
    assert.deepEqual(buildProviderConfig({ models: null, apiKeyEnv: 'k' }).models, [])
    assert.deepEqual(buildProviderConfig({ models: 'nope', apiKeyEnv: 'k' }).models, [])
  })
})

describe('write idempotence', () => {
  const row = () => buildProviderConfig({ models: CHAT, apiKeyEnv: 'k' })

  it('distinguishes non-finite numbers from null and undefined from absent', () => {
    assert.equal(sameProviderConfig({ a: NaN }, { a: null }), false, 'NaN is not null')
    assert.equal(sameProviderConfig({ a: Infinity }, { a: null }), false, 'Infinity is not null')
    assert.equal(sameProviderConfig({ a: -Infinity }, { a: Infinity }), true, 'both are the same non-finite sentinel')
    assert.equal(sameProviderConfig({ a: NaN }, { a: Infinity }), true, 'NaN and Infinity share the sentinel')
    assert.equal(sameProviderConfig({ a: undefined }, {}), false, 'present-undefined is not absent')
    assert.equal(sameProviderConfig({ a: undefined }, { a: undefined }), true, 'two present-undefined keys still match')
    assert.equal(sameProviderConfig([undefined], [null]), false, 'sentinels apply inside arrays too')
    assert.equal(sameProviderConfig({ m: [{ x: NaN }] }, { m: [{ x: NaN }] }), true, 'identical non-finite configs still match (no spurious rewrite)')
  })

  it('treats an identical config as no change', () => {
    assert.equal(sameProviderConfig(row(), row()), true)
  })

  it('ignores key order, which the editor does not preserve', () => {
    const a = { provider: 'x', models: [{ id: 'm', name: 'M' }] }
    const b = { models: [{ name: 'M', id: 'm' }], provider: 'x' }
    assert.equal(sameProviderConfig(a, b), true)
  })

  it('sees a changed model list', () => {
    const a = row()
    const b = row()
    b.models = b.models.slice(1)
    assert.equal(sameProviderConfig(a, b), false)
  })

  it('sees a changed effort ladder', () => {
    const a = row()
    const b = row()
    b.models[0].reasoningEfforts = { low: 'low' }
    assert.equal(sameProviderConfig(a, b), false)
  })
})

describe('deriveBaseURL', () => {
  it('derives /v1 from the configured endpoint origin and falls back to default', () => {
    assert.equal(deriveBaseURL('https://proxy.example.com/api/plugin/usage'), 'https://proxy.example.com/v1')
    assert.equal(deriveBaseURL('https://api.openkodo.dev/api/plugin/usage'), DEFAULT_BASE_URL)
    assert.equal(deriveBaseURL(''), DEFAULT_BASE_URL)
    assert.equal(deriveBaseURL('not-a-url'), DEFAULT_BASE_URL)
    assert.equal(deriveBaseURL(null), DEFAULT_BASE_URL)
  })
})
