/** Child entry. Only the owning parent can supply the one startup message. */
import { lstatSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { hostname } from 'node:os'
import { join } from 'node:path'
import {
  createPaseoDaemon, createRootLogger, resolveConfigFromPersisted,
  type DaemonInstance, type PaseoDaemon, type PaseoDaemonConfig, type PersistedConfig,
} from '@getpaseo/server'

interface Startup {
  type: 'oa:runtime.start'
  persisted: PersistedConfig
  settings: NonNullable<PaseoDaemonConfig['agentProviderSettings']>
}

async function run({ type, persisted, settings }: Startup) {
  const home = process.env.PASEO_HOME
  const uid = process.getuid?.()
  if (type !== 'oa:runtime.start' || !persisted.daemon?.listen || !home || home !== process.cwd() || uid === undefined) process.exit(1)
  const pidFile = join(home, 'paseo.pid')
  const instance: DaemonInstance = {
    pid: process.pid, uid, hostname: hostname(), startedAt: new Date().toISOString(), listen: null,
  }
  const stop = Promise.withResolvers<void>()
  process.on('SIGTERM', stop.resolve)
  process.on('SIGINT', stop.resolve)
  process.once('disconnect', stop.resolve)
  if (!process.connected) return
  const config = resolveConfigFromPersisted(home, persisted, {
    cli: { listen: persisted.daemon.listen, relayEnabled: false, toolsEnabled: false, webUiEnabled: false },
  })
  // The daemon exposes providerOverrides through its configuration RPC. Runtime settings stay in the adapter registry.
  config.agentProviderSettings = { ...config.agentProviderSettings, ...settings }
  config.onLifecycleIntent = () => stop.resolve()
  const logger = createRootLogger({ level: 'fatal' }, { file: false })
  let daemon: PaseoDaemon | undefined
  let record = JSON.stringify(instance)
  function ownsRecord() {
    const file = lstatSync(pidFile)
    return file.isFile() && file.nlink === 1 && file.uid === uid && readFileSync(pidFile, 'utf8') === record
  }
  writeFileSync(pidFile, record, { flag: 'wx', mode: 0o600 })
  try {
    daemon = await createPaseoDaemon(config, logger, { lazyTerminalWorker: true })
    await daemon.start()
    const target = daemon.getListenTarget()
    const ownerEndpoint = daemon.getOwnerEndpoint()
    if (target?.type !== 'socket' || target.path !== config.listen || !ownerEndpoint || !ownsRecord()) {
      process.exitCode = 1
      return
    }
    const ready = JSON.stringify({ ...instance, listen: target.path, serverId: daemon.getServerId(), ownerEndpoint })
    const temporary = join(home, 'oa-ready-' + process.pid)
    writeFileSync(temporary, ready, { flag: 'wx', mode: 0o600 })
    renameSync(temporary, pidFile)
    record = ready
    await stop.promise
  } finally {
    try {
      await daemon?.stop({ keepTerminals: false })
    } catch {
      process.exitCode = 2
    } finally {
      if (ownsRecord()) unlinkSync(pidFile)
    }
  }
}

if (!process.send || !process.connected) process.exit(1)
process.once('message', (input: Startup) => {
  void run(input).then(() => process.exit(process.exitCode ?? 0), () => process.exit(1))
})
