import { once } from 'node:events'
import { chmodSync, lstatSync, unlinkSync } from 'node:fs'
import { createConnection, type Server } from 'node:net'
import { messages } from './locales.ts'

export type Report = (error: unknown) => void

/** @param error Failed operation. Keep payloads, filesystem paths and addresses out of diagnostics.
 * @returns A stable error identifier for logs.
 */
export function errorCode(error: unknown): string {
  if (error instanceof Error) {
    if (error.message === messages.longPath) return 'ENAMETOOLONG'
    if (error.message === messages.inUse) return 'EADDRINUSE'
    if ('code' in error && typeof error.code === 'string' && /^(?:[A-Z0-9_]+|oa\/[a-z-]+)$/u.test(error.code)) return error.code
  }
  return 'OA_FAILED'
}

// Darwin silently truncates longer paths at bind time.
export const socketByteLimit = 103

/** @param path Private control socket. Only a refused connection proves that the listener is gone. */
export async function removeStaleSocket(path: string): Promise<void> {
  if (Buffer.byteLength(path) > socketByteLimit) {
    throw /* plain-error: Local startup failure without a path. */ new RangeError(messages.longPath)
  }
  const previous = lstatSync(path, { throwIfNoEntry: false })
  if (!previous) return
  if (!previous.isSocket()) throw /* plain-error: Do not unlink unrelated files. */ new Error(messages.inUse)
  const probe = createConnection(path)
  try {
    await once(probe, 'connect', { signal: AbortSignal.timeout(1000) })
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'ECONNREFUSED')) throw error
    const current = lstatSync(path, { throwIfNoEntry: false })
    if (current?.ino === previous.ino && current.dev === previous.dev) unlinkSync(path)
    return
  } finally {
    probe.destroy()
  }
  throw /* plain-error: The other listener is live. */ new Error(messages.inUse)
}

/** @param server Listener in a private directory.
 * @param path Local socket to publish after chmod.
 * @param report Record runtime listener failures.
 */
export async function listen(server: Server, path: string, report: Report): Promise<void> {
  if (Buffer.byteLength(path) > socketByteLimit) {
    throw /* plain-error: Local startup failure without a path. */ new RangeError(messages.longPath)
  }
  server.listen(path)
  await once(server, 'listening')
  server.on('error', report)
  chmodSync(path, 0o600)
}
