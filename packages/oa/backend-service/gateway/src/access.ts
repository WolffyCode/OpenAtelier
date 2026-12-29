/** Bind authenticated peers to the one trusted backend and its workspace. */
import {
  BackendError, capabilities, timelineFrame, matchesProvider, methods, parseAgentHistory, parseLayoutSnapshot, parseBootstrap, targetAgent,
  type AgentSnapshotPayload, type Backend, type Bootstrap, type CallFrame, type OpenFrame,
  type CallMethod, type Args, type TimelineItem, type Result,
} from '@openatelier/contracts-backend'

import type { Json } from '@openatelier/contracts-plugin'
import type { Binding } from './streams.ts'

type Calls = {
  [M in CallMethod]: (args: Args<M>, state: Bootstrap) => Exclude<Result<M>, void> | Promise<Exclude<Result<M>, void> | null>
}
type Registered = Binding | (typeof capabilities)[keyof Backend]

function requireAccess(ok: boolean): asserts ok {
  if (!ok) throw new BackendError('oa:error.forbidden')
}

/** The first ready summary pins the scope until gateway shutdown, including across reconnects. */
export class Access {
  readonly backend: Backend
  readonly table = new Map<string, Registered>(Object.entries(capabilities))
  private scope?: Bootstrap

  constructor(backend: Backend, additional: Binding[]) {
    this.backend = backend
    for (const row of additional) {
      const { id } = row.api
      if (this.table.has(id)) throw new BackendError('oa:error.conflict', `能力编号重复：${id}`)
      this.table.set(id, row)
    }
  }

  publicCall(id: string, input: Json) {
    const row = this.table.get(id)
    if (!row) throw new BackendError('oa:error.not-found')
    if (row.kind !== 'own') throw new BackendError('oa:error.unsupported')
    if ('call' in row) return row.call(input)
    const invoke = this.backend[id as CallMethod] as (input: Json) => Promise<unknown>
    return invoke(input)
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
  private ready: Bootstrap | undefined

  constructor(access: Access) {
    this.access = access
  }

  async authorize(frame: CallFrame | OpenFrame, signal: AbortSignal) {
    if (frame.method !== methods.bootstrap) {
      requireAccess(!!this.ready)
      if (frame.method === methods.loadLayout || frame.method === methods.saveLayout) return this.ready
      const agent = targetAgent(frame)
      if (agent !== undefined && frame.method !== methods.create && frame.method !== methods.get) {
        requireAccess(this.agents.has(agent))
      }
    }
    const state = await this.access.summary()
    signal.throwIfAborted()
    if (frame.method === methods.bootstrap) {
      this.ready = state.status === 'oa:ready' ? state : undefined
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

  private readonly calls: Calls = {
    [methods.bootstrap]: (_: [], state: Bootstrap) => state,
    [methods.loadLayout]: async () => parseLayoutSnapshot(await this.access.backend[methods.loadLayout]()),
    [methods.saveLayout]: async ([input]: Args<typeof methods.saveLayout>) =>
      parseLayoutSnapshot(await this.access.backend[methods.saveLayout](input)),
    [methods.history]: async (_: [], state: Bootstrap) => {
      const history = parseAgentHistory(await this.access.backend[methods.history]())
      requireAccess(history.agents.every(agent => state.providers.some(item => item.id === agent.provider)))
      return history
    },
    [methods.create]: async ([input]: Args<typeof methods.create>) => {
      const agent = await this.access.backend[methods.create](input)
      this.access.verify(input.agentId, agent)
      requireAccess(agent.provider === input.provider)
      this.agents.add(agent.id)
      return agent
    },
    [methods.get]: async ([input]: Args<typeof methods.get>) => {
      const result = await this.access.backend[methods.get](input)
      if (result) {
        this.access.verify(input.agentId, result.agent)
        this.agents.add(input.agentId)
      } else this.agents.delete(input.agentId)
      return result
    },
    [methods.send]: (args: Args<typeof methods.send>) => this.access.backend[methods.send](...args),
    [methods.cancel]: async (args: Args<typeof methods.cancel>) => {
      await this.access.backend[methods.cancel](...args)
      return null
    },
    [methods.fetch]: async (args: Args<typeof methods.fetch>) => {
      const page = await this.access.backend[methods.fetch](...args)
      requireAccess(page.agentId === args[0])
      if (page.agent) this.access.verify(args[0], page.agent)
      return page
    },
    [methods.respond]: async (args: Args<typeof methods.respond>) => {
      const result = await this.access.backend[methods.respond](...args)
      requireAccess(result.agentId === args[0] && result.requestId === args[1])
      return result
    },
  }

  async call(frame: CallFrame, signal: AbortSignal) {
    const state = await this.authorize(frame, signal)
    signal.throwIfAborted()
    return this.execute(frame, state)
  }

  private execute<M extends CallMethod>(frame: CallFrame<M>, state: Bootstrap) {
    return this.calls[frame.method](frame.args, state)
  }

  async observe(frame: OpenFrame, signal: AbortSignal, emit: (item: TimelineItem) => void) {
    await this.authorize(frame, signal)
    signal.throwIfAborted()
    const [[agentId]] = frame.args
    const watch = this.access.backend[frame.method](...frame.args)
    const access = this.access
    async function run() {
      let snapshot = false
      for await (const item of watch) {
        if (signal.aborted) return
        if (item.kind === 'oa:snapshot') {
          const agent = item.value.agents?.[agentId]
          if (agent) access.verify(agentId, agent)
          snapshot = true
        }
        if (!snapshot) throw new BackendError('oa:error.invalid')
        emit(timelineFrame(frame.subscriptionId, agentId, item).item)
      }
      if (!snapshot) throw new BackendError('oa:error.offline')
    }
    return { run, release: () => watch.release() }
  }
}
