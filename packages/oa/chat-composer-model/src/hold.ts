/**
 * What keeps a conversation from being talked in although nothing is wrong with the conversation itself: its CLI or
 * connection is gone or not set up yet. It says the one thing to do about that, never two at once.
 */
import type { AgentEntry, SupplierEntry } from '@openatelier/agent-contracts/public'
import type { Item } from './types.ts'

/**
 * What gets a CLI going. `addProvider`: it is there and runs on nothing yet. `look`: it is there and does not run, and its
 * settings say what is wrong.
 */
export type Step = 'add' | 'addProvider' | 'turnOn' | 'fillKey' | 'install' | 'look'

/** One CLI a new conversation could start with, one step away from that. */
export interface CliStep {
  readonly cli: Item
  readonly step: Step
  /** The connection the step is about. */
  readonly supplierId?: string
}

/** Why a conversation that started does not go on. `name` is what the user knows as missing: a CLI or a connection. */
export interface StartedHold extends Omit<CliStep, 'step'> {
  readonly kind: 'cli-removed' | 'supplier-removed' | 'key-missing'
  /** Absent for a removed connection nobody remembers the name of. */
  readonly name?: string
  /** Another connection of the CLI can take the conversation over. */
  readonly canMove: boolean
}

/** Why a new conversation cannot start: there is no CLI, all are turned off, or each lacks something of its own. */
export interface DraftHold {
  readonly kind: 'no-cli' | 'all-off' | 'steps-left'
  readonly steps: readonly CliStep[]
}

/** What keeps a conversation from being talked in. */
export type Hold = StartedHold | DraftHold

/** It is not known yet: whatever held before still does. */
export const UNSETTLED = 'unsettled'
/** What is found out about a hold. */
export type Finding = Hold | typeof UNSETTLED | undefined

/**
 * Tell whether a new conversation can start on a connection.
 * @param supplier - the connection.
 * @returns whether it is offered and nothing is known that would stop it.
 */
export function canStartOn({ unlisted, status, models, problem }: SupplierEntry): boolean {
  return unlisted !== true && status === 'ready' && models.length > 0 && problem === undefined
}

function itemOf({ id, label, icon }: AgentEntry): Item {
  return { id, label, ...icon === undefined ? {} : { icon } }
}

/** One whose background process waits for the last one to end is there within a minute. */
function isSettling({ availability, unreachable }: AgentEntry): boolean {
  const isComing = availability === 'unreachable' && (unreachable === undefined || unreachable === 'leaving')
  return availability === 'loading' || availability === 'not-connected' || isComing
}

function stepOf(agent: AgentEntry): CliStep {
  const cli = itemOf(agent)
  if (agent.removed) return { cli, step: 'add' }
  if (agent.unlisted) return { cli, step: 'turnOn' }
  if (agent.availability === 'not-installed') return { cli, step: 'install' }
  if (agent.availability === 'ready' && agent.suppliers.length === 0) return { cli, step: 'addProvider' }
  const offered = agent.suppliers.filter(({ unlisted }) => !unlisted)
  const keyless = offered.find(({ problem }) => problem === 'key-missing')
  return keyless === undefined ? { cli, step: 'look' } : { cli, step: 'fillKey', supplierId: keyless.id }
}

/**
 * Find out whether a new conversation can start with anything.
 * @param known - every agent, with the removed ones; empty while the directory has not answered.
 * @returns what keeps it, or undefined while one agent will do.
 */
export function draftHold(known: readonly AgentEntry[]): Finding {
  if (known.length === 0) return UNSETTLED
  const present = known.filter(({ removed }) => !removed)
  if (present.length === 0) return { kind: 'no-cli', steps: known.map(stepOf) }
  const offered = present.filter(({ unlisted }) => !unlisted)
  if (offered.length === 0) return { kind: 'all-off', steps: present.map(stepOf) }
  if (offered.some(agent => agent.availability === 'ready' && agent.suppliers.some(canStartOn))) return undefined
  return offered.some(isSettling) ? UNSETTLED : { kind: 'steps-left', steps: present.map(stepOf) }
}

/** What is known of a conversation that started. */
export interface Started {
  readonly agent: AgentEntry | undefined
  readonly supplierId: string | undefined
  /** The connections it can be moved to, whatever their state. */
  readonly reachable: readonly string[]
}

/**
 * Find out whether a conversation can go on.
 * @param started - what is known of it.
 * @returns what keeps it, the furthest from a remedy first; undefined when nothing does, also when its CLI is turned off.
 */
export function startedHold({ agent, supplierId, reachable }: Started): Finding {
  if (agent === undefined) return undefined
  const cli = itemOf(agent)
  if (agent.removed) return { kind: 'cli-removed', cli, name: cli.label, canMove: false }
  if (isSettling(agent)) return UNSETTLED
  if (agent.availability !== 'ready' && agent.suppliers.length === 0 || supplierId === undefined) return undefined
  const canMove = agent.suppliers.some(entry => entry.id !== supplierId && reachable.includes(entry.id) && canStartOn(entry))
  const supplier = agent.suppliers.find(({ id }) => id === supplierId)
  const about = { cli, supplierId, canMove }
  if (supplier === undefined) {
    const name = agent.formerSuppliers?.[supplierId]
    return { kind: 'supplier-removed', ...about, ...name === undefined ? {} : { name } }
  }
  const { problem, official, label } = supplier
  if (problem !== 'key-missing') return undefined
  return { kind: 'key-missing', ...about, name: official ? cli.label : label }
}
