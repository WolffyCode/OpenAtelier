/**
 * The call a request about an MCP tool is for, when the daemon passes on neither its id nor its input. The history has the
 * call by then, and it is only taken for the one asked about when it cannot be any other.
 */
import { createHash } from 'node:crypto'
import type { FoundCall, PaseoAgent, PermissionRequest } from './agent.ts'
import type { CallNotes } from './call-notes.ts'
import type { TimelineEntry } from './client.ts'

type Item = TimelineEntry['item']
type Input = FoundCall['input']

/** What is known of an agent at one moment. */
export interface Moment {
  readonly agentId: string
  /** The agent's own id of the conversation. */
  readonly sessionId: string | undefined
  /** The turn that runs. */
  readonly turnId: string | undefined
  readonly requests: readonly PermissionRequest[]
  /** The history of at least the whole of that turn. */
  readonly rows: readonly { readonly turnId?: string | undefined; readonly item: Item }[]
}

/** What the daemon puts where it cut a string (paseo 0.22.2 agent-timeline-content.ts). */
const cutMarker = '…[truncated'

/** The daemon keeps an item of the history small. It marks a string it cut, and keeps every field of an object, but drops
 * elements of an array without a trace, so an input with an array in it may lack some.
 * @param value Input of a call as the history has it.
 * @returns Whether nothing of it can be missing.
 */
function isWhole(value: unknown): boolean {
  if (typeof value === 'string') {
    return !value.includes(cutMarker)
  }
  if (typeof value !== 'object' || value === null) {
    return true
  }
  return !Array.isArray(value) && Object.values(value).every(isWhole)
}

/** @param value Input of a call as the history has it.
 * @returns Whether it is an object, as the input of every MCP tool.
 */
function isInput(value: unknown): value is Input {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** @param one An MCP tool.
 * @param other Another.
 * @returns Whether both are the same tool of the same server.
 */
function isSameTool(one: PermissionRequest['mcp'], other: PermissionRequest['mcp']): boolean {
  return one !== undefined && one.server === other?.server && one.tool === other.tool
}

/** The daemon passes a request on at once and the calls in turn, so a call may be missing from the history when its request
 * is there, and an earlier one of the same tool be the only one in it. That one has a request of its own, open or answered,
 * and is left out for it.
 * @param agent The agent asking.
 * @param request One of its requests.
 * @param now What is known of the agent.
 * @param notes What was answered before.
 * @returns The call, or undefined when there is none, it could be another, or part of its input may be missing.
 */
function foundFor(agent: PaseoAgent, request: PermissionRequest, now: Moment, notes: CallNotes): FoundCall | undefined {
  if (now.turnId === undefined || agent.takesInputFromHistory?.(request, now.sessionId) !== true) {
    return undefined
  }
  const running = now.rows.flatMap(({ turnId, item }) => (
    item.type === 'tool_call' && item.status === 'running' && isSameTool(item.mcp, request.mcp) ? [{ turnId, item }] : []
  ))
  const [row] = running
  const isOnlyRequest = now.requests.filter(({ mcp }) => isSameTool(mcp, request.mcp)).length === 1
  if (!row || running.length > 1 || !isOnlyRequest || row.turnId !== now.turnId) {
    return undefined
  }
  const { callId, detail } = row.item
  const isTaken = notes.isAnswered(now.agentId, callId, request.id)
  if (isTaken || detail.type !== 'unknown' || !isInput(detail.input) || !isWhole(detail.input)) {
    return undefined
  }
  return { id: callId, input: detail.input }
}

/** @param agent The agent asking.
 * @param now What is known of it.
 * @param notes What was answered before.
 * @returns Its requests, those about a call found in the history with that call and its input.
 */
export function withCalls(agent: PaseoAgent, now: Moment, notes: CallNotes): PermissionRequest[] {
  return now.requests.map((request) => {
    const call = foundFor(agent, request, now, notes)
    return call ? { ...request, call, input: call.input, detail: { type: 'unknown', input: call.input, output: null } } : request
  })
}

/** @param agent The agent asking.
 * @param request One of its requests.
 * @returns The call it is about: by the agent's own word, or as found in the history.
 */
export function callOf(agent: PaseoAgent, request: PermissionRequest): string | undefined {
  return agent.callIn(request) ?? request.call?.id
}

/** @param request A request.
 * @returns What the ids of its approvals start with. They name what the user was shown of a call that was found, so an
 * approval of it never goes to another one.
 */
export function approvalPrefix({ id, call }: PermissionRequest): string {
  return call ? `${id}:${createHash('sha256').update(JSON.stringify([call.id, call.input])).digest('hex')}` : id
}
