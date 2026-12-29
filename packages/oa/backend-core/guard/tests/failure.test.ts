import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { alive, signal } from '../src/index.ts'
import { suite, until } from './helpers.ts'
import { history } from './trace.ts'

test('日志无法写入，服务崩溃不影响看守、后台和终端', async (t) => {
  const app = await suite(t)
  mkdirSync(join(app.config.root, 'logs', 'guard.log'), { recursive: true })
  assert.ok(signal(app.service, 'SIGKILL'))
  await until(() => !alive(app.service))
  await until(async () => !await app.client.get('service'))
  assert.deepEqual(await app.client.get('host'), app.host)
  assert.deepEqual(await app.client.get('backend'), app.backend)
  assert.ok(alive(app.guard))
  await app.client.quit()
  await until(app.empty)
})

for (const temporary of [false, true]) {
  test(`${temporary ? '候选' : '当前'}看守登记损坏或为空时下次能启动`, async (t) => {
    const app = await suite(t)
    const run = join(app.config.root, 'run', 'guard')
    const directory = join(run, temporary ? 'aaaaaaaa.sock.pending' : 'current')
    const path = join(directory, 'aaaaaaaa.sock')
    await app.client.quit()
    await until(app.empty)
    for (const invalid of ['', '{', 'null', '{"pid":0}']) {
      mkdirSync(directory, { recursive: true })
      writeFileSync(path, invalid)
      const next = await app.launch()
      assert.equal(next.state, 'started')
      assert.equal(existsSync(path), false)
      await next.client.quit()
      await until(app.empty)
    }
  })
}

test('启动部分完成后失败，已起的子进程也收尾且仅收尾一次', async (t) => {
  const app = await suite(t)
  const spec = { ...app.spec('partial'), program: join(import.meta.dirname, 'partial.ts') }
  await assert.rejects(app.client.start('partial', spec), /oa:error.partial/)
  const child = history(app.config.root).find(row => row.event === 'partial')!
  try {
    assert.ok(!alive(child))
    assert.equal(readFileSync(join(app.config.root, 'stopped'), 'utf8'), 'stop\n')
  } finally {
    signal(child, 'SIGKILL')
  }
})
