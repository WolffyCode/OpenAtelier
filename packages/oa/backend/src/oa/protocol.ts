import type { Socket } from 'node:net'
import { isAbsolute } from 'node:path'
import type { OaCommand } from '@openatelier/backend-contract'

const maxBytes = 4 * 1024 * 1024
const readTimeout = 5000

function parse(bytes: Buffer): OaCommand | undefined {
  const value: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
  if (!value || typeof value !== 'object' || !('argv' in value) || !Array.isArray(value.argv)
    || !value.argv.every((arg): arg is string => typeof arg === 'string' && !arg.includes('\0'))
    || !('cwd' in value) || typeof value.cwd !== 'string' || !isAbsolute(value.cwd) || value.cwd.includes('\0')) return
  if ('agentId' in value && (typeof value.agentId !== 'string' || !value.agentId.trim())) return
  const command = { argv: value.argv, cwd: value.cwd }
  if ('agentId' in value && typeof value.agentId === 'string') return { ...command, agentId: value.agentId }
  return command
}

/** @param socket One private connection per request. The deadline covers the entire line, including slow senders.
 * @returns A validated command or undefined to drop the connection without a reply.
 */
export async function readCommand(socket: Socket): Promise<OaCommand | undefined> {
  const timer = setTimeout(() => { socket.destroy() }, readTimeout)
  try {
    const chunks: Buffer[] = []
    let length = 0
    for await (const chunk of socket.iterator({ destroyOnReturn: false })) {
      if (!Buffer.isBuffer(chunk)) return
      const end = chunk.indexOf(10)
      const part = end < 0 ? chunk : chunk.subarray(0, end)
      length += part.length
      if (length > maxBytes) return
      chunks.push(part)
      if (end >= 0) return parse(Buffer.concat(chunks, length))
    }
    return undefined
  } catch (error) {
    if (socket.destroyed || error instanceof SyntaxError || error instanceof TypeError) return
    throw error
  } finally {
    clearTimeout(timer)
  }
}
