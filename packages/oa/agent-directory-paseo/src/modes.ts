/**
 * The modes of an agent: what the daemon lists, with the level each has here, and the start of a Session in a mode the
 * daemon does not take for a new one.
 */
import type { ModeEntry, ModeLevel } from '@openatelier/agent-contracts/public'
import type { JsonValue } from '@getpaseo/protocol/agent-types'
import type { AgentMode, PaseoAgent } from './agent.ts'
import type { AgentSnapshot } from './client.ts'

type DaemonMode = AgentSnapshot['availableModes'][number]

/** Levels at which the user is still asked, so a plan can go on in them. The user turns on the others in the modes. */
const attended: readonly ModeLevel[] = ['ask-always', 'ask-beyond-workspace']

/** Agent metadata of a Session that is not in its own mode yet: the mode it is to be set to. Nothing offers it until then. */
const startingModeKey = 'oa.startingMode'

/** @param agent The agent described.
 * @param listed What the daemon lists for it, empty while it lists nothing.
 * @returns Its modes, in the order of their levels, then those nothing is known of. The one it plans in is a switch instead
 * (`planningSwitch`).
 */
export function modeEntries(agent: PaseoAgent, listed: readonly DaemonMode[]): ModeEntry[] {
  if (listed.length === 0) {
    return []
  }
  const known = agent.modes.flatMap(({ id, level, practice, createdIn }): ModeEntry[] => {
    const mode = listed.find(candidate => candidate.id === id)
    // One the daemon never lists is there as long as the one it is created in.
    const isThere = mode !== undefined || listed.some(candidate => candidate.id === createdIn)
    const isUnattended = !attended.includes(level) || mode?.isUnattended === true
    return isThere ? [{
      id, label: mode?.label ?? id, description: mode?.description ?? '', standing: { level, practice }, unattended: isUnattended,
    }] : []
  })
  const isUnknown = ({ id }: DaemonMode) => id !== agent.planningModeId && !agent.modes.some(mode => mode.id === id)
  const others = listed.filter(isUnknown).map(({ id, label, description = '' }): ModeEntry => ({ id, label, description, unattended: true }))
  return [...known, ...others]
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

/** @param agent The agent whose plan it is.
 * @returns The modes it can be carried out in, the most cautious first.
 */
export function planModes(agent: PaseoAgent): string[] {
  return agent.modes.filter(({ level }) => attended.includes(level)).map(({ id }) => id)
}

/** @param agent The agent asked for.
 * @param modeId An offered mode.
 * @returns The mode the daemon creates the Session in, and the metadata that keeps it from being offered until it is in
 * its own.
 */
export function creationMode(agent: PaseoAgent, modeId: string): { readonly modeId: string; readonly metadata: Record<string, JsonValue> } {
  const createdIn = agent.modes.find((mode: AgentMode) => mode.id === modeId)?.createdIn
  return createdIn === undefined ? { modeId, metadata: {} } : { modeId: createdIn, metadata: startingIn(modeId) }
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
