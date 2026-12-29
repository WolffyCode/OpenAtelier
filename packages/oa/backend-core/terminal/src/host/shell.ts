// Adapted from OpenAtelier 4255987620 (MIT, see NOTICE):
// packages/subprocess/subprocess-local/src/terminal.ts and packages/api/terminal-controller/src/terminal.ts.
import { accessSync, constants, statSync } from 'node:fs'
import { basename } from 'node:path'
import { processes } from '@openatelier/backend-core-guard'
import pty from 'node-pty'
import { members, terminate, type Family } from './cleanup.ts'
import { observe, prepareZsh } from './hooks.ts'
import type { Records } from './records.ts'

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
  try {
    accessSync(shell, constants.X_OK)
    if (!statSync(shell).isFile()) throw new Error('不是可执行文件')
  } catch (cause) {
    throw new Error(`无法启动 ${basename(shell)}：请检查 ${shell}，或去 设置 → 终端 更换 shell`, { cause })
  }
}

export function openShell(records: Records, options: ShellOptions) {
  verify(options)
  const { id, cwd, shell, cols, rows } = options
  const directory = records.directory(id)
  const env = { ...options.env, TERM: 'xterm-256color', COLORTERM: 'truecolor', TERM_PROGRAM: 'iTerm.app' }
  const zsh = basename(shell) === 'zsh'
  const start = performance.now()
  const terminal = pty.spawn(shell, ['-il'], { cwd, cols, rows, env: zsh ? prepareZsh(directory, env) : env })
  const pid = terminal.pid
  const first = processes(pid).get(pid)
  let closing: Promise<void> | undefined
  const exited = new Promise<Exit>((resolve) => {
    terminal.onExit(({ exitCode, signal }) => {
      const code = signal ? 128 + signal : exitCode
      const early = !closing && code !== 0 && performance.now() - start < 3000
      const reason = early ? `${shell} 启动后不到 3 秒就退出了（退出码 ${code}），请检查启动配置` : null
      resolve({ code, reason })
    })
  })
  const family: Family | undefined = first && {
    shell: { pid, started: first.started }, tty: first.tty, members: [{ pid, started: first.started }],
  }
  if (family) records.replace(id, family)
  function refresh() {
    if (!family || closing) return
    const current = members(family, processes())
    if (!current.length) return
    family.members = current
    records.replace(id, family)
  }
  const watcher = zsh && family ? observe(directory, pid, refresh) : undefined
  async function cleanup() {
    watcher?.close()
    terminal.resume()
    if (family) await terminate(family, 'close')
    await exited
    records.remove(id)
  }
  function close() { return closing ??= cleanup() }
  const done = exited.then(async (result) => {
    await close()
    return result
  })
  return { terminal, done, close }
}
