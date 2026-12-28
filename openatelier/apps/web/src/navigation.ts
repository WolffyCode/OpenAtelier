/** One browser history entry identifies a closed view, a draft, or a native agent. */
import type { ChatModel, ChatTarget } from '@openatelier/plugin-chat/model'

type Card = { target?: ChatTarget; pendingMessageId?: string }

const draft = 'oa:chat'
const keys = ['oa:instance', 'oa:workspace', 'oa:agent'] as const
const pending = 'oa:pending'
const id = /^[^\s\p{Cc}]{1,256}$/u
const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i

/** @param target Current native target, if the first message has been submitted.
 * @returns A shareable same-instance location with no in-flight or login credentials.
 */
export function address(target: ChatTarget | null) {
  if (!target) return '?' + draft
  const values = [target.instanceId, target.workspaceId, target.agentId]
  return '?' + keys.map((key, index) => key + '=' + encodeURIComponent(values[index]!)).join('&')
}

/** @param query Browser query, never the authentication fragment.
 * @param state Untrusted history entry, limited to the in-flight message ID.
 * @returns A draft only for an explicit new card. Incomplete links never start a new chat.
 */
export function restore(query: string, state: unknown): Card | null {
  const params = new URLSearchParams(query)
  if (params.size === 1 && params.get(draft) === '') return {}
  const [instanceId, workspaceId, agentId] = keys.map(key => params.get(key))
  if (params.size !== keys.length || !instanceId || !workspaceId || !agentId ||
      !id.test(instanceId) || !id.test(workspaceId) || !uuid.test(agentId)) return null
  const target = { instanceId, workspaceId, agentId }
  if (state && typeof state === 'object' && Object.hasOwn(state, pending) && pending in state &&
      typeof state[pending] === 'string' && id.test(state[pending])) {
    return { target, pendingMessageId: state[pending] }
  }
  return { target }
}

/** @param model Card that owns the current history entry.
 * @returns Release function to run before another card takes over.
 */
export function track(model: ChatModel) {
  const update = () => {
    const { target, pending: delivery } = model.getSnapshot()
    const query = address(target)
    const messageId = target ? delivery?.messageId : undefined
    if (location.search === query && history.state?.[pending] === messageId) return
    history.replaceState(messageId ? { [pending]: messageId } : null, '', '/' + query)
  }
  return model.subscribe(update)
}
