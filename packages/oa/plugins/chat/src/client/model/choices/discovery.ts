import { methods, remoteError, type ProviderSnapshot } from '@openatelier/contracts-backend'
import type { ProviderUpdate } from '@openatelier/frontend-plugin-kernel'
import type { PartHost, ChoicesState, ChoiceSource } from '../types.ts'
import { existingWorkspace, location } from './opening.ts'

export function sameLocation(a?: ChoiceSource, b?: ChoiceSource) {
  return a?.kind === b?.kind && (a?.kind !== 'directory' || (b?.kind === 'directory' && a.path === b.path))
}

export function providerCatalog(host: PartHost<ChoicesState>,
  resolve: (change: Partial<ChoicesState>) => void, resetControls: () => void) {
  const { read, write, api } = host
  let discovery: { cwd?: string; pushed?: ProviderSnapshot; finished: boolean; revision: number } | undefined
  let workspaceId: string | undefined
  function reset() {
    resetControls()
    discovery = undefined
  }
  function accept(providers: ProviderSnapshot) {
    resolve({ providers, error: null })
  }
  async function discover(refresh = false) {
    reset()
    const client = api()
    const { session, choices } = read()
    if (!client) return
    const base = session.bootstrap?.workspace
    const source = session.target ? undefined : location(choices.draft, choices.preferences, base?.cwd)
    const cwd = session.agent?.cwd ?? (source?.kind === 'directory' ? source.path : undefined)
    if (!source && !session.agent) {
      write({ source, loading: false, opening: undefined, selection: undefined, error: null, providers: null })
      return
    }
    const active: NonNullable<typeof discovery> = { cwd, finished: false, revision: 0 }
    discovery = active
    const current = () => discovery === active
    workspaceId = undefined
    const retain = session.agent ? choices.providers?.cwd === cwd : sameLocation(source, choices.source)
    write({ source, loading: true, opening: undefined, selection: session.agent || retain ? choices.selection : undefined,
      error: null, providers: retain ? choices.providers : null })
    try {
      const options = cwd ? { cwd } : {}
      if (refresh) {
        await client.invoke(methods.refreshProviders, [options])
        if (!current()) return
      }
      const [providers, id] = await Promise.all([
        client.invoke(methods.providers, [options]),
        source?.kind === 'directory' && source.path === base?.cwd
          ? base.id : source?.kind === 'directory' ? existingWorkspace(client, source.path, current) : undefined,
      ])
      if (!current()) return
      workspaceId = id
      active.finished = true
      accept(active.pushed ?? providers)
    } catch (error) {
      if (current()) write({ loading: false, opening: undefined, error: remoteError(error) })
    }
  }
  async function providers(payload: ProviderUpdate) {
    const client = api()
    const owner = discovery
    if (!client || !owner) return
    const { cwd } = owner
    if ('snapshot' in payload) {
      const revision = ++owner.revision
      const current = () => owner === discovery && revision === owner.revision && !payload.signal.aborted
      try {
        const value = await payload.snapshot(cwd, () => client.invoke(methods.providers, [cwd ? { cwd } : {}]))
        if (!current()) return
        owner.pushed = value
      } catch (error) {
        if (current()) write({ loading: false, opening: undefined, error: remoteError(error) })
        return
      }
    } else {
      if (payload.cwd !== cwd) return
      owner.revision++
      owner.pushed = { ...payload, requestId: 'providers_snapshot_update' }
    }
    if (owner.finished) accept(owner.pushed)
  }
  function attached(cwd: string) {
    if (cwd !== discovery?.cwd) return void discover()
    resetControls()
    write({ opening: undefined, source: undefined, loading: false })
  }
  return { discover, reset, providers, attached, ready: () => discovery?.finished, workspaceId: () => workspaceId }
}
