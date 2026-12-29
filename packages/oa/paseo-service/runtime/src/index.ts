/** Private Paseo service for the backend core. */
import { createHash, randomUUID } from 'node:crypto'
import { realpathSync, statSync } from 'node:fs'
import { isAbsolute } from 'node:path'
import { createHostClient } from '@getpaseo/client/node'
import { DaemonConnectionError } from '@getpaseo/client/internal/daemon-client'
import { PaseoRuntimeError, type PaseoConnection, type PaseoRuntime, type PaseoRuntimeOptions } from './api.ts'
import { release } from './installation.ts'
import { launch } from './supervisor.ts'

export { lockBackend } from './lease.ts'
export { PaseoRuntimeError, type PaseoConnection, type PaseoRuntime, type PaseoRuntimeOptions } from './api.ts'

async function wait<T>(operation: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return operation
  signal.throwIfAborted()
  const cancelled = Promise.withResolvers<never>()
  const abort = () => cancelled.reject(signal.reason)
  signal.addEventListener('abort', abort, { once: true })
  try {
    return await Promise.race([operation, cancelled.promise])
  } finally {
    signal.removeEventListener('abort', abort)
  }
}

async function workspace(client: PaseoConnection['client'], path: string) {
  const hash = createHash('sha256').update(path).digest('hex')
  const workspaceId = `wks_${hash.slice(0, 16)}`
  let entry = await client.fetchWorkspace(workspaceId)
  if (!entry) {
    const created = await client.createWorkspace({
      source: { kind: 'directory', path }, workspaceId, idempotencyKey: `oa:workspace.${hash}`,
    })
    if (created.error || created.workspace?.id !== workspaceId) throw new PaseoRuntimeError('oa:runtime.workspace')
    entry = await client.fetchWorkspace(workspaceId)
  }
  if (entry?.id !== workspaceId || entry.workspaceDirectory !== path || entry.archivingAt || entry.background) {
    throw new PaseoRuntimeError('oa:runtime.workspace')
  }
  return workspaceId
}

/**
 * @param options Local settings from the backend core.
 * @returns An idle runtime. Concurrent callers share startup. After a disconnect the next call verifies a new client.
 */
export function createPaseoRuntime(options: PaseoRuntimeOptions): PaseoRuntime {
  const timeoutMs = options.timeoutMs ?? 30_000
  const quit = new AbortController()
  let supervisor: Awaited<ReturnType<typeof launch>> | undefined
  let opening: Promise<PaseoConnection> | undefined
  let active: PaseoConnection | undefined
  let closing: Promise<void> | undefined
  let draining: Promise<void> = Promise.resolve()
  let drainFailed = false

  async function stop() {
    try {
      await supervisor?.stop()
      supervisor = undefined
    } catch {
      throw new PaseoRuntimeError('oa:runtime.shutdown')
    }
  }

  async function open(): Promise<PaseoConnection> {
    let failure: PaseoRuntimeError['code'] = 'oa:runtime.configuration'
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 2_147_483_647) {
      throw new PaseoRuntimeError(failure)
    }
    let started = false
    const signal = AbortSignal.any([quit.signal, AbortSignal.timeout(timeoutMs)])
    try {
      await draining
      if (drainFailed) throw new PaseoRuntimeError('oa:runtime.shutdown')
      signal.throwIfAborted()
      failure = 'oa:runtime.workspace'
      if (!isAbsolute(options.workspacePath) || !statSync(options.workspacePath).isDirectory()) {
        throw new PaseoRuntimeError(failure)
      }
      const path = realpathSync(options.workspacePath)
      failure = 'oa:runtime.configuration'
      if (supervisor?.exited) await stop()
      signal.throwIfAborted()
      if (!supervisor) {
        supervisor = await launch(options, signal)
        started = true
      }
      failure = 'oa:runtime.connection'
      const { endpoint, serverId } = await supervisor.address(signal)
      const client = createHostClient(endpoint, {
        clientId: randomUUID(), clientType: 'cli', appVersion: release,
        capabilities: { projectless_workspaces: true, workspace_archive_warnings: true, provider_subagent_archive: true },
        reconnect: { enabled: false }, connectTimeoutMs: timeoutMs,
      })
      try {
        await wait(client.connect(), signal)
        const info = client.getLastServerInfoMessage()
        if (info?.serverId !== serverId) throw new PaseoRuntimeError('oa:runtime.identity')
        if (info.version !== release) throw new PaseoRuntimeError('oa:runtime.version')
        if (info.features?.creationLifecycle !== true || info.features.wholeTurnTimeline !== true ||
            info.features.timelineFreshnessCheck !== true || info.features.ownedSubscriptions !== true ||
            info.features.agentRequestReceipts !== true) throw new PaseoRuntimeError('oa:runtime.capability')
        failure = 'oa:runtime.workspace'
        const workspaceId = await wait(workspace(client, path), signal)
        signal.throwIfAborted()
        if (!client.isConnected) throw new PaseoRuntimeError('oa:runtime.connection')
        const lifetime = new AbortController()
        const connection = { client, ended: lifetime.signal, serverId, workspaceId }
        const unsubscribe = client.subscribeConnectionStatus((state) => {
          if (state.status !== 'connected') disconnect()
        })
        function disconnect() {
          unsubscribe()
          quit.signal.removeEventListener('abort', disconnect)
          active = undefined
          const state = client.getConnectionState()
          const reason = state.status === 'disconnected' ? state.reason ?? 'Connection lost' : 'Daemon client closed'
          draining = client.close().catch(() => { drainFailed = true })
          lifetime.abort(new DaemonConnectionError(reason, undefined, { serverId }))
        }
        quit.signal.addEventListener('abort', disconnect, { once: true })
        active = connection
        return connection
      } catch (error) {
        await client.close()
        throw error
      }
    } catch (error) {
      if (started) await stop()
      if (quit.signal.aborted) throw new PaseoRuntimeError('oa:runtime.closed')
      if (signal.aborted) throw new PaseoRuntimeError('oa:runtime.timeout')
      if (error instanceof PaseoRuntimeError) throw error
      throw new PaseoRuntimeError(failure)
    }
  }

  return {
    get status() {
      if (quit.signal.aborted) return 'closed' as const
      if (active) return 'online' as const
      return opening ? 'connecting' as const : 'offline' as const
    },
    async connect(signal) {
      signal?.throwIfAborted()
      if (quit.signal.aborted) throw new PaseoRuntimeError('oa:runtime.closed')
      if (active) return active
      opening ??= open().finally(() => { opening = undefined })
      return wait(opening, signal)
    },
    close() {
      closing ??= Promise.resolve().then(async () => {
        await opening?.catch((error) => {
          if (error instanceof PaseoRuntimeError && error.code === 'oa:runtime.shutdown') throw error
        })
        try {
          await draining
          if (drainFailed) throw new PaseoRuntimeError('oa:runtime.shutdown')
        } finally {
          await stop()
        }
      })
      quit.abort()
      return closing
    },
  }
}
