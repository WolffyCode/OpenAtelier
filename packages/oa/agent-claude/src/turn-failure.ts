/** What a failed turn of Claude Code came from. */
import type { TurnFailureCode } from '@openatelier/agent-contracts/public'
import type { TurnFailure } from '@openatelier/agent-directory-paseo'

/** Claude Code's own codes (SDKAssistantMessageError), as the daemon passes them on. One that is not here is not guessed at. */
const codes: Readonly<Record<string, TurnFailureCode>> = {
  rate_limit: 'rate-limited', overloaded: 'service-error', server_error: 'service-error',
}

/** An allowance or a balance used up has the code of too many requests as well, and starts with these words: `You've hit your
 * session limit · resets 3pm`, `You've reached your Fable limit for this week`, `You're out of extra usage`, `Your organization is
 * out of usage credits for Claude Code`.
 */
const usedUp = [
  /^You['’]ve (?:hit|reached) your\b.*\blimit\b/u, /^You['’]re out of (?:extra usage|usage credits)\b/u,
  /^Your organization is out of usage credits\b/u,
]

/** Claude Code 2.1.354 gives a request without an answer and a lost connection (`Connection dropped`, `Connection to the API
 * was lost`) the code of a server error as well, and says which it was in its own fixed words.
 */
const serverErrors: readonly (readonly [string, TurnFailureCode])[] = [
  ['Request timed out.', 'timeout'], ['API Error: Connection ', 'disconnected'],
]

/** The daemon's words before it starts anything (paseo 0.22.4 providers/claude/agent). */
const noCommand = 'Claude binary not found'

/** @param failure Why the turn failed, as the daemon tells it.
 * @returns What it came from.
 */
export function turnFailureCode({ code = '', words, isOwnAccount }: TurnFailure): TurnFailureCode {
  if (words.startsWith(noCommand)) {
    return 'not-installed'
  }
  // A relay that knows the key and still refuses, as for an account it holds back for now, gets the same code.
  const isHeldBack = !isOwnAccount && words.startsWith('API Error: 403 ')
  if (code === 'authentication_failed' && isHeldBack) {
    return 'turn-failed'
  }
  // The same code and the same words, `Not logged in · Please run /login`, stand for a refused key of a relay.
  if (code === 'authentication_failed') {
    return isOwnAccount ? 'login-required' : 'key-refused'
  }
  if (code === 'rate_limit' && usedUp.some(start => start.test(words))) {
    return 'usage-limit'
  }
  // Claude Code gives it the code of any request the model refuses, and always says it in these words.
  if (code === 'invalid_request' && words.startsWith('Prompt is too long')) {
    return 'context-full'
  }
  const told = code === 'server_error' ? serverErrors.find(([start]) => words.startsWith(start)) : undefined
  return told?.[1] ?? codes[code] ?? 'turn-failed'
}
