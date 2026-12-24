/** A provider as it is being filled in, and what each thing the user does makes of it. @module */
import type { ModelEntry, SupplierEntry } from '@openatelier/agent-contracts/public'
import { DEEPSEEK_OWN, inOrder, issuesOf, OWN_ACCOUNT, strengthsOf, tokensOf, waysOf } from '../rules.ts'
import { type Preset, presetModel } from './presets.ts'
import type {
  AddressCheck, CliKind, CliSettings, KeyChange, KeyState, ModelListing, ProviderInput,
  ProviderIssue, ProviderModel, ProviderSettings, ProviderVariable, Protocol,
} from '../types.ts'

/** A model in the table, with its window as it is typed. */
export interface ModelRow {
  /** Tells the rows apart while ids are typed. */
  readonly key: number
  readonly id: string
  readonly name: string
  readonly window: string
  readonly strengths: readonly string[]
  readonly defaultStrength: string | undefined
  /** The levels to pick from. */
  readonly offered: readonly string[]
  /** The CLI's own account reports it: its name and id are not the user's to change. */
  readonly isReported: boolean
  /** Conversations are offered it. */
  readonly isOn: boolean
}

/** What is filled in. */
export interface Draft extends Omit<ProviderInput, 'models' | 'key' | 'fallbackModel'> {
  readonly rows: readonly ModelRow[]
  /** The stored key is being replaced by this one; undefined while it is left alone. */
  readonly newKey: string | undefined
  readonly isKeyCleared: boolean
  /** Empty for the first model. */
  readonly fallbackModel: string
}

/** Which provider is filled in, and how far that is. */
export interface ProviderForm {
  readonly cliId: string
  readonly kind: CliKind
  /** The provider changed; undefined for a new one. */
  readonly providerId: string | undefined
  readonly key: KeyState
  readonly isFixed: boolean
  readonly draft: Draft
  readonly isChanged: boolean
  /** What has to be put right, once the user tried to save. */
  readonly issues: readonly ProviderIssue[]
  readonly isSaving: boolean
  /** It was not saved, for this reason. */
  readonly failure: string | undefined
  /** The endpoint a new one was filled in from. */
  readonly presetId: string | undefined
  /** What the address answered, for as long as it is not changed. */
  readonly check: 'asking' | AddressCheck | undefined
  /** The models the endpoint lists; kept only while the form is open. */
  readonly listing: 'asking' | ModelListing | undefined
}

let lastKey = 0

function rowOf(kind: CliKind, model: ProviderModel, more: Partial<ModelRow> = {}): ModelRow {
  const { id, name, contextWindow, strengths, defaultStrength } = model
  return {
    key: ++lastKey, id, name, window: contextWindow === undefined ? '' : String(contextWindow), strengths, defaultStrength,
    offered: inOrder([...new Set([...strengthsOf(kind), ...strengths])]), isReported: false, isOn: true, ...more,
  }
}

/** A model as the CLI tells of it. */
function toldModel({ id, label, strengths, defaultStrengthId }: ModelEntry): ProviderModel {
  return {
    id, name: label, strengths: strengths.map(level => level.id),
    ...defaultStrengthId === undefined ? {} : { defaultStrength: defaultStrengthId },
  }
}

function reportedRow(kind: CliKind, entry: ModelEntry, wanted: ProviderModel | undefined, isOn: boolean): ModelRow {
  const told = toldModel(entry)
  const offered = told.strengths
  if (wanted === undefined) return rowOf(kind, told, { offered, isReported: true, isOn })
  const strengths = wanted.strengths.length === 0 ? offered : wanted.strengths
  return rowOf(kind, { ...wanted, name: told.name, strengths }, { offered, isReported: true, isOn })
}

/** The own account's models: the ones offered in their order, then the others it reports. */
function ownRows(kind: CliKind, { models }: ProviderSettings, account: SupplierEntry | undefined): ModelRow[] {
  const reported = account?.reportedModels ?? account?.models ?? []
  if (models.length === 0) return reported.map(model => reportedRow(kind, model, undefined, true))
  const picked = models.map((model) => {
    const known = reported.find(({ id }) => id === model.id)
    return known === undefined ? rowOf(kind, model) : reportedRow(kind, known, model, true)
  })
  const others = reported.filter(({ id }) => !models.some(model => model.id === id))
  return [...picked, ...others.map(model => reportedRow(kind, model, undefined, false))]
}

/** The models Claude Code and Codex have themselves, which a command of its own starts with. */
function commandRows(kind: CliKind, account: SupplierEntry | undefined): ModelRow[] {
  return (account?.reportedModels ?? account?.models ?? []).map(entry => rowOf(kind, toldModel(entry)))
}

/**
 * Begin to change a provider, or to add one.
 * @param cli - its CLI.
 * @param provider - the provider; undefined to add one.
 * @param account - the CLI's own account as the Host reports it, for its models.
 * @returns the form.
 */
export function openForm(cli: CliSettings, provider: ProviderSettings | undefined, account: SupplierEntry | undefined): ProviderForm {
  const { id: cliId, kind } = cli
  const shell = {
    cliId, kind, issues: [], isSaving: false, isChanged: false, failure: undefined,
    presetId: undefined, check: undefined, listing: undefined,
  } as const
  if (provider === undefined) {
    return {
      ...shell, providerId: undefined, key: { isStored: false }, isFixed: false, draft: {
        name: '', note: '', way: waysOf(kind)[0] ?? 'address', address: '', command: '', directory: '', variables: [], rows: [],
        newKey: '', isKeyCleared: false, fallbackModel: '', ...kind === 'deepseek' ? { protocol: 'openai-completions' } : {},
      },
    }
  }
  const { id, name, note, way, address, protocol, command, directory, variables, models, key, isFixed, fallbackModel = '' } = provider
  const isDeepSeekOwn = id === DEEPSEEK_OWN
  const rows = way === 'own' ? ownRows(kind, provider, account)
    : models.map(model => rowOf(kind, model, isDeepSeekOwn ? { offered: strengthsOf(kind, id), strengths: strengthsOf(kind, id) } : {}))
  return {
    ...shell, providerId: id, key, isFixed, draft: {
      name, note, way, address, command, directory, variables, rows, newKey: key.isStored ? undefined : '', isKeyCleared: false, fallbackModel,
      ...protocol === undefined ? {} : { protocol },
    },
  }
}

/** A copy starts from everything but the key, which has to be filled in again. */
export function copyOf(form: ProviderForm, name: string): ProviderForm {
  const { draft } = form
  const variables = draft.variables.map((variable): ProviderVariable => (variable.isStored ? { ...variable, value: '', isStored: false } : variable))
  return {
    ...form, providerId: undefined, key: { isStored: false }, isFixed: false, isChanged: true,
    draft: { ...draft, name, variables, newKey: '', isKeyCleared: false },
  }
}

function modelOf({ id, name, window, strengths, defaultStrength, isReported }: ModelRow): ProviderModel {
  const contextWindow = tokensOf(window)
  return {
    // The account's own names are the CLI's to give, also after it changed them.
    id: id.trim(), name: isReported ? '' : name.trim(), strengths, ...contextWindow === undefined ? {} : { contextWindow },
    ...defaultStrength === undefined ? {} : { defaultStrength },
  }
}

function isAsReported({ strengths, offered, isOn, isReported }: ModelRow): boolean {
  return isReported && isOn && strengths.length === offered.length
}

function keyChange({ newKey = '', isKeyCleared }: Draft): KeyChange {
  if (isKeyCleared) return { kind: 'clear' }
  return newKey === '' ? { kind: 'keep' } : { kind: 'set', value: newKey }
}

/**
 * Put together what is sent to the Host.
 * @param form - the form.
 * @returns the provider as the user filled it in.
 */
export function inputOf({ draft, isChanged }: ProviderForm): ProviderInput {
  const { rows, newKey: _newKey, isKeyCleared: _isKeyCleared, fallbackModel, ...rest } = draft
  // An account nothing was picked of goes on offering whatever the CLI reports.
  const isWhole = draft.way === 'own' && !isChanged && rows.every(isAsReported)
  return { ...rest, ...fallbackModel === '' ? {} : { fallbackModel }, key: keyChange(draft), models: isWhole ? [] : rows.filter(({ isOn }) => isOn).map(modelOf) }
}

/**
 * Check what can be checked in the page.
 * @param form - the form.
 * @returns what has to be put right.
 */
export function formIssues(form: ProviderForm): readonly ProviderIssue[] {
  const input = inputOf(form)
  const issues = issuesOf(input, { isFixed: form.isFixed, hasKey: form.key.isStored })
  const isEmptied = form.draft.way === 'own' && form.draft.rows.length > 0 && input.models.length === 0 && form.isChanged
  return isEmptied ? [...issues, { field: 'models', fault: 'missing' }] : issues
}

/**
 * Add an empty model at the end.
 * @param form - the form.
 * @returns the rows with it.
 */
export function withRow({ kind, draft, providerId }: ProviderForm): readonly ModelRow[] {
  const strengths = providerId === DEEPSEEK_OWN ? strengthsOf(kind, providerId) : []
  return [...draft.rows, rowOf(kind, { id: '', name: '', strengths }, providerId === DEEPSEEK_OWN ? { offered: strengths } : {})]
}

/**
 * Turn to another way to run a provider that is being added.
 * @param form - the form.
 * @param way - the way.
 * @param account - the CLI's own account, whose models a command starts with.
 * @returns what is filled in then.
 */
export function withWay({ draft, kind }: ProviderForm, way: Draft['way'], account: SupplierEntry | undefined): Draft {
  if (draft.way === way) return draft
  return { ...draft, way, rows: way === 'command' ? commandRows(kind, account) : [] }
}

/**
 * Fill in a new provider from an endpoint many use, or go back to an empty one. A key that was typed stays.
 * @param form - the form.
 * @param preset - the endpoint; undefined to fill everything in oneself.
 * @returns the form with it.
 */
export function withPreset(form: ProviderForm, preset: Preset | undefined): ProviderForm {
  const { draft, kind } = form
  const { name = '', address = '', models = [], protocol = draft.protocol } = preset ?? {}
  return {
    ...form, presetId: preset?.id, check: undefined, listing: undefined, issues: [],
    draft: { ...draft, name, address, rows: models.map(model => rowOf(kind, model)), ...protocol === undefined ? {} : { protocol } },
  }
}

/**
 * Pick a model the endpoint lists for a row. What is known of it is filled in, and nothing of the model before stays, but
 * for a name the user gave it.
 * @param form - the form.
 * @param key - the row.
 * @param id - the model.
 * @param account - the CLI's own account, whose models are known as well.
 * @returns the rows with it.
 */
export function withPickedModel(form: ProviderForm, key: number, id: string, account: SupplierEntry | undefined): readonly ModelRow[] {
  const { kind, draft } = form
  const told = account?.models.find(model => model.id === id)
  const known = presetModel(kind, id) ?? (told === undefined ? undefined : toldModel(told)) ?? { id, name: '', strengths: [] }
  return draft.rows.map((row) => {
    if (row.key !== key) return row
    const isOwnName = row.name !== '' && row.name !== row.id && row.name !== presetModel(kind, row.id)?.name
    return { ...rowOf(kind, known), key, name: isOwnName ? row.name : known.name }
  })
}

const GPT = /(?:^|[^a-z0-9])gpt-(?!oss)/i
/** What Codex's own catalog says of the ones that hold more than the others (codex-rs/models-manager/models.json, c320b5c69e). */
const GPT_WINDOWS: Readonly<Record<string, number>> = { 'gpt-6.1-terra': 500_000 }
const GPT_WINDOW = 272_000

/**
 * The GPT models written with more than Codex says they hold. An endpoint mostly gives them no more than that.
 * @param form - the form.
 * @returns their names.
 */
export function tooWideModels({ kind, draft: { way, rows } }: ProviderForm): string[] {
  if (kind !== 'codex' || way !== 'address') return []
  const isTooWide = ({ id, window }: ModelRow): boolean => GPT.test(id) && (tokensOf(window) ?? 0) > (GPT_WINDOWS[id] ?? GPT_WINDOW)
  return rows.filter(isTooWide).map(({ id, name }) => name || id)
}

/**
 * Bring in the models a CLI told of only after the form was opened, as right after the start. What the user filled in stays.
 * @param form - the form.
 * @param cli - its CLI.
 * @param account - the CLI's own account.
 * @returns the form with them.
 */
export function withReported(form: ProviderForm, cli: CliSettings, account: SupplierEntry | undefined): ProviderForm {
  const { draft, kind, providerId, isChanged } = form
  const told = account?.reportedModels ?? account?.models ?? []
  if (told.every(({ id }) => draft.rows.some(row => row.id === id && row.isReported))) return form
  if (draft.way === 'command' && draft.rows.length === 0) return { ...form, draft: { ...draft, rows: commandRows(kind, account) } }
  const own = cli.providers.find(({ id }) => id === providerId)
  if (draft.way !== 'own' || isChanged || own === undefined) return form
  return { ...form, draft: { ...draft, rows: ownRows(kind, own, account) } }
}

/**
 * The level a new conversation starts with. DeepSeek's agent keeps one for the whole provider, the others one per model.
 * @param form - the form.
 * @param key - the row it was picked in.
 * @param strength - the level; the one picked already is let go.
 * @returns the rows with it.
 */
export function withDefaultStrength({ kind, draft }: ProviderForm, key: number, strength: string): readonly ModelRow[] {
  const isLetGo = draft.rows.find(row => row.key === key)?.defaultStrength === strength
  return draft.rows.map((row) => {
    const isMeant = row.key === key || kind === 'deepseek'
    if (!isMeant) return row
    const has = row.strengths.includes(strength)
    return { ...row, defaultStrength: isLetGo || !has ? undefined : strength }
  })
}

/**
 * Offer a level of a model or not.
 * @param row - the model.
 * @param strength - the level.
 * @returns the model with it turned.
 */
export function withStrength(row: ModelRow, strength: string): ModelRow {
  const isOffered = row.strengths.includes(strength)
  const strengths = isOffered ? row.strengths.filter(level => level !== strength) : inOrder([...row.strengths, strength])
  return {
    ...row, strengths, offered: row.offered.includes(strength) ? row.offered : inOrder([...row.offered, strength]),
    defaultStrength: isOffered && row.defaultStrength === strength ? undefined : row.defaultStrength,
  }
}

/** What is said of a model's levels: runs of three and more by their ends. */
export function strengthRuns(kind: CliKind, strengths: readonly string[]): readonly (readonly string[])[] {
  const all = inOrder([...new Set([...strengthsOf(kind).filter(level => strengths.includes(level) || level !== 'none' && level !== 'off'), ...strengths])])
  const runs: string[][] = []
  for (const strength of strengths) {
    const run = runs.at(-1)
    const isNext = run !== undefined && all.indexOf(strength) === all.indexOf(run.at(-1) ?? '') + 1
    if (isNext) run.push(strength)
    else runs.push([strength])
  }
  const shortest = 3
  return runs.flatMap(run => (run.length < shortest ? run.map(strength => [strength]) : [[run[0] ?? '', run.at(-1) ?? '']]))
}

/** Whether a provider is the CLI's own account. */
export function isOwnAccount(providerId: string | undefined): boolean {
  return providerId === OWN_ACCOUNT
}

/** The protocols of DeepSeek's agent, with the names their makers give them. */
export const PROTOCOLS: Readonly<Record<Protocol, string>> = {
  'openai-completions': 'OpenAI Chat Completions', 'openai-responses': 'OpenAI Responses',
  'anthropic-messages': 'Anthropic Messages', 'google-generative-ai': 'Gemini API',
}
