import { registerHooks } from 'node:module'
import type { Context, Worker } from '@openatelier/backend-core-guard'

let worker: Worker | undefined

/** Run the same host with a different wire number, in this worker only. */
export async function start(context: Context) {
  const protocol = new URL('../src/protocol.ts', import.meta.url).href
  const hooks = registerHooks({
    load(url, options, next) {
      if (url !== protocol) return next(url, options)
      return { format: 'module', shortCircuit: true, source: `export const terminalProtocol = ${Number(context.args[1])}` }
    },
  })
  worker = await import('./link-worker.ts').finally(() => hooks.deregister())
  await worker.start(context)
}

export async function stop() { await worker?.stop() }
