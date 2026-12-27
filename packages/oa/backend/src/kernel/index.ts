/** Application-owned daemon, plugin-owned connection. */
import { randomUUID } from 'node:crypto'
import { createHostClient } from '@getpaseo/client/node'
import * as control from '@getpaseo/server/daemon-control'
import { borrow } from './borrowed.ts'
import type { Command } from './commands.ts'
import { interfaceCapabilities } from './capabilities.ts'
import type { StartKernel } from './contract.ts'
import { Instance } from './instance.ts'
import { ownDeployment, serverResources } from './resources.ts'
import { Runtime } from './runtime.ts'
import { ChannelFiles } from './storage.ts'

const timeoutMs = 15_000

/** Inputs supplied by the backend plugin, not by the client. */
export interface Config {
  /** Local Host identity shared by updates of this installation. */
  installationId: string
  /** Commands to publish on every start or takeover. Omit to leave the private directory unchanged. */
  commands?: Readonly<Record<string, Command>>
  /** Login shell snapshot; defaults to the Host's environment. */
  environment?: NodeJS.ProcessEnv
  /** Desktop workspace activity registry. The standalone Web profile exits on process signals instead. */
  desktop?: {
    register(source: {
      inspect(signal: AbortSignal): Promise<'idle' | 'active' | 'unknown'>
      freeze(signal: AbortSignal): Promise<void>
      thaw(): void
      stop(reason: 'quit' | 'update' | 'replace' | 'dispose', deadlineMs: number, signal: AbortSignal): Promise<
        { kind: 'stopped' } | { kind: 'pending'; reason: 'unconfirmed' }
      >
    }, owner: string): () => void
  }
}

/**
 * Start at activation, independently of window and command traffic.
 * @param ctx Owning plugin context. Disposing the plugin releases the connection, not the daemon.
 * @param config Local Host identity, login environment and application shutdown owner.
 * @returns The shared kernel while its first connection is opening.
 */
export const startKernel = ((ctx, config) => {
  const { installationId, environment = process.env, desktop } = config
  const root = environment.OA_DATA_ROOT ?? ''
  const kernel = new Runtime(ChannelFiles.homeAt(root), () => {
    const server = serverResources(ownDeployment())
    return new Instance({
      root, channel: environment.OA_CHANNEL ?? '', installationId,
      environment, command: process.execPath, executable: process.versions.electron ? 'electron' : 'node',
      timeoutMs, server, control, ...(config.commands ? { commands: config.commands } : {}),
      client: channel => createHostClient(channel, {
        clientId: randomUUID(), clientType: 'cli', appVersion: server.version,
        capabilities: interfaceCapabilities, reconnect: { enabled: true }, connectTimeoutMs: timeoutMs,
      }),
    })
  })
  const borrowed = borrow(kernel, installationId)
  ctx.provide('oaBorrowedKernel', borrowed.port)
  ctx.effect(() => {
    let quitting = false
    const quit = () => { quitting = true }
    const remove = desktop?.register({
      inspect: signal => kernel.inspect(signal),
      freeze(signal) {
        signal.throwIfAborted()
        borrowed.setFrozen(true)
        return Promise.resolve()
      },
      thaw() { borrowed.setFrozen(false) },
      async stop(reason) {
        if (reason === 'dispose' || reason === 'replace') return { kind: 'pending', reason: 'unconfirmed' }
        quit()
        await kernel.close(true)
        return { kind: 'stopped' }
      },
    }, 'oa-backend')
    if (!desktop) {
      // runProfile begins disposing the Web profile on the next microtask after either signal.
      process.on('SIGINT', quit)
      process.on('SIGTERM', quit)
    }
    kernel.start(borrowed.changed)
    return async () => {
      remove?.()
      process.off('SIGINT', quit)
      process.off('SIGTERM', quit)
      await kernel.close(quitting)
    }
  })
  return kernel
}) satisfies StartKernel<Config>
