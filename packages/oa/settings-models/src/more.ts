/**
 * What a provider's settings file has besides the fields the page shows, as text: TOML for Codex, a JSON object for the
 * others. No key may be in it: it is written into configuration files as it is.
 * @module @openatelier/settings-models/more
 */
import { parse } from 'smol-toml'
import type { CliKind } from './types.ts'

/** The fields of a JSON object or a TOML table. */
export type Fields = Readonly<Record<string, unknown>>
/** Where a value stands: the names and places that lead to it. */
export type Path = readonly (string | number)[]

/** What stands for the hidden part of a key. */
export const HIDDEN = '•'
const HIDDEN_KEY = HIDDEN.repeat(8)

/**
 * @param value - any value out of a settings file.
 * @returns whether it has fields.
 */
export function isFields(value: unknown): value is Fields {
  return typeof value === 'object' && value !== null && !Array.isArray(value) && !(value instanceof Date)
}

/**
 * Read such a text.
 * @param kind - what the CLI is.
 * @param text - the text; absent for nothing besides.
 * @returns its fields.
 * @throws when it is not of the form the CLI's file has.
 */
export function fieldsOfMore(kind: CliKind, text: string | undefined): Fields {
  if (text === undefined || text.trim() === '') return {}
  const value: unknown = kind === 'codex' ? parse(text) : JSON.parse(text)
  if (!isFields(value)) throw /* plain-error: Told as a fault of the file. */ new TypeError('Not an object')
  return value
}

/**
 * Write fields as such a text.
 * @param fields - the fields.
 * @returns a JSON object; undefined for no fields.
 */
export function moreOf(fields: Fields): string | undefined {
  return Object.keys(fields).length === 0 ? undefined : JSON.stringify(fields)
}

/** Names whose value is another name: a variable, or a program that tells the key. */
const NAMES_ONE = /(?:env|env_vars?|env_key|Helper|Refresh|Export)$/
const VARIABLE_TABLES: ReadonlySet<unknown> = new Set(['env_http_headers', 'env_vars'])
const SECRET_WORDS: ReadonlySet<string> = new Set(['secret', 'password', 'passwd', 'passphrase', 'authorization', 'cookie', 'apikey'])
const SECRET_ENDS: ReadonlySet<string> = new Set(['key', 'token'])
/** What a header with a key begins with, how the keys many services give look, and an address with a password in it. */
const SECRET_VALUES: readonly RegExp[] = [
  /(?:^|[\s"'=:])(?:Bearer|Basic)\s+[\w.~+/=-]{8,}/,
  /(?:^|[\s"'=:])(?:sk|rk|pk|ghp|gho|ghs|glpat|xox[abps]|github_pat|hf|npm)[-_][\w-]{12,}/,
  /(?:^|[\s"'=:])(?:AIza[\w-]{20,}|AKIA[A-Z0-9]{12,})/, /:\/\/[^\s/:@]+:[^\s/@]+@/,
]

function wordsIn(name: string): string[] {
  return name.replaceAll(/([a-z\d])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z\d]+/).filter(word => word !== '')
}

/** Whether the name of a setting says that its value is a key. Settings have many names with `key` or `token` that do not. */
function isSecretSetting(name: string): boolean {
  if (NAMES_ONE.test(name)) return false
  const words = wordsIn(name)
  const isApiKey = words.some((word, index) => word === 'api' && words[index + 1] === 'key')
  return isApiKey || words.some(word => SECRET_WORDS.has(word)) || SECRET_ENDS.has(words.at(-1) ?? '')
}

function isSecretAt(path: Path, value: string): boolean {
  if (value.trim() === '') return false
  if (SECRET_VALUES.some(pattern => pattern.test(value))) return true
  const name = path.findLast(step => typeof step === 'string') ?? ''
  return !path.some(step => VARIABLE_TABLES.has(step)) && isSecretSetting(name)
}

/**
 * Find the keys in what a settings file has besides.
 * @param value - its fields, or a part of them.
 * @param path - where that part stands.
 * @returns where each key stands, and the key.
 */
export function secretsIn(value: unknown, path: Path = []): readonly { readonly path: Path; readonly value: string }[] {
  if (typeof value === 'string') return isSecretAt(path, value) ? [{ path, value }] : []
  if (Array.isArray(value)) return value.flatMap((item, index) => secretsIn(item, [...path, index]))
  return isFields(value) ? Object.entries(value).flatMap(([name, item]) => secretsIn(item, [...path, name])) : []
}

/**
 * Hide the keys someone wrote into a settings file by hand, before it is told to a window.
 * @param kind - what the CLI is.
 * @param text - what the file has besides.
 * @returns the text without them; undefined for one that cannot be read.
 */
export function withoutSecrets(kind: CliKind, text: string | undefined): string | undefined {
  try {
    const secrets = secretsIn(fieldsOfMore(kind, text))
    return secrets.reduce((shown, { value }) => shown?.replaceAll(JSON.stringify(value).slice(1, -1), HIDDEN_KEY), text)
  } catch {
    // The connection is told to be misconfigured; its text may hold anything.
    return undefined
  }
}
