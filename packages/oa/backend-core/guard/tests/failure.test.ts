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

test('前一个后台起到一半的程序没起成，后来的后台用自己的内容再起', async (t) => {
  const app = await suite(t)
  const failing = { ...app.spec('partial'), input: 'outdated' }
  const abandoned = assert.rejects(app.client.start('shared', failing))
  const [first, second] = await Promise.all([app.spec('shared'), app.spec('shared')].map(spec => app.client.start('shared', spec)))
  await abandoned
  assert.deepEqual(first, second)
  assert.ok(first && alive(first))
  assert.equal(app.events().filter(row => row.name === 'shared' && row.event === 'ready').length, 1)
})

test('后台启动遇到占用，窗口收到原目录、进程号和时间', async (t) => {
  const app = await suite(t)
  await app.client.quit()
  await until(app.empty)
  const { root } = app.config
  writeFileSync(join(root, 'occupied'), '')
  await assert.rejects(app.launch(), {
    code: 'oa:launch.failed', message: `启动失败：${root} 已由进程 973 占用，启动时间 2026-12-29T10:11:12.000Z`,
  })
})

test('退出时 ps 起不来，记录错误后仍能重起后台，终端不受影响', async (t) => {
  const app = await suite(t)
  writeFileSync(join(app.config.root, `fail-ps-${app.backend.pid}`), '')
  assert.ok(signal(app.backend, 'SIGKILL'))
  await until(async () => {
    const replacement = await app.client.get('backend')
    return replacement && replacement.pid !== app.backend.pid
  })
  assert.deepEqual(await app.client.get('host'), app.host)
  assert.match(readFileSync(join(app.config.root, 'logs', 'guard.log'), 'utf8'), /查询进程表失败：EAGAIN/)
})
