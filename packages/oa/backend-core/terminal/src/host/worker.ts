/** Loaded by the guard. One process keeps every shell, so the backend can restart without them. */
import type { Context } from '@openatelier/backend-core-guard'
import { listenTerminal } from './listener.ts'
import { Prompt } from './prompt.ts'

let host: ReturnType<typeof listenTerminal> | undefined

export async function start({ root, args, previousExit }: Context) {
  const [version] = args
  host = listenTerminal({ root, previousExit, version: version!, Prompt })
  await host
}

export async function stop() {
  const listening = await host
  await listening?.dispose()
}
