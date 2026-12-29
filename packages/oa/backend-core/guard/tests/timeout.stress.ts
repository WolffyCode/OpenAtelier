import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { alive } from '../src/index.ts'
import { suite, until } from './helpers.ts'
import { history } from './trace.ts'

test('程序启动的 60 秒与外壳等连接相互独立', { timeout: 75_000 }, async (t) => {
  const app = await suite(t)
  const { root } = app.config
  writeFileSync(join(root, 'blocked-start.hold'), '')
  const rejected = assert.rejects(app.client.start('blocked', app.spec('blocked')), /启动超过 60 秒/)
  const worker = await until(() => history(root).find(row => row.event === 'blocked-start'))
  await rejected
  assert.ok(Date.now() - worker.at >= 59_000)
  assert.equal(alive(worker), false)
  await app.client.quit()
  await until(app.empty)
})
