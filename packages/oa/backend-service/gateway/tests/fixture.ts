/** Isolated backend and browser transport fixtures. */
import assert from 'node:assert/strict'
import type { TestContext } from 'node:test'
import { WebSocket } from 'ws'
import {
  capabilities, methods, type CapabilityTable, type BackendHandlers, type Bootstrap, type TimelineItem, type TimelineWatch,
} from '@openatelier/contracts-backend'
import { snapshot } from './snapshot.ts'
export { snapshot } from './snapshot.ts'
import { connectBackend } from '@openatelier/frontend-backend-client'
import { startGateway, type Files, type Gateway } from '../src/index.ts'

export const a = '19a74bcd-dc05-425d-a5cd-c68a67ff4aa1'
export const b = '28be9050-6553-4747-a8a9-5f49dbdcb1e4'
export const text = '  dsh:demo 和 oa:demo\n'
export const page = { limit: 40, projection: 'projected', wholeTurns: true, direction: 'tail' } as const

export function first(agentId: string): TimelineItem {
  return { kind: 'snapshot', value: { requestId: 'ready', subscriptionId: 'native', agentIds: [agentId] } }
}

export function update(agentId: string): TimelineItem {
  return {
    kind: 'update',
    value: {
      type: 'agent_stream',
      payload: {
        agentId, subscriptionId: 'native', timestamp: '2026-01-01T00:00:00Z',
        event: { type: 'turn_failed', provider: 'codex', turnId: 'turn', error: text },
      },
    },
  }
}

export function observation(items: TimelineItem[]) {
  const released = Promise.withResolvers<void>()
  let count = 0
  const watch: TimelineWatch = {
    async *[Symbol.asyncIterator]() {
      yield* items
      await released.promise
    },
    async release() {
      count++
      released.resolve()
    },
  }
  return { watch, released: released.promise, count: () => count }
}

type TestBackend = { -readonly [K in keyof BackendHandlers]: BackendHandlers[K] }

export function fake() {
  const summary: Bootstrap = {
    instanceId: 'one', status: 'oa:ready', workspace: { id: 'work', cwd: '/example' },
  }
  const calls: unknown[][] = []
  const watches: ReturnType<typeof observation>[] = []
  const history = {
    requestId: 'history', entries: [{ agent: snapshot(a), project: null }],
    pageInfo: { nextCursor: null, prevCursor: null, hasMore: false },
  }
  const defaults = Object.fromEntries(Object.keys(capabilities).map(id =>
    [id, () => { throw new Error(`Unexpected backend call: ${id}`) }] as const,
  )) as Record<keyof BackendHandlers, () => never>
  const backend: TestBackend = {
    ...defaults,
    [methods.bootstrap]: async () => summary,
    [methods.history]: async () => history,
    [methods.list]: async () => ({ ...history, requestId: 'list' }),
    [methods.providers]: async () => ({ requestId: 'providers', generatedAt: '2026-01-01T00:00:00Z',
      entries: [{ provider: 'codex', enabled: true, status: 'ready' }] }),
    [methods.create]: async (input) => {
      calls.push([methods.create, input])
      return snapshot(input.agentId ?? a)
    },
    [methods.get]: async input => ({ agent: snapshot(typeof input === 'string' ? input : input.agentId), project: null }),
    [methods.send]: async (agentId, body, options) => {
      calls.push([methods.send, agentId, body, options])
      return { deliveryStatus: 'queued', ...options }
    },
    [methods.cancel]: async (agentId) => {
      calls.push([methods.cancel, agentId])
    },
    [methods.respond]: async (agentId, requestId, resolution) => {
      calls.push([methods.respond, agentId, requestId, resolution])
      return { agentId, requestId, resolution }
    },
    [methods.fetch]: async (agentId, options) => ({
      requestId: 'page', agentId, agent: snapshot(agentId), direction: options?.direction ?? 'tail', projection: options?.projection ?? 'projected',
      epoch: 'epoch', reset: false, staleCursor: false, gap: false, window: { minSeq: 0, maxSeq: 0, nextSeq: 1 },
      startCursor: null, endCursor: null, hasOlder: false, hasNewer: false, entries: [], error: null,
    }),
    [methods.watch]: ([agentId = a], options) => {
      calls.push([methods.watch, agentId, options])
      const source = observation([first(agentId), update(agentId)])
      watches.push(source)
      return source.watch
    },
  }
  return { summary, calls, watches, backend, history }
}

export function noFiles(): Files {
  const unexpected = () => { throw new Error('Unexpected file transfer') }
  return { upload: unexpected, read: unexpected, readDraft: unexpected }
}

export function noGrant(): never {
  throw new Error('Unexpected file transfer')
}

export function endpoint(gateway: Gateway) {
  return gateway.origin + '/oa:wire/' + new URL(gateway.origin).port
}

const http = globalThis.fetch

/** Let the actual client use loopback HTTP and ws with browser-managed headers in Node. */
export async function setup(t: TestContext, dataRoot?: string, capabilities?: Parameters<typeof startGateway>[0]['capabilities'],
  official?: Parameters<typeof startGateway>[0]['official'], files: (owner: AbortSignal) => Files = noFiles) {
  const fixture = fake()
  const gateway = await startGateway({ backend: () => fixture.backend, files, dataRoot, capabilities, official })
  t.after(() => gateway.close())
  let cookie = ''
  const sockets: WebSocket[] = []
  const origin = gateway.origin
  class BrowserSocket extends WebSocket {
    constructor(url: string) {
      super(url, { origin, headers: { cookie } })
      sockets.push(this)
    }
  }
  const post: typeof fetch = async (input, init) => {
    assert.equal(new URL(input as string, origin).pathname.startsWith(new URL(endpoint(gateway)).pathname), true)
    const headers = new Headers(init?.headers)
    if (init?.method === 'POST') headers.set('Origin', origin)
    else headers.set('Sec-Fetch-Site', 'same-origin')
    headers.set('Cookie', cookie)
    const res = await http(new URL(input as string, origin), { ...init, headers })
    const value = res.headers.get('Set-Cookie')
    if (value) cookie = value.split(';')[0]!
    return res
  }
  async function connect(url = gateway.issueLaunchUrl(), table?: CapabilityTable) {
    const location = new URL(url)
    const history = { replaceState: (_state: null, _title: string, path: string) => {
      location.href = new URL(path, location).href
    } }
    Object.assign(globalThis, { location, history, WebSocket: BrowserSocket, fetch: post })
    const result = await connectBackend(table)
    assert.equal(location.hash, '')
    return result
  }
  const saved = ['location', 'history', 'WebSocket', 'fetch'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const)
  t.after(() => {
    for (const [key, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else Reflect.deleteProperty(globalThis, key)
    }
  })
  return { ...fixture, gateway, connect, sockets, cookie: () => cookie }
}
