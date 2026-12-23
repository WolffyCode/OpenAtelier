/**
 * Planning first is a switch beside the mode, for every agent the same one. Codex has it itself. For an agent that plans in
 * a mode of its own (`PaseoAgent.planningModeId`) the switch is made here: the daemon has the agent in that mode, and the
 * mode the user chose is kept with the agent, shown all along and set again once the plan is over.
 */
import type { ConfigOption } from '@openatelier/agent-contracts/public'
import type { JsonValue } from '@getpaseo/protocol/agent-types'
import type { PaseoAgent } from './agent.ts'
import type { AgentSnapshot, PaseoClient as Client } from './client.ts'
import { modeSetNow } from './goals.ts'
import { mostCautiousModeId } from './modes.ts'

/** The daemon's name of Codex's own switch, taken for all. */
export const planningOption = 'plan_mode'

/** Agent metadata of the mode the user chose. Only read while the agent plans: at any other time the daemon says the mode. */
const chosenModeKey = 'oa.chosenMode'

/** @param agent The agent described.
 * @param snapshot Daemon agent.
 * @returns Whether it is in its planning mode, whoever put it there. Never for an agent whose planning is no mode.
 */
export function isPlanning(agent: PaseoAgent, { currentModeId }: AgentSnapshot): boolean {
  return agent.planningModeId !== undefined && currentModeId === agent.planningModeId
}

/** @param agent The agent described.
 * @param snapshot Daemon agent.
 * @returns The mode the user chose, which is not the planning one. While the agent plans and the choice is not known, the
 * most cautious; null when the daemon names no mode.
 */
export function chosenModeId(agent: PaseoAgent, snapshot: AgentSnapshot): string | null {
  if (!isPlanning(agent, snapshot)) {
    return snapshot.currentModeId
  }
  const chosen = snapshot.metadata?.[chosenModeKey]
  const isKnown = [...agent.modes, ...snapshot.availableModes].some(({ id }) => id === chosen && id !== agent.planningModeId)
  return typeof chosen === 'string' && isKnown ? chosen : mostCautiousModeId(agent)
}

/** @param agent The agent asked for.
 * @param modeId Mode chosen for its Session.
 * @returns The metadata that keeps it, for an agent that would otherwise lose it to its planning mode.
 */
export function chosenIn(agent: PaseoAgent, modeId: string): Record<string, JsonValue> {
  return agent.planningModeId === undefined ? {} : { [chosenModeKey]: modeId }
}

/** @param agent The agent described.
 * @param listed The modes the daemon lists for it.
 * @param isOn Whether it plans now.
 * @returns The switch, for an agent that plans in a mode the daemon has.
 */
export function planningSwitch(agent: PaseoAgent, listed: AgentSnapshot['availableModes'], isOn: boolean): ConfigOption[] {
  const isOffered = isOn || listed.some(({ id }) => id === agent.planningModeId)
  return isOffered ? [{
    id: planningOption, name: 'Plan', description: 'Plan first and change nothing until the plan is approved',
    category: 'planning', type: 'boolean', currentValue: isOn,
  }] : []
}

/** @param client Connected daemon.
 * @param agentId Agent to change.
 * @param patch What to keep with it, nothing for an agent nothing has to be kept of.
 */
async function noted(client: Client, agentId: string, patch: Record<string, JsonValue>): Promise<void> {
  if (Object.keys(patch).length > 0) {
    await client.setAgentMetadata(agentId, patch)
  }
}

/** Sets the mode the agent works in, which ends its planning.
 * @param client Connected daemon.
 * @param agent The agent served.
 * @param agentId Agent to change.
 * @param modeId Its mode from now on.
 * @returns Whether a turn runs that goes on in the mode before, as far as the daemon says.
 */
export async function enterMode(client: Client, agent: PaseoAgent, agentId: string, modeId: string): Promise<boolean> {
  // Forgotten first: if one of the steps fails, a later plan falls back to the most cautious mode, never to a wider one
  // the user has left.
  await noted(client, agentId, { ...(agent.planningModeId === undefined ? {} : { [chosenModeKey]: null }), ...modeSetNow(agent) })
  const notice = await client.setAgentMode(agentId, modeId)
  await noted(client, agentId, { ...chosenIn(agent, modeId), ...modeSetNow(agent) })
  return notice !== undefined && notice !== null
}

/** Changes the mode the user chose. An agent that plans goes on planning and takes the mode afterwards.
 * @param client Connected daemon.
 * @param agent The agent served.
 * @param snapshot Daemon agent as just read.
 * @param modeId The mode.
 * @returns Whether a turn runs that goes on in the mode before, as far as the daemon says.
 */
export async function chooseMode(client: Client, agent: PaseoAgent, snapshot: AgentSnapshot, modeId: string): Promise<boolean> {
  if (isPlanning(agent, snapshot)) {
    await client.setAgentMetadata(snapshot.id, chosenIn(agent, modeId))
    const now = await client.fetchAgent(snapshot.id)
    if (now && isPlanning(agent, now.agent)) {
      return false
    }
    // The plan ended meanwhile, in the mode chosen before.
  }
  return enterMode(client, agent, snapshot.id, modeId)
}

/** Changes the switch of an agent that has one itself, which it is told as it is told its mode.
 * @param client Connected daemon.
 * @param agent The agent served.
 * @param agentId Agent to change.
 * @param patch The switch.
 */
export async function switchOwnPlanning(
  client: Client, agent: PaseoAgent, agentId: string, patch: Readonly<Record<string, string | boolean>>,
): Promise<void> {
  await noted(client, agentId, modeSetNow(agent))
  await client.setAgentOptions(agentId, patch)
  await noted(client, agentId, modeSetNow(agent))
}

/** Turns planning on or off for an agent that plans in a mode.
 * @param client Connected daemon.
 * @param agent The agent served.
 * @param snapshot Daemon agent as just read.
 * @param planningModeId Its planning mode.
 * @param isOn Whether it is to plan.
 */
export async function switchPlanning(
  client: Client, agent: PaseoAgent, snapshot: AgentSnapshot, planningModeId: string, isOn: boolean,
): Promise<void> {
  if (isOn === isPlanning(agent, snapshot)) {
    return
  }
  const modeId = chosenModeId(agent, snapshot) ?? mostCautiousModeId(agent)
  if (!isOn) {
    await client.setAgentMode(snapshot.id, modeId)
    return
  }
  await client.setAgentMetadata(snapshot.id, chosenIn(agent, modeId))
  await client.setAgentMode(snapshot.id, planningModeId)
}
