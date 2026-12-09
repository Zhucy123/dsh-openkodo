/**
 * Shared fixtures for the dsh-openkodo unit tests.
 *
 * `OFFICIAL_PAYLOAD` is the real `GET /api/plugin/usage` answer for a Go plan
 * (the same body the Host smoke check consumes), kept in one place so the
 * snapshot tests and the model-row tests cannot drift apart.
 *
 * @module dsh-openkodo/tests/fixtures
 */

/** The official sample answer from the task brief, verbatim. */
export const OFFICIAL_PAYLOAD = Object.freeze({
  api_version: 1,
  plan: 'Go',
  plan_code: 'go',
  credits_remaining_micros: 93585866,
  credits_included_micros: 100000000,
  credits_per_5h_micros: 25000000,
  cost_5h_micros: 534448,
  credits_per_week_micros: 50000000,
  cost_7d_micros: 16402259,
  oldest_5h: '2026-12-06T03:22:15.552406Z',
  oldest_7d: '2026-11-29T10:21:52.288727Z',
  period_end: '2026-12-29T00:00:00Z',
  requests_5h: 24,
  requests_7d: 717,
  requests_limit_5h: 70000,
  per_model_limits_enforced: true,
  model_window: { model: 'claude-haiku-5-5', used: 24, limit: 9302 },
  model_windows: [{ model: 'claude-haiku-5-5', used: 24, limit: 9302 }],
  usage: {
    requests: 737,
    succeeded: 714,
    failed: 23,
    input_tokens: 122889939,
    output_tokens: 324654,
    cached_tokens: 112238830,
    cache_write_tokens: 4102337,
    cache_hit_pct: 91.3331146,
    cost_micros: 16402259,
    charged_micros: 16402259,
  },
})

/**
 * A structured clone of {@link OFFICIAL_PAYLOAD} with field overrides.
 * @param {Record<string, unknown>} [overrides] - fields to replace or add.
 * @returns {Record<string, unknown>} a fresh payload.
 */
export function payloadWith(overrides = {}) {
  const copy = structuredClone(OFFICIAL_PAYLOAD)
  return Object.assign(copy, overrides)
}

/**
 * Deterministic clock + recording fake transport for the fetcher tests.
 *
 * Every call is recorded with the URL and the headers actually sent, so a test
 * can assert that the credential reached the wire as `Bearer <key>` and that a
 * suppressed read sent nothing at all. No real network I/O happens: the queue
 * is drained one scripted responder per call.
 *
 * @param {Array<(url: string, init: object) => Response | Promise<Response>>} [script] - responders, in order.
 * @returns {{ calls: Array<{ url: string, init: object, headers: Record<string, string> }>, fetch: Function, script: Function[], push: Function, now: () => number, advance: (ms: number) => void, at: () => number }} the harness.
 */
export function createTransport(script = []) {
  const calls = []
  const clock = { value: 1_700_000_000_000 }
  const queue = [...script]
  const fetch = async (url, init) => {
    const headers = { ...(init?.headers ?? {}) }
    calls.push({ url: String(url), init, headers })
    const responder = queue.shift()
    if (responder === undefined) throw new Error(`unexpected transport call #${calls.length} to ${url}`)
    return responder(String(url), init)
  }
  return {
    calls,
    fetch,
    get script() { return queue },
    push: (responder) => { queue.push(responder) },
    now: () => clock.value,
    advance: (ms) => { clock.value += ms },
    at: () => clock.value,
  }
}
