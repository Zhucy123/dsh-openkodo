/**
 * The managed OpenKodo route: one pi-ai provider row this plugin owns.
 *
 * Why a separate route rather than editing the user's `providers.openkodo`:
 * that dict belongs to the `llm-pi-ai` row, and rewriting it to add models would
 * mean reading a configuration this plugin does not own and writing it back —
 * the read-modify-write that silently drops hand-written fields. A row of
 * `@deepseek-ai/dsh-llm-pi-ai/provider` is the official way to add a route
 * without restating anyone else's dict, and it is added and updated through the
 * config editor, which validates, serializes, and rolls back on failure.
 *
 * The row is `openkodo`, which means this plugin owns the route: a provider id has
 * exactly one owner, and the user removed the hand-written route from their
 * `llm-pi-ai` dict to leave it to this plugin. Two registrations claiming one id
 * throw `DUPLICATE_ADAPTER`, so that deletion is what makes this row legal.
 *
 * @module dsh-openkodo/sync
 */

/**
 * One model to write into the managed provider row. Callers rename the
 * catalog's `reasoningEfforts` to `efforts` when building this input.
 * @typedef {{ code: string, name?: string, contextWindow?: number | null, maxOutput?: number | null, efforts?: string[], vision?: boolean }} SyncModelInput
 */

/** Row id this plugin inserts and updates in the profile patch. */
export const SYNC_ROW_ID = 'openkodo'

/** Module name of the official provider-row plugin. */
export const SYNC_ROW_MODULE = '@deepseek-ai/dsh-llm-pi-ai/provider'

/** Provider id the managed row registers. */
export const SYNC_PROVIDER = 'openkodo'

/** Default upstream OpenAI-compatible root. */
export const DEFAULT_BASE_URL = 'https://api.openkodo.dev/v1'

// The selectable ladder has a fixed spelling, and it is not upstream's: the
// schema accepts off/minimal/low/medium/high/xhigh/max only, while OpenKodo
// reports `none` for "no thinking" and `max` as its own top level. The key is
// what the picker shows, the value is what goes on the wire, so a level the
// schema does not know is dropped rather than written and refused.
const LEVELS = new Set(['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'])

/**
 * Derive the OpenAI-compatible `/v1` baseURL from the configured usage endpoint.
 * Falls back to {@link DEFAULT_BASE_URL} when the endpoint is missing or invalid.
 *
 * @param {unknown} endpoint - configured usage endpoint URL.
 * @returns {string} baseURL ending in `/v1`.
 */
export function deriveBaseURL(endpoint) {
  if (typeof endpoint === 'string' && endpoint.trim() !== '') {
    try {
      return new URL(endpoint.trim()).origin + '/v1'
    } catch {
      return DEFAULT_BASE_URL
    }
  }
  return DEFAULT_BASE_URL
}

/**
 * Build one provider-row config from a chat-model catalogue.
 *
 * Only what the upstream actually reported is written. A model with no published
 * context window or output cap omits those keys rather than inventing numbers:
 * the provider row defaults them, and a wrong guess is worse than a default the
 * user can see and correct.
 *
 * @param {object} options - row inputs.
 * @param {Array<SyncModelInput>} options.models - chat models, each `{ code, name, contextWindow, maxOutput, efforts }`.
 * @param {string} options.apiKeyEnv - credential reference the route reads.
 * @param {string} [options.baseURL] - inference root; defaults to the public one.
 * @returns {{ provider: string, displayName: string, apiKeyEnv: string, api: string, baseURL: string, models: Array<Record<string, unknown>> }} the row config.
 */
export function buildProviderConfig(options) {
  const baseURL = typeof options.baseURL === 'string' && options.baseURL !== ''
    ? options.baseURL
    : DEFAULT_BASE_URL
  /** @type {Array<Record<string, unknown>>} */
  const models = []
  for (const model of Array.isArray(options.models) ? options.models : []) {
    if (typeof model.code !== 'string' || model.code === '') continue
    const entry = { id: model.code }
    if (typeof model.name === 'string' && model.name !== '' && model.name !== model.code) entry.name = model.name
    // Finite-checked and rounded: Infinity/NaN would serialize to null in the
    // editor config, and a fractional window is not a shape the row accepts.
    if (Number.isFinite(model.contextWindow) && model.contextWindow > 0) entry.contextWindow = Math.round(model.contextWindow)
    if (Number.isFinite(model.maxOutput) && model.maxOutput > 0) entry.maxTokens = Math.round(model.maxOutput)
    const efforts = Array.isArray(model.efforts)
      ? model.efforts.map(e => (typeof e === 'string' ? e.trim() : '')).filter(e => e !== '')
      : []
    const mapped = {}
    for (const level of efforts) {
      const key = level === 'none' ? 'off' : level
      if (!LEVELS.has(key)) continue
      // `max` is a real upstream level here, so its wire spelling is its own name.
      // `none` and `off` both map to `off`: when both appear, the later entry
      // wins, which is expected — the caller's array order is the priority.
      mapped[key] = level
    }
    if (Object.keys(mapped).length > 0) entry.reasoningEfforts = mapped
    // Declared from what upstream reported, not assumed: a text-only model that
    // claims image input would let the picker attach an image the gateway refuses.
    entry.input = model.vision === true ? ['text', 'image'] : ['text']
    models.push(entry)
  }
  return {
    provider: SYNC_PROVIDER,
    displayName: 'OpenKodo',
    apiKeyEnv: options.apiKeyEnv,
    api: 'openai-completions',
    baseURL,
    models,
  }
}

/**
 * Whether two provider configs describe the same route.
 *
 * Compared field by field rather than by JSON text, so a key order the editor
 * chose for one write does not read as a difference on the next.
 *
 * @param {unknown} left - a stored config.
 * @param {unknown} right - the candidate.
 * @returns {boolean} whether a write would be a no-op.
 */
export function sameProviderConfig(left, right) {
  return JSON.stringify(normalize(left)) === JSON.stringify(normalize(right))
  function normalize(value) {
    // JSON.stringify collapses NaN/Infinity to null and drops undefined object
    // values, which would read a stored NaN as equal to a stored null (or a
    // present-undefined as equal to an absent key). Sentinels keep those
    // distinctions while still equating two configs carrying the same one.
    if (value === undefined) return '__undefined__'
    if (typeof value === 'number' && !Number.isFinite(value)) return '__nonfinite__'
    if (Array.isArray(value)) return value.map(normalize)
    if (typeof value !== 'object' || value === null) return value
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, normalize(value[key])]))
  }
}
