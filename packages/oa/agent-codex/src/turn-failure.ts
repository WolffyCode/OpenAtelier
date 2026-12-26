/** What a failed turn of Codex came from. */
import type { TurnFailureCode } from '@openatelier/agent-contracts/public'
import type { TurnFailure } from '@openatelier/agent-directory-paseo'

/** Codex's own codes (CodexErrorInfo), as the daemon passes them on. One that is not here is not guessed at. */
const codes: Readonly<Record<string, TurnFailureCode>> = {
  internalServerError: 'service-error', serverOverloaded: 'service-error', responseStreamConnectionFailed: 'disconnected',
  responseStreamDisconnected: 'disconnected', usageLimitExceeded: 'usage-limit', contextWindowExceeded: 'context-full',
}

/** These tell only that the endpoint refused; Codex names its answer in its words. */
const refusals = new Set(['httpConnectionFailed', 'responseTooManyFailedAttempts'])

/** `last status: 429 Too Many Requests`, `unexpected status 401 Unauthorized`. */
const statusIn = /\bstatus:? (\d{3})\b/u

const lostStream = 'stream disconnected before completion:'

/** @param words Codex's words for an answer of the endpoint.
 * @param isOwnAccount Whether the Session runs on Codex's own account. A relay may pass OpenAI's refusal on.
 * @returns What the answer's status stands for.
 */
function refusalIn(words: string, isOwnAccount: boolean): TurnFailureCode {
  const status = Number(statusIn.exec(words)?.[1])
  if (status === 401) {
    // Without a sign-in Codex 0.177.4 sends its request with no key, and OpenAI refuses it with these words.
    return isOwnAccount && words.includes('Unauthorized: Missing bearer') ? 'login-required' : 'key-refused'
  }
  if (status === 429) {
    return 'rate-limited'
  }
  return status >= 500 ? 'service-error' : 'turn-failed'
}

/** The daemon's words before it starts anything, the latter for a command the user named (paseo 0.22.4
 * providers/codex-app-server-agent).
 */
const noCommand = /^Codex (?:binary|command '.*') not found/u

/** @param failure Why the turn failed, as the daemon tells it.
 * @returns What it came from.
 */
export function turnFailureCode({ code = '', words, isOwnAccount }: TurnFailure): TurnFailureCode {
  if (noCommand.test(words)) {
    return 'not-installed'
  }
  if (code === 'unauthorized') {
    return isOwnAccount ? 'login-required' : 'key-refused'
  }
  if (refusals.has(code)) {
    return refusalIn(words, isOwnAccount)
  }
  // Codex 0.177.4 gives an answer that stops coming and a dropped connection the code `other`, in these fixed words.
  if (code === 'other' && words.startsWith(lostStream)) {
    return words.includes('idle timeout') ? 'timeout' : 'disconnected'
  }
  return codes[code] ?? 'turn-failed'
}
