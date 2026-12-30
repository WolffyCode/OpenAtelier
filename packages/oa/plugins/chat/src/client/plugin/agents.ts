import { methods, type AgentsItem, type AgentSnapshotPayload, type PluginStream } from '@openatelier/contracts-backend'
import type { ChatApi, ChatCalls } from '../model/index.ts'

/**
 * One window owns one directory stream. A reader failure must not reconnect any conversation.
 * The directory lists active agents only and never says why one is missing.
 *
 * @param api - The window's connection.
 * @param receive - Takes each listed or changed agent.
 * @param recheck - Asks again for the open agents that the given test finds missing.
 * @returns Starts or stops the stream.
 */
export function watchAgents(api: ChatApi, receive: (agent: AgentSnapshotPayload) => void,
  recheck: (isMissing: (agentId: string) => boolean) => void) {
  let stream: PluginStream<AgentsItem> | undefined
  let retry: ReturnType<typeof setTimeout> | undefined
  let revision = 0
  let delay = 1500

  async function follow(owner: number) {
    try {
      const feed = (api as ChatCalls).subscribe(methods.watchAgents, [])
      stream = feed
      for await (const item of feed) {
        if (owner !== revision) return
        if (item.kind === 'snapshot') {
          delay = 1500
          const listed = new Set(item.value.entries.map(({ agent }) => agent.id))
          for (const { agent } of item.value.entries) receive(agent)
          recheck(agentId => !listed.has(agentId))
        } else if (item.value.type === 'agent_update') {
          const change = item.value.payload
          if (change.kind === 'upsert') receive(change.agent)
          else recheck(agentId => agentId === change.agentId)
        }
      }
    } catch {
      // The next snapshot replaces the missed updates. The existing timelines remain live.
    }
    if (owner !== revision) return
    stream = undefined
    retry = setTimeout(() => { retry = undefined; void follow(owner) }, delay)
    delay = Math.min(30_000, delay * 2)
  }

  return (needed: boolean) => {
    if (needed) {
      if (!stream && !retry) void follow(++revision)
      return
    }
    revision++
    clearTimeout(retry)
    retry = undefined
    delay = 1500
    void stream?.release().catch(error => globalThis.reportError(error))
    stream = undefined
  }
}
