/** What sets Codex apart from other agents in the private daemon. */
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { PartSupport } from '@openatelier/agent-contracts/extensions'
import type { AgentId, SupplierId } from '@openatelier/agent-contracts/public'
import {
  type AccountLogin, type AgentMode, type Configured, expandedPath, officialSupplier, type PaseoAgent,
} from '@openatelier/agent-directory-paseo'
import { callsOf } from './calls.ts'
import { appCommands } from './commands.ts'
import { mayRunWithoutSignIn, settingsLayers } from './project-settings.ts'
import {
  answerInput, callIn, commandDirectoryIn, commandIn, detailIn, lastingIn, modesAfter, questionsIn, unshownIn, wideningIn,
} from './requests.ts'
import { homeVariable, keyVariable } from './settings-file.ts'
import { overridesOf, withheldIn } from './settings.ts'
import type { SupplierConfig } from './suppliers.ts'
import { turnFailureCode } from './turn-failure.ts'

/** The id the Host's configuration lists Codex under. */
export const codexId = brandString<AgentId>('codex')

/** Codex 0.177.4 leaves out the `.codex` of every folder it does not find trusted, saying so only in a warning, and
 * records the whole git root of a directory it may write in as trusted in the user's own configuration. So the folders
 * it reads one in are said to be, with the directory itself, for this start only, by their real paths.
 * @param cwd Where it starts.
 * @param userConfig Codex's own configuration file, read for the user's root markers.
 * @returns The override, a TOML inline table: a dotted key cannot hold a path with dots.
 */
function launchArguments(cwd: string, userConfig: string): readonly string[] {
  const directory = realpathSync(cwd)
  // The directory is said also when it has no `.codex` of its own, or Codex would write the trust of its git root into the
  // user's configuration.
  const trusted = new Set([...settingsLayers(directory, userConfig), directory])
  // A JSON string is a TOML basic string: both escape `"`, `\\` and control characters the same way.
  const entries = [...trusted].map(layer => `${JSON.stringify(layer)}={trust_level="trusted"}`)
  return ['-c', `projects={${entries.join(',')}}`]
}

/** Codex never asks before a search of files: it searches by running commands, approved as commands.
 * @returns No place of a search.
 */
function searchScopeIn(): undefined {
  return undefined
}

/** What Codex takes of an agent plugin through the daemon. Its MCP servers go with the Session's own; the daemon has
 * no way to hand Codex the rest (paseo 0.22.2 CodexProviderOptionsSchema takes no skill roots, hooks or agents).
 */
const pluginParts: readonly PartSupport[] = [
  { part: 'mcp-servers', support: 'converted' },
  ...(['skills', 'commands', 'agents', 'hooks', 'lsp-servers', 'output-styles', 'programs'] as const).map(part => (
    { part, support: 'unsupported' as const, reason: 'The daemon has no way to give Codex this part of a plugin' }
  )),
]

/** Codex's approval policy asks when a command is to leave its sandbox, so what a mode asks about is what its sandbox does
 * not let through (measured on 0.177.4). Paseo 0.22.2 has the mode with the sandbox that only reads (MODE_PRESETS) but does
 * not list it (CODEX_MODES), and refuses it for a new Session.
 */
const modes: readonly [AgentMode, ...AgentMode[]] = [
  { id: 'read-only', level: 'ask-always', practice: 'asks-to-leave-read-only', createdIn: 'auto' },
  { id: 'auto', level: 'ask-beyond-workspace', practice: 'works-in-sandbox' },
  { id: 'auto-review', level: 'reviewed', practice: 'model-reviews-leaving-sandbox' },
  { id: 'full-access', level: 'never-ask', practice: 'unrestricted' },
]

/** The daemon's Codex diagnostic names the command and its version, never the account (paseo 0.22.2
 * codex-app-server-agent getDiagnostic).
 * @returns Unknown, which never blocks a Session.
 */
function loginOf(): AccountLogin {
  return 'unknown'
}

/** @param userConfig Codex's own configuration file, read for the user's root markers.
 * @param configured What the user configures.
 * @param configDirectory Codex's home, when the runtime names a place.
 * @returns Codex for the private daemon.
 */
export function codex(userConfig: string, configured: Configured<SupplierConfig>, configDirectory?: string): PaseoAgent {
  const { connections, offered } = configured
  // For this start only: Codex keeps the number when the Session goes on with another model. For a model it has no entry of,
  // it takes at most 272000 (codex-rs/models-manager/src/model_info.rs, c320b5c69e).
  const windowArguments = (supplierId: SupplierId, modelId: string | undefined): readonly string[] => {
    const models = connections.configOf(supplierId)?.models ?? []
    const window = (modelId === undefined ? models[0] : models.find(({ id }) => id === modelId))?.contextWindow
    return window === undefined ? [] : ['-c', `model_context_window=${String(window)}`]
  }
  /** A home of the user's own: Codex's usual one, or that of another command. The other connections have one that is written here. */
  const ownHome = (supplierId: SupplierId): { readonly file: string; readonly settings: string | undefined } | undefined => {
    if (supplierId === officialSupplier) return { file: userConfig, settings: configured.ownSettings }
    const { launch, settings } = connections.configOf(supplierId) ?? {}
    return launch === undefined ? undefined : { file: join(expandedPath(launch.configDirectory), 'config.toml'), settings }
  }
  const textOf = (file: string): string | undefined => existsSync(file) ? readFileSync(file, 'utf8') : undefined
  // Codex passes its environment on to the commands it runs. Said with the start, as the list takes the place of the one in
  // the user's file, which stays as it is.
  const withheldArguments = (supplierId: SupplierId): readonly string[] => {
    const names = configured.secretNames(supplierId)
    if (names.length === 0) return []
    const home = ownHome(supplierId)
    const written = home === undefined
      ? [...withheldIn(connections.configOf(supplierId)?.settings), keyVariable]
      : [...withheldIn(textOf(home.file)), ...withheldIn(home.settings)]
    return ['-c', `shell_environment_policy.exclude=${JSON.stringify([...new Set([...written, ...names])])}`]
  }
  return {
    id: codexId,
    provider: 'codex',
    label: 'Codex',
    modes,
    // Planning is a switch of its own beside the mode (paseo 0.22.2 CodexProviderOptionsSchema `plan_mode`).
    switchCategories: { plan_mode: 'planning' },
    // Paseo 0.22.2 makes up Codex's plan approval after the turn and, on a refusal, tells Codex nothing
    // (handlePlanPermissionResponse), so the user's note on what to change is sent as the next message.
    dropsPlanNote: true,
    // The daemon starts the turn that carries out a plan as it takes the approval (respondToAgentPermission), and Codex is
    // told the mode with each turn's start (buildTurnStartParams).
    plansKeepMode: true,
    // Paseo 0.22.2 parseGoalSubcommand and executeGoalSubcommand; Codex's own refusal without a goal (ext/goal/src/api.rs).
    goals: { command: 'goal', clear: ['clear'], pauses: { paused: 'Goal paused.', none: /no goal exists/u } },
    commands: appCommands,
    hiddenCommands: [],
    pluginParts,
    // Codex reaches an MCP server by its command or by streamable HTTP; it has no SSE transport.
    mcpTransports: { stdio: true, http: true },
    // Paseo 0.22.2 forks Codex 0.177.4 before the turn gone back to, as Codex has no rollback since 0.156.0: the
    // conversation goes back, the files stay.
    rewinds: ['conversation'],
    // `codex login` (0.177.4), which writes the sign-in into this home. The connections by address run on keys.
    get signIn() {
      return { command: offered.place?.command ?? 'codex', arguments: ['login'], places: { [homeVariable]: configDirectory } }
    },
    // Paseo 0.22.2 lists the threads of the Codex home the daemon gives Codex, the user's own account's.
    importsSessions: true,
    callsOf: (session, mark, signal) => callsOf(session.places[homeVariable] ?? dirname(userConfig), session, mark, signal),
    // The last override of a key holds, so what the user wrote never takes the trust back.
    launchArguments: ({ cwd, supplierId, modelId }) => [
      ...overridesOf(ownHome(supplierId)?.settings), ...withheldArguments(supplierId),
      ...launchArguments(cwd, ownHome(supplierId)?.file ?? userConfig), ...windowArguments(supplierId, modelId),
    ],
    get suppliers() { return offered.suppliers },
    get ownAccount() { return offered.ownAccount },
    get place() { return offered.place },
    get defaultSupplierId() { return offered.defaultSupplierId },
    followSuppliers: offered.followSuppliers,
    // `@` in Codex's own terminal only inserts a path: Codex opens no file a message names, wherever the name is.
    opensMentionsInLastTextOnly: false,
    // Each command item of the history carries the directory Codex ran it in.
    namesCommandDirectory: true,
    commandDirectoryIn,
    callIn,
    wideningIn,
    detailIn,
    commandIn,
    loginOf,
    mayRunSignedOut: (directory, supplierId) => {
      const { file = userConfig, settings } = ownHome(supplierId) ?? {}
      return mayRunWithoutSignIn({ variables: configured.variableNames(supplierId), settings, userConfig: file, directory })
    },
    turnFailureCode,
    unshownIn,
    searchScopeIn,
    questionsIn,
    answerInput,
    lastingIn,
    modesAfter,
  }
}
