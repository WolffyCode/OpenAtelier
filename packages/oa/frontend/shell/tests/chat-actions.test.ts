import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { chatActions } from '../src/chat-actions.ts'
import { points, parseUserManifest } from '@openatelier/contracts-plugin'

/** What would open in a new window. */
function systemBrowser(t: TestContext) {
  const opened: unknown[] = []
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { open: (...args: unknown[]) => { opened.push(args) } } })
  t.after(() => { Reflect.deleteProperty(globalThis, 'window') })
  return opened
}

test('用户插件可登记打开动作，按原网址、当前主机和目录转交；没人登记时网址交给系统浏览器，其余没有入口', async (t) => {
  const items = [points.openUrl, points.openFile, points.openAgent]
  const manifest = parseUserManifest({
    id: 'oa:user.open', name: '打开', version: '1', permissions: items, apis: [],
    contributes: items.map((point, i) => ({ kind: 'action', id: 'oa:user.open.a' + i, point, text: 'open' })),
  })
  const calls: unknown[] = []
  let available = false
  let cwd = '/one'
  const tab = { id: 't', hostId: 'h', target: { agentId: 'source' }, kind: 'oa:chat' as const }
  const actions = chatActions(() => tab, {
    available: id => available && manifest.permissions.includes(id),
    async dispatch(point, _tab, input) { calls.push([point, input]) },
    async directory() { return cwd },
  })
  const browsed = systemBrowser(t)
  const url = 'https://example.invalid/A%20b?q=1#f'
  const run = actions.openUrl!
  // Before anything is awaited, or the browser takes it for an unwanted window.
  const opening = run(url)
  assert.deepEqual(browsed, [[url, '_blank', 'noopener']])
  await opening
  assert.equal(actions.openFile, undefined)
  assert.equal(actions.openAgent, undefined)
  available = true
  await run(url)
  assert.equal(browsed.length, 1)
  await actions.openFile!('a.ts', 42)
  cwd = '/two'
  await actions.openFile!('a.ts')
  await actions.openAgent!('sender')
  for (const invalid of ['javascript:alert(1)', 'file:///tmp/x', 'data:,test', 'not a url']) {
    await assert.rejects(run(invalid))
  }
  await assert.rejects(actions.openFile!('https://example.invalid'))
  await assert.rejects(actions.openFile!('file', -1))
  available = false
  for (const invalid of ['javascript:alert(1)', 'file:///tmp/x', 'data:,test', 'not a url']) await assert.rejects(run(invalid))
  await run(url)
  assert.equal(browsed.length, 2)
  assert.deepEqual(calls, [
    [points.openUrl, { hostId: 'h', url }],
    [points.openFile, { hostId: 'h', cwd: '/one', path: 'a.ts', line: 42 }],
    [points.openFile, { hostId: 'h', cwd: '/two', path: 'a.ts' }],
    [points.openAgent, { hostId: 'h', agentId: 'sender' }],
  ])
})

test('接网址的插件出错就照报，不悄悄换成系统浏览器', async (t) => {
  const browsed = systemBrowser(t)
  const actions = chatActions(() => ({ id: 't', hostId: 'h', kind: 'oa:chat' }), {
    available: () => true, dispatch: async () => { throw new Error('浏览器页签打不开') }, directory: async () => undefined,
  })
  await assert.rejects(actions.openUrl!('https://example.invalid'), /浏览器页签打不开/)
  assert.deepEqual(browsed, [])
})
