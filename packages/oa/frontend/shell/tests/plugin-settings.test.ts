import { test } from 'node:test'
import assert from 'node:assert/strict'
import { BackendError, PluginFeed, type PluginManagement } from '@openatelier/contracts-backend'
import { apiIds, points, type PluginCatalog, type PluginRecord } from '@openatelier/contracts-plugin'
import { PluginSettings, visiblePlugins, filtered, inputFor, offeredModes } from '../src/plugin-settings.ts'

function sample(kind: PluginRecord['kind'], id: string, state: PluginRecord['state']): PluginRecord {
  return {
    manifest: { id, name: id, description: '插件说明', version: '1.0.0', permissions: [points.newChat], apis: [],
      contributes: [{ id: id + '.action', kind: 'action', point: points.newChat, text: 'testing' }] },
    priority: 1, enabled: state === 'active', kind, state, digest: '9'.repeat(64),
  }
}
const core = sample('public', 'oa:core', 'active')
const chat = sample('official', 'oa:chat', 'active')
const candidate = sample('user', 'oa:user.test', 'available')
const broken = sample('user', 'oa:user.fault', 'failed')
const catalog: PluginCatalog = { revision: 4, apis: [], preferences: {}, plugins: [core, candidate, chat, broken] }

test('the two tabs filter the same complete catalogue and never include protected entries', () => {
  const installed = visiblePlugins(catalog, 'installed')
  assert.deepEqual(installed, [broken, chat])
  const market = visiblePlugins(catalog, 'market')
  assert.deepEqual(market, [broken, candidate, chat])
  assert.deepEqual(filtered(market, '说明 ＴＥＳＴ', 'user'), [candidate])
  assert.deepEqual(filtered(market, 'chat', 'user'), [])
  assert.deepEqual(filtered(market, 'CHAT', 'official'), [chat])
})

test('the reviewed package alone supplies grants, target and digest', () => {
  const intent = inputFor(catalog, candidate, { job: 'install' })
  assert.deepEqual(intent, { id: candidate.manifest.id, grants: [points.newChat], digest: candidate.digest })
  assert.equal(inputFor(catalog, { ...candidate }, { job: 'install' }), undefined)
  assert.equal(inputFor(catalog, candidate, { job: 'enable' }), undefined)
  assert.equal(inputFor(catalog, core, { job: 'disable' }), undefined)
  assert.equal(inputFor(catalog, chat, { job: 'uninstall' }), undefined)
  assert.equal(inputFor(catalog, chat, { job: 'priority', value: 20 }), undefined)
  assert.deepEqual(inputFor(catalog, chat, { job: 'disable' }), { id: 'oa:chat' })
  assert.deepEqual(inputFor(catalog, broken, { job: 'enable' }), { id: broken.manifest.id })
  for (const value of [NaN, 1.2, -10001, 10001]) {
    assert.equal(inputFor(catalog, broken, { job: 'priority', value }), undefined)
  }
})

test('user selection is per open capability and can only clear the current choice', () => {
  assert.deepEqual(offeredModes(catalog, chat), [points.newChat])
  assert.deepEqual(offeredModes(catalog, broken), [])
  assert.equal(inputFor(catalog, chat, { job: 'prefer', slot: points.chatModel, select: true }), undefined)
  assert.equal(inputFor(catalog, chat, { job: 'prefer', slot: points.newChat, select: false }), undefined)
  const selected = { ...catalog, preferences: { [points.newChat]: chat.manifest.id } }
  assert.deepEqual(inputFor(selected, chat, { job: 'prefer', slot: points.newChat, select: false }), { id: null, slot: points.newChat })
})

const tick = () => new Promise(resolve => setImmediate(resolve))
test('command updates win over old asynchronous lists and stale confirmations never reach management', async () => {
  let releases = 0
  const stream = new PluginFeed<PluginCatalog>(() => { releases++ })
  const later = Promise.withResolvers<PluginCatalog>()
  const service: PluginManagement = { changes: () => stream, catalog: () => later.promise, apply() { throw new Error('unexpected') } }
  const model = new PluginSettings(service)
  const running = model.follow()
  stream.push(catalog)
  await tick()
  const read = model.refresh()
  const newer = { ...catalog, revision: 5, plugins: [chat] }
  stream.push(newer)
  await tick()
  later.resolve(catalog)
  await read
  assert.equal(model.catalog, newer)
  assert.equal(await model.apply(new Event('click'), candidate, { job: 'install' }), false)
  assert.match(model.error, /状态已改变/)
  model.dispose()
  await running
  assert.equal(releases, 1)
})

test('the event is forwarded synchronously once and a lost receipt is not retried', async () => {
  const stream = new PluginFeed<PluginCatalog>(() => {})
  const wait = Promise.withResolvers<PluginCatalog>()
  const calls: unknown[][] = []
  const model = new PluginSettings({
    changes: () => stream, catalog: async () => catalog,
    apply(...args) { calls.push(args); return wait.promise },
  })
  await model.refresh()
  const event = new Event('click')
  const running = model.apply(event, chat, { job: 'disable' })
  assert.deepEqual(calls, [[event, apiIds.disable, { id: chat.manifest.id }, 4]])
  assert.equal(await model.apply(event, chat, { job: 'disable' }), false)
  wait.reject(new BackendError('oa:error.unconfirmed'))
  assert.equal(await running, false)
  assert.match(model.error, /核对结果/)
  assert.equal(calls.length, 1)
  model.dispose()
})
