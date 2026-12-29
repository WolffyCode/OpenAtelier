import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import type { Identity } from '@openatelier/backend-core-guard'

// Inject EPERM in this test process only, after the real session and birth checks. No privileged program is run.
test('同一会话有一个进程拒绝信号时，收完其他进程，超时记日志并正常返回', { timeout: 12_000 }, async () => {
  const session = new URL('./session.js', import.meta.resolve('@openatelier/backend-core-guard')).href
  const directory = mkdtempSync('/tmp/oa-deny-')
  const marker = join(directory, 'deny')
  const hooks = registerHooks({
    load(url, context, next) {
      if (url !== session) return next(url, context)
      const text = readFileSync(fileURLToPath(url), 'utf8')
      const send = 'kill($signal, $target)'
      const deny = `(-e ('${marker}-' . $target) ? do { $! = 1; 0 } : ${send})`
      return { source: text.replace(send, deny), format: 'module', shortCircuit: true }
    },
  })
  const { alive, identity, signal } = await import('@openatelier/backend-core-guard')
  const { capture, setup, until } = await import('./helpers.ts')
  hooks.deregister()
  const app = await setup()
  const shell = app.open('denied')
  const owner = identity(shell.terminal.pid)
  const targets: Identity[] = []
  try {
    const output = capture(shell)
    shell.terminal.write('for i in 1 2 3 4 5; do (trap \'\' HUP; exec sleep 60) & print JOB=$!; done; print READY-$?\r')
    const result = await output(/JOB=\d+[\s\S]*READY-0/)
    for (const match of result[0].matchAll(/JOB=(\d+)/g)) targets.push(identity(Number(match[1])))
    assert.equal(targets.length, 5)
    const denied = targets[0]!
    writeFileSync(marker + '-' + denied.pid, '')
    const began = performance.now()
    await shell.close()
    assert.equal(alive(owner), false)
    assert.ok(targets.slice(1).every(target => !alive(target)))
    assert.ok(alive(denied))
    assert.match(readFileSync(join(app.root, 'logs', 'terminal.log'), 'utf8'), /强制结束后仍有程序/)
    console.log(`拒绝一个，其他四个和 shell 均退出，${Math.round(performance.now() - began)} ms 返回`)
  } finally {
    for (const child of targets) {
      rmSync(marker + '-' + child.pid, { force: true })
      signal(child, 'SIGKILL')
    }
    signal(owner, 'SIGKILL')
    await until(() => [owner, ...targets].every(target => !alive(target)))
    rmSync(directory, { recursive: true, force: true })
    await app.dispose()
  }
})
