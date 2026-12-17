/**
 * Host half of the OpenKodo usage panel: one authenticated read-only Fetch route
 * that answers the current usage snapshot, and a second one that stores or
 * clears the API key.
 *
 * Why a Fetch route rather than a Remote method: the page needs one plain JSON
 * document on a timer, no streaming and no Typert endpoint generation, and
 * `ctx.connection.fetch.register` gives it DSH's own admission chain for free —
 * Host/Origin fence, credential verification, and owner-principal-only access.
 * The key never reaches the browser: the Host calls OpenKodo, and the browser
 * only ever sees the derived snapshot.
 *
 * The plugin declares no `Config` schema on purpose, so it needs no Schemastery
 * dependency and works from a linked workspace directory with no install step.
 * Cordis hands the row's raw `config` object straight to `apply` when no schema
 * is declared, and every field is defaulted in {@link resolveSettings}.
 *
 * Boundary note, repeated where it matters: OpenKodo's API-key endpoint
 * `/api/plugin/usage` does not report per-model monthly spend (`model_spend`) or
 * per-model monthly caps (`model_limits`). Those exist only on the console's
 * session endpoint `/api/user/usage?days=30`, which rejects an API key with 401.
 * The parser accepts both fields if OpenKodo ever adds them; until then the
 * panel says so instead of guessing.
 *
 * @module dsh-openkodo
 */

import { join } from 'node:path'

import {
  accountRefForId, createAccountStore, isLegacyAccount, isOwnedAccount, MAX_ACCOUNTS, newAccountId, normalizeAccountName,
} from './src/accounts.js'
import { createCredentialResolver, DEFAULT_KEY_REF, dshHome, normalizeKey } from './src/credentials.js'
import { callableChatModels, DEFAULT_PROFILE, describeChatModels, estimateCalls, PROFILES, remainingWindows, selectModel } from './src/catalog.js'
import { createCatalogReader, createUsageReader, DEFAULT_ENDPOINT } from './src/fetcher.js'
import {
  appendSample, deriveTrend, readHistory, sampleOf, shouldRecord, writeHistory,
} from './src/history.js'
import { redact } from './src/protocol.js'
import { buildProviderConfig, deriveBaseURL, sameProviderConfig, SYNC_PROVIDER, SYNC_ROW_ID, SYNC_ROW_MODULE } from './src/sync.js'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'openkodo-usage'

/** Routes this plugin claims under the shared `/api` channel. */
const SUMMARY_PATH = '/api/openkodo-usage/summary'
const CREDENTIAL_PATH = '/api/openkodo-usage/credential'
const SYNC_PATH = '/api/openkodo-usage/sync'
const ACCOUNTS_PATH = '/api/openkodo-usage/accounts'

/**
 * Where this plugin keeps its own data, following the `$DSH_HOME/<plugin>/`
 * convention the other plugins on this machine use.
 */
const HISTORY_FILE = 'state.json'

/**
 * Per-account usage history file: the legacy account keeps `state.json`, added
 * accounts get a sibling named by their generated id. Trends therefore never
 * mix balances from different accounts.
 * @param {{ id: string }} account - active account row.
 * @returns {string} the history file path for this account.
 */
function historyFileFor(account) {
  return join(dshHome(), 'openkodo-usage', isLegacyAccount(account) ? HISTORY_FILE : `state-${account.id}.json`)
}

/** Local midnight, for "spent today". */
function startOfLocalDay(ms) {
  const date = new Date(ms)
  date.setHours(0, 0, 0, 0)
  return date.getTime()
}

/**
 * A usable endpoint URL, or null. Only https:, plus http: to a loopback host
 * (127.0.0.1 / localhost) for local debugging; anything else falls back.
 * @param {unknown} value - raw candidate.
 * @returns {string | null} the trimmed URL when usable.
 */
function validEndpoint(value) {
  if (typeof value !== 'string' || value.trim() === '') return null
  const candidate = value.trim()
  let url
  try {
    url = new URL(candidate)
  } catch {
    return null
  }
  if (url.protocol === 'https:') return candidate
  if (url.protocol === 'http:' && (url.hostname === '127.0.0.1' || url.hostname === 'localhost')) return candidate
  return null
}

/** An env-var style credential reference name, or null. */
function validKeyRef(value) {
  if (typeof value !== 'string' || value.trim() === '') return null
  const candidate = value.trim()
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(candidate) ? candidate : null
}

/** Clamp a number into a range, falling back when it is not finite. */
function numberOr(value, fallback, min, max) {
  const parsed = typeof value === 'string' && value.trim() !== '' ? Number(value) : value
  if (typeof parsed !== 'number' || !Number.isFinite(parsed)) return fallback
  return Math.min(max, Math.max(min, parsed))
}

/**
 * Read the row's raw config with every field defaulted and bounded.
 * @param {unknown} config - the row's config as cordis passes it.
 * @returns {Record<string, any>} effective settings.
 */
export function resolveSettings(config) {
  /** @type {Record<string, any>} */
  const raw = typeof config === 'object' && config !== null ? /** @type {Record<string, any>} */ (config) : {}
  const placement = raw.placement === 'sidebar' || raw.placement === 'both' ? raw.placement : 'dock'
  const warnAt = numberOr(raw.warnAt, 70, 1, 99)
  const dangerAt = numberOr(raw.dangerAt, 90, 2, 100)
  return {
    apiKey: typeof raw.apiKey === 'string' ? raw.apiKey : '',
    apiKeyRecord: typeof raw.apiKeyRecord === 'string' ? raw.apiKeyRecord : '',
    apiKeyEnv: validKeyRef(raw.apiKeyEnv) ?? DEFAULT_KEY_REF,
    endpoint: validEndpoint(raw.endpoint) ?? DEFAULT_ENDPOINT,
    pollSeconds: numberOr(raw.pollSeconds, 60, 15, 3600),
    timeoutMs: numberOr(raw.timeoutMs, 8000, 1000, 60000),
    placement,
    showSidebarButton: raw.showSidebarButton === true || placement === 'sidebar' || placement === 'both',
    // A warn threshold above the danger one would make the middle tone unreachable.
    warnAt: Math.min(warnAt, dangerAt - 1),
    dangerAt,
    usedModelsOnly: raw.usedModelsOnly !== false,
  }
}

/**
 * Answer JSON with the headers a credentials-bearing route needs.
 * @param {unknown} body - JSON-serializable body.
 * @param {number} [status] - HTTP status.
 * @returns {Response} the response.
 */
function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      // The snapshot is per-user account data: no shared or browser cache may keep it.
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    },
  })
}

/**
 * Mount the Host half.
 * @param {{ get: (service: string) => any, inject: (services: string[], fn: (scope: any) => void) => void, logger?: { warn?: (...args: any[]) => void } }} ctx - cordis context (same structured shape credentials.js expects for ctx.get).
 * @param {unknown} config - the row's config.
 */
export function apply(ctx, config) {
  // Settings are read per request so a config edit takes effect without reload.
  const currentConfig = () => resolveSettings(config)
  const credentials = createCredentialResolver({ currentConfig, ctx })
  const accountStore = createAccountStore({
    path: () => join(dshHome(), 'openkodo-usage', 'accounts.json'),
    legacyRef: () => currentConfig().apiKeyEnv,
  })
  /** The first account in priority order is the current/default account. Always at least the legacy row. */
  const activeAccount = async () => (await accountStore.list())[0]
  /** Resolve the active account's key: legacy keeps the old config chain, added rows resolve only their own ref. */
  const resolveActiveKey = async () => {
    const active = await activeAccount()
    return isLegacyAccount(active) ? credentials.resolve() : credentials.resolveRef(active.ref)
  }
  const describeAccounts = async () => {
    const accounts = await accountStore.list()
    const rows = []
    for (let i = 0; i < accounts.length; i++) {
      const account = accounts[i]
      let info = { configured: false, source: null }
      try {
        info = isLegacyAccount(account) ? await credentials.describe() : await credentials.describeRef(account.ref)
      } catch { /* a broken store reports unconfigured, never breaks the summary */ }
      rows.push({
        id: account.id, name: account.name, ref: account.ref,
        legacy: isLegacyAccount(account), current: i === 0,
        configured: info.configured === true, source: info.source ?? null,
      })
    }
    return rows
  }
  // Recreated when the active account changes so a result still in flight for
  // the previous account can never be published as the new account's snapshot.
  const newUsageReader = () => createUsageReader({ currentConfig, resolveKey: resolveActiveKey })
  let reader = newUsageReader()
  const catalog = createCatalogReader({
    currentConfig,
    resolveKey: resolveActiveKey,
  })

  /** One pending history write at a time, so a burst of reads serializes into one file write. */
  let writing = null
  const loadHistory = async (account) => readHistory(historyFileFor(account))
  /** Record one observation in the active account's own history file. */
  const record = async (body, at, account) => {
    if (writing !== null) await writing.catch(() => {})
    const next = sampleOf(body, at)
    const list = await loadHistory(account)
    if (!shouldRecord(list, next)) return list
    const nextList = appendSample(list, next)
    // A failed write keeps the in-memory ring: history is a convenience, and it
    // must never turn a successful usage read into a failure.
    const pending = writeHistory(historyFileFor(account), nextList)
    writing = pending
    try {
      await pending
    } finally {
      if (writing === pending) writing = null
    }
    return nextList
  }

  /**
   * The model ids an OpenKodo route currently declares, as the running host sees
   * them.
   *
   * The LLM seam exposes no "models on this route" read, and `describe()` returns
   * a schema-projected form that does not include the models array. The declared
   * list is therefore obtained from the picker itself: the models the route offers
   * are exactly the ones the UI can select, so `listModels` on the provider is the
   * closest public read. When the seam cannot answer, the comparison says so
   * rather than claiming everything is missing.
   */
  const declaredModels = async () => {
    const llm = ctx.get('llm')
    if (llm === undefined || llm === null || typeof llm.listModels !== 'function') return null
    try {
      const models = await llm.listModels('openkodo')
      if (!Array.isArray(models)) return null
      return models.map(entry => entry && entry.id).filter(id => typeof id === 'string')
    } catch {
      // A provider that is registered but dormant answers nothing useful here.
      return null
    }
  }

  /** Whether the managed provider row is already in the profile. */
  const ownsRoute = () => {
    const editor = ctx.get('configEditor')
    if (editor === undefined || editor === null) return false
    try {
      return editor.configuration().some(entry => entry.entry.options.id === SYNC_ROW_ID)
    } catch {
      return false
    }
  }

  /**
   * Which chat models this key can call, and which of them the OpenKodo model
   * route has not been told about.
   *
   * DSH cannot route a generator: the LLM seam declares no output modalities and
   * production adapters emit text only. So the comparison deliberately counts
   * chat models alone — a list that included video and image models would say
   * "ten of forty" about a picker that can only ever hold chat models.
   *
   * The declared list is read from the live provider directory rather than from
   * the profile file: `LlmProviderInfo` carries no models, so the honest answer is
   * "how many chat models exist" plus the ids we can prove are unlisted.
   *
   * @param {{ catalog: Map<string, any> | null, callable: Map<string, any> | null, planAllowances?: Map<string, Set<string>> | null, failure: any, fetchedAt: number | null, stale: boolean }} catalogState - catalogue read state.
   */
  const modelParity = async (catalogState) => {
    if (catalogState.catalog === null || catalogState.callable === null) {
      return { chat: null, missing: [], declared: null, reason: catalogState.failure === null ? 'catalog-pending' : 'catalog-failed' }
    }
    const planCode = reader.state().snapshot?.planCode ?? null
    const chat = callableChatModels(catalogState.catalog, catalogState.callable, planCode, catalogState.planAllowances)
    const declared = await declaredModels()
    // No registered route reports no models. Before the first write there is no
    // route at all, and "nothing is configured yet" is the accurate reading — every
    // row is then a model the sync can add. Treating that as "unknown" would leave
    // the panel with no button on exactly the run that needs one.
    const list = declared === null ? [] : declared
    if (declared === null && !ownsRoute()) {
      return {
        chat: chat.length,
        declared: 0,
        rows: chat.map(model => ({
          code: model.code, name: model.name, state: 'missing',
          contextWindow: model.contextWindow, maxOutput: model.maxOutput,
          efforts: model.reasoningEfforts || [],
          vision: model.vision === true,
          billing: model.billing ?? 'unknown',
          price: model.price ?? null,
        })),
        canWrite: ctx.get('configEditor') != null,
        reason: null,
        fetchedAt: catalogState.fetchedAt,
        stale: catalogState.stale === true,
      }
    }
    if (declared === null) {
      // The route exists but will not report its models: the per-model state is
      // genuinely unknown, and claiming "all missing" would misdescribe it.
      return {
        chat: chat.length,
        declared: null,
        rows: chat.map(model => ({
          code: model.code, name: model.name, state: 'unknown',
          contextWindow: model.contextWindow, maxOutput: model.maxOutput,
          efforts: model.reasoningEfforts || [],
          vision: model.vision === true,
          billing: model.billing ?? 'unknown',
          price: model.price ?? null,
        })),
        canWrite: ctx.get('configEditor') != null,
        reason: 'no-declared-list',
        fetchedAt: catalogState.fetchedAt,
        stale: catalogState.stale === true,
      }
    }
    const rows = describeChatModels(chat, list, catalogState.catalog, planCode, catalogState.planAllowances)
    return {
      chat: chat.length,
      declared: rows.filter(row => row.state === 'declared').length,
      // The whole list, not just the gaps: the reader wants to see what is already
      // wired in as much as what is not.
      rows,
      // Whether this plugin owns a writable route, so the panel can offer the sync
      // button only where the write is actually available.
      canWrite: ctx.get('configEditor') != null,
      reason: null,
      // How old the catalogue behind these rows is. The panel says so when a
      // failed read left it on the previous answer, so a stale capacity list is
      // never presented as the current one.
      fetchedAt: catalogState.fetchedAt,
      stale: catalogState.stale === true,
    }
  }

  /**
   * The "how many calls are left" answer, or why there is none.
   *
   * Read from the catalog, bounded by the usage snapshot: the catalog knows what a
   * call costs and which models this key may call, the snapshot knows how much
   * allowance is left. Either half missing means no number rather than a guess.
   */
  /**
   * @param {any} snapshot
   * @param {{ catalog: Map<string, any> | null, callable: Map<string, any> | null, failure: any }} catalogState
   * @param {string | null} requestedModel
   * @param {string | null} requestedProfile
   */
  const estimate = (snapshot, catalogState, requestedModel, requestedProfile) => {
    const profileKey = typeof requestedProfile === 'string' && Object.prototype.hasOwnProperty.call(PROFILES, requestedProfile)
      ? requestedProfile
      : DEFAULT_PROFILE
    const empty = (reason) => ({ calls: null, bottleneck: null, reason, model: null, costMicros: null, profile: profileKey })
    if (snapshot === null || snapshot === undefined) return empty('no-usage')
    if (catalogState.catalog === null) return empty(catalogState.failure === null ? 'catalog-pending' : 'catalog-failed')
    if (catalogState.callable === null) return empty('no-account')
    const model = selectModel(catalogState.catalog, catalogState.callable, requestedModel)
    if (model === null) return empty('no-model')
    const result = estimateCalls({
      model,
      remaining: remainingWindows(snapshot),
      profile: PROFILES[profileKey],
    })
    return {
      calls: result.calls,
      bottleneck: result.bottleneck,
      reason: result.reason,
      model: { code: model.code, name: model.name, contextWindow: model.contextWindow, maxOutput: model.maxOutput },
      costMicros: result.costMicros,
      profile: profileKey,
    }
  }
  /** The latest settings the browser was told about, reported back on every answer. */
  /**
   * @param {{ failure: any, keySource: string | null, snapshot: any, fetchedAt: number | null, intervalMs: number | null, stale: boolean, nextAttemptAt: number | null, consecutiveFailures: number }} state
   */
  const describe = (state) => {
    const live = currentConfig()
    return {
      configured: state.failure?.kind !== 'missing-key' && (state.keySource !== null || state.snapshot !== null),
      keySource: state.keySource,
      snapshot: state.snapshot,
      fetchedAt: state.fetchedAt,
      intervalMs: state.intervalMs ?? Math.round(live.pollSeconds * 1000),
      stale: state.stale,
      failure: state.failure,
      nextAttemptAt: state.nextAttemptAt,
      consecutiveFailures: state.consecutiveFailures,
      settings: {
        placement: live.placement,
        showSidebarButton: live.showSidebarButton,
        pollSeconds: live.pollSeconds,
        thresholds: { warnAt: live.warnAt, dangerAt: live.dangerAt },
        usedModelsOnly: live.usedModelsOnly,
        keyRef: live.apiKeyEnv,
      },
    }
  }

  /**
   * Write the managed provider row, or report why it cannot be written.
   *
   * `created`, `updated` and `removed` mean the
   * profile patch changed and the model picker will follow; `unchanged` means the
   * stored row already matches and no write happened. Failure carries a reason
   * instead of throwing, because the panel needs to show it.
   *
   * The write goes through the config editor rather than the profile file: the
   * editor validates the candidate, serializes against other profile changes, and
   * restores the prior document when the row fails to start.
   */
  /**
   * @param {Array<any>} models
   * @param {string} apiKeyEnv
   * @param {string} baseURL
   */
  const writeSyncRow = async (models, apiKeyEnv, baseURL) => {
    const editor = ctx.get('configEditor')
    if (editor === undefined || editor === null) return { ok: false, reason: 'no-editor' }
    const row = buildProviderConfig({ models, apiKeyEnv, baseURL })
    // One row per provider: find the existing one to decide insert versus edit.
    const existing = editor.configuration().find(entry => entry.entry.options.id === SYNC_ROW_ID)
    // An empty selection is a real request — "use none of these" — and the honest
    // way to honour it is to remove the route rather than write one with no models,
    // which would leave an entry in the picker that can offer nothing.
    if (row.models.length === 0) {
      if (existing === undefined) return { ok: true, outcome: 'unchanged' }
      try {
        await editor.remove(existing.entry)
        return { ok: true, outcome: 'removed' }
      } catch (error) {
        return { ok: false, reason: 'write-failed', message: redact(error?.message ?? error) }
      }
    }
    try {
      if (existing === undefined) {
        await editor.insert({ id: SYNC_ROW_ID, name: SYNC_ROW_MODULE, config: row })
        return { ok: true, outcome: 'created' }
      }
      // The editor hands back the composed layers; the profile's own override is
      // what a write must preserve around.
      const current = Object.assign({ provider: SYNC_PROVIDER }, existing.override)
      if (sameProviderConfig(current, row)) return { ok: true, outcome: 'unchanged' }
      await editor.editRow(existing.entry, () => row)
      return { ok: true, outcome: 'updated' }
    } catch (error) {
      return { ok: false, reason: 'write-failed', message: redact(error?.message ?? error) }
    }
  }

  /**
   * Point the managed openkodo provider row at another account's credential
   * reference. Only a row this plugin wrote (an override carrying the models
   * array) is touched; an absent route or a missing editor is not an error.
   * Model requests through DSH's provider read the reference at call time, so
   * this is what makes the selected account drive real model traffic.
   * @param {string} apiKeyEnv - credential reference of the active account.
   * @returns {Promise<{ ok: boolean, updated: boolean, reason?: string, message?: string }>} route update result.
   */
  const retargetManagedRoute = async (apiKeyEnv) => {
    const editor = ctx.get('configEditor')
    if (editor === undefined || editor === null) return { ok: true, updated: false, reason: 'no-editor' }
    let existing
    try {
      existing = editor.configuration().find(entry => entry.entry.options.id === SYNC_ROW_ID)
    } catch (error) {
      return { ok: false, updated: false, reason: 'write-failed', message: redact(error?.message ?? error) }
    }
    if (existing === undefined) return { ok: true, updated: false, reason: 'no-route' }
    const override = existing.override && typeof existing.override === 'object' ? existing.override : {}
    if (!Array.isArray(override.models)) return { ok: true, updated: false, reason: 'not-managed' }
    const current = Object.assign({ provider: SYNC_PROVIDER }, override)
    const next = { ...current, apiKeyEnv }
    if (sameProviderConfig(current, next)) return { ok: true, updated: false, reason: 'unchanged' }
    try {
      await editor.editRow(existing.entry, () => next)
      return { ok: true, updated: true }
    } catch (error) {
      return { ok: false, updated: false, reason: 'write-failed', message: redact(error?.message ?? error) }
    }
  }

  ctx.inject(['connection'], (scope) => {
    scope.effect(() => scope.connection.fetch.register({
      path: SUMMARY_PATH,
      methods: ['GET'],
      requestBody: 'buffered',
      fetch: async (request) => {
        // Two independent refresh triggers:
        //   `?force=1`  re-reads the usage snapshot now;
        //   `?models=1` re-reads the model catalogue now.
        // They are deliberately separate. The usage numbers are what a reader
        // watches, so they refresh on demand and on every poll; the catalogue
        // uses its own TTL and retries, unless explicitly refreshed.
        const url = new URL(request.url)
        const forced = url.searchParams.get('force') === '1'
        const modelsForced = url.searchParams.get('models') === '1'
        const requestedModel = url.searchParams.get('model')
        const requestedProfile = url.searchParams.get('profile')
        try {
          const active = await activeAccount()
          const state = await reader.read({ force: forced })
          const body = describe(state)
          // The catalog is read after the snapshot and its failure never reaches the
          // caller: a broken price list must not make the quota numbers look broken.
          const catalogState = await catalog.read({ force: modelsForced })
          body.estimate = estimate(state.snapshot, catalogState, requestedModel, requestedProfile)
          // Only a real snapshot is worth remembering.
          if (state.snapshot !== null && state.failure === null) {
            const history = await record(body, Date.now(), active)
            body.trend = deriveTrend(history, Date.now(), { startOfDay: startOfLocalDay })
            body.historySeed = history.length === 1 ? { at: history[0].at, balance: history[0].balance } : null
          } else {
            const history = await loadHistory(active)
            body.trend = deriveTrend(history, Date.now(), { startOfDay: startOfLocalDay })
            body.historySeed = history.length === 1 ? { at: history[0].at, balance: history[0].balance } : null
          }
          body.models = await modelParity(catalogState)
          body.catalog = {
            models: catalogState.catalog === null ? 0 : catalogState.catalog.size,
            callable: catalogState.callable === null ? null : catalogState.callable.size,
            fetchedAt: catalogState.fetchedAt,
            stale: catalogState.stale,
            failure: catalogState.failure,
          }
          body.accounts = await describeAccounts()
          body.accountsLimit = MAX_ACCOUNTS
          return json(body)
        } catch (error) {
          // A handler failure must still answer the panel something it can show.
          ctx.logger?.warn?.(`openkodo-usage: summary read failed: ${redact(error?.message ?? error)}`)
          return json({ configured: false, keySource: null, snapshot: null, fetchedAt: null, intervalMs: null, stale: false, failure: { kind: 'internal', status: null, message: redact(error?.message ?? error), retryable: true }, nextAttemptAt: null, consecutiveFailures: 0, settings: describe(reader.state()).settings, estimate: { calls: null, bottleneck: null, reason: 'internal', model: null, costMicros: null, profile: 'coding' }, catalog: { models: 0, callable: null, fetchedAt: null, stale: false, failure: null }, trend: null, historySeed: null, models: { chat: null, declared: null, rows: [], missing: [], reason: 'internal' }, accounts: [], accountsLimit: MAX_ACCOUNTS }, 200)
        }
      },
    }), `openkodo-usage: ${SUMMARY_PATH}`)

    scope.effect(() => scope.connection.fetch.register({
      path: SYNC_PATH,
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: async (request) => {
        // A route is only writable when its credential exists: writing one whose key
        // is missing puts a route in the picker that 401s on the first request.
        const active = await activeAccount()
        const credential = await resolveActiveKey().catch(() => null)
        if (credential === null) return json({ ok: false, reason: 'no-key' }, 409)
        // The panel sends the ids the user ticked. An ABSENT list means "every callable
        // model" (a first-time sync that just wants the route to exist); an EMPTY list is
        // a real answer — the user unticked everything — and must not be read as "all".
        let body
        try {
          body = await request.json()
        } catch {
          return json({ ok: false, reason: 'invalid-body' }, 400)
        }
        if (body === null || typeof body !== 'object' || Array.isArray(body)) {
          return json({ ok: false, reason: 'invalid-body' }, 400)
        }
        let chosen = null
        if (Object.hasOwn(body, 'models')) {
          if (!Array.isArray(body.models) || !body.models.every(id => typeof id === 'string' && id.trim() !== '')) {
            return json({ ok: false, reason: 'invalid-body' }, 400)
          }
          chosen = body.models
        }
        // Only an explicit empty selection may remove the route. It needs no
        // catalogue lookup, unlike a request that adds or updates models.
        if (chosen?.length === 0) {
          const live = currentConfig()
          const result = await writeSyncRow([], active.ref, deriveBaseURL(live.endpoint))
          return json({ ...result, provider: SYNC_PROVIDER, row: SYNC_ROW_ID, models: 0 }, result.ok ? 200 : 409)
        }
        // A failed refresh may return retained data for display, but that data
        // is not authoritative enough to write the provider route.
        const catalogState = await catalog.read({ force: true })
        if (catalogState.stale || catalogState.failure !== null || catalogState.catalog === null || catalogState.callable === null) {
          return json({ ok: false, reason: 'catalog-unavailable' }, 503)
        }
        const chat = callableChatModels(catalogState.catalog, catalogState.callable, reader.state().snapshot?.planCode ?? null, catalogState.planAllowances)
        const wanted = chosen === null
          ? chat
          : chat.filter(model => chosen.includes(model.code))
        if (wanted.length === 0 || (chosen !== null && wanted.length !== new Set(chosen).size)) {
          return json({ ok: false, reason: 'no-models' }, 409)
        }
        const live = currentConfig()
        const result = await writeSyncRow(wanted.map(model => ({
          code: model.code,
          name: model.name,
          contextWindow: model.contextWindow,
          maxOutput: model.maxOutput,
          efforts: model.reasoningEfforts,
          vision: model.vision,
        })), active.ref, deriveBaseURL(live.endpoint))
        return json({ ...result, provider: SYNC_PROVIDER, row: SYNC_ROW_ID, models: wanted.length }, result.ok ? 200 : 409)
      },
    }), `openkodo-usage: ${SYNC_PATH}`)

    scope.effect(() => scope.connection.fetch.register({
      path: CREDENTIAL_PATH,
      methods: ['POST', 'DELETE'],
      requestBody: 'buffered',
      fetch: async (request) => {
        const store = ctx.get('credentials')
        const active = await activeAccount()
        if (request.method === 'DELETE') {
          if (store === undefined || store === null) return json({ ok: false, reason: 'no-store' }, 409)
          try {
            await store.unset(active.ref)
            return json({ ok: true, configured: false })
          } catch (error) {
            return json({ ok: false, reason: redact(error?.message ?? error) }, 500)
          }
        }
        let body
        try {
          body = await request.json()
        } catch {
          return json({ ok: false, reason: 'invalid-body' }, 400)
        }
        const key = normalizeKey(body?.key)
        if (key === null) return json({ ok: false, reason: 'invalid-key' }, 400)
        if (store === undefined || store === null) return json({ ok: false, reason: 'no-store' }, 409)
        try {
          // The credential store keeps the secret out of configuration and out of
          // the browser; the next resolution picks it up without a reload.
          await store.set(active.ref, key)
          return json({ ok: true, configured: true })
        } catch (error) {
          return json({ ok: false, reason: redact(error?.message ?? error) }, 500)
        }
      },
    }), `openkodo-usage: ${CREDENTIAL_PATH}`)

    // Account list mutations run one at a time: each reads the latest metadata,
    // updates its credential (when needed), writes the list, then reports. A
    // failed metadata write rolls the credential change back best-effort.
    let accountQueue = Promise.resolve()
    const serializeAccountChange = (fn) => {
      const run = accountQueue.then(fn, fn)
      accountQueue = run.catch(() => {})
      return run
    }

    scope.effect(() => scope.connection.fetch.register({
      path: ACCOUNTS_PATH,
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: async (request) => {
        let body
        try {
          body = await request.json()
        } catch {
          return json({ ok: false, reason: 'invalid-body' }, 400)
        }
        if (body === null || typeof body !== 'object' || Array.isArray(body) || typeof body.action !== 'string') {
          return json({ ok: false, reason: 'invalid-body' }, 400)
        }
        return serializeAccountChange(async () => {
          const store = ctx.get('credentials')
          let current
          try {
            current = await accountStore.load()
          } catch (error) {
            return json({ ok: false, reason: error?.code === 'accounts-unreadable' ? 'accounts-unreadable' : 'write-failed', message: redact(error?.message ?? error) }, 409)
          }
          const currentAccounts = current.accounts
          const previousActiveRef = currentAccounts[0].ref
          const action = body.action

          if (action === 'add') {
            const name = normalizeAccountName(body.name)
            if (name === null) return json({ ok: false, reason: 'invalid-name' }, 400)
            const key = normalizeKey(body.key)
            if (key === null) return json({ ok: false, reason: 'invalid-key' }, 400)
            if (store === undefined || store === null) return json({ ok: false, reason: 'no-store' }, 409)
            let base = currentAccounts
            if (!current.persisted) {
              // The implicit legacy row only exists because the old profile may use it.
              // Do not persist an empty, never-configured row when the first real account is added.
              const legacy = base[0]
              if (legacy && isLegacyAccount(legacy)) {
                const status = await credentials.describe().catch(() => ({ configured: false }))
                if (!status.configured) base = []
              }
            }
            if (base.length >= MAX_ACCOUNTS) return json({ ok: false, reason: 'limit' }, 409)
            let id = newAccountId()
            while (base.some(account => account.id === id || account.ref === accountRefForId(id))) id = newAccountId()
            const ref = accountRefForId(id)
            try {
              await store.set(ref, key)
            } catch (error) {
              return json({ ok: false, reason: 'credential-write-failed', message: redact(error?.message ?? error) }, 409)
            }
            const account = { id, name, ref }
            const next = base.length === 0 ? [account] : [...base, account]
            const saved = await accountStore.save(next)
            if (!saved) {
              try { await store.unset(ref) } catch { /* best-effort rollback */ }
              return json({ ok: false, reason: 'write-failed' }, 409)
            }
            const activeChanged = next[0].ref !== previousActiveRef
            if (activeChanged) reader = newUsageReader()
            const route = await retargetManagedRoute(next[0].ref)
            return json({ ok: true, activeRef: next[0].ref, activeChanged, route })
          }

          if (action === 'rename') {
            const ref = typeof body.ref === 'string' ? body.ref : ''
            const name = normalizeAccountName(body.name)
            if (name === null) return json({ ok: false, reason: 'invalid-name' }, 400)
            const index = currentAccounts.findIndex(account => account.ref === ref)
            if (index < 0) return json({ ok: false, reason: 'not-found' }, 404)
            const next = currentAccounts.map((account, i) => (i === index ? { ...account, name } : account))
            if (!(await accountStore.save(next))) return json({ ok: false, reason: 'write-failed' }, 409)
            return json({ ok: true, activeRef: next[0].ref, activeChanged: false })
          }

          if (action === 'select' || action === 'move') {
            const ref = typeof body.ref === 'string' ? body.ref : ''
            const from = currentAccounts.findIndex(account => account.ref === ref)
            if (from < 0) return json({ ok: false, reason: 'not-found' }, 404)
            let to
            if (action === 'select') to = 0
            else {
              if (!Number.isInteger(body.toIndex) || body.toIndex < 0 || body.toIndex >= currentAccounts.length) {
                return json({ ok: false, reason: 'invalid-position' }, 400)
              }
              to = body.toIndex
            }
            if (from === to) return json({ ok: true, activeRef: previousActiveRef, activeChanged: false, route: null })
            const next = [...currentAccounts]
            const [moved] = next.splice(from, 1)
            next.splice(to, 0, moved)
            if (!(await accountStore.save(next))) return json({ ok: false, reason: 'write-failed' }, 409)
            const activeChanged = next[0].ref !== previousActiveRef
            if (activeChanged) reader = newUsageReader()
            const route = await retargetManagedRoute(next[0].ref)
            return json({ ok: true, activeRef: next[0].ref, activeChanged, route })
          }

          if (action === 'remove') {
            const ref = typeof body.ref === 'string' ? body.ref : ''
            const index = currentAccounts.findIndex(account => account.ref === ref)
            if (index < 0) return json({ ok: false, reason: 'not-found' }, 404)
            if (currentAccounts.length <= 1) return json({ ok: false, reason: 'last-account' }, 409)
            const account = currentAccounts[index]
            const next = currentAccounts.filter((_, i) => i !== index)
            let previousKey = null
            if (isOwnedAccount(account) && store !== undefined && store !== null) {
              try { previousKey = await credentials.resolveRef(account.ref) } catch { previousKey = null }
              try {
                await store.unset(account.ref)
              } catch (error) {
                return json({ ok: false, reason: 'credential-delete-failed', message: redact(error?.message ?? error) }, 409)
              }
            }
            if (!(await accountStore.save(next))) {
              if (previousKey !== null && store !== undefined && store !== null) {
                try { await store.set(account.ref, previousKey.key) } catch { /* best-effort rollback */ }
              }
              return json({ ok: false, reason: 'write-failed' }, 409)
            }
            const activeChanged = next[0].ref !== previousActiveRef
            if (activeChanged) reader = newUsageReader()
            const route = await retargetManagedRoute(next[0].ref)
            return json({ ok: true, activeRef: next[0].ref, activeChanged, route })
          }

          if (action === 'replace-key') {
            const ref = typeof body.ref === 'string' ? body.ref : ''
            if (!currentAccounts.some(account => account.ref === ref)) return json({ ok: false, reason: 'not-found' }, 404)
            const key = normalizeKey(body.key)
            if (key === null) return json({ ok: false, reason: 'invalid-key' }, 400)
            if (store === undefined || store === null) return json({ ok: false, reason: 'no-store' }, 409)
            try {
              await store.set(ref, key)
            } catch (error) {
              return json({ ok: false, reason: 'credential-write-failed', message: redact(error?.message ?? error) }, 409)
            }
            return json({ ok: true, activeRef: previousActiveRef, activeChanged: false })
          }

          return json({ ok: false, reason: 'invalid-action' }, 400)
        })
      },
    }), `openkodo-usage: ${ACCOUNTS_PATH}`)
  })
}
