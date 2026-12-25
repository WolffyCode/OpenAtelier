/**
 * The settings file of a provider as the page shows it: made from what is filled in, and read back into it. What the page
 * has no field for stays in the file as it is.
 * @module
 */
import { stringify } from 'smol-toml'
import {
  addressVariable, aliasVariables, families, familyModels, keyVariables, type ModelAliases, modelVariable, modePermission,
  settingsKeys as claudeKeys, takesWindow, windowVariable,
} from '@openatelier/agent-claude/settings-file'
import { keyVariable as codexKeyVariable, modeKeys, providerId, settingsKeys as codexKeys, wireApi } from '@openatelier/agent-codex/settings-file'
import { MODEL_KEYS, OWN_MODEL_KEYS, OWN_PROVIDER_KEYS, PROVIDER_KEYS } from '../deepseek-keys.ts'
import { type Fields, fieldsOfMore, HIDDEN, isFields, moreOf, type Path, secretsIn } from '../more.ts'
import { DEEPSEEK_OWN, inOrder, isVariableName, strengthsOf, tokensOf } from '../rules.ts'
import type { Protocol, ProviderModel, ProviderVariable } from '../types.ts'
import { lineInJson, lineInToml, readJson, readToml, type FormFault } from './file-text.ts'
import { type Draft, type ModelRow, PROTOCOLS, type ProviderForm, rowOf } from './form.ts'

/** What keeps a file from being saved. */
export interface FileProblem {
  readonly line: number
  readonly why: FormFault | 'object' | 'list' | 'choice' | 'number' | 'modelId' | 'modelTwice' | 'text' | 'variable' | 'masked' | 'secret'
  /** The setting it is about. */
  readonly name?: string
  /** What it can be. */
  readonly choices?: string
}

/** A setting that is kept and does nothing: the CLI does not know it, the conversation's mode decides it, or the fields above do. */
export interface FileNotice {
  readonly line: number
  readonly name: string
  readonly why: 'unknown' | 'mode' | 'fixed'
}

/** What is said in the file of its own lines. */
export interface FileWords {
  readonly window: string
  readonly key: string
}

/** What a file says of the fields above it, or what is wrong with it. */
export type FileReading = { readonly draft: Partial<Draft> } | { readonly problem: FileProblem }

/** Thrown while a file is read and caught where that began, so that each value is only checked where it is taken. */
class Misfit extends /* plain-error: Never leaves this module; readFile tells it as the file's problem. */ Error {
  constructor(readonly path: Path, readonly why: FileProblem['why'], readonly choices?: readonly string[]) {
    super(why)
  }
}

const EDGE = 4
const HIDDEN_PART = HIDDEN.repeat(11)

/** A key as it is shown: by its ends, and not at all when it is short. */
function maskOf(key: string): string {
  return key.length < HIDDEN_PART.length + EDGE ? HIDDEN_PART : `${key.slice(0, EDGE)}${HIDDEN_PART}${key.slice(-EDGE)}`
}

function shownKey({ key, draft: { newKey = '', isKeyCleared } }: ProviderForm): string {
  if (isKeyCleared) return ''
  if (newKey !== '') return maskOf(newKey)
  return key.isStored ? key.preview ?? HIDDEN_PART : ''
}

/** The shown form of a key stands for the key; a part of it does not. */
function readKey(form: ProviderForm, value: string, path: Path): Partial<Draft> {
  if (value === shownKey(form)) return {}
  if (value.includes(HIDDEN)) throw new Misfit(path, 'masked')
  return { newKey: value, isKeyCleared: false }
}

function without(fields: Fields, names: readonly string[]): Record<string, unknown> {
  return Object.fromEntries(Object.entries(fields).filter(([name]) => !names.includes(name)))
}

function textAt(fields: Fields, name: string, path: Path = [name]): string {
  const value = fields[name]
  if (value === undefined) return ''
  if (typeof value !== 'string') throw new Misfit(path, 'text')
  return value
}

function fieldsAt(fields: Fields, name: string, path: Path = [name]): Fields {
  const value = fields[name]
  if (value === undefined) return {}
  if (!isFields(value)) throw new Misfit(path, 'object')
  return value
}

function countAt(fields: Fields, name: string, path: Path): string {
  const value = fields[name]
  if (value === undefined) return ''
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) throw new Misfit(path, 'number')
  return String(value)
}

/** The number of tokens in the table, or what was typed there while that is none. */
function windowOf({ window }: ModelRow): number | undefined {
  const count = tokensOf(window)
  return count === undefined || Number.isNaN(count) ? undefined : count
}

function namedRows({ rows }: Draft): readonly ModelRow[] {
  return rows.filter(({ id, isOn }) => id.trim() !== '' && isOn)
}

function firstRow(draft: Draft, window: string): Partial<Draft> {
  const [first] = namedRows(draft)
  if (first === undefined || String(windowOf(first) ?? '') === window) return {}
  return { rows: draft.rows.map(row => (row === first ? { ...row, window } : row)) }
}

// Claude Code: settings.json

function claudeFields(form: ProviderForm): Fields {
  const { draft } = form
  const { variables, more } = draft
  const [first] = namedRows(draft)
  const env: Record<string, string> = {}
  if (draft.way === 'address') {
    const { address, fallbackModel, aliases, keyVariable } = draft
    const model = fallbackModel.trim() === '' ? first?.id.trim() : fallbackModel.trim()
    env[addressVariable] = address
    env[keyVariable] = shownKey(form)
    if (model !== undefined) env[modelVariable] = model
    const window = first === undefined || !takesWindow(first.id) ? undefined : windowOf(first)
    if (window !== undefined) env[windowVariable] = String(window)
    const named = familyModels({ aliases, fallbackModel: model, models: namedRows(draft) })
    for (const family of [...families, 'subagent'] as const) {
      const alias = named[family]
      if (alias !== undefined) env[aliasVariables[family]] = alias
    }
  }
  for (const { name, value } of variables) if (name !== '') env[name] = value
  return { ...Object.keys(env).length === 0 ? {} : { env }, ...fieldsOfMore('claude', more) }
}

/** Every name of a family stands in the file; the ones that only follow the models above are not the user's own. */
function readAliases(draft: Draft, env: Fields, fallbackModel: string | undefined): ModelAliases {
  const models = namedRows(draft)
  const followed = (model: string | undefined): ModelAliases => familyModels({ fallbackModel: model, models })
  const before = followed(draft.fallbackModel.trim() === '' ? undefined : draft.fallbackModel.trim())
  const now = followed(fallbackModel)
  const found = Object.entries(aliasVariables).flatMap(([name, variable]) => {
    const alias = name as keyof ModelAliases
    const model = env[variable]
    if (typeof model !== 'string' || model === '') return []
    const isFollowed = alias !== 'subagent' && (model === before[alias] || model === now[alias])
    return draft.aliases[alias] === undefined && isFollowed ? [] : [[alias, model]]
  })
  return Object.fromEntries(found) as ModelAliases
}

function readVariables({ variables }: Draft, env: Fields): ProviderVariable[] {
  return Object.entries(env).map(([name, value]) => {
    const path = ['env', name]
    if (!isVariableName(name)) throw new Misfit(path, 'variable')
    const text = typeof value === 'number' || typeof value === 'boolean' ? String(value) : value
    if (typeof text !== 'string') throw new Misfit(path, 'text')
    const known = variables.find(variable => variable.name === name && variable.value === text)
    if (known !== undefined) return known
    if (text.includes(HIDDEN)) throw new Misfit(path, 'masked')
    return { name, value: text, isStored: false }
  })
}

function readClaude(form: ProviderForm, fields: Fields): Partial<Draft> {
  const { draft } = form
  const env = fieldsAt(fields, 'env')
  fieldsAt(fields, 'permissions')
  const more = moreOf(without(fields, ['env'])) ?? ''
  if (draft.way !== 'address') return { more, variables: readVariables(draft, env) }
  const keyVariable = keyVariables.find(name => env[name] !== undefined) ?? keyVariables[0]
  const [first] = namedRows(draft)
  const model = textAt(env, modelVariable, ['env', modelVariable])
  const isFollowed = model === '' || model === first?.id && draft.fallbackModel.trim() === ''
  const fallbackModel = isFollowed ? '' : model
  const { [windowVariable]: held = '' } = env
  const window = typeof held === 'number' ? String(held) : held
  if (typeof window !== 'string' || window !== '' && !/^[1-9]\d*$/.test(window)) throw new Misfit(['env', windowVariable], 'number')
  const isSized = first !== undefined && takesWindow(first.id)
  const known = [
    addressVariable, keyVariable, modelVariable, ...isSized ? [windowVariable] : [], ...Object.values(aliasVariables),
  ]
  return {
    address: textAt(env, addressVariable, ['env', addressVariable]), keyVariable, fallbackModel,
    aliases: readAliases(draft, env, isFollowed ? undefined : model), ...isSized ? firstRow(draft, window) : {},
    ...readKey(form, textAt(env, keyVariable, ['env', keyVariable]), ['env', keyVariable]),
    variables: readVariables(draft, without(env, known)), more,
  }
}

// Codex: config.toml

const CODEX_TOP = ['model', 'model_provider', 'model_context_window'] as const
const CODEX_PROVIDER = ['name', 'base_url', 'env_key', 'wire_api'] as const
const PROVIDER_TABLE = `[model_providers.${providerId}]`
/** What of each table is written from the fields; the empty one is the top of the file. */
const CODEX_KNOWN: Readonly<Record<string, readonly string[]>> = { '': CODEX_TOP, [PROVIDER_TABLE]: CODEX_PROVIDER }
const isProviderTable = (line: string): boolean => line.replace(/#.*$/, '').replaceAll(/\s/g, '') === PROVIDER_TABLE

function besidesFields(fields: Fields): Fields {
  const { model_providers: providers, ...rest } = fields
  const rests = isFields(providers) ? providers : {}
  const { [providerId]: own, ...others } = rests
  const ownRest = isFields(own) ? without(own, CODEX_PROVIDER) : {}
  const kept = { ...others, ...Object.keys(ownRest).length === 0 ? {} : { [providerId]: ownRest } }
  return { ...without(rest, CODEX_TOP), ...Object.keys(kept).length === 0 ? {} : { model_providers: kept } }
}

function isSameToml(text: string, fields: Fields): boolean {
  const reading = readToml(text)
  return 'value' in reading && stringify(reading.value) === stringify(fields)
}

/** The user's own lines, with their comments. A file written in an unusual way is written anew instead. */
function codexMore(text: string, fields: Fields): string {
  let table = ''
  const names = (line: string): string | undefined => /^\s*([\w-]+)\s*=/.exec(line)?.[1]
  const kept = text.split('\n').filter((line) => {
    if (/^\s*\[/.test(line)) table = isProviderTable(line) ? PROVIDER_TABLE : 'other'
    const known = CODEX_KNOWN[table] ?? []
    return !known.includes(names(line) ?? '')
  })
  const rest = besidesFields(fields)
  const isTableEmpty = !isFields(rest.model_providers) || rest.model_providers[providerId] === undefined
  const lines = isTableEmpty ? kept.filter(line => !isProviderTable(line)) : kept
  const own = lines.join('\n').replaceAll(/\n{3,}/g, '\n\n').trim()
  return isSameToml(own, rest) ? own : stringify(rest).trim()
}

function codexText({ draft }: ProviderForm, words: FileWords): string {
  const { more } = draft
  if (draft.way !== 'address') return more
  const [first] = namedRows(draft)
  const window = first === undefined ? undefined : windowOf(first)
  const quoted = (value: string): string => JSON.stringify(value)
  const top = [
    ...first === undefined ? [] : [`model = ${quoted(first.id.trim())}`], `model_provider = ${quoted(providerId)}`,
    ...window === undefined ? [] : [`model_context_window = ${String(window)}  # ${words.window}`],
  ]
  const provider = [
    `name = ${quoted(draft.name)}`, `base_url = ${quoted(draft.address)}`, `env_key = ${quoted(codexKeyVariable)}  # ${words.key}`,
    `wire_api = ${quoted(wireApi)}`,
  ]
  const lines = more === '' ? [] : more.split('\n')
  const at = lines.findIndex(isProviderTable)
  let ends = lines.findIndex(line => /^\s*\[/.test(line))
  // What is said over the first table goes with it.
  while (ends > 0 && /^\s*#/.test(lines[ends - 1] ?? '')) ends--
  const head = lines.slice(0, ends < 0 ? lines.length : ends).join('\n').trim()
  const tables = ends < 0 ? [] : lines.slice(ends)
  const own = at < 0 ? [PROVIDER_TABLE, ...provider, '', ...tables] : [...tables.slice(0, at - ends + 1), ...provider, ...tables.slice(at - ends + 1)]
  return [[...top, ...head === '' ? [] : [head]].join('\n'), own.join('\n').trim()].join('\n\n')
}

function readCodex(form: ProviderForm, fields: Fields, text: string): Partial<Draft> {
  const { draft, kind } = form
  if (draft.way !== 'address') return { more: text.trim() }
  const providers = fieldsAt(fields, 'model_providers')
  const provider = fieldsAt(providers, providerId, ['model_providers', providerId])
  const at = (name: string): Path => ['model_providers', providerId, name]
  const model = textAt(fields, 'model')
  const window = countAt(fields, 'model_context_window', ['model_context_window'])
  const { rows } = draft
  const isFirst = model === '' || namedRows(draft)[0]?.id.trim() === model
  const known = rows.find(({ id }) => id.trim() === model) ?? rowOf(kind, { id: model, name: '', strengths: [] })
  const ordered = isFirst ? rows : [known, ...rows.filter(row => row !== known)]
  return {
    name: textAt(provider, 'name', at('name')), address: textAt(provider, 'base_url', at('base_url')),
    more: codexMore(text, fields), rows: ordered, ...firstRow({ ...draft, rows: ordered }, window),
  }
}

// DeepSeek's agent: provider.json

function modelFields({ id, name, strengths, spellings = {}, more, ...row }: ModelRow, isOwn: boolean): Fields {
  const window = windowOf(row as ModelRow)
  const levels = strengths.map(level => [level, spellings[level] ?? (level === 'off' ? null : level)])
  return {
    id: id.trim(), ...name.trim() === '' || name.trim() === id.trim() ? {} : { name: name.trim() },
    ...window === undefined ? {} : { contextWindow: window },
    ...isOwn || levels.length === 0 ? {} : { reasoningEfforts: Object.fromEntries(levels) }, ...fieldsOfMore('deepseek', more),
  }
}

function deepSeekFields({ providerId: id, draft }: ProviderForm): Fields {
  const isOwn = id === DEEPSEEK_OWN
  const { name, address, protocol, more, rows } = draft
  const strength = rows.find(row => row.defaultStrength !== undefined)?.defaultStrength
  const shell = isOwn ? { baseURL: address } : { displayName: name, api: protocol, baseURL: address }
  const strengthName = isOwn ? 'reasoningEffort' : 'reasoning'
  const starting = strength === undefined ? {} : { [strengthName]: strength }
  return { ...shell, ...starting, ...fieldsOfMore('deepseek', more), models: namedRows(draft).map(row => modelFields(row, isOwn)) }
}

const MODALITIES = ['text', 'image'] as const
const HEADER = /^[\w-]+$/

function choiceAt(value: unknown, path: Path, choices: readonly string[]): string | undefined {
  if (value === undefined || typeof value === 'string' && choices.includes(value)) return value
  throw new Misfit(path, 'choice', choices)
}

function readModel(form: ProviderForm, value: unknown, index: number, strength: string | undefined): ModelRow {
  const { kind, providerId: id, draft: { rows } } = form
  const at = (...steps: Path): Path => ['models', index, ...steps]
  if (!isFields(value)) throw new Misfit(at(), 'object')
  const modelId = textAt(value, 'id', at('id'))
  if (modelId.trim() === '') throw new Misfit(at(), 'modelId')
  const isOwn = id === DEEPSEEK_OWN
  const modalities = isOwn ? 'inputModalities' : 'input'
  const accepted = value[modalities]
  if (accepted !== undefined && !(Array.isArray(accepted) && accepted.every(item => MODALITIES.some(name => name === item)))) {
    throw new Misfit(at(modalities), 'choice', MODALITIES)
  }
  countAt(value, 'maxTokens', at('maxTokens'))
  const { reasoningEfforts: written } = value
  const efforts = written === false || isOwn ? {} : fieldsAt(value, 'reasoningEfforts', at('reasoningEfforts'))
  const levels = strengthsOf(kind, id)
  const spelled = Object.entries(efforts).map(([level, sent]): [string, string] => {
    choiceAt(level, at('reasoningEfforts', level), levels)
    if (typeof sent !== 'string' && !(level === 'off' && sent === null)) throw new Misfit(at('reasoningEfforts', level), 'text')
    return [level, sent ?? 'off']
  })
  const strengths = isOwn ? levels : inOrder(spelled.map(([level]) => level))
  const spellings = Object.fromEntries(spelled.filter(([level, sent]) => level !== sent))
  const known = rows.find(row => row.id.trim() === modelId)
  // A name that is the id again is left out of the file.
  const unwritten = known !== undefined && known.name === known.id ? known.name : ''
  const model: ProviderModel = { id: modelId, name: textAt(value, 'name', at('name')) || unwritten, strengths }
  const more = moreOf(without(value, ['id', 'name', 'contextWindow', ...isOwn ? [] : ['reasoningEfforts']]))
  const { key } = known ?? rowOf(kind, model)
  return {
    ...rowOf(kind, model, isOwn ? { offered: levels } : {}), key, window: countAt(value, 'contextWindow', at('contextWindow')),
    defaultStrength: strength !== undefined && strengths.includes(strength) ? strength : undefined,
    spellings: Object.keys(spellings).length === 0 ? undefined : spellings, more,
  }
}

function readDeepSeek(form: ProviderForm, fields: Fields): Partial<Draft> {
  const isOwn = form.providerId === DEEPSEEK_OWN
  const { models = [], apiKey } = fields
  const strengthName = isOwn ? 'reasoningEffort' : 'reasoning'
  const strength = choiceAt(fields[strengthName], [strengthName], strengthsOf('deepseek', form.providerId))
  const protocol = isOwn ? undefined : choiceAt(fields.api, ['api'], Object.keys(PROTOCOLS)) as Protocol | undefined
  if (!isOwn && protocol === undefined) throw new Misfit(['api'], 'choice', Object.keys(PROTOCOLS))
  const badHeader = Object.keys(fieldsAt(fields, 'headers')).find(name => !HEADER.test(name))
  if (badHeader !== undefined) throw new Misfit(['headers', badHeader], 'variable')
  if (!Array.isArray(models)) throw new Misfit(['models'], 'list')
  const rows = models.map((model, index) => readModel(form, model, index, strength))
  const twice = rows.findIndex((row, index) => rows.findIndex(({ id }) => id === row.id) < index)
  if (twice >= 0) throw new Misfit(['models', twice, 'id'], 'modelTwice')
  const known = isOwn ? ['baseURL', 'reasoningEffort'] : ['displayName', 'api', 'baseURL', 'reasoning', 'modelOverrides']
  return {
    address: textAt(fields, 'baseURL'), rows, more: moreOf(without(fields, [...known, 'models', 'apiKey', 'apiKeyEnv'])) ?? '',
    ...isOwn ? {} : { name: textAt(fields, 'displayName') }, ...protocol === undefined ? {} : { protocol },
    ...apiKey === undefined ? {} : readKey(form, textAt(fields, 'apiKey'), ['apiKey']),
  }
}

// All of them

/**
 * Write the file of a provider.
 * @param form - what is filled in.
 * @param words - what is said in it.
 * @returns the file.
 */
export function fileOf(form: ProviderForm, words: FileWords): string {
  if (form.kind === 'codex') return codexText(form, words)
  return JSON.stringify(form.kind === 'claude' ? claudeFields(form) : deepSeekFields(form), undefined, 2)
}

/**
 * Read a file the user changed.
 * @param form - what was filled in before.
 * @param text - the file.
 * @returns the fields as the file has them, or what keeps it from being saved.
 */
export function readFile(form: ProviderForm, text: string): FileReading {
  const isToml = form.kind === 'codex'
  const reading = isToml ? readToml(text) : readJson(text)
  if ('problem' in reading) return reading
  const lineOf = (path: Path): number => (isToml ? lineInToml(text, path) : lineInJson(text, path))
  const nameOf = (path: Path): string => path.findLast(step => typeof step === 'string') ?? ''
  try {
    const { value } = reading
    const read = { claude: readClaude, codex: readCodex, deepseek: readDeepSeek }[form.kind]
    const draft = read(form, value, text)
    const shown = form.kind === 'claude' ? without(value, ['env']) : without(value, ['apiKey'])
    const [secret] = secretsIn(shown)
    if (secret !== undefined) return { problem: { line: lineOf(secret.path), why: 'secret', name: nameOf(secret.path) } }
    return { draft }
  } catch (error) {
    if (!(error instanceof Misfit)) throw error
    const { path, why, choices } = error
    return { problem: { line: lineOf(path), why, name: nameOf(path), ...choices === undefined ? {} : { choices: choices.join(', ') } } }
  }
}

function idleIn(form: ProviderForm, fields: Fields): readonly { readonly path: Path; readonly why: FileNotice['why'] }[] {
  const unknown = (found: Fields, keys: ReadonlySet<string>, path: Path = []) => Object.keys(found)
    .filter(name => !keys.has(name)).map(name => ({ path: [...path, name], why: 'unknown' as const }))
  if (form.kind === 'claude') {
    const permissions = isFields(fields.permissions) ? fields.permissions : {}
    return [...unknown(fields, claudeKeys), ...permissions[modePermission] === undefined ? [] : [{ path: ['permissions', modePermission], why: 'mode' as const }]]
  }
  if (form.kind === 'codex') {
    const providers = isFields(fields.model_providers) ? fields.model_providers : {}
    const own = isFields(providers[providerId]) ? providers[providerId] : {}
    const isGiven = form.draft.way === 'address'
    const fixed: readonly (readonly [Path, unknown, string])[] = [
      [['model_provider'], fields.model_provider, providerId], [['model_providers', providerId, 'env_key'], own.env_key, codexKeyVariable],
      [['model_providers', providerId, 'wire_api'], own.wire_api, wireApi],
    ]
    return [
      ...unknown(fields, codexKeys), ...Object.keys(fields).filter(name => modeKeys.has(name)).map(name => ({ path: [name], why: 'mode' as const })),
      ...fixed.filter(([, value, only]) => isGiven && value !== undefined && value !== only).map(([path]) => ({ path, why: 'fixed' as const })),
    ]
  }
  const isOwn = form.providerId === DEEPSEEK_OWN
  const models = Array.isArray(fields.models) ? fields.models as unknown[] : []
  const named = without(fields, ['apiKey', 'apiKeyEnv'])
  const modelKeys = isOwn ? OWN_MODEL_KEYS : MODEL_KEYS
  return [
    ...unknown(named, isOwn ? OWN_PROVIDER_KEYS : PROVIDER_KEYS), ...fields.apiKeyEnv === undefined ? [] : [{ path: ['apiKeyEnv'], why: 'fixed' as const }],
    ...models.flatMap((model, index) => (isFields(model) ? unknown(model, modelKeys, ['models', index]) : [])),
  ]
}

/**
 * Find the settings that do nothing where they stand. They are kept, and the user is told.
 * @param form - the provider.
 * @param text - its file.
 * @returns each with its line; none for a file that cannot be read.
 */
export function noticesOf(form: ProviderForm, text: string): readonly FileNotice[] {
  const isToml = form.kind === 'codex'
  const reading = isToml ? readToml(text) : readJson(text)
  if ('problem' in reading) return []
  return idleIn(form, reading.value).map(({ path, why }) => ({
    line: isToml ? lineInToml(text, path) : lineInJson(text, path), name: String(path.at(-1)), why,
  })).toSorted((left, right) => left.line - right.line)
}
