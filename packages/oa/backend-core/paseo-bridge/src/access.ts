/** One verified private instance and one canonical workspace per bridge. */
import {
  BackendError, matchesProvider, type AgentSnapshotPayload, type Provider,
} from '@openatelier/contracts-backend'
import { summarize, type Configuration } from '@openatelier/backend-core-configuration'
import { PaseoRuntimeError, type PaseoConnection } from '@openatelier/paseo-service-runtime'

/** Explicit provider modes keep approvals with the user even when a catalog suggests auto-review. */
export const mode = { claude: 'default', codex: 'auto' } as const

/** @param error Private connection failure.
 * @returns A public cause without paths or daemon output.
 */
export function connectionError(error: unknown) {
  if (error instanceof PaseoRuntimeError) {
    switch (error.code) {
      case 'oa:runtime.identity': return new BackendError('oa:error.forbidden')
      case 'oa:runtime.timeout': return new BackendError('oa:error.timeout')
      case 'oa:runtime.occupied': return new BackendError('oa:error.conflict')
      case 'oa:runtime.workspace':
      case 'oa:runtime.configuration': return new BackendError('oa:error.invalid')
      case 'oa:runtime.version':
      case 'oa:runtime.capability': return new BackendError('oa:error.unsupported')
      case 'oa:runtime.shutdown': return new BackendError('oa:error.internal')
    }
  }
  return new BackendError('oa:error.offline')
}

/** @param error Native request failure.
 * @param write True after submitting a write.
 * @returns Public failure preserving uncertainty without echoing private error messages.
 */
export function requestError(error: unknown, write: boolean) {
  if (error instanceof Error) {
    if ('code' in error && error.code === 'DAEMON_CONNECTION_LOST') {
      return new BackendError(write ? 'oa:error.unconfirmed' : 'oa:error.offline')
    }
    if ('code' in error && error.code === 'DAEMON_REQUEST_TIMEOUT') {
      return new BackendError(write ? 'oa:error.unconfirmed' : 'oa:error.timeout')
    }
    if (error.message === 'agent_request_key_conflict' || error.message === 'agent_id_conflict') {
      return new BackendError('oa:error.conflict')
    }
    if (error.message === 'agent_request_outcome_unknown') return new BackendError('oa:error.unconfirmed')
  }
  return new BackendError('oa:error.rejected')
}

/** @param connection Verified transport for this operation.
 * @param submit A single native call. Never replayed.
 * @param write Whether transport loss leaves an unconfirmed write.
 * @returns Native result, or an explicit failure even if native creation is waiting for reconnect.
 */
export async function invoke<T>(connection: PaseoConnection, submit: () => Promise<T>, write = false): Promise<T> {
  const { ended } = connection
  if (ended.aborted) throw new BackendError('oa:error.offline')
  const loss = Promise.withResolvers<never>()
  const disconnect = () => loss.reject(new BackendError(write ? 'oa:error.unconfirmed' : 'oa:error.offline'))
  ended.addEventListener('abort', disconnect, { once: true })
  try {
    return await Promise.race([loss.promise, submit()])
  } catch (error) {
    if (ended.aborted) throw new BackendError(write ? 'oa:error.unconfirmed' : 'oa:error.offline')
    throw requestError(error, write)
  } finally {
    ended.removeEventListener('abort', disconnect)
  }
}

/** @param config Trusted startup configuration.
 * @param connection Current private connection.
 * @returns A fresh projection of enabled providers and available models.
 */
export async function bootstrap(config: Configuration, connection: PaseoConnection) {
  const { serverId, workspaceId, client } = connection
  const cwd = config.workspacePath
  const snapshot = await invoke(connection, () => client.getProvidersSnapshot({ cwd }))
  if (snapshot.cwd && snapshot.cwd !== cwd) throw new BackendError('oa:error.forbidden')
  const available = new Set<Provider>()
  for (const { id, family, model } of config.providers) {
    const matches = snapshot.entries.filter(item => item.provider === id)
    const entry = matches[0]
    const source = id === family ? 'builtin' : 'custom'
    if (matches.length !== 1 || !entry?.enabled || entry.status !== 'ready' || entry.error || entry.source !== source) continue
    const models = entry.models?.filter(item => item.id === model)
    if (model === null || (models?.length === 1 && models[0]?.provider === id && models[0].isSelectable !== false)) {
      available.add(id)
    }
  }
  return summarize(config, serverId, workspaceId, available)
}

/** @param config Local provider and directory selection.
 * @param connection Verified private workspace.
 * @param agentId Requested UUID.
 * @param agent Native row to authorize before use or disclosure.
 * @returns The exact selected provider for this agent.
 */
export function authorize(config: Configuration, connection: Pick<PaseoConnection, 'workspaceId'>,
  agentId: string, agent: AgentSnapshotPayload) {
  const provider = config.providers.find(entry => entry.id === agent.provider)
  if (agent.id !== agentId || agent.workspaceId !== connection.workspaceId || agent.cwd !== config.workspacePath ||
      !provider || !matchesProvider(provider, agent) ||
      agent.internal || agent.background || (agent.currentModeId && agent.currentModeId !== mode[provider.family])) {
    throw new BackendError('oa:error.forbidden')
  }
  if (agent.archivedAt) throw new BackendError('oa:error.not-found')
  return provider
}
