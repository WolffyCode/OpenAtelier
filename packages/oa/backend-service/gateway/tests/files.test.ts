/** Real HTTP and sockets. Only the browser's own headers and the backend core are supplied here. */
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { request } from 'node:http'
import { test } from 'node:test'
import { methods, transfer, type FileUploadInput } from '@openatelier/contracts-backend'
import type { Files } from '../src/index.ts'
import { endpoint, setup } from './fixture.ts'

const png = Uint8Array.from({ length: 256 * 40 }, (_, i) => i)
const stored = {
  type: 'uploaded_file', id: 'upload_1', fileName: '图 1 & 2.png', mimeType: 'image/png', size: png.length, path: '/up/图 1.png',
} as const
const info = {
  mime: 'image/png', size: png.length, path: '/up/图 1.png', kind: 'image', modifiedAt: '2026-01-01T00:00:00Z', revision: 'r1', later: null,
} as const

function core(overrides: Partial<Files> = {}) {
  const uploads: FileUploadInput[] = []
  const reads: string[][] = []
  const drafts: string[][] = []
  const owners: AbortSignal[] = []
  const files: Files = {
    async upload(input) { uploads.push(input); return { requestId: 'q', file: stored, error: null } },
    async read(...args) { reads.push(args); return { bytes: png, ...info } },
    async readDraft(...args) { drafts.push(args); return { bytes: png, ...info } },
    ...overrides,
  }
  return { uploads, reads, drafts, owners, open(owner: AbortSignal) { owners.push(owner); return files } }
}
type Core = ReturnType<typeof core>
const start = (t: Parameters<typeof setup>[0], { open }: Core) => setup(t, undefined, undefined, undefined, open)

test('bytes, names and every native field survive both ways, for the window that asked', async (t) => {
  const backend = core()
  const page = await start(t, backend)
  const a = await page.connect()
  const b = await page.connect()
  for (const [bytes, name, type, sent] of [
    [png, '图 1 & 2.png', 'image/png', 'image/png'], [new Uint8Array(), 'empty?.txt', 'text/plain', 'text/plain'],
    [png, 'a.b.ts', '', 'application/octet-stream'], [png, 'Makefile', '', 'application/octet-stream'], [png, 'PHOTO.HEIC', '', 'image/heic'],
  ] as const) {
    const answer = await a.files.upload(new File([bytes], name, { type }))
    assert.deepEqual(answer, { requestId: 'q', file: stored, error: null })
    const { bytes: received, ...rest } = backend.uploads.at(-1)!
    assert.deepEqual(rest, { fileName: name, mimeType: sent })
    assert.deepEqual(new Uint8Array(received as Uint8Array), new Uint8Array(bytes))
  }
  const file = await b.files.read('agent', '/up/图 1.png')
  assert.deepEqual(file, { bytes: png, ...info })
  assert.deepEqual(backend.reads, [['agent', '/up/图 1.png']])
  assert.deepEqual(await b.files.readDraft('页签', 'upload_1'), { bytes: png, ...info })
  assert.deepEqual([backend.drafts, backend.reads.length], [[['页签', 'upload_1']], 1])
  assert.equal(backend.owners[0], backend.owners[1])
  assert.notEqual(backend.owners[0], backend.owners.at(-1))
  a.close()
  b.close()
})

test("Paseo's refusals keep their fields, and an error in its answer is not thrown", async (t) => {
  const native = Object.assign(new Error('没有这个文件'), { name: 'DaemonRpcError', code: 'ENOENT', serverId: 'srv' })
  const refused = { requestId: 'q', file: null, error: 'disk full' }
  const page = await start(t, core({ async upload() { return refused }, async read() { throw native } }))
  const { files } = await page.connect()
  assert.deepEqual(await files.upload(new File(['x'], 'x')), refused)
  await assert.rejects(files.read('agent', 'b'), { name: native.name, message: native.message, code: 'ENOENT', serverId: 'srv' })
})

/** @returns The status of one raw request. */
function raw(url: string, headers: Record<string, string>, method = 'GET', body?: string) {
  const answer = Promise.withResolvers<number>()
  const req = request(url, { method, headers }, (res) => {
    res.resume()
    answer.resolve(res.statusCode!)
  })
  req.on('error', answer.reject)
  req.end(body)
  return answer.promise
}

test('a ticket is good for one transfer of a connected window with the login and the origin of the page', async (t) => {
  const backend = core()
  const page = await start(t, backend)
  const connection = await page.connect()
  const url = endpoint(page.gateway) + transfer.path + '?agent=a&path=b'
  const ticket = async () => (await connection.backend[methods.grantFile]()).ticket
  const reading = { cookie: page.cookie(), 'sec-fetch-site': 'same-origin' }
  const good = async () => ({ ...reading, [transfer.ticketHeader]: await ticket() })
  const used = await good()
  assert.equal(await raw(url, used), 200)
  assert.equal(await raw(url, used), 403)
  assert.equal(await raw(url, reading), 403)
  assert.equal(await raw(url, { ...reading, [transfer.ticketHeader]: 'x'.repeat(43) }), 403)
  const { cookie: _, ...anonymous } = await good()
  assert.equal(await raw(url, anonymous), 403)
  for (const site of ['cross-site', 'same-site', 'none']) assert.equal(await raw(url, { ...await good(), 'sec-fetch-site': site }), 403)
  for (const origin of ['http://127.0.0.1:1', 'null']) assert.equal(await raw(url, { ...await good(), origin }, 'POST', 'x'), 403)
  assert.equal(await raw(url, await good(), 'DELETE'), 403)
  for (const query of ['', '?tab=a', '?attachment=b', '?tab=a&path=b', '?agent=a&attachment=b']) {
    assert.equal(await raw(endpoint(page.gateway) + transfer.path + query, await good()), 400)
  }
  const last = await good()
  connection.close()
  await t.waitFor(() => assert.ok(backend.owners[0]!.aborted))
  assert.equal(await raw(url, last), 403)
  assert.equal(backend.reads.length, 1)
  assert.equal(backend.uploads.length, 0)
})

test('a file that arrives in many pieces is put together byte for byte', async (t) => {
  const backend = core()
  const { files } = await (await start(t, backend)).connect()
  const bytes = randomBytes(1024 * 1024)
  await files.upload(new File([bytes], 'random'))
  assert.ok(bytes.equals(backend.uploads[0]!.bytes as Uint8Array))
})

test('a file over the limit is refused before its body, and exactly the limit goes through', async (t) => {
  const backend = core()
  const page = await start(t, backend)
  const { files, backend: calls } = await page.connect()
  await assert.rejects(files.upload(new File([new Uint8Array(transfer.maxBytes + 1)], 'big')), { code: 'oa:error.overflow' })
  const { ticket } = await calls[methods.grantFile]()
  const refused = Promise.withResolvers<number>()
  const req = request(endpoint(page.gateway) + transfer.path + '?name=big&type=a/b', { method: 'POST', headers: {
    cookie: page.cookie(), origin: page.gateway.origin, [transfer.ticketHeader]: ticket, 'content-length': transfer.maxBytes + 1,
  } }, (res) => {
    refused.resolve(res.statusCode!)
    req.destroy()
  })
  req.on('error', refused.reject)
  req.flushHeaders()
  assert.equal(await refused.promise, 413)
  assert.equal(backend.uploads.length, 0)
  await files.upload(new File([new Uint8Array(transfer.maxBytes)], 'limit'))
  assert.equal((backend.uploads[0]!.bytes as Uint8Array).byteLength, transfer.maxBytes)
})

test('an upload cut off by the user or by its window never reaches Paseo; other calls go on', async (t) => {
  const backend = core()
  const page = await start(t, backend)
  for (const end of ['request', 'window'] as const) {
    const connection = await page.connect()
    const { ticket } = await connection.backend[methods.grantFile]()
    const closed = Promise.withResolvers<void>()
    const req = request(endpoint(page.gateway) + transfer.path + '?name=a&type=a/b', { method: 'POST', headers: {
      cookie: page.cookie(), origin: page.gateway.origin, [transfer.ticketHeader]: ticket, 'content-length': 1000,
    } })
    req.on('error', () => closed.resolve())
    req.on('close', () => closed.resolve())
    await new Promise(resolve => req.write('half', resolve))
    assert.deepEqual(await connection.backend[methods.bootstrap](), page.summary)
    if (end === 'request') req.destroy()
    else connection.close()
    await closed.promise
  }
  const { files } = await page.connect()
  const cancelled = new AbortController()
  cancelled.abort(new Error('不传了'))
  await assert.rejects(files.upload(new File(['x'], 'x'), cancelled.signal), { message: '不传了' })
  assert.equal(backend.uploads.length, 0)
})

test('a window that goes while Paseo works leaves an unknown outcome', async (t) => {
  const started = Promise.withResolvers<void>()
  const page = await start(t, core({ upload() { started.resolve(); return new Promise(() => {}) } }))
  const connection = await page.connect()
  const pending = connection.files.upload(new File(['x'], 'x'))
  void pending.catch(() => {})
  await started.promise
  connection.close()
  await assert.rejects(pending, { code: 'oa:error.disconnected', outcome: 'unknown' })
})

test('a ticket expires after a minute', async (t) => {
  const backend = core()
  const page = await start(t, backend)
  const connection = await page.connect()
  const url = endpoint(page.gateway) + transfer.path + '?agent=a&path=b'
  const now = Date.now()
  const clock = t.mock.method(Date, 'now', () => now)
  const headers = async () => ({
    cookie: page.cookie(), 'sec-fetch-site': 'same-origin', [transfer.ticketHeader]: (await connection.backend[methods.grantFile]()).ticket,
  })
  const [early, late] = [await headers(), await headers()]
  clock.mock.mockImplementation(() => now + 59_000)
  assert.equal(await raw(url, early), 200)
  clock.mock.mockImplementation(() => now + 60_000)
  assert.equal(await raw(url, late), 403)
})
