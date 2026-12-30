// Adapted from OpenAtelier 4255987620, packages/subprocess/subprocess-local/src/process-inspector.ts (MIT, see NOTICE).
import { execFile, spawnSync } from 'node:child_process'
import { setTimeout as delay } from 'node:timers/promises'
import { GuardError } from './errors.ts'

export const stopMs = 5000
export const checkExitMs = 25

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

function selection(pid?: number) {
  const select = pid === undefined ? ['-ax'] : ['-p', String(pid)]
  return [...select, '-co', 'pid=,ppid=,tty=,tpgid=,pgid=,stat=,lstart=,comm=']
}

const psOptions = { encoding: 'utf8' as const, env: { LC_ALL: 'C', TZ: 'UTC' }, maxBuffer: Infinity }

export function processes(pid?: number): Map<number, ProcessRow> {
  const result = spawnSync('/bin/ps', selection(pid), psOptions)
  if (result.error) throw result.error
  if (pid !== undefined && result.status === 1 && !result.stderr && !result.stdout.trim()) return new Map()
  if (result.status !== 0) throw new GuardError('读取进程表失败')
  return parseRows(result.stdout)
}

export function readProcesses(pid?: number): Promise<Map<number, ProcessRow>> {
  return new Promise((resolve, reject) => {
    execFile('/bin/ps', selection(pid), psOptions, (error, stdout, stderr) => {
      if (pid !== undefined && error?.code === 1 && !stderr && !stdout.trim()) return resolve(new Map())
      if (error) return reject(new GuardError('读取进程表失败'))
      try { resolve(parseRows(stdout)) } catch (cause) { reject(cause) }
    })
  })
}

function parseRows(stdout: string) {
  const rows = new Map<number, ProcessRow>()
  for (const line of stdout.trim().split('\n')) {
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

/** A new child may be missed by the scan that sees its parent exit. Confirm with a fresh scan. */
export async function waitForEmpty(empty: () => Promise<boolean>, timeoutMs = Infinity) {
  const deadline = performance.now() + timeoutMs
  let previousEmpty = false
  do {
    const currentEmpty = await empty()
    if (previousEmpty && currentEmpty) return true
    previousEmpty = currentEmpty
    if (!currentEmpty) await delay(checkExitMs)
  } while (performance.now() < deadline)
  return false
}

export function waitForExit(target: Identity, timeoutMs?: number) {
  return waitForEmpty(async () => !alive(target, await readProcesses(target.pid)), timeoutMs)
}

/** Children move to launchd as soon as their parent dies, so look before the first signal. */
export function descendants(ancestor: Identity, table = processes()) {
  const found: ProcessRow[] = []
  const parents = new Set([ancestor.pid])
  // Iteration also visits what is added on the way.
  for (const parent of parents) {
    for (const row of table.values()) {
      if (row.parent !== parent || parents.has(row.pid)) continue
      parents.add(row.pid)
      found.push(row)
    }
  }
  return found
}

export async function enforceStop(target: Identity, ownsDescendants = false) {
  if (await waitForExit(target, stopMs)) return
  const targets = [target, ...ownsDescendants ? descendants(target) : []]
  for (const row of targets) signal(row, 'SIGKILL')
  await Promise.all(targets.map(row => waitForExit(row)))
}
