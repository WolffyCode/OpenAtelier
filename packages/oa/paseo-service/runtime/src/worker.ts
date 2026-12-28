/** Child entry. Only the owning parent can supply the one startup message. */
import { realpathSync, renameSync, unlinkSync } from 'node:fs'
import { hostname } from 'node:os'
import { join } from 'node:path'
import {
  createPaseoDaemon, createRootLogger, resolveConfigFromPersisted,
  type DaemonInstance, type PaseoDaemon, type PaseoDaemonConfig, type PersistedConfig,
} from '@getpaseo/server'
import { boundListeners, claimFile, releaseLease, verifyFile, verifyLease, verifyListeners, type Lease } from './lease.ts'

interface Startup {
  lease: Lease
  type: 'oa:runtime.start'
  persisted: PersistedConfig
  settings: NonNullable<PaseoDaemonConfig['agentProviderSettings']>
}

async function stopDaemon(daemon: PaseoDaemon, lease: Lease) {
  try {
    verifyListeners(lease, false)
  } catch {
    // Node and Paseo unlink by pathname during stop. On lost ownership close the sessions directly
    // and leave the listeners to process exit. The lock must remain because shutdown is unconfirmed.
    process.exitCode = 2
    const manager = daemon.agentManager
    manager.prepareForShutdown()
    await Promise.allSettled(manager.listAgents({ includeInternal: true }).map(agent => manager.closeAgent(agent.id)))
    await manager.flushForShutdown()
    await daemon.agentStorage.flush()
    return
  }
  await daemon.stop({ keepTerminals: false })
}

async function run({ type, persisted, settings, lease }: Startup) {
  const home = process.env.PASEO_HOME
  const uid = process.getuid?.()
  if (type !== 'oa:runtime.start' || !persisted.daemon?.listen || !home || home !== process.cwd() || uid === undefined) process.exit(1)
  if (home !== join(lease.root, 'paseo') || !lease.stage || lease.stage.directory !== process.env.TMPDIR ||
      join(realpathSync(lease.stage.directory), 'entry') !== import.meta.dirname ||
      persisted.daemon.listen !== join(lease.stage.directory, 'daemon.sock')) process.exit(1)
  verifyLease(lease)
  const pidFile = join(home, 'paseo.pid')
  const instance: DaemonInstance = {
    pid: process.pid, uid, hostname: hostname(), startedAt: new Date().toISOString(), listen: null,
  }
  const stop = Promise.withResolvers<void>()
  process.on('SIGTERM', stop.resolve)
  process.on('SIGINT', stop.resolve)
  process.once('disconnect', stop.resolve)
  if (!process.connected) {
    releaseLease(lease)
    return
  }
  const config = resolveConfigFromPersisted(home, persisted, {
    cli: { listen: persisted.daemon.listen, relayEnabled: false, toolsEnabled: false, webUiEnabled: false },
  })
  // The daemon exposes providerOverrides through its configuration RPC. Runtime settings stay in the adapter registry.
  config.agentProviderSettings = { ...config.agentProviderSettings, ...settings }
  config.onLifecycleIntent = () => stop.resolve()
  const logger = createRootLogger({ level: 'fatal' }, { file: false })
  let daemon: PaseoDaemon | undefined
  function publish(path: string, contents: string) {
    const claim = claimFile(path, contents)
    if (path !== pidFile) renameSync(path, pidFile)
    if (process.connected) {
      process.send?.({ type: 'oa:runtime.pid', claim, listeners: lease.listeners }, (error: Error | null) => {
        if (error) stop.resolve()
      })
    }
    return claim
  }
  let record = publish(pidFile, JSON.stringify(instance))
  try {
    daemon = await createPaseoDaemon(config, logger, { lazyTerminalWorker: true })
    await daemon.start()
    const target = daemon.getListenTarget()
    const ownerEndpoint = daemon.getOwnerEndpoint()
    if (target?.type !== 'socket' || target.path !== config.listen || ownerEndpoint !== lease.stage.ownerEndpoint) {
      process.exitCode = 1
      return
    }
    lease.listeners = boundListeners(lease)
    const ready = JSON.stringify({ ...instance, listen: target.path, serverId: daemon.getServerId(), ownerEndpoint })
    const temporary = join(home, 'oa-ready-' + process.pid)
    verifyFile(pidFile, record)
    record = publish(temporary, ready)
    await stop.promise
  } finally {
    try {
      if (daemon) await stopDaemon(daemon, lease)
    } catch {
      process.exitCode = 2
    } finally {
      verifyFile(pidFile, record)
      unlinkSync(pidFile)
      // A live parent releases the lease after observing exit. A lost parent cannot do that work.
      if (!process.connected && process.exitCode !== 2) releaseLease(lease)
    }
  }
}

if (!process.send || !process.connected) process.exit(1)
process.once('message', (input: Startup) => {
  void run(input).then(() => process.exit(process.exitCode ?? 0), () => process.exit(1))
})
