/** What a failed turn of Claude Code came from. */
import type { TurnFailureCode } from '@openatelier/agent-contracts/public'
import type { TurnFailure } from '@openatelier/agent-directory-paseo'

/** Claude Code's own codes (SDKAssistantMessageError), as the daemon passes them on. One that is not here is not guessed at. */
const codes: Readonly<Record<string, TurnFailureCode>> = {
  rate_limit: 'rate-limited', overloaded: 'service-error', server_error: 'service-error',
}

/** Claude Code 2.1.354 gives a request without an answer and a lost connection (`Connection dropped`, `Connection to the API
 * was lost`) the code of a server error as well, and says which it was in its own fixed words.
 */
const serverErrors: readonly (readonly [string, TurnFailureCode])[] = [
  ['Request timed out.', 'timeout'], ['API Error: Connection ', 'disconnected'],
]

/** @param failure Why the turn failed, as the daemon tells it.
 * @returns What it came from.
 */
export function turnFailureCode({ code = '', words, isOwnAccount }: TurnFailure): TurnFailureCode {
  // The same code and the same words, `Not logged in · Please run /login`, stand for a refused key of a relay.
  if (code === 'authentication_failed') {
    return isOwnAccount ? 'login-required' : 'key-refused'
  }
  const told = code === 'server_error' ? serverErrors.find(([start]) => words.startsWith(start)) : undefined
  return told?.[1] ?? codes[code] ?? 'turn-failed'
}
