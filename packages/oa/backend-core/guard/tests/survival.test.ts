import assert from 'node:assert/strict'
import { closeSync, constants, openSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { alive, signal } from '../src/index.ts'
import { until } from './helpers.ts'
import { running } from './survival.ts'

for (const fault of ['error', 'lock'] as const) {
  test(`重起后台一直失败（${fault}），停止重试后双击，接回原来的计数终端`, async (t) => {
    const app = await running(t)
    const O_EXLOCK = 0x20
    const lock = fault === 'lock'
      ? openSync(join(app.root, 'backend.lock'), constants.O_CREAT | constants.O_RDWR | constants.O_NONBLOCK | O_EXLOCK, 0o600)
      : undefined
    try {
      app.fail(fault)
      assert.ok(signal(app.original, 'SIGKILL'))
      await until(() => app.log().includes('停止重启') || !alive(app.guard))
      assert.deepEqual(app.attempts(), [fault, fault])
      assert.match(app.log(), fault === 'error' ? /oa:error.invalid/ : /EAGAIN/)
      assert.equal(await app.client.get('backend'), null)
    } finally { if (lock !== undefined) closeSync(lock) }
    await app.verify()
  })
}

test('新看守接手后断开，旧后台起不来，仍接回终端并通知交接结束', async (t) => {
  const app = await running(t)
  app.fail('error')
  await app.interrupt()
  await until(() => app.log().includes('旧后台恢复失败') || !alive(app.guard))
  await until(() => app.settled() || !alive(app.guard))
  t.diagnostic(`看守=${alive(app.guard)}，终端=${alive(app.host)}，shell=${alive(app.shell)}，已通知交接结束=${app.settled()}`)
  assert.ok(alive(app.guard))
  assert.ok(app.settled())
  assert.equal(await app.client.get('backend'), null)
  assert.match(app.log(), /oa:error.invalid/)
  await app.verify()
})

test('后台启动成功但一直不回答打开请求，窗口超时不影响看守和计数', async (t) => {
  const app = await running(t)
  app.fail('mute')
  assert.ok(signal(app.original, 'SIGKILL'))
  const backend = await until(async () => {
    const next = await app.client.get('backend')
    return next && next.pid !== app.original.pid && next
  })
  await assert.rejects(app.open(), /后台一直没有回答/)
  assert.deepEqual(await app.client.get('backend'), backend)
  await app.verify()
})
