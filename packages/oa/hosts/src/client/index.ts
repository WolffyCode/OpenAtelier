/**
 * The browser publishes the link to its host from the start, and the connected Host only after receiving its identity.
 * @module
 */
import { HarnessError } from '@deepseek-ai/dsh-error'
import type { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type { ConnectionHandle } from '@deepseek-ai/dsh-client-connection/client'
import remote from '@openatelier/hosts/remote'
import { HOST_STATUS_SERVICE, HOSTS_SERVICE, type HostId, type HostEntry } from '../contract.ts'
import { OA_HOST_IDENTITY_FAILED } from '../error-codes.ts'
import { desktopBackendRestart } from '../desktop-boot.ts'
import { ConnectionHostLink } from './host-link.ts'

/** Mount the local identity contribution on the window's connection, and follow the connection's state. */
export const inject = ['remote', 'connection']

/** Publish the link to the local host at once, and the local row once its identity is read, for this connection's lifetime.
 * @param ctx - Browser context with its active transport.
 * @returns Disposer for the host list, the link and the remote contribution.
 */
export async function apply(ctx: Context): Promise<() => Promise<void>> {
  const link = new ConnectionHostLink(ctx.get('connection') as ConnectionHandle, desktopBackendRestart())
  let localId: HostId | undefined
  const releaseStatus = ctx.reflect.provide(HOST_STATUS_SERVICE, {
    local: link,
    of: (hostId: HostId) => hostId === localId ? link : undefined,
  })
  const releaseLink = async () => {
    await releaseStatus()
    link.dispose()
  }
  const unmount = await ctx.remote.$mount(remote).catch(async (error: unknown) => {
    await releaseLink()
    throw error
  })
  const owner = ctx.inject(['remote.localHostIdentity'], async (scope) => {
    const result = await scope.remote.localHostIdentity.describe()
    if (!result.ok) throw new HarnessError('Failed to read local host identity', OA_HOST_IDENTITY_FAILED, { cause: result.error })
    const local = brandString<HostId>(result.value.id)
    localId = local
    const entry: HostEntry = Object.freeze({ id: local, name: result.value.name, isLocal: true })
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
    await releaseLink()
    throw error
  }
  return async () => {
    await owner.dispose()
    await unmount()
    await releaseLink()
  }
}
