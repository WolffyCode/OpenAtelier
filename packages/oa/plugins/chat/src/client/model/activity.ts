/** Live turn and permission events have identities independent of the timeline cursor. */
import { supportsPermission } from '@openatelier/contracts-backend'
import type {
  AgentPermissionRequest, AgentSnapshotPayload, AgentStreamMessage, PermissionResult, ProviderSelection, PublicError,
} from '@openatelier/contracts-backend'
import type { ChatState } from './types.ts'

type Event = AgentStreamMessage['payload']['event']

type Cancellation = { turnId?: string }

/** The native snapshot owns recovery. Duplicate events cannot reopen a resolved request or a finished turn. */
export class Activity {
  private resolved = new Set<string>()
  private finished = new Set<string>()
  private current?: string
  private cancellation?: Cancellation
  private responding = new Set<string>()
  // The prompt may disappear before the native resolution or the caller's receipt arrives.
  private decision?: { requestId: string; turnId?: string; error?: PublicError }

  beginDecision(requestId: string, state: ChatState): Partial<ChatState> {
    this.decision = { requestId, turnId: this.current }
    return { permissions: this.setResponding(requestId, state, true), error: null, permissionResult: null }
  }

  rejectDecision(requestId: string, state: ChatState, failure: PublicError): Partial<ChatState> {
    const unconfirmed = failure.code === 'oa:error.unconfirmed'
    const permissions = this.setResponding(requestId, state, unconfirmed)
    if (this.decision?.requestId !== requestId) return { permissions }
    if (unconfirmed) this.decision.error = failure
    else this.decision = undefined
    return { permissions, error: failure }
  }

  clearDecision(state: ChatState): Partial<ChatState> {
    const clearError = this.decision?.error === state.error
    this.decision = undefined
    return { permissionResult: null, ...(clearError ? { error: null } : {}) }
  }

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
    // Running snapshots can omit activeTurn. Only a terminal state ends the known turn.
    this.current = running ? turnId ?? this.current : undefined
    return !!this.cancellation
  }

  /** Snapshot refreshes replace request details, while delivery belongs to the request ID. */
  private setResponding(requestId: string, state: ChatState, responding: boolean) {
    if (this.resolved.has(requestId)) return state.permissions
    if (responding) this.responding.add(requestId)
    else this.responding.delete(requestId)
    return state.permissions.map(p => p.request.id === requestId ? { ...p, responding } : p)
  }

  private permission(request: AgentPermissionRequest, selection: ProviderSelection, agent: AgentSnapshotPayload) {
    const supported = supportsPermission(selection, agent.provider, request)
    return { request, supported, responding: this.responding.has(request.id) }
  }

  snapshot(agent: AgentSnapshotPayload, state: ChatState, selection: ProviderSelection): Partial<ChatState> {
    const turnId = agent.activeTurn?.turnId
    if (turnId && this.current && turnId !== this.current) {
      for (const { request } of state.permissions) this.resolvePrompt(request.id)
    }
    const permissions = agent.pendingPermissions.filter(request => !this.resolved.has(request.id)).map((request) => {
      const item = this.permission(request, selection, agent)
      if (agent.pendingPermissions.filter(other => other.id === request.id).length > 1) item.supported = false
      return item
    })
    const running = Boolean(turnId || agent.status === 'running' || agent.status === 'initializing' ||
      agent.nextTurnPending || permissions.length)
    const same = running && state.turn?.type === 'turn_started' && state.turn.turnId === turnId
    let turn = state.turn
    if (!same && (running || turn?.type === 'turn_started')) turn = null
    const decision = this.decision
    if (decision && turnId && permissions.some(p => p.request.id === decision.requestId)) {
      decision.turnId ??= turnId
    }
    const changedTurn = running && (!state.running || (turnId && decision && turnId !== decision.turnId))
    const newRequest = permissions.some(p => !state.permissions.some(old => old.request.id === p.request.id))
    const reset = changedTurn || newRequest ? this.clearDecision(state) : {}
    return { ...reset, agent, permissions, running, turn, stopping: this.setTurn(running, turnId) }
  }

  private resolvePrompt(requestId: string): void {
    this.responding.delete(requestId)
    this.resolved.add(requestId)
  }

  resolve(result: PermissionResult, state: ChatState): Partial<ChatState> | undefined {
    const { requestId } = result
    this.resolvePrompt(requestId)
    const pending = state.permissions.some(p => p.request.id === requestId)
    if (!pending && this.decision?.requestId !== requestId) return
    const permissions = pending ? state.permissions.filter(p => p.request.id !== requestId) : state.permissions
    if (this.decision?.requestId !== requestId) return { permissions }
    if (state.permissionResult && state.permissionResult.resolution.behavior !== result.resolution.behavior) return
    const clearError = this.decision.error === state.error
    return { permissions, permissionResult: result, ...(clearError ? { error: null } : {}) }
  }

  update(event: Event, state: ChatState, selection: ProviderSelection): Partial<ChatState> | undefined {
    const type = event.type
    switch (event.type) {
      case 'turn_started': {
        if (event.turnId && this.finished.has(event.turnId)) return
        const same = event.turnId && this.current === event.turnId
        const reset = same ? {} : this.clearDecision(state)
        const changed = !same && this.current && event.turnId
        if (changed) {
          for (const { request } of state.permissions) this.resolvePrompt(request.id)
        }
        const permissions = changed ? [] : state.permissions
        return { ...reset, permissions, running: true, turn: event, stopping: this.setTurn(true, event.turnId) }
      }
      case 'turn_canceled':
      case 'turn_completed':
      case 'turn_failed': {
        if (event.turnId) {
          if (this.finished.has(event.turnId)) return
          this.finished.add(event.turnId)
          if (this.current && this.current !== event.turnId) return
        }
        if (this.decision) this.decision.turnId ??= event.turnId
        this.setTurn(false)
        for (const { request } of state.permissions) this.resolvePrompt(request.id)
        return {
          turn: event, running: event.type !== 'turn_failed' && !!event.nextTurnPending,
          permissions: [], stopping: false,
        }
      }
      case 'permission_requested': {
        const request = event.request
        if (this.resolved.has(request.id) || state.permissions.some(p => p.request.id === request.id)) return
        const item = this.permission(request, selection, state.agent!)
        return { ...this.clearDecision(state), running: true, permissions: [...state.permissions, item] }
      }
      case 'permission_resolved':
        if (this.resolved.has(event.requestId) && this.decision?.requestId !== event.requestId) return
        if (state.permissionResult?.requestId === event.requestId) return
        return this.resolve({ agentId: state.agent!.id, requestId: event.requestId, resolution: event.resolution }, state)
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
