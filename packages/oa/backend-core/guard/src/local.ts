import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { GuardError } from './errors.ts'
import { Managed } from './managed.ts'
import { alive } from './process.ts'
import type { Program } from './types.ts'

/**
 * Hold one program from this process, for an application that runs without a guard.
 * The program is wrapped as it would be by the guard, so it also ends when this process does.
 */
export function localWorker(root: string) {
  let current: Managed | undefined

  async function stop() {
    const worker = current
    await worker?.stop()
    if (current === worker) current = undefined
  }

  return {
    async get() {
      if (!current?.started || !alive(current.address)) return null
      const { pid, started } = current.address
      return { pid, started }
    },
    async start(program: Program) {
      if (program.node !== undefined) throw new GuardError('只有安装版看守可以指定 Node')
      await stop()
      mkdirSync(join(root, 'run', 'guard'), { recursive: true, mode: 0o700 })
      const worker = current = Managed.start(root, '', program, { previousExit: null, goneAt: null })
      await worker.ready
      const { pid, started } = worker.address
      return { pid, started }
    },
    stop,
  }
}
