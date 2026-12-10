/**
 * Model catalog: the two read-only endpoints beyond the usage snapshot.
 *
 * `GET /api/public/models` (no key) publishes what every model costs, what it can
 * do, and which plans include it. `GET /v1/models` (key required) reports which
 * models *this* subscription can actually call. Together they answer the one
 * question the usage snapshot cannot: "how many calls do I have left?"
 *
 * The two sources answer different questions and must not be conflated:
 *   - a model in the public catalog is only *advertised*;
 *   - a model in the account list is *callable by this key*.
 * Availability always comes from the account list. Price and capability always
 * come from the public catalog, and a callable model with no published price
 * gets no estimate rather than a guess.
 *
 * @module dsh-openkodo/catalog
 */

/** The unauthenticated public model catalog. */
export const PUBLIC_MODELS_URL = 'https://api.openkodo.dev/api/public/models'

/** The unauthenticated public plans listing; its `model_allowances` is the authority for which plan includes which model. */
export const PUBLIC_PLANS_URL = 'https://api.openkodo.dev/api/public/plans'

/**
 * Token shapes the estimate is computed for.
 *
 * These are the three profiles miluli's estimate uses, kept because they match
 * how a shared coding subscription is actually spent: a chat turn is mostly
 * output, a coding turn is mostly cached input, and an agent turn is both.
 */
export const PROFILES = Object.freeze({
  chat: { input: 800, cachedInput: 4000, output: 350 },
  coding: { input: 1000, cachedInput: 44000, output: 450 },
  agent: { input: 2000, cachedInput: 120000, output: 900 },
})

/** Token shape used by the headline estimate: a typical coding turn. */

/**
 * Per-million-token prices (micro-dollars), normalized; absent is null, never 0.
 * @typedef {{ input: number | null, cachedInput: number | null, output: number | null, cacheWrite: number | null, highInput: number | null, highOutput: number | null, highThresholdTokens: number | null, offpeakInput: number | null, offpeakOutput: number | null, offpeakCachedInput: number | null }} PublicPrice
 */

/**
 * One normalized public-catalog chat model (see readPublicModel).
 * @typedef {{ code: string, name: string, vision: boolean, kind: string | null, provider: string | null, family: string | null, active: boolean, comingSoon: boolean, walletOnly: boolean, contextWindow: number | null, maxOutput: number | null, price: PublicPrice, planCodes: string[], capabilities: string[], reasoningEfforts: string[] }} PublicModel
 */

/**
 * Facts the account descriptor reports for one callable model. Every field is
 * optional (tri-state vision): absent means not reported, so callers keep the
 * public catalog value instead of clearing it.
 * @typedef {{ vision?: boolean, efforts?: string[], contextWindow?: number, maxOutput?: number }} AccountModelFacts
 */

/**
 * The slice of a usage snapshot the remaining-allowance estimate reads.
 * @typedef {{ month?: { remainingMicros?: number | null } | null, window5h?: { limitMicros?: number | null, usedMicros?: number | null } | null, window7d?: { limitMicros?: number | null, usedMicros?: number | null } | null }} UsageWindowSnapshot
 */
export const DEFAULT_PROFILE = 'coding'

/**
 * Read one model's row from the public catalog.
 *
 * Prices are micro-dollars per million tokens, so a cost in micros is
 * `tokens / 1e6 * price`. Everything is optional upstream; a field that is
 * absent or not a non-negative integer reads as null, never as 0 — a model with
 * no published price must not look free.
 *
 * @param {unknown} raw - one entry of `models`.
 * @returns {PublicModel | null} the normalized model, or null when it is not a chat model.
 */
export function readPublicModel(raw) {
  if (typeof raw !== 'object' || raw === null) return null
  const src = /** @type {Record<string, unknown>} */ (raw)
  const code = typeof src.code === 'string' && src.code !== '' ? src.code : null
  if (code === null) return null
  // An empty string must read as absent, not as 0: Number('') is 0, and a
  // blank price would otherwise make the model look free (the usage parser
  // rejects it the same way).
  const micros = (value) => {
    const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value
    return typeof n === 'number' && Number.isFinite(n) && n >= 0 ? Math.round(n) : null
  }
  const count = (value) => {
    const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value
    return typeof n === 'number' && Number.isFinite(n) && n > 0 ? Math.round(n) : null
  }
  // `capabilities` is the public catalogue's own vocabulary; `vision` is the entry
  // that says the model accepts images.
  const capabilities = Array.isArray(src.capabilities) ? src.capabilities.filter(v => typeof v === 'string') : []
  return {
    code,
    name: typeof src.name === 'string' && src.name !== '' ? src.name : code,
    // Whether this model accepts image input. The account list is authoritative
    // (see readAccountModels); this is the fallback when only the public list
    // knows the model.
    vision: capabilities.includes('vision'),
    kind: typeof src.kind === 'string' ? src.kind : null,
    provider: typeof src.provider === 'string' ? src.provider : null,
    family: typeof src.family === 'string' ? src.family : null,
    // is_active:false = not in this plan's supported list (wallet-billed), never delisted.
    active: src.is_active !== false,
    comingSoon: src.coming_soon === true,
    walletOnly: src.wallet_only === true,
    contextWindow: count(src.context_window),
    maxOutput: count(src.max_output),
    // Per million tokens, in micro-dollars.
    price: {
      input: micros(src.input_price_micros_per_mtok),
      cachedInput: micros(src.cached_input_price_micros_per_mtok),
      output: micros(src.output_price_micros_per_mtok),
      cacheWrite: micros(src.cache_write_price_micros_per_mtok),
      highInput: micros(src.high_input_price_micros_per_mtok),
      highOutput: micros(src.high_output_price_micros_per_mtok),
      highThresholdTokens: count(src.high_rate_threshold_tokens),
      offpeakInput: micros(src.offpeak_input_price_micros_per_mtok),
      offpeakOutput: micros(src.offpeak_output_price_micros_per_mtok),
      offpeakCachedInput: micros(src.offpeak_cached_input_price_micros_per_mtok),
    },
    // An empty list means "every plan", not "no plan".
    planCodes: Array.isArray(src.plan_codes) ? src.plan_codes.filter(v => typeof v === 'string') : [],
    capabilities,
    reasoningEfforts: Array.isArray(src.reasoning_efforts) ? src.reasoning_efforts.filter(v => typeof v === 'string') : [],
  }
}

/**
 * Normalize the public catalog into chat models worth measuring.
 * @param {unknown} payload - the decoded `/api/public/models` body.
 * @returns {Map<string, PublicModel>} chat models by code; empty when the payload is not usable.
 */
export function readPublicCatalog(payload) {
  const catalog = new Map()
  const list = payload && typeof payload === 'object' && !Array.isArray(payload)
    ? /** @type {Record<string, unknown>} */ (payload).models
    : payload
  if (!Array.isArray(list)) return catalog
  for (const entry of list) {
    const model = readPublicModel(entry)
    // Video and image models share the endpoint but have no per-token price.
    if (model === null || model.kind !== 'chat') continue
    if (model.comingSoon) continue
    catalog.set(model.code, model)
  }
  return catalog
}

/**
 * Read the account's callable model ids with the facts the descriptor carries.
 *
 * The account list is the authority for image input: it reports what this key may
 * actually send, while the public catalogue describes the model in general. A
 * key that cannot use vision on a model should not have the picker claim it can.
 *
 * The descriptor also reports each model's reasoning ladder, and it is the only
 * source that does so for a model the public catalogue lists without efforts.
 * Both spellings OpenKodo has used are read: the nested `reasoning.efforts` and
 * the flat `reasoning_efforts`. A descriptor that reports no ladder leaves the
 * field undefined so the caller keeps the catalogue's instead of clearing it.
 *
 * @param {unknown} payload - the decoded `/v1/models` body.
 * @returns {Map<string, AccountModelFacts>} what this key may call.
 */
/**
 * Parse `model_allowances` from the public plans payload into plan -> model codes.
 *
 * `/api/public/plans` is the authority for subscription membership: for each plan,
 * `model_allowances[plan]` maps model code to that model's monthly allowance in
 * micro-dollars. Only a finite positive amount means the plan includes the model,
 * so zero, negative, non-numeric and non-finite amounts are dropped. The public
 * model's `plan_codes` cannot stand in for this table — for most chat models
 * (GPT, DeepSeek, GLM, ...) it is empty and says nothing about membership.
 *
 * @param {unknown} payload - the decoded `/api/public/plans` body.
 * @returns {Map<string, Set<string>>} plan code -> included model codes; empty when the payload is unusable.
 */
export function readPlanAllowances(payload) {
  const allowances = new Map()
  if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) return allowances
  const table = /** @type {Record<string, unknown>} */ (payload).model_allowances
  if (table === null || typeof table !== 'object' || Array.isArray(table)) return allowances
  for (const [planCode, row] of Object.entries(table)) {
    if (planCode === '' || row === null || typeof row !== 'object' || Array.isArray(row)) continue
    const models = new Set()
    for (const [modelCode, amount] of Object.entries(row)) {
      if (modelCode === '') continue
      const micros = typeof amount === 'string' && amount.trim() !== '' ? Number(amount) : amount
      if (typeof micros !== 'number' || !Number.isFinite(micros) || micros <= 0) continue
      models.add(modelCode)
    }
    if (models.size > 0) allowances.set(planCode, models)
  }
  return allowances
}

export function readAccountModels(payload) {
  const models = new Map()
  const list = payload && typeof payload === 'object' && !Array.isArray(payload)
    ? /** @type {Record<string, unknown>} */ (payload).data
    : payload
  if (!Array.isArray(list)) return models
  const positive = (value) => {
    const n = typeof value === 'string' ? Number(value) : value
    return typeof n === 'number' && Number.isFinite(n) && n > 0 ? Math.round(n) : undefined
  }
  for (const entry of list) {
    if (typeof entry !== 'object' || entry === null) continue
    const src = /** @type {Record<string, unknown>} */ (entry)
    const id = src.id
    if (typeof id !== 'string' || id === '') continue
    const architecture = typeof src.architecture === 'object' && src.architecture !== null
      ? /** @type {Record<string, unknown>} */ (src.architecture)
      : null
    // Tri-state: a descriptor without architecture says nothing about vision,
    // so the field stays undefined and the caller keeps the public catalog's
    // value instead of being told 'no images' by absence.
    const modalitiesKnown = architecture !== null && Array.isArray(architecture.input_modalities)
    const modalities = modalitiesKnown ? /** @type {unknown[]} */ (architecture.input_modalities) : []
    const reasoning = typeof src.reasoning === 'object' && src.reasoning !== null
      ? /** @type {Record<string, unknown>} */ (src.reasoning)
      : null
    const nested = reasoning !== null && Array.isArray(reasoning.efforts) ? reasoning.efforts : null
    const flat = Array.isArray(src.reasoning_efforts) ? src.reasoning_efforts : null
    const declared = nested ?? flat
    const efforts = declared === null
      ? undefined
      : [...new Set(declared.filter(v => typeof v === 'string' && v.trim() !== ''))]
    const contextWindow = positive(src.context_length) ?? positive(src.context_window)
    const maxOutput = positive(src.max_completion_tokens) ?? positive(src.max_output_tokens) ?? positive(src.max_output)
    models.set(id, {
      ...(modalitiesKnown ? { vision: modalities.includes('image') } : {}),
      ...(efforts !== undefined && efforts.length > 0 ? { efforts } : {}),
      ...(contextWindow === undefined ? {} : { contextWindow }),
      ...(maxOutput === undefined ? {} : { maxOutput }),
    })
  }
  return models
}

/**
 * The cost of one profile's tokens at one model's price, in micro-dollars.
 *
 * Every leg is optional: a model that publishes no cached-input price bills its
 * cached tokens at the plain input rate, which is the safe (higher) reading.
 *
 * @param {PublicModel | null} model - a normalized catalog model.
 * @param {{ input: number, cachedInput: number, output: number }} tokens - the profile.
 * @returns {number | null} micro-dollars, or null when no price is published.
 */
export function profileCostMicros(model, tokens) {
  const price = model && model.price
  if (price === null || price === undefined) return null
  const inputRate = price.input ?? null
  const outputRate = price.output ?? null
  if (inputRate === null || outputRate === null) return null
  const cachedRate = price.cachedInput ?? inputRate
  const perMtok = (count, rate) => (count / 1_000_000) * rate
  const total = perMtok(tokens.input, inputRate)
    + perMtok(tokens.cachedInput, cachedRate)
    + perMtok(tokens.output, outputRate)
  return Number.isFinite(total) && total > 0 ? total : null
}

/**
 * Estimate how many more calls fit in the remaining allowance.
 *
 * The answer is only as good as its inputs, so every reason it can be absent is
 * reported rather than papered over with a number: no callable model, no
 * published price, or no allowance left. When the remaining allowance spans
 * windows with different limits (5h / week / month), the tightest one decides,
 * and its name is returned so the UI can say which window is the bottleneck.
 *
 * @param {{ model: PublicModel | null, remaining: { window: string, micros: number }[], profile: { input: number, cachedInput: number, output: number } }} input - estimate inputs.
 * @returns {{ calls: number | null, bottleneck: string | null, costMicros: number | null, reason: string | null }} the estimate.
 */
export function estimateCalls(input) {
  const { model, remaining, profile } = input
  if (model === null || model === undefined) return { calls: null, bottleneck: null, costMicros: null, reason: 'no-model' }
  const costMicros = profileCostMicros(model, profile)
  if (costMicros === null) return { calls: null, bottleneck: null, costMicros: null, reason: 'no-price' }
  // Only windows that report a finite remaining allowance can bound the answer.
  const usable = (remaining || []).filter(w => typeof w.micros === 'number' && Number.isFinite(w.micros) && w.micros >= 0)
  if (usable.length === 0) return { calls: null, bottleneck: null, costMicros, reason: 'no-allowance' }
  const tightest = usable.reduce((min, w) => (w.micros < min.micros ? w : min), usable[0])
  const calls = Math.floor(tightest.micros / costMicros)
  return {
    // A remainder smaller than one call is a real answer: 0 calls left.
    calls: Number.isFinite(calls) && calls >= 0 ? calls : null,
    bottleneck: tightest.window,
    costMicros,
    reason: null,
  }
}

/**
 * Build the remaining-allowance list an estimate can bound against.
 *
 * The monthly window contributes its own remaining balance; the two rolling
 * windows contribute `limit - used`. A window with no limit cannot bound
 * anything and is skipped rather than treated as infinite or as zero.
 *
 * @param {UsageWindowSnapshot | null} snapshot - a derived usage snapshot.
 * @returns {Array<{ window: string, micros: number }>} the candidates.
 */
export function remainingWindows(snapshot) {
  const out = []
  if (snapshot === null || snapshot === undefined) return out
  const month = snapshot.month
  if (month && typeof month.remainingMicros === 'number') out.push({ window: 'month', micros: month.remainingMicros })
  for (const [key, name] of [['window5h', 'h5'], ['window7d', 'd7']]) {
    const win = snapshot[key]
    if (!win) continue
    if (typeof win.limitMicros !== 'number' || win.limitMicros <= 0) continue
    const used = typeof win.usedMicros === 'number' ? win.usedMicros : 0
    out.push({ window: name, micros: Math.max(0, win.limitMicros - used) })
  }
  return out
}

/**
 * Which model to measure: the public name of one the account may call.
 *
 * @param {Map<string, PublicModel>} catalog - normalized public catalog.
 * @param {Map<string, AccountModelFacts>} callable - ids the account may call.
 * @param {string | null} preferred - an explicit model id, if the UI named one.
 * @returns {PublicModel | null} the model, or null when nothing measurable matches.
 */
export function selectModel(catalog, callable, preferred) {
  if (typeof preferred === 'string' && preferred !== '' && callable.has(preferred)) {
    const named = catalog.get(preferred)
    if (named !== undefined) return named
  }
  // Otherwise the cheapest callable model with a published price: it is the one
  // whose estimate is least likely to be dominated by a single expensive turn.
  /** @type {PublicModel | null} */
  let best = null
  let bestCost = Infinity
  // Both a Map (with modality facts) and a plain Set of ids are accepted here: the
  // estimate only needs to know which models are reachable.
  for (const code of callable.keys()) {
    const model = catalog.get(code)
    if (model === undefined) continue
    const cost = profileCostMicros(model, PROFILES[DEFAULT_PROFILE])
    if (cost === null) continue
    if (cost < bestCost) { best = model; bestCost = cost }
  }
  return best
}

/**
 * How one model is billed on this account.
 *
 * `walletOnly` always wins. Otherwise: the GPT trio on go/lite is hard-coded
 * wallet-billed (public data cannot separate GPT from FlashX; see the inline
 * note). The plan allowance table (`/api/public/plans`) is positive evidence
 * only: inclusion in the current plan reads 'subscription'. The catalogue's
 * non-empty `planCodes` then decides by inclusion; an empty list on a published
 * chat model (the public site lists 12, FlashX included) reads as
 * subscription-included. A missing plan code reads 'unknown' (except walletOnly).
 *
 * @param {{ code?: string, walletOnly?: boolean, planCodes?: readonly string[] } | null} model - a normalized catalog model.
 * @param {string | null | undefined} [planCode] - current plan code (`snapshot.planCode`).
 * @param {Map<string, Set<string>> | null} [allowances] - plan code -> included model codes from {@link readPlanAllowances}; absent or empty falls back to `planCodes`.
 * @returns {'subscription' | 'wallet' | 'unknown'} how this account pays for the model, or unknown when undeclared.
 */
export function modelBilling(model, planCode, allowances) {
  if (model && model.walletOnly === true) return 'wallet'
  if (typeof planCode !== 'string' || planCode === '') return 'unknown'
  const code = model && typeof model.code === 'string' ? model.code : ''
  // 口径A + 例外（用户选定方案2）：以官网公开列表为准，公开的 chat 模型默认订阅内；
  // 额度表只作正向证据（当前套餐含 → subscription），不再用「别套餐有」判 wallet。
  // 例外：这三款 GPT 在 go/lite 下走账户余额（用户实测计费），而上游数据把它们也列进
  // go（与走订阅的 FlashX 等模型完全同构），无法用字段区分，故按 code 硬编码。
  // 实测 Luna 与其余 chat 模型一样在订阅内，不在名单里——名单宁窄勿宽：误标走余额
  // 会让人以为在用余额，比漏标更误导。风险：上游改 code 或新增走余额的 GPT 时需手动补；
  // 真实目录抽查测试会先红，届时更新即可。
  const walletGated = new Set(['gpt-6.1-terra', 'gpt-6.2-astra', 'gpt-6.2-sol'])
  if (walletGated.has(code) && (planCode === 'go' || planCode === 'lite')) return 'wallet'
  if (allowances instanceof Map && allowances.size > 0 && code !== '') {
    if (allowances.get(planCode)?.has(code)) return 'subscription'
  }
  const codes = model && Array.isArray(model.planCodes) ? model.planCodes : []
  if (codes.length > 0) return codes.includes(planCode) ? 'subscription' : 'wallet'
  // Empty catalogue list: a coded published chat model with no wallet mark rides
  // the subscription (口径A). Without a code there is no model to judge: unknown.
  return code !== '' ? 'subscription' : 'unknown'
}

/**
 * Which callable models a DSH model picker could actually offer.
 *
 * `/v1/models` reports everything the key may call, including video and image
 * generators. DSH's LLM seam declares no output modalities at all and its
 * production adapters emit text only, so a generator can never be routed as a
 * chat model. Counting them would make the account look far richer than what it
 * can actually select, so they are excluded here rather than shown and ignored.
 *
 * @param {Map<string, PublicModel>} catalog - normalized public catalog.
 * @param {Map<string, AccountModelFacts>} callable - ids the account may call, with modality facts.
 * @param {string | null} [planCode] - current plan code, for each row's `billing`; omitted reads unknown unless wallet-only.
 * @param {Map<string, Set<string>> | null} [allowances] - plan allowance table from {@link readPlanAllowances}, forwarded to {@link modelBilling}.
 * @returns {Array<PublicModel & { billing: 'subscription' | 'wallet' | 'unknown' }>} chat models the account may call, sorted by name.
 */
export function callableChatModels(catalog, callable, planCode, allowances) {
  if (catalog === null || callable === null) return []
  /** @type {Array<PublicModel & { billing: 'subscription' | 'wallet' | 'unknown' }>} */
  const rows = []
  for (const [code, facts] of callable) {
    const model = catalog.get(code)
    // A model missing from the public catalog has no known kind, so it cannot be
    // proven to be a chat model; leaving it out is the honest reading.
    if (model === undefined || model.kind !== 'chat') continue
    // The two sources answer different halves of the same card, so they are
    // merged rather than one replacing the other: the account descriptor knows
    // this key's modalities and the reasoning ladder (the only source of efforts
    // for a model the catalogue lists without them), the public catalogue knows
    // the price and the published limits. A descriptor field that is absent
    // leaves the catalogue's value in place — an empty descriptor must not erase
    // a real limit.
    rows.push({
      ...model,
      billing: modelBilling(model, planCode, allowances),
      vision: facts && typeof facts.vision === 'boolean' ? facts.vision : model.vision === true,
      ...(facts?.efforts === undefined || facts.efforts.length === 0
        ? {}
        : { reasoningEfforts: [...new Set([...model.reasoningEfforts, ...facts.efforts])] }),
      ...(typeof facts?.contextWindow !== 'number' ? {} : { contextWindow: facts.contextWindow }),
      ...(typeof facts?.maxOutput !== 'number' ? {} : { maxOutput: facts.maxOutput }),
    })
  }
  return rows.sort((left, right) => left.name.localeCompare(right.name))
}

/**
 * Every callable chat model with its configuration state.
 *
 * The previous view answered "what is missing", which the reader then had to
 * complement with the declared list from somewhere else. This answers the
 * question actually being asked - which of my models are wired in - by listing
 * all of them with a state, so the two halves are never read separately.
 *
 * States:
 *   - `declared`  in the provider route and callable: ready to select;
 *   - `missing`   callable but absent from the route: usable once added;
 *   - `extra`      declared but the account cannot call it: the picker offers a
 *                  model that will fail, which is worth surfacing separately.
 *
 * Every row's name, context window, effort ladder and image support come from the
 * published catalogue or the account descriptor, never from what the local route
 * happens to hold. That matters for a row the route declares but this key cannot
 * reach: its capacities are still worth showing, and taking them from the local
 * configuration would just echo whatever stale values were written there.
 *
 * @param {Array<PublicModel>} callableChat - from {@link callableChatModels}.
 * @param {readonly string[]} declared - ids the provider route lists.
 * @param {Map<string, PublicModel> | null} [catalog] - the normalized public catalogue, used to describe a declared id this key cannot call.
 * @param {string | null} [planCode] - current plan code, for the `extra` rows' `billing` (rows that already carry a verdict keep it).
 * @param {Map<string, Set<string>> | null} [allowances] - plan allowance table from {@link readPlanAllowances}, forwarded to {@link modelBilling}.
 * @returns {Array<{ code: string, name: string, state: string, contextWindow: number | null, maxOutput: number | null, efforts: string[], vision: boolean, price: PublicPrice | null, billing: 'subscription' | 'wallet' | 'unknown' }>} every model, sorted by name.
 */
export function describeChatModels(callableChat, declared, catalog, planCode, allowances) {
  const rows = []
  const known = new Set((Array.isArray(declared) ? declared : []).filter(id => typeof id === 'string'))
  const seen = new Set()
  const entry = (model, state) => ({
    code: model.code,
    name: model.name,
    state,
    contextWindow: model.contextWindow ?? null,
    maxOutput: model.maxOutput ?? null,
    efforts: Array.isArray(model.reasoningEfforts) ? model.reasoningEfforts : [],
    // Whether this key may send images on this model; false is a real answer.
    vision: model.vision === true,
    // Prices the account is actually billed at, per million tokens, already
    // normalized to micro-dollars. They are shown rather than only used for the
    // calls-left estimate: the same figure answers "is this model expensive?",
    // which the estimate alone does not.
    price: model.price ?? null,
    // A caller-built row may already carry the billing verdict from
    // callableChatModels; otherwise it is derived here by the same rule.
    billing: model.billing === 'wallet' || model.billing === 'subscription' || model.billing === 'unknown' ? model.billing : modelBilling(model, planCode, allowances), 
  })
  for (const model of Array.isArray(callableChat) ? callableChat : []) {
    seen.add(model.code)
    rows.push(entry(model, known.has(model.code) ? 'declared' : 'missing'))
  }
  // A declared id the account cannot reach still has a published description when
  // the catalogue lists it, so the row shows the official capacities instead of
  // blanks; an id neither source describes keeps the empty row, which reads as
  // "nothing is known about this one" rather than as a claim.
  for (const id of known) {
    if (seen.has(id)) continue
    const described = catalog !== null && catalog !== undefined ? catalog.get(id) : undefined
    rows.push({
      code: id,
      name: described === undefined ? id : described.name,
      state: 'extra',
      contextWindow: described === undefined ? null : described.contextWindow ?? null,
      maxOutput: described === undefined ? null : described.maxOutput ?? null,
      efforts: described === undefined || !Array.isArray(described.reasoningEfforts) ? [] : described.reasoningEfforts,
      vision: described === undefined ? false : described.vision === true,
      price: described === undefined ? null : described.price ?? null,
      billing: described === undefined ? 'unknown' : modelBilling(described, planCode, allowances),
    })
  }
  // Declared models first, then those to add, then the ones that will fail.
  /** @type {Record<string, number>} */
  const rank = { declared: 0, missing: 1, extra: 2 }
  return rows.sort((left, right) => ((rank[left.state] ?? 9) - (rank[right.state] ?? 9)) || left.name.localeCompare(right.name))
}