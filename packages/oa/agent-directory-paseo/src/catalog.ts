/** Claude Code's catalog entry for one Host and working directory, kept current from the daemon's snapshots. */
import { createHash } from 'node:crypto'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { Lease, Runtime } from '@openatelier/paseo-runtime'
import type {
  AgentEntry, AgentId, Availability, CatalogFrame, CatalogQuery, Capability, Choice, Login,
} from '@openatelier/agent-contracts/public'
import type { PaseoClient as Client, Snapshot } from './client.ts'
import { claude, inspectClaude, readLogin } from './discovery.ts'
import { ProviderFailure } from './failure.ts'
import { UpdateBuffer } from './update-buffer.ts'

type Installation = Awaited<ReturnType<typeof inspectClaude>>

/** The logical agent this provider registers on every Host. */
export const claudeCodeId = brandString<AgentId>('claude-code')
const label = 'Claude Code'
const updateEvent = 'providers_snapshot_update'
// Plan mode stays out of the options and defaults: 0311 offers no plan approval flow.
const excludedModes = new Set(['plan'])
const usable: readonly Capability[] = ['create', 'send']
const states: Record<Snapshot['status'], Availability> = {
  ready: 'ready', loading: 'loading', error: 'error', unavailable: 'error',
}

/** @param cwd Directory of the query, or undefined for the global catalog.
 * @returns A probe key that names the directory without exposing its path in Host warnings.
 */
function snapshotKey(cwd: string | undefined): string {
  return 'snapshot:' + createHash('sha256').update(cwd ?? '').digest('hex').slice(0, 16)
}

function choice(id: string, name: string, description: string | undefined): Choice {
  return { id, label: name, description: description ?? '' }
}

/** Build the public entry from the daemon's view. Unknown or missing information never reads as ready.
 * @param query Host and directory being described.
 * @param snapshot Claude's entry in the daemon snapshot.
 * @param installation Installation check, absent until it has run.
 * @param login Account state, absent until it has been read.
 * @returns The public catalog entry.
 */
export function claudeEntry(
  query: CatalogQuery,
  snapshot: Snapshot | undefined,
  installation: Installation | undefined,
  login: Login,
): AgentEntry {
  const entry: AgentEntry = {
    hostId: query.hostId, id: claudeCodeId, label, availability: 'disabled', login: 'not-applicable',
    models: [], modes: [], defaults: {}, capabilities: [],
  }
  if (!snapshot?.enabled) {
    return entry
  }
  if (!installation) {
    return { ...entry, availability: 'loading', login: 'checking' }
  }
  if (installation.availability !== 'installed') {
    return { ...entry, availability: installation.availability }
  }
  const availability = states[snapshot.status]
  const models = (snapshot.models ?? []).filter(model => model.isSelectable !== false)
  const modes = (snapshot.modes ?? []).filter(mode => !excludedModes.has(mode.id))
  const defaultModel = models.find(model => model.isDefault)
  const defaultMode = modes.find(mode => mode.id === snapshot.defaultModeId)
  const isUsable = availability === 'ready' && login !== 'required'
  return {
    ...entry,
    availability,
    ...(installation.version === undefined ? {} : { version: installation.version }),
    login,
    models: models.map(model => choice(model.id, model.label, model.description)),
    modes: modes.map(mode => choice(mode.id, mode.label, mode.description)),
    defaults: {
      ...(defaultModel ? { modelId: defaultModel.id } : {}),
      ...(defaultMode ? { modeId: defaultMode.id } : {}),
    },
    capabilities: isUsable ? usable : [],
  }
}

/** The daemon cannot be reached, so nothing about Claude is known. */
function unreachable(query: CatalogQuery): AgentEntry {
  return { ...claudeEntry(query, undefined, undefined, 'unknown'), availability: 'unreachable', login: 'unknown' }
}

/** Streams Claude's entry and reports every observed discovery to the runtime's exit protection. */
export class ClaudeCatalog {
  private refreshes = 0

  constructor(private readonly runtime: Runtime<Client>) {}

  /** @param query Host and directory to describe.
   * @param signal Ends the stream and releases its lease.
   * @yields A baseline, then upserts. A lost connection reports the agent unreachable until a lease is regained.
   */
  async *follow(query: CatalogQuery, signal: AbortSignal): AsyncGenerator<CatalogFrame> {
    // Awaits below can cancel the stream, so read the flag afresh instead of relying on the loop condition.
    const ended = () => signal.aborted
    let first = true
    const frame = (entry: AgentEntry): CatalogFrame => {
      const kind = first ? 'baseline' : 'upsert'
      first = false
      return kind === 'baseline' ? { kind, entries: [entry] } : { kind, entry }
    }
    while (!signal.aborted) {
      let lease: Lease<Client>
      try {
        lease = await this.runtime.acquire(signal)
      } catch (error) {
        if (ended()) {
          return
        }
        yield frame(unreachable(query))
        // Retrying here would relaunch a failing daemon forever. Another caller's lease, such as an explicit refresh, reconnects it.
        await this.online(signal, error)
        continue
      }
      try {
        for await (const entry of this.observe(lease, query, AbortSignal.any([signal, lease.lost]))) {
          yield frame(entry)
        }
      } finally {
        lease.release()
      }
      if (!ended()) {
        yield frame(unreachable(query))
      }
    }
  }

  /** An explicit refresh is protected from its start until the daemon answers, even when nothing changed.
   * @param query Directory to refresh.
   * @param signal Caller cancellation.
   */
  async refresh(query: CatalogQuery, signal: AbortSignal): Promise<void> {
    const lease = await this.runtime.acquire(signal)
    const key = `refresh:${String(++this.refreshes)}`
    this.runtime.recordProbe(key, lease.generation, 'start')
    try {
      const request = { providers: [claude] satisfies ['claude'], ...(query.cwd === undefined ? {} : { cwd: query.cwd }) }
      const { acknowledged } = await lease.client.refreshProvidersSnapshot(request)
      if (!acknowledged) {
        throw new ProviderFailure('unknown-result', 'Claude refresh was not acknowledged')
      }
    } finally {
      this.runtime.recordProbe(key, lease.generation, 'finish')
      lease.release()
    }
  }

  private async *observe(lease: Lease<Client>, query: CatalogQuery, scope: AbortSignal): AsyncGenerator<AgentEntry> {
    const { client, generation } = lease
    const updates = new UpdateBuffer<readonly Snapshot[]>()
    // Subscribe before reading so no change between the read and the first update is lost.
    const unsubscribe = client.subscribe((event) => {
      if (event.type === updateEvent && event.payload.cwd === query.cwd) {
        updates.push(event.payload.entries)
      }
    })
    const interest = client.observeEvents([updateEvent] satisfies ['providers_snapshot_update'], { signal: scope })
    const key = snapshotKey(query.cwd)
    let loading = false
    const track = (snapshot: Snapshot | undefined) => {
      const isLoading = snapshot?.status === 'loading'
      if (isLoading && !loading) {
        this.runtime.recordProbe(key, generation, 'start')
      }
      if (!isLoading) {
        // Without a matching start this is the first stable baseline the runtime waits for after attaching.
        this.runtime.recordProbe(key, generation, 'finish')
      }
      loading = isLoading
    }
    try {
      await interest.ready
      const request = query.cwd === undefined ? {} : { cwd: query.cwd }
      let snapshot = (await client.getProvidersSnapshot(request)).entries.find(entry => entry.provider === claude)
      track(snapshot)
      yield claudeEntry(query, snapshot, undefined, 'checking')
      const installation = snapshot?.enabled ? await inspectClaude(client) : undefined
      let login: Login = installation?.availability === 'installed' ? 'checking' : 'not-applicable'
      yield claudeEntry(query, snapshot, installation, login)
      if (login === 'checking') {
        login = await readLogin(client)
        yield claudeEntry(query, snapshot, installation, login)
      }
      for await (const entries of updates.drain(scope)) {
        snapshot = entries.find(entry => entry.provider === claude)
        track(snapshot)
        yield claudeEntry(query, snapshot, installation, login)
      }
    } catch (error) {
      if (!scope.aborted) {
        throw error
      }
    } finally {
      unsubscribe()
      await interest.release()
    }
  }

  private async online(signal: AbortSignal, cause: unknown): Promise<void> {
    try {
      for await (const health of this.runtime.observe(signal)) {
        if (health.state === 'online') {
          return
        }
      }
    } catch (error) {
      if (!signal.aborted) {
        throw new ProviderFailure('offline', 'Paseo runtime stopped reporting health', { cause: [cause, error] })
      }
    }
  }
}
