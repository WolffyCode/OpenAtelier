/** Public failures for directory calls. */
import { RemoteError, remoteErrorOf } from '@deepseek-ai/dsh-typert-protocol'
import type { ProviderKey } from '@openatelier/agent-contracts/host'
import type { Failure, FailureCode, KeyRisk } from '@openatelier/agent-contracts/public'

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap extends Record<`oa/${FailureCode}`, Failure & { code: FailureCode; stage?: 'configure' }> {}
}

const messages = {
  invalid: 'Invalid directory request',
  unsupported: 'Operation unavailable for this agent',
  offline: 'Provider unavailable',
  'not-installed': 'The command of the agent was not found',
  'not-found': 'No matching local Session or agent',
  conflict: 'Conflicting Session identity or operation',
  stale: 'The request has already been answered',
  busy: 'Work is still in progress',
  'message-first': 'The agent has to be sent an ordinary message first',
  'directory-restored': 'The agent restarted without the new directory',
  'directory-unconfirmed': 'The agent did not confirm the original launch',
  'not-switched': 'The conversation stayed with the agent it was on',
  'goal-running': 'The goal of the agent could not be paused',
  'login-required': 'No key is stored for the connection',
  'unknown-result': 'Check the result before retrying',
  storage: 'Cannot safely update the Session index',
  timeout: 'Provider did not answer in time',
  cancelled: 'Directory request cancelled',
} satisfies Record<FailureCode, string>

const transient = new Set<FailureCode>(['busy', 'offline', 'timeout', 'cancelled'])

/** Only the stable category and safe message travel to the client. */
export function failure(code: FailureCode, cause?: unknown, stage?: 'configure', why: Pick<Failure, 'reason' | 'keyRisk' | 'terminalProblem'> = {}) {
  const message = messages[code]
  const details = {
    code, message, retryable: stage !== undefined || transient.has(code),
    ...stage ? { stage } : {}, ...why,
  }
  return new RemoteError(`oa/${code}`, message, details, { cause })
}

export type Report = (diagnostic: { provider: ProviderKey; operation: string; category: string }) => void

/** A missing acknowledgement cannot be treated as a confirmed rejection. */
export function uncertain(code: FailureCode) {
  return code === 'offline' || code === 'timeout' || code === 'unknown-result' || code === 'directory-unconfirmed' || code === 'cancelled'
}

/** Keep the cause on the Host error and pass only safe fields to the logger. */
export function providerFailure(error: unknown, provider: ProviderKey, operation: string, report: Report, signal: AbortSignal) {
  const remote = remoteErrorOf(error)
  const detail = remote?.details ?? error
  if (typeof detail === 'object' && detail !== null && 'code' in detail
    && typeof detail.code === 'string' && Object.hasOwn(messages, detail.code)) {
    if (remote && (detail.code === 'conflict' || detail.code === 'storage')) report({ provider, operation, category: detail.code })
    const reason = 'reason' in detail && typeof detail.reason === 'string' ? detail.reason : undefined
    // Made by our own provider in this process.
    const keyRisk = 'keyRisk' in detail ? detail.keyRisk as KeyRisk | undefined : undefined
    const problem = 'terminalProblem' in detail ? detail.terminalProblem : undefined
    const terminalProblem = typeof problem === 'object' && problem !== null && 'kind' in problem && 'model' in problem
      && (problem.kind === 'missing' || problem.kind === 'ambiguous') && typeof problem.model === 'string'
      ? { kind: problem.kind, model: problem.model } satisfies NonNullable<Failure['terminalProblem']> : undefined
    return failure(detail.code as FailureCode, error, undefined, {
      ...terminalProblem === undefined ? {} : { terminalProblem },
      ...reason === undefined ? {} : { reason }, ...keyRisk === undefined ? {} : { keyRisk },
    })
  }
  if (signal.aborted && error instanceof Error && error.name === 'AbortError') return failure('cancelled', error)
  const category = error instanceof Error ? error.constructor.name : typeof error
  report({ provider, operation, category })
  return failure('offline', error)
}

/** Normalize both a synchronous throw and a rejected provider call. */
export async function callProvider<T>(
  provider: ProviderKey, operation: string, report: Report, signal: AbortSignal, call: () => Promise<T>,
): Promise<T> {
  try { return await call() }
  catch (error) { throw providerFailure(error, provider, operation, report, signal) }
}
