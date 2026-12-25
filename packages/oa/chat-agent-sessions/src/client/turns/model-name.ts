/** What the user knows a model as. */
import type { AgentEntry } from '@openatelier/agent-contracts/public'

/**
 * Find the name of a model.
 * @param agent - the agent it ran with.
 * @param modelId - the model as the agent calls it.
 * @returns its name on any connection of the agent, or else what the agent calls it.
 */
export function modelName(agent: AgentEntry | undefined, modelId: string | undefined): string | undefined {
  const models = agent?.suppliers.flatMap(({ models: offered }) => offered) ?? []
  return models.find(({ id }) => id === modelId)?.label ?? modelId
}
