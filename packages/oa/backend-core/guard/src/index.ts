import { realpathSync } from 'node:fs'
import { isAbsolute } from 'node:path'
import { Channel, endpoint } from './channel.ts'
import { GuardError } from './errors.ts'
import { launch } from './launch.ts'
import type { Identity } from './process.ts'
import type { Command, Launch, Opened, Program } from './types.ts'

export { readLines } from './lines.ts'
export { endpoint } from './channel.ts'
export { appendLog } from './log.ts'
export { alive, identity, processes, readProcesses, signal, waitForEmpty, stopMs, checkExitMs, type Identity, type ProcessRow } from './process.ts'
export { sessionLeaders, sessionSize, type SessionLeader, type SessionSignal } from './session.ts'
export type { Context, Decision, ExitObservation, Launch, Opened, Opening, Program, Worker } from './types.ts'

/** Launch only after configuration has verified the private data root. */
export async function launchGuard(config: Launch) {
  if (!isAbsolute(config.root)) throw new GuardError('OA_DATA_ROOT 必须是绝对路径')
  const root = realpathSync(config.root)
  endpoint(root)
  const entry = new URL(`./daemon.${import.meta.url.endsWith('.ts') ? 'ts' : 'js'}`, import.meta.url)
  const { child, opened, exited } = launch<Opened>(entry, { ...config, root }, config.backend.env, root)
  try {
    const result = await opened
    if (result.state === 'focused' || result.state === 'cancelled') await exited
    return result
  } finally {
    child.unref()
  }
}

export function guardClient(path: string) {
  async function send<T>(request: Command) {
    const channel = new Channel(path)
    try {
      return await channel.request<T>(request)
    } finally {
      channel.close()
    }
  }
  return {
    start: (name: string, spec: Program) => send<Identity>({ type: 'start', name, spec }),
    get: (name: string) => send<Identity | null>({ type: 'get', name }),
    stop: (name: string) => send<void>({ type: 'stop', name }),
    quit: () => send<void>({ type: 'quit' }),
  }
}
