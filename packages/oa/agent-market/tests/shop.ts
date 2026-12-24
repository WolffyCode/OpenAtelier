/** Sources made up for the tests: repositories and a registry of MCP servers, served from this computer. */
import { execFileSync, spawn } from 'node:child_process'
import { appendFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { onTestFinished } from 'vitest'

/** What a test may take that starts Git many times, on a busy computer. */
export const GIT_MS = 30_000

/** @returns a folder that goes when the test ends. */
export function scratchFolder(): string {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), 'oa-agent-market-')))
  onTestFinished(() => { rmSync(folder, { recursive: true, force: true }) })
  return folder
}

/** Files by path; one with `link` is a link. */
export type Files = Readonly<Record<string, string | { readonly link: string } | object>>

const identity = {
  GIT_AUTHOR_NAME: 'a', GIT_AUTHOR_EMAIL: 'a@example.invalid', GIT_COMMITTER_NAME: 'a', GIT_COMMITTER_EMAIL: 'a@example.invalid',
  GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1',
}

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, ...identity }, stdio: ['ignore', 'pipe', 'ignore'] }).trim()
}

/** A server of repositories and MCP servers. */
export interface Shop {
  readonly url: string
  readonly requests: string[]
  /** Put a repository in place of the one of that name. @returns its commit. */
  repository(name: string, files: Files): string
  /** What the registry lists, in pages of `pageSize`. */
  servers: object[]
  pageSize: number
  /** Nobody is answered while it is down. */
  isDown: boolean
}

/** Hand a request to Git's own server. */
function serveRepository(root: string, request: IncomingMessage, response: ServerResponse): void {
  const { pathname, search } = new URL(request.url ?? '', 'http://shop')
  const child = spawn('git', ['http-backend'], { env: {
    ...process.env, ...identity, GIT_PROJECT_ROOT: root, GIT_HTTP_EXPORT_ALL: '1', PATH_INFO: pathname, QUERY_STRING: search.slice(1),
    REQUEST_METHOD: request.method, CONTENT_TYPE: request.headers['content-type'] ?? '', HTTP_CONTENT_ENCODING: request.headers['content-encoding'] ?? '',
    GIT_PROTOCOL: String(request.headers['git-protocol'] ?? ''),
  } })
  request.pipe(child.stdin)
  child.stdin.on('error', () => undefined)
  const parts: Buffer[] = []
  child.stdout.on('data', (part: Buffer) => { parts.push(part) })
  child.on('close', () => {
    const answer = Buffer.concat(parts)
    const end = answer.indexOf('\r\n\r\n')
    const lines = answer.subarray(0, end).toString('latin1').split('\r\n').map(line => line.split(/:\s*/u, 2) as [string, string])
    const { Status: status = '200', ...others } = Object.fromEntries(lines)
    response.writeHead(Number.parseInt(status, 10), others).end(answer.subarray(end + 4))
  })
}

/** @returns the server, which stops when the test ends. */
export async function openShop(): Promise<Shop> {
  const root = scratchFolder()
  const requests: string[] = []
  const server = createServer((request, response) => {
    const { pathname, searchParams } = new URL(request.url ?? '', 'http://shop')
    requests.push(`${request.method ?? ''} ${request.url ?? ''}`)
    if (shop.isDown) {
      response.destroy()
      return
    }
    const json = (value: unknown): void => { response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(value)) }
    const one = /\/v0\.1\/servers\/([^/]+)\/versions\/([^/]+)$/u.exec(pathname)
    const nameOf = (entry: object): string => (entry as { server: { name: string } }).server.name
    if (one !== null) {
      const found = shop.servers.find(entry => nameOf(entry) === decodeURIComponent(one[1] ?? ''))
      if (found === undefined) response.writeHead(404).end()
      else json(found)
    } else if (pathname === '/registry/v0.1/servers') {
      const matching = shop.servers.filter(entry => nameOf(entry).includes(searchParams.get('search') ?? ''))
      const from = Number(searchParams.get('cursor') ?? 0)
      const end = from + shop.pageSize
      json({ servers: matching.slice(from, end), metadata: end < matching.length ? { nextCursor: String(end) } : {} })
    } else if (pathname.startsWith('/git/')) {
      request.url = (request.url ?? '').slice('/git'.length)
      serveRepository(root, request, response)
    } else response.writeHead(404).end()
  })
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  onTestFinished(() => { server.closeAllConnections(); server.close() })
  const shop: Shop = {
    url: `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`, requests, servers: [], pageSize: 100, isDown: false,
    repository(name, files) {
      const work = join(root, name)
      rmSync(work, { recursive: true, force: true })
      mkdirSync(work)
      git(work, 'init', '--quiet', '--initial-branch=main')
      appendFileSync(join(work, '.git', 'config'), '[uploadpack]\n\tallowFilter = true\n\tallowAnySHA1InWant = true\n')
      for (const [path, content] of Object.entries(files)) {
        const target = join(work, path)
        mkdirSync(dirname(target), { recursive: true })
        if (typeof content === 'object' && 'link' in content) symlinkSync(content.link, target)
        else writeFileSync(target, typeof content === 'string' ? content : JSON.stringify(content), { mode: path.endsWith('.sh') ? 0o755 : 0o644 })
      }
      git(work, 'add', '--all', '--force')
      git(work, 'commit', '--quiet', '--message=x')
      return git(work, 'rev-parse', 'HEAD')
    },
  }
  return shop
}

/** @param name - the skill. @param more - fields at its head. @returns its SKILL.md. */
export function skillText(name: string, more = ''): string {
  return `---\nname: ${name}\ndescription: Does ${name}\n${more}---\nDo it.\n`
}

/** @param name - its name. @param server - what differs from one run with npx. @returns an entry of a registry. */
export function registryEntry(name: string, server: object = {}, status = 'active'): object {
  return {
    server: {
      name, description: `About ${name}`, title: name.split('/').at(-1), version: '1.0.0',
      packages: [{ registryType: 'npm', identifier: `@x/${name.split('/').at(-1) ?? ''}`, version: '1.0.0', transport: { type: 'stdio' } }], ...server,
    },
    _meta: { 'io.modelcontextprotocol.registry/official': { status } },
  }
}
