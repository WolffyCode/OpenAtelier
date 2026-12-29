import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { alive, signal } from '../src/index.ts'
import { suite, until } from './helpers.ts'

test('同名只起一个，双击唤醒，退出先停服务再停后台', async (t) => {
  const app = await suite(t)
  assert.equal(app.state, 'started')
  assert.deepEqual(await app.client.start('host', app.spec('host')), app.host)
  assert.equal(await app.client.get('absent'), null)
  const again = await app.launch()
  assert.ok(again.state === 'focused')
  assert.deepEqual(again.guard, app.guard)
  assert.equal(app.events().filter(row => row.event === 'opened').length, 2)
  const reply = { backend: app.backend, secret: 'reply-' + app.key }
  assert.deepEqual([app.reply, again.reply], [reply, reply])
  assert.equal(app.events().filter(row => row.event === 'start').length, 3)
  const run = join(app.config.root, 'run', 'guard')
  const sockets = readdirSync(run).filter(name => name.endsWith('.sock'))
  assert.equal(sockets.length, 4)
  for (const name of sockets) assert.equal(statSync(join(run, name)).mode & 0o777, 0o600)
  for (const target of [app.guard, app.backend, app.host, app.service]) {
    const cmd = execFileSync('/bin/ps', ['-ww', '-p', String(target.pid), '-o', 'command='], { encoding: 'utf8' })
    assert.ok(!cmd.includes(app.key) && !cmd.includes('bootstrap-'))
  }
  assert.equal(signal({ ...app.host, started: 'other' }, 'SIGKILL'), false)
  assert.ok(alive(app.host))
  assert.deepEqual(await app.client.get('host'), app.host)
  await app.client.quit()
  await until(app.empty)
  assert.deepEqual(app.events().filter(row => row.event === 'stop').map(row => row.name).sort(), ['backend', 'host', 'service'])
  assert.equal(app.events().at(-1)?.name, 'backend')
})

test('三次崩溃停手，重新双击再试，登录接着用，环境不进日志', async (t) => {
  const app = await suite(t)
  const { client, config } = app
  let backend = app.backend
  for (let n = 1; n <= 3; n++) {
    assert.ok(signal(backend, 'SIGKILL'))
    if (n === 3) break
    backend = await until(async () => {
      const next = await client.get('backend')
      return next && next.pid !== backend.pid ? next : null
    })
    assert.deepEqual(await client.get('host'), app.host)
    assert.deepEqual(await client.get('service'), app.service)
  }
  await until(async () => (await client.get('backend')) === null)
  await delay(300)
  assert.equal(await client.get('backend'), null)
  const log = readFileSync(join(config.root, 'logs', 'guard.log'), 'utf8')
  assert.ok(!log.includes(app.key) && !log.includes('bootstrap-') && log.includes('三次'))
  const fail = join(config.root, 'fail')
  writeFileSync(fail, '')
  await assert.rejects(app.launch(), /oa:error.denied/)
  rmSync(fail)
  await app.launch()
  assert.deepEqual(app.events().filter(row => row.name === 'backend' && row.event === 'start').map(row => row.mode),
    ['fresh', 'resume', 'resume', 'resume', 'resume'])
  const afterFailure = readFileSync(join(config.root, 'logs', 'guard.log'), 'utf8')
  assert.match(afterFailure, /backend.*oa:error.denied/)
  assert.ok(!afterFailure.includes(app.key))
  await client.stop('service')
  assert.equal(await client.get('service'), null)
})

test('确认退出同时强杀后台不重启', async (t) => {
  const app = await suite(t)
  await app.client.quit()
  assert.ok(signal(app.backend, 'SIGKILL'))
  await until(app.empty)
  assert.equal(app.events().filter(row => row.name === 'backend' && row.event === 'start').length, 1)
})

for (const name of ['SIGKILL', 'SIGINT', 'SIGHUP', 'SIGTERM'] as const) {
  test(`看守收到 ${name}，重扫无遗留`, async (t) => {
    const app = await suite(t)
    assert.ok(signal(app.guard, name))
    await until(app.empty)
  })
}

test('更新取消、失败接回、成功接手', async (t) => {
  const app = await suite(t)
  const next = { ...app.config, version: 'b' }
  const cancel = join(next.root, 'cancel')
  writeFileSync(cancel, '')
  assert.equal((await app.launch(next)).state, 'cancelled')
  assert.equal(app.events().filter(row => row.event === 'opened').length, 1)
  assert.deepEqual(await app.client.get('backend'), app.backend)
  rmSync(cancel)
  await assert.rejects(app.launch({ ...next, backend: { ...next.backend, program: join(next.root, 'missing') } }))
  await until(() => app.client.get('backend'))
  assert.ok(app.events().some(row => row.event === 'rollback'))
  assert.deepEqual(await app.client.get('host'), app.host)
  const mute = join(next.root, 'mute')
  writeFileSync(mute, '')
  await assert.rejects(app.launch(next), /oa:error.mute/)
  await until(() => app.events().filter(row => row.event === 'rollback').length === 2)
  assert.deepEqual(await app.client.get('host'), app.host)
  rmSync(mute)
  const updated = await app.launch(next)
  try {
    assert.ok(updated.state === 'updated')
    assert.deepEqual(updated.reply, { backend: await updated.client.get('backend'), secret: 'reply-' + app.key })
    const log = readFileSync(join(next.root, 'logs', 'guard.log'), 'utf8')
    assert.ok(!log.includes(app.key))
    await until(() => !alive(app.guard))
    assert.deepEqual(await updated.client.get('host'), app.host)
    assert.deepEqual(await updated.client.get('service'), app.service)
  } finally {
    await updated.client.quit()
  }
  await until(app.empty)
})

test('只有后台自身收到退出信号时重启；其他进程退出后由后台重开', async (t) => {
  const app = await suite(t)
  assert.ok(signal(app.backend, 'SIGTERM'))
  await until(async () => {
    const next = await app.client.get('backend')
    return next && next.pid !== app.backend.pid
  })
  assert.ok(signal(app.service, 'SIGINT'))
  await until(async () => !(await app.client.get('service')))
  const ids = await Promise.all([1, 2].map(() => app.client.start('service', app.spec('service'))))
  assert.deepEqual(ids[0], ids[1])
  assert.notDeepEqual(ids[0], app.service)
  await app.client.quit()
  await until(app.empty)
})

test('崩溃时间窗在六万毫秒处滑动，手工重试清零', async () => {
  const { Crashes } = await import('../src/supervisor.ts')
  const crashes = new Crashes()
  assert.equal(crashes.record(0), false)
  assert.equal(crashes.record(59_999), false)
  assert.equal(crashes.record(60_000), false)
  assert.equal(crashes.record(60_001), true)
  crashes.reset()
  assert.equal(crashes.record(60_002), false)
})

test('同一数据根经软链接启动不能替换正在使用的登记', async (t) => {
  const { symlinkSync } = await import('node:fs')
  const app = await suite(t)
  const alias = join(app.config.root, 'alias')
  symlinkSync(app.config.root, alias)
  const opened = await app.launch({ ...app.config, root: alias })
  assert.deepEqual(opened.guard, app.guard)
  assert.equal(opened.state, 'focused')
  assert.equal(app.events().filter(row => row.name === 'backend' && row.event === 'start').length, 1)
})
