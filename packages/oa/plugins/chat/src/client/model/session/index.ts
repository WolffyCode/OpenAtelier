import { BackendError, methods, remoteError } from '@openatelier/contracts-backend'
import type { AgentSnapshotPayload, Backend, TimelineWatch } from '@openatelier/contracts-backend'
import type { ChatModel, ChatTarget, PartHandle, PartHost, SessionState } from '../types.ts'

type Connection = { client: Backend; ended?: AbortSignal }

export function initial(target?: ChatTarget): SessionState {
  return { target: target ?? null, bootstrap: null, agent: null, connection: 'oa:connecting', error: null }
}

export function session(host: PartHost<SessionState>, parts: PartHandle<unknown>[], batch: (fn: () => void) => void) {
  const { read, write } = host
  let source: Connection | undefined
  let observation: TimelineWatch | undefined
  let generation = 0
  let disposed = false
  let releasing = Promise.resolve()
  let retry: ReturnType<typeof setTimeout> | undefined
  let delay = 1500
  const receipts: (() => void)[] = []

  // A manual refresh replaces the reader, not writes made on the same connection.
  function settle() {
    const owner = source
    return (apply: () => void) => {
      if (!owner || source !== owner) return
      if (read().session.connection === 'oa:ready') apply()
      else receipts.push(apply)
    }
  }

  function release() {
    generation++
    clearTimeout(retry)
    const previous = observation
    observation = undefined
    if (previous) {
      const closing = previous.release().catch(reason => globalThis.reportError(reason))
      releasing = Promise.all([releasing, closing]).then(() => {})
    }
  }

  function fail(reason: unknown, reading = false) {
    release()
    const error = remoteError(reason)
    if (source && !['oa:error.not-found', 'oa:error.forbidden'].includes(error.code ?? '')) {
      retry = setTimeout(refresh, delay)
      delay = Math.min(30000, delay * 2)
    }
    batch(() => {
      write({ connection: 'oa:offline', error })
      if (!reading) for (const part of parts) part.disconnected?.(error)
    })
  }

  function offline() {
    const reason = source!.ended!.reason
    source = undefined
    receipts.length = 0
    fail(reason)
  }

  function snapshot(agent: AgentSnapshotPayload) {
    const target = read().session.target
    if (!target || agent.id !== target.agentId) throw new BackendError('oa:error.forbidden')
    const { workspaceId, ...identity } = target
    const current = agent.workspaceId === workspaceId ? target
      : agent.workspaceId === undefined ? identity : { ...identity, workspaceId: agent.workspaceId }
    batch(() => {
      write({ agent, target: current })
      for (const part of parts) part.snapshot?.(agent)
    })
  }

  async function observe(client: Backend, agentId: string, owner: number) {
    try {
      const { cursor } = read().timeline
      const stream = cursor ? client[methods.watch]([agentId], { cursors: { [agentId]: cursor } })
        : client[methods.watch]([agentId])
      observation = stream
      let acknowledged = false
      for await (const item of stream) {
        if (owner !== generation) return
        batch(() => {
          if (item.kind === 'snapshot') {
            acknowledged = true
            const agent = item.value.agents?.[agentId]
            if (agent) snapshot(agent)
          } else {
            if (!acknowledged) throw new BackendError('oa:error.invalid')
            const message = item.value
            if ((message.type === 'agent_stream' || message.type === 'agent.timeline.rewind' ||
              message.type === 'agent.timeline.replacement') && message.payload.agentId !== agentId) {
              throw new BackendError('oa:error.forbidden')
            }
          }
          for (const part of parts) part.receive?.(item)
        })
      }
      if (owner === generation) fail(new BackendError('oa:error.offline'))
    } catch (error) {
      if (owner === generation) fail(error)
    }
  }

  function created(agent: AgentSnapshotPayload, accept: () => void) {
    const { bootstrap, target: attached } = read().session
    // Another window can attach this draft while our identical creation is awaiting its reply.
    if (attached?.agentId === agent.id) return accept()
    const owner = generation
    const { workspaceId } = agent
    const target = { instanceId: bootstrap!.instanceId, agentId: agent.id, ...(workspaceId !== undefined && { workspaceId }) }
    batch(() => {
      write({ target })
      snapshot(agent)
      accept()
    })
    if (owner === generation) void observe(source!.client, agent.id, owner)
  }

  async function load({ client }: Connection) {
    release()
    const owner = generation
    batch(() => {
      for (const part of parts) part.refreshing?.()
      write({ connection: 'oa:connecting', error: null })
    })
    try {
      const bootstrap = await client[methods.bootstrap]()
      if (owner !== generation) return
      if (bootstrap.status !== 'oa:ready' || !bootstrap.workspace) throw new BackendError('oa:error.unavailable')
      const { target } = read().session
      if (target && target.instanceId !== bootstrap.instanceId) throw new BackendError('oa:error.forbidden')
      const result = target && await client[methods.get]({ agentId: target.agentId })
      if (owner !== generation) return
      if (target && !result) throw new BackendError('oa:error.not-found')
      batch(() => {
        if (result) snapshot(result.agent)
        write({ bootstrap, connection: 'oa:ready' })
        for (const apply of receipts.splice(0)) apply()
      })
      if (owner !== generation) return
      delay = 1500
      if (target) void observe(client, target.agentId, owner)
      await Promise.all(parts.map(part => part.connected?.()))
    } catch (error) {
      if (owner === generation) fail(error, true)
    }
  }

  async function refresh() {
    if (source && !read().composer.sending) await load(source)
  }

  const connect: ChatModel['connect'] = async (client, ended) => {
    if (disposed) return
    if (source) {
      source.ended?.removeEventListener('abort', offline)
      const replaced = remoteError(new BackendError('oa:error.cancelled'))
      batch(() => { for (const part of parts) part.disconnected?.(replaced) })
    }
    receipts.length = 0
    source = { client, ended }
    if (ended?.aborted) return offline()
    ended?.addEventListener('abort', offline, { once: true })
    await load(source)
  }

  const reconcile: ChatModel['reconcile'] = (draft, target) => {
    const attach = target && !read().session.target
    batch(() => {
      if (attach) write({ target })
      for (const part of parts) part.restore?.(draft)
    })
    if (attach && source) void load(source)
  }

  return {
    reconcile, commands: { refresh }, connect, created, snapshot, settle,
    sent() { batch(() => { for (const part of parts) part.sent?.() }) },
    backend: () => read().session.connection === 'oa:ready' ? source?.client : undefined,
    reportConnectionFailure(error: NonNullable<SessionState['error']>) {
      if (!disposed && !source) write({ connection: 'oa:offline', error })
    },
    dispose() {
      disposed = true
      source?.ended?.removeEventListener('abort', offline)
      source = undefined
      release()
      for (const part of parts) part.dispose?.()
      return releasing
    },
  }
}
