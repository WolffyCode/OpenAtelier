/** Prompt navigation after an accepted live rewind, a catch-up page or a timeline replacement. */
import type { FetchAgentTimelinePayload, HostBackend } from '@openatelier/backend-contract'
import type { PromptIndex, PromptOutline } from '../history/prompt-outline.ts'

type Change = Pick<FetchAgentTimelinePayload, 'agentId' | 'epoch' | 'retirements'>

/**
 * @param outline - Navigation owner for this conversation.
 * @param current - The last full index, absent before its first load.
 * @param change - Accepted timeline epoch and retired ranges. A live operation supplies one range.
 * @param timeline - The same host that delivered the change.
 * @returns The visible index immediately and the authoritative refresh. A superseded refresh yields undefined.
 */
export function rewindPrompts(
  outline: PromptOutline, current: PromptIndex | undefined, change: Change, timeline: Pick<HostBackend['timeline'], 'prompts'>,
) {
  const { epoch, agentId, retirements = [] } = change
  function remaining(index: PromptIndex): PromptIndex {
    const prompts = index.prompts.filter(({ seq }) => !retirements.some(range => seq >= range.retireFromSeq && seq < range.seq))
    return { epoch: index.epoch, prompts }
  }
  // Rewinding need not change the epoch. A pending jump into a retired range must still be cancelled.
  outline.clear()
  const visible = current?.epoch === epoch ? remaining(current) : undefined
  const refreshed = outline.refresh(epoch, async () => remaining(await timeline.prompts(agentId)))
  return { visible, refreshed }
}
