/** Loopback HTTP and authenticated WebSocket entry point. */
import { randomBytes } from 'node:crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { WebSocketServer } from 'ws'
import { BackendError, lifecycleApis, transfer } from '@openatelier/contracts-backend'
import type { PluginManifest } from '@openatelier/contracts-plugin'
import { openLogin } from './login.ts'
import { openSessions } from './sessions.ts'
import { managementAccess } from './management.ts'
import { launchPlugin } from '@openatelier/backend-service-plugin-runtime'
import { pluginService } from './plugins.ts'
import { Access, type Binding, type CoreHandlers } from './access.ts'
export type { Binding, CoreHandlers } from './access.ts'
import { fileTransfers, type Files } from './files.ts'
import { servePeer } from './peer.ts'

export type { Files } from './files.ts'

/** One local listener. Only the launcher receives bearer URLs. */
export interface Gateway {
  readonly origin: string
  /** @returns A single-use URL for direct delivery to the browser. */
  issueLaunchUrl(): string
  /** Stop accepting work, disconnect peers and await observation releases. */
  close(): Promise<void>
}

const host = '127.0.0.1'
const token = () => randomBytes(32).toString('base64url')

function listen(server: Server, port: number) {
  return new Promise<void>((resolve, reject) => {
    function failed(error: Error) {
      server.off('listening', ready)
      reject(error)
    }
    function ready() {
      server.off('error', failed)
      resolve()
    }
    server.once('error', failed)
    server.once('listening', ready)
    server.listen({ host, port })
  })
}

async function bind(server: Server, login: ReturnType<typeof openLogin>, explicit?: number) {
  if (explicit !== undefined || !login.port) return listen(server, explicit ?? 0)
  try {
    await listen(server, login.port)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw error
    // Open pages may have sent their sessions to the program that has the port now.
    login.retire(login.port)
    await listen(server, 0)
  }
}

/**
 * @param options - A trusted backend, optional static asset handler and optional loopback port.
 * @returns The listening gateway. Its caller owns the backend separately.
 */
export async function startGateway(options: {
  backend(owner: AbortSignal): CoreHandlers
  files(owner: AbortSignal): Files
  serve?: (req: IncomingMessage, res: ServerResponse, hostGrant?: string) => void
  port?: number
  dataRoot?: string
  programs?(): Promise<{ node: string; worker: string } | undefined>
  build?: string
  /** Asked before listening and again after, because the port is unguarded until then. */
  resumeLogin?: () => boolean
  official?: PluginManifest[]
  capabilities?: Binding[]
}): Promise<Gateway> {
  const files = fileTransfers(options.files)
  const access = new Access(options.backend, options.capabilities ?? [], files.grant)
  const tickets = new Map<string, number>()
  const management = managementAccess()
  const peers = new Set<() => Promise<void>>()
  const sockets = new WebSocketServer({ noServer: true, maxPayload: 101 * 1024 * 1024, perMessageDeflate: false })
  const server = createServer({ headersTimeout: 10_000, requestTimeout: 0 })
  let shutdown: Promise<void> | undefined

  const login = openLogin(options.dataRoot, options.resumeLogin ?? (() => false))
  await bind(server, login, options.port)
  const address = server.address()
  if (!address || typeof address === 'string') throw new BackendError('oa:error.unavailable')
  let sessions: ReturnType<typeof openSessions>
  try {
    sessions = openSessions(login, address.port)
  } catch (error) {
    server.close()
    throw error
  }
  const authority = host + ':' + address.port
  const origin = 'http://' + authority
  const path = '/oa:wire/' + address.port
  const launch: Parameters<typeof pluginService>[3] = async request => launchPlugin(request, await options.programs?.())
  const plugins = options.dataRoot
    ? await pluginService(options.dataRoot, options.official ?? [], access, launch).catch((error) => {
      sessions.close()
      server.close()
      sockets.close()
      throw error
    }) : undefined
  const cookie = 'oa_session_' + address.port + '='

  function local(req: IncomingMessage, requireOrigin: boolean) {
    return !shutdown && req.headersDistinct.host?.length === 1 && req.headers.host === authority
      && (req.headersDistinct.origin ? req.headersDistinct.origin.length === 1 && req.headers.origin === origin : !requireOrigin)
  }

  function session(req: IncomingMessage) {
    const matches = req.headers.cookie?.split(/;\s*/).filter(part => part.startsWith(cookie))
    if (matches?.length !== 1) return
    return sessions.lookup(matches[0]!.slice(cookie.length))
  }

  function issueTicket() {
    for (const [key, expires] of tickets) if (expires <= Date.now()) tickets.delete(key)
    if (tickets.size >= 128) throw new BackendError('oa:error.unavailable')
    const key = token()
    tickets.set(key, Date.now() + 60_000)
    return key
  }

  server.on('request', (req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Content-Security-Policy', "frame-ancestors 'none'; base-uri 'none'; object-src 'none'")
    if (!local(req, req.url === path)) return res.writeHead(403).end()
    // Only the normal top-level application navigation may mint a document capability.
    // Use the existing cookie path so no credential is exposed to other paths on loopback.
    const route = req.url?.split('?', 1)[0]
    const document = req.method === 'GET' && !req.headersDistinct.authorization &&
      req.headers['sec-fetch-dest'] === 'document' && req.headers['sec-fetch-mode'] === 'navigate' &&
      (req.headers['sec-fetch-site'] === 'same-origin' || req.headers['sec-fetch-site'] === 'none') &&
      !req.headers['sec-purpose'] && !req.headers.purpose
    const hostPath = path + '/host'
    if (plugins && options.serve && document && route === '/') {
      res.writeHead(307, { Location: hostPath + req.url!.slice(1) }).end()
      return
    }
    if (plugins && options.serve && route === hostPath) {
      if (!document) return res.writeHead(403).end()
      const current = session(req)
      req.url = '/'
      try {
        options.serve(req, res, current && management.issue(current))
      } catch { res.destroy() }
      return
    }
    const modulePath = path + '/plugins/'
    if (plugins && req.url?.startsWith(modulePath)) {
      const name = req.url.slice(modulePath.length)
      if (req.method !== 'GET' || !session(req) || req.headersDistinct.authorization ||
        req.headers['sec-fetch-site'] !== 'same-origin' || req.headers['sec-fetch-dest'] !== 'script') return res.writeHead(403).end()
      const code = /^[a-f0-9]{64}\.mjs$/.test(name) ? plugins.module(name.slice(0, 64)) : undefined
      if (code === undefined) return res.writeHead(404).end()
      res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
      res.setHeader('Content-Type', 'text/javascript; charset=utf-8')
      return res.writeHead(200).end(code)
    }
    if (route === path + transfer.path) {
      const isUpload = req.method === 'POST' && req.headers.origin === origin
      const isRead = req.method === 'GET' && req.headers['sec-fetch-site'] === 'same-origin'
      if ((!isUpload && !isRead) || !session(req) || req.headersDistinct.authorization) return res.writeHead(403).end()
      void files.serve(req, res, new URL(req.url!, origin).searchParams)
      return
    }
    if (req.url === path) {
      if (req.method !== 'POST' || req.headers['transfer-encoding']
        || Number(req.headers['content-length'] ?? 0) !== 0) return res.writeHead(403).end()
      // An older document must be able to identify the build and acknowledge saves without parsing a new catalog.
      const admitted = () => {
        if (options.build) res.setHeader('X-OpenAtelier-Build', options.build)
        if (plugins && access.kind(lifecycleApis.update.id) && access.kind(lifecycleApis.saved.id)) {
          res.setHeader('X-OpenAtelier-Update', lifecycleApis.update.id)
        }
        return res.writeHead(204).end()
      }
      if (!req.headersDistinct.authorization) return session(req) ? admitted() : res.writeHead(401).end()
      const key = req.headers.authorization?.match(/^Bearer ([\w-]{43})$/)?.[1]
      if (!key || req.headersDistinct.authorization.length !== 1
        || (tickets.get(key) ?? 0) <= Date.now() || !tickets.delete(key)) return res.writeHead(401).end()
      try {
        const value = token()
        sessions.issue(value)
        res.setHeader('Set-Cookie', cookie + value + '; HttpOnly; SameSite=Strict; Path=' + path)
        return admitted()
      } catch (error) {
        return res.writeHead(503).end()
      }
    }
    if (req.headersDistinct.authorization || req.url?.startsWith('/oa:')
      || !options.serve || (req.method !== 'GET' && req.method !== 'HEAD')) return res.writeHead(404).end()
    try {
      Promise.resolve(options.serve(req, res)).catch(() => res.destroy())
    } catch (error) {
      res.destroy()
    }
  })

  server.on('upgrade', (req, socket, head) => {
    const current = session(req)
    const controls = plugins && req.url === path + '/management'
    if (!local(req, true) || !current || (req.url !== path && !controls)
      || req.headersDistinct['sec-websocket-protocol'] || req.headersDistinct.authorization) {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n')
      return
    }
    sockets.handleUpgrade(req, socket, head, (ws) => {
      const stop = controls ? management.attach(ws, current, plugins) : servePeer(ws, access, current, plugins)
      peers.add(stop)
      ws.once('close', () => {
        void stop().finally(() => peers.delete(stop))
      })
    })
  })

  async function stop() {
    management.clear()
    tickets.clear()
    sessions.close()
    const closed = new Promise<void>(resolve => server.close(() => resolve()))
    server.closeAllConnections()
    sockets.close()
    await Promise.all([closed, ...Array.from(peers, close => close())])
    await plugins?.close()
  }

  return {
    origin,
    issueLaunchUrl() {
      if (shutdown) throw new BackendError('oa:error.offline')
      return origin + '/#oa:access=' + issueTicket()
    },
    close: () => shutdown ??= stop(),
  }
}
