import assert from 'node:assert/strict'
import { spawn, type ChildProcess } from 'node:child_process'
import { once } from 'node:events'
import { appendFileSync, existsSync, writeFileSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import { barrier, trace } from './trace.ts'
import { join } from 'node:path'
import { identity, type Context } from '../src/index.ts'

let shell: ChildProcess | undefined
let directory: string
let role: string
let record: (event: string) => void

export async function start({ args: [name], root, mode, input, onOpen, onUpdate, updateFailed, previousExit }: Context) {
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
  const entry = { name, mode, identity: identity(process.pid), shell: shell && identity(shell.pid!) }
  record = event => appendFileSync(join(root, 'events'), JSON.stringify({ ...entry, event }) + '\n')
  record('start')
  if (updateFailed) record('rollback')
  await barrier(root, name + '-start')
  if (name === 'slow') await delay(11_000)
  if (existsSync(join(root, 'fail'))) throw Object.assign(new Error(process.env.TEST_TOKEN), { code: 'oa:error.denied' })
  onOpen(async () => {
    record('opened')
    await barrier(root, 'opened')
    if (existsSync(join(root, 'mute'))) throw Object.assign(new Error(process.env.TEST_TOKEN), { code: 'oa:error.mute' })
    return { backend: identity(process.pid), secret: 'reply-' + process.env.TEST_TOKEN }
  })
  onUpdate(async () => {
    record('update')
    await barrier(root, 'update')
    if (existsSync(join(root, 'cancel'))) return null
    return { stop: [] }
  })
}

export async function stop() {
  if (!record) {
    await barrier(directory, role + '-before-start')
    return
  }
  record('stop')
  await barrier(directory, role + '-stop')
  if (shell) {
    const exited = once(shell, 'exit')
    shell.stdin!.end('exit\n')
    await exited
  }
  record('stopped')
}
