import assert from 'node:assert/strict'
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { stage, withLogin } from './pair.mjs'

test('两侧先后准备再交替进入，异常和执行位丢失都恢复调用方环境', async t => {
  const root = realpathSync(mkdtempSync('/tmp/oa-logins-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const saved = { ...process.env }
  function prepare(name, provider) {
    const folder = join(root, name)
    mkdirSync(folder, { mode: 0o700 })
    return stage(folder, provider, {})
  }
  const a = prepare('paseo', 'codex')
  const b = prepare('web', 'claude')
  assert.notEqual(a.home, b.home)
  const restored = () => assert.ok(JSON.stringify(Object.entries(process.env).sort()) === JSON.stringify(Object.entries(saved).sort()))
  restored()
  for (const side of [a, b, a]) {
    await withLogin(side, async () => {
      assert.equal(process.env.HOME, join(side.root, 'login'))
      assert.equal(process.env.HOME, side.home)
      assert.equal(process.env.OA_DATA_ROOT, side.dataRoot)
      assert.equal(process.env.PATH.split(':')[0], join(side.root, 'bin'))
      assert.ok(!process.env.PASEO_HOME && !process.env.OA_LEAK)
      assert.deepEqual(Object.keys(side.config).sort(), ['providers', 'workspacePath'])
      process.env.OA_LEAK = 'synthetic'
    })
    restored()
  }
  await assert.rejects(withLogin(b, () => { throw new Error('stop') }), /stop/)
  restored()
  chmodSync(join(a.root, 'bin/codex'), 0o600)
  let entered = false
  await assert.rejects(withLogin(a, () => { entered = true }))
  assert.equal(entered, false)
  restored()
})
