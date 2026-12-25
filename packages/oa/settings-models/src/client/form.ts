/** A provider as it is being filled in, and what each thing the user does makes of it. @module */
import { type KeyVariable, keyVariables, type ModelAliases } from '@openatelier/agent-claude/settings-file'
import type { ModelEntry } from '@openatelier/agent-contracts/public'
import {
  DEEPSEEK_OWN, inOrder, issuesOf, organizationCode, OWN_ACCOUNT, strengthsOf, tokensOf, waysOf,
} from '../rules.ts'
import type { FileProblem } from './config-file.ts'
import { type Preset, presetModel } from './presets.ts'
import type {
  AddressCheck, CliKind, CliSettings, KeyChange, KeyState, LaunchCheck, ModelListing, OrganizationPlace, ProviderInput,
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
  /** What is sent for the levels the endpoint calls otherwise; only the settings file shows it. */
  readonly spellings: Readonly<Record<string, string>> | undefined
  /** What only the settings file has of it. */
  readonly more: string | undefined
}

/** What is filled in. */
export interface Draft extends Omit<ProviderInput, 'models' | 'key' | 'fallbackModel' | 'aliases' | 'keyVariable' | 'more' | 'organization'> {
  readonly rows: readonly ModelRow[]
  /** The code of an organization as it is typed; empty for any other provider. */
  readonly organization: string
  /** The stored key is being replaced by this one; undefined while it is left alone. */
  readonly newKey: string | undefined
  readonly isKeyCleared: boolean
  /** Empty for the first model. */
  readonly fallbackModel: string
  /** The families whose model is not left to the ones above; only the settings file shows them. */
  readonly aliases: ModelAliases
  /** Claude: the variable the key goes in; only the settings file shows it. */
  readonly keyVariable: KeyVariable
  /** What only the settings file has; empty for nothing. */
  readonly more: string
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
  /** The models were changed, and not only what stands around them. */
  readonly areRowsChanged: boolean
  /** What has to be put right, once the user tried to save. */
  readonly issues: readonly ProviderIssue[]
  /** The user tried to save it: from then on all that is wrong is told. */
  readonly isTried: boolean
  readonly isSaving: boolean
  /** It was not saved, for this reason. */
  readonly failure: string | undefined
  /** The endpoint a new one was filled in from. */
  readonly presetId: string | undefined
  /** What the address answered, for as long as it is not changed. */
  readonly check: 'asking' | AddressCheck | undefined
  /** What the command said of itself, for as long as nothing of it is changed. */
  readonly launch: 'asking' | Exclude<LaunchCheck, { readonly kind: 'refused' }> | undefined
  /** Where reclaude has the organization of the code that is filled in; undefined while there is no code. */
  readonly located: 'asking' | OrganizationPlace | undefined
  /** The models the endpoint lists; kept only while the form is open. */
  readonly listing: 'asking' | ModelListing | undefined
  /** The settings file as the user typed it, until the fields above it are changed. Absent while it is made from them. */
  readonly file: { readonly text: string; readonly problem?: FileProblem } | undefined
}

let lastKey = 0

/**
 * Put a model into the table.
 * @param kind - what the CLI is.
 * @param model - the model.
 * @param given - what the row has otherwise than the model says.
 * @returns the row.
 */
export function rowOf(kind: CliKind, model: ProviderModel, given: Partial<ModelRow> = {}): ModelRow {
  const { id, name, contextWindow, strengths, defaultStrength, spellings, more } = model
  return {
    key: ++lastKey, id, name, window: contextWindow === undefined ? '' : String(contextWindow), strengths, defaultStrength,
    offered: inOrder([...new Set([...strengthsOf(kind), ...strengths])]), isReported: false, isOn: true, spellings, more, ...given,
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
function ownRows(kind: CliKind, { models }: ProviderSettings, reported: readonly ModelEntry[]): ModelRow[] {
  if (models.length === 0) return reported.map(model => reportedRow(kind, model, undefined, true))
  const picked = models.map((model) => {
    const known = reported.find(({ id }) => id === model.id)
    return known === undefined ? rowOf(kind, model) : reportedRow(kind, known, model, true)
  })
  const others = reported.filter(({ id }) => !models.some(model => model.id === id))
  return [...picked, ...others.map(model => reportedRow(kind, model, undefined, false))]
}

/** Whether a provider runs on another account of the CLI's own service, and so has the CLI's own models. */
export function hasCliModels({ way }: Pick<ProviderSettings, 'way'>): boolean {
  return way === 'command' || way === 'organization'
}

/** The models the CLI has itself, which another account of it starts with. */
function cliRows(kind: CliKind, reported: readonly ModelEntry[]): ModelRow[] {
  return reported.map(entry => rowOf(kind, toldModel(entry)))
}

/**
 * Begin to change a provider, or to add one.
 * @param cli - its CLI.
 * @param provider - the provider; undefined to add one.
 * @param reported - the models the CLI reports.
 * @returns the form.
 */
export function openForm(cli: CliSettings, provider: ProviderSettings | undefined, reported: readonly ModelEntry[]): ProviderForm {
  const { id: cliId, kind } = cli
  const shell = {
    cliId, kind, issues: [], isTried: false, isSaving: false, isChanged: false, areRowsChanged: false, failure: undefined,
    presetId: undefined, check: undefined, launch: undefined, located: undefined, listing: undefined, file: undefined,
  } as const
  if (provider === undefined) {
    const [way = 'address'] = waysOf(cli)
    return {
      ...shell, providerId: undefined, key: { isStored: false }, isFixed: false, draft: {
        name: '', note: '', way, address: '', command: '', directory: '', organization: '', variables: [],
        rows: hasCliModels({ way }) ? cliRows(kind, reported) : [],
        newKey: '', isKeyCleared: false, fallbackModel: '', aliases: {}, keyVariable: keyVariables[0], more: '', ...kind === 'deepseek' ? { protocol: 'openai-completions' } : {},
      },
    }
  }
  const { id, name, note, way, address, protocol, command, directory, organization = '', variables, models, key, isFixed, fallbackModel = '', aliases = {}, keyVariable = keyVariables[0], more = '' } = provider
  const isDeepSeekOwn = id === DEEPSEEK_OWN
  const rows = way === 'own' ? ownRows(kind, provider, reported)
    : models.map(model => rowOf(kind, model, isDeepSeekOwn ? { offered: strengthsOf(kind, id), strengths: strengthsOf(kind, id) } : {}))
  return {
    ...shell, providerId: id, key, isFixed, draft: {
      name, note, way, address, command, directory, organization, variables, rows, newKey: key.isStored ? undefined : '', isKeyCleared: false, fallbackModel,
      aliases, keyVariable, more, ...protocol === undefined ? {} : { protocol },
    },
  }
}

/** A copy starts from everything but the key, which has to be filled in again, or of an organization from its models alone. */
export function copyOf(form: ProviderForm, name: string): ProviderForm {
  const { draft } = form
  const place = draft.way === 'organization' ? { name: '', organization: '', directory: '' } : { name }
  const variables = draft.variables.map((variable): ProviderVariable => (variable.isStored ? { ...variable, value: '', isStored: false } : variable))
  return {
    ...form, providerId: undefined, key: { isStored: false }, isFixed: false, isChanged: true, located: undefined,
    draft: { ...draft, ...place, variables, newKey: '', isKeyCleared: false },
  }
}

function modelOf({ id, name, window, strengths, defaultStrength, isReported, spellings, more }: ModelRow): ProviderModel {
  const contextWindow = tokensOf(window)
  return {
    // The account's own names are the CLI's to give, also after it changed them.
    id: id.trim(), name: isReported ? '' : name.trim(), strengths, ...contextWindow === undefined ? {} : { contextWindow },
    ...defaultStrength === undefined ? {} : { defaultStrength }, ...spellings === undefined ? {} : { spellings },
    ...more === undefined ? {} : { more },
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
export function inputOf({ draft, areRowsChanged }: ProviderForm): ProviderInput {
  const { rows, newKey: _newKey, isKeyCleared: _isKeyCleared, fallbackModel, aliases, keyVariable, more, organization, ...rest } = draft
  // An account nothing was picked of goes on offering whatever the CLI reports.
  const isWhole = draft.way === 'own' && !areRowsChanged && rows.every(isAsReported)
  return {
    ...rest, ...draft.way === 'organization' ? { organization: organizationCode(organization) } : {}, ...fallbackModel === '' ? {} : { fallbackModel }, ...Object.keys(aliases).length === 0 ? {} : { aliases }, ...more === '' ? {} : { more },
    ...keyVariable === keyVariables[0] ? {} : { keyVariable },
    key: keyChange(draft), models: isWhole ? [] : rows.filter(({ isOn }) => isOn).map(modelOf),
  }
}

/**
 * Check what can be checked in the page.
 * @param form - the form.
 * @returns what has to be put right.
 */
export function formIssues(form: ProviderForm): readonly ProviderIssue[] {
  const input = inputOf(form)
  const issues = issuesOf(input, { isFixed: form.isFixed, hasKey: form.key.isStored })
  if (form.file?.problem !== undefined) issues.push({ field: 'file', fault: 'malformed' })
  const isEmptied = form.draft.way === 'own' && form.draft.rows.length > 0 && input.models.length === 0 && form.areRowsChanged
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
 * @param reported - the models the CLI reports, which another account of it starts with.
 * @returns what is filled in then.
 */
export function withWay({ draft, kind }: ProviderForm, way: Draft['way'], reported: readonly ModelEntry[]): Draft {
  if (draft.way === way) return draft
  return { ...draft, way, rows: hasCliModels({ way }) ? cliRows(kind, reported) : [] }
}

/** The folder reclaude has the organization in; undefined while that is not known. */
export function foundDirectory({ located }: Pick<ProviderForm, 'located'>): string | undefined {
  return typeof located === 'object' && located.kind === 'found' ? located.directory : undefined
}

/**
 * Take the code of an organization. A folder that went with the code before goes, as another one may go with this.
 * @param form - the form.
 * @param organization - the code as it is typed.
 * @returns what is filled in then.
 */
export function withOrganization(form: ProviderForm, organization: string): Pick<Draft, 'organization' | 'directory'> {
  const { directory } = form.draft
  return { organization, directory: directory === foundDirectory(form) ? '' : directory }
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
    ...form, presetId: preset?.id, check: undefined, listing: undefined, issues: [], file: undefined,
    draft: { ...draft, name, address, rows: models.map(model => rowOf(kind, model)), ...protocol === undefined ? {} : { protocol } },
  }
}

/**
 * Pick a model the endpoint lists for a row. What is known of it is filled in, and nothing of the model before stays, but
 * for a name the user gave it.
 * @param form - the form.
 * @param key - the row.
 * @param id - the model.
 * @param reported - the models the CLI reports, which are known as well.
 * @returns the rows with it.
 */
export function withPickedModel(form: ProviderForm, key: number, id: string, reported: readonly ModelEntry[]): readonly ModelRow[] {
  const { kind, draft } = form
  const told = reported.find(model => model.id === id)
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
 * @param reported - the models it reports.
 * @returns the form with them.
 */
export function withReported(form: ProviderForm, cli: CliSettings, reported: readonly ModelEntry[]): ProviderForm {
  const { draft, kind, providerId, isChanged } = form
  if (reported.every(({ id }) => draft.rows.some(row => row.id === id && row.isReported))) return form
  if (hasCliModels(draft) && draft.rows.length === 0) return { ...form, draft: { ...draft, rows: cliRows(kind, reported) } }
  const own = cli.providers.find(({ id }) => id === providerId)
  if (draft.way !== 'own' || isChanged || own === undefined) return form
  return { ...form, draft: { ...draft, rows: ownRows(kind, own, reported) } }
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
