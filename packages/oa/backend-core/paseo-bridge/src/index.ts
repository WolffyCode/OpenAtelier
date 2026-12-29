import type { Context } from '@openatelier/backend-core-guard'
import { prepareHome, readConfiguration, verifyCodex, type LocalConfiguration } from '@openatelier/backend-core-configuration'
import { BackendError } from '@openatelier/contracts-backend'
import { createPaseoRuntime, lockBackend, PaseoRuntimeError } from '@openatelier/paseo-service-runtime'
import { bind, type PaseoBridge } from './bridge.ts'

export type { LocalConfiguration, PaseoBridge }
export type StartupMode = Context['mode']

async function lock(dataRoot: string, mode: StartupMode) {
  try {
    return await lockBackend(dataRoot, mode === 'resume')
  } catch (error) {
    if (error instanceof PaseoRuntimeError && error.code === 'oa:runtime.occupied') {
      throw new BackendError('oa:error.conflict', error.message)
    }
    throw error
  }
}

/** The backend owns its lock across all launches and reconnects of the private service. */
export async function startPaseoBridge(options: LocalConfiguration, mode: StartupMode = 'fresh'): Promise<PaseoBridge> {
  const { config, overrides } = readConfiguration(options)
  const { dataRoot, workspacePath, environment } = config
  const release = await lock(dataRoot, mode)
  try {
    prepareHome(config)
    verifyCodex(config)
    const runtime = createPaseoRuntime({ dataRoot, workspacePath, environment, providers: overrides })
    const bridge = bind(config, runtime)
    let closing: Promise<void> | undefined
    return { ...bridge, close: () => closing ??= bridge.close().finally(release) }
  } catch (error) {
    release()
    throw error
  }
}
