import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { alive, processes, type Identity } from '@openatelier/backend-core-guard'
import { Records, recover } from '../src/host/records.ts'
import type { Family } from '../src/host/cleanup.ts'
import { openShell } from '../src/host/shell.ts'

export async function until<T>(read: () => T, timeout = 10_000) {
  const deadline = performance.now() + timeout
  do {
    const value = read()
    if (value) return value as NonNullable<T>
    await delay(10)
  } while (performance.now() < deadline)
  throw new Error('等待终端状态变化超时')
}

export function options(root: string, id: string) {
  const home = join(root, 'home')
  return {
    id, cwd: home, shell: '/bin/zsh', cols: 100, rows: 24,
    env: { HOME: home, PATH: '/bin:/usr/bin', LANG: 'en_US.UTF-8' },
  }
}

export function snapshot(path: string, id: string) {
  const record: { shells: [string, Family][] } = JSON.parse(readFileSync(path, 'utf8'))
  return new Map(record.shells).get(id)
}

export async function setup() {
  const root = mkdtempSync('/tmp/oa-terminal-')
  const home = join(root, 'home')
  mkdirSync(home)
  writeFileSync(join(home, '.zshrc'), 'PROMPT="READY> "\nunset HISTFILE\n')
  await recover(root)
  const records = new Records(root)
  const shells = new Set<ReturnType<typeof openShell>>()
  function open(id: string) {
    const shell = openShell(records, options(root, id))
    shells.add(shell)
    return shell
  }
  async function dispose() {
    await Promise.all([...shells].map(shell => shell.close()))
    records.dispose()
    rmSync(root, { recursive: true, force: true })
  }
  return { root, home, records, open, dispose }
}

export function countAlive(targets: Identity[]) {
  const table = processes()
  return targets.filter(target => alive(target, table)).length
}

export function capture(shell: ReturnType<typeof openShell>) {
  let data = ''
  const subscription = shell.terminal.onData((chunk) => { data += chunk })
  return async (pattern: RegExp) => {
    try {
      return await until(() => pattern.exec(data))
    } finally {
      subscription.dispose()
    }
  }
}

export function confirmFamily(family: Family, pids: number[]) {
  const table = processes()
  assert.equal(family.members.length, pids.length)
  assert.ok(family.tty.startsWith('ttys'))
  for (const member of family.members) {
    assert.ok(pids.includes(member.pid) && alive(member, table))
    assert.equal(table.get(member.pid)?.tty, family.tty)
  }
}
