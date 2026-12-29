import assert from 'node:assert/strict'
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { TestContext } from 'node:test'
import { alive, guardClient, identity, launchGuard, processes, signal, waitForEmpty, type Launch } from '../src/index.ts'
import { observeLaunch } from './birth.ts'
import { temporary, until } from './helpers.ts'
import { history } from './trace.ts'

export async function running(t: TestContext) {
  const { root, env } = temporary()
  const backend = { program: join(import.meta.dirname, '../../terminal/tests/guard-backend.ts'), args: [], env, input: null }
  const config: Launch = { root, version: 'a', versions: {}, backend }
  const open = (options = config) => observeLaunch(root, () => launchGuard(options))
  writeFileSync(join(root, '.zshrc'), 'unset HISTFILE\nPROMPT="READY> "\n')
  const first = await open()
  assert.ok(first.state === 'started' && typeof first.reply === 'number')
  const { guard } = first
  const shell = identity(first.reply)
  const client = guardClient(guard.path)
  const host = await client.get('terminal:counter')
  const original = await client.get('backend')
  assert.ok(host && original)
  const fault = join(root, 'fault')
  const release = () => rmSync(fault, { force: true })
  const hold = join(root, 'before-commit.hold')
  const read = (file: string) => existsSync(join(root, file)) ? readFileSync(join(root, file), 'utf8') : ''
  const count = () => read('counts').trim().split('\n')
  const attempts = () => read('attempts').split('\n').filter(Boolean)
  const log = () => read('logs/guard.log')
  const settled = () => history(root).some(row => row.pid === guard.pid && row.event === 'after-settled')
  t.after(async () => {
    release()
    rmSync(hold, { force: true })
    if (alive(guard)) await client.quit()
    const empty = await waitForEmpty(async () => {
      const table = processes()
      return [guard, shell, host, original, ...history(root)].every(target => !alive(target, table))
    }, 72_000)
    t.diagnostic(`收尾：${empty ? '剩 0 个进程' : '未收干净'}`)
    assert.ok(empty)
    rmSync(root, { recursive: true, force: true })
  })
  await until(() => count().length >= 3)
  const before = count().length
  async function verify() {
    assert.ok(host && alive(guard) && alive(host) && alive(shell))
    assert.deepEqual(await client.get('terminal:counter'), host)
    const during = count().length
    await until(() => count().length > during + 2)
    release()
    const again = await open()
    assert.ok(again.state === 'focused')
    assert.deepEqual(again.guard, guard)
    assert.equal(again.reply, shell.pid)
    assert.deepEqual(await client.get('terminal:counter'), host)
    const backend = await client.get('backend')
    assert.ok(backend)
    assert.notDeepEqual(backend, original)
    const values = count()
    assert.deepEqual(values, values.map((_, index) => `${shell.pid}:${index + 1}`))
    t.diagnostic(`尝试：${attempts().join(',')}；计数：${before} → ${during} → ${values.length}`)
  }
  async function interrupt() {
    writeFileSync(hold, '')
    const opening = assert.rejects(open({ ...config, version: 'b', backend: { ...backend, args: ['candidate'] } }))
    const next = await until(() => history(root).find(row => row.event === 'before-commit'))
    assert.notEqual(next.pid, guard.pid)
    assert.ok(signal(next, 'SIGKILL'))
    await opening
    rmSync(hold)
  }
  const fail = (kind: 'error' | 'lock' | 'hang' | 'mute') => writeFileSync(fault, kind)
  return { root, guard, client, host, shell, original, verify, attempts, log, settled, interrupt, fail, open }
}
