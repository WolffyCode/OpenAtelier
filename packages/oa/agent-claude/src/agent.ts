/** What sets Claude Code apart from other agents in the private daemon. */
import { brandString } from '@deepseek-ai/dsh-brand'
import type { AgentId } from '@openatelier/agent-contracts/public'
import type { PaseoAgent, PaseoSupplier } from '@openatelier/agent-directory-paseo'
import { inspectDirectory } from './directory-report.ts'
import { loginOf } from './login.ts'
import { answerInput, questionsIn, unshownIn } from './requests.ts'

/** The id the Host's configuration lists Claude Code under. */
export const claudeCodeId = brandString<AgentId>('claude-code')

/** @param stateFile Claude Code's own state file, read for the directories the user already trusted.
 * @param suppliers Connections besides the user's own account.
 * @returns Claude Code for the private daemon.
 */
export function claudeCode(stateFile: string, suppliers: readonly PaseoSupplier[] = []): PaseoAgent {
  return {
    id: claudeCodeId,
    provider: 'claude',
    label: 'Claude Code',
    // Asks before each tool use. Paseo 0.22.2 defaults to auto, where a classifier approves on the user's behalf.
    defaultModeId: 'default',
    // Approving a plan is not offered yet, so neither is the mode that makes one.
    hiddenModeIds: ['plan'],
    suppliers,
    loginOf,
    unshownIn,
    questionsIn,
    answerInput,
    inspectDirectory: directory => inspectDirectory(directory, stateFile),
  }
}
