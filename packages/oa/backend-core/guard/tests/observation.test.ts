import assert from 'node:assert/strict'
import { join } from 'node:path'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { signal } from '../src/index.ts'
import { suite, until } from './helpers.ts'

test('只将上一次同名程序的意外退出身份和时间交给下一任，其他名字和新看守没有', async (t) => {
  const app = await suite(t)
  const latest = (name: string) => JSON.parse(readFileSync(join(app.config.root, name + '.exit'), 'utf8'))
  assert.equal(latest('host'), null)
  const before = Date.now() * 1000
  assert.ok(signal(app.host, 'SIGKILL'))
  await until(() => app.client.get('host').then(value => value === null))
  await app.client.start('other', app.spec('other'))
  assert.equal(latest('other'), null)
  const second = await app.client.start('host', app.spec('host'))
  const { pid, started, observedAt } = latest('host')
  assert.deepEqual({ pid, started }, app.host)
  assert.ok(observedAt >= before && observedAt <= Date.now() * 1000)
  assert.ok(second.pid !== pid)
  await app.client.stop('host')
  await app.client.start('host', app.spec('host'))
  assert.equal(latest('host'), null)
  await app.client.quit()
  await until(app.empty)
  const next = await app.launch()
  await next.client.start('host', app.spec('host'))
  assert.equal(latest('host'), null)
})
