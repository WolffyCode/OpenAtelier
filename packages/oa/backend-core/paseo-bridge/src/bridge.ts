/** Static binding of the approved operations to a verified native connection. */
import {
  BackendError, methods, supportsPermission, type Backend, type ProviderSelection, type TimelineWatch,
} from '@openatelier/contracts-backend'
import type { verifyCodex, Configuration } from '@openatelier/backend-core-configuration'
import type { PaseoRuntime, PaseoConnection } from '@openatelier/paseo-service-runtime'
import { authorize, bootstrap, connectionError, invoke, mode } from './access.ts'
import { openLayout } from '@openatelier/backend-core-layout'
import { history } from './history.ts'
import { watch } from './timeline.ts'

/** The gateway receives only backend. The application retains the lifetime handle. */
export interface PaseoBridge {
  readonly backend: Backend
  /** @returns Confirmation that observations and the owned runtime have closed. */
  close(): Promise<void>
}

/** @param config Canonical configuration used to start this runtime.
 * @param runtime Owned supervisor with a verified handshake and creation lifecycle.
 * @param codex Validation of the private profile captured before runtime startup.
 * @returns A binding pinned to the original server and workspace, including across reconnects.
 */
export async function bind(config: Configuration, runtime: PaseoRuntime,
  codex: ReturnType<typeof verifyCodex>): Promise<PaseoBridge> {
  const streams = new Set<TimelineWatch>()
  let closing: Promise<void> | undefined

  async function connect(signal?: AbortSignal) {
    if (closing) throw new BackendError('oa:error.offline')
    try {
      return await runtime.connect(signal)
    } catch (error) {
      throw connectionError(error)
    }
  }
  async function shutdown() {
    const results = await Promise.allSettled(Array.from(streams, stream => stream.release()))
    try {
      await runtime.close()
    } catch (error) {
      throw connectionError(error)
    }
    if (results.some(result => result.status === 'rejected')) throw new BackendError('oa:error.internal')
  }
  function close() {
    return closing ??= shutdown()
  }

  const { serverId, workspaceId, layout } = await connect().then(({ serverId, workspaceId }) => ({
    serverId, workspaceId, layout: openLayout(config.dataRoot, serverId, workspaceId),
  })).catch(async (error) => {
    await close()
    throw error
  })

  async function current(signal?: AbortSignal) {
    if (runtime.status === 'offline') codex?.probe()
    const connection = await connect(signal)
    if (connection.serverId !== serverId || connection.workspaceId !== workspaceId) {
      throw new BackendError('oa:error.forbidden')
    }
    if (closing || connection.ended.aborted) throw new BackendError('oa:error.offline')
    return connection
  }

  async function lookup(connection: PaseoConnection, agentId: string) {
    const result = await invoke(connection, () => connection.client.fetchAgent({ agentId }))
    if (!result) return null
    const provider = authorize(config, connection, agentId, result.agent)
    return { result, provider }
  }

  async function target(agentId: string, signal?: AbortSignal) {
    const connection = await current(signal)
    const owned = await lookup(connection, agentId)
    if (!owned) throw new BackendError('oa:error.not-found')
    if (closing || connection.ended.aborted) throw new BackendError('oa:error.offline')
    return { connection, agent: owned.result.agent, provider: owned.provider }
  }

  // The native catalog can warm up either configured adapter, even for a read.
  function catalog(connection: PaseoConnection) {
    codex?.check()
    return bootstrap(config, connection)
  }

  function beforeTurn(provider: ProviderSelection) {
    if (provider.family === 'codex') codex?.check()
  }

  const backend: Backend = {
    async [methods.bootstrap]() {
      return catalog(await current())
    },
    async [methods.loadLayout]() {
      await current()
      return layout.load()
    },
    async [methods.saveLayout](input) {
      await current()
      return layout.save(input)
    },
    async [methods.history]() {
      return history(config, await current())
    },
    async [methods.get]({ agentId }) {
      return (await lookup(await current(), agentId))?.result ?? null
    },
    async [methods.create]({ agentId, provider, workspaceId: requested, initialPrompt, idempotencyKey, clientMessageId }) {
      const selected = config.providers.find(item => item.id === provider)
      if (!selected || requested !== workspaceId) throw new BackendError('oa:error.forbidden')
      const connection = await current()
      const state = await catalog(connection)
      if (!state.providers.some(item => item.id === provider && item.available)) {
        throw new BackendError('oa:error.unavailable')
      }
      if (closing) throw new BackendError('oa:error.offline')
      beforeTurn(selected)
      // The native lifecycle claims the UUID and checks the complete intent against its durable receipt.
      const agent = await invoke(connection, () => connection.client.createAgent({
        agentId, provider, workspaceId, initialPrompt, idempotencyKey, clientMessageId,
        cwd: config.workspacePath, modeId: mode[selected.family],
        ...(selected.model === null ? {} : { model: selected.model }),
      }), true)
      authorize(config, connection, agentId, agent)
      if (agent.provider !== provider) throw new BackendError('oa:error.forbidden')
      return agent
    },
    async [methods.send](agentId, text, { messageId }) {
      const { connection, agent, provider } = await target(agentId)
      if (agent.status === 'closed' && !agent.persistence?.sessionId) throw new BackendError('oa:error.unavailable')
      beforeTurn(provider)
      return invoke(connection, () => connection.client.sendAgentMessage(agentId, text, { messageId }), true)
    },
    async [methods.cancel](agentId) {
      const { connection } = await target(agentId)
      return invoke(connection, () => connection.client.cancelAgent(agentId), true)
    },
    async [methods.fetch](agentId, options) {
      const { connection, provider } = await target(agentId)
      const page = await invoke(connection, () => connection.client.fetchAgentTimeline(agentId, options))
      if (page.agentId !== agentId || (page.agent && page.agent.provider !== provider.id) ||
          page.entries.some(entry => entry.provider !== provider.id)) throw new BackendError('oa:error.forbidden')
      if (page.agent) authorize(config, connection, agentId, page.agent)
      return page
    },
    [methods.watch]([agentId], options) {
      const stream = watch(config, agentId, options, signal => target(agentId, signal),
        () => streams.delete(stream))
      streams.add(stream)
      return stream
    },
    async [methods.respond](agentId, requestId, { behavior }) {
      const { connection, agent, provider } = await target(agentId)
      const pending = agent.pendingPermissions.filter(item => item.id === requestId)
      const request = pending[0]
      if (!request) throw new BackendError('oa:error.not-found')
      if (pending.length !== 1 || request.provider !== provider.family) throw new BackendError('oa:error.forbidden')
      if (!supportsPermission(provider, agent.provider, request)) throw new BackendError('oa:error.unsupported')
      const result = await invoke(connection, () =>
        connection.client.respondToPermissionAndWait(agentId, requestId, { behavior }), true)
      if (result.agentId !== agentId || result.requestId !== requestId) throw new BackendError('oa:error.forbidden')
      return result
    },
  }
  return { backend: Object.freeze(backend), close }
}
