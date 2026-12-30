import assert from 'node:assert/strict'
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { alive, guardClient, signal, waitForEmpty } from '../src/index.ts'
import { suite, until } from './helpers.ts'
import { running } from './survival.ts'
import { history } from './trace.ts'

test('接上终端再提交，提交后才起新版后台；连续换两次，原终端逐个计数', async (t) => {
  const app = await running(t)
  let previous = app.guard
  for (const version of ['b', 'c']) {
    const result = await app.open(version)
    assert.equal(result.state, 'updated')
    assert.equal(result.reply, app.shell.pid)
    await until(() => !alive(previous))
    const events = history(app.root).filter(item => item.pid === result.guard.pid).map(item => item.event)
    const commit = events.indexOf('after-commit')
    assert.ok(events.indexOf('after-claim') >= 0 && events.indexOf('after-claim') < commit)
    assert.ok(events.indexOf('after-settled') > commit)
    assert.ok(events.lastIndexOf('after-claim') > events.indexOf('after-settled'))
    await app.verify(version, result.guard)
    previous = result.guard
  }
})

test('提交后后台连续三次起不来，不退回旧版，再双击只重起后台', async (t) => {
  const app = await running(t)
  app.fail('error')
  const kept = { code: 'oa:launch.kept', message: /新版没起来，终端里的程序还在跑，再双击一次试试/ }
  await assert.rejects(app.open('b'), kept)
  const next = app.owner()
  assert.notEqual(next.pid, app.guard.pid)
  await until(() => !alive(app.guard))
  const client = guardClient(next.path)
  for (let i = 0; i < 2; i++) {
    await assert.rejects(app.open('b'), kept)
    assert.deepEqual(app.owner(), next)
    assert.equal(await client.get('backend'), null)
    assert.deepEqual(await client.get('terminal:counter'), app.host)
  }
  assert.deepEqual(app.attempts(), ['error', 'error', 'error'])
  await app.verify('b', next)
})

test('提交前杀掉候选，旧看守重新接回终端和后台，还能再换', async (t) => {
  const app = await running(t)
  await app.interrupt()
  await until(() => app.settled())
  await until(() => app.client.get('backend'))
  await app.verify()
  const next = await app.open('b')
  assert.equal(next.state, 'updated')
  await app.verify('b', next.guard)
})

test('提交且交接结束后强杀新看守，旧看守不复活，终端按失去看守收尾', async (t) => {
  const app = await running(t)
  await app.interrupt('after-settled')
  assert.ok(await waitForEmpty(async () => !alive(app.guard) && !alive(app.host) && !alive(app.shell), 8000))
  assert.deepEqual(app.attempts(), [])
  const next = await app.open('b')
  assert.equal(next.state, 'started')
  assert.notEqual(next.reply, app.shell.pid)
})

test('第二个终端进程在通知交接结束时退出，不影响第一个', async (t) => {
  const app = await running(t)
  const spare = await app.client.start('terminal:spare', {
    program: join(import.meta.dirname, '../../terminal/src/host/worker.ts'), args: ['spare'], input: null, env: {},
  })
  const hold = join(app.root, 'settle-2.hold')
  writeFileSync(hold, '')
  const opening = app.open('b')
  await until(() => history(app.root).some(item => item.event === 'settle-2'))
  assert.ok(signal(spare, 'SIGKILL'))
  await until(() => !alive(spare))
  rmSync(hold)
  const result = await opening
  assert.equal(result.state, 'updated')
  assert.equal(await guardClient(result.guard.path).get('terminal:spare'), null)
  await app.verify('b', result.guard)
})

test('换包或登记读不到时，不起任何新进程；已有的仍可用，双击新版可接手', async (t) => {
  const app = await suite(t)
  await app.client.quit()
  await until(app.empty)
  const file = join(app.config.root, 'release.json')
  const installed = { file, content: 'build-a' }
  const old = { ...app.config, installed }
  const replaced = { code: 'oa:launch.replaced', message: '程序已经换成新版，请重新打开' }
  await assert.rejects(app.launch(old), replaced)
  writeFileSync(file, installed.content)
  const opened = await app.launch(old)
  const host = await opened.client.start('host', app.spec('host'))
  const backend = await opened.client.get('backend')
  assert.ok(backend)
  rmSync(file)
  await assert.rejects(opened.client.start('missing', app.spec('missing')), replaced)
  writeFileSync(file, 'build-b')
  assert.deepEqual(await opened.client.start('host', app.spec('host')), host)
  await assert.rejects(opened.client.start('other', app.spec('other')), replaced)
  const started = () => app.events().filter(row => row.event === 'start').length
  const before = started()
  assert.ok(signal(backend, 'SIGKILL'))
  const log = join(app.config.root, 'logs', 'guard.log')
  await until(() => existsSync(log) && readFileSync(log, 'utf8').includes('停止重启'))
  assert.equal(started(), before)
  assert.match(readFileSync(log, 'utf8'), /程序已经换成新版/)
  assert.ok(alive(host))
  const next = await app.launch({ ...app.config, version: 'b', installed: { file, content: 'build-b' } })
  assert.equal(next.state, 'updated')
  assert.deepEqual(await next.client.get('host'), host)
})
