import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { alive, identity, signal } from '../src/index.ts'
import { suite, until } from './helpers.ts'
import { history, now } from './trace.ts'

async function scenario(t: TestContext) {
  const app = await suite(t)
  const { root } = app.config
  const next = { ...app.config, version: 'b' }
  const events = (event: string) => history(root).filter(row => row.event === event)
  const seen = (event: string) => until(() => events(event).at(-1))
  function hold(event: string) {
    const path = join(root, event + '.hold')
    writeFileSync(path, '')
    return () => rmSync(path, { force: true })
  }
  return { ...app, root, next, hold, eventsOf: events, seen }
}

function outcome<T>(promise: Promise<T>) {
  return promise.catch((error: Error) => error)
}

async function deadline<T>(promise: Promise<T>, ms: number) {
  const timeout = Promise.withResolvers<never>()
  const timer = setTimeout(() => timeout.reject(new Error('操作没有按时结束')), ms)
  try { return await Promise.race([promise, timeout.promise]) } finally { clearTimeout(timer) }
}

test('A 两个更新只问一次，提交后旧看守不再拥有任何进程', async (t) => {
  const app = await scenario(t)
  const release = app.hold('update')
  const update = outcome(app.launch(app.next))
  await app.seen('update')
  const repeated = outcome(app.launch(app.next))
  try {
    const result = await deadline(repeated, 1500)
    assert.ok(result instanceof Error && result.message.includes('正在更新'))
  } finally { release() }
  const next = await update
  assert.ok(!(next instanceof Error))
  assert.equal(app.eventsOf('update').length, 1)
  await until(() => !alive(app.guard), 2000)
  assert.deepEqual(await next.client.get('host'), app.host)
  await next.client.quit()
})

test('新后台一直不答，十秒后退回旧的，正在跑的进程不断', async (t) => {
  const app = await scenario(t)
  const release = app.hold('opened')
  await assert.rejects(app.launch(app.next), /一直没有回答/)
  release()
  await until(() => app.events().some(row => row.event === 'rollback'))
  assert.deepEqual(await app.client.get('host'), app.host)
  assert.equal((await app.launch()).state, 'focused')
})

for (const updating of [false, true]) {
  test(`B 关掉启动窗口不影响${updating ? '交接' : '首次启动'}`, async (t) => {
    const app = await scenario(t)
    if (!updating) {
      await app.client.quit()
      await until(app.empty)
    }
    const event = updating ? 'update' : 'backend-start'
    const release = app.hold(event)
    const window = spawn(process.execPath, [join(import.meta.dirname, 'window.ts')], {
      stdio: ['pipe', 'ignore', 'ignore'], env: app.config.backend.env,
    })
    const launcher = identity(window.pid!)
    window.stdin.end(JSON.stringify(app.next))
    await app.seen(event)
    const next = app.eventsOf('daemon.ts').at(-1)!
    assert.ok(signal(launcher, 'SIGKILL'))
    await until(() => !alive(launcher))
    release()
    await until(() => app.events().filter(row => row.event === 'start' && row.name === 'backend').length === 2)
    await delay(300)
    assert.ok(alive(next))
    if (updating) assert.ok(alive(app.host) && alive(app.service))
  })
}

test('C 启动 11 秒不算失联', async (t) => {
  const app = await scenario(t)
  const slow = await app.client.start('slow', app.spec('slow'))
  assert.ok(alive(slow))
})

test('D 正在退出时再次启动，等原看守退出', async (t) => {
  const app = await scenario(t)
  const release = app.hold('host-stop')
  await app.client.quit()
  await app.seen('host-stop')
  const opening = outcome(app.launch())
  await until(() => app.eventsOf('daemon.ts').length === 2)
  await delay(100)
  release()
  const result = await opening
  assert.ok(!(result instanceof Error))
  assert.equal(result.state, 'started')
  assert.ok(!alive(app.guard))
})

test('E 新看守接过进程时旧看守收到退出信号，只执行一次完整收尾', async (t) => {
  const app = await scenario(t)
  const release = app.hold('backend-start')
  const next = outcome(app.launch(app.next))
  await app.seen('backend-start')
  signal(app.guard, 'SIGTERM')
  await delay(100)
  release()
  await next
  await until(app.empty, 7000)
  for (const name of ['service', 'host']) {
    assert.equal(app.events().filter(row => row.name === name && row.event === 'stopped').length, 1)
  }
})

test('F 看守消失、收尾卡住，外壳自己在 5 秒时退出', async (t) => {
  const app = await scenario(t)
  app.hold('host-stop')
  signal(app.guard, 'SIGKILL')
  const stop = await app.seen('host-stop')
  await until(() => !alive(app.host), 6500)
  assert.ok(now() - stop.at >= 4900)
})

test('G 崩溃逐个记录信号，启动错误只透出代码', async (t) => {
  const app = await scenario(t)
  signal(app.backend, 'SIGKILL')
  signal(app.host, 'SIGTERM')
  await until(() => app.events().filter(row => row.name === 'backend' && row.event === 'start').length === 2)
  const file = join(app.root, 'logs', 'guard.log')
  assert.ok(existsSync(file))
  const log = () => readFileSync(file, 'utf8')
  assert.match(log(), /backend.*SIGKILL/)
  assert.match(log(), /host.*SIGTERM/)
  writeFileSync(join(app.root, 'fail'), '')
  await assert.rejects(app.client.start('other', app.spec('other')), /oa:error.denied/)
  await app.client.quit()
  await until(app.empty)
  assert.match(log(), /other.*oa:error.denied/)
  assert.ok(!log().includes(app.key) && !log().includes('bootstrap-'))
})

test('回滚接回途中收到退出信号，不再起后台', async (t) => {
  const app = await scenario(t)
  const event = `before-${app.guard.pid}-claim`
  const release = app.hold(event)
  const opening = outcome(app.launch({ ...app.next, backend: { ...app.next.backend, program: join(app.root, 'missing') } }))
  await app.seen(event)
  signal(app.guard, 'SIGTERM')
  await delay(100)
  release()
  await opening
  await until(app.empty, 6500)
  assert.equal(app.events().filter(row => row.name === 'backend' && row.event === 'start').length, 1)
})

test('停止期间占名，同名启动等原进程退出', async (t) => {
  const app = await scenario(t)
  const release = app.hold('service-stop')
  const stopped = outcome(app.client.stop('service'))
  await app.seen('service-stop')
  const other = outcome(app.client.start('service', app.spec('service')))
  assert.deepEqual(await app.client.get('service'), app.service)
  await delay(200)
  assert.equal(app.events().filter(row => row.name === 'service' && row.event === 'start').length, 1)
  release()
  await stopped
  const result = await other
  assert.ok(!(result instanceof Error) && alive(result) && !alive(app.service))
})

test('重复停与整机退出共同等待原收尾，后台最后退出', async (t) => {
  const app = await scenario(t)
  const release = app.hold('host-stop')
  const first = outcome(app.client.stop('host'))
  await app.seen('host-stop')
  const second = outcome(app.client.stop('host').then(() => !alive(app.host)))
  await app.client.quit()
  await delay(250)
  assert.ok(alive(app.backend))
  release()
  assert.equal(await second, true)
  await first
  await until(app.empty)
  const names = app.events().filter(row => row.event === 'stopped').map(row => row.name)
  assert.equal(names.at(-1), 'backend')
  assert.equal(names.filter(name => name === 'host').length, 1)
})

for (const name of ['pending', 'backend']) {
  test(`${name} 启动卡住时退出不等启动完成`, async (t) => {
    const app = await scenario(t)
    app.hold(name + '-start')
    if (name === 'pending') void outcome(app.client.start(name, app.spec(name)))
    else signal(app.backend, 'SIGKILL')
    await app.seen(name + '-start')
    await app.client.quit()
    await until(app.empty, 6500)
  })
}

test('看守先死，未报到的子进程仍在时不许提前报空', async (t) => {
  const app = await scenario(t)
  const release = app.hold('pending-before-start')
  void outcome(app.client.start('pending', app.spec('pending')))
  const pending = await app.seen('pending-before-start')
  assert.equal(pending.parent, app.guard.pid)
  assert.ok(app.eventsOf('spawned').some(row => row.pid === pending.pid && row.started === pending.started))
  signal(app.guard, 'SIGKILL')
  await until(() => !alive(app.guard) && !alive(app.backend) && !alive(app.host) && !alive(app.service))
  if (alive(pending)) assert.equal(app.empty(), false)
  release()
  await until(app.empty)
  assert.ok(!alive(pending))
})

test('交接前候选崩溃，下一次启动清除它的临时地址', async (t) => {
  const app = await scenario(t)
  const release = app.hold('update')
  const opening = outcome(app.launch(app.next))
  await app.seen('update')
  const candidate = app.eventsOf('daemon.ts').at(-1)!
  assert.notEqual(candidate.pid, app.guard.pid)
  const { readdirSync } = await import('node:fs')
  const run = join(app.root, 'run', 'guard')
  const stale = readdirSync(run).find(name => name.endsWith('.pending'))!
  assert.ok(stale)
  signal(candidate, 'SIGKILL')
  assert.ok(await opening instanceof Error)
  release()
  await until(() => app.eventsOf('after-update').length)
  await app.launch()
  assert.ok(!existsSync(join(run, stale)) && !existsSync(join(run, stale.slice(0, -8))))
  assert.deepEqual(await app.client.get('host'), app.host)
})
