import { BackendError, methods, remoteError } from '@openatelier/contracts-backend'
import type { AgentSnapshotPayload, RemoteError, TimelineWatch } from '@openatelier/contracts-backend'
import type { ChatCalls, ChatModel, ChatTarget, PartEvents, PartHost, SessionState } from '../types.ts'

type Connection = { api: ChatCalls; ended?: AbortSignal }

export function initial(target?: ChatTarget, hostId?: SessionState['hostId']): SessionState {
  return { hostId, target: target ?? null, bootstrap: null, agent: null, connection: 'oa:connecting', error: null }
}

export function session(host: PartHost<SessionState>, parts: readonly PartEvents[], batch: (fn: () => void) => void) {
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

  function schedule(resume: () => void) {
    retry = setTimeout(resume, delay)
    delay = Math.min(30000, delay * 2)
  }

  function fail(reason: unknown) {
    release()
    const error = remoteError(reason)
    if (source && !['oa:error.not-found', 'oa:error.forbidden'].includes(error.code ?? '')) {
      schedule(resume)
    }
    write({ connection: 'oa:offline', error, restoring: false })
    return error
  }

  function offline() {
    const reason = source!.ended!.reason
    source = undefined
    receipts.length = 0
    batch(() => {
      const error = fail(reason)
      for (const part of parts) part.disconnected?.(error)
    })
  }

  function snapshot(agent: AgentSnapshotPayload) {
    const target = read().session.target
    if (!target || agent.id !== target.agentId) throw new BackendError('oa:error.forbidden')
    const { workspaceId, ...identity } = target
    const current = agent.workspaceId === workspaceId ? target
      : agent.workspaceId === undefined ? identity : { ...identity, workspaceId: agent.workspaceId }
    batch(() => {
      write({ agent, target: current, ...(!agent.archivedAt && { restoreError: null }) })
      for (const part of parts) part.snapshot?.(agent)
    })
  }

  function receive(agent: AgentSnapshotPayload) {
    const { session } = read()
    if (disposed || session.connection !== 'oa:ready' || session.target?.agentId !== agent.id) return
    if (session.agent && Date.parse(agent.updatedAt) < Date.parse(session.agent.updatedAt)) return
    snapshot(agent)
  }

  /** An agent leaves the directory when it is archived, deleted or moved out of sight. Only the agent itself tells which. */
  async function recheck() {
    const owner = source
    const { target, agent, connection } = read().session
    if (!owner || !target || connection !== 'oa:ready' || agent?.archivedAt) return
    try {
      const latest = await owner.api.invoke(methods.get, [{ agentId: target.agentId }])
      if (source !== owner) return
      if (!latest) throw new BackendError('oa:error.not-found')
      receive(latest.agent)
    } catch (error) {
      if (source === owner && read().session.connection === 'oa:ready') fail(error)
    }
  }

  async function observe(api: ChatCalls, agentId: string, owner: number) {
    try {
      const { cursor } = read().timeline
      const stream = api.subscribe(methods.watch, cursor ? [[agentId], { cursors: { [agentId]: cursor } }] : [[agentId]])
      observation = stream
      let acknowledged = false
      for await (const item of stream) {
        if (owner !== generation) return
        batch(() => {
          if (item.kind === 'snapshot') {
            acknowledged = true
            delay = 1500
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
    } catch (error) {
      if (owner !== generation) return
      const { code } = remoteError(error)
      if (code === 'oa:error.invalid' || code === 'oa:error.forbidden' || code === 'oa:error.not-found') {
        fail(error)
        return
      }
    }
    if (owner !== generation) return
    // The reader can end while unrelated commands on this socket are still awaiting receipts.
    release()
    const next = generation
    schedule(() => void observe(api, agentId, next))
  }

  function created(agent: AgentSnapshotPayload, accept: () => void) {
    const { target: attached } = read().session
    // Another window can attach this draft while our identical creation is awaiting its reply.
    if (attached?.agentId === agent.id) return accept()
    const owner = generation
    const { workspaceId } = agent
    const target = { agentId: agent.id, ...(workspaceId !== undefined && { workspaceId }) }
    batch(() => {
      write({ target })
      snapshot(agent)
      accept()
    })
    if (owner === generation) void observe(source!.api, agent.id, owner)
  }

  async function load({ api }: Connection) {
    release()
    const owner = generation
    batch(() => {
      for (const part of parts) part.refreshing?.()
      write({ connection: 'oa:connecting', error: null })
    })
    try {
      const bootstrap = await api.invoke(methods.bootstrap, {})
      if (owner !== generation) return
      const { target } = read().session
      if (!target && bootstrap.status !== 'oa:ready') throw new BackendError('oa:error.unavailable')
      const result = target && await api.invoke(methods.get, [{ agentId: target.agentId }])
      if (owner !== generation) return
      if (target && !result) throw new BackendError('oa:error.not-found')
      batch(() => {
        if (result) snapshot(result.agent)
        write({ bootstrap, refusedDirectory: undefined, connection: 'oa:ready' })
        for (const apply of receipts.splice(0)) apply()
      })
      if (owner !== generation) return
      delay = 1500
      if (target) void observe(api, target.agentId, owner)
      await Promise.all(parts.map(part => part.connected?.()))
    } catch (error) {
      if (owner === generation) fail(error)
    }
  }

  /** A send in flight still needs its connection. Without another attempt after it the view would stay offline. */
  function resume() {
    if (read().composer.sending) schedule(resume)
    else void refresh()
  }

  async function refresh() {
    if (source && !read().composer.sending) await load(source)
  }

  function finishRestore(error: RemoteError | null) {
    batch(() => {
      write({ restoring: false, restoreError: error })
      for (const part of parts) part.restoreSettled?.()
    })
  }

  async function restore() {
    const owner = source
    const { agent, connection, restoring } = read().session
    if (!owner || connection !== 'oa:ready' || !agent?.archivedAt || restoring) return
    const agentId = agent.id
    write({ restoring: true, restoreError: null })
    try {
      await owner.api.invoke(methods.restore, [agentId])
      if (source !== owner) return
      // A directory update can arrive before the receipt or while the missing snapshot is being read.
      const before = read().session.agent
      if (before?.archivedAt) {
        const latest = await owner.api.invoke(methods.get, [{ agentId }])
        if (source !== owner) return
        if (read().session.agent === before) {
          if (!latest) throw new BackendError('oa:error.not-found')
          snapshot(latest.agent)
        }
      }
      if (read().session.agent?.archivedAt) throw new BackendError('oa:error.unavailable', '对话仍在归档中，请重试。')
      finishRestore(null)
    } catch (error) {
      if (source === owner) finishRestore(read().session.agent?.archivedAt ? remoteError(error) : null)
    }
  }

  const connect: ChatModel['connect'] = async (api, ended) => {
    if (disposed) return
    if (source) {
      source.ended?.removeEventListener('abort', offline)
      const replaced = remoteError(new BackendError('oa:error.cancelled'))
      batch(() => { for (const part of parts) part.disconnected?.(replaced) })
    }
    receipts.length = 0
    source = { api: api as ChatCalls, ended }
    if (read().session.restoring) write({ restoring: false })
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
    reconcile, commands: { refresh, restore }, connect, created, snapshot, receive, recheck, settle,
    sent() { batch(() => { for (const part of parts) part.sent?.() }) },
    edited(apply: () => void) {
      batch(() => {
        apply()
        for (const part of parts) part.edited?.()
      })
    },
    missingFolder(defaultDirectory: string, refusedDirectory: string | undefined, restore: () => void) {
      batch(() => {
        const { target, bootstrap } = read().session
        if (!target && bootstrap) write({ refusedDirectory, bootstrap: { ...bootstrap, workspace: null, defaultDirectory } })
        restore()
      })
    },
    api: () => read().session.connection === 'oa:ready' ? source?.api : undefined,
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
