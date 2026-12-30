import { readConfiguration, type LocalConfiguration } from '@openatelier/backend-core-configuration'
import { guardClient, localWorker } from '@openatelier/backend-core-guard'
import { BackendError } from '@openatelier/contracts-backend'
import { createPaseoRuntime, distribution, lockBackend, PaseoRuntimeError, type ProcessHost } from '@openatelier/paseo-service-runtime'
import { bind, type PaseoBridge } from './bridge.ts'

export type { LocalConfiguration, PaseoBridge }
export { readDraftImage } from './readable.ts'

const serviceName = 'paseo'

async function lock(dataRoot: string, waitForLock: boolean) {
  try {
    return await lockBackend(dataRoot, waitForLock)
  } catch (error) {
    if (error instanceof PaseoRuntimeError && error.code === 'oa:runtime.occupied') {
      throw new BackendError('oa:error.conflict', error.message)
    }
    throw error
  }
}

/** The guard keeps the service while backends come and go. Without one it lives and ends with this process. */
function hold(dataRoot: string, guard?: string): ProcessHost {
  // Every CLI below it works for a conversation, including those that lead a session of their own.
  const ownsDescendants = true
  if (!guard) {
    const worker = localWorker(dataRoot)
    return { ...worker, start: program => worker.start({ ...program, ownsDescendants }), release: worker.stop }
  }
  const client = guardClient(guard)
  return {
    get: () => client.settled(serviceName),
    start: program => client.start(serviceName, { ...program, ownsDescendants }),
    stop: () => client.stop(serviceName),
    release: async () => {},
  }
}

/** The backend owns its lock across all launches and reconnects of the private service. */
export async function startPaseoBridge(
  options: LocalConfiguration, guard?: string, build?: string, deferred?: (reason?: string) => void,
): Promise<PaseoBridge> {
  const { config } = readConfiguration(options)
  const { dataRoot, workspacePath } = config
  const release = await lock(dataRoot, guard !== undefined)
  const files = distribution(dataRoot, build)
  try {
    const host = hold(dataRoot, guard)
    const runtime = createPaseoRuntime({
      host, dataRoot, workspacePath, ...build && { build }, ...deferred && { deferred },
      async launch(fresh) {
        const installed = await files.ready()
        try {
          return { ...await config.launch(fresh, installed?.node), ...(installed && { distribution: installed }) }
        } catch (error) {
          const message = error instanceof BackendError ? error.message : '无法读取启动配置。'
          throw new PaseoRuntimeError('oa:runtime.configuration', message)
        }
      },
    })
    const bridge = bind(config, runtime, files.programs)
    let closing: Promise<void> | undefined
    return { ...bridge, programs: files.programs, close: () =>
      closing ??= bridge.close().finally(files.close).finally(release) }
  } catch (error) {
    release()
    throw error
  }
}
