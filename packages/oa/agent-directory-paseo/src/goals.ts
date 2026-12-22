/**
 * An agent that is given a goal goes on by itself, in turns the daemon does not start (`PaseoAgent.goals`). Codex is told
 * its mode only as the daemon starts a turn, so those turns run in the mode told last, whatever the Session has been set to
 * since (measured on Codex 0.177.4 behind Paseo 0.22.2). So a goal is only started once a message has told the mode, and
 * one that runs is paused before the mode changes.
 */
import { randomUUID } from 'node:crypto'
import type { JsonValue } from '@getpaseo/protocol/agent-types'
import type { PaseoAgent } from './agent.ts'
import type { AgentSnapshot, PaseoClient as Client, TimelineEntry } from './client.ts'
import { ProviderFailure } from './failure.ts'

/** Agent metadata: when the mode, or the switch to plan first, was last set. Only a turn started since has told it. */
const modeSetKey = 'oa.modeSetAt'
/** Agent metadata that marks a Session given a goal that nobody ended here since. */
const goalKey = 'oa.goal'
/** Agent metadata: when a goal was paused for a change of the mode, until the next message. */
const pausedKey = 'oa.goalPausedAt'

/** Begins the message id of a pause sent here, which the user did not type. */
const pausePrefix = 'oa-goal-pause-'

/** How the daemon names a turn it did not start. */
const ownTurn = 'autonomous-'
/** How far back a turn that told the mode is looked for. Beyond it the user sends one more message. */
const rows = 200
const answerMs = 10_000
const pollMs = 100

type Metadata = Record<string, JsonValue>

/** @param agent The agent served.
 * @param text A message as it is sent.
 * @returns What follows the goal command in it, or undefined for any other message. As the daemon reads it, which also
 * takes a command out of the tags around a message of another agent.
 */
function goalIn({ goals }: PaseoAgent, text: string): string | undefined {
  if (goals === undefined) {
    return undefined
  }
  const readings = [text, text.replaceAll(/<[^>]*>/gu, '')].map(reading => reading.trim())
  const start = `/${goals.command}`
  const command = readings.find(reading => reading.startsWith(start) && !/^\S/u.test(reading.slice(start.length)))
  return command?.slice(start.length).trim()
}

/** @param agent The agent served.
 * @param text A message as it is sent.
 * @returns What it does to a goal: `starts` one or goes on with it, or `ends` it. Undefined for any other message.
 */
export function goalCommand(agent: PaseoAgent, text: string): 'starts' | 'ends' | undefined {
  const words = goalIn(agent, text)
  if (words === undefined) {
    return undefined
  }
  return agent.goals?.quiet.includes(words.toLowerCase()) === true ? 'ends' : 'starts'
}

/** @param agent The agent served.
 * @returns The metadata to write as its mode is set or its process starts anew, once before and once after.
 */
export function modeSetNow({ goals }: PaseoAgent): Metadata {
  return goals === undefined ? {} : { [modeSetKey]: Date.now() }
}

/** Starts an agent's process anew. The new one has been told no mode by a turn, whatever the one before had been told.
 * @param client Connected daemon.
 * @param agent The agent served.
 * @param agentId Agent to start.
 */
export async function startAnew(client: Client, agent: PaseoAgent, agentId: string): Promise<void> {
  const mark = async () => {
    const patch = modeSetNow(agent)
    if (Object.keys(patch).length > 0) {
      await client.setAgentMetadata(agentId, patch)
    }
  }
  await mark()
  await client.refreshAgent(agentId)
  await mark()
}

/**
 * The messages handed to each agent since its mode, or the switch to plan first, was last set here. The daemon reads the mode
 * as it starts a turn and records the message only once the agent has taken the turn, so by the times alone a turn that was
 * starting as the mode changed would seem to have been told the new one.
 */
export class HandedMessages {
  private readonly byAgent = new Map<string, Set<string>>()

  /** @param agentId Agent it goes to.
   * @param messageId A message handed over for the first time.
   */
  add(agentId: string, messageId: string): void {
    const handed = this.byAgent.get(agentId) ?? new Set()
    this.byAgent.set(agentId, handed.add(messageId))
  }

  /** @param agentId Agent whose mode is about to be set. */
  forget(agentId: string): void {
    this.byAgent.delete(agentId)
  }

  /** @param agentId Agent asked about.
   * @param item A row of its history.
   * @returns Whether it is one of those messages.
   */
  has(agentId: string, item: Extract<TimelineEntry['item'], { type: 'user_message' }>): boolean {
    const handed = this.byAgent.get(agentId)
    return handed !== undefined && [item.clientMessageId, item.messageId].some(id => id !== undefined && handed.has(id))
  }
}

/** When the process of an agent was last seen to go, other than for a start made here, which is marked on the agent. */
export class LostProcesses {
  private readonly goneAt = new Map<string, number>()
  private readonly gone = new Set<string>()

  /** @param agent Daemon agent as just read. */
  saw({ id, status, updatedAt }: AgentSnapshot): void {
    if (status !== 'closed' && status !== 'error') {
      this.gone.delete(id)
      return
    }
    // One that is gone still changes, also as a message is on its way to its next process.
    if (!this.gone.has(id)) {
      this.gone.add(id)
      this.goneAt.set(id, Date.parse(updatedAt))
    }
  }

  /** @param agentId Agent asked about.
   * @returns The time before which nothing its process was told is known to still hold.
   */
  of(agentId: string): number {
    return this.goneAt.get(agentId) ?? 0
  }
}

/** @param command What a message does to a goal, or undefined for one that does nothing to it.
 * @param metadata The agent's metadata.
 * @returns The change of it for that message, or undefined when there is none.
 */
export function goalNoted(command: ReturnType<typeof goalCommand>, metadata: AgentSnapshot['metadata']): Metadata | undefined {
  const isPausedShown = metadata?.[pausedKey] !== undefined
  if (command === undefined) {
    return isPausedShown ? { [pausedKey]: null } : undefined
  }
  return { [goalKey]: command === 'starts' ? true : null, ...(isPausedShown ? { [pausedKey]: null } : {}) }
}

/** @param metadata The agent's metadata.
 * @returns When its goal was paused for a change of the mode, or null when the user has gone on since.
 */
export function goalPausedAt(metadata: AgentSnapshot['metadata']): number | null {
  const at = metadata?.[pausedKey]
  return typeof at === 'number' ? at : null
}

const isOwn = (turnId: string | undefined): boolean => turnId?.startsWith(ownTurn) === true

/** @param client Connected daemon.
 * @param snapshot Daemon agent as just read.
 * @param processSince Since when its process may have been running.
 * @param handed What was handed to it since the mode was set.
 * @returns Whether a turn the daemon started has run in this process since the mode was set: the agent answered in it, so it
 * had its start.
 */
export async function knowsMode(
  client: Client, { id, metadata }: AgentSnapshot, processSince: number, handed: HandedMessages,
): Promise<boolean> {
  const setAt = metadata?.[modeSetKey]
  const since = Math.max(processSince, typeof setAt === 'number' ? setAt : 0)
  const { entries } = await client.fetchAgentTimeline(id, { direction: 'tail', limit: rows, wholeTurns: true })
  // One that joined a running turn started none.
  const isStart = (entry: TimelineEntry) => entries.find(({ turnId }) => turnId === entry.turnId) === entry
  return entries.some((entry) => {
    const { item, turnId, timestamp } = entry
    const isMessage = item.type === 'user_message' && handed.has(id, item) && turnId !== undefined && !isOwn(turnId)
    const isAnswered = () => entries.some(other => other.turnId === turnId && !['user_message', 'error'].includes(other.item.type))
    return isMessage && Date.parse(timestamp) > since && isStart(entry) && isAnswered()
  })
}

/** @param item A row of the history.
 * @returns Whether it is a pause sent for a change of the mode.
 */
export function isPauseSentHere(item: TimelineEntry['item']): boolean {
  return item.type === 'user_message' && [item.clientMessageId, item.messageId].some(id => id?.startsWith(pausePrefix))
}

/** Pauses the goal of an agent that has one, before its mode changes.
 * @param client Connected daemon.
 * @param agent The agent served.
 * @param snapshot Daemon agent as just read.
 * @throws When the agent does not say that it is paused. The mode is not to be changed then.
 */
export async function pauseGoal(client: Client, { goals }: PaseoAgent, { id, metadata, status, activeTurn }: AgentSnapshot): Promise<void> {
  if (goals === undefined) {
    return
  }
  const newest = async () => (await client.fetchAgentTimeline(id, { direction: 'tail', limit: 1, wholeTurns: true })).entries.at(-1)
  // Codex can set itself a goal, and a Session taken over can come with one. What a turn that runs has set shows only in the
  // turns after it, so the pause is sent all the same.
  const isMarked = metadata?.[goalKey] === true
  const isRunning = status === 'running' || (activeTurn !== undefined && activeTurn !== null)
  if (!isMarked && !isRunning && !isOwn((await newest())?.turnId)) {
    return
  }
  const messageId = `${pausePrefix}${randomUUID()}`
  await client.sendAgentMessage(id, `/${goals.command} ${goals.pause}`, { messageId, activeTurnBehavior: 'steer' })
  const reply = await replyTo(client, id, messageId)
  if (reply.startsWith(goals.paused)) {
    await client.setAgentMetadata(id, { [goalKey]: null, [pausedKey]: Date.now() })
    return
  }
  if (!goals.none.test(reply)) {
    throw new ProviderFailure('goal-running', 'The agent did not pause its goal')
  }
  await client.setAgentMetadata(id, { [goalKey]: null })
}

/** @param client Connected daemon.
 * @param agentId Agent asked.
 * @param messageId Command sent to it, which starts no turn.
 * @returns What it said to that, or nothing when it did not answer in time.
 */
async function replyTo(client: Client, agentId: string, messageId: string): Promise<string> {
  const deadline = performance.now() + answerMs
  while (performance.now() < deadline) {
    const { entries } = await client.fetchAgentTimeline(agentId, { direction: 'tail', limit: rows, wholeTurns: true })
    const asked = entries.findIndex(({ item }) => (
      item.type === 'user_message' && (item.messageId === messageId || item.clientMessageId === messageId)
    ))
    // What a turn says meanwhile belongs to that turn. The answer to a command is recorded without one.
    const answer = asked < 0 ? undefined : entries.slice(asked + 1).find(({ item, turnId }) => item.type === 'assistant_message' && turnId === undefined)
    if (answer?.item.type === 'assistant_message') {
      return answer.item.text.trim()
    }
    await new Promise(resolve => setTimeout(resolve, pollMs))
  }
  return ''
}
