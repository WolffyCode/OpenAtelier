/** Host-side lease ownership and desktop shutdown participation. */
import { spawn } from 'node:child_process'
import { join } from 'node:path'
import type { createHostClient } from '@getpaseo/client/node'
import type { ActivityRegistry, StopResult } from '@deepseek-ai/dsh-workspace'
import type { HostSource } from '@openatelier/agent-contracts/host'
import { supervisorEnvironment } from './environment.ts'
import type { Connection, Deployment } from './instance.ts'
import { processStartedAt } from './process-start.ts'
import { ownDeployment, serverResources } from './resources.ts'
import { PaseoRuntime, type Runtime, stopBudgetMs } from './runtime.ts'
import type { PaseoInstallation } from './storage.ts'

export type { ProviderModel } from './policy.ts'
export type { Lease, Runtime } from './runtime.ts'

const shutdownReserveMs = 2000
/** Lifecycle owner named to the activity registry, which must confirm the runtime's destruction. */
const owner = 'oa-paseo-runtime'
const defaultTimeoutMs = 15_000
const defaultRetries = 2
const defaultDelayMs = 250

/** Desktop Host runtime service. */
export const name = 'oaPaseoRuntime'
/** The workspace owns shutdown order; the local Host's identity names the installation. */
export const inject = ['workspaceRegistry', 'oaHostSource']

type OfficialClient = ReturnType<typeof createHostClient>

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** The private daemon of this installation. */
    oaPaseoRuntime: Runtime<OfficialClient>
  }
}

/** Everything about the installation comes from the running Host unless it is given here. */
export interface Config extends Partial<PaseoInstallation> {
  /**
   * Absolute directory of the running installation. The pinned `@getpaseo/server` package must resolve inside it,
   * so a workspace or machine-wide Paseo is never launched. Defaults to the installation this package belongs to.
   */
  deploymentRoot?: string
  /** Milliseconds allowed for each launch, credential read and handshake attempt. Defaults to 15000. */
  timeoutMs?: number
  /** Further connection attempts after a failure. Identity conflicts are never retried. Defaults to 2. */
  retries?: number
  /** Milliseconds to wait between connection attempts. Defaults to 250. */
  retryDelayMs?: number
}

interface Host {
  oaHostSource: HostSource
  workspaceRegistry: { activities: ActivityRegistry }
  provide(key: typeof name, service: Runtime<OfficialClient>): void
  effect(register: () => () => void | Promise<void>): void
}

/** Register before the provider so its active turns drain before daemon shutdown.
 * @param ctx Host plugin context.
 * @param config Private deployment settings.
 */
export async function apply(ctx: Host, config: Config): Promise<void> {
  const server = serverResources(config.deploymentRoot ?? ownDeployment())
  const { OA_DATA_ROOT: root = '', OA_CHANNEL: channel = '' } = process.env
  const control = await import('@getpaseo/server/daemon-control')
  const { createHostClient } = await import('@getpaseo/client/node')
  const executable = process.versions.electron ? 'electron' : 'node'
  const runtime = new PaseoRuntime({
    root, channel, installationId: ctx.oaHostSource.local().id, ...config, control, client: createHostClient, server,
    command: process.execPath, executable, stopLater: stopLater(executable), processStartedAt,
    environment: process.env, timeoutMs: config.timeoutMs ?? defaultTimeoutMs,
    retries: config.retries ?? defaultRetries, retryDelayMs: config.retryDelayMs ?? defaultDelayMs,
    // Background cleanup has no caller to reject. The journal preserves work for the next launch.
    report: (error) => {
      process.emitWarning(error instanceof Error ? error : /* plain-error: Wraps a thrown non-Error value. */ new Error(
        'Paseo lifecycle failure', { cause: error },
      ))
    },
  })
  ctx.effect(() => {
    const unregister = ctx.workspaceRegistry.activities.register(runtime, owner)
    return async () => {
      const signal = AbortSignal.timeout(stopBudgetMs + shutdownReserveMs)
      let result: StopResult | undefined
      try {
        // Only refuses new leases here: stopping gives up an opening that this would wait for.
        void runtime.freeze(signal).catch(() => {})
        result = await runtime.stop('dispose', performance.now() + stopBudgetMs, signal)
      } finally {
        // Only a confirmed stop tells the registry this source is destroyed. Without it, a source whose thaw failed
        // keeps updates blocked until the Host restarts (dsh-workspace ActivityRegistry.register).
        unregister(result)
      }
    }
  })
  ctx.provide(name, runtime)
}

/** @param executable Kind of executable the Host runs on.
 * @returns Starts `scripts/stop-later.mjs` so that it outlives the Host.
 */
function stopLater(executable: 'node' | 'electron'): Deployment<Connection>['stopLater'] {
  return (home, journal, waitMs) => {
    const script = join(import.meta.dirname, '..', 'scripts', 'stop-later.mjs')
    spawn(process.execPath, [script, home, journal, String(Math.ceil(waitMs))], {
      detached: true, stdio: 'ignore', env: supervisorEnvironment(process.env, home, executable),
    }).unref()
  }
}
