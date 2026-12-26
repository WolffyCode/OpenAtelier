/** Provider modes and the pending mode of an imported session. */
import type { ModeEntry, ModeLevel } from '@openatelier/agent-contracts/public'
import type { JsonValue } from '@getpaseo/protocol/agent-types'
import type { PaseoAgent } from './agent.ts'
import type { AgentSnapshot } from './client.ts'

type DaemonMode = AgentSnapshot['availableModes'][number]

/** Levels at which the user is still asked. */
const attended: readonly ModeLevel[] = ['ask-always', 'ask-beyond-workspace']

/** Agent metadata of a Session that is not in its own mode yet: the mode it is to be set to. Nothing offers it until then. */
const startingModeKey = 'oa.startingMode'

/** @param agent The agent described.
 * @param listed What the daemon lists for it, empty while it lists nothing.
 * @returns The daemon's modes in order. Planning has a separate switch.
 */
export function modeEntries(agent: PaseoAgent, listed: readonly DaemonMode[]): ModeEntry[] {
  return listed.flatMap(({ id, label, description = '', isUnattended }): ModeEntry[] => {
    if (id === agent.planningModeId) return []
    const known = agent.modes.find(mode => mode.id === id)
    if (!known) return [{ id, label, description, unattended: true }]
    const { level, practice } = known
    return [{ id, label, description, standing: { level, practice }, unattended: !attended.includes(level) || isUnattended === true }]
  })
}

/** @param agent The agent asked for.
 * @returns The mode a new Session starts in unless the user chooses another: the one that asks for nothing, or the most
 * cautious for an agent without one.
 */
export function defaultModeId(agent: PaseoAgent): string {
  return agent.modes.find(({ level }) => level === 'never-ask')?.id ?? mostCautiousModeId(agent)
}

/** @param agent The agent asked for.
 * @returns The mode of a Session whose own the user chose is not known.
 */
export function mostCautiousModeId(agent: PaseoAgent): string {
  return agent.modes[0].id
}

/** @param agent The agent asked for.
 * @param modeId One mode.
 * @param otherId Another one.
 * @returns Whether the first asks about more. One nothing is known of counts as one that asks for nothing.
 */
export function isStricter(agent: PaseoAgent, modeId: string, otherId: string | null): boolean {
  const placeOf = (id: string | null) => {
    const place = agent.modes.findIndex(mode => mode.id === id)
    return place < 0 ? agent.modes.length : place
  }
  return placeOf(modeId) < placeOf(otherId)
}

/** @returns The selected mode for the first launch. */
export function creationMode(_: PaseoAgent, modeId: string): { readonly modeId: string; readonly metadata: Record<string, JsonValue> } {
  return { modeId, metadata: {} }
}

/** @param modeId Mode a Session is to be set to before it is offered.
 * @returns The metadata that says so.
 */
export function startingIn(modeId: string): Record<string, JsonValue> {
  return { [startingModeKey]: modeId }
}

/** @param metadata An agent's metadata.
 * @returns The mode its Session still has to be set to, or undefined when it is in its own.
 */
export function startingMode(metadata: AgentSnapshot['metadata']): string | undefined {
  const modeId = metadata?.[startingModeKey]
  return typeof modeId === 'string' ? modeId : undefined
}

/** @param agent An agent that is in its own mode now.
 * @returns The change of its metadata that has its Session offered, and the agent with it.
 */
export function settled(agent: AgentSnapshot): { readonly patch: Record<string, JsonValue>; readonly agent: AgentSnapshot } {
  const { [startingModeKey]: _reached, ...metadata } = agent.metadata ?? {}
  return { patch: { [startingModeKey]: null }, agent: { ...agent, metadata } }
}
