/** Keep the child handle until exit. A PID file alone never grants permission to signal a process. */
import { fork } from 'node:child_process'
import { closeSync, lstatSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { daemonLaunchEnvironment, readDaemonInstance, waitForDaemonReady } from '@getpaseo/server/daemon-control'
import { PaseoRuntimeError, type PaseoRuntimeOptions } from './api.ts'
import { prepare } from './installation.ts'
import { releaseLease, verifyFile, verifyLease, verifyListeners, type FileClaim, type Lease } from './lease.ts'

async function waitForLock(options: PaseoRuntimeOptions, signal: AbortSignal) {
  for (;;) {
    signal.throwIfAborted()
    const files = prepare(options)
    if (files) return files
    await delay(50, undefined, { signal })
  }
}

/** @param options Trusted launch settings.
 * @param signal Shared startup deadline, including waiting for a previous worker to finish.
 * @returns The owned daemon, its verified address lookup and its shutdown operation.
 */
export async function launch(options: PaseoRuntimeOptions, signal: AbortSignal) {
  const files = await waitForLock(options, signal)
  const { home, env, worker, lease } = files
  let child
  try {
    child = fork(worker, [], {
      cwd: home, stdio: ['ignore', 'ignore', 'ignore', 'ipc', files.fd], detached: true, execArgv: [],
      env: daemonLaunchEnvironment({ env, home, mode: 'managed' }),
    })
  } catch (error) {
    releaseLease(lease)
    throw error
  } finally {
    // The child now holds the same kernel lock until it exits, even if the backend is killed.
    closeSync(files.fd)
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
      if (child.exitCode !== 0) releaseLease(lease)
    },
  }
}
