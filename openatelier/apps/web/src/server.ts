/** Local application composition. Credentials and provider configuration stay off the static routes. */
import { constants, closeSync, fstatSync, openSync, readFileSync, realpathSync } from 'node:fs'
import { isAbsolute } from 'node:path'
import { startPaseoBridge, type LocalConfiguration } from '@openatelier/backend-core-paseo-bridge'
import { startGateway } from '@openatelier/backend-service-gateway'
import { BackendError } from '@openatelier/contracts-backend'
import { chatManifest } from '@openatelier/plugin-chat/manifest'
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
 * @returns The only handle allowed to issue browser launches or stop this application.
 */
export async function startWeb(file: string) {
  const settings = readPrivateFile(file)
  const serve = staticFiles()
  const bridge = await startPaseoBridge(settings)
  const gateway = await startGateway({
    backend: bridge.backend, serve, dataRoot: realpathSync(settings.dataRoot), official: [chatManifest],
  }).catch(async error => {
    await bridge.close()
    throw error
  })
  let closing: Promise<void> | undefined
  async function shutdown() {
    try {
      await gateway.close()
    } finally {
      await bridge.close()
    }
  }
  return {
    origin: gateway.origin,
    issueLaunchUrl: gateway.issueLaunchUrl,
    close: () => closing ??= shutdown(),
  }
}
