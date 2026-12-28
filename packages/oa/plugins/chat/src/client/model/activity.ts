/** Live turn and permission events have identities independent of the timeline cursor. */
import type { AgentPermissionRequest, AgentSnapshotPayload, AgentStreamMessage } from '@openatelier/contracts-backend'
import type { ChatState } from './types.ts'

type Event = AgentStreamMessage['payload']['event']

type Cancellation = { turnId?: string }

function permission(request: AgentPermissionRequest, provider: string, responding: boolean) {
  const { input, name } = request
  let supported = false
  if (request.kind === 'tool' && request.provider === provider && !request.mcp && !request.actions?.length &&
    typeof input?.command === 'string' && input.command.trim()) {
    const codex = provider === 'codex' && name === 'CodexBash'
    if (codex || (provider === 'claude' && name === 'Bash')) {
      const optional = codex ? 'cwd' : 'description'
      supported = Object.keys(input).every(key => key === 'command' || key === optional) &&
        (input[optional] === undefined || typeof input[optional] === 'string')
    }
  }
  return { request, supported, responding }
}

/** The native snapshot owns recovery. Duplicate events cannot reopen a resolved request or a finished turn. */
export class Activity {
  private resolved = new Set<string>()
  private finished = new Set<string>()
  private current?: string
  private cancellation?: Cancellation
  private responding = new Set<string>()

  /** A cancellation owns its rejection only until the turn ends or a different turn starts. */
  beginStop() {
    this.cancellation = { turnId: this.current }
    return this.cancellation
  }

  rejectStop(operation: Cancellation, unconfirmed: boolean): boolean {
    if (operation !== this.cancellation) return false
    if (!unconfirmed) this.cancellation = undefined
    return true
  }

  private setTurn(running: boolean, turnId?: string): boolean {
    if (!running || (turnId && this.cancellation?.turnId && turnId !== this.cancellation.turnId)) {
      this.cancellation = undefined
    }
    if (this.cancellation && turnId) this.cancellation.turnId = turnId
    this.current = turnId
    return !!this.cancellation
  }

  /** Snapshot refreshes replace request details, while delivery belongs to the request ID. */
  setResponding(requestId: string, state: ChatState, responding: boolean) {
    if (this.resolved.has(requestId)) return state.permissions
    if (responding) this.responding.add(requestId)
    else this.responding.delete(requestId)
    return state.permissions.map(p => p.request.id === requestId ? { ...p, responding } : p)
  }

  snapshot(agent: AgentSnapshotPayload, state: ChatState): Partial<ChatState> {
    const turnId = agent.activeTurn?.turnId
    const permissions = agent.pendingPermissions.filter(request => !this.resolved.has(request.id)).map((request) => {
      const item = permission(request, agent.provider, this.responding.has(request.id))
      if (agent.pendingPermissions.filter(other => other.id === request.id).length > 1) item.supported = false
      return item
    })
    const running = Boolean(turnId || agent.status === 'running' || agent.status === 'initializing' ||
      agent.nextTurnPending || permissions.length)
    const same = running && state.turn?.type === 'turn_started' && state.turn.turnId === turnId
    let turn = state.turn
    if (!same && (running || turn?.type === 'turn_started')) turn = null
    return { agent, permissions, running, turn, stopping: this.setTurn(running, turnId) }
  }

  resolve(requestId: string, state: ChatState): Partial<ChatState> {
    this.responding.delete(requestId)
    this.resolved.add(requestId)
    return { permissions: state.permissions.filter(p => p.request.id !== requestId) }
  }

  update(event: Event, state: ChatState): Partial<ChatState> | undefined {
    const type = event.type
    switch (event.type) {
      case 'turn_started':
        if (event.turnId && this.finished.has(event.turnId)) return
        return { running: true, turn: event, stopping: this.setTurn(true, event.turnId) }
      case 'turn_canceled':
      case 'turn_completed':
      case 'turn_failed': {
        if (event.turnId) {
          if (this.finished.has(event.turnId)) return
          this.finished.add(event.turnId)
          if (this.current && this.current !== event.turnId) return
        }
        this.setTurn(false)
        for (const { request } of state.permissions) {
          this.responding.delete(request.id)
          this.resolved.add(request.id)
        }
        return {
          turn: event, running: event.type !== 'turn_failed' && !!event.nextTurnPending,
          permissions: [], stopping: false,
        }
      }
      case 'permission_requested': {
        const request = event.request
        if (this.resolved.has(request.id) || state.permissions.some(p => p.request.id === request.id)) return
        const item = permission(request, state.agent!.provider, this.responding.has(request.id))
        return { running: true, permissions: [...state.permissions, item] }
      }
      case 'permission_resolved':
        return this.resolve(event.requestId, state)
      case 'thread_started':
      case 'attention_required':
      case 'timeline':
        return
      default:
        // Unknown extensions are diagnostic only. Never expose their payloads.
        return { unsupported: type }
    }
  }
}
