import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  DEFAULT_PROFILE, PROFILES, callableChatModels, describeChatModels, estimateCalls, modelBilling, profileCostMicros,
  PUBLIC_PLANS_URL, readAccountModels, readPlanAllowances, readPublicCatalog, readPublicModel, remainingWindows, selectModel,
} from '../src/catalog.js'

/** A catalog fixture mirroring the live shape, including the fields that must be ignored. */
/** The account list a test builds stands in for `/v1/models`: id -> modality facts. */
const asCallable = (ids) => new Map(ids.map(id => [id, { vision: false }]))

const PUBLIC = { models: [
  { code: 'cheap', name: 'Cheap', kind: 'chat', provider: 'x', family: 'X', is_active: true, coming_soon: false,
    input_price_micros_per_mtok: 100000, cached_input_price_micros_per_mtok: 10000, output_price_micros_per_mtok: 500000,
    context_window: 1000000, max_output: 64000, plan_codes: [], capabilities: ['text'], reasoning_efforts: [] },
  { code: 'pricey', name: 'Pricey', kind: 'chat', provider: 'y', family: 'Y', is_active: true, coming_soon: false,
    input_price_micros_per_mtok: 8000000, cached_input_price_micros_per_mtok: 400000, output_price_micros_per_mtok: 40000000,
    context_window: 1000000, max_output: 128000, plan_codes: ['max'], capabilities: ['text'], reasoning_efforts: ['low', 'high'] },
  // Video models share the endpoint but publish no per-token price.
  { code: 'a-video', name: 'Vid', kind: 'video', is_active: true, coming_soon: false, plan_codes: [] },
  // An announced-but-unavailable model must not enter the catalog.
  { code: 'soon', name: 'Soon', kind: 'chat', is_active: true, coming_soon: true, plan_codes: [] },
  // A callable model with no published price yields no estimate, not a free one.
  { code: 'noprice', name: 'NoPrice', kind: 'chat', is_active: true, coming_soon: false, plan_codes: [] },
] }

describe('public catalog', () => {
  it('keeps only chat models that are not merely announced', () => {
    const catalog = readPublicCatalog(PUBLIC)
    assert.deepEqual([...catalog.keys()].sort(), ['cheap', 'noprice', 'pricey'])
  })

  it('reads a blank-string price as absent (null), never as free (0)', () => {
    const model = readPublicModel({ code: 'x', kind: 'chat', input_price_micros_per_mtok: '', output_price_micros_per_mtok: '  ', cached_input_price_micros_per_mtok: '5000' })
    assert.equal(model.price.input, null)
    assert.equal(model.price.output, null)
    assert.equal(model.price.cachedInput, 5000)
  })

  it('normalizes price, limits, plans and capabilities', () => {
    const model = readPublicCatalog(PUBLIC).get('pricey')
    assert.equal(model.price.input, 8000000)
    assert.equal(model.price.cachedInput, 400000)
    assert.equal(model.price.output, 40000000)
    assert.equal(model.contextWindow, 1000000)
    assert.equal(model.maxOutput, 128000)
    assert.deepEqual(model.planCodes, ['max'])
    assert.deepEqual(model.reasoningEfforts, ['low', 'high'])
  })

  it('treats an empty plan list as \"every plan\", not \"no plan\"', () => {
    // The distinction matters: [] must not be read as excluded.
    assert.deepEqual(readPublicCatalog(PUBLIC).get('cheap').planCodes, [])
  })

  it('reads a missing price as absent rather than as zero', () => {
    const model = readPublicCatalog(PUBLIC).get('noprice')
    assert.equal(model.price.input, null)
    assert.equal(model.price.output, null)
  })

  it('rejects entries with no code', () => {
    assert.equal(readPublicModel({ kind: 'chat', name: 'Nameless' }), null)
  })

  it('returns an empty catalog for unusable payloads', () => {
    assert.equal(readPublicCatalog(null).size, 0)
    assert.equal(readPublicCatalog({ models: 'nope' }).size, 0)
    assert.equal(readPublicCatalog({}).size, 0)
  })
})

describe('account model list', () => {
  it('reads the ids this key may call', () => {
    assert.deepEqual([...readAccountModels({ data: [{ id: 'cheap' }, { id: 'pricey' }] }).keys()].sort(), ['cheap', 'pricey'])
  })

  it('records whether each model accepts image input', () => {
    // The account list is the authority: it says what THIS key may send.
    const models = readAccountModels({ data: [
      { id: 'sees', architecture: { input_modalities: ['text', 'image'] } },
      { id: 'blind', architecture: { input_modalities: ['text'] } },
      { id: 'silent' },
    ] })
    assert.equal(models.get('sees').vision, true)
    assert.equal(models.get('blind').vision, false)
    assert.equal(models.get('silent').vision, undefined, 'an unreported modality stays unknown (undefined) so the catalogue value survives')
    // ...and the merge keeps the public value in that case.
    const withVision = { models: [{ code: 'sees', name: 'Sees', kind: 'chat', capabilities: ['vision', 'text'], context_window: 1000, max_output: 100 }] }
    const merged = callableChatModels(readPublicCatalog(withVision), readAccountModels({ data: [{ id: 'sees' }] }))
    assert.equal(merged[0].vision, true, 'missing account modality must not erase catalogue vision')
  })

  it('skips entries without a usable id', () => {
    assert.deepEqual([...readAccountModels({ data: [{ id: '' }, {}, { id: 'ok' }] }).keys()], ['ok'])
  })

  it('returns nothing for unusable payloads', () => {
    assert.equal(readAccountModels(undefined).size, 0)
    assert.equal(readAccountModels({ data: null }).size, 0)
  })
})

describe('per-call cost', () => {
  it('sums the three token legs at their own rates', () => {
    // input 1000 @100000/M = 100; cached 44000 @10000/M = 440; output 450 @500000/M = 225
    assert.equal(profileCostMicros(readPublicCatalog(PUBLIC).get('cheap'), PROFILES.coding), 765)
  })

  it('bills cached input at the plain input rate when no cached price exists', () => {
    const model = { price: { input: 1000000, cachedInput: null, output: 2000000 } }
    // 1000 @1e6/M = 1000, 44000 @1e6/M = 44000, 450 @2e6/M = 900
    assert.equal(profileCostMicros(model, PROFILES.coding), 45900)
  })

  it('has no cost when no price is published', () => {
    assert.equal(profileCostMicros(readPublicCatalog(PUBLIC).get('noprice'), PROFILES.coding), null)
    assert.equal(profileCostMicros(null, PROFILES.coding), null)
    assert.equal(profileCostMicros({ price: { input: 1, output: null } }, PROFILES.coding), null)
  })
})

describe('model selection', () => {
  const catalog = readPublicCatalog(PUBLIC)
  const callable = asCallable(['cheap', 'pricey', 'noprice'])

  it('honours an explicit pick the account may actually call', () => {
    assert.equal(selectModel(catalog, callable, 'pricey').code, 'pricey')
  })

  it('falls back to the cheapest priced callable model', () => {
    assert.equal(selectModel(catalog, callable, null).code, 'cheap')
  })

  it('ignores a pick the account may not call', () => {
    assert.equal(selectModel(catalog, callable, 'not-callable').code, 'cheap')
    assert.equal(selectModel(catalog, asCallable(['pricey']), 'cheap').code, 'pricey')
  })

  it('returns nothing when no callable model is priced', () => {
    assert.equal(selectModel(catalog, asCallable(['noprice']), null), null)
    assert.equal(selectModel(catalog, asCallable(['a-video']), null), null)
  })
})

describe('calls remaining', () => {
  const model = readPublicCatalog(PUBLIC).get('cheap')

  it('divides the tightest remaining allowance by the per-call cost', () => {
    const estimate = estimateCalls({
      model, profile: PROFILES.coding,
      remaining: [{ window: 'month', micros: 1000000 }, { window: 'h5', micros: 7650 }, { window: 'd7', micros: 50000 }],
    })
    assert.equal(estimate.bottleneck, 'h5', 'the 5-hour window is the tightest')
    assert.equal(estimate.calls, 10)
    assert.equal(estimate.reason, null)
  })

  it('reports zero calls when the remainder is smaller than one call', () => {
    assert.equal(estimateCalls({ model, profile: PROFILES.coding, remaining: [{ window: 'month', micros: 100 }] }).calls, 0)
  })

  it('names every reason an estimate is unavailable', () => {
    assert.equal(estimateCalls({ model: null, remaining: [{ window: 'm', micros: 1 }], profile: PROFILES.coding }).reason, 'no-model')
    assert.equal(estimateCalls({ model: readPublicCatalog(PUBLIC).get('noprice'), remaining: [{ window: 'm', micros: 1 }], profile: PROFILES.coding }).reason, 'no-price')
    assert.equal(estimateCalls({ model, remaining: [], profile: PROFILES.coding }).reason, 'no-allowance')
    assert.equal(estimateCalls({ model, remaining: [{ window: 'm', micros: NaN }], profile: PROFILES.coding }).reason, 'no-allowance')
  })
})

describe('remaining allowance', () => {
  it('derives each window remainder from the snapshot', () => {
    assert.deepEqual(remainingWindows({
      month: { remainingMicros: 83585866 },
      window5h: { usedMicros: 534448, limitMicros: 25000000 },
      window7d: { usedMicros: 16402259, limitMicros: 50000000 },
    }), [
      { window: 'month', micros: 83585866 },
      { window: 'h5', micros: 24465552 },
      { window: 'd7', micros: 33597741 },
    ])
  })

  it('skips a window with no limit instead of treating it as unlimited or zero', () => {
    assert.deepEqual(remainingWindows({
      month: { remainingMicros: 5 },
      window5h: { usedMicros: 1, limitMicros: 0 },
      window7d: { usedMicros: 1, limitMicros: null },
    }), [{ window: 'month', micros: 5 }])
  })

  it('never reports a negative remainder', () => {
    assert.deepEqual(remainingWindows({ window5h: { usedMicros: 30, limitMicros: 10 } }), [{ window: 'h5', micros: 0 }])
  })

  it('returns nothing without a snapshot', () => {
    assert.deepEqual(remainingWindows(null), [])
  })
})

describe('profiles', () => {
  it('uses the coding profile by default', () => {
    assert.equal(DEFAULT_PROFILE, 'coding')
    assert.equal(PROFILES.coding.cachedInput, 44000)
  })
})
describe('chat-only model parity', () => {
  const pub = { models: [
    { code: 'chat-a', name: 'Chat A', kind: 'chat', is_active: true, coming_soon: false, plan_codes: [],
      input_price_micros_per_mtok: 100000, output_price_micros_per_mtok: 500000, context_window: 1000, max_output: 100, reasoning_efforts: ['low'] },
    { code: 'chat-b', name: 'Chat B', kind: 'chat', is_active: true, coming_soon: false, plan_codes: [],
      input_price_micros_per_mtok: 200000, output_price_micros_per_mtok: 600000, context_window: 2000, max_output: 200, reasoning_efforts: ['high'] },
    { code: 'vid-1', name: 'Video 1', kind: 'video', is_active: true, coming_soon: false, plan_codes: [] },
    { code: 'img-1', name: 'Image 1', kind: 'image', is_active: true, coming_soon: false, plan_codes: [] },
  ] }
  const catalog = readPublicCatalog(pub)
  const callable = asCallable(['chat-a', 'chat-b', 'vid-1', 'img-1'])

  it('lists only chat models the account can call', () => {
    assert.deepEqual(callableChatModels(catalog, callable).map(m => m.code), ['chat-a', 'chat-b'])
  })

  it('excludes video and image generators', () => {
    const codes = callableChatModels(catalog, callable).map(m => m.code)
    assert.ok(!codes.includes('vid-1'), 'a video generator cannot be routed by DSH')
    assert.ok(!codes.includes('img-1'), 'an image generator cannot be routed by DSH')
  })

  it('excludes a callable model whose kind is unknown', () => {
    // A model absent from the public catalog cannot be proven to be chat.
    const stray = asCallable(['not-in-catalog', 'chat-a'])
    assert.deepEqual(callableChatModels(catalog, stray).map(m => m.code), ['chat-a'])
  })

  it('sorts by display name so the list is stable', () => {
    assert.deepEqual(callableChatModels(catalog, callable).map(m => m.name), ['Chat A', 'Chat B'])
  })

  it('returns nothing without a catalog or a callable set', () => {
    assert.deepEqual(callableChatModels(null, callable), [])
    assert.deepEqual(callableChatModels(catalog, null), [])
  })
})

describe('readPlanAllowances plans 端点解析', () => {
  it('按套餐收集金额为正的模型为订阅额度', () => {
    const allowances = readPlanAllowances({ model_allowances: {
      go: { 'deepseek-v4': 5000000, 'gpt-x': 0, 'glm-x': 3000000 },
      pro: { 'gpt-x': 8000000, 'deepseek-v4': 9000000 },
    } })
    assert.equal(PUBLIC_PLANS_URL, 'https://api.openkodo.dev/api/public/plans')
    assert.deepEqual([...allowances.get('go')].sort(), ['deepseek-v4', 'glm-x'])
    assert.deepEqual([...allowances.get('pro')].sort(), ['deepseek-v4', 'gpt-x'])
  })

  it('金额 <=0、非数字或非有限一律过滤，只剩正数才进表', () => {
    const allowances = readPlanAllowances({ model_allowances: { go: {
      zero: 0, negative: -5, text: 'oops', blank: '', infinite: Infinity, nan: NaN, missing: null, ok: 1,
    } } })
    assert.deepEqual([...allowances.get('go')], ['ok'])
    assert.equal(readPlanAllowances({ model_allowances: { go: { zero: 0 } } }).size, 0, '全被过滤的套餐不留空表')
  })

  it('畸形 payload 返回空 Map 而不抛错', () => {
    for (const bad of [null, undefined, 'nope', 42, [], {}, { model_allowances: null }, { model_allowances: [] }, { model_allowances: { go: null } }, { model_allowances: { go: 'nope' } }]) {
      assert.equal(readPlanAllowances(bad).size, 0)
    }
  })
})

describe('modelBilling 订阅内 / 走余额判定', () => {
  it('walletOnly 恒为 wallet（哪怕 planCodes 含当前套餐）', () => {
    assert.equal(modelBilling({ walletOnly: true, planCodes: ['go'] }, 'go'), 'wallet')
    assert.equal(modelBilling({ walletOnly: true, planCodes: [] }, 'go'), 'wallet')
    assert.equal(modelBilling({ walletOnly: true, planCodes: [] }), 'wallet')
  })

  it('planCodes 非空且不含当前套餐为 wallet，含有则为 subscription', () => {
    assert.equal(modelBilling({ walletOnly: false, planCodes: ['max'] }, 'go'), 'wallet')
    assert.equal(modelBilling({ walletOnly: false, planCodes: ['go', 'max'] }, 'go'), 'subscription')
  })

  it('planCodes 为空的公开 chat 模型按口径A判订阅内；未传 planCode 时仍为 unknown', () => {
    // 口径A（用户选定）：官网公开列表为准，空列表公开 chat 模型视为订阅内（FlashX 型）。
    // GPT 例外见下方硬编码用例；此处测无 code 的空对象回落 unknown。
    assert.equal(modelBilling({ code: 'some-model', walletOnly: false, planCodes: [] }, 'go'), 'subscription', 'empty list on a published chat model reads subscription-included under 口径A')
    assert.equal(modelBilling({ walletOnly: false, planCodes: ['max'] }), 'unknown', 'no planCode, membership unprovable')
    assert.equal(modelBilling({}, 'go'), 'unknown')
    assert.equal(modelBilling(null, 'go'), 'unknown')
  })

  it('callableChatModels 与 describeChatModels 的行都携带同一 billing 判定', () => {
    const pub = { models: [
      { code: 'sub', name: 'Sub', kind: 'chat', is_active: true, coming_soon: false, plan_codes: ['go'],
        input_price_micros_per_mtok: 100000, output_price_micros_per_mtok: 500000 },
      { code: 'wal', name: 'Wal', kind: 'chat', is_active: false, coming_soon: false, wallet_only: true, plan_codes: [],
        input_price_micros_per_mtok: 100000, output_price_micros_per_mtok: 500000 },
    ] }
    const cat = readPublicCatalog(pub)
    // is_active:false 的模型仍在目录里（只是走余额），绝不能被滤掉。
    assert.equal(cat.has('wal'), true)
    const chat = callableChatModels(cat, asCallable(['sub', 'wal']), 'go')
    assert.deepEqual(Object.fromEntries(chat.map(m => [m.code, m.billing])), { sub: 'subscription', wal: 'wallet' })
    const rows = describeChatModels(chat, ['sub'], cat)
    assert.deepEqual(Object.fromEntries(rows.map(r => [r.code, r.billing])), { sub: 'subscription', wal: 'wallet' })
    // 未传 planCode 时只有 walletOnly 能证明，其余为 unknown（不谎报订阅内）。
    const noPlan = callableChatModels(cat, asCallable(['sub', 'wal']))
    assert.deepEqual(Object.fromEntries(noPlan.map(m => [m.code, m.billing])), { sub: 'unknown', wal: 'wallet' })
  })

  it('allowances 只作正向证据：当前套餐含为 subscription，未含时看目录口径A', () => {
    const allowances = readPlanAllowances({ model_allowances: {
      go: { 'deepseek-v4': 5000000 },
      pro: { 'gpt-x': 8000000 },
    } })
    // 目录对 DeepSeek/GPT 都不声明（plan_codes 空），订阅归属只能看 plans 表。
    assert.equal(modelBilling({ code: 'deepseek-v4', walletOnly: false, planCodes: [] }, 'go', allowances), 'subscription')
    // 口径A：只在 pro 表的模型在 go 下不再判 wallet（额度表只作正向证据）。
    assert.equal(modelBilling({ code: 'gpt-x', walletOnly: false, planCodes: [] }, 'go', allowances), 'subscription', '口径A：别套餐有额度不再判 wallet')
    assert.equal(modelBilling({ code: 'gpt-x', walletOnly: false, planCodes: [] }, 'pro', allowances), 'subscription')
    assert.equal(modelBilling({ code: 'nowhere-model', walletOnly: false, planCodes: [] }, 'go', allowances), 'subscription', '口径A：公开目录模型默认订阅内')
  })

  it('allowances 未覆盖的模型回落目录 planCodes（Muse/SubQ 型）', () => {
    const allowances = new Map([['go', new Set(['some-other-model'])]])
    assert.equal(modelBilling({ code: 'muse-x', walletOnly: false, planCodes: ['go'] }, 'go', allowances), 'subscription')
    assert.equal(modelBilling({ code: 'muse-x', walletOnly: false, planCodes: ['pro'] }, 'go', allowances), 'wallet')
    assert.equal(modelBilling({ code: 'muse-x', walletOnly: false, planCodes: [] }, 'go', allowances), 'subscription', '口径A：空列表公开模型订阅内')
  })

  it('allowances 优先于目录 planCodes 冲突；缺 planCode 时除 walletOnly 外一律 unknown', () => {
    const allowances = readPlanAllowances({ model_allowances: { go: { 'deepseek-v4': 5000000 } } })
    // 目录说在 max 套餐，plans 表说 go 含它：以 plans 为准。
    assert.equal(modelBilling({ code: 'deepseek-v4', walletOnly: false, planCodes: ['max'] }, 'go', allowances), 'subscription')
    // 目录说 go 含它，但 plans 表任何套餐都没有该模型时回落目录规则（Muse/SubQ 型）：
    assert.equal(modelBilling({ code: 'gpt-x', walletOnly: false, planCodes: ['go'] }, 'go', allowances), 'subscription')
    // 口径A：plans 只在别套餐（pro）而目录含 go 时，目录声明优先判订阅内，不再以 plans 判 wallet。
    const proOnly = readPlanAllowances({ model_allowances: { pro: { 'gpt-x': 5000000 }, go: { other: 1 } } })
    assert.equal(modelBilling({ code: 'gpt-x', walletOnly: false, planCodes: ['go'] }, 'go', proOnly), 'subscription')
    assert.equal(modelBilling({ code: 'deepseek-v4', walletOnly: false, planCodes: [] }, null, allowances), 'unknown')
    assert.equal(modelBilling({ code: 'deepseek-v4', walletOnly: false, planCodes: [] }, '', allowances), 'unknown')
    assert.equal(modelBilling({ code: 'deepseek-v4', walletOnly: true, planCodes: [] }, null, allowances), 'wallet')
    // 空表回落目录规则，不因传了空 Map 就误判 unknown。
    assert.equal(modelBilling({ code: 'deepseek-v4', walletOnly: false, planCodes: ['go'] }, 'go', new Map()), 'subscription')
  })

  it('GPT 三款在 go/lite 硬编码走余额（口径A例外），pro 下仍订阅内', () => {
    // 实测：Luna 在订阅内，只有这三款在 go/lite 下走余额。
    for (const code of ['gpt-6.1-terra', 'gpt-6.2-astra', 'gpt-6.2-sol']) {
      assert.equal(modelBilling({ code, walletOnly: false, planCodes: [] }, 'go'), 'wallet', code + ' go')
      assert.equal(modelBilling({ code, walletOnly: false, planCodes: [] }, 'lite'), 'wallet', code + ' lite')
      assert.equal(modelBilling({ code, walletOnly: false, planCodes: [] }, 'pro'), 'subscription', code + ' pro 不走例外')
    }
    // Luna 是订阅内（实测）：上游把它的 plan_codes 写成 [go,pro,max]，走正向证据即订阅内。
    assert.equal(modelBilling({ code: 'gpt-6-luna', walletOnly: false, planCodes: ['go', 'pro', 'max'] }, 'go'), 'subscription', 'Luna 在 Go 订阅内')
    assert.equal(modelBilling({ code: 'gpt-6-luna', walletOnly: false, planCodes: [] }, 'go'), 'subscription', 'Luna 即使目录空列表也按口径A订阅内')
    // FlashX 不是例外名单成员：空目录列表按口径A订阅内（上游数据与 GPT 同构，靠此名单区分）。
    assert.equal(modelBilling({ code: 'glm-5.3-flashx', walletOnly: false, planCodes: [] }, 'go'), 'subscription')
  })

  it('callableChatModels 与 describeChatModels 透传 allowances（含 extra 行）', () => {
    const pub = { models: [
      { code: 'deepseek-v4', name: 'DeepSeek V4', kind: 'chat', is_active: true, coming_soon: false, plan_codes: [],
        input_price_micros_per_mtok: 100000, output_price_micros_per_mtok: 500000 },
      { code: 'gpt-x', name: 'GPT X', kind: 'chat', is_active: true, coming_soon: false, plan_codes: [],
        input_price_micros_per_mtok: 100000, output_price_micros_per_mtok: 500000 },
    ] }
    const allowances = readPlanAllowances({ model_allowances: {
      go: { 'deepseek-v4': 5000000 },
      pro: { 'gpt-x': 8000000 },
    } })
    const cat = readPublicCatalog(pub)
    const chat = callableChatModels(cat, asCallable(['deepseek-v4', 'gpt-x']), 'go', allowances)
    // 口径A：gpt-x 只在 pro 额度表，不再判 wallet；extra 行同样吃同一规则。
    assert.deepEqual(Object.fromEntries(chat.map(m => [m.code, m.billing])), { 'deepseek-v4': 'subscription', 'gpt-x': 'subscription' })
    const rows = describeChatModels(chat, ['deepseek-v4', 'gpt-x'], cat, 'go', allowances)
    assert.deepEqual(Object.fromEntries(rows.map(r => [r.code, r.billing])), { 'deepseek-v4': 'subscription', 'gpt-x': 'subscription' })
    const extraOnly = describeChatModels([], ['gpt-x'], cat, 'go', allowances)
    assert.equal(extraOnly[0].billing, 'subscription', 'extra 行同样吃 allowances（口径A）')
  })
})
