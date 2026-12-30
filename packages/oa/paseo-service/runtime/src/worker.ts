/** The process host owns the control socket. This module owns only the daemon and its private files. */
import { readFileSync, realpathSync, renameSync, unlinkSync } from 'node:fs'
import { hostname } from 'node:os'
import { join } from 'node:path'
import {
  createPaseoDaemon, createRootLogger, resolveConfigFromPersisted,
  type DaemonInstance, type PaseoDaemon, type PersistedConfig,
} from '@getpaseo/server'
import {
  boundListeners, claimFile, openLock, ownerSocket, publishLease, readLease, releaseLease, secure, verifyFile, verifyListeners, type Lease,
} from './lease.ts'

interface Startup {
  root: string
  input: string
  self: { pid: number; started: string }
  requestStop(): void
}

async function stopDaemon(daemon: PaseoDaemon, lease: Lease) {
  try {
    verifyListeners(lease, false)
  } catch {
    // Node and Paseo unlink by pathname during stop. On lost ownership close the sessions directly
    // and leave the listeners to process exit. The replacement must survive an unconfirmed shutdown.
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

let starting: Promise<void> | undefined
let cleanup: (() => Promise<void>) | undefined

export function start(context: Startup) {
  return starting = run(context)
}

export async function stop() {
  if (starting) await Promise.allSettled([starting])
  await cleanup?.()
}

async function run({ root, self, input: version, requestStop }: Startup) {
  const home = join(root, 'paseo')
  const uid = process.getuid?.()
  if (!version || uid === undefined || home !== process.env.PASEO_HOME || self.pid !== process.pid) throw new Error('Invalid startup')
  const fd = openLock(join(root, 'paseo.lock'), 'recover')
  const lease = readLease(root)
  if (!lease.stage || lease.stage.ownerEndpoint !== ownerSocket(home, process.env)) throw new Error('Invalid installation')
  const { directory, runtime } = lease.stage
  const entry = runtime ? join(runtime, 'packages/oa/paseo-service/runtime/lib') : join(realpathSync(directory), 'entry')
  if (entry !== import.meta.dirname || (runtime && join(runtime, 'node') !== process.execPath)) throw new Error('Invalid installation')
  process.chdir(home)
  process.on('SIGTERM', requestStop)
  process.on('SIGINT', requestStop)
  publishLease(fd, lease)
  const configFile = join(home, 'config.json')
  secure(configFile, 'file')
  const persisted: PersistedConfig = JSON.parse(readFileSync(configFile, 'utf8'))
  if (persisted.daemon?.listen !== join(lease.stage.directory, 'daemon.sock')) throw new Error('Invalid listener')
  const config = resolveConfigFromPersisted(home, persisted, {
    cli: { listen: persisted.daemon.listen, relayEnabled: false, webUiEnabled: false },
  })
  config.onLifecycleIntent = requestStop
  const logger = createRootLogger({ level: 'fatal' }, { file: false })
  const pidFile = join(home, 'paseo.pid')
  const instance: DaemonInstance = {
    pid: process.pid, uid, hostname: hostname(), startedAt: new Date().toISOString(), listen: null,
  }
  let record = claimFile(pidFile, JSON.stringify(instance))
  let daemon: PaseoDaemon | undefined
  cleanup = async () => {
    try {
      if (daemon) await stopDaemon(daemon, lease)
    } finally {
      verifyFile(pidFile, record)
      unlinkSync(pidFile)
      if (process.exitCode !== 2) releaseLease(lease)
    }
  }
  daemon = await createPaseoDaemon(config, logger, { lazyTerminalWorker: true })
  await daemon.start()
  const target = daemon.getListenTarget()
  const ownerEndpoint = daemon.getOwnerEndpoint()
  if (target?.type !== 'socket' || target.path !== config.listen || ownerEndpoint !== lease.stage.ownerEndpoint) {
    throw new Error('Invalid daemon identity')
  }
  lease.listeners = boundListeners(lease)
  const serverId = daemon.getServerId()
  const ready = JSON.stringify({ ...instance, listen: target.path, serverId, ownerEndpoint })
  const temporary = join(home, 'oa-ready-' + process.pid)
  verifyFile(pidFile, record)
  record = claimFile(temporary, ready)
  renameSync(temporary, pidFile)
  lease.service = { ...self, version, serverId, record }
  publishLease(fd, lease)
}
