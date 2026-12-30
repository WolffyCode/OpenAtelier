import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { apiIds, chatApis, points, type PluginManifest } from '@openatelier/contracts-plugin'
import { createPluginManager } from '../src/index.ts'

const core = 'oa:core'
const id = 'oa:user.demo'
const denied = { code: 'oa:error.forbidden' }
const chat: PluginManifest = {
  id: 'oa:chat', name: 'chat', version: '1', apis: [], permissions: [],
  contributes: [{ id: points.chatView, kind: 'view', point: points.chatView }],
}

function fixture(t: TestContext) {
  const root = realpathSync(mkdtempSync('/tmp/oa-plugin-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const start = async () => {
    const manager = createPluginManager(root, [chat], async () => { throw new Error('Cannot start a backend') }, Object.values(chatApis))
    await manager.start()
    t.after(() => manager.close())
    return manager
  }
  function stage(slug: string, extra: Partial<PluginManifest> = {}) {
    const owner = 'oa:user.' + slug
    const path = join(root, 'plugins', slug)
    mkdirSync(path, { recursive: true, mode: 0o700 })
    const manifest: PluginManifest = {
      id: owner, name: slug, version: '1', permissions: [], contributes: [], apis: [], ...extra,
    }
    writeFileSync(join(path, 'manifest.json'), JSON.stringify(manifest), { mode: 0o600 })
    if (extra.frontend) writeFileSync(join(path, 'frontend.mjs'), 'export const id = 1', { mode: 0o600 })
    if (extra.backend) writeFileSync(join(path, 'backend.mjs'), 'export default {}', { mode: 0o600 })
    return { path, id: owner }
  }
  return { root, stage, start }
}

test('only an exact reviewed digest and complete grant set can activate a frontend', async (t) => {
  const { stage, start } = fixture(t)
  const grants = ['oa:frontend.run', points.chatView]
  const { path } = stage('demo', {
    permissions: grants, frontend: 'frontend.mjs',
    contributes: [{ id: id + '.show', kind: 'view', point: points.chatView }],
  })
  const manager = await start()
  const catalog = () => manager.catalog(true).plugins.find(p => p.manifest.id === id)!
  const initial = catalog()
  assert.equal(initial.state, 'available')
  assert.equal(manager.module(initial.digest!), undefined)
  await assert.rejects(manager.manage(apiIds.install, { id, digest: initial.digest, grants: [] }), denied)
  writeFileSync(join(path, 'frontend.mjs'), 'export const id = 2')
  await assert.rejects(manager.manage(apiIds.install, { id, digest: initial.digest, grants }), denied)
  const digest = catalog().digest!
  await manager.manage(apiIds.install, { id, digest, grants })
  assert.equal(catalog().state, 'disabled')
  assert.equal(manager.module(digest), undefined)
  await manager.manage(apiIds.enable, { id })
  assert.equal(manager.module(digest), 'export const id = 2')
  writeFileSync(join(path, 'frontend.mjs'), 'export const id = 3')
  assert.equal(manager.module(digest), 'export const id = 2')
  await manager.manage(apiIds.priority, { id, priority: -21 })
  await manager.manage(apiIds.prefer, { id, slot: points.chatView })
  await manager.close()
  const reopened = await start()
  assert.equal(reopened.catalog().preferences[points.chatView], id)
  assert.equal(reopened.catalog().plugins.find(p => p.manifest.id === id)?.priority, -21)
  assert.equal(reopened.module(digest), 'export const id = 2')
  await reopened.manage(apiIds.uninstall, { id })
  assert.deepEqual(reopened.catalog().preferences, {})
  assert.equal(reopened.module(digest), undefined)
  assert.equal(reopened.catalog().plugins.some(item => item.manifest.id === id), false)
  assert.equal(reopened.catalog(true).plugins.find(item => item.manifest.id === id)?.state, 'available')
})

test('built-ins are trusted only from assembly and stay on whatever is asked', async (t) => {
  const { stage, start, root } = fixture(t)
  const { path } = stage('fake', { id: core })
  stage('broken', { permissions: [points.chatModel] })
  symlinkSync(path, join(root, 'plugins', 'redirected'))
  const bad = stage('bad')
  chmodSync(join(bad.path, 'manifest.json'), 0o666)
  const service = await start()
  assert.equal(service.catalog(true).plugins.length, 3)
  const broken = service.catalog(true).plugins.find(entry => entry.manifest.id === 'oa:user.broken')!
  assert.equal(broken.error, '未知授权：' + points.chatModel)
  const approval = { id: broken.manifest.id, digest: broken.digest, grants: [points.chatModel] }
  await assert.rejects(service.manage(apiIds.install, approval), denied)
  const before = service.catalog()
  for (const id of [core, chat.id]) {
    for (const action of [apiIds.install, apiIds.enable, apiIds.disable, apiIds.uninstall, apiIds.priority]) {
      await assert.rejects(service.manage(action, { id }), { ...denied, message: /一直开着，不能停用或卸载/ })
    }
  }
  assert.deepEqual(service.catalog(), before)
  await assert.rejects(service.manage(apiIds.prefer, { slot: points.chatModel, id: chat.id }), denied)
})

test('an official plugin that an earlier version had switched off runs again, and the rest of that record is kept', async (t) => {
  const { stage, start, root } = fixture(t)
  const registry = join(root, 'oa-plugins-v1.json')
  stage('demo', { permissions: [points.chatView], contributes: [{ id: id + '.show', kind: 'view', point: points.chatView, text: 'demo' }] })
  const first = await start()
  const { digest } = first.catalog(true).plugins.find(entry => entry.manifest.id === id)!
  await first.manage(apiIds.install, { id, digest, grants: [points.chatView] })
  await first.manage(apiIds.enable, { id })
  await first.manage(apiIds.prefer, { slot: points.chatView, id })
  await first.close()
  writeFileSync(registry, JSON.stringify({ ...JSON.parse(readFileSync(registry, 'utf8')), disabled: [chat.id] }))
  const service = await start()
  const { plugins, preferences } = service.catalog()
  assert.deepEqual(plugins.map(entry => [entry.manifest.id, entry.state]), [[core, 'active'], [chat.id, 'active'], [id, 'active']])
  assert.deepEqual(preferences, { [points.chatView]: id })
  await service.manage(apiIds.prefer, { slot: points.chatView, id: chat.id })
  await service.manage(apiIds.disable, { id })
  assert.deepEqual(service.catalog().preferences, { [points.chatView]: chat.id })
  assert.equal(Object.hasOwn(JSON.parse(readFileSync(registry, 'utf8')), 'disabled'), false)
})

test('a contribution needs the declared public API permission before installation', async (t) => {
  const { stage, start } = fixture(t)
  const api = chatApis.history
  for (const [slug, permission] of [['wrong', 'oa:agents.write'], ['right', api.permission]] as const) {
    stage(slug, {
      permissions: [points.tiles, permission],
      contributes: [{ id: `oa:user.${slug}.page`, kind: 'tab', point: points.tiles, api: api.id }],
    })
  }
  const manager = await start()
  const candidate = (id: string) => manager.catalog(true).plugins.find(plugin => plugin.manifest.id === id)!
  const install = ({ manifest, digest }: ReturnType<typeof candidate>) =>
    manager.manage(apiIds.install, { id: manifest.id, digest, grants: manifest.permissions })
  const wrong = candidate('oa:user.wrong')
  assert.equal(wrong.error, '缺少授权：oa:agents.read')
  await assert.rejects(install(wrong), { ...denied, message: wrong.error })
  const right = candidate('oa:user.right')
  assert.equal(right.error, undefined)
  await install(right)
  assert.equal(candidate(right.manifest.id).state, 'disabled')
})

test('declared dependencies authorize only opened extension points and revoke transitively', async (t) => {
  const { stage, start } = fixture(t)
  const service = await start()
  const open = id + '.open'
  const closed = id + '.closed'
  stage('demo', { points: [
    { id: open, kind: 'action', mode: 'sequence', replaceable: true },
    { id: closed, kind: 'action', mode: 'all', replaceable: false },
  ] })
  for (const [slug, point] of [['a', open], ['b', closed]] as const) {
    stage(slug, { requires: [id], permissions: [point], contributes: [{ id: 'oa:user.' + slug + '.a', kind: 'action', point, text: 'fixture' }] })
  }
  async function install(name: string) {
    const entry = service.catalog(true).plugins.find(item => item.manifest.id === name)!
    await service.manage(apiIds.install, { id: name, grants: entry.manifest.permissions, digest: entry.digest })
  }
  await assert.rejects(install('oa:user.a'), { code: 'oa:error.conflict' })
  await install(id)
  await service.manage(apiIds.enable, { id })
  await assert.rejects(install('oa:user.b'), denied)
  stage('wrong', { requires: [id], permissions: [open], contributes: [
    { id: 'oa:user.wrong.view', kind: 'view', point: open, text: 'fixture' },
  ] })
  await assert.rejects(install('oa:user.wrong'), denied)
  await install('oa:user.a')
  await service.manage(apiIds.enable, { id: 'oa:user.a' })
  await service.manage(apiIds.prefer, { id: 'oa:user.a', slot: open })
  await service.manage(apiIds.disable, { id })
  assert.equal(service.catalog().plugins.find(item => item.manifest.id === 'oa:user.a')?.state, 'stopped')
  await assert.rejects(service.manage(apiIds.enable, { id: 'oa:user.a' }), { code: 'oa:error.conflict' })
})

test('damaged grants fail closed and cannot silently overwrite the installed copy', async (t) => {
  const { start, stage, root } = fixture(t)
  stage('demo', { permissions: ['oa:backend.run'], backend: 'backend.mjs' })
  const service = await start()
  const digest = service.catalog(true).plugins[2]!.digest!
  await service.manage(apiIds.install, { id, digest, grants: ['oa:backend.run'] })
  await assert.rejects(service.manage(apiIds.enable, { id }))
  assert.equal(service.catalog().plugins[2]?.state, 'failed')
  await service.close()
  const file = join(root, 'oa-plugins-v1.json')
  const registry = JSON.parse(readFileSync(file, 'utf8'))
  registry.entries[0].grants = []
  registry.entries[0].enabled = true
  delete registry.entries[0].failure
  const broken = JSON.stringify(registry)
  writeFileSync(file, broken)
  const reopened = await start()
  assert.equal(reopened.catalog().plugins.length, 2)
  assert.ok(reopened.catalog().plugins[0]?.error)
  assert.equal(reopened.settingsCatalog().settingsIssue, 'registry')
  chmodSync(join(root, 'plugins'), 0o777)
  assert.equal(reopened.settingsCatalog().settingsIssue, 'registry')
  assert.throws(() => reopened.inspect({}), { code: 'oa:error.unavailable' })
  await assert.rejects(reopened.manage(apiIds.enable, { id }), { code: 'oa:error.unavailable' })
  assert.equal(readFileSync(file, 'utf8'), broken)
})

test('a public contribution cannot invoke history or installation without the matching grant', async (t) => {
  const { stage, start } = fixture(t)
  const manager = await start()
  for (const [slug, api] of [['read', apiIds.history], ['install', apiIds.install]] as const) {
    const peer = stage(slug, { permissions: [points.tabMenu], contributes: [
      { id: `oa:user.${slug}.copy`, kind: 'menu', point: points.tabMenu, api },
    ] })
    const staged = manager.settingsCatalog().plugins.find(item => item.manifest.id === peer.id)!
    assert.equal(staged.state, 'available')
    await assert.rejects(manager.manage(apiIds.install, { id: peer.id, digest: staged.digest, grants: [points.tabMenu] }), denied)
    assert.equal(manager.catalog().plugins.some(item => item.manifest.id === peer.id), false)
  }
})
