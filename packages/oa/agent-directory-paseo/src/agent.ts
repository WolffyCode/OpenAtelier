/** What the daemon does not know about one command-line agent. Everything else here works for all of them alike. */
import { brandString } from '@deepseek-ai/dsh-brand'
import type { DirectoryReport, ProviderKey } from '@openatelier/agent-contracts/host'
import type { AgentId, Detail, Login, ModelEntry, Question, SupplierId } from '@openatelier/agent-contracts/public'
import type { AgentSnapshot } from './client.ts'

/** What reading the account can find. */
export type AccountLogin = Extract<Login, 'authenticated' | 'required' | 'unknown'>

/** A request of the agent that waits for the user, as the daemon keeps it. */
export type PermissionRequest = AgentSnapshot['pendingPermissions'][number]

/** A question and the user's answer to it: the labels chosen, then any text of the user's own. */
export interface QuestionAnswer { readonly question: Question; readonly values: readonly string[] }

/** Where a search looks and which files it takes in. */
export type SearchScope = Pick<Extract<Detail, { kind: 'search' }>, 'path' | 'glob' | 'fileType'>

/** Another connection of an agent, such as a relay with its own address, key and models. */
export interface PaseoSupplier {
  readonly id: SupplierId
  readonly label: string
  readonly models: readonly ModelEntry[]
  readonly defaultModelId?: string
  /** @returns What the agent's process needs to use it, read anew each time, or undefined while no key is stored. */
  environment(): Promise<Readonly<Record<string, string>> | undefined>
}

/** One agent that runs in the private daemon. */
export interface PaseoAgent {
  /** The id the Host's configuration lists it under. */
  readonly id: AgentId
  /** The daemon's identifier of its provider. */
  readonly provider: string
  /** Name of the connection that uses the agent's own sign-in and settings. */
  readonly label: string
  /** The mode a new Session starts in unless the user chooses another, whatever the daemon's own default is. */
  readonly defaultModeId: string
  /** Modes the daemon reports that are not offered here. */
  readonly hiddenModeIds: readonly string[]
  /** Connections besides the agent's own account. */
  readonly suppliers: readonly PaseoSupplier[]
  /** Whether the directory in a command's detail is the agent's own word. Otherwise it is not shown, and is unknown. */
  readonly namesCommandDirectory: boolean
  /** @returns The account state, from the daemon's diagnostic text. Anything unexpected is unknown, not signed out. */
  loginOf(diagnostic: string): AccountLogin
  /** @returns Why a call can only be refused although its detail is complete, such as input the detail leaves out. */
  unshownIn(request: PermissionRequest): string | undefined
  /** @returns Where a search looks, from the request's own input: the daemon's detail keeps only the text looked for. */
  searchScopeIn(request: PermissionRequest): SearchScope | undefined
  /** @returns The questions of a request, or undefined when any of them cannot be shown faithfully. */
  questionsIn(request: PermissionRequest): Question[] | undefined
  /** @returns The changed tool input through which the agent reads the answers. */
  answerInput(answers: readonly QuestionAnswer[]): Record<string, unknown>
  /** Present when the agent runs what a directory brings (`AgentProvider.inspectDirectory`). */
  inspectDirectory?(directory: string): Promise<DirectoryReport>
}

/** @param agent One agent in the daemon.
 * @returns Its registration key. Each agent registers on its own, so one can be turned off without the others.
 */
export function providerKey(agent: PaseoAgent): ProviderKey {
  return brandString<ProviderKey>(`paseo:${agent.provider}`)
}
