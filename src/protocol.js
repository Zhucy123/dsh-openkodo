/**
 * Pure parsing and derivation for OpenKodo's `GET /api/plugin/usage` payload.
 *
 * Everything here is a total function of its arguments: no I/O, no clock reads
 * except the injected `now`, no globals. That keeps the arithmetic testable and
 * keeps every `NaN`/`Infinity` path out of the UI.
 *
 * Unit contract: every `*_micros` field is micro-dollars, `1_000_000 = $1.00`.
 * Money is never converted to a float before display: sums and differences are
 * computed on integers, and only the final formatting divides.
 *
 * @module dsh-openkodo/protocol
 */

/**
 * Derived month window (see deriveMonth).
 * @typedef {{ usedMicros: number | null, limitMicros: number | null, remainingMicros: number | null, percent: number, resetsAt: string | null, usedFallback: boolean, percentFromUpstream: boolean }} MonthWindow
 */

/**
 * One per-model spend row (see deriveModels).
 * @typedef {{ model: string, spentMicros: number | null, limitMicros: number | null, percent: number, remainingMicros: number | null, usableMicros: number | null, limitedByPlan: boolean }} ModelSpendRow
 */

/**
 * Normalized usage snapshot (see deriveSnapshot).
 * @typedef {{ apiVersion: number | null, plan: string | null, planCode: string | null, emailMasked: string | null, balanceMicros: number | null, includedMicros: number | null, window5h: object, window7d: object, month: object, requests: object, modelWindows: Array<{ model: string, used: number | null, limit: number | null, percent: number }>, usage: object | null, models: Array<ModelSpendRow> | null, perModelLimitsEnforced: boolean | null, warnings: string[] }} Snapshot
 */

/** Micro-dollars in one dollar. */
export const MICROS_PER_USD = 1_000_000

/** Length of the 5-hour rolling window. */
export const WINDOW_5H_MS = 5 * 60 * 60 * 1000

/** Length of the weekly (7-day) rolling window. */
export const WINDOW_7D_MS = 7 * 24 * 60 * 60 * 1000

/** Window length used when a payload names a window but not its span. */
export const WINDOW_SPANS = Object.freeze({ h5: WINDOW_5H_MS, d7: WINDOW_7D_MS })

/**
 * Read a micro-dollar amount.
 *
 * Accepts an integer, an integral float, or a numeric string; anything else —
 * including `NaN`, `Infinity`, negatives, and non-numeric types — reads as
 * absent. Negatives are rejected rather than clamped because a negative spend
 * means the payload is not the shape this parser understands.
 *
 * @param {unknown} value - raw field from the payload.
 * @returns {number | null} a non-negative integer number of micro-dollars, or null.
 */
export function asMicros(value) {
  if (typeof value === 'string' && value.trim() !== '') value = Number(value)
  if (typeof value !== 'number' || !Number.isFinite(value)) return null
  if (value < 0) return null
  return Math.round(value)
}

/**
 * Read a non-negative integer count.
 * @param {unknown} value - raw field from the payload.
 * @returns {number | null} the count, or null when absent or implausible.
 */
export function asCount(value) {
  if (typeof value === 'string' && value.trim() !== '') value = Number(value)
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return null
  return Math.round(value)
}

/**
 * Read a finite number that may legitimately be fractional and negative-free.
 * @param {unknown} value - raw field from the payload.
 * @returns {number | null} the value, or null.
 */
export function asNumber(value) {
  if (typeof value === 'string' && value.trim() !== '') value = Number(value)
  if (typeof value !== 'number' || !Number.isFinite(value)) return null
  return value
}

/**
 * Parse an instant from any of the shapes the upstream has used.
 *
 * ISO-8601 text is the documented form, but an epoch integer is also
 * representable, and a payload that switched between seconds and milliseconds
 * would otherwise silently drop every reset countdown. A value below 1e12 is
 * read as seconds: 1e12 milliseconds is 2001, while 1e12 seconds is a year far
 * past any real window reset.
 *
 * The result is additionally bounded to a plausible window around the real
 * clock — [2000-01-01, now + 366 days]. A value outside that range is treated
 * as absent (null) rather than returned: an upstream that accidentally swaps
 * seconds and milliseconds, or emits an absurd epoch, would otherwise produce
 * a reset instant tens of thousands of years out, whose `toISOString()` at
 * the call site throws `RangeError` (JS Date range is ±8.64e15 ms) and takes
 * the whole snapshot down with it. One bad timestamp must degrade to "no
 * countdown", never to a thrown exception that erases a good snapshot.
 *
 * @param {unknown} value - raw timestamp field.
 * @returns {number | null} epoch milliseconds, or null when absent or unparsable.
 */
export function parseInstant(value) {
  if (typeof value === 'number') return instantFromEpoch(value)
  if (typeof value !== 'string') return null
  const text = value.trim()
  if (text === '') return null
  if (/^\d+$/u.test(text)) return instantFromEpoch(Number(text))
  const parsed = Date.parse(text)
  return plausibleInstant(parsed)
}

/**
 * Read an epoch value in seconds or milliseconds into epoch milliseconds.
 * @param {number} value - epoch seconds or milliseconds.
 * @returns {number | null} epoch milliseconds, or null when implausible.
 */
function instantFromEpoch(value) {
  if (!Number.isFinite(value) || value <= 0) return null
  return plausibleInstant(value < 1e12 ? value * 1000 : value)
}

/** Earliest plausible instant: 2000-01-01T00:00:00Z. Anything older is a unit error, not a real window. */
const MIN_PLAUSIBLE_MS = Date.UTC(2000, 0, 1)

/** How far beyond "now" a reset instant may legitimately sit (a yearly period plus slack). */
const MAX_FUTURE_SKEW_MS = 366 * 24 * 60 * 60 * 1000

/**
 * Bound an epoch-milliseconds value to a plausible range, or read it as absent.
 * @param {number} ms - candidate epoch milliseconds.
 * @returns {number | null} the value, or null when implausible.
 */
function plausibleInstant(ms) {
  if (!Number.isFinite(ms)) return null
  if (ms < MIN_PLAUSIBLE_MS) return null
  if (ms > Date.now() + MAX_FUTURE_SKEW_MS) return null
  return ms
}

/**
 * A window's used share, in percent.
 *
 * A zero, negative, or missing limit answers 0 instead of `NaN`/`Infinity`: an
 * inactive window has no meaningful share, and showing 0% is the honest reading.
 * The result is intentionally NOT clamped to 100 — an over-limit window should
 * read as 104% — while the bar width clamps at the render site.
 *
 * @param {number | null} used - micro-dollars or request count consumed.
 * @param {number | null} limit - the window's cap, in the same unit.
 * @returns {number} percent, always finite and non-negative.
 */
export function ratioPercent(used, limit) {
  if (used === null || limit === null) return 0
  if (!Number.isFinite(used) || !Number.isFinite(limit) || limit <= 0) return 0
  const percent = (used / limit) * 100
  return Number.isFinite(percent) && percent >= 0 ? percent : 0
}

/**
 * Truncate a percent to one decimal for display.
 *
 * Truncation, not rounding: a window that is 99.96% used must read 99.9%, never
 * 100%. Rounding up would tell the reader the window is exhausted while there
 * is still headroom, which is precisely when the number matters most. The
 * epsilon absorbs binary-float dust such as 2.1 * 10 === 21.000000000000004.
 *
 * @param {number} percent - a value from {@link ratioPercent}.
 * @returns {number} percent truncated to one decimal.
 */
export function roundPercent(percent) {
  if (!Number.isFinite(percent)) return 0
  if (percent <= 0) return 0
  return Math.floor(percent * 10 + 1e-9) / 10
}

/**
 * Format a percent for display.
 * @param {number} percent - a value from {@link ratioPercent}.
 * @returns {string} such as `12.3%`, `<0.1%`, or `104%`.
 */
export function percentText(percent) {
  if (!Number.isFinite(percent) || percent <= 0) return '0%'
  if (percent < 0.1) return '<0.1%'
  const rounded = roundPercent(percent)
  return `${Number.isInteger(rounded) ? rounded.toFixed(0) : rounded.toFixed(1)}%`
}

/**
 * Format micro-dollars as a dollar amount.
 *
 * Amounts at or above $1 keep two decimals. Amounts below $1 keep enough
 * decimals to carry four significant digits (so a $0.53 charge reads as
 * `$0.5344`, not `$0.53`, and a sub-cent charge is not flattened to `$0.00`),
 * with trailing zeros trimmed but at least two decimals kept.
 *
 * @param {number | null} micros - integer micro-dollars.
 * @returns {string} such as `$93.59`, `$0.5344`, or `$0.00`.
 */
export function formatUsd(micros) {
  const amount = asMicros(micros)
  if (amount === null) return '$0.00'
  const value = amount / MICROS_PER_USD
  if (value === 0) return '$0.00'
  if (value >= 1) return `$${groupThousands(value.toFixed(2))}`
  const magnitude = Math.floor(Math.log10(value))
  const decimals = Math.min(8, Math.max(2, 3 - magnitude))
  const fixed = value.toFixed(decimals)
  const trimmed = fixed.includes('.') ? fixed.replace(/0+$/u, '').replace(/\.$/u, '') : fixed
  const padded = trimmed.includes('.') ? trimmed : `${trimmed}.00`
  const digits = padded.split('.')[1] ?? ''
  const normalized = digits.length >= 2 ? padded : `${padded}0`.slice(0, padded.length + (2 - digits.length))
  return `$${normalized}`
}

/**
 * Insert thousands separators into the integer part of a decimal string.
 * @param {string} text - such as `1234.50`.
 * @returns {string} such as `1,234.50`.
 */
function groupThousands(text) {
  const [whole, fraction] = text.split('.')
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/gu, ',')
  return fraction === undefined ? grouped : `${grouped}.${fraction}`
}

/**
 * Format a token or request count.
 * @param {number | null} count - a count from {@link asCount}.
 * @returns {string} such as `122,889,939`, or an em dash when absent.
 */
export function countText(count) {
  const value = asCount(count)
  return value === null ? '—' : groupThousands(String(value))
}

/**
 * A compact token count using K/M/B suffixes, for chips with little room.
 * @param {number | null} count - a count from {@link asCount}.
 * @returns {string} such as `122.9M`. Small counts stay exact.
 */
export function compactCount(count) {
  const value = asCount(count)
  if (value === null) return '—'
  if (value < 1000) return String(value)
  const units = [
    { limit: 1e9, suffix: 'B', scale: 1e9 },
    { limit: 1e6, suffix: 'M', scale: 1e6 },
    { limit: 1e3, suffix: 'K', scale: 1e3 },
  ]
  for (let i = 0; i < units.length; i += 1) {
    const unit = units[i]
    if (value < unit.limit) continue
    const scaled = value / unit.scale
    const text = scaled >= 100 ? scaled.toFixed(0) : scaled.toFixed(1).replace(/\.0$/u, '')
    // Rounding can push a value like 999,500 up to 1000K; promote it to the
    // next unit instead of showing a four-digit compact number.
    if (Number(text) >= 1000 && i > 0) {
      const next = units[i - 1]
      const promoted = value / next.scale
      const promotedText = promoted >= 100 ? promoted.toFixed(0) : promoted.toFixed(1).replace(/\.0$/u, '')
      return `${promotedText}${next.suffix}`
    }
    return `${text}${unit.suffix}`
  }
  return String(value)
}

/**
 * The bar tone for a window's used share.
 * @param {number} percent - a value from {@link ratioPercent}.
 * @param {{ warnAt?: number, dangerAt?: number }} [thresholds] - percent cutoffs.
 * @returns {'normal' | 'warn' | 'danger'} the tone the UI paints.
 */
export function toneOf(percent, thresholds = {}) {
  // Thresholds are clamped into [0, 100] and kept ordered (warn below danger):
  // an inverted or out-of-range pair would otherwise make a tone unreachable.
  const dangerAt = Math.min(100, Math.max(0, Number.isFinite(thresholds.dangerAt) ? thresholds.dangerAt : 90))
  const warnAt = Math.min(Math.max(0, Number.isFinite(thresholds.warnAt) ? thresholds.warnAt : 70), Math.max(0, dangerAt - 1))
  const value = Number.isFinite(percent) ? percent : 0
  if (value >= dangerAt) return 'danger'
  if (value >= warnAt) return 'warn'
  return 'normal'
}

/**
 * Derive one rolling window.
 *
 * The reset instant prefers the upstream's own `resets_*_at`: OpenKodo's 5-hour
 * and 7-day windows are fixed blocks counted from the plan period start, so the
 * block end is known exactly and does not depend on when the owner last spent
 * anything. Only when that field is absent does the parser fall back to
 * `oldest + span`, the trailing-edge reading that older servers imply.
 *
 * Likewise the used share prefers the upstream's own `*_used_pct`: it is the
 * figure the account is actually billed against, and recomputing it from
 * micro-dollar fields can disagree once gifted balance or a tier change is in
 * play. Ratios remain the fallback so an older payload still renders.
 *
 * A window is inactive only when neither a reset instant nor an `oldest` charge
 * exists: a fabricated countdown would be worse than none, but a real one that
 * the reader can see is worth the field.
 *
 * @param {{ used: unknown, limit: unknown, oldest: unknown, spanMs: number, resetsAt?: unknown, percent?: unknown }} input - raw window fields.
 * @returns {{ usedMicros: number | null, limitMicros: number | null, percent: number, resetsAt: string | null, active: boolean, percentFromUpstream: boolean }} the window.
 */
export function deriveWindow(input) {
  const usedMicros = asMicros(input.used)
  const limitMicros = asMicros(input.limit)
  const oldest = parseInstant(input.oldest)
  const reportedReset = parseInstant(input.resetsAt)
  const spanMs = Number.isFinite(input.spanMs) ? input.spanMs : 0
  const active = oldest !== null || reportedReset !== null
  const resetMs = reportedReset !== null
    ? reportedReset
    : (oldest !== null && spanMs > 0 ? oldest + spanMs : null)
  const reportedPercent = asNumber(input.percent)
  const percentFromUpstream = reportedPercent !== null && reportedPercent >= 0
  return {
    usedMicros,
    limitMicros,
    percent: percentFromUpstream ? reportedPercent : ratioPercent(usedMicros, limitMicros),
    resetsAt: resetMs === null ? null : safeIso(resetMs),
    active,
    percentFromUpstream,
  }
}

/**
 * Format epoch milliseconds as ISO-8601 without ever throwing.
 *
 * `new Date(ms).toISOString()` throws `RangeError` outside ±8.64e15 ms.
 * `parseInstant` already bounds every value it returns, but `oldest + span`
 * arithmetic here can still push a value out of range on its own, so the
 * formatting site is defended as well: an unformattable instant reads as
 * absent, never as an exception. This upholds `deriveSnapshot`'s
 * never-throws contract.
 * @param {number} ms - epoch milliseconds.
 * @returns {string | null} ISO text, or null when out of Date range.
 */
function safeIso(ms) {
  const date = new Date(ms)
  return Number.isFinite(date.getTime()) ? date.toISOString() : null
}

/**
 * Derive a request-count window (the 5h and 7d request guardrails).
 * @param {{ used: unknown, limit: unknown }} input - raw request fields.
 * @returns {{ used: number | null, limit: number | null, percent: number }} the window.
 */
export function deriveRequestWindow(input) {
  const used = asCount(input.used)
  const limit = asCount(input.limit)
  return { used, limit, percent: ratioPercent(used, limit) }
}

/**
 * Derive the current billing period (monthly window).
 *
 * The share comes from `plan_used_pct` whenever upstream reports it: that is the
 * billing period's own figure, and it is the one the account is measured
 * against. Reconstructing it locally is where this parser used to go wrong —
 * `usage.charged_micros` is a *trailing 30-day* total, not the current period,
 * so using it as "this month" over-states the period whenever the period did
 * not start exactly 30 days ago. The order is therefore:
 *
 *   1. `plan_used_pct`, the period's own percentage;
 *   2. `usage.charged_micros` / `usage.cost_micros`, computed against the limit;
 *   3. `credits_included_micros - credits_remaining_micros`, a last resort that
 *      is wrong whenever gifted or extra balance is in play (`credits_remaining`
 *      can exceed the plan remaining), which the `usedFallback` flag records.
 *
 * `remainingMicros` follows the same choice, so the remaining-calls estimate
 * bounds against the same period the bar draws.
 *
 * @param {Record<string, unknown>} payload - the whole usage payload.
 * @returns {MonthWindow} the period.
 */
export function deriveMonth(payload) {
  const usage = isRecord(payload.usage) ? payload.usage : null
  const included = asMicros(payload.credits_included_micros)
  const balance = asMicros(payload.credits_remaining_micros)
  const charged = usage === null ? null : (asMicros(usage.charged_micros) ?? asMicros(usage.cost_micros))
  const periodEnd = parseInstant(payload.period_end)
  const reportedPercent = asNumber(payload.plan_used_pct)
  const percentFromUpstream = reportedPercent !== null && reportedPercent >= 0
  // Upstream's percentage is authoritative for the bar, and it also pins the
  // spend when the limit is known: round-tripping keeps "used" and "remaining"
  // describing the same period as the percentage.
  const usedFromPercent = percentFromUpstream && included !== null
    ? Math.round((reportedPercent / 100) * included)
    : null
  const usedFallback = !percentFromUpstream && charged === null
  const usedMicros = usedFromPercent !== null
    ? usedFromPercent
    : (charged !== null
      ? charged
      : (included !== null && balance !== null ? Math.max(0, included - balance) : null))
  const remainingMicros = included !== null && usedMicros !== null ? Math.max(0, included - usedMicros) : null
  return {
    usedMicros,
    limitMicros: included,
    remainingMicros,
    percent: percentFromUpstream ? reportedPercent : ratioPercent(usedMicros, included),
    resetsAt: periodEnd === null ? null : safeIso(periodEnd),
    usedFallback,
    percentFromUpstream,
  }
}

/**
 * Derive the trailing-30-day `usage` block.
 *
 * `cache_hit_pct` is taken as reported; when it is missing or not finite it is
 * recomputed from `cached_tokens / input_tokens`, and when neither is available
 * it stays null (the UI then hides the figure rather than showing 0%).
 *
 * @param {Record<string, unknown>} payload - the whole usage payload.
 * @returns {object | null} the statistics, or null when the payload has no `usage` block.
 */
export function deriveUsageStats(payload) {
  const usage = isRecord(payload.usage) ? payload.usage : null
  if (usage === null) return null
  const requests = asCount(usage.requests)
  const succeeded = asCount(usage.succeeded)
  const failed = asCount(usage.failed)
  const inputTokens = asCount(usage.input_tokens)
  const outputTokens = asCount(usage.output_tokens)
  const cachedTokens = asCount(usage.cached_tokens)
  const cacheWriteTokens = asCount(usage.cache_write_tokens)
  const costMicros = asMicros(usage.charged_micros) ?? asMicros(usage.cost_micros)
  const totalTokens = inputTokens === null && outputTokens === null
    ? null
    : (inputTokens ?? 0) + (outputTokens ?? 0)
  const reportedHit = asNumber(usage.cache_hit_pct)
  const computedHit = cachedTokens !== null && inputTokens !== null && inputTokens > 0
    ? (cachedTokens / inputTokens) * 100
    : null
  return {
    costMicros,
    requests,
    succeeded,
    failed,
    successPercent: succeeded !== null && requests !== null && requests > 0
      ? (succeeded / requests) * 100
      : null,
    inputTokens,
    outputTokens,
    totalTokens,
    cachedTokens,
    cacheWriteTokens,
    cacheHitPercent: reportedHit !== null && reportedHit >= 0 ? reportedHit : computedHit,
  }
}

/**
 * Normalize a `model_spend` field into `{ model: micros }`.
 *
 * OpenKodo does not publish this on `/api/plugin/usage` today (it belongs to the
 * console's session endpoint, which answers 401 to an API key). The parser
 * accepts either a map or an array of `{ model, cost_micros }` rows so that the
 * day the field appears, the panel renders it without a code change.
 *
 * @param {unknown} value - raw `model_spend`.
 * @returns {Map<string, number> | null} spend by model, or null when absent.
 */
export function readModelSpend(value) {
  const spend = new Map()
  if (isRecord(value)) {
    for (const [model, amount] of Object.entries(value)) {
      const micros = asMicros(amount)
      if (model !== '' && micros !== null) spend.set(model, micros)
    }
    return spend.size === 0 ? null : spend
  }
  if (Array.isArray(value)) {
    for (const row of value) {
      if (!isRecord(row)) continue
      const model = typeof row.model === 'string' ? row.model : null
      const micros = asMicros(row.cost_micros) ?? asMicros(row.spend_micros) ?? asMicros(row.charged_micros)
      if (model !== null && model !== '' && micros !== null) spend.set(model, micros)
    }
    return spend.size === 0 ? null : spend
  }
  return null
}

/**
 * Normalize a `model_limits` field into `{ model: micros }`.
 * @param {unknown} value - raw `model_limits`.
 * @returns {Map<string, number> | null} limit by model, or null when absent.
 */
export function readModelLimits(value) {
  const limits = new Map()
  if (isRecord(value)) {
    for (const [model, amount] of Object.entries(value)) {
      const micros = asMicros(amount)
      if (model !== '' && micros !== null) limits.set(model, micros)
    }
    return limits.size === 0 ? null : limits
  }
  if (Array.isArray(value)) {
    for (const row of value) {
      if (!isRecord(row)) continue
      const model = typeof row.model === 'string' ? row.model : null
      const micros = asMicros(row.limit_micros) ?? asMicros(row.credits_micros) ?? asMicros(row.limit)
      if (model !== null && model !== '' && micros !== null) limits.set(model, micros)
    }
    return limits.size === 0 ? null : limits
  }
  return null
}

/**
 * Derive per-model rows from the optional future fields.
 *
 * Each row's usable remainder is `min(model limit - model spend, plan month
 * remaining)`: a model with room left cannot be spent past the plan itself, so
 * `limitedByPlan` marks the rows the plan, not the model cap, is holding back.
 *
 * @param {Record<string, unknown>} payload - the whole usage payload.
 * @param {{ remainingMicros: number | null }} month - the derived month.
 * @returns {Array<ModelSpendRow> | null} rows, or null when neither field is present.
 */
export function deriveModels(payload, month) {
  const spend = readModelSpend(payload.model_spend)
  const limits = readModelLimits(payload.model_limits)
  if (spend === null && limits === null) return null
  const models = new Set([...(spend?.keys() ?? []), ...(limits?.keys() ?? [])])
  const planRemaining = month?.remainingMicros ?? null
  /** @type {ModelSpendRow[]} */
  const rows = []
  for (const model of [...models].sort((left, right) => left.localeCompare(right))) {
    const spentMicros = spend?.get(model) ?? null
    const limitMicros = limits?.get(model) ?? null
    const modelRemaining = limitMicros !== null && spentMicros !== null
      ? Math.max(0, limitMicros - spentMicros)
      : (limitMicros !== null ? limitMicros : null)
    const usableMicros = modelRemaining === null
      ? planRemaining
      : (planRemaining === null ? modelRemaining : Math.min(modelRemaining, planRemaining))
    rows.push({
      model,
      spentMicros,
      limitMicros,
      percent: ratioPercent(spentMicros, limitMicros),
      remainingMicros: modelRemaining,
      usableMicros,
      limitedByPlan: modelRemaining !== null && planRemaining !== null && planRemaining < modelRemaining,
    })
  }
  return rows
}

/**
 * Publish only the model rows the billing period actually used.
 * @param {Array<ModelSpendRow> | null} models - rows from {@link deriveModels}.
 * @param {boolean} usedOnly - whether to drop rows with no spend.
 * @returns {Array<ModelSpendRow> | null} the rows to render.
 */
export function filterModels(models, usedOnly) {
  if (models === null) return null
  if (!usedOnly) return models
  return models.filter(row => (row.spentMicros ?? 0) > 0)
}

/**
 * Derive the per-model 5h request windows, most-consumed first.
 *
 * Both shapes upstream has published are read: the `model_windows` array, and
 * the single `model_window` object that is all an older payload carries. The
 * array wins when it names anything, because it is the richer answer; the
 * single object is the fallback so a key on the old shape still shows its
 * guardrail.
 *
 * Upstream order is arbitrary and can be long; sorting by used share puts the
 * model that will hit its guardrail first at the top of the list, which is the
 * only row a reader needs at a glance.
 *
 * @param {unknown} value - raw `model_windows`.
 * @param {unknown} [fallback] - raw `model_window`, used when `value` names nothing.
 * @returns {Array<{ model: string, used: number | null, limit: number | null, percent: number }>} rows; empty when absent.
 */
export function deriveModelWindows(value, fallback) {
  const rows = []
  let source = Array.isArray(value) ? value : (isRecord(value) ? [value] : [])
  if (source.length === 0) source = isRecord(fallback) ? [fallback] : []
  for (const row of source) {
    if (!isRecord(row)) continue
    const model = typeof row.model === 'string' && row.model !== '' ? row.model : null
    if (model === null) continue
    const used = asCount(row.used)
    const limit = asCount(row.limit)
    rows.push({ model, used, limit, percent: ratioPercent(used, limit) })
  }
  // Ties fall back to the name so the list is stable across polls.
  rows.sort((left, right) => right.percent - left.percent || left.model.localeCompare(right.model))
  return rows
}

/**
 * Whether a value is a plain object.
 * @param {unknown} value - candidate.
 * @returns {value is Record<string, unknown>} true for a non-null, non-array object.
 */
export function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Mask an e-mail address so the account stays recognizable but no full address
 * leaves the Host: `someone@example.com` becomes `s***@example.com`.
 *
 * The upstream payload carries a plain `email` field; the panel shows only this
 * masked form, and the raw value is never copied into the snapshot.
 *
 * @param {unknown} value - candidate address.
 * @returns {string | null} the masked address, or null when absent or not an address.
 */
export function maskEmail(value) {
  if (typeof value !== 'string') return null
  const text = value.trim()
  const at = text.lastIndexOf('@')
  if (at <= 0 || at === text.length - 1) return null
  const local = text.slice(0, at)
  const domain = text.slice(at + 1)
  if (local === '' || domain === '') return null
  const head = local.slice(0, 1)
  return `${head}***@${domain}`
}

/**
 * Strip anything that must never leave the Host: API keys and e-mail addresses.
 *
 * Upstream text is untrusted and may echo the submitted credential; every
 * diagnostic that includes upstream output passes through here first.
 *
 * @param {unknown} text - any upstream or error text.
 * @returns {string} the text with credentials and addresses masked.
 */
export function redact(text) {
  const raw = typeof text === 'string' ? text : String(text ?? '')
  return raw
    .replace(/(ok_(?:live|test)_|sk-)[A-Za-z0-9_-]+/gu, '$1***')
    .replace(/\bBearer[:\s]+[^\s,;]+/giu, 'Bearer ***')
    .replace(/\b(api[_-]?key)\s*[=:]\s*[^\s,;]+/giu, '$1=***')
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+(?:\.[A-Za-z]{2,})?/gu, '***@***')
}

/**
 * Build the normalized snapshot the panel renders.
 *
 * @param {unknown} payload - the decoded usage payload.
 * @param {{ now?: number, thresholds?: { warnAt?: number, dangerAt?: number } }} [options] - clock and tones.
 * @returns {Snapshot} the snapshot; never throws on a partially-shaped payload.
 */
export function deriveSnapshot(payload, options = {}) {
  const source = isRecord(payload) ? payload : {}
  const thresholds = options.thresholds ?? {}
  const window5h = deriveWindow({
    used: source.cost_5h_micros,
    limit: source.credits_per_5h_micros,
    oldest: source.oldest_5h,
    spanMs: WINDOW_5H_MS,
    resetsAt: source.resets_5h_at,
    percent: source.window_5h_used_pct,
  })
  const window7d = deriveWindow({
    used: source.cost_7d_micros,
    limit: source.credits_per_week_micros,
    oldest: source.oldest_7d,
    spanMs: WINDOW_7D_MS,
    resetsAt: source.resets_7d_at,
    percent: source.window_7d_used_pct,
  })
  const month = deriveMonth(source)
  const usage = deriveUsageStats(source)
  const models = deriveModels(source, month)
  const perModelEnforced = typeof source.per_model_limits_enforced === 'boolean' ? source.per_model_limits_enforced : null
  const warnings = []
  if (!window5h.active) warnings.push('window5hInactive')
  if (!window7d.active) warnings.push('window7dInactive')
  if (month.usedFallback) warnings.push('monthUsedReconstructed')
  if (usage === null) warnings.push('usageMissing')
  return {
    apiVersion: asCount(source.api_version),
    plan: typeof source.plan === 'string' && source.plan !== '' ? source.plan : null,
    planCode: typeof source.plan_code === 'string' && source.plan_code !== '' ? source.plan_code : null,
    // Upstream reports `email`; only the masked form crosses the wire.
    emailMasked: maskEmail(source.email),
    balanceMicros: asMicros(source.credits_remaining_micros),
    includedMicros: asMicros(source.credits_included_micros),
    window5h: { ...window5h, tone: toneOf(window5h.percent, thresholds) },
    window7d: { ...window7d, tone: toneOf(window7d.percent, thresholds) },
    month: { ...month, tone: toneOf(month.percent, thresholds) },
    requests: {
      h5: deriveRequestWindow({ used: source.requests_5h, limit: source.requests_limit_5h }),
      // Upstream has not published a 7d request-limit field; read the aliases
      // below when one appears, otherwise stay null (the UI shows 0%, as before).
      d7: deriveRequestWindow({
        used: source.requests_7d,
        limit: asCount(source.requests_limit_7d) ?? asCount(source.requests_limit_week) ?? asCount(source.request_limit_7d) ?? asCount(source.requests_7d_limit),
      }),
    },
    modelWindows: deriveModelWindows(source.model_windows, source.model_window),
    usage,
    models,
    perModelLimitsEnforced: perModelEnforced,
    warnings,
  }
}
