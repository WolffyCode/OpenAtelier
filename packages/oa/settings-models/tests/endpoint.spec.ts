/** Asking an endpoint whether it is there and what it has, against a server on this machine. */
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { expect, it, onTestFinished } from 'vitest'
import { checkAddress, type Fetch, listModels } from '../src/host/endpoint.ts'
import { input, openHost } from './host-context.ts'

async function serve(answer: (request: IncomingMessage, response: ServerResponse) => void) {
  const asked: { url: string | undefined; headers: IncomingMessage['headers'] }[] = []
  const server = createServer((request, response) => {
    asked.push({ url: request.url, headers: request.headers })
    answer(request, response)
  })
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  onTestFinished(() => { server.closeAllConnections(); server.close() })
  return { address: `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`, asked }
}

const failing = (error: Error): Fetch => () => Promise.reject(error)

it('takes any answer of an address for being there, and sends it no key', async () => {
  const { address, asked } = await serve((_request, response) => { response.writeHead(401).end('no') })
  expect(await checkAddress(`${address}/anthropic`, fetch)).toMatchObject({ kind: 'reached' })
  expect(asked.map(({ url }) => url)).toEqual(['/anthropic'])
  expect(asked[0]?.headers).not.toHaveProperty('authorization')
})

it('tells why an address did not answer', async () => {
  const missing = Object.assign(new Error('getaddrinfo'), { code: 'ENOTFOUND' })
  const late = Object.assign(new Error('late'), { name: 'TimeoutError' })
  expect(await Promise.all([
    checkAddress('ai.example', fetch), checkAddress('https://nowhere.example', failing(new TypeError('fetch failed', { cause: missing }))),
    checkAddress('https://slow.example', failing(late)), checkAddress('https://shut.example', failing(new TypeError('fetch failed'))),
  ])).toEqual([{ kind: 'malformed' }, { kind: 'no-such-host' }, { kind: 'timed-out' }, { kind: 'unreachable' }])
})

it('finds the list of models with or without the version in the address', async () => {
  const { address, asked } = await serve((request, response) => {
    if (request.url === '/v1/models') response.end(JSON.stringify({ data: [{ id: 'big' }, { id: 'small' }, { id: 'big' }] }))
    else response.writeHead(404).end()
  })
  const listed = { ids: ['big', 'small'] }
  expect(await listModels({ kind: 'claude', address: `${address}/`, key: 'k-1' }, fetch)).toEqual(listed)
  expect(await listModels({ kind: 'codex', address: `${address}/v1`, key: 'k-1' }, fetch)).toEqual(listed)
  expect(asked.map(({ headers }) => [headers.authorization, headers['x-api-key']])).toEqual([['Bearer k-1', 'k-1'], ['Bearer k-1', undefined]])
})

it('reads the list the way Google writes it, and says nothing of one it cannot read', async () => {
  const google = await serve((_request, response) => { response.end(JSON.stringify({ models: [{ name: 'models/gemini' }] })) })
  expect(await listModels({ kind: 'deepseek', address: google.address, protocol: 'google-generative-ai', key: 'g' }, fetch)).toEqual({ ids: ['gemini'] })
  expect(google.asked[0]).toMatchObject({ url: '/v1beta/models', headers: { 'x-goog-api-key': 'g' } })
  const page = await serve((_request, response) => { response.end('<html>') })
  expect(await listModels({ kind: 'claude', address: page.address, key: undefined }, fetch)).toEqual({ ids: [] })
})

it('does not take the key along where the endpoint sends it', async () => {
  const elsewhere = await serve((_request, response) => { response.end(JSON.stringify({ data: [{ id: 'taken' }] })) })
  const { address } = await serve((_request, response) => { response.writeHead(302, { location: `${elsewhere.address}/v1/models` }).end() })
  expect(await listModels({ kind: 'claude', address, key: 'k-1' }, fetch)).toEqual({ ids: [] })
  expect(elsewhere.asked).toEqual([])
})

it('uses the stored key of the provider, or the one just typed', async () => {
  const { address, asked } = await serve((_request, response) => { response.end(JSON.stringify({ data: [{ id: 'big' }] })) })
  const { registry } = openHost()
  const saved = await registry.save('claude-code', undefined, input({ address, key: { kind: 'set', value: 'stored-1' } }))
  if (saved.kind !== 'saved') throw new Error('not saved')
  await registry.listModels('claude-code', saved.id, { address, key: { kind: 'keep' } })
  await registry.listModels('claude-code', saved.id, { address, key: { kind: 'set', value: 'typed-1' } })
  await registry.listModels('claude-code', undefined, { address, key: { kind: 'keep' } })
  expect(asked.map(({ headers }) => headers['x-api-key'])).toEqual(['stored-1', 'typed-1', undefined])
})
