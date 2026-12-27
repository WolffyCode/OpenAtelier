/** The whole way between a window and the backend: the real gateway, HTTP and WebSocket. Only the paseo service is played. */
import { once } from 'node:events'
import { Context } from '@deepseek-ai/cordis'
import RemoteAccessService from '@deepseek-ai/dsh-api-remote-access'
import TypertGatewayService from '@deepseek-ai/dsh-api-gateway'
import { apply as applyConnection, inject as connectionInject } from '@deepseek-ai/dsh-client-connection'
import WebServer from '@deepseek-ai/dsh-host-webserver'
import TypertRegistry from '@deepseek-ai/dsh-typert-registry'
import type { DaemonClient } from '@getpaseo/client/internal/daemon-client'
import type { HostId } from '@openatelier/backend-contract'
import type { WireItem } from '@openatelier/backend-contract/types'
import { expect, it, onTestFinished } from 'vitest'
import WebSocket from 'ws'
import { browserCookie, provideBrowserCredentials } from '../../../api/gateway/tests/browser-credentials.ts'
import { createHooks } from '../src/hooks/index.ts'
import { createAdapters } from '../src/passthrough/adapters.ts'
import { BackendWire } from '../src/remote.ts'
import { OaBackend } from '../src/service.ts'
import { Windows } from '../src/windows.ts'

const hostId = 'here' as HostId
const backlogLimit = 10_000

interface Observer {
  snapshot(value: unknown): void
  update(value: unknown): void
}

/** A backend behind a web server, with `client` in place of Paseo's. */
async function served(client: object) {
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  await ctx.plugin(WebServer, { host: '127.0.0.1', port: 0 })
  provideBrowserCredentials(ctx)
  await ctx.plugin(TypertRegistry)
  await ctx.plugin(RemoteAccessService)
  await ctx.plugin(TypertGatewayService, {})
  await ctx.plugin({ inject: [...connectionInject], apply: applyConnection })
  await ctx.plugin({ apply(own: Context) {
    const ended = new AbortController().signal
    const backend = new OaBackend(own, {
      hostId, backlogLimit, windows: new Windows(), hooks: createHooks({ eachMs: 20, togetherMs: 30 }), tellFailed: () => {},
      kernel: {
        connect: () => Promise.resolve({ client: client as DaemonClient, ended }), restart: () => Promise.resolve(), async* observe() {},
      },
      adapters: createAdapters(() => Promise.resolve(false)),
    })
    new BackendWire(own, backend)
  } })
  return { address: `127.0.0.1:${String(ctx.webServer.port)}`, cookie: await browserCookie(ctx) }
}

it('brings a conversation of some megabytes over whole', async () => {
  const text = 'The harbour is quiet tonight, and 港口很安静。'.repeat(20)
  const entries = Array.from({ length: 8_000 }, (_, seq) => ({ seq, item: { type: 'assistant_message', text } }))
  const { address, cookie } = await served({ fetchAgentTimeline: () => Promise.resolve({ agentId: 'a', entries }) })
  const args = { hostId, name: 'timeline.fetch', args: [{ value: 'a' }], skippedHooks: [] }
  const response = await fetch(`http://${address}/api/oaBackendWire/call`, {
    method: 'POST', headers: { cookie, 'content-type': 'application/json' },
    body: JSON.stringify({ type: 'client-request', rpcId: 'one', method: 'oaBackendWire/call', payload: { args } }),
  })
  expect(await response.json()).toMatchObject({ result: { ok: true, value: { ok: true, value: { agentId: 'a', entries } } } })
})

it('brings a burst over in order, and tells a window that fell too far behind', async () => {
  const opened = Promise.withResolvers<Observer>()
  const subscribe = (observer: Observer) => { opened.resolve(observer) }
  const { address, cookie } = await served({ observeTimeline: () => ({ subscribe, release: () => Promise.resolve() }) })
  const socket = new WebSocket(`ws://${address}/api/remote.mux`, { headers: { cookie } })
  onTestFinished(() => { socket.terminate() })
  await once(socket, 'open')
  const found: WireItem[] = []
  const heard = { count: Infinity, reached: () => {} }
  socket.on('message', (data: Buffer) => {
    const frame = JSON.parse(data.toString('utf8')) as { type: string; value: WireItem }
    if (frame.type === 'item') found.push(frame.value)
    if (found.length === heard.count) heard.reached()
  })
  const until = (count: number) => new Promise<void>((resolve) => { Object.assign(heard, { count, reached: resolve }) })
  const args = { hostId, name: 'timeline.watch', args: [{ value: 'a' }] }
  socket.send(JSON.stringify({ type: 'open', streamId: 'one', endpoint: 'oaBackendWire/watch', payload: { args } }))
  const observer = await opened.promise

  const burst = Array.from({ length: backlogLimit - 1 }, (_, seq) => ({ seq }))
  const isWhole = until(burst.length)
  for (const change of burst) observer.update(change)
  await isWhole
  expect(found).toEqual(burst.map(value => ({ kind: 'update', value })))

  const isTold = until(burst.length + 1)
  for (let seq = 0; seq < 2 * backlogLimit; seq++) observer.update({ seq })
  await isTold
  expect(found.at(-1)).toMatchObject({ kind: 'failed', failure: { code: 'DAEMON_CONNECTION_LOST' } })
})
