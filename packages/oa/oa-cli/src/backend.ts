import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { createConnection } from 'node:net'
import { isAbsolute, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import type { BackendAddress, OaCommand, OaCommandRoute } from '@openatelier/backend-contract'

const connectTimeout = 15_000
const replyTimeout = 30_000
const restartTimeout = 180_000
const retryInterval = 150

function address(value: unknown): BackendAddress | undefined {
  if (value && typeof value === 'object' && 'socket' in value && typeof value.socket === 'string'
    && Object.keys(value).length === 1 && isAbsolute(value.socket) && !value.socket.includes('\0')) return { socket: value.socket }
  return undefined
}

function route(value: unknown): OaCommandRoute | undefined {
  if (!value || typeof value !== 'object' || !('kind' in value)) return undefined
  if (value.kind === 'forward' && 'home' in value && typeof value.home === 'string' && isAbsolute(value.home)) {
    return { kind: value.kind, home: value.home }
  }
  if (value.kind === 'done' && 'stdout' in value && typeof value.stdout === 'string'
    && 'stderr' in value && typeof value.stderr === 'string'
    && 'exitCode' in value && typeof value.exitCode === 'number' && Number.isInteger(value.exitCode)
    && value.exitCode >= 0 && value.exitCode <= 255) {
    return { kind: value.kind, stdout: value.stdout, stderr: value.stderr, exitCode: value.exitCode }
  }
  return undefined
}

async function connect(root: string, signal: AbortSignal) {
  while (true) {
    try {
      const file = await readFile(join(root, 'run', 'backend.json'), { encoding: 'utf8', signal })
      const endpoint = address(JSON.parse(file))
      if (endpoint) {
        signal.throwIfAborted()
        const socket = createConnection({ path: endpoint.socket })
        try {
          await once(socket, 'connect', { signal })
          return socket
        } catch (error) {
          socket.destroy()
          throw error
        }
      }
    } catch (error) {
      if (signal.aborted) return
      if (!(error instanceof SyntaxError || (error instanceof Error && 'code' in error))) throw error
    }
    try {
      await delay(retryInterval, undefined, { signal })
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') return
      throw error
    }
  }
}

/** Send one JSON line on a fresh socket. Retry only before writing, since the backend may act immediately.
 * @param root Channel data directory.
 * @param request Command and caller identity.
 * @param restart Whether this command waits for the supervisor to restart.
 * @returns One reply, or the connection, response deadline or protocol failure.
 */
export async function askBackend(
  root: string, request: OaCommand, restart: boolean,
): Promise<OaCommandRoute | 'offline' | 'timeout' | 'invalid'> {
  const socket = await connect(root, AbortSignal.timeout(connectTimeout))
  if (!socket) return 'offline'
  // Bound the complete response, even if a stalled backend trickles out a partial line.
  const timeout = /* plain-error: Private signal consumed by this socket's reader. */ new Error('OA_TIMEOUT')
  const timer = setTimeout(() => { socket.destroy(timeout) }, restart ? restartTimeout : replyTimeout)
  try {
    socket.setEncoding('utf8')
    socket.write(JSON.stringify(request) + '\n')
    let reply = ''
    for await (const chunk of socket) {
      reply += String(chunk)
      if (reply.includes('\n')) break
    }
    return route(JSON.parse(reply)) ?? 'invalid'
  } catch (error) {
    if (error === timeout) return 'timeout'
    if (error instanceof SyntaxError || (error instanceof Error && 'code' in error)) return 'invalid'
    throw error
  } finally {
    clearTimeout(timer)
    socket.destroy()
  }
}
