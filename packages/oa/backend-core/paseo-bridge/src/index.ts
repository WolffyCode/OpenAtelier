/** Backend-only assembly of the private conversation service. */
import { readConfiguration, verifyCodex, type LocalConfiguration } from '@openatelier/backend-core-configuration'
import { createPaseoRuntime } from '@openatelier/paseo-service-runtime'
import { connectionError } from './access.ts'
import { bind, type PaseoBridge } from './bridge.ts'

export type { LocalConfiguration, PaseoBridge }

/**
 * @param options Trusted local application settings. No ambient variables are inherited.
 * @returns The workspace and conversation capabilities and their exclusive shutdown handle.
 */
export async function startPaseoBridge(options: LocalConfiguration): Promise<PaseoBridge> {
  const { config, overrides } = readConfiguration(options)
  const codex = verifyCodex(config)
  const { dataRoot, workspacePath, environment } = config
  let runtime
  try {
    runtime = createPaseoRuntime({ dataRoot, workspacePath, environment, providers: overrides })
  } catch (error) {
    throw connectionError(error)
  }
  return bind(config, runtime, codex)
}
