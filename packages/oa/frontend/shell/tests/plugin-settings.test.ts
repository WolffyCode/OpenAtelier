import { test } from 'node:test'
import assert from 'node:assert/strict'
import { BackendError, PluginFeed, type ManagementCatalog, type PluginManagement } from '@openatelier/contracts-backend'
import { apiIds, points, type PluginCatalog, type PluginRecord } from '@openatelier/contracts-plugin'
import { collectFiles } from '../src/plugin-import.ts'
import { affectedPlugins, pluginSource, PluginSettings, visiblePlugins, filtered, inputFor, offeredModes } from '../src/plugin-settings.ts'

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
  assert.equal(pluginSource(broken), '已授权的本机副本')
  assert.equal(pluginSource(candidate), '本机插件目录')
  assert.equal(pluginSource(chat), '随应用提供')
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
  const service: PluginManagement = {
    changes: () => stream, catalog: () => later.promise, inspect: async () => candidate, apply() { throw new Error('unexpected') },
  }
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
    changes: () => stream, catalog: async () => catalog, inspect: async () => candidate,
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

test('uninstall names direct and indirect dependents once, excluding uninstalled candidates', () => {
  const b = sample('user', 'oa:user.b', 'active')
  const c = sample('user', 'oa:user.c', 'active')
  const d = sample('user', 'oa:user.d', 'available')
  b.manifest.requires = [broken.manifest.id]
  c.manifest.requires = [b.manifest.id]
  d.manifest.requires = [c.manifest.id]
  assert.deepEqual(affectedPlugins({ ...catalog, plugins: [broken, c, b, d, chat] }, broken), [b.manifest.name, c.manifest.name])
})

const contents = JSON.stringify({
  ...candidate.manifest, frontend: 'frontend.mjs', permissions: [points.newChat, 'oa:frontend.run'],
})
function file(name: string, part: BlobPart, root = 'sample') {
  const result = new File([part], name)
  Object.defineProperty(result, 'webkitRelativePath', { value: root + '/' + name })
  return result
}

test('collect only declared root files, preserving exact UTF-8 contents without reading unrelated files', async () => {
  const extra = file('backend.mjs', 'private')
  extra.arrayBuffer = () => { throw new Error('must not be opened') }
  const descriptor = file('manifest.json', contents)
  const source = '\ufeffexport const activate = () => {}\r\n'
  const module = file('frontend.mjs', source)
  const bundle = { 'manifest.json': contents, 'frontend.mjs': source }
  const folder = await collectFiles([descriptor, file('frontend.mjs', 'other', 'sample/nested'), extra, module], true)
  assert.equal(Object.isFrozen(folder.bundle), true)
  assert.deepEqual(folder.bundle, bundle)
  assert.deepEqual((await collectFiles([descriptor, module, extra], false)).bundle, bundle)
  assert.match(folder.source, /sample/)
  assert.doesNotMatch(folder.source, /backend/)
})

test('reject missing, nested, repeated, invalid UTF-8 and oversized files before inspection', async () => {
  const descriptor = file('manifest.json', contents)
  const module = file('frontend.mjs', 'ok')
  await assert.rejects(collectFiles([descriptor, file('frontend.mjs', 'code', 'nested')], true), /缺少 frontend/)
  await assert.rejects(collectFiles([descriptor, module, module], false), /多个/)
  await assert.rejects(collectFiles([descriptor, file('frontend.mjs', new Uint8Array([255]))], false), /UTF-8/)
  await assert.rejects(collectFiles([descriptor, file('frontend.mjs', 'x'.repeat(262145))], false), /256 KiB/)
  await assert.rejects(collectFiles([file('manifest.json', 'x'.repeat(32769))], false), /32 KiB/)
  const illegal = contents.replace('frontend.mjs', '../private.mjs')
  await assert.rejects(collectFiles([file('manifest.json', illegal), module], false), /清单|声明/)
})

test('local installation requires the reviewed snapshot, item and current catalogue revision', async () => {
  const calls: unknown[][] = []
  const stream = new PluginFeed<PluginCatalog>(() => {})
  const bundle = Object.freeze({ 'manifest.json': JSON.stringify(candidate.manifest) })
  const current = { ...catalog, plugins: [chat] }
  const model = new PluginSettings({
    changes: () => stream, catalog: async () => current,
    async inspect(files) { assert.equal(files, bundle); return candidate },
    async apply(...args) { calls.push(args); return current },
  })
  await model.refresh()
  const event = new Event('click')
  const selection = await model.inspect(bundle)
  assert.equal(calls.length, 0)
  assert.equal(await model.apply(event, { ...candidate }, { job: 'install', selection }), false)
  assert.equal(calls.length, 0)
  assert.equal(await model.apply(event, candidate, { job: 'install', selection }), true)
  assert.deepEqual(calls, [[event, apiIds.install, { id: candidate.manifest.id, digest: candidate.digest,
    grants: candidate.manifest.permissions, bundle }, current.revision]])
  stream.push({ ...current, revision: current.revision + 1 })
  await tick()
  assert.equal(await model.apply(event, candidate, { job: 'install', selection }), false)
  assert.equal(calls.length, 1)
  model.dispose()
})

test('a missing source preserves the write receipt, a broken registry blocks all edits without pretending the user has logged out', async () => {
  const stream = new PluginFeed<ManagementCatalog>(() => {})
  const calls: unknown[][] = []
  const model = new PluginSettings({
    changes: () => stream, catalog: async () => catalog, inspect: async () => candidate,
    async apply(...args) {
      calls.push(args)
      return { ...catalog, revision: 5, settingsIssue: 'source' }
    },
  })
  await model.refresh()
  const event = new Event('click')
  assert.equal(await model.apply(event, chat, { job: 'disable' }), true)
  assert.equal(model.catalog?.revision, 5)
  assert.equal(model.available, true)
  assert.equal(model.readOnly, false)
  assert.match(model.error, /本机插件目录/)
  assert.doesNotMatch(model.error, /重试|登录|未完成/)
  await model.inspect({})
  stream.push({ ...catalog, revision: 6, settingsIssue: 'registry' })
  await tick()
  assert.equal(model.readOnly, true)
  assert.equal(model.available, true)
  assert.match(model.error, /授权记录/)
  await assert.rejects(model.inspect({}), /授权记录/)
  assert.equal(await model.apply(event, chat, { job: 'disable' }), false)
  assert.equal(calls.length, 1)
  model.dispose()
})
