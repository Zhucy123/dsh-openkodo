/**
 * Local usage history: a bounded ring of snapshots, kept on disk.
 *
 * This is the thing none of the comparable plugins do. They all read the current
 * snapshot and forget it, so "was I at 40% this time yesterday?" is unanswerable.
 * A few hundred small records solve that without a database, a schema migration,
 * or a new dependency.
 *
 * Design rules, each of which is a deliberate choice:
 *   - **Bounded by design.** A fixed number of slots, oldest overwritten first, so
 *     the file cannot grow without limit and no cleanup task is needed.
 *   - **Sampled, not logged.** One record per distinct sampling instant, so a
 *     60-second poll does not turn into 1440 rows a day of the same number.
 *   - **Written atomically.** A crash mid-write must not leave a truncated file
 *     that fails to parse on the next start.
 *   - **Readable and disposable.** Plain JSON; deleting the file is a supported
 *     way to reset the history, and a corrupt file is discarded rather than
 *     repaired.
 *   - **No secrets.** Only the derived numbers are stored, never a key, an
 *     address, or an upstream payload.
 *
 * @module dsh-openkodo/history
 */

import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'

/** How many samples are kept. About two days at the default 60s poll. */
export const HISTORY_CAPACITY = 2880

/** The file format version; a stored file with another version is discarded. */
export const HISTORY_VERSION = 1

/**
 * The minimum gap between two stored samples.
 *
 * Polling every 60 seconds would otherwise store 1440 near-identical rows a day.
 * Five minutes keeps a full day in 288 slots, which is what makes the capacity
 * above cover several days rather than one.
 */
export const HISTORY_MIN_GAP_MS = 5 * 60 * 1000

/**
 * One stored history sample.
 * @typedef {{ at: number, balance: number | null, monthUsed: number | null, monthLimit: number | null, h5Percent: number | null, d7Percent: number | null }} HistorySample
 */

/**
 * File-system hooks writeHistory falls back to when a hook is absent.
 * @typedef {{ readFile?: (...args: any[]) => Promise<any>, mkdir?: (...args: any[]) => Promise<any>, writeFile?: (...args: any[]) => Promise<any>, rename?: (...args: any[]) => Promise<any>, unlink?: (...args: any[]) => Promise<any> }} HistoryFsHooks
 */

/**
 * Reduce a response to the handful of numbers worth remembering.
 *
 * A record is small on purpose: it is read back for a sparkline and for
 * "how much did I use today", not to reconstruct the whole payload.
 *
 * @param {{ snapshot?: { balanceMicros?: number | null, month?: { usedMicros?: number | null, limitMicros?: number | null } | null, window5h?: { percent?: number | null } | null, window7d?: { percent?: number | null } | null } | null } | null} body - the summary response the Host just produced.
 * @param {number} at - sampling instant, epoch milliseconds.
 * @returns {HistorySample | null} the record, or null when there is nothing worth storing.
 */
export function sampleOf(body, at) {
  if (typeof body !== 'object' || body === null) return null
  const snapshot = body.snapshot
  if (typeof snapshot !== 'object' || snapshot === null) return null
  const num = (value) => (typeof value === 'number' && Number.isFinite(value) ? value : null)
  const balance = num(snapshot.balanceMicros)
  if (balance === null) return null
  return {
    at,
    balance,
    // The month figure is the one that measures consumption; the rolling windows
    // only say how close to a burst limit the account currently is.
    monthUsed: num(snapshot.month && snapshot.month.usedMicros),
    monthLimit: num(snapshot.month && snapshot.month.limitMicros),
    h5Percent: num(snapshot.window5h && snapshot.window5h.percent),
    d7Percent: num(snapshot.window7d && snapshot.window7d.percent),
  }
}

/**
 * Whether a new sample should be stored.
 *
 * Two reasons to skip: the previous sample is too recent (polling noise), or the
 * balance is unchanged (the account is idle, and a flat line is one row, not a
 * thousand). The second rule is what keeps an idle machine's history readable.
 *
 * @param {Array<HistorySample>} samples - existing samples, oldest first.
 * @param {HistorySample | null} next - the candidate record.
 * @param {number} [minGapMs] - the sampling floor.
 * @returns {boolean} whether to store it.
 */
export function shouldRecord(samples, next, minGapMs = HISTORY_MIN_GAP_MS) {
  if (next === null || next === undefined) return false
  if (!Array.isArray(samples) || samples.length === 0) return true
  const last = samples[samples.length - 1]
  if (typeof last.at !== 'number') return true
  if (next.at - last.at < minGapMs) return false
  // An unchanged balance repeated for an hour is noise; keep exactly one.
  return last.balance !== next.balance
}

/**
 * Append a sample to a bounded ring.
 *
 * @param {Array<HistorySample>} samples - existing samples, oldest first.
 * @param {HistorySample} next - the record to append.
 * @param {number} [capacity] - how many to keep.
 * @returns {Array<HistorySample>} the new list; the input is not modified.
 */
export function appendSample(samples, next, capacity = HISTORY_CAPACITY) {
  const list = Array.isArray(samples) ? samples.slice() : []
  list.push(next)
  // Drop from the front so the newest sample always survives.
  return list.length > capacity ? list.slice(list.length - capacity) : list
}

/**
 * Derive what changed over a span of samples.
 *
 * @param {Array<HistorySample>} samples - samples, oldest first.
 * @param {number} now - current instant, so "today" means the reader's today.
 * @param {{ startOfDay: (ms: number) => number }} clock - day boundary provider.
 * @returns {{ samples: number, from: number, to: number, spentAll: number | null, spentToday: number | null, balance: number | null, series: Array<{ at: number, balance: number | null }> } | null} the deltas, or null with fewer than two samples.
 */
export function deriveTrend(samples, now, clock) {
  if (!Array.isArray(samples) || samples.length < 2) return null
  const first = samples[0]
  const last = samples[samples.length - 1]
  const spentSince = (fromMs) => {
    // The month-used figure only grows, so the delta between two samples is what
    // was spent in between; a reset would show as a negative, which reads as 0.
    const before = samples.filter(s => s.at >= fromMs)
    if (before.length < 2) return null
    const start = before[0]
    const end = before[before.length - 1]
    if (typeof start.monthUsed !== 'number' || typeof end.monthUsed !== 'number') return null
    const delta = end.monthUsed - start.monthUsed
    return Number.isFinite(delta) && delta >= 0 ? delta : null
  }
  const dayStart = clock.startOfDay(now)
  return {
    samples: samples.length,
    from: first.at,
    to: last.at,
    // The whole retained span, and just today, because those are the two spans a
    // user actually asks about.
    spentAll: spentSince(first.at),
    spentToday: spentSince(dayStart),
    balance: typeof last.balance === 'number' ? last.balance : null,
    // A sparkline is cheap to ship and expensive to derive twice.
    series: samples.slice(-120).map(s => ({ at: s.at, balance: s.balance })),
  }
}

/**
 * Read the stored history.
 *
 * A missing file is an empty history; an unreadable or corrupt one is also empty,
 * because losing the history must never break the reading that produced it.
 *
 * @param {string} path - the history file.
 * @param {HistoryFsHooks} [fs] - file-system hooks, overridable for tests.
 * @returns {Promise<Array<HistorySample>>} the samples, oldest first.
 */
export async function readHistory(path, fs = { readFile }) {
  let text
  try {
    text = await fs.readFile(path, 'utf8')
  } catch {
    return []
  }
  try {
    const parsed = JSON.parse(text)
    if (parsed === null || typeof parsed !== 'object' || parsed.version !== HISTORY_VERSION) return []
    if (!Array.isArray(parsed.samples)) return []
    return /** @type {any[]} */ (parsed.samples)
      .filter(s => typeof s === 'object' && s !== null && Number.isFinite(s.at))
      .map(s => ({
        ...s,
        balance: typeof s.balance === 'number' && Number.isFinite(s.balance) ? s.balance : null,
        monthUsed: typeof s.monthUsed === 'number' && Number.isFinite(s.monthUsed) ? s.monthUsed : null,
      }))
      .slice(-HISTORY_CAPACITY)
  } catch {
    // A truncated or hand-edited file is discarded rather than repaired: the next
    // successful read starts a clean history.
    return []
  }
}

/**
 * Write the history atomically.
 *
 * Write to a sibling temp file, then rename: a crash leaves either the old file
 * or the new one, never a half-written one.
 *
 * @param {string} path - the history file.
 * @param {Array<HistorySample>} samples - samples, oldest first.
 * @param {HistoryFsHooks} [fs] - file-system hooks, overridable for tests.
 * @returns {Promise<boolean>} whether the write succeeded.
 */
export async function writeHistory(path, samples, fs = { mkdir, writeFile, rename, unlink }) {
  const removeTemp = typeof fs.unlink === 'function' ? fs.unlink : unlink
  let temp = null
  try {
    const document = JSON.stringify({ version: HISTORY_VERSION, samples })
    temp = `${path}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`
    await fs.mkdir(dirname(path), { recursive: true })
    await fs.writeFile(temp, document, 'utf8')
    await fs.rename(temp, path)
    return true
  } catch {
    // A circular reference, a read-only or full disk must not surface as a usage failure.
    if (temp !== null) {
      try { await removeTemp(temp) } catch { /* best-effort cleanup */ }
    }
    return false
  }
}
