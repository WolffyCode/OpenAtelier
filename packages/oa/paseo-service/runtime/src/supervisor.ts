/** Keep the child handle until exit. A PID file alone never grants permission to signal a process. */
import { fork } from 'node:child_process'
import { lstatSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { daemonLaunchEnvironment, readDaemonInstance, waitForDaemonReady } from '@getpaseo/server/daemon-control'
import { PaseoRuntimeError, type PaseoRuntimeOptions } from './api.ts'
import { prepare } from './installation.ts'

/** @param options Trusted launch settings.
 * @returns The owned daemon, its verified address lookup and its shutdown operation.
 */
export function launch(options: PaseoRuntimeOptions) {
  const files = prepare(options)
  const { home, env, worker } = files
  let child
  try {
    child = fork(worker, [], {
      cwd: home, stdio: ['ignore', 'ignore', 'ignore', 'ipc'], detached: true, execArgv: [],
      env: daemonLaunchEnvironment({ env, home, mode: 'managed' }),
    })
  } catch (error) {
    files.releaseFiles()
    throw error
  }
  const exited = new Promise<void>((resolve) => {
    child.once('error', () => {
      if (!child.pid) resolve()
    })
    child.once('close', () => resolve())
  })
  child.send({ type: 'oa:runtime.start', persisted: files.persisted, settings: files.settings }, (error) => {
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
        serverId = ready.serverId
        return { endpoint: files.ownerChannel(ready.ownerEndpoint), serverId }
      }
      throw new PaseoRuntimeError('oa:runtime.connection')
    },
    async stop() {
      if (alive()) child.kill('SIGTERM')
      const stopped = await Promise.race([exited.then(() => true), delay(15_000, false, { ref: false })])
      if (!stopped) throw new PaseoRuntimeError('oa:runtime.shutdown')
      const remaining = lstatSync(join(home, 'paseo.pid'), { throwIfNoEntry: false })
      files.releaseFiles()
      if (remaining || child.exitCode === 2) throw new PaseoRuntimeError('oa:runtime.shutdown')
    },
  }
}
