import assert from 'node:assert/strict'
import test from 'node:test'
import { alive, signal } from '../src/index.ts'
import { until } from './helpers.ts'
import { running } from './survival.ts'

test('每次启动都卡到真实 60 秒期限，原看守和计数终端不退出', async (t) => {
  const app = await running(t)
  app.fail('hang')
  assert.ok(signal(app.original, 'SIGKILL'))
  // A single startup timeout consumes the whole rolling crash window.
  await until(() => app.attempts().length >= 3 || app.log().includes('停止重启'), 140_000)
  assert.equal(app.log().match(/后台重启失败：.*启动超过 60 秒/g)?.length, 2)
  assert.equal(await app.client.get('backend'), null)
  t.diagnostic(`两次超时后：${app.attempts().join(',')}，停止重启=${app.log().includes('停止重启')}`)
  assert.ok(alive(app.guard))
  await app.verify()
})
