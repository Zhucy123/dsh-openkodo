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

import { stat } from 'node:fs/promises'
import { join } from 'node:path'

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

/**
 * Where this plugin keeps its own data, following the `$DSH_HOME/<plugin>/`
 * convention the other plugins on this machine use.
 */
const HISTORY_FILE = 'state.json'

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
  const reader = createUsageReader({
    currentConfig,
    resolveKey: () => credentials.resolve(),
  })
  const catalog = createCatalogReader({
    currentConfig,
    resolveKey: () => credentials.resolve(),
  })

  // One history file per profile, alongside the other plugins' data. The path is
  // resolved lazily so a test can point $DSH_HOME elsewhere.
  const historyPath = () => join(dshHome(), 'openkodo-usage', HISTORY_FILE)
  /** Cached samples; read once per activation, then kept in memory. */
  let samples = null
  /** The pending write, so a burst of reads serializes into one file write. */
  let writing = null

  /** Modification time of the file the cache was built from, or null when unknown. */
  let historyStamp = null

  const loadHistory = async () => {
    const path = historyPath()
    // The file can change under us: another window, a manual edit, or a reset by
    // deleting it. Re-read when its modification time moved, so the cache never
    // outlives the file it reflects.
    let stamp = null
    try {
      stamp = (await stat(path)).mtimeMs
    } catch {
      stamp = null
    }
    if (samples !== null && stamp === historyStamp) return samples
    samples = await readHistory(path)
    historyStamp = stamp
    return samples
  }

  /** Record one observation, at most one write in flight at a time. */
  const record = async (body, at) => {
    if (writing !== null) await writing.catch(() => {})
    const next = sampleOf(body, at)
    const list = await loadHistory()
    if (!shouldRecord(list, next)) return list
    samples = appendSample(list, next)
    // A failed write keeps the in-memory ring: history is a convenience, and it
    // must never turn a successful usage read into a failure.
    const pending = writeHistory(historyPath(), samples)
    writing = pending
    try {
      await pending
    } finally {
      if (writing === pending) writing = null
    }
    try {
      historyStamp = (await stat(historyPath())).mtimeMs
    } catch {
      historyStamp = null
    }
    return samples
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
        canWrite: ctx.get('configEditor') !== undefined,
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
        canWrite: ctx.get('configEditor') !== undefined,
        reason: 'no-declared-list',
        fetchedAt: catalogState.fetchedAt,
        stale: catalogState.stale === true,
      }
    }
    const rows = describeChatModels(chat, list, catalogState.catalog, planCode, catalogState.planAllowances)
    return {
      chat: chat.length,
      declared: list.length,
      // The whole list, not just the gaps: the reader wants to see what is already
      // wired in as much as what is not.
      rows,
      // Whether this plugin owns a writable route, so the panel can offer the sync
      // button only where the write is actually available.
      canWrite: ctx.get('configEditor') !== undefined,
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
   * Three outcomes, each distinct to the caller: `created` and `updated` mean the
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
        // changes on the order of days, so it is read only when someone asks for
        // it. A plain poll therefore sends exactly one upstream request.
        const url = new URL(request.url)
        const forced = url.searchParams.get('force') === '1'
        const modelsForced = url.searchParams.get('models') === '1'
        const requestedModel = url.searchParams.get('model')
        const requestedProfile = url.searchParams.get('profile')
        try {
          const state = await reader.read({ force: forced })
          const body = describe(state)
          // The catalog is read after the snapshot and its failure never reaches the
          // caller: a broken price list must not make the quota numbers look broken.
          const catalogState = await catalog.read({ force: modelsForced })
          body.estimate = estimate(state.snapshot, catalogState, requestedModel, requestedProfile)
          // Only a real snapshot is worth remembering.
          if (state.snapshot !== null && state.failure === null) {
            const history = await record(body, Date.now())
            body.trend = deriveTrend(history, Date.now(), { startOfDay: startOfLocalDay })
            body.historySeed = history.length === 1 ? { at: history[0].at, balance: history[0].balance } : null
          } else {
            const history = await loadHistory()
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
          return json(body)
        } catch (error) {
          // A handler failure must still answer the panel something it can show.
          ctx.logger?.warn?.(`openkodo-usage: summary read failed: ${redact(error?.message ?? error)}`)
          return json({ configured: false, keySource: null, snapshot: null, fetchedAt: null, intervalMs: null, stale: false, failure: { kind: 'internal', status: null, message: redact(error?.message ?? error), retryable: true }, nextAttemptAt: null, consecutiveFailures: 0, settings: describe(reader.state()).settings, estimate: { calls: null, bottleneck: null, reason: 'internal', model: null, costMicros: null, profile: 'coding' }, catalog: { models: 0, callable: null, fetchedAt: null, stale: false, failure: null }, trend: null, historySeed: null, models: { chat: null, declared: null, rows: [], missing: [], reason: 'internal' } }, 200)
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
        const credential = await credentials.resolve().catch(() => null)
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
          const result = await writeSyncRow([], live.apiKeyEnv, deriveBaseURL(live.endpoint))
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
        })), live.apiKeyEnv, deriveBaseURL(live.endpoint))
        return json({ ...result, provider: SYNC_PROVIDER, row: SYNC_ROW_ID, models: wanted.length }, result.ok ? 200 : 409)
      },
    }), `openkodo-usage: ${SYNC_PATH}`)

    scope.effect(() => scope.connection.fetch.register({
      path: CREDENTIAL_PATH,
      methods: ['POST', 'DELETE'],
      requestBody: 'buffered',
      fetch: async (request) => {
        const live = currentConfig()
        const store = ctx.get('credentials')
        if (request.method === 'DELETE') {
          if (store === undefined) return json({ ok: false, reason: 'no-store' }, 409)
          try {
            await store.unset(live.apiKeyEnv)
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
        if (store === undefined) return json({ ok: false, reason: 'no-store' }, 409)
        try {
          // The credential store keeps the secret out of configuration and out of
          // the browser; the next resolution picks it up without a reload.
          await store.set(live.apiKeyEnv, key)
          return json({ ok: true, configured: true })
        } catch (error) {
          return json({ ok: false, reason: redact(error?.message ?? error) }, 500)
        }
      },
    }), `openkodo-usage: ${CREDENTIAL_PATH}`)
  })
}
