/** Find the running daemon, or have its host start one. Only the host may signal it: a file alone never identifies a process. */
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { PaseoRuntimeError, type PaseoRuntimeOptions, type ProcessHost, type ProcessIdentity } from './api.ts'
import { prepare, type Launch } from './installation.ts'
import { readLease, verifyFile, verifyListeners } from './lease.ts'

export interface Service extends ProcessIdentity {
  version: string
  directory: string
  launchDigest: string | undefined
  endpoint: string
  serverId: string
}

const lostRecord = new Set(['ENOENT', 'ELOOP'])
const lockPollMs = 50

/** The wait ends with the signal. The operation itself carries on. */
export async function wait<T>(operation: Promise<T>, signal?: AbortSignal): Promise<T> {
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

/** Every private record has to describe the process that the host holds. */
function describe(root: string, { pid, started }: ProcessIdentity): Service {
  const lease = readLease(root)
  const { service, stage } = lease
  if (!stage || service?.pid !== pid || service.started !== started) throw new PaseoRuntimeError('oa:runtime.identity')
  verifyFile(join(root, 'paseo/paseo.pid'), service.record)
  verifyListeners(lease, false)
  return {
    pid, started, endpoint: stage.ownerEndpoint, serverId: service.serverId,
    version: service.version, directory: stage.directory, launchDigest: lease.launchDigest,
  }
}

/** A running daemon whose files were taken away can never be verified again. */
function isUnusable(error: unknown) {
  return error instanceof PaseoRuntimeError || error instanceof SyntaxError ||
    lostRecord.has((error as NodeJS.ErrnoException).code ?? '')
}

export async function stop(host: ProcessHost, how: 'stop' | 'release') {
  try { await host[how]() } catch { throw new PaseoRuntimeError('oa:runtime.shutdown') }
}

/** @param signal Also bounds the wait for a previous daemon that still holds the lock. */
export async function openService(
  options: PaseoRuntimeOptions, initial: AbortSignal,
  load: () => Promise<{ settings: Launch; signal: AbortSignal }>,
  adopt: (service: Service) => void,
): Promise<Service> {
  let launch: Awaited<ReturnType<typeof load>> | undefined
  const { host, dataRoot } = options
  for (;;) {
    const running = await wait(host.get(), launch?.signal ?? initial)
    if (running) {
      let service: Service | undefined
      try { service = describe(dataRoot, running) } catch (error) {
        if (!isUnusable(error)) throw error
      }
      if (service) {
        adopt(service)
        return service
      }
      launch ??= await load()
      launch.signal.throwIfAborted()
      await stop(host, 'stop')
      continue
    }
    launch ??= await load()
    const { signal, settings } = launch
    signal.throwIfAborted()
    const program = prepare(dataRoot, settings)
    if (!program) {
      await delay(lockPollMs, undefined, { signal })
      continue
    }
    // A caller that gives up leaves it running. The next one finds it, ready or still starting.
    const started = await wait(host.start(program).catch(() => {
      throw new PaseoRuntimeError('oa:runtime.connection')
    }), signal)
    return describe(dataRoot, started)
  }
}
