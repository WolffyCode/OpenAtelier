/** Public failures for directory calls. */
import { RemoteError, remoteErrorOf } from '@deepseek-ai/dsh-typert-protocol'
import type { ProviderKey } from '@openatelier/agent-contracts/host'
import type { Failure, FailureCode } from '@openatelier/agent-contracts/public'

/** Turn failures belong to conversation items, never to operation receipts. */
type OperationFailureCode = Exclude<FailureCode, 'turn-failed'>

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap extends Record<`oa/${OperationFailureCode}`, Failure & { code: OperationFailureCode; stage?: 'configure' }> {}
}

const messages = {
  invalid: 'Invalid directory request',
  untrusted: 'Trust the directory before starting an agent in it',
  unsupported: 'Operation unavailable for this agent',
  offline: 'Provider unavailable',
  'not-found': 'No matching local Session or agent',
  conflict: 'Conflicting Session identity or operation',
  stale: 'The request has already been answered',
  busy: 'Work is still in progress',
  'message-first': 'The agent has to be sent an ordinary message first',
  'goal-running': 'The goal of the agent could not be paused',
  'login-required': 'Sign in to the agent first',
  'unknown-result': 'Check the result before retrying',
  storage: 'Cannot safely update the Session index',
  timeout: 'Provider did not answer in time',
  cancelled: 'Directory request cancelled',
} satisfies Record<OperationFailureCode, string>

const transient = new Set<FailureCode>(['busy', 'offline', 'timeout', 'cancelled'])

/** Only the stable category and safe message travel to the client. */
export function failure(code: OperationFailureCode, cause?: unknown, stage?: 'configure', reason?: string) {
  const message = messages[code]
  const details = {
    code, message, retryable: stage !== undefined || transient.has(code),
    ...stage ? { stage } : {}, ...reason === undefined ? {} : { reason },
  }
  return new RemoteError(`oa/${code}`, message, details, { cause })
}

export type Report = (diagnostic: { provider: ProviderKey; operation: string; category: string }) => void

/** A missing acknowledgement cannot be treated as a confirmed rejection. */
export function uncertain(code: FailureCode) {
  return code === 'offline' || code === 'timeout' || code === 'unknown-result' || code === 'cancelled'
}

/** Keep the cause on the Host error and pass only safe fields to the logger. */
export function providerFailure(error: unknown, provider: ProviderKey, operation: string, report: Report, signal: AbortSignal) {
  const remote = remoteErrorOf(error)
  const detail = remote?.details ?? error
  if (typeof detail === 'object' && detail !== null && 'code' in detail
    && typeof detail.code === 'string' && Object.hasOwn(messages, detail.code)) {
    if (remote && (detail.code === 'conflict' || detail.code === 'storage')) report({ provider, operation, category: detail.code })
    const reason = 'reason' in detail && typeof detail.reason === 'string' ? detail.reason : undefined
    return failure(detail.code as OperationFailureCode, error, undefined, reason)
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
