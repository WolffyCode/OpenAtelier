/** Bind authenticated peers to the one trusted backend and its workspace. */
import {
  BackendError, matchesProvider, methods, parseAgentHistory, parseLayoutSnapshot, parseBootstrap, targetAgent,
  type AgentSnapshotPayload, type Backend, type Bootstrap, type CallFrame, type OpenFrame,
} from '@openatelier/contracts-backend'

function requireAccess(ok: boolean): asserts ok {
  if (!ok) throw new BackendError('oa:error.forbidden')
}

/** The first ready summary pins the scope until gateway shutdown, including across reconnects. */
export class Access {
  readonly backend: Backend
  private scope?: Bootstrap

  constructor(backend: Backend) {
    this.backend = backend
  }

  async summary() {
    const state = parseBootstrap(await this.backend[methods.bootstrap]())
    if (state.status === 'oa:ready') {
      this.scope ??= state
      requireAccess(state.instanceId === this.scope.instanceId
        && state.workspace?.id === this.scope.workspace?.id && state.workspace?.cwd === this.scope.workspace?.cwd
        && state.providers.length === this.scope.providers.length
        && state.providers.every(entry => this.scope?.providers.some(original =>
          original.id === entry.id && original.family === entry.family && original.model === entry.model)))
    }
    return state
  }

  verify(agentId: string, agent: AgentSnapshotPayload) {
    requireAccess(agent.id === agentId && agent.workspaceId === this.scope?.workspace?.id
      && !!this.scope?.providers.some(entry => matchesProvider(entry, agent)))
  }
}

/** Grants are connection-local. The backend verifies actual binding again at execution time. */
export class PeerAccess {
  private readonly access: Access
  private readonly agents = new Set<string>()
  private ready = false

  constructor(access: Access) {
    this.access = access
  }

  async authorize(frame: CallFrame | OpenFrame, signal: AbortSignal) {
    if (frame.method !== methods.bootstrap) {
      requireAccess(this.ready)
      const agent = targetAgent(frame)
      if (agent !== undefined && frame.method !== methods.create && frame.method !== methods.get) {
        requireAccess(this.agents.has(agent))
      }
    }
    const state = await this.access.summary()
    signal.throwIfAborted()
    if (frame.method === methods.bootstrap) {
      this.ready = state.status === 'oa:ready'
      return state
    }
    if (state.status !== 'oa:ready') throw new BackendError('oa:error.offline')
    if (frame.method === methods.create) {
      const [input] = frame.args
      requireAccess(input.workspaceId === state.workspace?.id)
      if (!state.providers.some(p => p.id === input.provider && p.available)) {
        throw new BackendError('oa:error.unavailable')
      }
    }
    return state
  }

  async call(frame: CallFrame, signal: AbortSignal) {
    const state = await this.authorize(frame, signal)
    signal.throwIfAborted()
    const backend = this.access.backend
    switch (frame.method) {
      case methods.bootstrap: return state
      case methods.loadLayout:
      case methods.saveLayout: {
        const scoped = (value: { instanceId: string; workspaceId: string }) =>
          requireAccess(value.instanceId === state.instanceId && value.workspaceId === state.workspace?.id)
        if (frame.method === methods.saveLayout) scoped(frame.args[0])
        const result = frame.method === methods.loadLayout
          ? await backend[methods.loadLayout]()
          : await backend[methods.saveLayout](...frame.args)
        const snapshot = parseLayoutSnapshot(result)
        scoped(snapshot)
        return snapshot
      }
      case methods.history: {
        const history = parseAgentHistory(await backend[methods.history]())
        requireAccess(history.agents.every(agent => state.providers.some(item => item.id === agent.provider)))
        return history
      }
      case methods.create: {
        const [input] = frame.args
        const agent = await backend[methods.create](input)
        this.access.verify(input.agentId, agent)
        requireAccess(agent.provider === input.provider)
        this.agents.add(agent.id)
        return agent
      }
      case methods.get: {
        const [{ agentId }] = frame.args
        const result = await backend[methods.get](...frame.args)
        if (result) {
          this.access.verify(agentId, result.agent)
          this.agents.add(agentId)
        } else {
          this.agents.delete(agentId)
        }
        return result
      }
      case methods.send: return backend[methods.send](...frame.args)
      case methods.cancel:
        await backend[methods.cancel](...frame.args)
        return null
      case methods.fetch: {
        const page = await backend[methods.fetch](...frame.args)
        requireAccess(page.agentId === frame.args[0])
        if (page.agent) this.access.verify(frame.args[0], page.agent)
        return page
      }
      case methods.respond: {
        const result = await backend[methods.respond](...frame.args)
        requireAccess(result.agentId === frame.args[0] && result.requestId === frame.args[1])
        return result
      }
    }
  }
}
