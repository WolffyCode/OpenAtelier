/** What sets Codex apart from other agents in the private daemon. */
import { realpathSync } from 'node:fs'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { PartSupport } from '@openatelier/agent-contracts/extensions'
import type { AgentId } from '@openatelier/agent-contracts/public'
import type { AccountLogin, PaseoAgent, PaseoSupplier } from '@openatelier/agent-directory-paseo'
import { inspectDirectory } from './directory-report.ts'
import { appCommands } from './commands.ts'
import {
  answerInput, callIn, commandDirectoryIn, lastingIn, leavesSandbox, modesAfter, questionsIn, unshownIn,
} from './requests.ts'

/** The id the Host's configuration lists Codex under. */
export const codexId = brandString<AgentId>('codex')

/** Codex 0.177.4 leaves out the `.codex` of every folder it does not find trusted, saying so only in a warning, and
 * records the whole git root of a directory it may write in as trusted in the user's own configuration. The user
 * trusted the folders shown when trusting the directory, which the Host checked again for this start, so exactly
 * those are said to Codex, with the directory itself, for this start only, by their real paths.
 * @param brought Where it starts, and the folders with a `.codex` the user trusts there.
 * @returns The override, a TOML inline table: a dotted key cannot hold a path with dots.
 */
function launchArguments({ cwd, layers }: { readonly cwd: string; readonly layers: readonly string[] }): readonly string[] {
  // The directory itself has no `.codex` of its own when it is not among the layers, and is said all the same, or Codex
  // would write the trust of its git root into the user's configuration.
  const trusted = new Set([...layers, realpathSync(cwd)])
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

/** The daemon's Codex diagnostic names the command and its version, never the account (paseo 0.22.2
 * codex-app-server-agent getDiagnostic).
 * @returns Unknown, which never blocks a Session.
 */
function loginOf(): AccountLogin {
  return 'unknown'
}

/** Without a sign-in Codex 0.177.4 sends its request with no key, and OpenAI refuses it with these words. A key that was sent
 * and refused reads otherwise.
 * @param message Why the turn failed.
 * @returns Whether Codex is signed out.
 */
function isSignedOutFailure(message: string): boolean {
  return message.includes('401 Unauthorized: Missing bearer')
}

/** @param userConfig Codex's own configuration file, read for where the user already trusted a project.
 * @param suppliers Connections besides the user's own account.
 * @returns Codex for the private daemon.
 */
export function codex(userConfig: string, suppliers: readonly PaseoSupplier[] = []): PaseoAgent {
  return {
    id: codexId,
    provider: 'codex',
    label: 'Codex',
    // Codex's own default: edits in the workspace and commands in the sandbox run without asking, and the user is asked
    // only before a command leaves the sandbox. Paseo 0.22.2 offers no mode that asks before each one, and defaults to
    // auto-review where Codex supports it, which hands the user's approvals to a reviewer agent.
    defaultModeId: 'auto',
    // Planning is a switch of its own beside the mode (paseo 0.22.2 CodexProviderOptionsSchema `plan_mode`).
    switchCategories: { plan_mode: 'planning' },
    // Paseo 0.22.2 makes up Codex's plan approval after the turn and, on a refusal, tells Codex nothing
    // (handlePlanPermissionResponse), so the user's note on what to change is sent as the next message.
    dropsPlanNote: true,
    commands: appCommands,
    hiddenCommands: [],
    // A Session's history is in the Codex home of the connection it was created on, which another one cannot read.
    keepsSupplier: true,
    pluginParts,
    // Codex reaches an MCP server by its command or by streamable HTTP; it has no SSE transport.
    mcpTransports: { stdio: true, http: true },
    // Paseo 0.22.2 forks Codex 0.177.4 before the turn gone back to, as Codex has no rollback since 0.156.0: the
    // conversation goes back, the files stay.
    rewinds: ['conversation'],
    // Paseo 0.22.2 lists the threads of the Codex home the daemon gives Codex, the user's own account's.
    importsSessions: true,
    launchArguments,
    suppliers,
    // `@` in Codex's own terminal only inserts a path: Codex opens no file a message names, wherever the name is.
    opensMentionsInLastTextOnly: false,
    // Each command item of the history carries the directory Codex ran it in.
    namesCommandDirectory: true,
    commandDirectoryIn,
    callIn,
    leavesSandbox,
    loginOf,
    isSignedOutFailure,
    unshownIn,
    searchScopeIn,
    questionsIn,
    answerInput,
    lastingIn,
    modesAfter,
    inspectDirectory: directory => inspectDirectory(directory, userConfig),
  }
}
