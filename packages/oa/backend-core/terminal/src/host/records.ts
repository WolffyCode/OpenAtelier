import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'
import { alive, appendLog, readProcesses, sessionLeaders, type ExitObservation, type Identity, type SessionLeader } from '@openatelier/backend-core-guard'
import { terminate } from './cleanup.ts'

export interface TerminalEndpoint {
  path: string
  protocol: number
  token: string
  version: string
}

const confirmEveryMs = 10_000
interface ShellRecord extends SessionLeader { id: string }
interface RecordFile extends Identity, Partial<TerminalEndpoint> { shells: ShellRecord[] }

function validId(id: string) {
  return typeof id === 'string' && !!id && id !== '.' && id !== '..' && !id.includes('/') && !id.includes('\0')
}

function helpers(root: string, id: string) {
  if (!validId(id)) throw new Error('终端编号不是有效目录名')
  return join(root, 'terminal', 'shell', id)
}

function log(root: string, reason: string) {
  try {
    appendLog(root, 'terminal', reason)
  } catch {
    process.stderr.write('终端日志写入失败\n')
  }
}

function remove(root: string, path: string) {
  try { rmSync(path, { recursive: true, force: true }) } catch { log(root, '终端文件删除失败') }
}

function validIdentity(value: Identity) {
  return Number.isSafeInteger(value?.pid) && value.pid > 1 && typeof value.started === 'string' &&
    Number.isFinite(Date.parse(value.started + ' UTC'))
}

function parse(path: string) {
  const value: RecordFile = JSON.parse(readFileSync(path, 'utf8'))
  if (!validIdentity(value) || !Array.isArray(value.shells)) throw new Error('终端进程登记损坏')
  return value
}

function endpointOf(file: string, record: RecordFile): (Identity & TerminalEndpoint) | undefined {
  const { path, token, protocol, version, pid, started } = record
  if (typeof path !== 'string' || path !== file.replace(/\.json$/, '.sock')) return
  if (typeof token !== 'string' || typeof protocol !== 'number' || typeof version !== 'string') return
  return { path, token, protocol, version, pid, started }
}

function files(root: string) {
  const directory = join(root, 'run', 'terminal')
  let entries: string[]
  try { entries = readdirSync(directory) } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw error
  }
  return entries.filter(name => /^[a-f0-9]{8}\.json(?:\.pending)?$/.test(name)).map(name => join(directory, name))
}

/** A copy stays reserved until its registration is removed. An incomplete scan cannot authorize deletion. */
export function registeredVersions(root: string) {
  const versions = new Set<string>()
  for (const file of files(root)) {
    if (file.endsWith('.pending')) return null
    try {
      const endpoint = endpointOf(file, parse(file))
      if (!endpoint) return null
      versions.add(endpoint.version)
    } catch {
      log(root, '终端登记无法读取，本次保留所有终端程序副本')
      return null
    }
  }
  return versions
}

export async function readEndpoints(root: string) {
  const result: (Identity & TerminalEndpoint & { ids: string[] })[] = []
  const rows = await readProcesses()
  for (const file of files(root)) {
    if (file.endsWith('.pending')) continue
    try {
      const record = parse(file)
      const endpoint = endpointOf(file, record)
      if (!endpoint || !alive(endpoint, rows)) continue
      const ids = record.shells.filter(shell => validId(shell?.id)).map(shell => shell.id)
      result.push({ ...endpoint, ids })
    } catch { log(root, '跳过无法读取的终端登记') }
  }
  return result
}

async function bootTime() {
  const { stdout } = await promisify(execFile)('/usr/sbin/sysctl', ['-n', 'kern.boottime'], { env: {} })
  const match = /sec = (\d+)/.exec(stdout)
  if (!match) throw new Error('无法判断本次开机时间')
  return Number(match[1]) * 1000
}

async function cleanShell(root: string, shell: ShellRecord, currentBoot: boolean, observedAt: number) {
  if (!shell || !validId(shell.id) || !Number.isSafeInteger(shell.started) || !Number.isSafeInteger(shell.pid)) {
    return log(root, '跳过损坏的 shell 登记')
  }
  const recorded = Number.isSafeInteger(shell.confirmedAt) ? shell.confirmedAt : 0
  const confirmedAt = Math.max(recorded, observedAt)
  try {
    if (currentBoot && !await terminate({ ...shell, confirmedAt }, true)) log(root, '遗留终端会话未能结束')
  } catch { log(root, '遗留终端会话清理失败') }
  remove(root, helpers(root, shell.id))
}

async function recoverFile(root: string, file: string, boot: number, previous: ExitObservation | null) {
  let record: RecordFile
  try {
    record = parse(file)
  } catch {
    log(root, '丢弃损坏的终端登记')
    remove(root, file)
    return
  }
  const currentBoot = statSync(file).mtimeMs >= boot && Date.parse(record.started + ' UTC') >= boot
  if (currentBoot && alive(record, await readProcesses(record.pid))) return
  const observedAt = previous?.pid === record.pid && previous.started === record.started ? previous.observedAt : 0
  await Promise.all(record.shells.map(shell => cleanShell(root, shell, currentBoot, observedAt)))
  const endpoint = endpointOf(file, record)
  if (endpoint) remove(root, endpoint.path)
  remove(root, file)
}

export async function recover(root: string, previous: ExitObservation | null = null) {
  const entries = files(root)
  if (!entries.length) return
  const boot = await bootTime().catch(() => {
    log(root, '开机时间不可用，本次不清理遗留会话')
    return undefined
  })
  if (!boot) return
  for (const file of entries) {
    try {
      if (file.endsWith('.pending') && existsSync(file.slice(0, -8))) continue
      await recoverFile(root, file, boot, previous)
    } catch { log(root, '终端登记恢复失败') }
  }
}

export class Records {
  readonly root: string
  readonly path: string
  private readonly owner: Identity & Partial<TerminalEndpoint>
  private readonly shells = new Map<string, ShellRecord>()

  private readonly timer: NodeJS.Timeout
  private disposed = false
  private dirty = false

  static async open(root: string, endpoint?: TerminalEndpoint, previous: ExitObservation | null = null) {
    await recover(root, previous)
    const row = (await readProcesses(process.pid)).get(process.pid)!
    return new Records(root, { pid: row.pid, started: row.started, ...endpoint })
  }

  private constructor(root: string, owner: Identity & Partial<TerminalEndpoint>) {
    this.root = root
    this.owner = owner
    const run = join(root, 'run', 'terminal')
    if (owner.path && (dirname(owner.path) !== run || !/\/[a-f0-9]{8}\.sock$/.test(owner.path))) throw new Error('终端连接地址无效')
    this.path = owner.path?.replace(/\.sock$/, '.json') ?? join(run, `${randomUUID().slice(0, 8)}.json`)
    this.save()
    this.timer = setInterval(() => {
      void this.confirm([...this.shells.values()]).catch(() => this.log('无法确认终端会话'))
    }, confirmEveryMs).unref()
  }

  private async confirm(entries: ShellRecord[]) {
    if (!entries.length && !this.dirty) return
    const leaders = await sessionLeaders(entries.map(entry => entry.pid))
    if (this.disposed) return
    for (const entry of entries) {
      const live = leaders.get(entry.pid)
      if (this.shells.get(entry.id) !== entry || live?.started !== entry.started) continue
      entry.confirmedAt = Math.max(entry.confirmedAt, live.confirmedAt)
    }
    this.save()
  }

  async beginClose(id: string) {
    const entry = this.shells.get(id)
    if (!entry) return
    const live = (await sessionLeaders([entry.pid])).get(entry.pid)
    if (this.shells.get(id) !== entry || live?.started !== entry.started) return
    entry.confirmedAt = live.confirmedAt
    this.save()
    return live
  }

  directory(id: string) { return helpers(this.root, id) }
  log(reason: string) { log(this.root, reason) }

  add(id: string, shell: SessionLeader) {
    this.shells.set(id, { id, ...shell })
    this.save()
  }

  remove(id: string) {
    remove(this.root, this.directory(id))
    if (this.shells.delete(id)) this.save()
  }

  private save() {
    const record: RecordFile = { ...this.owner, shells: [...this.shells.values()] }
    try {
      mkdirSync(dirname(this.path), { recursive: true, mode: 0o700 })
      writeFileSync(this.path + '.pending', JSON.stringify(record), { mode: 0o600 })
      renameSync(this.path + '.pending', this.path)
    } catch {
      this.dirty = true
      return this.log('终端登记写入失败')
    }
    this.dirty = false
  }

  dispose() {
    clearInterval(this.timer)
    this.disposed = true
    remove(this.root, this.path + '.pending')
    remove(this.root, this.path)
  }
}
