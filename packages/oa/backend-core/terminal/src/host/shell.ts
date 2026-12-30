// Adapted from OpenAtelier 4255987620 (MIT, see NOTICE):
// packages/subprocess/subprocess-local/src/terminal.ts and packages/api/terminal-controller/src/terminal.ts.
import { accessSync, constants, statSync } from 'node:fs'
import { basename } from 'node:path'
import { sessionLeaders, type SessionLeader } from '@openatelier/backend-core-guard'
import pty from 'node-pty'
import { prepare } from './hooks.ts'
import { terminate } from './cleanup.ts'
import type { Records } from './records.ts'

const earlyExitMs = 3000

export interface ShellOptions {
  id: string
  cwd: string
  shell: string
  env: Record<string, string>
  cols: number
  rows: number
}

export interface Exit {
  code: number
  reason: string | null
}

function verify({ cwd, shell }: ShellOptions) {
  if (!statSync(cwd, { throwIfNoEntry: false })?.isDirectory()) throw new Error(`${cwd} 不在了`)
  try { accessSync(cwd, constants.X_OK) } catch (cause) { throw new Error(`没有权限进入 ${cwd}`, { cause }) }
  try {
    accessSync(shell, constants.X_OK)
    if (!statSync(shell).isFile()) throw new Error('不是可执行文件')
  } catch (cause) {
    throw new Error(`无法启动 ${basename(shell)}：请检查 ${shell}`, { cause })
  }
}

export function openShell(records: Records, options: ShellOptions) {
  verify(options)
  const { id, cwd, shell, cols, rows } = options
  const env = { ...options.env, TERM: 'xterm-256color', COLORTERM: 'truecolor', TERM_PROGRAM: 'iTerm.app' }
  const deadline = performance.now() + earlyExitMs
  let launch: ReturnType<typeof prepare> | undefined
  let terminal: pty.IPty
  try {
    launch = prepare(records, id, shell, env)
    terminal = pty.spawn(shell, launch.args, { cwd, cols, rows, env: launch.env })
  } catch (error) {
    launch?.events?.destroy()
    records.remove(id)
    throw error
  }
  const { events } = launch
  let closing: Promise<void> | undefined
  let ended = false
  let released = false
  let confirmed: SessionLeader | undefined
  const cleaned = Promise.withResolvers<void>()
  const startup = Promise.withResolvers<boolean>()
  let timer: NodeJS.Timeout
  function confirm() {
    const remaining = deadline - performance.now()
    if (remaining <= 0) startup.resolve(true)
    else timer = setTimeout(confirm, Math.ceil(remaining)).unref()
  }
  confirm()
  const exited = new Promise<Exit>((resolve) => {
    terminal.onExit(({ exitCode, signal }) => {
      ended = true
      events?.destroy()
      const code = signal ? 128 + signal : exitCode
      const early = !closing && code !== 0 && performance.now() < deadline
      clearTimeout(timer)
      startup.resolve(!early)
      const reason = early ? `${shell} 启动后不到 3 秒就退出了（退出码 ${code}），请检查启动配置` : null
      resolve({ code, reason })
    })
  })
  // Releasing the slot is final even if registration or a previous close finishes later.
  function release() {
    if (released) return
    released = true
    clearTimeout(timer)
    startup.resolve(false)
    events?.destroy()
    records.remove(id)
    cleaned.resolve()
  }
  async function register() {
    const shell = (await sessionLeaders([terminal.pid])).get(terminal.pid)
    if (!shell || released) return
    records.add(id, shell)
    return shell
  }
  const registered = register()
  async function shutdown() {
    if (!ended) terminal.resume()
    await registered
    if (released) return
    const retry = confirmed !== undefined
    confirmed ??= await records.beginClose(id)
    if (released) return
    if (confirmed && !await terminate(confirmed, retry)) records.log('终端会话强制结束后仍有程序在运行')
    release()
  }
  const done = exited.then(async (result) => {
    if (confirmed) await cleaned.promise
    else {
      // A shell's own exit deliberately leaves disowned jobs alone.
      await registered
      release()
    }
    return result
  })
  async function close() {
    if (released) return
    if (ended && !confirmed) { await done; return }
    closing ??= shutdown().catch((error) => {
      closing = undefined
      throw error
    })
    await closing
  }
  return {
    terminal, registered, started: startup.promise, done, close, release, events, cwd, home: options.env.HOME, name: basename(shell),
  }
}
