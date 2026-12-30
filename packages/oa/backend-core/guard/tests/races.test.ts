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
  const restarted = () => until(async () => {
    const current = await app.client.get('backend')
    return current && current.pid !== app.backend.pid
  })
  return { ...app, root, next, hold, eventsOf: events, seen, restarted }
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
    assert.equal((result as NodeJS.ErrnoException).code, 'oa:launch.busy')
  } finally { release() }
  const next = await update
  assert.ok(!(next instanceof Error))
  assert.equal(app.eventsOf('update').length, 1)
  await until(() => !alive(app.guard), 2000)
  assert.deepEqual(await next.client.get('host'), app.host)
  await next.client.quit()
})

const timeoutRefusal = {
  code: 'oa:launch.unresponsive',
  message: '后台没有回应，先不换新版。等一会儿再试一次；一直这样，可以仍然换新版，还没存的改动可能会丢，终端不受影响。',
}

const noAnswer = { code: 'oa:launch.unsaved', message: '后台没有回应，先不换新版。等一会儿再试一次。' }

test('旧后台存画布时崩溃，原看守保留终端，等明确重试才交接', async (t) => {
  const app = await scenario(t)
  const release = app.hold('update')
  const refused = assert.rejects(app.launch(app.next), noAnswer)
  await app.seen('update')
  assert.ok(signal(app.backend, 'SIGKILL'))
  await refused
  assert.ok(alive(app.guard))
  assert.deepEqual(await app.client.get('host'), app.host)
  release()
  await app.restarted()
  const next = await app.launch(app.next)
  assert.equal(next.state, 'updated')
  assert.deepEqual(await next.client.get('host'), app.host)
})

test('旧后台保存连接断开且收尾卡住，拒绝交接，原看守继续负责终端', async (t) => {
  const app = await scenario(t)
  const release = app.hold('backend-stop')
  const disconnect = join(app.root, 'disconnect-replace')
  writeFileSync(disconnect, '')
  await assert.rejects(app.launch({ ...app.next, allowUnresponsive: true }), noAnswer)
  assert.ok(alive(app.guard))
  assert.deepEqual(await app.client.get('host'), app.host)
  rmSync(disconnect)
  release()
  await app.restarted()
  const next = await app.launch(app.next)
  assert.equal(next.state, 'updated')
  assert.deepEqual(await next.client.get('host'), app.host)
})

test('旧后台不回答换版请求，满十秒拒绝，迟到的成功不能代替下一次保存', async (t) => {
  const app = await scenario(t)
  const release = app.hold('update')
  const start = now()
  await assert.rejects(deadline(app.launch(app.next), 20_000), timeoutRefusal)
  assert.ok(now() - start >= 10_000)
  assert.ok(alive(app.guard))
  assert.deepEqual(await app.client.get('backend'), app.backend)
  assert.deepEqual(await app.client.get('host'), app.host)
  release()
  const opened = await app.launch(app.next)
  assert.equal(app.events().filter(row => row.event === 'update').length, 2)
  assert.equal(opened.state, 'updated')
  assert.deepEqual(await opened.client.get('host'), app.host)
})

test('提交后新后台一直不答，十秒后报保留，双击仍由新看守回答', async (t) => {
  const app = await scenario(t)
  const release = app.hold('opened')
  await assert.rejects(app.launch(app.next), { code: 'oa:launch.kept', message: /新版没起来.*终端.*一直没有回答/ })
  release()
  const opened = await app.launch(app.next)
  assert.equal(opened.state, 'focused')
  assert.ok(!alive(app.guard))
  assert.deepEqual(await opened.client.get('host'), app.host)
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
  const release = app.hold('before-commit')
  const next = outcome(app.launch(app.next))
  await app.seen('before-commit')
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
  app.hold('before-commit')
  const opening = outcome(app.launch(app.next))
  const candidate = await app.seen('before-commit')
  assert.ok(signal(candidate, 'SIGKILL'))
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

test('接手只等指定服务，查进程仍立即返回正在停的那个', async (t) => {
  const app = await scenario(t)
  const release = app.hold('service-stop')
  const stopped = app.client.stop('service')
  await app.seen('service-stop')
  let answered = false
  const takeover = app.client.settled('service').then((worker) => { answered = true; return worker })
  try {
    assert.deepEqual(await deadline(app.client.get('service'), 1000), app.service)
    assert.deepEqual(await deadline(app.client.settled('host'), 1000), app.host)
    await delay(100)
    assert.equal(answered, false)
  } finally { release() }
  await stopped
  assert.equal(await takeover, null)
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
  await until(() => app.eventsOf('after-replace').length)
  await app.launch()
  assert.ok(!existsSync(join(run, stale)) && !existsSync(join(run, stale.slice(0, -8))))
  assert.deepEqual(await app.client.get('host'), app.host)
})

test('仍然换新版只对这次后台满十秒没回答有效，保留原终端和里面的 shell', async (t) => {
  const app = await scenario(t)
  const shell = app.events().find(row => row.name === 'host')?.shell
  assert.ok(shell && alive(shell))
  assert.ok(signal(app.backend, 'SIGSTOP'))
  try {
    await assert.rejects(app.launch(app.next), timeoutRefusal)
    assert.deepEqual(await app.client.get('backend'), app.backend)
    assert.ok(alive(shell))
    const start = now()
    const next = await app.launch({ ...app.next, allowUnresponsive: true })
    assert.ok(now() - start >= 10_000)
    assert.equal(next.state, 'updated')
    assert.ok(!alive(app.backend))
    assert.deepEqual(await next.client.get('host'), app.host)
    assert.ok(alive(shell))
    assert.deepEqual(await next.client.get('service'), app.service)
  } finally {
    if (alive(app.backend)) signal(app.backend, 'SIGCONT')
  }
})

test('仍然换新版不能越过窗口没保存或窗口没回应', async (t) => {
  const app = await scenario(t)
  for (const reason of ['有一个浏览器窗口的改动没存上', '有一个客户端窗口没有回应']) {
    writeFileSync(join(app.root, 'refusal'), reason)
    await assert.rejects(app.launch({ ...app.next, allowUnresponsive: true }), { code: 'oa:launch.unsaved', message: reason })
    assert.deepEqual(await app.client.get('backend'), app.backend)
    assert.deepEqual(await app.client.get('host'), app.host)
  }
})
