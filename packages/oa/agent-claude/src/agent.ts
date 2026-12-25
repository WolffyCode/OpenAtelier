/** What sets Claude Code apart from other agents in the private daemon. */
import { brandString } from '@deepseek-ai/dsh-brand'
import type { PartSupport } from '@openatelier/agent-contracts/extensions'
import type { AgentId, ModelEntry, SupplierId } from '@openatelier/agent-contracts/public'
import { type AgentMode, type Configured, expandedPath, officialSupplier, type PaseoAgent } from '@openatelier/agent-directory-paseo'
import { callsOf } from './calls.ts'
import { appCommands, hiddenCommands } from './commands.ts'
import { keptSessions } from './kept-sessions.ts'
import { loginOf, mayHaveKey } from './login.ts'
import { openSessions } from './open-sessions.ts'
import { personasIn } from './personas.ts'
import {
  answerInput, callIn, commandIn, detailIn, lastingIn, modesAfter, questionsIn, searchScopeIn, unshownIn, wideningIn,
} from './requests.ts'
import { type ClaudeFiles, claudeFiles } from './settings-files.ts'
import { directoryVariable } from './settings-file.ts'
import { settingsProblems } from './settings-problems.ts'
import { startingSettings, type SupplierConfig } from './suppliers.ts'
import { turnFailureCode } from './turn-failure.ts'

/** The id the Host's configuration lists Claude Code under. */
export const claudeCodeId = brandString<AgentId>('claude-code')

/** What tells Claude Code itself from a launcher of it that is an agent of its own. */
export interface ClaudeIdentity {
  readonly id: AgentId
  /** The daemon's name for it; one of a launcher is derived from `claude` there. */
  readonly provider: string
  readonly label: string
  /** The command it is started with where the user names no other. */
  readonly command: string
  /** False for one that only runs on the accounts the user adds. */
  readonly hasOwnAccount: boolean
  /** What one of those accounts lists. */
  listedModels?(): readonly ModelEntry[]
  /** Tells when that changed. It returns what stops it. */
  followModels?(changed: () => void): () => void
}

const claudeItself: ClaudeIdentity = { id: claudeCodeId, provider: 'claude', label: 'Claude Code', command: 'claude', hasOwnAccount: true }

/** The latest model of each family, the one for most work first (platform.claude.com, models overview, 2026-12-25). */
const newestModelIds = ['claude-opus-5-6', 'claude-fable-5-2', 'claude-sonnet-5-6', 'claude-haiku-5-5']

/** Claude Code loads a plugin as a whole. */
const pluginParts: readonly PartSupport[] = ([
  'skills', 'commands', 'agents', 'hooks', 'mcp-servers', 'lsp-servers', 'output-styles', 'programs',
] as const).map(part => ({ part, support: 'native' }))

/** What each asks about was measured on Claude Code 2.1.354 (tests/real-glm-modes.host.spec.ts). Paseo 0.22.2 defaults to
 * auto, where a classifier approves on the user's behalf; a new Session starts in the one that asks for nothing.
 */
const modes: readonly [AgentMode, ...AgentMode[]] = [
  { id: 'default', level: 'ask-always', practice: 'asks-before-changes' },
  { id: 'acceptEdits', level: 'ask-beyond-workspace', practice: 'edits-unasked' },
  { id: 'auto', level: 'reviewed', practice: 'model-reviews' },
  { id: 'bypassPermissions', level: 'never-ask', practice: 'unrestricted' },
]

/** @param files Claude Code's own files.
 * @param configured What the user configures.
 * @param configDirectory Where the user's own account keeps its files, when the runtime names a place.
 * @param identity Which agent it is, for a launcher of Claude Code.
 * @returns Claude Code for the private daemon.
 */
export function claudeCode(
  files: ClaudeFiles, configured: Configured<SupplierConfig>, configDirectory?: string, identity: ClaudeIdentity = claudeItself,
): PaseoAgent {
  const { connections, offered } = configured
  const configOf = (supplierId: SupplierId | undefined) => connections.configOf(supplierId)
  // A command of its own has Claude Code use another configuration directory.
  const filesOf = (supplierId: SupplierId | undefined): ClaudeFiles => {
    const launch = configOf(supplierId)?.launch
    const elsewhere = launch === undefined ? offered.place?.places?.[directoryVariable] : expandedPath(launch.configDirectory)
    return elsewhere === undefined ? files : claudeFiles(elsewhere)
  }
  return {
    id: identity.id,
    provider: identity.provider,
    label: identity.label,
    hasOwnAccount: identity.hasOwnAccount,
    // Claude rejects 'off' before starting unless the model is in its own list of models supporting it.
    disablesOnlyKnown: true,
    modes,
    planningModeId: 'plan',
    switchCategories: { fast_mode: 'speed' },
    // Claude Code's own `/goal`, which has no pause; every one of these words ends it. It starts a turn as any message does.
    goals: { command: 'goal', clear: ['clear', 'stop', 'off', 'reset', 'none', 'cancel'] },
    commands: appCommands,
    hiddenCommands,
    get suppliers() { return offered.suppliers },
    get ownAccount() { return offered.ownAccount },
    get place() { return offered.place },
    get defaultSupplierId() { return offered.defaultSupplierId },
    newestModelIds,
    get listedModels() { return identity.listedModels?.() ?? [] },
    followSuppliers: (changed) => {
      const stops = [offered.followSuppliers(changed), identity.followModels?.(changed)]
      return () => { stops.forEach((stop) => { stop?.() }) }
    },
    pluginParts,
    mcpTransports: { stdio: true, http: true, sse: true },
    rewinds: ['conversation', 'files'],
    // `claude auth login` (2.1.354), which writes the sign-in where this directory says.
    get signIn() {
      const { command = identity.command, places } = offered.place ?? {}
      return { command, arguments: ['auth', 'login'], places: { [directoryVariable]: configDirectory, ...places } }
    },
    importsSessions: true,
    openSessions: supplierId => openSessions(filesOf(supplierId).sessions),
    keptSessions: (supplierId, query) => keptSessions(filesOf(supplierId).projects, query),
    callsOf: (session, mark, signal) => {
      // Without one it was kept where the user's own account keeps its files, whatever is configured by now.
      const elsewhere = session.places[directoryVariable]
      const { projects } = elsewhere === undefined ? files : claudeFiles(elsewhere)
      return callsOf(projects, session, mark, signal)
    },
    takesDirectories: true,
    takesFallbackModels: true,
    personasIn: (directory, supplierId) => personasIn(directory, filesOf(supplierId).agents),
    delegationArguments: ['--allowedTools=mcp__openatelier'],
    launchArguments: ({ supplierId, plugins, directories, personaId, fallbackModelIds }) => [
      ...plugins.map(path => `--plugin-dir=${path}`), ...directories.map(path => `--add-dir=${path}`),
      ...(personaId === undefined ? [] : [`--agent=${personaId}`]),
      ...(fallbackModelIds.length === 0 ? [] : [`--fallback-model=${fallbackModelIds.join(',')}`]),
      ...(configOf(supplierId)?.disallowedTools ?? []).map(tool => `--disallowedTools=${tool}`),
    ],
    launchSettings: supplierId => startingSettings(
      supplierId === officialSupplier ? configured.ownSettings : configOf(supplierId)?.settings,
    ),
    pluginCommandName: (plugin, name) => `${plugin}:${name}`,
    // Its shell tool takes no directory. One the model adds is shown by the daemon, and ignored by Claude Code.
    namesCommandDirectory: false,
    commandDirectoryIn: () => undefined,
    opensMentionsInLastTextOnly: true,
    callIn,
    wideningIn,
    detailIn,
    commandIn,
    loginOf,
    mayRunSignedOut: (directory, supplierId) => mayHaveKey({
      variables: configured.variableNames(supplierId),
      settings: supplierId === officialSupplier ? configured.ownSettings : configOf(supplierId)?.settings,
      files: filesOf(supplierId), directory,
    }),
    turnFailureCode,
    unshownIn,
    questionsIn,
    answerInput,
    lastingIn,
    modesAfter,
    settingsProblems: (directory) => {
      const launched = connections.configs.filter(({ launch }) => launch !== undefined)
      return settingsProblems(directory, [filesOf(undefined), ...launched.map(({ id }) => filesOf(brandString<SupplierId>(id)))])
    },
    searchScopeIn,
  }
}
