/** Public failures for directory calls. */
import { RemoteError, remoteErrorOf } from '@deepseek-ai/dsh-typert-protocol'
import type { Failure, FailureCode } from '@openatelier/agent-contracts/public'

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap extends Record<`oa/${FailureCode}`, Failure> {}
}

const messages = {
  invalid: 'Invalid directory request',
  unsupported: 'Operation unavailable for this agent',
  offline: 'Provider unavailable',
  'not-found': 'No matching local Session or agent',
  conflict: 'Conflicting Session identity or operation',
  stale: 'The request has already been answered',
  busy: 'Work is still in progress',
  'login-required': 'Sign in to the agent first',
  'unknown-result': 'Check the result before retrying',
  storage: 'Cannot safely update the Session index',
  timeout: 'Provider did not answer in time',
  cancelled: 'Directory request cancelled',
} satisfies Record<FailureCode, string>

const transient = new Set<FailureCode>(['busy', 'offline', 'timeout', 'cancelled'])

/** Only the stable category and safe message travel to the client. */
export function failure(code: FailureCode, cause?: unknown) {
  const message = messages[code]
  return new RemoteError(`oa/${code}`, message, { code, message, retryable: transient.has(code) }, { cause })
}

/** Recognize a provider's declared failure without forwarding its private diagnostic. */
export function providerFailure(error: unknown) {
  const remote = remoteErrorOf(error)
  const detail = remote?.details ?? error
  for (const code of Object.keys(messages)) {
    if (typeof detail === 'object' && detail !== null && 'code' in detail && detail.code === code) {
      return failure(code as FailureCode, error)
    }
  }
  return failure('offline', error)
}
