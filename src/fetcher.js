/**
 * Upstream reads for OpenKodo's usage endpoint, with the failure policy the UI depends on.
 *
 * Two rules shape this module:
 *
 *   - **A failed read never erases a good one.** The last successful snapshot is
 *     kept and returned with `stale: true`; only a first read that never
 *     succeeded reports an error with no snapshot, because there is nothing to
 *     keep.
 *   - **Repeated failures back off.** After a 429 or a transport error, the next
 *     attempt waits exponentially longer (capped), so a rate-limited key is not
 *     hammered every poll. Any success resets the ladder.
 *
 * Upstream text is untrusted: it may echo the submitted credential, so every
 * diagnostic passes through {@link redact} before it is stored or returned.
 *
 * @module dsh-openkodo/fetcher
 */

import {
  PUBLIC_MODELS_URL, PUBLIC_PLANS_URL, readAccountModels, readPlanAllowances, readPublicCatalog,
} from './catalog.js'
import { deriveSnapshot, redact } from './protocol.js'

/** Default upstream endpoint. */
export const DEFAULT_ENDPOINT = 'https://api.openkodo.dev/api/plugin/usage'

/** Bounds of the backoff ladder, in milliseconds. */
export const BACKOFF_BASE_MS = 30_000
export const BACKOFF_MAX_MS = 15 * 60 * 1000

/**
 * One failed upstream read, classified for the panel and the backoff policy.
 * @typedef {{ kind: 'missing-key' | 'unauthorized' | 'payment-required' | 'rate-limited' | 'network' | 'timeout' | 'server' | 'bad-payload', status: number | null, message: string, retryable: boolean }} Failure
 */

/**
 * Catalog failure as stored by the catalog reader (no retryable flag).
 * @typedef {{ kind: string, status: number | null, message: string }} CatalogFailure
 */

/**
 * Return of the usage reader publish().
 * @typedef {{ snapshot: any, fetchedAt: number | null, intervalMs: number | null, keySource: string | null, stale: boolean, failure: Failure | null, consecutiveFailures: number, nextAttemptAt: number | null }} UsageState
 */

/**
 * Return of the catalog reader publish(). catalog/callable are the normalized
 * public catalog and the account facts map (vision tri-state).
 * @typedef {{ catalog: Map<string, any> | null, callable: Map<string, any> | null, planAllowances: Map<string, Set<string>> | null, fetchedAt: number | null, stale: boolean, failure: CatalogFailure | string | null }} CatalogState
 */

/**
 * Classify an HTTP status into a failure kind.
 * @param {number} status - HTTP status code.
 * @returns {'unauthorized' | 'payment-required' | 'rate-limited' | 'server' | 'bad-payload'} the kind.
 */
export function failureKindForStatus(status) {
  if (status === 401 || status === 403) return 'unauthorized'
  if (status === 429) return 'rate-limited'
  if (status === 402) return 'payment-required'
  if (status >= 500) return 'server'
  return 'bad-payload'
}

/**
 * The wait before the next attempt after `failures` consecutive failures.
 * @param {number} failures - consecutive failure count, 1 for the first.
 * @returns {number} milliseconds, between {@link BACKOFF_BASE_MS} and {@link BACKOFF_MAX_MS}.
 */
export function backoffDelay(failures) {
  if (!Number.isFinite(failures) || failures < 1) return 0
  const exponent = Math.min(failures - 1, 8)
  return Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * 2 ** exponent)
}

/**
 * Read `Retry-After` from a response, in milliseconds.
 * @param {Headers} headers - response headers.
 * @param {number} now - current epoch milliseconds, for a delta-seconds value.
 * @returns {number | null} the delay, or null when absent or unusable.
 */
export function retryAfterMs(headers, now) {
  const raw = headers?.get?.('retry-after')
  if (typeof raw !== 'string' || raw.trim() === '') return null
  const text = raw.trim()
  // delta-seconds is defined as a non-negative integer. Anything else merely
  // numeric ('-5', '1e3', '1.5') is malformed here, not a date: Number() would
  // accept it, and Date.parse('-5') invents a date that clamps to the cap.
  if (/^\d+$/u.test(text)) return Math.min(BACKOFF_MAX_MS, Number(text) * 1000)
  if (/^[-+]?[\d.eE]+$/u.test(text)) return null
  const at = Date.parse(text)
  if (!Number.isFinite(at)) return null
  return Math.max(0, Math.min(BACKOFF_MAX_MS, at - now))
}

/**
 * Create one usage reader for a plugin instance.
 *
 * @param {object} options - reader inputs.
 * @param {() => { endpoint?: string, timeoutMs?: number, warnAt?: number, dangerAt?: number, pollSeconds?: number }} options.currentConfig - latest effective config.
 * @param {() => Promise<{ key: string, source: string } | null>} options.resolveKey - credential lookup.
 * @param {typeof fetch} [options.fetch] - transport, overridable for tests.
 * @param {() => number} [options.now] - clock, overridable for tests.
 * @returns {{ read: (options?: { force?: boolean }) => Promise<UsageState>, state: () => UsageState }} the reader.
 */
export function createUsageReader(options) {
  const transport = options.fetch ?? globalThis.fetch
  const now = options.now ?? (() => Date.now())
  /** The last snapshot derived from a successful read, or null. */
  let snapshot = null
  /** Wall-clock of the last successful read, or null. */
  let fetchedAt = null
  /** Configured poll interval, recorded at the last successful read. */
  let intervalMs = null
  /** Credential source of the last successful read. */
  let keySource = null
  /** Consecutive failure count, for the backoff ladder. */
  let failures = 0
  /** Earliest instant at which the next automatic attempt may run. */
  let nextAttemptAt = 0
  /** The most recent failure, cleared by the next success. */
  let lastFailure = null
  /** The read currently running, shared by concurrent callers. */
  let inFlight = null
  /** Key of the most recent attempt; undefined until the first one. */
  let lastAttemptKey = undefined

  const config = () => options.currentConfig() ?? {}

  const failure = (kind, message, status = null) => ({
    kind,
    status,
    message: redact(message),
    retryable: kind !== 'missing-key' && kind !== 'unauthorized',
  })

  const publish = (stale) => ({
    snapshot,
    fetchedAt,
    intervalMs,
    keySource,
    stale,
    failure: lastFailure,
    consecutiveFailures: failures,
    nextAttemptAt: failures === 0 ? null : nextAttemptAt,
  })

  const recordFailure = (classified) => {
    failures += 1
    // A rate limit may name its own retry window; otherwise the ladder decides.
    const retryAfter = classified.retryAfterMs
    delete classified.retryAfterMs
    lastFailure = classified
    // Never wait less than the ladder: a Retry-After: 0 (or a window shorter
    // than the current rung) must not let the next poll hammer a limited key.
    nextAttemptAt = now() + Math.max(backoffDelay(failures), retryAfter ?? 0)
  }

  const readInternal = async (readOptions = {}) => {
    const force = readOptions.force === true

    // The credential is resolved before the backoff gate: which key is in
    // effect decides whether an old failure ladder still applies. A key that
    // was just configured has not earned the previous key's failures.
    let credential = null
    let credentialError = null
    try {
      credential = await options.resolveKey()
    } catch (error) {
      credentialError = error
    }
    if (credentialError !== null) {
      // A throwing store is a configuration problem, not a transient one.
      // Inside an active backoff window it is answered from cache rather than
      // counted again on every poll.
      if (nextAttemptAt > now()) return publish(snapshot !== null)
      failures += 1
      lastFailure = failure('missing-key', `Credential lookup failed: ${credentialError?.message ?? credentialError}`)
      nextAttemptAt = now() + BACKOFF_MAX_MS
      return publish(snapshot !== null)
    }
    if (credential === null) {
      // Behind a missing key there is nothing to retry until the user acts; the
      // cached snapshot, if any, stays visible and marked stale.
      lastFailure = failure('missing-key', 'No OpenKodo API key is configured.')
      failures = 0
      nextAttemptAt = 0
      return publish(snapshot !== null)
    }

    if (lastAttemptKey !== undefined && credential.key !== lastAttemptKey) {
      failures = 0
      nextAttemptAt = 0
    }
    lastAttemptKey = credential.key

    if (!force && nextAttemptAt > now()) return publish(true)

    // Recorded before the request: `configured` must stay true when the key exists
    // but the upstream call fails, or the panel would ask for a key that is already set.
    keySource = credential.source

    const settings = config()
    const endpoint = typeof settings.endpoint === 'string' && settings.endpoint.trim() !== ''
      ? settings.endpoint.trim()
      : DEFAULT_ENDPOINT
    const timeoutMs = Number.isFinite(settings.timeoutMs) && settings.timeoutMs > 0 ? settings.timeoutMs : 8000
    // The timer covers the whole exchange, headers AND body. Clearing it
    // when the headers arrive would let a slow-dripping body hang forever.
    const abort = new AbortController()
    const timer = setTimeout(() => { abort.abort() }, timeoutMs)
    try {
      const response = await transport(endpoint, {
        method: 'GET',
        headers: { authorization: `Bearer ${credential.key}`, accept: 'application/json' },
        signal: abort.signal,
        // Never follow a redirect with the credential attached to a new origin.
        redirect: 'error',
      })

      if (!response.ok) {
        const kind = failureKindForStatus(response.status)
        const detail = await safeText(response)
        const classified = failure(kind, `OpenKodo answered ${response.status}${detail === '' ? '' : `: ${detail}`}`, response.status)
        classified.retryAfterMs = retryAfterMs(response.headers, now()) ?? undefined
        recordFailure(classified)
        return publish(snapshot !== null)
      }

      let payload
      try {
        payload = await response.json()
      } catch (error) {
        if (abort.signal.aborted) {
          recordFailure(failure('timeout', `The usage request timed out after ${timeoutMs} ms.`))
        } else {
          recordFailure(failure('bad-payload', `OpenKodo's answer was not JSON: ${error?.message ?? error}`, response.status))
        }
        return publish(snapshot !== null)
      }
      if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
        recordFailure(failure('bad-payload', 'OpenKodo\'s answer was not a JSON object.', response.status))
        return publish(snapshot !== null)
      }

      let derived
      try {
        derived = deriveSnapshot(payload, {
          now: now(),
          thresholds: { warnAt: settings.warnAt, dangerAt: settings.dangerAt },
        })
      } catch (error) {
        // deriveSnapshot promises never to throw; if a future field shape
        // ever breaks that promise, classify it here instead of letting it
        // escape and erase the last good snapshot above this reader.
        recordFailure(failure('bad-payload', `OpenKodo's answer could not be read: ${error?.message ?? error}`, response.status))
        return publish(snapshot !== null)
      }
      snapshot = derived
      fetchedAt = now()
      intervalMs = Number.isFinite(settings.pollSeconds) && settings.pollSeconds > 0
        ? Math.round(settings.pollSeconds * 1000)
        : 60_000
      failures = 0
      nextAttemptAt = 0
      lastFailure = null
      return publish(false)
    } catch (error) {
      const timedOut = abort.signal.aborted
      const classified = failure(
        timedOut ? 'timeout' : 'network',
        timedOut ? `The usage request timed out after ${timeoutMs} ms.` : `The usage request failed: ${error?.message ?? error}`,
      )
      recordFailure(classified)
      return publish(snapshot !== null)
    } finally {
      clearTimeout(timer)
    }
  }

  const read = (readOptions = {}) => {
    // One upstream read at a time. Concurrent callers (two tabs polling, a
    // manual refresh racing a poll) share the running attempt instead of
    // doubling requests, double-counting failures, and letting a late answer
    // overwrite a newer snapshot. A force that arrives mid-flight joins the
    // request already running, which is itself a fresh read.
    if (inFlight !== null) return inFlight
    inFlight = readInternal(readOptions).finally(() => { inFlight = null })
    return inFlight
  }

  const state = () => publish(snapshot !== null && lastFailure !== null)

  return { read, state }
}

/**
 * Read a response body as bounded text, for a diagnostic.
 *
 * The read is streamed and stops at a small cap instead of buffering the
 * whole body first: upstream text is untrusted, and a body that arrives
 * huge (or drips slowly) must not be held in memory to show 300 characters
 * of it. The caller's abort timer still bounds the wait itself.
 * @param {Response} response - the response.
 * @returns {Promise<string>} at most 300 characters of body text.
 */
async function safeText(response) {
  try {
    const body = response?.body
    if (body && typeof body.getReader === 'function') {
      const reader = body.getReader()
      const decoder = new TextDecoder()
      let text = ''
      try {
        while (text.length < 4096) {
          const { done, value } = await reader.read()
          if (done) break
          text += decoder.decode(value, { stream: true })
        }
      } finally {
        await reader.cancel().catch(() => {})
      }
      return redact(text.slice(0, 300).replace(/\s+/gu, ' ').trim())
    }
    const text = await response.text()
    return redact(text.slice(0, 300).replace(/\s+/gu, ' ').trim())
  } catch {
    return ''
  }
}
/**
 * How long the public catalog is trusted without being asked for again.
 *
 * This is a backstop, not a schedule. The list is re-read when the reader asks
 * for it (the panel's "refresh models" action) and on a cold start; the TTL
 * only keeps a long-running page from holding one answer forever if nobody ever
 * presses that button. It is deliberately long: model lists change on the order
 * of days, and an unrequested re-read would make the panel's own contents change
 * underneath someone who did not ask for it.
 */
export const CATALOG_TTL_MS = 60 * 60 * 1000

/**
 * Create one catalog reader for a plugin instance.
 *
 * Two endpoints, two policies: the public catalog needs no key and is cached for
 * {@link CATALOG_TTL_MS}; the account list needs the key and is cached only with
 * the catalog, so a key change invalidates it. A failure never clears what was
 * already read — the previous catalog stays and is reported as stale, because a
 * catalogue that briefly answers 503 should not make the panel forget prices.
 *
 * @param {object} options - reader inputs.
 * @param {() => { endpoint?: string, timeoutMs?: number }} options.currentConfig - latest effective config.
 * @param {() => Promise<{ key: string, source: string } | null>} options.resolveKey - credential lookup.
 * @param {typeof fetch} [options.fetch] - transport, overridable for tests.
 * @param {() => number} [options.now] - clock, overridable for tests.
 * @returns {{ read: (options?: { force?: boolean }) => Promise<CatalogState>, state: () => CatalogState }} the reader.
 */
export function createCatalogReader(options) {
  const transport = options.fetch ?? globalThis.fetch
  const now = options.now ?? (() => Date.now())
  /** @type {Map<string, any> | null} */
  let catalog = null
  /** Model ids the key may call, each with the modalities it accepts. @type {Map<string, any> | null} */
  let callable = null
  /** Plan -> included model codes from `/api/public/plans`; null until a read succeeds. A failed plans read keeps the last table (or null, which makes billing fall back to the catalogue rule) and never counts as a catalog failure. @type {Map<string, Set<string>> | null} */
  let planAllowances = null
  /** Which credential the cached account list was read with. */
  let accountKey = null
  let fetchedAt = null
  let failure = null
  /** Consecutive failed catalog reads, for the backoff ladder. */
  let catalogFailures = 0
  /** Earliest instant at which the next automatic attempt may run. */
  let catalogNextAttemptAt = 0
  /** Wall-clock of the last catalog attempt, successful or not. */
  let catalogAttemptedAt = null
  /** @type {Promise<CatalogState> | null} */
  let inFlight = null
  /** Credential key bound to the currently running request. @type {string | null} */
  let inFlightKey = null

  const config = () => options.currentConfig() ?? {}

  const derive = (url, fallbackPath) => {
    const settings = config()
    const base = typeof settings.endpoint === 'string' && settings.endpoint.trim() !== ''
      ? settings.endpoint.trim()
      : DEFAULT_ENDPOINT
    try {
      // The catalog lives on the same origin as the usage endpoint; only the
      // path differs, so a self-hosted endpoint keeps working.
      const origin = new URL(base).origin
      return origin + fallbackPath
    } catch {
      return url
    }
  }

  // Each endpoint gets its own timeout budget: one shared timer would let a
  // slow public read starve the account read and misreport it as a timeout.
  const get = async (url, authorization, timeoutMs) => {
    const abort = new AbortController()
    const timer = setTimeout(() => { abort.abort() }, timeoutMs)
    const headers = { accept: 'application/json' }
    if (authorization !== null) headers.authorization = authorization
    let response
    try {
      response = await transport(url, { method: 'GET', headers, signal: abort.signal, redirect: 'error' })
    } catch (error) {
      if (abort.signal.aborted) error.timedOut = true
      throw error
    }
    try {
      if (!response.ok) {
        // Carry the status on the error so the catch below can classify it without
        // re-reading a response that is already consumed.
        throw Object.assign(new Error(`HTTP ${response.status}`), { status: response.status })
      }
      return await response.json()
    } finally {
      clearTimeout(timer)
    }
  }

  const read = async (readOptions = {}) => {
    const force = readOptions.force === true
    // The credential is resolved before the cache is trusted: which models a key
    // may call is a property of the key, so a list read with a different key must
    // never be reused. Without this, replacing the key would keep showing the old
    // account's callable set until the ten-minute cache happened to expire.
    let credential = null
    let credentialError = null
    try { credential = await options.resolveKey() } catch (error) { credentialError = error }
    if (credentialError !== null) {
      // A throwing store is not the same as having no key: keep whatever was
      // already read (marked stale), record the failure for diagnosis, and
      // back off instead of re-trying the store (and the public catalog) on
      // every poll. A later successful resolution clears the ladder.
      catalogFailures += 1
      failure = {
        kind: 'missing-key',
        status: null,
        message: redact(`Credential lookup failed: ${credentialError?.message ?? credentialError}`),
      }
      catalogNextAttemptAt = now() + backoffDelay(catalogFailures)
      return publish(catalog !== null)
    }
    const requestedKey = credential === null ? null : credential.key
    const keyChanged = credential !== null && accountKey !== null && credential.key !== accountKey
    const sameKey = credential === null ? accountKey === null : credential.key === accountKey
    // The public catalog is key-independent: a fresh copy is reusable even
    // with no key (or a rejected one), so the no-key poll does not re-fetch
    // it every minute. The callable set above is what stays key-bound.
    const publicFresh = catalog !== null && fetchedAt !== null && now() - fetchedAt < CATALOG_TTL_MS
    const fresh = publicFresh && (credential === null || (callable !== null && sameKey))
    if (!force && fresh) return publish(false)
    if (!force && !keyChanged && catalogNextAttemptAt > now()) return publish(catalog !== null)
    if (inFlight !== null) {
      if (!force && requestedKey === inFlightKey) return await inFlight
      await inFlight.catch(() => {})
      const nextSameKey = requestedKey === null ? accountKey === null : requestedKey === accountKey
      const nextFresh = catalog !== null && fetchedAt !== null && now() - fetchedAt < CATALOG_TTL_MS
      if (!force && nextFresh && callable !== null && nextSameKey) return publish(false)
    }

    inFlightKey = requestedKey
    inFlight = (async () => {
      const settings = config()
      const timeoutMs = Number.isFinite(settings.timeoutMs) && settings.timeoutMs > 0 ? settings.timeoutMs : 8000
      catalogAttemptedAt = now()
      try {
        // The public catalog and the plans listing need no credential and are
        // read in parallel: prices are what make a model measurable even with
        // no key, and the plans table is what decides subscription
        // membership. The plans read is best-effort — a failure there keeps the
        // previous table (or none, so billing falls back to the catalogue rule)
        // and is never counted as a catalog failure, so `Promise.allSettled`
        // keeps a plans outage from taking the prices down with it.
        const [publicResult, plansResult] = await Promise.allSettled([
          get(derive(PUBLIC_MODELS_URL, '/api/public/models'), null, timeoutMs),
          get(derive(PUBLIC_PLANS_URL, '/api/public/plans'), null, timeoutMs),
        ])
        if (plansResult.status === 'fulfilled') {
          const nextAllowances = readPlanAllowances(plansResult.value)
          if (nextAllowances.size > 0) planAllowances = nextAllowances
        }
        if (publicResult.status === 'rejected') throw publicResult.reason
        const nextCatalog = readPublicCatalog(publicResult.value)
        const publicOk = nextCatalog.size > 0
        if (publicOk) catalog = nextCatalog

        // The account list is what decides availability, so it is read only when
        // a key exists; without one, catalog prices still describe the models.
        let accountError = null
        if (credential !== null) {
          try {
            const accountPayload = await get(derive('', '/v1/models'), `Bearer ${credential.key}`, timeoutMs)
            const nextCallable = readAccountModels(accountPayload)
            // An empty account list is a real answer (nothing is callable), not a
            // failed read, so it replaces the cache rather than being ignored.
            callable = nextCallable
            accountKey = credential.key
          } catch (error) {
            accountError = error
          }
        }

        if (accountError !== null) {
          // The public half arrived but the account half did not: keep the
          // prices, mark the answer stale, and remember when this attempt
          // happened so the next poll backs off instead of re-asking.
          catalogFailures += 1
          failure = {
            kind: accountError.timedOut === true ? 'timeout' : (typeof accountError.status === 'number' ? failureKindForStatus(accountError.status) : 'network'),
            status: typeof accountError.status === 'number' ? accountError.status : null,
            message: redact(accountError.timedOut === true ? `catalog request timed out after ${timeoutMs} ms` : String(accountError?.message || accountError)),
          }
          catalogNextAttemptAt = now() + backoffDelay(catalogFailures)
          if (publicOk) fetchedAt = now()
          return publish(true)
        }

        if (!publicOk && catalog !== null) {
          // An empty public answer is not a success to trust for an hour:
          // keep the previous list on screen but report it stale, and let
          // the next poll retry on the backoff ladder rather than the TTL.
          catalogFailures += 1
          failure = { kind: 'bad-payload', status: null, message: 'The public catalog came back empty.' };
          catalogNextAttemptAt = now() + backoffDelay(catalogFailures)
          return publish(true)
        }

        fetchedAt = now()
        catalogFailures = 0
        catalogNextAttemptAt = 0
        failure = null
        return publish(false)
      } catch (error) {
        catalogFailures += 1
        catalogNextAttemptAt = now() + backoffDelay(catalogFailures)
        failure = {
          kind: error.timedOut === true ? 'timeout' : (typeof error?.status === 'number' ? failureKindForStatus(error.status) : 'network'),
          status: typeof error?.status === 'number' ? error.status : null,
          message: redact(error.timedOut === true ? `catalog request timed out after ${timeoutMs} ms` : String(error?.message || error)),
        }
        // A failed read keeps whatever was already known.
        return publish(catalog !== null)
      } finally {
        inFlight = null
        inFlightKey = null
      }
    })()
    return await inFlight
  }

  const publish = (stale) => ({
    catalog,
    callable,
    planAllowances,
    fetchedAt,
    stale,
    failure,
  })

  return { read, state: () => publish(failure !== null && catalog !== null) }
}