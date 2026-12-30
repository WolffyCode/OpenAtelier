/** Private Paseo service for the backend core. */
import { createHash, randomUUID } from 'node:crypto'
import { accessSync, constants, lstatSync, realpathSync } from 'node:fs'
import { isAbsolute, sep } from 'node:path'
import { createHostClient } from '@getpaseo/client/node'
import { DaemonConnectionError } from '@getpaseo/client/internal/daemon-client'
import { PaseoRuntimeError, type PaseoConnection, type PaseoRuntime, type PaseoRuntimeOptions } from './api.ts'
import { isAgentBusy } from '@getpaseo/protocol/agent-state-bucket'
import { creationChannel } from './creation.ts'
import { plan, release, type Launch } from './installation.ts'
import { startupReason, upgrade } from './upgrade.ts'
import { openService, stop, wait, type Service } from './service.ts'

export { isAgentBusy }
export { distribution, type Distribution } from './distribution.ts'
export { lockBackend } from './lease.ts'
export {
  PaseoRuntimeError, type PaseoConnection, type PaseoRuntime, type PaseoRuntimeOptions, type ProcessHost, type LaunchSettings,
} from './api.ts'

/**
 * @param options - The configured directory and the private data root.
 * @returns The current real directory. A missing mount or a link in place of the directory is unavailable.
 */
export function resolveFolder({ workspacePath, dataRoot }: Pick<PaseoRuntimeOptions, 'workspacePath' | 'dataRoot'>) {
  try {
    if (!isAbsolute(workspacePath)) throw new PaseoRuntimeError('oa:runtime.workspace')
    const path = realpathSync(workspacePath)
    const root = realpathSync(dataRoot)
    const isPrivate = path === root || path.startsWith(root + sep)
    if (path === sep || isPrivate || !lstatSync(workspacePath).isDirectory()) throw new PaseoRuntimeError('oa:runtime.workspace')
    accessSync(path, constants.R_OK | constants.X_OK)
    return path
  } catch { throw new PaseoRuntimeError('oa:runtime.workspace') }
}

async function openWorkspace(client: PaseoConnection['client'], options: PaseoRuntimeOptions) {
  const cwd = resolveFolder(options)
  const hash = createHash('sha256').update(cwd).digest('hex')
  const id = `wks_${hash.slice(0, 16)}`
  let entry = await client.fetchWorkspace(id)
  if (!entry) {
    const created = await client.createWorkspace({
      source: { kind: 'directory', path: cwd }, workspaceId: id, idempotencyKey: `oa:workspace.${hash}`,
    })
    if (created.error || created.workspace?.id !== id) throw new PaseoRuntimeError('oa:runtime.workspace')
    entry = await client.fetchWorkspace(id)
  }
  if (entry?.id !== id || entry.workspaceDirectory !== cwd || entry.archivingAt || entry.background) {
    throw new PaseoRuntimeError('oa:runtime.workspace')
  }
  return { id, cwd }
}

/**
 * @param options Local settings from the backend core.
 * @returns An idle runtime. Concurrent callers share startup. After a disconnect the next call verifies a new client.
 */
export function createPaseoRuntime(options: PaseoRuntimeOptions): PaseoRuntime {
  const timeoutMs = options.timeoutMs ?? 30_000
  const quit = new AbortController()
  let finding: Promise<{ service: Service; signal: AbortSignal }> | undefined
  const opening = new Map<AbortSignal, Promise<PaseoConnection>>()
  const active = new Map<AbortSignal, PaseoConnection>()
  const draining = new Set<Promise<void>>()
  let closing: Promise<void> | undefined
  let known: Service | undefined
  let prepared: Launch | undefined
  let monitor: AbortController | undefined
  let checking: Promise<void> | undefined
  let drained: ReturnType<typeof Promise.withResolvers<void>> | undefined
  let switching: Promise<void> | undefined
  let requests = 0
  let generation = new AbortController()

  function deadline() {
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 2_147_483_647) {
      throw new PaseoRuntimeError('oa:runtime.configuration')
    }
    return AbortSignal.any([quit.signal, AbortSignal.timeout(timeoutMs)])
  }

  function failure(error: unknown, signal: AbortSignal, code: PaseoRuntimeError['code']) {
    if (quit.signal.aborted) return new PaseoRuntimeError('oa:runtime.closed')
    if (signal.aborted) return new PaseoRuntimeError('oa:runtime.timeout')
    return error instanceof PaseoRuntimeError ? error : new PaseoRuntimeError(code)
  }

  /** Asked again for every client, because the daemon can be replaced without this process noticing. */
  function find() {
    return finding ??= locate().finally(() => { finding = undefined; notify() })
  }

  async function inspect(service: Service, signal: AbortSignal, mode: 'inventory' | ReturnType<typeof creationChannel>) {
    const client = createHostClient(service.endpoint, {
      ...(mode !== 'inventory' && { transportFactory: mode.transportFactory }),
      clientId: randomUUID(), clientType: 'cli', appVersion: release,
      capabilities: { projectless_workspaces: true, workspace_archive_warnings: true, provider_subagent_archive: true },
      reconnect: { enabled: false }, connectTimeoutMs: timeoutMs,
    })
    try {
      await wait(client.connect(), signal)
      const info = client.getLastServerInfoMessage()
      if (info?.serverId !== service.serverId) throw new PaseoRuntimeError('oa:runtime.identity')
      if (info.version !== release && info.version !== service.version) throw new PaseoRuntimeError('oa:runtime.version')
      if (mode !== 'inventory' && (info.features?.creationLifecycle !== true || info.features.wholeTurnTimeline !== true ||
          info.features.timelineFreshnessCheck !== true || info.features.ownedSubscriptions !== true ||
          info.features.agentRequestReceipts !== true)) throw new PaseoRuntimeError('oa:runtime.capability')
      signal.throwIfAborted()
      if (!client.isConnected) throw new PaseoRuntimeError('oa:runtime.connection')
      return client
    } catch (error) {
      await client.close()
      throw error
    }
  }

  function notify() {
    if (!finding && !opening.size && !requests) drained?.resolve()
  }

  async function launchPlan() {
    const read = async (fresh: boolean) => plan(await wait(options.launch(fresh), quit.signal), options.build)
    if (!known) return read(false)
    // A rejected plan can be repaired on disk. If the new login fails, keep the last verified replacement
    // or use the backend's cached login when recovering an ordinary daemon crash.
    try {
      const current = await read(true)
      if (prepared) prepared = current
      return current
    } catch {
      quit.signal.throwIfAborted()
      return prepared ?? read(false)
    }
  }

  async function locate(verified?: Launch) {
    let signal = deadline()
    let inherited = false
    let launching = false
    try {
      const service = await openService(options, signal, async () => {
        launching = true
        signal = quit.signal
        const settings = verified ?? await launchPlan()
        signal = deadline()
        return { settings, signal }
      }, () => { inherited = true })
      prepared = undefined
      if (known?.directory !== service.directory || known.pid !== service.pid || known.started !== service.started) {
        monitor?.abort()
        known = service
        if (inherited) {
          monitor = new AbortController()
          const lifetime = AbortSignal.any([quit.signal, monitor.signal])
          checking = upgrade(options, service, lifetime,
            () => inspect(service, AbortSignal.any([lifetime, deadline()]), 'inventory'),
            agent => agent.status === 'initializing' || !!agent.activeTurn || !!agent.nextTurnPending ||
              agent.pendingPermissions.length > 0 || isAgentBusy({
              status: agent.status, waitingOn: agent.waitingOn ?? null, backgroundWork: agent.backgroundWork ?? null,
            }), (launch, idle) => replace(service, lifetime, launch, idle), find)
        } else options.deferred?.()
      }
      return { service, signal }
    } catch (error) {
      const problem = failure(error, signal, 'oa:runtime.configuration')
      if (launching && known && !quit.signal.aborted) options.deferred?.('对话服务没起来，' + startupReason(problem))
      throw problem
    }
  }

  // Let calls already handed to the old service finish. Close admission only for the last idle check and cutover.
  async function replace(service: Service, lifetime: AbortSignal, launch: Launch, idle: () => Promise<boolean>) {
    while (finding || opening.size || requests) {
      drained = Promise.withResolvers<void>()
      try { await wait(drained.promise, lifetime) } finally { drained = undefined }
    }
    lifetime.throwIfAborted()
    let replaced = false
    const change = async () => {
      const current = await wait(options.host.get(), AbortSignal.any([lifetime, deadline()]))
      if (current?.pid !== service.pid || current.started !== service.started) throw new PaseoRuntimeError('oa:runtime.connection')
      if (!await idle()) return
      lifetime.throwIfAborted()
      generation.abort(new PaseoRuntimeError('oa:runtime.replaced'))
      generation = new AbortController()
      await stop(options.host, 'stop')
      quit.signal.throwIfAborted()
      // A failed start leaves the next caller the same verified login and provider definitions.
      prepared = launch
      await locate(launch)
      replaced = true
    }
    const handover = change()
    // A failed probe cannot reject an unrelated send. Each caller obtains the live service itself afterwards.
    switching = handover.catch(() => {}).finally(() => { switching = undefined })
    await handover
    return replaced
  }

  async function open(owner: AbortSignal): Promise<PaseoConnection> {
    const { service, signal } = await find()
    const { serverId } = service
    const epoch = generation.signal
    const lease = AbortSignal.any([owner, quit.signal, epoch])
    try {
      lease.throwIfAborted()
      const channel = creationChannel(service.endpoint, timeoutMs)
      const client = await inspect(service, signal, channel)
      try {
        lease.throwIfAborted()
        const lifetime = new AbortController()
        const connection = { client, ended: lifetime.signal, serverId, workspace: () => openWorkspace(client, options),
          observeCreation: channel.bind(client, lifetime.signal) }
        const unsubscribe = client.subscribeConnectionStatus((state) => {
          if (state.status !== 'connected') disconnect()
        })
        function disconnect() {
          unsubscribe()
          lease.removeEventListener('abort', disconnect)
          active.delete(owner)
          const state = client.getConnectionState()
          const reason = state.status === 'disconnected' ? state.reason ?? 'Connection lost' : 'Daemon client closed'
          // Whatever went wrong while closing it, the socket is gone and the daemon has already let go of this client.
          if (epoch.aborted) lifetime.abort(epoch.reason)
          const done = client.close().catch(() => {}).finally(() => draining.delete(done))
          draining.add(done)
          if (!epoch.aborted) lifetime.abort(new DaemonConnectionError(reason, undefined, { serverId }))
        }
        lease.addEventListener('abort', disconnect, { once: true })
        active.set(owner, connection)
        return connection
      } catch (error) {
        await client.close()
        throw error
      }
    } catch (error) {
      throw failure(error, signal, 'oa:runtime.connection')
    }
  }

  return {
    get status() {
      if (quit.signal.aborted) return 'closed' as const
      if (active.size) return 'online' as const
      return finding || opening.size ? 'connecting' as const : 'offline' as const
    },
    async start() {
      if (quit.signal.aborted) throw new PaseoRuntimeError('oa:runtime.closed')
      while (switching) await switching
      await find()
    },
    async request(run) {
      while (switching) await switching
      requests++
      try { return await run() } finally { requests--; notify() }
    },
    async connect(signal, owner = quit.signal) {
      while (switching) await wait(switching, signal)
      signal?.throwIfAborted()
      if (quit.signal.aborted) throw new PaseoRuntimeError('oa:runtime.closed')
      owner.throwIfAborted()
      const current = active.get(owner)
      if (current) return current
      let pending = opening.get(owner)
      if (!pending) {
        pending = open(owner).finally(() => { opening.delete(owner); notify() })
        opening.set(owner, pending)
      }
      return wait(pending, signal)
    },
    close() {
      closing ??= Promise.resolve().then(async () => {
        await Promise.allSettled([finding, switching, ...opening.values()])
        await checking
        await Promise.all(draining)
        await stop(options.host, 'release')
      })
      quit.abort()
      return closing
    },
  }
}
