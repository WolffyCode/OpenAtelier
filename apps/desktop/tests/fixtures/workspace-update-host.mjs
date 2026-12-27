/** Private, token-authenticated test controls for tasks in the real Desktop Host process. */
import { createServer } from 'node:http'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'

export const inject = ['workspaceRegistry']
export async function apply(ctx) {
  const root = process.env.DSH_WORKSPACE_UPDATE_ROOT
  const token = process.env.DSH_WORKSPACE_UPDATE_TOKEN
  if (!root || !token) throw new Error('Private workspace qualification configuration is missing')
  let active = false
  ctx.effect(() => ctx.workspaceRegistry.activities.register({
    inspect: async () => active ? 'active' : 'idle',
    freeze: async () => {},
    thaw() {},
    stop: async () => ({ kind: 'stopped' }),
  }))
  let holdShutdown = false
  const requests = new Set()
  const requestHistory = []
  ctx.on('connection/request', async (request, _response, next) => {
    const entry = { method: request.method, url: request.url, startedAt: Date.now() }
    requests.add(entry)
    requestHistory.push(entry)
    try { await next() } finally { entry.finishedAt = Date.now(); requests.delete(entry) }
  })
  const server = createServer((request, response) => {
    if (request.method !== 'POST' || request.headers['x-qualification-token'] !== token) { response.writeHead(403).end(); return }
    try {
      if (request.url === '/start') active = true
      else if (request.url === '/finish') active = false
      else if (request.url === '/hold-shutdown') holdShutdown = true
      else if (request.url !== '/status') throw new Error('Unknown qualification operation')
      response.setHeader('Content-Type', 'application/json')
      response.end(JSON.stringify({ active, holdShutdown, requests: [...requests], requestHistory }))
    } catch (error) {
      response.writeHead(500).end(String(error))
    }
  })
  ctx.effect(() => async () => {
    server.closeAllConnections()
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
    if (holdShutdown) await new Promise(() => {})
  })
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve) })
  await writeFile(join(root, 'host-control.json'), JSON.stringify({ url: `http://127.0.0.1:${server.address().port}` }))
}
