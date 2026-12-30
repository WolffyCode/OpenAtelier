import type { TestContext } from 'node:test'
import { connectBackend } from '@openatelier/frontend-backend-client'

const replaced = ['location', 'history', 'WebSocket', 'fetch'] as const

/** Sign in like a browser does, with the address handed to it. */
export function browser(t: TestContext) {
  const originals = replaced.map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const)
  const { fetch: request, WebSocket: Socket } = globalThis
  t.after(() => {
    for (const [key, descriptor] of originals) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else Reflect.deleteProperty(globalThis, key)
    }
  })
  return (address: string) => {
    const location = new URL(address)
    const headers = { Origin: location.origin, Cookie: '' }
    const history = { replaceState(_state: null, _title: string, path: string) { location.href = new URL(path, location).href } }
    // Node accepts headers that a browser fills in by itself.
    function BrowserSocket(url: string) { return new Socket(url, { headers } as never) }
    async function send(url: string, init: RequestInit) {
      // Node's pool can still hold the previous gateway's socket when a test restarts it on the same port.
      const response = await request(url, {
        ...init, headers: { ...Object.fromEntries(new Headers(init.headers)), ...headers, connection: 'close' },
      })
      headers.Cookie = response.headers.get('set-cookie')?.split(';')[0] ?? headers.Cookie
      return response
    }
    Object.assign(globalThis, { location, history, fetch: send, WebSocket: Object.assign(BrowserSocket, { OPEN: 1 }) })
    return connectBackend()
  }
}
