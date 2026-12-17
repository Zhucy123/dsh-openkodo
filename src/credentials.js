/**
 * Where the OpenKodo API key comes from.
 *
 * Resolution order (first hit wins), each layer reporting its own `source` so
 * the panel can say where the key came from without ever showing it:
 *
 *   1. `config`  the plugin's own `apiKey` field — an explicit, deliberate entry.
 *   2. `record`  a plugin-owned credential record (`apiKeyRecord`, `<owner>/<id>`).
 *   3. `ref`     a credential reference (`apiKeyEnv`, default `OPENKODO_API_KEY`),
 *                which is exactly the key DSH's OpenKodo model provider already
 *                uses, resolved through the mounted credential store.
 *   4. `file`    the same reference read straight out of
 *                `$DSH_HOME/.credentials.yaml` `refs:` when no store is mounted.
 *   5. `env`     the same reference read from the process environment.
 *
 * A value never leaves this module as anything but the credential itself, and
 * every consumer is required to redact before logging. Nothing here writes,
 * prints, or caches the key beyond the in-memory resolution.
 *
 * @module dsh-openkodo/credentials
 */

import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'

/** The reference DSH's OpenKodo provider uses by default. */
export const DEFAULT_KEY_REF = 'OPENKODO_API_KEY'

/** Shape check only: OpenKodo live keys are `ok_live_…`; other forms are still accepted. */
const KEY_PATTERN = /^\S+$/u

/**
 * Trim and validate one candidate key.
 * @param {unknown} value - raw candidate.
 * @returns {string | null} the key, or null when blank or unrepresentable in a header.
 */
export function normalizeKey(value) {
  if (typeof value !== 'string') return null
  const key = value.trim()
  if (key === '' || !KEY_PATTERN.test(key)) return null
  // eslint-disable-next-line no-control-regex -- a header value cannot carry control bytes
  if (/[\u0000-\u001f\u007f]/u.test(key)) return null
  return key
}

/**
 * The DSH home directory, as `$DSH_HOME` or `~/.dsh`.
 * @param {NodeJS.ProcessEnv} [env] - environment to read.
 * @returns {string} an absolute directory path.
 */
export function dshHome(env = process.env) {
  const configured = env?.DSH_HOME
  return typeof configured === 'string' && configured.trim() !== '' ? configured : join(homedir(), '.dsh')
}

/**
 * Read `refs.<name>` out of a `.credentials.yaml` document.
 *
 * The file is small, and the only shape needed here is the flat `refs:` map,
 * so this is a line scan rather than a YAML dependency: a `refs:` line opens
 * the map, a less-indented line closes it, and `NAME: value` entries are read
 * with single or double quotes stripped. A record elsewhere in the file can
 * never be mistaken for a ref because the map ends at the next top-level key.
 *
 * @param {string} text - the file's contents.
 * @param {string} name - the reference name.
 * @returns {string | null} the value, or null when the map or name is absent.
 */
export function readRefFromYaml(text, name) {
  if (typeof text !== 'string' || text === '') return null
  let inside = false
  let refsIndent = -1
  for (const line of text.split(/\r?\n/u)) {
    if (line.trim() === '' || line.trim().startsWith('#')) continue
    const indent = line.length - line.trimStart().length
    const trimmed = line.trim()
    if (!inside) {
      if (trimmed === 'refs:') { inside = true; refsIndent = indent }
      continue
    }
    if (indent <= refsIndent) { inside = false; continue }
    const match = /^([A-Za-z_][A-Za-z0-9_]*)\s*:\s*(.*)$/u.exec(trimmed)
    if (match === null || match[1] !== name) continue
    let value = match[2].trim()
    if (value.startsWith('#')) return null
    const quoted = /^'(.*)'$/u.exec(value) ?? /^"(.*)"$/u.exec(value)
    if (quoted !== null) value = quoted[1]
    else {
      const comment = value.search(/\s#/u)
      if (comment >= 0) value = value.slice(0, comment)
    }
    return normalizeKey(value)
  }
  return null
}

/**
 * Build the credential resolver for one plugin instance.
 *
 * @param {object} options - resolver inputs.
 * @param {() => { apiKey?: string, apiKeyRecord?: string, apiKeyEnv?: string }} options.currentConfig - latest effective config.
 * @param {{ get: (service: string) => any }} options.ctx - plugin context, for the optional services.
 * @param {(path: string) => Promise<string>} [options.readText] - file reader; overridable for tests.
 * @param {NodeJS.ProcessEnv} [options.env] - environment; overridable for tests.
 * @returns {{ resolve: () => Promise<{ key: string, source: string } | null>, describe: () => Promise<{ configured: boolean, source: string | null }>, resolveRef: (refName: string) => Promise<{ key: string, source: string } | null>, describeRef: (refName: string) => Promise<{ configured: boolean, source: string | null }> }} the resolver.
 */
export function createCredentialResolver(options) {
  const readText = options.readText ?? (path => readFile(path, 'utf8'))
  const env = options.env ?? process.env

  const fromStore = async (refName) => {
    const credentials = options.ctx.get('credentials')
    if (credentials === undefined || credentials === null) return null
    const value = await credentials.resolve(refName)
    const key = normalizeKey(value?.value)
    return key === null ? null : { key, source: 'ref' }
  }

  const fromRecord = async (recordId) => {
    const credentials = options.ctx.get('credentials')
    if (credentials === undefined || credentials === null) return null
    if (credentials.readRecord === undefined) return null
    const record = await credentials.readRecord(recordId)
    const payload = record?.payload
    const key = normalizeKey(payload?.apiKey ?? payload?.api_key ?? payload?.token)
    return key === null ? null : { key, source: 'record' }
  }

  const fromFile = async (refName) => {
    try {
      const text = await readText(join(dshHome(env), '.credentials.yaml'))
      const key = readRefFromYaml(text, refName)
      return key === null ? null : { key, source: 'file' }
    } catch {
      // A missing or unreadable store is simply one layer that has nothing.
      return null
    }
  }

  /**
   * Resolve one explicit credential reference through the same layers a legacy
   * account uses (host credential store, then .credentials.yaml refs, then env).
   * Multi-account rows never consult the legacy literal/record config fields.
   * @param {string} refName - credential reference name.
   * @returns {Promise<{ key: string, source: string } | null>} the key and which layer supplied it.
   */
  const resolveRef = async (refName) => {
    const ref = typeof refName === 'string' && refName.trim() !== '' ? refName.trim() : DEFAULT_KEY_REF
    const storedHit = await fromStore(ref)
    if (storedHit !== null) return storedHit
    const filed = await fromFile(ref)
    if (filed !== null) return filed
    const fromEnv = normalizeKey(env?.[ref])
    if (fromEnv !== null) return { key: fromEnv, source: 'env' }
    return null
  }

  const resolve = async () => {
    const config = options.currentConfig() ?? {}
    const literal = normalizeKey(config.apiKey)
    if (literal !== null) return { key: literal, source: 'config' }
    const recordId = typeof config.apiKeyRecord === 'string' ? config.apiKeyRecord.trim() : ''
    if (recordId !== '') {
      const hit = await fromRecord(recordId)
      if (hit !== null) return hit
    }
    const refName = typeof config.apiKeyEnv === 'string' && config.apiKeyEnv.trim() !== ''
      ? config.apiKeyEnv.trim()
      : DEFAULT_KEY_REF
    return resolveRef(refName)
  }

  const describe = async () => {
    try {
      const hit = await resolve()
      return hit === null ? { configured: false, source: null } : { configured: true, source: hit.source }
    } catch {
      return { configured: false, source: null }
    }
  }

  const describeRef = async (refName) => {
    try {
      const hit = await resolveRef(refName)
      return hit === null ? { configured: false, source: null } : { configured: true, source: hit.source }
    } catch {
      return { configured: false, source: null }
    }
  }

  return { resolve, describe, resolveRef, describeRef }
}
