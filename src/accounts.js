/**
 * Multi-account metadata for the OpenKodo panel.
 *
 * The shape follows the peer plugin's account model, trimmed to what this
 * read-only panel needs: an ordered list of accounts where the first one is the
 * current/default account. The list is metadata only — an id, a display name and
 * a credential reference (never the key). Keys live in the host credential
 * store, addressed by that reference.
 *
 * Legacy compatibility: when no accounts file exists the effective list is a
 * single virtual legacy account pointing at the configured `apiKeyEnv`
 * (default OPENKODO_API_KEY). Adding the first real account persists the list;
 * an empty or corrupt stored list falls back to that same legacy account so the
 * plugin never becomes unusable because of a damaged metadata file.
 *
 * @module dsh-openkodo/accounts
 */

import { randomBytes } from 'node:crypto'
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

import { DEFAULT_KEY_REF, dshHome } from './credentials.js'

/** Stored account document version. */
export const ACCOUNTS_VERSION = 1

/** Maximum number of managed accounts (borrowed from the peer plugin). */
export const MAX_ACCOUNTS = 20

/** File name inside `$DSH_HOME/openkodo-usage/`. */
export const ACCOUNTS_FILE = 'accounts.json'

/** Credential-reference prefix for accounts created by this plugin. */
export const ACCOUNT_REF_PREFIX = 'DSH_OPENKODO_ACCOUNT_'

/** Account display names are trimmed and bounded to this length. */
export const MAX_ACCOUNT_NAME_LENGTH = 80

const ACCOUNT_REF_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/u
const GENERATED_ID_PATTERN = /^[a-f0-9]{32}$/u

/**
 * Whether an account is the legacy/default reference row.
 * @param {{ id?: unknown } | null | undefined} account - account entry.
 * @returns {boolean} true for the legacy row.
 */
export function isLegacyAccount(account) {
  return !!account && typeof account === 'object' && typeof account.id === 'string' && account.id.startsWith('legacy:')
}

/**
 * The virtual legacy account for the configured reference.
 * @param {string} [legacyRef] - configured credential reference.
 * @returns {{ id: string, name: string, ref: string }} legacy account row.
 */
export function legacyAccountFor(legacyRef = DEFAULT_KEY_REF) {
  const ref = typeof legacyRef === 'string' && ACCOUNT_REF_PATTERN.test(legacyRef) ? legacyRef : DEFAULT_KEY_REF
  return { id: 'legacy:' + ref, name: '', ref }
}

/**
 * Validate and trim an account display name.
 * @param {unknown} value - raw name.
 * @returns {string | null} normalized name, or null when invalid.
 */
export function normalizeAccountName(value) {
  if (typeof value !== 'string') return null
  const name = value.trim()
  return name.length >= 1 && name.length <= MAX_ACCOUNT_NAME_LENGTH ? name : null
}

/**
 * Credential reference derived from a generated account id.
 * @param {string} id - 32 lowercase hex characters.
 * @returns {string} uppercase credential reference.
 */
export function accountRefForId(id) {
  return ACCOUNT_REF_PREFIX + id.toUpperCase()
}

/**
 * Generate a fresh account id (16 random bytes, 32 lowercase hex characters).
 * @returns {string} new id.
 */
export function newAccountId() {
  return randomBytes(16).toString('hex')
}

/**
 * Whether this plugin owns the credential behind an account and may delete it.
 * External/legacy references are never removed by account deletion.
 * @param {{ id?: unknown, ref?: unknown } | null | undefined} account - account row.
 * @returns {boolean} true only for generated, prefix-matched references.
 */
export function isOwnedAccount(account) {
  return !!account && typeof account === 'object' && typeof account.id === 'string' && typeof account.ref === 'string'
    && GENERATED_ID_PATTERN.test(account.id) && account.ref === accountRefForId(account.id)
}

/**
 * Normalize a stored accounts document.
 *
 * Returns null for an invalid document so callers can decide between a lenient
 * fallback (reads) and an explicit error (mutations must never overwrite a
 * corrupt file and lose accounts).
 *
 * @param {unknown} document - parsed JSON document.
 * @param {string} [legacyRef] - current configured legacy reference.
 * @returns {Array<{ id: string, name: string, ref: string }> | null} normalized accounts, or null when invalid.
 */
export function normalizeStoredAccounts(document, legacyRef = DEFAULT_KEY_REF) {
  const ref = typeof legacyRef === 'string' && ACCOUNT_REF_PATTERN.test(legacyRef) ? legacyRef : DEFAULT_KEY_REF
  if (document === null || typeof document !== 'object' || Array.isArray(document)) return null
  const doc = /** @type {{ version?: unknown, accounts?: unknown }} */ (document)
  if (doc.version !== ACCOUNTS_VERSION) return null
  if (!Array.isArray(doc.accounts) || doc.accounts.length === 0 || doc.accounts.length > MAX_ACCOUNTS) return null
  /** @type {Array<{ id: string, name: string, ref: string }>} */
  const out = []
  const ids = new Set()
  const refs = new Set()
  let sawLegacy = false
  for (const raw of doc.accounts) {
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return null
    const row = /** @type {{ id?: unknown, name?: unknown, ref?: unknown }} */ (raw)
    if (typeof row.id !== 'string' || typeof row.name !== 'string' || typeof row.ref !== 'string') return null
    const name = row.name.trim()
    if (name.length > MAX_ACCOUNT_NAME_LENGTH) return null
    if (!ACCOUNT_REF_PATTERN.test(row.ref)) return null
    if (row.id.startsWith('legacy:')) {
      if (sawLegacy) return null
      sawLegacy = true
      // The legacy row follows the configured apiKeyEnv even if config was edited
      // after the file was written, so it can never be orphaned by that edit.
      const account = { id: 'legacy:' + ref, name, ref }
      if (ids.has(account.id) || refs.has(account.ref)) return null
      out.push(account)
      ids.add(account.id)
      refs.add(account.ref)
      continue
    }
    if (!GENERATED_ID_PATTERN.test(row.id) || row.ref !== accountRefForId(row.id) || name === '') return null
    if (ids.has(row.id) || refs.has(row.ref)) return null
    out.push({ id: row.id, name, ref: row.ref })
    ids.add(row.id)
    refs.add(row.ref)
  }
  return out
}

/**
 * File-system hooks, overridable in tests.
 * @typedef {{ readFile?: (...args: any[]) => Promise<any>, mkdir?: (...args: any[]) => Promise<any>, writeFile?: (...args: any[]) => Promise<any>, rename?: (...args: any[]) => Promise<any>, unlink?: (...args: any[]) => Promise<any> }} AccountFsHooks
 */

/**
 * Create the accounts metadata store for one plugin instance.
 *
 * `list()` is lenient (missing/corrupt file → single legacy account) and is used
 * on the polling path. `load()` is strict for mutations: it distinguishes a
 * never-written legacy profile from a damaged file, so a write can never silently
 * discard the other accounts. `save()` is atomic (temp sibling + rename).
 *
 * @param {{ path?: string | (() => string), legacyRef?: string | (() => string), env?: NodeJS.ProcessEnv, fs?: AccountFsHooks }} [options] - store inputs.
 * @returns {{ list: () => Promise<Array<{ id: string, name: string, ref: string }>>, load: () => Promise<{ accounts: Array<{ id: string, name: string, ref: string }>, persisted: boolean }>, save: (accounts: Array<{ id: string, name: string, ref: string }>) => Promise<boolean>, path: () => string }} store.
 */
export function createAccountStore(options = {}) {
  const fs = options.fs ?? { mkdir, readFile, rename, unlink, writeFile }
  const rawLegacy = typeof options.legacyRef === 'function' ? options.legacyRef : () => options.legacyRef
  const resolveLegacyRef = () => {
    const value = rawLegacy()
    return typeof value === 'string' && ACCOUNT_REF_PATTERN.test(value) ? value : DEFAULT_KEY_REF
  }
  const resolvePath = () => {
    if (typeof options.path === 'function') return options.path()
    if (typeof options.path === 'string' && options.path !== '') return options.path
    return join(dshHome(options.env ?? process.env), 'openkodo-usage', ACCOUNTS_FILE)
  }

  const readRaw = async () => {
    const path = resolvePath()
    let text
    try {
      text = await fs.readFile(path, 'utf8')
    } catch (error) {
      if (error && error.code === 'ENOENT') return { status: 'missing' }
      return { status: 'error', error }
    }
    try {
      return { status: 'ok', parsed: JSON.parse(text) }
    } catch {
      return { status: 'invalid' }
    }
  }

  const list = async () => {
    const raw = await readRaw()
    if (raw.status === 'ok') {
      const accounts = normalizeStoredAccounts(raw.parsed, resolveLegacyRef())
      if (accounts !== null) return accounts
    }
    return [legacyAccountFor(resolveLegacyRef())]
  }

  const load = async () => {
    const raw = await readRaw()
    if (raw.status === 'missing') return { accounts: [legacyAccountFor(resolveLegacyRef())], persisted: false }
    if (raw.status === 'ok') {
      const accounts = normalizeStoredAccounts(raw.parsed, resolveLegacyRef())
      if (accounts !== null) return { accounts, persisted: true }
      throw Object.assign(new Error('The account data file is invalid'), { code: 'accounts-unreadable' })
    }
    if (raw.status === 'invalid') throw Object.assign(new Error('The account data file is not valid JSON'), { code: 'accounts-unreadable' })
    throw Object.assign(new Error('The account data file could not be read: ' + String(raw.error?.message ?? raw.error)), { code: 'accounts-unreadable' })
  }

  const save = async (accounts) => {
    const path = resolvePath()
    const removeTemp = typeof fs.unlink === 'function' ? fs.unlink : unlink
    let temp = null
    try {
      const document = JSON.stringify({ version: ACCOUNTS_VERSION, accounts }, null, 2) + '\n'
      await fs.mkdir(dirname(path), { recursive: true })
      temp = `${path}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`
      await fs.writeFile(temp, document, 'utf8')
      await fs.rename(temp, path)
      return true
    } catch {
      if (temp !== null) {
        try { await removeTemp(temp) } catch { /* best-effort cleanup */ }
      }
      return false
    }
  }

  return { list, load, save, path: resolvePath }
}
