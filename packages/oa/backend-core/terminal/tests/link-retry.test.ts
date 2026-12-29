import assert from 'node:assert/strict'
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { alive, signal } from '@openatelier/backend-core-guard'
import { readEndpoints } from '../src/host/records.ts'
import { linkFixture, until } from './link-fixture.ts'

function attempts(directory: string) {
  const file = join(directory, 'attempts')
  return existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n').length : 0
}

test('automatic close retries without another save and never exposes a closing ID, even on timeout', async (t) => {
  const app = await linkFixture(t)
  const link = await app.open('one', ['once', 'always'])
  const once = app.options('once')
  const always = app.options('always')
  const deny = join(always.cwd, 'deny-close')
  await link.create(once)
  await link.create(always)
  const first = await app.shell(once.id)
  const second = await app.shell(always.id)
  writeFileSync(join(once.cwd, 'fail-once'), '')
  writeFileSync(deny, '')
  const visible: string[] = []
  const unsubscribe = link.subscribe(() => {
    visible.push(...link.getSnapshot().map(item => item.id), ...link.interrupted().map(item => item.id))
  })
  try {
    const start = performance.now()
    await app.save([])
    await until(() => attempts(once.cwd) > 0 && attempts(always.cwd) > 0, 10_000)
    await app.empty(first)
    assert.equal(attempts(once.cwd), 2)
    assert.ok(alive(second))
    const log = join(app.root, 'logs', 'terminal.log')
    await until(() => existsSync(log) && readFileSync(log, 'utf8').includes('收尾超时'), 6500)
    assert.ok(performance.now() - start >= 12_900)
    assert.equal(readFileSync(log, 'utf8').match(/收尾超时/g)?.length, 1)
    const count = attempts(always.cwd)
    assert.ok(count > 1)
    await delay(150)
    assert.equal(attempts(always.cwd), count)
    assert.deepEqual(visible, [])
    assert.deepEqual((await readEndpoints(app.root))[0]?.ids, [])
    unsubscribe()
    rmSync(deny)
    const replacement = await link.create(always)
    const live = await app.shell(always.id, 2)
    assert.notEqual(second.pid, live.pid)
    assert.equal(replacement.state, 'running')
    assert.deepEqual(link.getSnapshot(), [replacement])
  } finally {
    rmSync(deny, { force: true })
    if (alive(second)) signal(second, 'SIGKILL')
  }
})

test('guard shutdown retries a first failure without any save or follow-up request', async (t) => {
  const app = await linkFixture(t)
  const link = await app.open('one', ['exit'])
  const options = app.options('exit')
  await link.create(options)
  const shell = await app.shell('exit')
  writeFileSync(join(options.cwd, 'fail-once'), '')
  await app.quit()
  assert.equal(attempts(options.cwd), 2)
  await app.empty(shell)
})
