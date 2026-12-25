/**
 * What a model provider has to be like, checked by the page as the user types and by the Host before anything is written.
 * @module @openatelier/settings-models/rules
 */
import type { CliKind, CliPlace, CliSettings, ProviderInput, ProviderIssue, ProviderWay } from './types.ts'

/** The id of the provider every CLI has that runs on its own sign-in. */
export const OWN_ACCOUNT = 'official'
/** The provider DeepSeek's agent comes with. */
export const DEEPSEEK_OWN = 'deepseek-official'
/** The launcher of Claude Code whose providers are the user's organizations. */
export const RECLAUDE = 'reclaude'

/** Every level there is, from the least to the most. */
export const ALL_STRENGTHS: readonly string[] = ['none', 'off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra']

/**
 * The levels a CLI takes: Claude's of Paseo 0.22.2 (providers/claude/model-manifest.js), Codex's of its own protocol
 * (codex-rs/protocol/src/openai_models.rs, without `persistent`, which no model of its catalog has), DeepSeek's of
 * dsh-llm-pi-ai. Codex takes names it does not know as well.
 */
const STRENGTHS: Readonly<Record<CliKind, readonly string[]>> = {
  claude: ['low', 'medium', 'high', 'xhigh', 'max'],
  codex: ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra'],
  deepseek: ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'],
}
/** The levels of the provider DeepSeek's agent comes with, which are not to be chosen from. */
const DEEPSEEK_OWN_STRENGTHS: readonly string[] = ['off', 'low', 'high', 'max']

const LOOPBACK: ReadonlySet<string> = new Set(['127.0.0.1', 'localhost', '[::1]'])
const VARIABLE = /^[A-Za-z_]\w*$/
/** `…_TOKENS` is a number of them. */
const SECRET_NAME = /KEY|TOKEN(?!S$)|SECRET|PASS/i
const PLACES: ReadonlySet<string> = new Set(['CLAUDE_CONFIG_DIR', 'CODEX_HOME'])

/**
 * The levels the user can offer for a model.
 * @param kind - what the CLI is.
 * @param providerId - the provider, for the one with levels of its own.
 * @returns the levels, from the least to the most.
 */
export function strengthsOf(kind: CliKind, providerId?: string): readonly string[] {
  return kind === 'deepseek' && providerId === DEEPSEEK_OWN ? DEEPSEEK_OWN_STRENGTHS : STRENGTHS[kind]
}

/**
 * Put levels in order; ones nobody knows come last, as they were given.
 * @param strengths - the levels.
 * @returns them from the least to the most.
 */
export function inOrder(strengths: readonly string[]): string[] {
  const place = (strength: string): number => {
    const index = ALL_STRENGTHS.indexOf(strength)
    return index < 0 ? ALL_STRENGTHS.length : index
  }
  return strengths.toSorted((left, right) => place(left) - place(right))
}

/**
 * Whether a variable's name says that its value is secret.
 * @param name - the name.
 * @returns whether it is stored as a key is.
 */
export function isSecretName(name: string): boolean {
  return SECRET_NAME.test(name)
}

/**
 * Whether a key may be sent to an address: over HTTPS, or to this machine.
 * @param address - the address.
 * @returns whether it is one a provider can have.
 */
export function isSafeAddress(address: string): boolean {
  if (!URL.canParse(address)) return false
  const { protocol, hostname, username, password } = new URL(address)
  const isPrivate = protocol === 'https:' || protocol === 'http:' && LOOPBACK.has(hostname)
  return isPrivate && username === '' && password === ''
}

/**
 * Whether an address is on this machine, where a key may be left out.
 * @param address - the address.
 * @returns whether it is.
 */
export function isLocalAddress(address: string): boolean {
  return URL.canParse(address) && LOOPBACK.has(new URL(address).hostname)
}

/**
 * Take a command line apart the way a terminal would, without running anything of it.
 * @param line - what the user typed.
 * @returns its words; undefined when a quote is not closed.
 */
export function wordsOf(line: string): string[] | undefined {
  const words: string[] = []
  let word: string | undefined
  let quote: string | undefined
  for (let index = 0; index < line.length; index++) {
    const letter = line[index] ?? ''
    if (quote !== undefined) {
      const next = line[index + 1]
      const isEscaped = quote === '"' && letter === '\\' && (next === '"' || next === '\\')
      if (letter === quote) quote = undefined
      else word = (word ?? '') + (isEscaped ? next : letter)
      if (isEscaped) index++
    } else if (letter === '"' || letter === "'") {
      quote = letter
      word ??= ''
    } else if (letter === '\\' && index + 1 < line.length) {
      index++
      word = (word ?? '') + (line[index] ?? '')
    } else if (/\s/.test(letter)) {
      if (word !== undefined) words.push(word)
      word = undefined
    } else word = (word ?? '') + letter
  }
  if (quote !== undefined) return undefined
  return word === undefined ? words : [...words, word]
}

/**
 * Write words as a command line {@link wordsOf} takes apart again.
 * @param words - the command and its arguments.
 * @returns the line.
 */
export function lineOf(words: readonly string[]): string {
  return words.map(word => (/^[^\s"'\\]+$/.test(word) ? word : `"${word.replaceAll(/["\\]/g, letter => `\\${letter}`)}"`)).join(' ')
}

function isWholePath(path: string): boolean {
  return path.startsWith('/') || path.startsWith('~/')
}

function pathIssues(field: 'command' | 'directory', path: string | undefined): ProviderIssue[] {
  if (path === undefined || path === '') return [{ field, fault: path === undefined ? 'malformed' : 'missing' }]
  return isWholePath(path) ? [] : [{ field, fault: 'malformed' }]
}

/**
 * Whether the user may give a variable of that name: where a CLI keeps its files is a setting of its own.
 * @param name - the name.
 * @returns whether it can be used.
 */
export function isVariableName(name: string): boolean {
  return VARIABLE.test(name) && !PLACES.has(name)
}

function commandIssues({ command, directory }: ProviderInput): ProviderIssue[] {
  const words = wordsOf(command)
  return [...pathIssues('command', words === undefined ? undefined : words[0] ?? ''), ...pathIssues('directory', directory.trim())]
}

/**
 * Read the code of an organization the way people paste it.
 * @param text - what was typed, maybe with the `org-` its folder has.
 * @returns the code alone.
 */
export function organizationCode(text: string): string {
  return text.trim().replace(/^org-/i, '')
}

/**
 * Where the launcher keeps an organization.
 * @param code - the code.
 * @returns the folder; empty while there is no code.
 */
export function organizationDirectory(code: string): string {
  return code === '' ? '' : `~/.rec/claude/accounts/org-${code}/config`
}

function organizationIssues({ organization = '', directory }: ProviderInput): ProviderIssue[] {
  const isCode = !/[\s/\\]/.test(organization)
  return [
    ...organization === '' ? [{ field: 'organization', fault: 'missing' } as const] : [],
    ...isCode ? [] : [{ field: 'organization', fault: 'malformed' } as const], ...pathIssues('directory', directory.trim()),
  ]
}

function variableIssues({ variables }: Pick<ProviderInput, 'variables'>): ProviderIssue[] {
  return variables.flatMap(({ name }, index): ProviderIssue[] => {
    const isTaken = variables.findIndex(other => other.name === name) < index
    if (!isVariableName(name)) return [{ field: 'variables', fault: 'malformed', index }]
    return isTaken ? [{ field: 'variables', fault: 'taken', index }] : []
  })
}

function modelIssues({ models, way }: ProviderInput): ProviderIssue[] {
  if (models.length === 0) return way === 'own' ? [] : [{ field: 'models', fault: 'missing' }]
  return models.flatMap(({ id, contextWindow }, index): ProviderIssue[] => {
    const isTaken = models.findIndex(other => other.id === id) < index
    const isSized = contextWindow === undefined || Number.isSafeInteger(contextWindow) && contextWindow > 0
    return [
      ...id.trim() === '' ? [{ field: 'model-id', fault: 'missing', index } as const] : [],
      ...isTaken && id !== '' ? [{ field: 'model-id', fault: 'taken', index } as const] : [],
      ...isSized ? [] : [{ field: 'context', fault: 'malformed', index } as const],
    ]
  })
}

/** What else is known of the provider that is checked. */
export interface Checking {
  /** It comes with the CLI, which has its name. */
  readonly isFixed: boolean
  /** A key is stored for it now. */
  readonly hasKey: boolean
}

/**
 * Check a provider as far as that can be done without looking at the Host.
 * @param input - as the user filled it in.
 * @param known - what else is known of it.
 * @returns what has to be put right, in the order of the page; empty when it can be saved.
 */
export function issuesOf(input: ProviderInput, known: Checking): ProviderIssue[] {
  const { isFixed, hasKey } = known
  const { way, name, address, key } = input
  const needsName = way !== 'own' && way !== 'organization' && !isFixed
  const issues: ProviderIssue[] = needsName && name.trim() === '' ? [{ field: 'name', fault: 'missing' }] : []
  if (way === 'address') {
    if (!isSafeAddress(address)) issues.push({ field: 'address', fault: address.trim() === '' ? 'missing' : 'malformed' })
    // A provider that was there without a key can be changed otherwise; a new one is of no use without.
    const isKeyless = key.kind === 'set' && key.value.trim() === '' || key.kind === 'keep' && !hasKey
    if (isKeyless && !isFixed && !isLocalAddress(address)) issues.push({ field: 'key', fault: 'missing' })
  }
  if (way === 'command') issues.push(...commandIssues(input))
  if (way === 'organization') issues.push(...organizationIssues(input))
  return [...issues, ...variableIssues(input), ...modelIssues(input)]
}

/** The variable a CLI takes its proxy from. */
export const PROXY_VARIABLE = 'HTTPS_PROXY'
const PROXIES: ReadonlySet<string> = new Set(['http:', 'https:'])

/**
 * Check what is said of where a CLI is, as far as that can be done without looking at the Host.
 * @param place - as the user filled it in.
 * @returns what has to be put right; empty when it can be saved.
 */
export function placeIssues(place: CliPlace): ProviderIssue[] {
  const { command, proxy, directory } = place
  const twice = proxy === '' ? -1 : place.variables.findIndex(({ name }) => name === PROXY_VARIABLE)
  const isProxy = proxy === '' || URL.canParse(proxy) && PROXIES.has(new URL(proxy).protocol)
  return [
    ...command === '' ? [] : pathIssues('command', command.trim()), ...directory === '' ? [] : pathIssues('directory', directory.trim()),
    ...isProxy ? [] : [{ field: 'proxy', fault: 'malformed' } as const], ...variableIssues(place), ...twice < 0 ? [] : [{ field: 'variables', fault: 'taken', index: twice } as const],
  ]
}

/**
 * What a provider can run on.
 * @param cli - its CLI.
 * @returns the ways a user can add one.
 */
export function waysOf({ id, kind }: Pick<CliSettings, 'id' | 'kind'>): readonly Exclude<ProviderWay, 'own'>[] {
  if (id === RECLAUDE) return ['organization']
  return kind === 'deepseek' ? ['address'] : ['address', 'command']
}

const TOKENS = /^\s*(\d[\d,]*(?:\.\d+)?)\s*([km]?)\s*$/i
const UNITS: Readonly<Record<string, number>> = { k: 1000, m: 1_000_000 }

/**
 * Read a number of tokens as people write it: 272k, 1.05M, 1,050,000.
 * @param text - what was typed.
 * @returns the number; undefined for an empty text, NaN for anything else.
 */
export function tokensOf(text: string): number | undefined {
  if (text.trim() === '') return undefined
  const [, digits, unit = ''] = TOKENS.exec(text) ?? []
  if (digits === undefined) return Number.NaN
  const count = Math.round(Number(digits.replaceAll(',', '')) * (UNITS[unit.toLowerCase()] ?? 1))
  return count > 0 ? count : Number.NaN
}
