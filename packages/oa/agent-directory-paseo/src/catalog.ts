/** Claude Code's catalog entry for one Host and working directory, kept current from the daemon's snapshots. */
import { randomUUID } from 'node:crypto'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { Lease, Runtime } from '@openatelier/paseo-runtime'
import type {
  AgentEntry, AgentId, Availability, CatalogFrame, CatalogQuery, Capability, Choice, Login,
} from '@openatelier/agent-contracts/public'
import type { PaseoClient as Client, Snapshot } from './client.ts'
import { claude, inspectClaude, readLogin } from './discovery.ts'
import { ProviderFailure } from './failure.ts'
import { leases } from './leases.ts'
import { SnapshotWatch } from './snapshot-watch.ts'

type Installation = Awaited<ReturnType<typeof inspectClaude>>

/** What one check of the command found: its installation, then the account it reports. */
export interface Check {
  readonly installation: Installation
  readonly login: Login
}

/** A live view that an explicit refresh of the same Host, directory and connection asks to check again. */
interface View {
  readonly query: CatalogQuery
  readonly generation: number
  readonly watch: SnapshotWatch
}

/** The logical agent this provider registers on every Host. */
export const claudeCodeId = brandString<AgentId>('claude-code')
const label = 'Claude Code'
// Plan mode stays out of the options and defaults: 0311 offers no plan approval flow.
const excludedModes = new Set(['plan'])
const usable: readonly Capability[] = ['create', 'send']
const states: Record<Snapshot['status'], Availability> = {
  ready: 'ready', loading: 'loading', error: 'error', unavailable: 'error',
}

/** @param snapshot Claude's daemon entry.
 * @returns Models a user may select, with the daemon's default among them.
 */
export function selectableModels(snapshot: Snapshot) {
  return (snapshot.models ?? []).filter(model => model.isSelectable !== false)
}

/** @param snapshot Claude's daemon entry.
 * @returns Modes offered to the user, never plan mode.
 */
export function offeredModes(snapshot: Snapshot) {
  return (snapshot.modes ?? []).filter(mode => !excludedModes.has(mode.id))
}

function choice(id: string, name: string, description: string | undefined): Choice {
  return { id, label: name, description: description ?? '' }
}

/** Build the public entry from the daemon's view. Unknown or missing information never reads as ready.
 * @param query Host and directory being described.
 * @param snapshot Claude's entry in the daemon snapshot.
 * @param check The latest check of the command, absent until its installation is known.
 * @returns The public catalog entry.
 */
export function claudeEntry(query: CatalogQuery, snapshot: Snapshot | undefined, check: Check | undefined): AgentEntry {
  const entry: AgentEntry = {
    hostId: query.hostId, id: claudeCodeId, label, availability: 'disabled', login: 'not-applicable',
    models: [], modes: [], defaults: {}, capabilities: [],
  }
  if (!snapshot?.enabled) {
    return entry
  }
  if (!check) {
    return { ...entry, availability: 'loading', login: 'checking' }
  }
  const { installation, login } = check
  if (installation.availability !== 'installed') {
    return { ...entry, availability: installation.availability }
  }
  const availability = states[snapshot.status]
  const models = selectableModels(snapshot)
  const modes = offeredModes(snapshot)
  const defaultModel = models.find(model => model.isDefault)
  const defaultMode = modes.find(mode => mode.id === snapshot.defaultModeId)
  // Unknown is a wrapper or an older command that does not report the account; only a confirmed sign-out blocks.
  const isAccountSettled = login === 'authenticated' || login === 'unknown'
  const isUsable = availability === 'ready' && isAccountSettled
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
  return { ...claudeEntry(query, undefined, undefined), availability: 'unreachable', login: 'unknown' }
}

/** Streams Claude's entry and reports every observed discovery to the runtime's exit protection. */
export class ClaudeCatalog {
  private readonly views = new Set<View>()

  /** @param runtime Shared private daemon.
   * @param report Host warning for a check that failed on a live connection.
   */
  constructor(private readonly runtime: Runtime<Client>, private readonly report: (error: unknown) => void) {}

  /** @param query Host and directory to describe.
   * @param signal Ends the stream and releases its lease.
   * @yields A baseline, then upserts. A lost connection reports the agent unreachable until a lease is regained.
   */
  async *follow(query: CatalogQuery, signal: AbortSignal): AsyncGenerator<CatalogFrame> {
    let first = true
    const frame = (entry: AgentEntry): CatalogFrame => {
      const kind = first ? 'baseline' : 'upsert'
      first = false
      return kind === 'baseline' ? { kind, entries: [entry] } : { kind, entry }
    }
    for await (const lease of leases(this.runtime, signal)) {
      if (!lease) {
        yield frame(unreachable(query))
        continue
      }
      for await (const entry of this.observe(lease, query, AbortSignal.any([signal, lease.lost]))) {
        yield frame(entry)
      }
      if (lease.lost.aborted) {
        yield frame(unreachable(query))
      }
    }
  }

  /** An explicit refresh is protected from its start until the daemon answers, even when nothing changed. Live views of
   * the same directory then check the command and account again. A disabled source is not probed.
   * @param query Directory to refresh.
   * @param signal Caller cancellation.
   */
  async refresh(query: CatalogQuery, signal: AbortSignal): Promise<void> {
    const lease = await this.runtime.acquire(signal)
    try {
      const { client, generation } = lease
      const request = query.cwd === undefined ? {} : { cwd: query.cwd }
      const { entries } = await client.getProvidersSnapshot(request)
      if (!entries.find(entry => entry.provider === claude)?.enabled) {
        return
      }
      signal.throwIfAborted()
      // Several catalogs may share the runtime, so the key must not repeat across them.
      const key = `refresh:${randomUUID()}`
      this.runtime.recordProbe(key, generation, 'start')
      try {
        const { acknowledged } = await client.refreshProvidersSnapshot({ providers: [claude], ...request })
        if (!acknowledged) {
          throw new ProviderFailure('unknown-result', 'Claude refresh was not acknowledged')
        }
      } finally {
        this.runtime.recordProbe(key, generation, 'finish')
      }
      for (const view of this.views) {
        const isSameView = view.query.hostId === query.hostId && view.query.cwd === query.cwd && view.generation === generation
        if (isSameView) {
          view.watch.recheck()
        }
      }
    } finally {
      lease.release()
    }
  }

  private async *observe(lease: Lease<Client>, query: CatalogQuery, scope: AbortSignal): AsyncGenerator<AgentEntry> {
    const watch = new SnapshotWatch({ runtime: this.runtime, lease, cwd: query.cwd, report: this.report })
    const view: View = { query, generation: lease.generation, watch }
    const wakes = watch.changes(scope)
    this.views.add(view)
    let check: Check | undefined
    let checked = 0
    let published = ''
    // Awaits below can end the scope, so read the flag afresh instead of relying on narrowing.
    const ended = () => scope.aborted
    const remember = (entry: AgentEntry) => {
      published = JSON.stringify(entry)
      return entry
    }
    try {
      await watch.open(scope)
      while (!ended()) {
        const snapshot = watch.current
        // A disabled source shows no check, and enabling it again asks for a new one.
        const isOwed = snapshot?.enabled === true && watch.checks !== checked
        if (isOwed) {
          check = undefined
        }
        const entry = claudeEntry(query, snapshot, check)
        // A wake may bring no visible change, such as a global probe or a repeated snapshot.
        if (JSON.stringify(entry) !== published) {
          yield remember(entry)
        }
        if (!isOwed) {
          await wakes.next()
          continue
        }
        checked = watch.checks
        for await (const stage of this.check(lease, scope)) {
          // A refresh, a re-enabled source or a lost connection makes this result late. The loop starts again.
          const isCurrent = !ended() && watch.checks === checked
          if (!isCurrent) {
            break
          }
          check = stage
          yield remember(claudeEntry(query, watch.current, check))
        }
      }
    } catch (error) {
      if (!scope.aborted) {
        throw error
      }
    } finally {
      this.views.delete(view)
      watch.close()
      await wakes.return(undefined)
    }
  }

  /** Inspection comes first. The account is read only for an installed command.
   * @param lease Connection the check runs on.
   * @param scope Ends the check without reporting its failure.
   * @yields The installation, then the account.
   */
  private async *check(lease: Lease<Client>, scope: AbortSignal): AsyncGenerator<Check> {
    const { client, generation } = lease
    const installation = await this.settle(inspectClaude(client), { availability: 'error' }, scope)
    if (installation.availability !== 'installed') {
      yield { installation, login: 'not-applicable' }
      return
    }
    yield { installation, login: 'checking' }
    if (scope.aborted) {
      return
    }
    // The daemon refreshes its global snapshot to build the diagnostic, and may publish nothing when it is unchanged.
    // The probe ends when the daemon answers, not when the reader takes the result.
    const key = `diagnostic:${randomUUID()}`
    this.runtime.recordProbe(key, generation, 'start')
    let login: Login
    try {
      login = await this.settle(readLogin(client), 'unknown', scope)
    } finally {
      this.runtime.recordProbe(key, generation, 'finish')
    }
    yield { installation, login }
  }

  /** A failed check reads as its fallback. The failure goes to the Host unless the connection or reader ended it.
   * @param work Check in progress.
   * @param fallback What a failure means for the entry.
   * @param scope Connection and reader.
   * @returns The result or the fallback.
   */
  private async settle<T>(work: Promise<T>, fallback: T, scope: AbortSignal): Promise<T> {
    try {
      return await work
    } catch (error) {
      if (!scope.aborted) {
        this.report(error)
      }
      return fallback
    }
  }
}
