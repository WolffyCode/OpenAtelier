/** Loopback service. The daemon receives one per-Session capability, never the signing key. */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { once } from 'node:events'
import { createServer, type IncomingMessage } from 'node:http'
import { join } from 'node:path'
import { mkdir, readFile, writeFile, rename } from 'node:fs/promises'
import { createMcpHandler } from '@modelcontextprotocol/server'
import { z } from 'zod'
import type { Delegation } from './tools.ts'

const address = '127.0.0.1'
const portFile = z.number().int().min(1).max(65535)
const maxBytes = 1024 * 1024

async function stored(path: string) {
  try { return await readFile(path) }
  catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return undefined
    throw error
  }
}

async function message(req: IncomingMessage) {
  const chunks: Buffer[] = []
  let length = 0
  for await (const data of req) {
    if (!Buffer.isBuffer(data) || (length += data.length) > maxBytes) return undefined
    chunks.push(data)
  }
  return Buffer.concat(chunks).toString()
}

/** @param root Private Host data directory.
 * @param delegation Directory actions for authenticated callers.
 * @returns The in-memory launch descriptor and its disposer.
 */
export async function listen(root: string, delegation: Delegation) {
  const folder = join(root, 'oa')
  await mkdir(folder, { recursive: true, mode: 0o700 })
  const keyPath = join(folder, 'delegation.key')
  const portPath = join(folder, 'delegation.port')
  const known = await stored(keyPath)
  const key = known ?? randomBytes(32)
  if (!known) await writeFile(keyPath, key, { mode: 0o600, flag: 'wx' })
  if (key.length !== 32) throw /* plain-error: Invalid private deployment state. */ new Error('Invalid delegation key')
  const sign = (id: string) => createHmac('sha256', key).update(id).digest('base64url')
  const identify = (header = '') => {
    const match = /^Bearer (.+)\.([A-Za-z0-9_-]{43})$/u.exec(header)
    const id = match?.[1]
    return id && match[2] && timingSafeEqual(Buffer.from(sign(id)), Buffer.from(match[2])) ? id : undefined
  }
  const server = createServer((req, res) => {
    const serve = async () => {
      const id = identify(req.headers.authorization)
      if (!id || req.headers.origin !== undefined || req.url !== '/mcp') {
        res.writeHead(403).end()
        return
      }
      if (req.method !== 'POST') {
        res.writeHead(405, { Allow: 'POST' }).end()
        return
      }
      const body = await message(req)
      if (!body) {
        res.writeHead(400).end()
        return
      }
      if (!await delegation.recognizes(id)) {
        res.writeHead(403).end()
        return
      }
      const handler = createMcpHandler(() => delegation.server(id))
      try {
        const headers = new Headers()
        for (const name of ['content-type', 'accept', 'mcp-protocol-version', 'mcp-method', 'mcp-name']) {
          const value = req.headers[name]
          if (typeof value === 'string') headers.set(name, value)
        }
        const response = await handler.fetch(new Request(url, { method: 'POST', body, headers }))
        res.writeHead(response.status, Object.fromEntries(response.headers))
        res.end(Buffer.from(await response.arrayBuffer()))
      } finally { await handler.close() }
    }
    serve().catch(() => {
      if (!res.headersSent) res.writeHead(500)
      res.end()
    })
  })
  const saved = await stored(portPath)
  const preferred = saved ? portFile.parse(Number(saved.toString())) : 0
  async function bind(port: number) {
    server.listen(port, address)
    await once(server, 'listening')
  }
  try { await bind(preferred) }
  catch (error) {
    if (!preferred || !(error instanceof Error && 'code' in error && error.code === 'EADDRINUSE')) throw error
    await bind(0)
  }
  const close = () => {
    server.close()
    server.closeAllConnections()
  }
  const bound = server.address()
  if (!bound || typeof bound === 'string') throw /* plain-error: Expected an HTTP listener. */ new Error('Missing HTTP port')
  const url = `http://${address}:${bound.port}/mcp`
  try {
    await writeFile(portPath + '.new', String(bound.port), { mode: 0o600 })
    await rename(portPath + '.new', portPath)
  } catch (error) {
    close()
    throw error
  }
  return {
    close,
    launch: (id: string) => ({ url, headers: { Authorization: `Bearer ${id}.${sign(id)}` } }),
  }
}
