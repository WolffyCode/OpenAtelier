/** Local application composition. Credentials and provider configuration stay off the static routes. */
import { constants, closeSync, fstatSync, openSync, readFileSync } from 'node:fs'
import { isAbsolute } from 'node:path'
import type { Context } from '@openatelier/backend-core-guard'
import { startPaseoBridge, type LocalConfiguration } from '@openatelier/backend-core-paseo-bridge'
import { startGateway, type Binding } from '@openatelier/backend-service-gateway'
import { BackendError } from '@openatelier/contracts-backend'
import type { PluginManifest } from '@openatelier/contracts-plugin'
import { official } from './official/backend.ts'
import { capabilities } from './capabilities.ts'
import { staticFiles } from './static.ts'

function readPrivateFile(file: string): LocalConfiguration {
  if (!isAbsolute(file)) throw new BackendError('oa:error.invalid')
  try {
    const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
    try {
      const stat = fstatSync(fd)
      if (!stat.isFile() || stat.uid !== process.getuid?.() || (stat.mode & 0o077) || stat.size > 65536) {
        throw new BackendError('oa:error.forbidden')
      }
      // The backend core parses the entire object with its strict deployment schema.
      return JSON.parse(readFileSync(fd, 'utf8'))
    } finally {
      closeSync(fd)
    }
  } catch (error) {
    if (error instanceof BackendError) throw error
    throw new BackendError('oa:error.invalid')
  }
}

/**
 * @param file Absolute path to the local user's deployment settings.
 * @param additional Plugins and capabilities beside the built-in ones, and the address of the guard that runs this process.
 * @returns The only handle allowed to issue browser launches or stop this application.
 */
export async function startWeb(file: string, additional: {
  official?: PluginManifest[]; capabilities?: Binding[]; guard?: string; mode?: Context['mode']
  build?: string | undefined; deferred?: (reason?: string) => void
} = {}) {
  const settings = readPrivateFile(file)
  // A damaged installation's private directory identity must never be sent to the browser.
  const build = additional.build && /^[a-zA-Z0-9.+_-]+$/.test(additional.build) ? additional.build : undefined
  const serve = staticFiles(build)
  const bridge = await startPaseoBridge(settings, additional.guard, additional.build, additional.deferred)
  async function listen() {
    let assembled: ReturnType<typeof capabilities> | undefined
    try {
      assembled = capabilities(bridge, additional.guard)
      const gateway = await startGateway({
        backend: assembled.backend, files: assembled.files, serve, dataRoot: bridge.dataRoot,
        ...(bridge.programs && { programs: bridge.programs }), resumeLogin: () => additional.mode?.() === 'resume',
        ...build && { build },
        official: [...official, ...additional.official ?? []],
        capabilities: [...assembled.capabilities, ...additional.capabilities ?? []],
      })
      return { gateway, release: assembled.close }
    } catch (error) {
      assembled?.close()
      await bridge.close()
      throw error
    }
  }
  const { gateway, release } = await listen()
  let closing: Promise<void> | undefined
  async function shutdown() {
    try {
      await gateway.close()
    } finally {
      release()
      await bridge.close()
    }
  }
  return {
    origin: gateway.origin,
    issueLaunchUrl: gateway.issueLaunchUrl,
    close: () => closing ??= shutdown(),
  }
}
