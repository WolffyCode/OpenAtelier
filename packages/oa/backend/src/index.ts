/**
 * The backend service. Only the plugin entry leaves this package: Paseo's client, its socket and its folder stay inside.
 * @module @openatelier/backend
 */
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type {} from '@openatelier/agent-directory'
import type {} from '@openatelier/paseo-runtime'
import { borrowKernel } from './borrowed-kernel.ts'
import { createHooks } from './hooks/index.ts'
import { createAdapters } from './passthrough/adapters.ts'
import { isPrivateFile } from './private-files.ts'
import { BackendWire } from './remote.ts'
import { OaBackend } from './service.ts'
import { Windows } from './windows.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Conversations and everything else the paseo service does. */
    oaBackend: OaBackend
  }
}

/** Cordis plugin name. */
export const name = 'oaBackend'
/** What runs the paseo service, and who this computer is. */
export const inject = ['oaPaseoRuntime', 'oaHostSource']

/** How long to wait for plugins and how far a window may fall behind. */
export interface Config {
  /** Items of one subscription that may wait for a slow window before it has to open it again. */
  backlogLimit: number
  /** Milliseconds one plugin may take before a conversation is created or a message is sent. */
  hookMs: number
  /** Milliseconds all plugins together may take there. */
  hooksTogetherMs: number
}

const DEFAULT_BACKLOG_LIMIT = 10_000
const DEFAULT_HOOK_MS = 2_000
const DEFAULT_HOOKS_TOGETHER_MS = 5_000

/** Waits and bounds, set by the deployment. */
export const Config: z<Config> = z.object({
  backlogLimit: z.natural().min(1).default(DEFAULT_BACKLOG_LIMIT),
  hookMs: z.natural().min(1).default(DEFAULT_HOOK_MS),
  hooksTogetherMs: z.natural().min(1).default(DEFAULT_HOOKS_TOGETHER_MS),
})

/**
 * Offer the backend to the plugins of this computer and to its windows.
 * @param ctx - deployment context.
 * @param config - waits and bounds.
 */
export function apply(ctx: Context, config: Config): void {
  const { OA_DATA_ROOT: root } = process.env
  if (!root) throw /* plain-error: A deployment without its data folder fails at load. */ new Error('OA_DATA_ROOT is required')
  const kernel = borrowKernel(ctx.oaPaseoRuntime, join(root, 'paseo'))
  const backend = new OaBackend(ctx, {
    hostId: ctx.oaHostSource.local().id,
    kernel,
    hooks: createHooks({ eachMs: config.hookMs, togetherMs: config.hooksTogetherMs }),
    adapters: createAdapters((cwd, path) => isPrivateFile(kernel.home, cwd, path)),
    backlogLimit: config.backlogLimit,
    tellFailed: (plugins) => { ctx.logger.warn('A message went without what these plugins add', plugins) },
    windows: new Windows(),
  })
  new BackendWire(ctx, backend)
}
