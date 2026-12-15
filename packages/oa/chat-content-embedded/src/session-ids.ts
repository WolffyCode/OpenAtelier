/**
 * The single conversion point between DSH Session ids and OA Session ids in 1a. The built-in provider takes it over
 * later and this module calls it instead.
 * @module @openatelier/chat-content-embedded/session-ids
 */
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { OaSessionId } from '@openatelier/agent-contracts/ids'

/**
 * A built-in DSH Session id as an OA Session id: same value, new brand.
 * @param id - the DSH Session id.
 * @returns the OA Session id.
 */
export function toOaSessionId(id: SessionId): OaSessionId {
  return brandString<OaSessionId>(id)
}

/**
 * A built-in Session's OA id for DSH interfaces: same value, new brand. Only for targets known to be built-in.
 * @param id - the OA Session id of a built-in Session.
 * @returns the DSH Session id.
 */
export function toDshSessionId(id: OaSessionId): SessionId {
  return brandString<SessionId>(id)
}
