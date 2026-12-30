import { realpathSync } from 'node:fs'
import { isAbsolute } from 'node:path'
import { Channel, endpoint } from './channel.ts'
import { failure, GuardError } from './errors.ts'
import { launch, verifyInstallation } from './launch.ts'
import type { Identity } from './process.ts'
import type { Command, Launch, Opened, Program } from './types.ts'

export { readLines } from './lines.ts'
export { endpoint } from './channel.ts'
export { localWorker } from './local.ts'
export { appendLog } from './log.ts'
export { alive, identity, processes, readProcesses, signal, waitForEmpty, stopMs, checkExitMs, type Identity, type ProcessRow } from './process.ts'
export { sessionLeaders, sessionSize, type SessionLeader, type SessionSignal } from './session.ts'
export type { Context, ExitObservation, Launch, Opened, Program, Worker } from './types.ts'

/** Launch only after configuration has verified the private data root. */
export async function launchGuard(config: Launch) {
  try { return await startGuard(config) } catch (error) {
    if (error instanceof GuardError) throw error
    throw new GuardError(`程序启动失败：${failure(error)}`)
  }
}

async function startGuard(config: Launch) {
  if (!isAbsolute(config.root)) throw new GuardError('OA_DATA_ROOT 必须是绝对路径')
  verifyInstallation(config.installed)
  const root = realpathSync(config.root)
  endpoint(root)
  const entry = new URL(`./daemon.${import.meta.url.endsWith('.ts') ? 'ts' : 'js'}`, import.meta.url)
  const { child, opened, exited } = launch<Opened>(entry, { ...config, root }, config.backend.env, root)
  try {
    const result = await opened
    if (result.state === 'focused') await exited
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
    /** Only a caller taking over a service needs to wait for its predecessor's launch or stop. */
    settled: (name: string) => send<Identity | null>({ type: 'settled', name }),
    stop: (name: string) => send<void>({ type: 'stop', name }),
    quit: () => send<void>({ type: 'quit' }),
  }
}
