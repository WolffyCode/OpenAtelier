/** What the directory's failures say to the user. The Host's own messages are for logs. */
import { RemoteError, type RemoteFailure } from '@deepseek-ai/dsh-typert-protocol'
import type { AgentEntry, FailureCode, KeyRisk } from '@openatelier/agent-contracts/public'
import type { AgentSessionsKey } from './locales.ts'

const EXPLAINED: Readonly<Record<string, AgentSessionsKey>> = {
  'oa/invalid': 'error.invalid', 'oa/unsupported': 'error.unsupported', 'oa/offline': 'error.offline',
  'oa/not-installed': 'error.notInstalled',
  'oa/not-found': 'error.notFound', 'oa/conflict': 'error.conflict', 'oa/stale': 'error.stale', 'oa/busy': 'error.busy',
  'oa/directory-restored': 'directory.restored', 'oa/directory-unconfirmed': 'directory.unconfirmed',
  'oa/message-first': 'error.messageFirst', 'oa/goal-running': 'error.goalRunning',
  'oa/login-required': 'error.keyMissing', 'oa/unknown-result': 'error.unknownResult', 'oa/storage': 'error.storage', 'oa/timeout': 'error.timeout',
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
 * @param translate - copy of this package.
 * @returns the sentence to show; the original message for a failure that is not the directory's.
 */
export function explain(error: RemoteFailure, translate: Translate): string {
  const { details } = error
  if ('keyRisk' in details) return explainKeyRisk(details.keyRisk, translate)
  // An agent's own reason says more than the kind of failure.
  if ('reason' in details && typeof details.reason === 'string') return details.reason
  const key = EXPLAINED[error.code]
  return key === undefined ? error.message : translate(key)
}

/**
 * The same failure with a message for the user, for an interface that shows the message as it is.
 * @param error - failure of a directory call.
 * @param translate - copy of this package.
 * @returns the failure to hand on.
 */
export function explained(error: RemoteFailure, translate: Translate): RemoteFailure {
  return new RemoteError('session/source-refused', explain(error, translate), {}, { cause: error })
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
