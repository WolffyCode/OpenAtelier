// Adapted from OpenAtelier 4255987620, packages/subprocess/subprocess-local/src/process-inspector.ts (MIT, see NOTICE).
import { spawnSync } from 'node:child_process'
import { setTimeout as delay } from 'node:timers/promises'
import { GuardError } from './errors.ts'

export const stopMs = 5000
const checkExitMs = 25

export interface Identity {
  pid: number
  started: string
}

export interface ProcessRow extends Identity {
  parent: number
  tty: string
  foreground: number
  group: number
  program: string
}

export function processes(pid?: number): Map<number, ProcessRow> {
  const select = pid === undefined ? ['-ax'] : ['-p', String(pid)]
  const result = spawnSync('/bin/ps', [...select, '-co', 'pid=,ppid=,tty=,tpgid=,pgid=,stat=,lstart=,comm='], {
    encoding: 'utf8', env: { LC_ALL: 'C', TZ: 'UTC' }, maxBuffer: Infinity,
  })
  if (result.error) throw result.error
  const rows = new Map<number, ProcessRow>()
  if (pid !== undefined && result.status === 1 && !result.stderr && !result.stdout.trim()) return rows
  if (result.status !== 0) throw new GuardError('读取进程表失败')
  for (const line of result.stdout.trim().split('\n')) {
    const [id, parent, tty, foreground, group, state, ...rest] = line.trim().split(/\s+/)
    if (!tty || !state || rest.length < 5) throw new GuardError('进程表格式不对')
    if (state.startsWith('Z')) continue
    rows.set(Number(id), {
      pid: Number(id), parent: Number(parent), tty, group: Number(group), foreground: Number(foreground),
      started: rest.slice(0, 5).join(' '), program: rest.slice(5).join(' '),
    })
  }
  return rows
}

export function identity(pid: number): Identity {
  const row = processes(pid).get(pid)
  if (!row) throw new GuardError('进程已经退出')
  return { pid, started: row.started }
}

export function alive(target: Identity, table = processes(target.pid)): boolean {
  return table.get(target.pid)?.started === target.started
}

export function signal(target: Identity, name: NodeJS.Signals): boolean {
  if (!Number.isSafeInteger(target.pid) || target.pid <= 0 || !alive(target)) return false
  try {
    return process.kill(target.pid, name)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ESRCH') return false
    throw error
  }
}

export async function waitForExit(target: Identity) {
  while (alive(target)) await delay(checkExitMs)
}

export async function enforceStop(target: Identity) {
  const deadline = performance.now() + stopMs
  while (alive(target)) {
    if (performance.now() >= deadline) {
      signal(target, 'SIGKILL')
      return waitForExit(target)
    }
    await delay(checkExitMs)
  }
}
