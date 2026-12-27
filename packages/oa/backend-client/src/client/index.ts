/**
 * The backend service in the browser.
 * @module @openatelier/backend-client/client
 */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import remote from '@openatelier/backend/remote'
import type { Backend } from '@openatelier/backend-contract'
import { remoteBackend } from './remote-backend.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Conversations and everything else the paseo service does, by computer. */
    oaBackend: Backend
  }
}

/** The connection of the window. */
export const inject = ['remote']

/**
 * Offer the backend to the plugins of this window.
 * @param ctx - browser plugin scope.
 * @returns release of the connection's part.
 */
export async function apply(ctx: Context): Promise<() => Promise<void>> {
  const unmount = await ctx.remote.$mount(remote)
  ctx.inject(['remote.oaBackendWire'], (scope) => { scope.provide('oaBackend', remoteBackend(scope.remote.oaBackendWire)) })
  return unmount
}
