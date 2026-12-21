/** What sets Codex apart from other agents in the private daemon. */
import { brandString } from '@deepseek-ai/dsh-brand'
import type { AgentId } from '@openatelier/agent-contracts/public'
import type { AccountLogin, PaseoAgent, PaseoSupplier } from '@openatelier/agent-directory-paseo'
import { inspectDirectory } from './directory-report.ts'
import { appCommands } from './commands.ts'
import {
  answerInput, callIn, commandDirectoryIn, lastingIn, leavesSandbox, modesAfter, questionsIn, unshownIn,
} from './requests.ts'

/** The id the Host's configuration lists Codex under. */
export const codexId = brandString<AgentId>('codex')

/** Codex never asks before a search of files: it searches by running commands, approved as commands.
 * @returns No place of a search.
 */
function searchScopeIn(): undefined {
  return undefined
}

/** The daemon's Codex diagnostic names the command and its version, never the account (paseo 0.22.2
 * codex-app-server-agent getDiagnostic).
 * @returns Unknown, which never blocks a Session.
 */
function loginOf(): AccountLogin {
  return 'unknown'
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
    commands: appCommands,
    hiddenCommands: [],
    // A Session's history is in the Codex home of the connection it was created on, which another one cannot read.
    keepsSupplier: true,
    suppliers,
    // `@` in Codex's own terminal only inserts a path: Codex opens no file a message names, wherever the name is.
    opensMentionsInLastTextOnly: false,
    // Each command item of the history carries the directory Codex ran it in.
    namesCommandDirectory: true,
    commandDirectoryIn,
    callIn,
    leavesSandbox,
    loginOf,
    unshownIn,
    searchScopeIn,
    questionsIn,
    answerInput,
    lastingIn,
    modesAfter,
    inspectDirectory: directory => inspectDirectory(directory, userConfig),
  }
}
