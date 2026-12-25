/** Which agents can use a thing, as far as their providers say so. @module */
import type { PartSupport, PluginPart, PluginReach } from '@openatelier/agent-contracts/extensions'
import type { AgentEntry } from '@openatelier/agent-contracts/public'
import type { Thing } from './things.ts'

/** How an agent takes a thing. */
export type Reach =
  | { readonly kind: 'whole' }
  /** Every part there can be; what this one has is not known yet. */
  | { readonly kind: 'any-part' }
  /** These parts, if this one has them; what it has is not known yet. */
  | { readonly kind: 'if-any'; readonly takes: readonly PluginPart[] }
  | { readonly kind: 'without'; readonly lost: readonly PluginPart[] }
  | { readonly kind: 'nothing'; readonly lost: readonly PluginPart[] }
  /** Not a server that is reached this way. */
  | { readonly kind: 'other-transport' }
  /** Its provider takes nothing of the kind yet. */
  | { readonly kind: 'not-connected' }

function isTaken({ support }: PartSupport): boolean {
  return support !== 'unsupported'
}

function reachOfPlugin({ inputs }: AgentEntry, parts: readonly PartSupport[] | undefined): Reach {
  const takes = inputs.plugins.filter(isTaken)
  if (takes.length === 0) return { kind: 'not-connected' }
  if (parts === undefined) return takes.length === inputs.plugins.length ? { kind: 'any-part' } : { kind: 'if-any', takes: takes.map(({ part }) => part) }
  const lost = parts.filter(part => !isTaken(part)).map(({ part }) => part)
  if (lost.length === 0) return { kind: 'whole' }
  return { kind: lost.length === parts.length ? 'nothing' : 'without', lost }
}

/**
 * How an agent takes a thing.
 * @param agent - the agent.
 * @param thing - the thing.
 * @param read - of a plugin that is on this computer: how the agents take its parts.
 * @returns how.
 */
export function reachOf(agent: AgentEntry, thing: Pick<Thing, 'kind' | 'added' | 'item'>, read = thing.added?.reach): Reach {
  const { inputs } = agent
  const { kind, added, item } = thing
  if (kind === 'skill') return { kind: inputs.skills === true ? 'whole' : 'not-connected' }
  if (kind === 'plugin') return reachOfPlugin(agent, read?.find(({ agentId }) => agentId === agent.id)?.parts ?? (read === undefined ? undefined : []))
  const type = added?.server?.transport.type ?? item?.server?.type
  if (type !== undefined && inputs.mcp[type] === true) return { kind: 'whole' }
  return { kind: Object.values(inputs.mcp).includes(true) ? 'other-transport' : 'not-connected' }
}

/** @param reach - how an agent takes a thing. @returns whether it surely gets something out of it. */
export function isOfUse({ kind }: Reach): boolean {
  return kind === 'whole' || kind === 'without'
}

/** How the agents take a plugin that was looked into. */
export type ReadReach = readonly PluginReach[]
