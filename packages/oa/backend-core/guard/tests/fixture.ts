import assert from 'node:assert/strict'
import { spawn, type ChildProcess } from 'node:child_process'
import { once } from 'node:events'
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import { barrier, trace } from './trace.ts'
import { join } from 'node:path'
import { identity, type Context } from '../src/index.ts'

let shell: ChildProcess | undefined
let directory: string
let role: string
let record: (event: string) => void

export async function start({ args: [name], root, mode, input, onOpen, onReplace, previousExit }: Context) {
  writeFileSync(join(root, name + '.exit'), JSON.stringify(previousExit ?? null))
  directory = root
  role = name!
  await barrier(root, name + '-before-start')
  assert.equal(input, 'bootstrap-' + name)
  assert.ok(process.env.TEST_TOKEN)
  assert.equal(root, process.env.HOME)
  if (name === 'host') {
    shell = spawn('/bin/zsh', ['-f', '-s'], { stdio: ['pipe', 'ignore', 'ignore'] })
    await once(shell, 'spawn')
    trace(root, 'zsh', identity(shell.pid!))
  }
  if (name === 'family') {
    // It leads its own session, as an agent CLI can, and outlives its parent unless somebody ends it.
    shell = spawn('/bin/sleep', ['60'], { detached: true, stdio: 'ignore' })
    await once(shell, 'spawn')
  }
  const entry = { name, identity: identity(process.pid), shell: shell && identity(shell.pid!) }
  record = event => appendFileSync(join(root, 'events'), JSON.stringify({ ...entry, mode: mode(), event }) + '\n')
  record('start')
  if (existsSync(join(root, 'occupied'))) {
    throw Object.assign(new Error(`${root} 已由进程 973 占用，启动时间 2026-12-29T10:11:12.000Z`), { code: 'oa:error.conflict' })
  }
  await barrier(root, name + '-start')
  if (name === 'slow') await delay(11_000)
  if (existsSync(join(root, 'fail'))) throw Object.assign(new Error(process.env.TEST_TOKEN), { code: 'oa:error.denied' })
  record('ready')
  onOpen(async () => {
    record('opened')
    await barrier(root, 'opened')
    if (existsSync(join(root, 'mute'))) throw Object.assign(new Error(process.env.TEST_TOKEN), { code: 'oa:error.mute' })
    return { backend: identity(process.pid), secret: 'reply-' + process.env.TEST_TOKEN }
  })
  onReplace(async () => {
    record('update')
    await barrier(root, 'update')
    const refusal = join(root, 'refusal')
    if (existsSync(refusal)) throw new Error(readFileSync(refusal, 'utf8'))
    if (existsSync(join(root, 'unsaved'))) throw new Error('有一个浏览器窗口的改动没存上，先不换新版。到那个窗口存好，再试一次。')
  })
}

export async function stop() {
  if (!record) {
    await barrier(directory, role + '-before-start')
    return
  }
  record('stop')
  await barrier(directory, role + '-stop')
  if (shell && role === 'family') shell.kill()
  else if (shell) {
    const exited = once(shell, 'exit')
    shell.stdin!.end('exit\n')
    await exited
  }
  record('stopped')
}
