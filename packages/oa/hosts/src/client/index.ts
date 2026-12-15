/** The browser publishes the connected Host only after receiving its identity. */
import type { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import remote from '@openatelier/hosts/remote'
import { HOSTS_SERVICE, type HostId, type HostEntry } from '../contract.ts'

/** Mount the local identity contribution on the window's connection. */
export const inject = ['remote']

/** Publish the local row for this connection's lifetime.
 * @param ctx - Browser context with its active transport.
 * @returns Disposer for the host list and its remote contribution.
 */
export async function apply(ctx: Context): Promise<() => Promise<void>> {
  const unmount = await ctx.remote.$mount(remote)
  const owner = ctx.inject(['remote.localHostIdentity'], async (scope) => {
    const result = await scope.remote.localHostIdentity.describe()
    if (!result.ok) throw new Error('Failed to read local host identity', { cause: result.error })
    const local = brandString<HostId>(result.value.id)
    const entry: HostEntry = Object.freeze({ id: local, name: result.value.name, isLocal: true, online: true })
    const hosts = Object.freeze([entry])
    return scope.reflect.provide(HOSTS_SERVICE, {
      local,
      list: { getSnapshot: () => hosts, subscribe: () => () => {} },
    })
  })
  try {
    await owner
  } catch (error) {
    await owner.dispose()
    await unmount()
    throw error
  }
  return async () => {
    await owner.dispose()
    await unmount()
  }
}
