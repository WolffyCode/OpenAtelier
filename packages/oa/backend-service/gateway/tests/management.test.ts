import assert from 'node:assert/strict'
import { once } from 'node:events'
import { request } from 'node:http'
import { chmodSync, mkdirSync, readFileSync, renameSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { WebSocket } from 'ws'
import { managementWire as wire, type ManagementFrame } from '@openatelier/contracts-backend'
import { apiIds, type PluginManifest } from '@openatelier/contracts-plugin'
import { startGateway } from '../src/index.ts'
import { endpoint, fake, noFiles } from './fixture.ts'

const navigation = { 'Sec-Fetch-Dest': 'document', 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Site': 'same-origin' }

async function setupSettings(t: TestContext, brokenRegistry = false) {
  const root = realpathSync(mkdtempSync('/tmp/oa-settings-'))
  const source = join(root, 'plugins', 'demo')
  mkdirSync(source, { recursive: true, mode: 0o700 })
  const descriptor = join(source, 'manifest.json')
  const demo: PluginManifest = { id: 'oa:user.demo', name: 'demo', version: '1', permissions: [], contributes: [], apis: [] }
  const chat = { ...demo, id: 'oa:chat' }
  function stage(version: string) {
    writeFileSync(descriptor, JSON.stringify({ ...demo, version }), { mode: 0o600 })
  }
  stage('1')
  const registry = join(root, 'oa-plugins-v1.json')
  if (brokenRegistry) writeFileSync(registry, '{invalid', { mode: 0o600 })
  const { backend } = fake()
  const gateway = await startGateway({
    backend: () => backend, dataRoot: root, files: noFiles, official: [chat],
    serve(_req, res, grant) { res.end(grant ?? '') },
  })
  const origin = gateway.origin
  const base = endpoint(gateway)
  t.after(async () => {
    await gateway.close()
    rmSync(root, { force: true, recursive: true })
  })
  async function login() {
    const key = new URL(gateway.issueLaunchUrl()).hash.slice('#oa:access='.length)
    const response = await fetch(base, { method: 'POST', headers: { Origin: origin, Authorization: 'Bearer ' + key } })
    assert.equal(response.status, 204)
    return response.headers.get('set-cookie')!.split(';')[0]!
  }
  function document(cookie: string, headers: Record<string, string> = navigation, url = base + '/host') {
    return new Promise<{ status?: number; token: string }>((resolve, reject) => {
      const req = request(url, { headers: { ...headers, Cookie: cookie } }, (res) => {
        let token = ''
        res.setEncoding('utf8')
        res.on('data', (chunk) => { token += chunk })
        res.on('end', () => resolve({ status: res.statusCode, token }))
      })
      req.on('error', reject)
      req.end()
    })
  }
  async function connect(cookie: string) {
    const ws = new WebSocket(base.replace('http:', 'ws:') + '/management', { origin, headers: { Cookie: cookie } })
    const frames: ManagementFrame[] = []
    ws.on('message', data => frames.push(JSON.parse(data.toString())))
    await once(ws, 'open')
    async function read<N extends ManagementFrame['type']>(name: N) {
      await t.waitFor(() => assert(frames.some(frame => frame.type === name)))
      return frames.splice(frames.findIndex(frame => frame.type === name), 1)[0] as Extract<ManagementFrame, { type: N }>
    }
    const send = (value: unknown) => ws.send(JSON.stringify(value))
    async function reply(key: number, id: string, input: unknown, revision: number) {
      send({ type: wire.apply, key, id, input, revision })
      const response = await read(wire.reply)
      assert.equal(response.key, key)
      return 'error' in response ? response.error.code : response.value
    }
    async function rejected(frame: unknown) {
      const result = once(ws, 'close')
      send(frame)
      const [code] = await result
      assert.ok([1008,1002].includes(code))
    }
    return { ws, send, read, rejected, reply }
  }
  return { base, document, connect, login, stage, origin, demo, chat, registry, staging: join(root, 'plugins') }
}

test('ordinary fetch, prefetch, foreign navigation and child frames cannot obtain a host grant', async (t) => {
  const { document, login, origin } = await setupSettings(t)
  const cookie = await login()
  assert.equal((await document(cookie, {}, origin)).token.length, 0)
  assert.equal((await document(cookie, navigation, origin)).status, 307)
  assert.equal((await document('')).token.length, 0)
  for (const headers of [
    {}, { ...navigation, 'Sec-Fetch-Dest': 'iframe' }, { ...navigation, 'Sec-Fetch-Mode': 'cors' },
    { ...navigation, 'Sec-Fetch-Site': 'cross-site' }, { ...navigation, 'Sec-Purpose': 'prefetch' },
  ]) assert.equal((await document(cookie, headers)).status, 403)
  assert.equal((await document(cookie)).token.length, 43)
})

test('management grants are session-bound, single-use and retired on host shutdown', async (t) => {
  const { document, login, connect } = await setupSettings(t)
  const cookie = await login()
  const ticket = (await document(cookie)).token
  const admission = { type: wire.open, ticket }
  await (await connect(await login())).rejected(admission)
  await (await connect(cookie)).rejected({ type: wire.list, key: 1, isTrusted: true })
  const live = await connect(cookie)
  live.send(admission)
  const { resume } = await live.read(wire.ready)
  await (await connect(cookie)).rejected(admission)
  await (await connect(cookie)).rejected({ type: wire.open, ticket: resume })
  const lost = once(live.ws, 'close')
  live.ws.terminate()
  await lost
  const restored = await connect(cookie)
  restored.send({ type: wire.open, ticket: resume })
  const rotated = await restored.read(wire.ready)
  assert.notEqual(rotated.resume, resume)
  await (await connect(cookie)).rejected({ type: wire.open, ticket: resume })
  const closed = once(restored.ws, 'close')
  restored.ws.close(4001)
  await closed
  await (await connect(cookie)).rejected({ type: wire.open, ticket: rotated.resume })
})

test('management hides public providers, checks approved bytes and serializes revisions', async (t) => {
  const { document, connect, login, stage, demo, chat } = await setupSettings(t)
  const cookie = await login()
  const [one, two] = await Promise.all([connect(cookie), connect(cookie)])
  for (const channel of [one, two]) {
    channel.send({ type: wire.open, ticket: (await document(cookie)).token })
    await channel.read(wire.ready)
  }
  const initial = (await one.read(wire.change)).value
  await two.read(wire.change)
  assert.deepEqual(initial.plugins.map(item => item.kind), ['official', 'user'])
  assert.equal(initial.apis.length, 0)
  assert.equal(await one.reply(1, apiIds.history, {}, 0), 'oa:error.forbidden')
  assert.equal(await one.reply(2, apiIds.disable, { id: 'oa:core' }, 0), 'oa:error.forbidden')
  const old = initial.plugins[1]!
  stage('2')
  assert.equal(await one.reply(3, apiIds.install, { id: demo.id, grants: [], digest: old.digest }, 0), 'oa:error.forbidden')
  one.send({ type: wire.list, key: 4 })
  const refreshed = await one.read(wire.reply)
  assert('value' in refreshed)
  const digest = refreshed.value.plugins[1]!.digest
  assert.notEqual(digest, old.digest)
  const result = await one.reply(5, apiIds.install, { id: demo.id, grants: [], digest }, 0)
  assert.equal(typeof result === 'object' && result.revision, 1)
  assert.equal((await two.read(wire.change)).value.plugins[1]?.state, 'disabled')
  assert.equal(await two.reply(1, apiIds.enable, { id: demo.id }, 0), 'oa:error.conflict')
  const enabled = await two.reply(2, apiIds.enable, { id: demo.id }, 1)
  assert.equal(typeof enabled === 'object' && enabled.plugins[1]?.state, 'active')
  two.send({ type: wire.apply, key: 3, id: apiIds.disable, input: { id: chat.id }, revision: 2 })
  const refused = await two.read(wire.reply)
  assert('error' in refused)
  assert.equal(refused.error.code, 'oa:error.forbidden')
  assert.match(refused.error.message, /一直开着，不能停用/)
  await one.rejected({ type: wire.apply, id: apiIds.enable, input: { id: demo.id }, revision: 2, key: 6, isTrusted: true })
})

test('the initial management credential expires even if the application session remains valid', async (t) => {
  const { document, login, connect } = await setupSettings(t)
  const cookie = await login()
  const ticket = (await document(cookie)).token
  const now = Date.now()
  t.mock.method(Date, 'now', () => now + 31_000)
  await (await connect(cookie)).rejected({ type: wire.open, ticket })
  const fresh = await connect(cookie)
  fresh.send({ type: wire.open, ticket: (await document(cookie)).token })
  await fresh.read(wire.ready)
  await fresh.rejected({ type: wire.apply, key: 1, id: apiIds.disable, input: { id: 'oa:chat' }, revision: -1 })
})

test('a local selection is inspected and approved only by its reviewed host action', async (t) => {
  const { document, connect, login } = await setupSettings(t)
  const cookie = await login()
  const client = await connect(cookie)
  client.send({ type: wire.open, ticket: (await document(cookie)).token })
  await client.read(wire.ready)
  const initial = (await client.read(wire.change)).value
  const id = 'oa:user.local'
  const grants = ['oa:frontend.run']
  const bundle = {
    'manifest.json': JSON.stringify({ id, name: 'test', version: '1', permissions: grants, contributes: [], apis: [],
      frontend: 'frontend.mjs' }),
    'frontend.mjs': 'export function activate() {}',
  }
  client.send({ type: wire.inspect, key: 1, bundle })
  const { record } = await client.read(wire.preview)
  assert.equal(record.manifest.id, id)
  assert.equal(record.state, 'available')
  client.send({ type: wire.list, key: 2 })
  const listing = await client.read(wire.reply)
  assert('value' in listing)
  assert.deepEqual(listing.value, initial)
  const approval = { id, digest: record.digest, grants, bundle }
  const changed = { ...approval, bundle: { ...bundle, 'frontend.mjs': 'export const bad = true' } }
  assert.equal(await client.reply(3, apiIds.install, changed, 0), 'oa:error.forbidden')
  const result = await client.reply(4, apiIds.install, approval, 0)
  assert.equal(typeof result === 'object' && result.plugins.find(p => p.manifest.id === id)?.state, 'disabled')
  assert.equal(await client.reply(5, apiIds.enable, { id, bundle }, 1), 'oa:error.invalid')
})

test('failed discovery preserves installed records, notifications and committed settings receipts', async (t) => {
  const { document, connect, login, staging, registry, demo } = await setupSettings(t)
  const cookie = await login()
  const client = await connect(cookie)
  client.send({ type: wire.open, ticket: (await document(cookie)).token })
  await client.read(wire.ready)
  const available = (await client.read(wire.change)).value
  assert.equal(available.settingsIssue, undefined)
  const digest = available.plugins[1]!.digest
  const install = await client.reply(1, apiIds.install, { id: demo.id, grants: [], digest }, 0)
  assert(typeof install === 'object')
  await client.read(wire.change)
  renameSync(staging, staging + '-away')
  writeFileSync(staging, 'private-source-path', { mode: 0o600 })
  client.send({ type: wire.list, key: 2 })
  const list = await client.read(wire.reply)
  assert('value' in list)
  assert.deepEqual(list.value, { ...install, settingsIssue: 'source' })
  const result = await client.reply(3, apiIds.enable, { id: demo.id }, 1)
  assert(typeof result === 'object')
  assert.equal(result.settingsIssue, 'source')
  assert.equal(result.plugins[1]?.enabled, true)
  assert.equal(result.revision, 2)
  assert.equal(JSON.parse(readFileSync(registry, 'utf8')).entries[0].enabled, true)
  assert.deepEqual((await client.read(wire.change)).value, result)
  rmSync(staging)
  renameSync(staging + '-away', staging)
  chmodSync(staging, 0o777)
  const disabled = await client.reply(4, apiIds.disable, { id: demo.id }, 2)
  assert(typeof disabled === 'object')
  assert.equal(disabled.plugins[1]?.enabled, false)
  assert.equal(disabled.settingsIssue, 'source')
  assert.deepEqual((await client.read(wire.change)).value, disabled)
  chmodSync(staging, 0o700)
  client.send({ type: wire.list, key: 5 })
  const refreshed = await client.read(wire.reply)
  assert('value' in refreshed)
  assert.equal(refreshed.value.settingsIssue, undefined)
  assert.equal(refreshed.value.revision, 3)
})

test('an invalid registry remains read-only and reports a safe cause without showing public providers', async (t) => {
  const { document, connect, login, registry, chat } = await setupSettings(t, true)
  const cookie = await login()
  const client = await connect(cookie)
  client.send({ type: wire.open, ticket: (await document(cookie)).token })
  await client.read(wire.ready)
  const initial = (await client.read(wire.change)).value
  assert.equal(initial.settingsIssue, 'registry')
  assert.deepEqual(initial.plugins.map(entry => entry.kind), ['official', 'user'])
  assert.equal(JSON.stringify(initial).includes(registry), false)
  assert.equal(await client.reply(1, apiIds.disable, { id: chat.id }, 0), 'oa:error.unavailable')
  assert.equal(readFileSync(registry, 'utf8'), '{invalid')
})

test('the host stays connected beyond twelve hours without extending an unused document grant', async (t) => {
  const { document, login, connect } = await setupSettings(t)
  const cookie = await login()
  const stale = await document(cookie)
  const live = await connect(cookie)
  live.send({ type: wire.open, ticket: (await document(cookie)).token })
  await live.read(wire.ready)
  const now = Date.now()
  t.mock.method(Date, 'now', () => now + 12 * 60 * 60 * 1000 + 1)
  live.send({ type: wire.list, key: 1 })
  const reply = await live.read(wire.reply)
  assert.equal(reply.key, 1)
  assert.ok('value' in reply)
  await (await connect(cookie)).rejected({ type: wire.open, ticket: stale.token })
})
