/** Scope checks for outbound native observations. */
import { BackendError } from './errors.ts'
import type { ItemFrame, TimelineItem } from './types.ts'

/**
 * @param subscriptionId - Connection-local ID assigned by the browser.
 * @param agentId - Authorized agent bound to this observation.
 * @param item - Native snapshot or update from the owned observation.
 * @returns A frame carrying the original item. A scope mismatch fails the whole delivery.
 */
export function timelineFrame(subscriptionId: string, agentId: string, item: TimelineItem): ItemFrame {
  if (item.kind === 'oa:snapshot') {
    const { agentIds, agents, timelines } = item.value
    if (agentIds.length !== 1 || agentIds[0] !== agentId
      || Object.keys(timelines ?? {}).some(key => key !== agentId)
      || Object.entries(agents ?? {}).some(([key, value]) => key !== agentId || value.id !== agentId)) {
      throw new BackendError('oa:error.forbidden')
    }
  } else if (item.value.payload.agentId !== agentId) {
    throw new BackendError('oa:error.forbidden')
  }
  return { type: 'oa:stream.item', subscriptionId, item }
}
