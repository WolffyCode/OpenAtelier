/** What sets Codex apart from other agents in the private daemon. */
import { brandString } from '@deepseek-ai/dsh-brand'
import type { AgentId } from '@openatelier/agent-contracts/public'
import type { AccountLogin, PaseoAgent } from '@openatelier/agent-directory-paseo'
import { inspectDirectory } from './directory-report.ts'
import { answerInput, questionsIn, unshownIn } from './requests.ts'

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
 * @returns Codex for the private daemon.
 */
export function codex(userConfig: string): PaseoAgent {
  return {
    id: codexId,
    provider: 'codex',
    label: 'Codex',
    // Codex's own approval flow, which asks the user. Paseo 0.22.2 defaults to auto-review where Codex supports it,
    // which hands the user's approvals to a reviewer agent.
    defaultModeId: 'auto',
    hiddenModeIds: [],
    suppliers: [],
    // Codex reports where each command runs (item/commandExecution/requestApproval `cwd`, sent by 0.177.4 every time).
    namesCommandDirectory: true,
    loginOf,
    unshownIn,
    searchScopeIn,
    questionsIn,
    answerInput,
    inspectDirectory: directory => inspectDirectory(directory, userConfig),
  }
}
