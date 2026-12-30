import assert from 'node:assert/strict'
import { rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { alive, processes, signal, type Identity } from '../src/index.ts'
import { suite, until } from './helpers.ts'
import { verifyExit, history, now } from './trace.ts'

type App = Awaited<ReturnType<typeof suite>>
const orders = ['交接无人接', '新旧都崩', '没人接', '强制退出', '先接后断', '没说交接', '先断后接', '旧看守接回'] as const
type Order = typeof orders[number]

function hold(app: App, event: string) {
  const path = join(app.config.root, event + '.hold')
  writeFileSync(path, '')
  return () => rmSync(path)
}

function checkAlive(targets: Identity[]) {
  const rows = processes()
  assert.ok(targets.every(target => alive(target, rows)))
}

async function expires(app: App, retained: Identity[], waitMs: number, since: number) {
  await delay(waitMs)
  await until(app.empty, 10_000)
  const events = history(app.config.root)
  for (const target of retained) verifyExit(events, target, since, waitMs)
  assert.equal(app.empty(), true)
}

async function initial(app: App) {
  await app.client.stop('host')
  hold(app, 'before-claim')
  const pending = app.client.start('host', app.spec('host')).catch((error: Error) => error)
  await until(() => history(app.config.root).some(row => row.event === 'before-claim'))
  const newHost = await until(() => app.events().filter(row => row.event === 'start' && row.name === 'host')[1])
  assert.ok(newHost.shell)
  assert.ok(signal(app.guard, 'SIGKILL'))
  assert.ok(await pending instanceof Error)
  const born = history(app.config.root).find(row => row.event === 'worker.ts' && row.pid === newHost.identity.pid)!
  await expires(app, [newHost.identity, newHost.shell], 10_000, born.at)
}

async function transfer(app: App, order: Order) {
  const { root } = app.config
  const zsh = app.events().find(row => row.shell)!.shell!
  const retained = [app.host, app.service, zsh]
  const beforeClaim = order === '交接无人接' || order === '先断后接'
  const stage = beforeClaim ? 'after-open' : 'before-commit'
  const release = hold(app, stage)
  if (order === '没说交接') writeFileSync(join(root, 'drop-handover'), '')
  const opening = app.launch({ ...app.config, version: 'b' }).catch((error: Error) => error)
  const next = await until(() => history(root).find(row => row.event === stage))
  assert.notEqual(next.pid, app.guard.pid)
  const claims = history(root).filter(row => row.pid === next.pid && row.event === 'after-claim')
  assert.equal(claims.length, beforeClaim ? 0 : 2)
  assert.equal(history(root).filter(row => row.event === 'dropped-handover').length, order === '没说交接' ? 2 : 0)
  const oldLostAt = now()
  checkAlive(retained)
  if (beforeClaim || order === '新旧都崩') {
    assert.ok(signal(app.guard, 'SIGKILL'))
    await until(() => !alive(app.guard))
    checkAlive(retained)
  }
  if (order === '交接无人接' || order === '新旧都崩') {
    const lostAt = beforeClaim ? oldLostAt : now()
    checkAlive([next])
    assert.ok(signal(next, 'SIGKILL'))
    assert.ok(await opening instanceof Error)
    return expires(app, retained, 60_000, lostAt)
  }
  let owner = app.client
  let leader: Identity = app.guard
  if (order === '旧看守接回') {
    assert.ok(signal(next, 'SIGKILL'))
    assert.ok(await opening instanceof Error)
    await until(() => history(root).filter(row => row.pid === app.guard.pid && row.event === 'after-settled').length === 2)
    // The old guard starts its backend only after telling the workers.
    await until(() => app.client.get('backend'))
  } else {
    release()
    const result = await opening
    assert.ok(!(result instanceof Error))
    assert.equal(result.state, 'updated')
    assert.equal(result.guard.pid, next.pid)
    owner = result.client
    leader = result.guard
    await until(() => !alive(app.guard))
    assert.equal(history(root).filter(row => row.pid === leader.pid && row.event === 'after-settled').length, 2)
  }
  checkAlive([...retained, leader])
  assert.deepEqual(await owner.get('host'), app.host)
  assert.deepEqual(await owner.get('service'), app.service)
  const backend = await owner.get('backend')
  assert.ok(backend && alive(backend) && !alive(app.backend))
  await owner.quit()
  await until(app.empty)
  assert.equal(app.events().filter(row => row.event === 'stopped' && row.name === 'host').length, 1)
}

async function run(t: TestContext, order: Order) {
  const app = await suite(t)
  if (order === '没人接') return initial(app)
  if (order === '强制退出') {
    assert.ok(signal(app.guard, 'SIGKILL'))
    return until(app.empty, 6000)
  }
  await transfer(app, order)
}

const repeats = 20
test('真实看守与三个进程的八种交接', { concurrency: 8 }, async (t) => {
  const cases = orders.flatMap(order => Array.from({ length: repeats }, (_, i) =>
    t.test(`${order} ${i + 1}`, { timeout: 85_000 }, async (child) => { await run(child, order) })))
  await Promise.all(cases)
})

test('提交后还没通知交接结束就杀掉新看守，终端和服务等满六十秒再收尾', { timeout: 85_000 }, async (t) => {
  const app = await suite(t)
  const { root } = app.config
  const shell = app.events().find(row => row.shell)!.shell!
  const retained = [app.host, app.service, shell]
  hold(app, 'before-settled')
  const opening = assert.rejects(app.launch({ ...app.config, version: 'b' }))
  const next = await until(() => history(root).find(row => row.event === 'before-settled'))
  await until(() => !alive(app.guard))
  const events = history(root).filter(row => row.pid === next.pid).map(row => row.event)
  assert.ok(events.includes('after-commit'))
  assert.ok(!events.includes('after-settled'))
  checkAlive([next, ...retained])
  const lostAt = now()
  assert.ok(signal(next, 'SIGKILL'))
  await opening
  await expires(app, retained, 60_000, lostAt)
  assert.equal(app.events().filter(row => row.name === 'backend' && row.event === 'start').length, 1)
})
