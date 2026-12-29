/** One browser history entry identifies a closed view, a draft, or a native agent. */
import type { ChatTarget } from '@openatelier/plugin-chat/model'

type Card = { target?: ChatTarget }

const draft = 'oa:chat'
const keys = ['oa:instance', 'oa:workspace', 'oa:agent'] as const
const id = /^[^\s\p{Cc}]{1,256}$/u
const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i

/** @param target Current native target, if the first message has been submitted.
 * @returns A shareable same-instance location with no in-flight or login credentials.
 */
export function address(target: ChatTarget | null) {
  if (!target) return '?' + draft
  const values = [target.instanceId, target.workspaceId, target.agentId]
  return '?' + values.flatMap((value, index) => value === undefined ? [] : [keys[index] + '=' + encodeURIComponent(value)]).join('&')
}

/** @param query Browser query, never the authentication fragment.
 * @returns A draft only for an explicit new card. Incomplete links never start a new chat.
 */
export function restore(query: string): Card | null {
  const params = new URLSearchParams(query)
  if (params.size === 1 && params.get(draft) === '') return {}
  const instanceId = params.get(keys[0])
  const workspaceId = params.get(keys[1])
  const agentId = params.get(keys[2])
  if (!instanceId || !agentId || !id.test(instanceId) || !uuid.test(agentId)) return null
  if (workspaceId === null) return params.size === 2 ? { target: { instanceId, agentId } } : null
  if (params.size !== 3 || !id.test(workspaceId)) return null
  return { target: { instanceId, workspaceId, agentId } }
}
