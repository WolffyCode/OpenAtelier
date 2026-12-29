/** List only the native conversations that this bridge is allowed to open. */
import { getParentAddressFromLabels } from '@getpaseo/protocol/agent-labels'
import { BackendError, parseAgentHistory, type AgentHistory } from '@openatelier/contracts-backend'
import type { Configuration } from '@openatelier/backend-core-configuration'
import type { PaseoConnection } from '@openatelier/paseo-service-runtime'
import { authorize, invoke } from './access.ts'

export async function history(config: Configuration, connection: PaseoConnection): Promise<AgentHistory> {
  const agents: AgentHistory['agents'] = []
  const parents = new Map<string, string>()
  const seen = new Set<string>()
  const cursors = new Set<string>()
  let cursor: string | undefined
  for (;;) {
    const page = await invoke(connection, () => connection.client.fetchAgents({
      filter: { workspaceId: connection.workspaceId, cwd: config.workspacePath, excludeSubagents: false },
      order: 'updated_at',
      page: { limit: 100, ...(cursor ? { cursor } : {}) },
    }))
    for (const { agent } of page.entries) {
      if (seen.has(agent.id)) continue
      try {
        authorize(config, connection, agent.id, agent)
      } catch (error) {
        if (error instanceof BackendError && (error.code === 'oa:error.forbidden' || error.code === 'oa:error.not-found')) continue
        throw error
      }
      const parent = getParentAddressFromLabels(agent.labels, connection.serverId)
      if (parent?.serverId === connection.serverId && parent.agentId !== agent.id) parents.set(agent.id, parent.agentId)
      seen.add(agent.id)
      agents.push({ id: agent.id, title: agent.title?.slice(0, 2048) ?? null, provider: agent.provider })
    }
    if (!page.pageInfo.hasMore) break
    const next = page.pageInfo.nextCursor
    if (!next || cursors.has(next)) throw new BackendError('oa:error.invalid')
    if (cursors.size >= 19) throw new BackendError('oa:error.overflow')
    cursors.add(next)
    cursor = next
  }
  // A child may precede its parent in the native update order.
  for (const agent of agents) {
    const parent = parents.get(agent.id)
    if (parent && seen.has(parent)) agent.parentAgentId = parent
  }
  return parseAgentHistory({ agents })
}
