import assert from 'node:assert/strict'
import { spawn, type ChildProcess } from 'node:child_process'
import { once } from 'node:events'
import { appendFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { identity, type Context } from '../src/index.ts'

let shell: ChildProcess | undefined
let record: (event: string) => void

export async function start({ args: [name], root, mode, input, onOpen }: Context) {
  assert.equal(input, 'bootstrap-' + name)
  assert.ok(process.env.TEST_TOKEN)
  assert.equal(root, process.env.HOME)
  if (name === 'host') {
    shell = spawn('/bin/zsh', ['-f', '-s'], { stdio: ['pipe', 'ignore', 'ignore'] })
    await once(shell, 'spawn')
  }
  const entry = { name, mode, identity: identity(process.pid), shell: shell && identity(shell.pid!) }
  record = event => appendFileSync(join(root, 'events'), JSON.stringify({ ...entry, event }) + '\n')
  record('start')
  if (existsSync(join(root, 'fail'))) throw new Error('startup failure')
  onOpen(async (event) => {
    record(event.type)
    if (existsSync(join(root, 'cancel'))) return null
    return { stop: [] }
  })
}

export async function stop() {
  record('stop')
  if (!shell) return
  const exited = once(shell, 'exit')
  shell.stdin!.end('exit\n')
  await exited
}
