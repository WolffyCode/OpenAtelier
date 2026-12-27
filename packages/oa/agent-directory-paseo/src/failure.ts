/** Failures the directory projects to its public codes. The message stays in the Host log. */
import type { FailureCode, KeyRisk, TerminalProblem } from '@openatelier/agent-contracts/public'
import { proseWithoutKeys } from '@openatelier/agent-directory/parsing'

/** How a failure came about. */
export interface FailureOptions extends ErrorOptions {
  /** Why, in words for the user. */
  readonly reason?: string | undefined
  /** The settings that would pass on the key of the connection. */
  readonly keyRisk?: KeyRisk | undefined
  readonly terminalProblem?: TerminalProblem | undefined
}

/** A provider failure with a stable public category. */
export class ProviderFailure extends /* plain-error: The directory maps these codes to typed Remote errors. */ Error {
  readonly code: FailureCode
  readonly reason: string | undefined
  readonly keyRisk: KeyRisk | undefined
  readonly terminalProblem: TerminalProblem | undefined

  /** @param code Public category.
   * @param message Host-only diagnostic.
   * @param options Underlying cause, and why in words for the user.
   */
  constructor(code: FailureCode, message: string, options: FailureOptions = {}) {
    super(message, options)
    this.code = code
    this.reason = options.reason
    this.keyRisk = options.keyRisk
    this.terminalProblem = options.terminalProblem
  }
}

// The daemon's request receipts report these outcomes by message (message-receipts, creation).
const keyConflict = 'agent_request_key_conflict'
const outcomeUnknown = 'agent_request_outcome_unknown'

/** @param error Failure from a daemon request.
 * @returns The failure with a public category where the daemon states one.
 */
export function translate(error: unknown): unknown {
  if (!(error instanceof Error) || error instanceof ProviderFailure) {
    return error
  }
  if (error.message === keyConflict) {
    return new ProviderFailure('conflict', 'The daemon holds a different request under this key', { cause: error })
  }
  if (error.message === outcomeUnknown) {
    return new ProviderFailure('unknown-result', 'The daemon cannot confirm the earlier request', { cause: error })
  }
  return error
}

/** @param error Failure of a write the daemon may already have taken.
 * @returns The failure, as an unknown outcome unless the daemon itself answered.
 */
export function delivered(error: unknown): unknown {
  const failure = translate(error)
  if (failure instanceof ProviderFailure) {
    return failure
  }
  // A failure in transit, or after the connection was lost, does not show whether the daemon took the write.
  return new ProviderFailure('unknown-result', 'The daemon may have taken the request', { cause: error })
}

/** @param error Failure of a change to a Session or a task.
 * @returns As `delivered`, with the daemon's own words when it answered: a change it began may still have been made in part.
 */
export function changed(error: unknown): unknown {
  const failure = delivered(error)
  if (!(failure instanceof ProviderFailure) || failure.code !== 'unknown-result') return failure
  // The class is not exported where the client is (paseo 0.22.4 client/daemon-client-core DaemonRpcError).
  if (!(error instanceof Error) || error.name !== 'DaemonRpcError' || !('userMessage' in error)) return failure
  const reason = proseWithoutKeys(String(error.userMessage).replace(/^Request failed: /u, ''))
  return new ProviderFailure('unknown-result', failure.message, { cause: error, reason })
}

/** @param error Why the daemon did not have an agent go on with another provider.
 * @returns Its own words when it answered, or undefined when the request may still be on its way.
 */
export function moveRefusal(error: unknown): string | undefined {
  // The class is not exported where the client is (paseo 0.22.4 client/daemon-client-core AgentProviderSwitchError).
  const isAnswer = error instanceof Error && error.name === 'AgentProviderSwitchError'
  return isAnswer && translate(error) === error ? error.message : undefined
}
