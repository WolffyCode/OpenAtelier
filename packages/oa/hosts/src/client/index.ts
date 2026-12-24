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
import {
  HOST_STATUS_SERVICE, HOSTS_SERVICE, type HostId, type HostLink, type HostsService, type HostWay,
} from '../contract.ts'
import { OA_HOST_IDENTITY_FAILED, OA_HOST_UNANSWERED } from '../error-codes.ts'
import { desktopBackendRestart } from '../desktop-boot.ts'
import { describeWindow } from './window-diagnostics.ts'
import { HostList } from './host-list.ts'
import { ConnectionHostLink } from './host-link.ts'

/** Mount the local identity contribution on the window's connection, and follow the connection's state. */
export const inject = ['remote', 'connection']

/** No other computer can be connected to yet, and nothing reads the user's SSH configuration. */
const NO_NAMES: readonly string[] = []
const NO_ROUTES: Pick<HostsService, 'connectable' | 'sshNames'> = {
  connectable: [], sshNames: { getSnapshot: () => NO_NAMES, subscribe: () => () => {} },
}

/** The hosts of one window, of which its own is the only one so far. */
function hostsOf(scope: Context, local: HostId, computerName: string, link: HostLink): HostsService {
  // Only the desktop application can restart its Host, and only there the Host runs with the window.
  const way: HostWay = link.restart === undefined ? { kind: 'page', address: window.location.host } : { kind: 'local' }
  const list = new HostList([{ id: local, name: computerName, isLocal: true, way }])
  type Reply<Answer> = { ok: true; value: Answer } | { ok: false; error: unknown }
  const ask = async <Answer>(hostId: HostId, question: () => Promise<Reply<Answer>>): Promise<Answer> => {
    if (hostId !== local) throw new HarnessError('This window has no link to the host', OA_HOST_UNANSWERED)
    const answer = await question()
    if (!answer.ok) throw new HarnessError('The host did not answer', OA_HOST_UNANSWERED, { cause: answer.error })
    return answer.value
  }
  const { localHostComputer } = scope.remote
  return {
    ...NO_ROUTES, local, list: list.entries,
    relabel: (hostId, change) => { list.relabel(hostId, change) },
    describe: hostId => ask(hostId, () => localHostComputer.describe()),
    diagnostics: async (hostId) => {
      const told = await ask(hostId, () => localHostComputer.diagnostics())
      return `${describeWindow(way, link.status.getSnapshot())}\n${told}\n`
    },
  }
}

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
  const owner = ctx.inject(['remote.localHostIdentity', 'remote.localHostComputer'], async (scope) => {
    const result = await scope.remote.localHostIdentity.describe()
    if (!result.ok) throw new HarnessError('Failed to read local host identity', OA_HOST_IDENTITY_FAILED, { cause: result.error })
    const local = brandString<HostId>(result.value.id)
    localId = local
    return scope.reflect.provide(HOSTS_SERVICE, hostsOf(scope, local, result.value.name, link))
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
