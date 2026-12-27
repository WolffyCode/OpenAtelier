/** What the directory's failures say to the user. The Host's own messages are for logs. */
import { RemoteError, type RemoteFailure, type RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type { AgentEntry, FailureCode, KeyRisk } from '@openatelier/agent-contracts/public'
import { type BackendError, proseWithoutKeys } from '@openatelier/backend-contract'
import type { AgentSessionsKey } from './locales.ts'

const EXPLAINED: Readonly<Record<string, AgentSessionsKey>> = {
  'oa/invalid': 'error.invalid', 'oa/unsupported': 'error.unsupported', 'oa/offline': 'error.offline',
  'oa/not-installed': 'error.notInstalled',
  'oa/not-found': 'error.notFound', 'oa/conflict': 'error.conflict', 'oa/stale': 'error.stale', 'oa/busy': 'error.busy',
  'oa/directory-restored': 'directory.restored', 'oa/directory-unconfirmed': 'directory.unconfirmed',
  'oa/message-first': 'error.messageFirst', 'oa/goal-running': 'error.goalRunning',
  'oa/login-required': 'error.keyMissing', 'oa/storage': 'error.storage', 'oa/timeout': 'error.timeout',
}

/** What the user asked for when it failed. Reading changes nothing, so there is nothing to confirm. */
export type Doing = 'send' | 'read' | 'stop-task' | 'put-away' | 'stop-turn' | 'withdraw' | 'promote' | 'configure' | 'archive' | 'restore'
  | 'detach' | 'rename' | 'rewind' | 'fork' | 'take-over' | 'add-directory'

/** Said when nobody can tell whether it was done: what to look at depends on what it was. */
const UNCONFIRMED: Readonly<Record<Doing, AgentSessionsKey>> = {
  send: 'error.unknownResult', read: 'error.timeout', 'stop-task': 'unconfirmed.stopTask', 'put-away': 'unconfirmed.putAway',
  'stop-turn': 'unconfirmed.stopTurn', withdraw: 'unconfirmed.withdraw', promote: 'unconfirmed.promote', configure: 'unconfirmed.configure',
  archive: 'unconfirmed.archive', restore: 'unconfirmed.restore', detach: 'unconfirmed.detach', rename: 'unconfirmed.rename', rewind: 'rewind.unclear',
  fork: 'unconfirmed.fork', 'take-over': 'unconfirmed.takeOver', 'add-directory': 'unconfirmed.addDirectory',
}

/** The system's own names for why a file could not be written; its sentence is English and names a file of ours. */
const SYSTEM: Readonly<Record<string, AgentSessionsKey>> = {
  EACCES: 'reason.notAllowed', EPERM: 'reason.notAllowed', EROFS: 'reason.notAllowed', ENOSPC: 'reason.diskFull',
}

function reasonWords(reason: string, translate: Translate): string {
  const key = SYSTEM[/^([A-Z]+): /u.exec(reason)?.[1] ?? '']
  return key === undefined ? proseWithoutKeys(reason) : translate(key)
}

/**
 * Find the words for a kind of failure.
 * @param code - the kind.
 * @returns the key of its sentence.
 */
export function keyOf(code: FailureCode): AgentSessionsKey {
  return EXPLAINED[`oa/${code}`] ?? 'error.offline'
}

/** Answers that settle that no Session was made; after any other one there may be one. */
export const NEVER_MADE: ReadonlySet<string> = new Set([
  'oa/invalid', 'oa/unsupported', 'oa/not-installed', 'oa/not-found', 'oa/login-required', 'oa/busy',
])

/**
 * Close up a sentence a name was put into: Chinese has no spaces around a Chinese name, which the words leave for a Latin one.
 * @param words - the sentence.
 * @returns it without the spaces between Chinese characters.
 */
export function closedUp(words: string): string {
  return words.replaceAll(/(?<=\p{Script=Han}) (?=\p{Script=Han})/gu, '')
}

/** Copy of this package in the interface's language. */
export type Translate = (key: AgentSessionsKey, params?: Readonly<Record<string, string>>) => string

/** Name what keeps a connection from being used in a project, file by file, and what to do about it. */
function explainKeyRisk({ handsOn, unreadable }: KeyRisk, translate: Translate): string {
  return [
    translate('keyRisk.title'),
    ...handsOn.map(({ file, settings }) => translate('keyRisk.handsOn', { file, settings: settings.join(', ') })),
    ...unreadable.map(file => translate('keyRisk.unreadable', { file })),
    translate('keyRisk.fix'),
  ].join('\n')
}

/**
 * Say a failure in the user's words.
 * @param error - failure of a directory call, or of the connection to the Host.
 * @param doing - what the user asked for.
 * @param translate - copy of this package.
 * @returns the sentence to show; unrecognized failures keep their wording with keys hidden.
 */
export function explain(error: RemoteFailure, doing: Doing, translate: Translate): string {
  const { details } = error
  const problem: unknown = 'terminalProblem' in details ? details.terminalProblem : undefined
  if (problem && typeof problem === 'object' && 'kind' in problem && 'model' in problem && typeof problem.model === 'string') {
    if (problem.kind === 'ambiguous') return translate('terminal.ambiguous', { model: problem.model })
    if (problem.kind === 'missing') return translate('terminal.missing', { model: problem.model })
  }
  if ('keyRisk' in details) return explainKeyRisk(details.keyRisk, translate)
  // An agent's own reason says more than the kind of failure.
  if ('reason' in details && typeof details.reason === 'string') return reasonWords(details.reason, translate)
  const code: string = error.code
  const key = code === 'oa/unknown-result' ? UNCONFIRMED[doing] : EXPLAINED[code]
  return key === undefined ? shownReason(error) : translate(key)
}

/**
 * The same failure with a message for the user, for an interface that shows the message as it is.
 * @param error - failure of a directory call.
 * @param doing - what the user asked for.
 * @param translate - copy of this package.
 * @returns the failure to hand on.
 */
export function explained(error: RemoteFailure, doing: Doing, translate: Translate): RemoteFailure {
  return new RemoteError('session/source-refused', explain(error, doing, translate), {}, { cause: error })
}

/** The only backend error text for display, without credentials.
 * @param error - failure of a backend call.
 * @returns the user-facing message when supplied, otherwise the diagnostic message, with keys hidden.
 */
export function shownReason(error: Pick<BackendError, 'message' | 'userMessage'>): string {
  return proseWithoutKeys(error.userMessage ?? error.message)
}

/** The codes that say the request never went out. */
const NOT_CONNECTED: ReadonlySet<string> = new Set(['DAEMON_CONNECTION_LOST', 'oa/kernel-offline'])
const NOT_ANSWERED = 'DAEMON_REQUEST_TIMEOUT'

/**
 * Say why a call of the backend failed.
 * @param error - what the call rejected with.
 * @param doing - what the user asked for.
 * @param translate - copy of this package.
 * @returns the failure to hand on, with a message for the user.
 */
export function explainedFailure(error: unknown, doing: Doing, translate: Translate): RemoteFailure {
  const failure: Partial<BackendError> & Pick<Error, 'message'> = error instanceof Error ? error : { message: String(error) }
  const { code = '', outcome } = failure
  const words = () => {
    if (outcome === 'unknown' || code === NOT_ANSWERED) return translate(UNCONFIRMED[doing])
    if (NOT_CONNECTED.has(code)) return translate('error.offline')
    return shownReason(failure)
  }
  return new RemoteError('session/source-refused', words(), {}, { cause: error })
}

/** @returns the refusal of what an agent does not offer. */
export function unsupported(): RemoteResult<never> {
  return { ok: false, error: new RemoteError('gateway/internal', 'The agent does not offer this action', {}) }
}

const UNAVAILABLE: Readonly<Record<Exclude<AgentEntry['availability'], 'ready'>, AgentSessionsKey>> = {
  loading: 'agent.loading', 'not-connected': 'agent.notConnected', 'not-installed': 'agent.notInstalled', disabled: 'agent.disabled',
  unreachable: 'agent.unreachable', error: 'agent.error',
}

/**
 * Say why an agent cannot start a conversation.
 * @param agent - what the Host reports.
 * @param translate - copy of this package.
 * @returns the reason, or undefined when it can.
 */
export function problemOf({ availability, unreachable, detail }: AgentEntry, translate: Translate): string | undefined {
  if (availability === 'ready') return undefined
  if (availability === 'unreachable' && unreachable !== undefined) return translate(`agent.unreachable.${unreachable}`)
  return detail ?? translate(UNAVAILABLE[availability])
}
