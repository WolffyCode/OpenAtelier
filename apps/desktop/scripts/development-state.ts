/** Prepare isolated development paths and verify the requested debugging ports. */
import { createServer } from 'node:net'
import { configureDesktopEnvironment, desktopIdentity, desktopPaths, initializeDesktopRoot } from '@openatelier/identity'

/**
 * Reserve a development root per checkout before invoking any subprocess.
 * @param appRoot - Absolute desktop checkout directory.
 * @param version - Desktop manifest version.
 * @param environment - Environment inherited by the launcher and its children.
 * @returns Development paths and the first inspector port.
 */
export function prepareDevelopmentState(appRoot: string, version: string, environment = process.env) {
  const identity = desktopIdentity('dev', appRoot)
  const paths = desktopPaths(identity, appRoot)
  initializeDesktopRoot(identity, paths, version)
  configureDesktopEnvironment(environment, identity, paths, version)
  return { ...paths, portBase: identity.portBase! }
}

/**
 * Fail before starting Electron when a debugger cannot listen on its configured port.
 * @param ports - Main, renderer and Host ports.
 */
export async function checkDebugPorts(ports: readonly number[]): Promise<void> {
  if (new Set(ports).size !== ports.length) throw new Error('desktop development: duplicate debug ports')
  for (const port of ports) {
    await new Promise<void>((resolve, reject) => {
      const server = createServer()
      server.once('error', reject)
      server.listen(port, '127.0.0.1', () => server.close(error => error ? reject(error) : resolve()))
    })
  }
}
