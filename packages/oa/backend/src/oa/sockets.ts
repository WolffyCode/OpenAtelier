import { once } from 'node:events'
import { chmodSync, lstatSync, unlinkSync } from 'node:fs'
import { createConnection, type Server } from 'node:net'
import { messages } from './locales.ts'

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
 */
export async function listen(server: Server, path: string): Promise<void> {
  if (Buffer.byteLength(path) > socketByteLimit) {
    throw /* plain-error: Local startup failure without a path. */ new RangeError(messages.longPath)
  }
  server.listen(path)
  await once(server, 'listening')
  chmodSync(path, 0o600)
}
