/** What the user should know of a skill, MCP server or plugin before a role carries it. @module */
import type { PluginPart, PluginRun } from '@openatelier/agent-contracts/extensions'
import type { AgentEntry } from '@openatelier/agent-contracts/public'
import type { Thing } from '@openatelier/agent-market/client/contract'
import { namesOf, reachOf } from '@openatelier/agent-market/client/parts'
import type { Words } from './part-props.ts'

/** @param thing - a thing. @returns whether it needs something of the user before an agent can have it. */
export function isTroubled({ added }: Thing): boolean {
  return added === undefined || added.status !== 'ready' || added.missing.length > 0
}

/**
 * What keeps a thing from being carried.
 * @param thing - the thing.
 * @param t - the copy.
 * @returns the reason and what the user can do about it; undefined when nothing does.
 */
export function troubleOf({ added }: Thing, t: Words): { readonly tone: 'bad' | 'warn'; readonly text: string; readonly mend: string } | undefined {
  if (added === undefined) return undefined
  if (added.status !== 'ready') return { tone: 'bad', text: t(added.status === 'missing' ? 'thing.missing' : 'thing.broken'), mend: t('thing.look') }
  if (added.missing.length > 0) return { tone: 'warn', text: t('thing.needs', { names: namesOf(added.missing) }), mend: t('thing.fill') }
  return undefined
}

/**
 * What a thing runs on the user's computer; what is only reached over the network is not among it.
 * @param thing - the thing.
 * @returns the commands.
 */
export function commandsOf({ added }: Thing): readonly string[] {
  const isAddress = ({ command }: PluginRun): boolean => /^https?:\/\//u.test(command)
  return (added?.runs ?? []).filter(run => !isAddress(run)).map(run => (run.kind === 'hook' ? `${run.name}: ${run.command}` : run.command))
}

/**
 * Which agents cannot use a thing, or a part of it. An agent that takes nothing of the kind yet is left out: that is so for
 * everything, and the page says it once.
 * @param thing - the thing.
 * @param agents - the agents.
 * @param t - the copy.
 * @returns the words; undefined when all of them can use all of it.
 */
export function limitsOf(thing: Thing, agents: readonly AgentEntry[], t: Words): string | undefined {
  const reached = agents.map(agent => ({ name: agent.label, reach: reachOf(agent, thing) }))
  const wordsFor = (kind: 'nothing' | 'without'): string | undefined => {
    const found = reached.flatMap(({ name, reach }) => (reach.kind === kind ? [{ name, lost: reach.lost }] : []))
    if (found.length === 0) return undefined
    const partName = (part: PluginPart): string => t(`part.${part}`)
    const parts = [...new Set(found.flatMap(({ lost }) => lost))].map(partName).join(t('separator'))
    return t(`limit.${kind}`, { agents: found.map(({ name }) => name).join(t('separator')), parts })
  }
  const others = reached.filter(({ reach }) => reach.kind === 'other-transport').map(({ name }) => name)
  const transport = others.length === 0 ? undefined : t('limit.transport', { agents: others.join(t('separator')) })
  return wordsFor('nothing') ?? wordsFor('without') ?? transport
}
