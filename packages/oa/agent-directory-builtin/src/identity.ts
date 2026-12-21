/** Stable Host identities for embedded Sessions. */
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { OaSessionId } from '@openatelier/agent-contracts/ids'
import type { ProviderKey } from '@openatelier/agent-contracts/host'
import type { AgentId, FailureCode } from '@openatelier/agent-contracts/public'

export const builtinKey = brandString<ProviderKey>('builtin')
export const deepSeekId = brandString<AgentId>('builtin:deepseek')

/**
 * Preserve the identity of an existing DSH Session.
 * @param id DSH Session id.
 * @returns The same string in the directory domain.
 */
export function toOaSessionId(id: SessionId): OaSessionId {
  return brandString<OaSessionId>(id)
}

/**
 * Address a Session whose embedded ownership the directory confirmed.
 * @param id Directory Session id.
 * @returns The same string in the DSH domain.
 */
export function toDshSessionId(id: OaSessionId): SessionId {
  return brandString<SessionId>(id)
}

export class BuiltinFailure extends /* plain-error: The directory maps these codes to typed Remote errors. */ Error {
  constructor(readonly code: FailureCode, cause?: unknown) { super(code, { cause }) }
}
