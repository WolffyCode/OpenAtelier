/** What sets Claude Code apart from other agents in the private daemon. */
import { brandString } from '@deepseek-ai/dsh-brand'
import type { PartSupport } from '@openatelier/agent-contracts/extensions'
import type { AgentId } from '@openatelier/agent-contracts/public'
import type { AgentMode, PaseoAgent, PaseoSupplier } from '@openatelier/agent-directory-paseo'
import { appCommands, hiddenCommands } from './commands.ts'
import { type ClaudeFiles, inspectDirectory } from './directory-report.ts'
import { loginOf } from './login.ts'
import { openSessions } from './open-sessions.ts'
import { personasIn } from './personas.ts'
import {
  answerInput, callIn, commandIn, detailIn, lastingIn, modesAfter, questionsIn, searchScopeIn, unshownIn, wideningIn,
} from './requests.ts'
import { settingsProblems } from './settings-problems.ts'
import { turnFailureCode } from './turn-failure.ts'

/** The id the Host's configuration lists Claude Code under. */
export const claudeCodeId = brandString<AgentId>('claude-code')

/** Claude Code loads a plugin as a whole. */
const pluginParts: readonly PartSupport[] = ([
  'skills', 'commands', 'agents', 'hooks', 'mcp-servers', 'lsp-servers', 'output-styles', 'programs',
] as const).map(part => ({ part, support: 'native' }))

/** What each asks about was measured on Claude Code 2.1.354 (tests/real-glm-modes.host.spec.ts). Paseo 0.22.2 defaults to
 * auto, where a classifier approves on the user's behalf.
 */
const modes: readonly [AgentMode, ...AgentMode[]] = [
  { id: 'default', level: 'ask-always', practice: 'asks-before-changes' },
  { id: 'acceptEdits', level: 'ask-beyond-workspace', practice: 'edits-unasked' },
  { id: 'auto', level: 'reviewed', practice: 'model-reviews' },
  { id: 'bypassPermissions', level: 'never-ask', practice: 'unrestricted' },
]

/** @param files Claude Code's own files, read for what a directory runs and where the user already trusted it.
 * @param suppliers Connections besides the user's own account.
 * @returns Claude Code for the private daemon.
 */
export function claudeCode(files: ClaudeFiles, suppliers: readonly PaseoSupplier[] = []): PaseoAgent {
  return {
    id: claudeCodeId,
    provider: 'claude',
    label: 'Claude Code',
    modes,
    planningModeId: 'plan',
    switchCategories: { fast_mode: 'speed' },
    commands: appCommands,
    hiddenCommands,
    suppliers,
    pluginParts,
    mcpTransports: { stdio: true, http: true, sse: true },
    rewinds: ['conversation', 'files'],
    importsSessions: true,
    openSessions: () => openSessions(files.sessions),
    takesDirectories: true,
    takesFallbackModels: true,
    personasIn: directory => personasIn(directory, files.agents),
    launchArguments: ({ plugins, directories, personaId, fallbackModelIds }) => [
      ...plugins.map(path => `--plugin-dir=${path}`), ...directories.map(path => `--add-dir=${path}`),
      ...(personaId === undefined ? [] : [`--agent=${personaId}`]),
      ...(fallbackModelIds.length === 0 ? [] : [`--fallback-model=${fallbackModelIds.join(',')}`]),
    ],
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
    turnFailureCode,
    unshownIn,
    questionsIn,
    answerInput,
    lastingIn,
    modesAfter,
    settingsProblems: directory => settingsProblems(directory, files),
    searchScopeIn,
    inspectDirectory: directory => inspectDirectory(directory, files),
  }
}
