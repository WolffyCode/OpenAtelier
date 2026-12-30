/** One browser history entry identifies a closed view, a draft, or a native agent. */
import type { ChatTarget } from '@openatelier/plugin-chat/model'

type Location = { hostId?: string; target?: ChatTarget | undefined }

const draft = 'oa:chat'
const keys = ['oa:host', 'oa:workspace', 'oa:agent'] as const
const id = /^[^\s\p{Cc}]{1,256}$/u
const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i

/** @param tab The tab read. Its target is set once the first message has been submitted.
 * @returns A shareable location on the same host with no in-flight or login credentials.
 */
export function address({ hostId, target }: Location) {
  if (!hostId || !target) return '?' + draft
  const values = [hostId, target.workspaceId, target.agentId]
  return '?' + values.flatMap((value, index) => value === undefined ? [] : [keys[index] + '=' + encodeURIComponent(value)]).join('&')
}

/** @param query Browser query, never the authentication fragment.
 * @returns A draft only for an explicit new card. Incomplete links never start a new chat.
 */
export function restore(query: string): Location | null {
  const params = new URLSearchParams(query)
  if (params.size === 1 && params.get(draft) === '') return {}
  const hostId = params.get(keys[0])
  const workspaceId = params.get(keys[1])
  const agentId = params.get(keys[2])
  if (!hostId || !agentId || !id.test(hostId) || !uuid.test(agentId)) return null
  if (workspaceId === null) return params.size === 2 ? { hostId, target: { agentId } } : null
  if (params.size !== 3 || !id.test(workspaceId)) return null
  return { hostId, target: { workspaceId, agentId } }
}
