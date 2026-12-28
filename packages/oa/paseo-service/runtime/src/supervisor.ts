/** Keep the child handle until exit. A PID file alone never grants permission to signal a process. */
import { fork } from 'node:child_process'
import { lstatSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { daemonLaunchEnvironment, readDaemonInstance, waitForDaemonReady } from '@getpaseo/server/daemon-control'
import { PaseoRuntimeError, type PaseoRuntimeOptions } from './api.ts'
import { prepare } from './installation.ts'
import { releaseLease, verifyFile, verifyLease, verifyListeners, type FileClaim, type Lease } from './lease.ts'

/** @param options Trusted launch settings.
 * @returns The owned daemon, its verified address lookup and its shutdown operation.
 */
export function launch(options: PaseoRuntimeOptions) {
  const files = prepare(options)
  const { home, env, worker, lease } = files
  let child
  try {
    child = fork(worker, [], {
      cwd: home, stdio: ['ignore', 'ignore', 'ignore', 'ipc'], detached: true, execArgv: [],
      env: daemonLaunchEnvironment({ env, home, mode: 'managed' }),
    })
  } catch (error) {
    releaseLease(lease)
    throw error
  }
  const exited = new Promise<void>((resolve) => {
    child.once('error', () => {
      if (!child.pid) resolve()
    })
    child.once('close', () => resolve())
  })
  let pidClaim: FileClaim | undefined
  child.on('message', (message: { type: string; claim: FileClaim; listeners?: Lease['listeners'] }) => {
    if (message.type !== 'oa:runtime.pid') return
    pidClaim = message.claim
    if (message.listeners) lease.listeners = message.listeners
  })
  child.send({ type: 'oa:runtime.start', lease, persisted: files.persisted, settings: files.settings }, (error) => {
    if (error && child.connected) child.disconnect()
  })
  const alive = () => child.pid !== undefined && child.exitCode === null && child.signalCode === null
  let startedAt: string | undefined
  let serverId: string | undefined
  return {
    get exited() { return !alive() },
    async address(signal: AbortSignal) {
      while (alive()) {
        signal.throwIfAborted()
        const instance = await readDaemonInstance(home)
        if (!instance) {
          await delay(50, undefined, { signal })
          continue
        }
        if (instance.pid !== child.pid || instance.uid !== process.getuid?.() || instance.desktopManaged ||
            (startedAt && startedAt !== instance.startedAt)) throw new PaseoRuntimeError('oa:runtime.identity')
        startedAt = instance.startedAt
        const ready = await waitForDaemonReady(home, { instance, signal })
        if (!alive() || ready.listen !== files.listen || !ready.serverId || (serverId && ready.serverId !== serverId)) {
          throw new PaseoRuntimeError('oa:runtime.identity')
        }
        if (!lease.listeners) {
          await delay(10, undefined, { signal })
          continue
        }
        verifyListeners(lease, false)
        serverId = ready.serverId
        return { endpoint: files.ownerChannel(ready.ownerEndpoint), serverId }
      }
      throw new PaseoRuntimeError('oa:runtime.connection')
    },
    async stop() {
      if (alive()) child.kill('SIGTERM')
      const stopped = await Promise.race([exited.then(() => true), delay(15_000, false, { ref: false })])
      if (!stopped) throw new PaseoRuntimeError('oa:runtime.shutdown')
      if (child.exitCode === 2) throw new PaseoRuntimeError('oa:runtime.shutdown')
      const pidFile = join(home, 'paseo.pid')
      if (lstatSync(pidFile, { throwIfNoEntry: false })) {
        // SIGKILL cannot run the daemon's finally block. Only its own IPC receipt authorizes removal.
        if (!pidClaim || JSON.parse(pidClaim.contents).pid !== child.pid) throw new PaseoRuntimeError('oa:runtime.identity')
        verifyLease(lease)
        verifyFile(pidFile, pidClaim)
        unlinkSync(pidFile)
      }
      releaseLease(lease)
    },
  }
}
