import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { alive, identity, signal } from '@openatelier/backend-core-guard'

// Fail one probe after HUP, not the signal itself, so the next attempt must recover a leaderless session.
const cleanup = new URL('../src/host/cleanup.ts', import.meta.url)
const hooks = registerHooks({
  load(url, context, next) {
    if (url !== cleanup.href) return next(url, context)
    const source = readFileSync(fileURLToPath(cleanup), 'utf8')
      .replace('const rounds:', 'let fail = true; const rounds:')
      .replace('const count = await', 'if (sent && fail) { fail = false; throw new Error(\'probe\') }; const count = await')
    return { source, format: 'module-typescript', shortCircuit: true }
  },
})
const { setup, capture, until } = await import('./helpers.ts')
hooks.deregister()

test('挂断以后探测失败，重试仍能收掉同一会话中的 nohup', async () => {
  const app = await setup()
  const shell = app.open('retry')
  const owner = identity(shell.terminal.pid)
  const output = capture(shell)
  shell.terminal.write('nohup sleep 60 </dev/null >/dev/null 2>&1 & echo JOB=$!\r')
  const child = identity(Number((await output(/JOB=(\d+)/))[1]))
  try {
    await assert.rejects(shell.close(), /probe/)
    await until(() => !alive(owner))
    assert.ok(alive(child))
    await Promise.all([shell.close(), shell.close()])
    assert.ok(!alive(child))
    await shell.done
  } finally {
    signal(child, 'SIGKILL')
    signal(owner, 'SIGKILL')
    await app.dispose()
  }
})

test('还未发出信号就失败，重试重新确认首进程', async (t) => {
  const app = await setup()
  const shell = app.open('before')
  const owner = identity(shell.terminal.pid)
  const begin = t.mock.method(app.records, 'beginClose')
  begin.mock.mockImplementationOnce(async () => { throw new Error('begin') })
  try {
    await assert.rejects(shell.close(), /begin/)
    assert.ok(alive(owner))
    await shell.close()
    assert.ok(!alive(owner))
    assert.equal(begin.mock.callCount(), 2)
  } finally {
    signal(owner, 'SIGKILL')
    await app.dispose()
  }
})
