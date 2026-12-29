import { AsyncLocalStorage } from 'node:async_hooks'
import type { ChildProcess } from 'node:child_process'
import { subscribe } from 'node:diagnostics_channel'
import { processes } from '../src/process.ts'
import { trace } from './trace.ts'

const directory = new AsyncLocalStorage<string>()

/** Bind at spawn, before the child has loaded any application code. */
export function recordChildren(workerRoot?: string) {
  subscribe('child_process', (message) => {
    const root = workerRoot ?? directory.getStore()
    if (!root) return
    const child = (message as { process: ChildProcess }).process
    child.once('spawn', () => {
      const pid = child.pid!
      const row = processes(pid).get(pid)
      if (row?.parent !== process.pid) return
      const target = { pid, started: row.started }
      trace(root, 'spawned', target)
      if (row.program === 'zsh') child.once('exit', () => trace(root, 'exit', target))
    })
  })
}

export function observeLaunch<T>(root: string, action: () => T) { return directory.run(root, action) }
