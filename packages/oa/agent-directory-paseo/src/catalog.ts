/** Claude Code's catalog entry for one Host and working directory, kept current from the daemon's snapshots. */
import { randomUUID } from 'node:crypto'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { Lease, Runtime } from '@openatelier/paseo-runtime'
import type { AgentReport, ReportFrame } from '@openatelier/agent-contracts/host'
import type {
  AgentId, Availability, CatalogQuery, Capability, Choice, Login, SupplierId,
} from '@openatelier/agent-contracts/public'
import type { PaseoClient as Client, ProviderSnapshot } from './client.ts'
import type { ClaudeAccount } from './account.ts'
import { claude, inspectClaude } from './discovery.ts'
import { ProviderFailure } from './failure.ts'
import { Guard, leases, Moment, type Offer, outlet, scoped, valueOf, withLease } from './leases.ts'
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
/** The connection that uses the command's own sign-in and settings. */
export const officialSupplier = brandString<SupplierId>('official')
const officialLabel = 'Claude Code'
// Plan mode stays out of the options and defaults: 0311 offers no plan approval flow.
const excludedModes = new Set(['plan'])
/** Claude Code's mode that asks before each tool use. It is the default here whatever the daemon's default is (Paseo
 * 0.21.4 defaults to auto, where a classifier approves on the user's behalf): every new request is asked anew, and
 * nothing is approved for the user (design §1.3). The other offered modes stay choosable.
 */
export const askEveryTime = 'default'
const usable: readonly Capability[] = ['create', 'send', 'follow', 'cancel', 'respond']
const sendOnly: readonly Capability[] = ['send', 'follow', 'cancel', 'respond']
const states: Record<ProviderSnapshot['status'], Availability> = {
  ready: 'ready', loading: 'loading', error: 'error', unavailable: 'error',
}

/** @param snapshot Claude's daemon entry.
 * @returns Models a user may select, with the daemon's default among them.
 */
export function selectableModels(snapshot: ProviderSnapshot) {
  return (snapshot.models ?? []).filter(model => model.isSelectable !== false)
}

/** @param snapshot Claude's daemon entry.
 * @returns Modes offered to the user, never plan mode.
 */
export function offeredModes(snapshot: ProviderSnapshot) {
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
export function claudeEntry(query: CatalogQuery, snapshot: ProviderSnapshot | undefined, check: Check | undefined): AgentReport {
  const entry: AgentReport = {
    hostId: query.hostId, id: claudeCodeId, availability: 'disabled', login: 'not-applicable',
    suppliers: [], modes: [], defaults: {}, inputs: { prompt: {}, mcp: {}, plugins: [] }, capabilities: [],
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
  const defaultMode = modes.find(mode => mode.id === askEveryTime)
  // Unknown is a wrapper or an older command that does not report the account; only a confirmed sign-out blocks.
  const isAccountSettled = login === 'authenticated' || login === 'unknown'
  const isUsable = availability === 'ready' && isAccountSettled
  // Creation needs a model to offer. Sending to an existing Session does not.
  const offered = models.length > 0 ? usable : sendOnly
  return {
    ...entry,
    availability,
    ...(installation.version === undefined ? {} : { version: installation.version }),
    login,
    suppliers: models.length === 0 ? [] : [{
      id: officialSupplier, label: officialLabel, official: true, status: 'ready',
      models: models.map(({ id, label, description, thinkingOptions, defaultThinkingOptionId }) => ({
        ...choice(id, label, description),
        strengths: (thinkingOptions ?? []).map(option => choice(option.id, option.label, option.description)),
        ...(defaultThinkingOptionId === undefined ? {} : { defaultStrengthId: defaultThinkingOptionId }),
      })),
      ...(defaultModel ? { defaultModelId: defaultModel.id } : {}),
    }],
    modes: modes.map(mode => ({ ...choice(mode.id, mode.label, mode.description), unattended: mode.isUnattended === true })),
    defaults: {
      ...(models.length === 0 ? {} : { supplierId: officialSupplier }),
      ...(defaultMode ? { modeId: defaultMode.id } : {}),
    },
    capabilities: isUsable ? offered : [],
  }
}

/** The daemon cannot be reached, so nothing about Claude is known. */
function unreachable(query: CatalogQuery): AgentReport {
  return { ...claudeEntry(query, undefined, undefined), availability: 'unreachable', login: 'unknown' }
}

/** Streams Claude's entry and reports every observed discovery to the runtime's exit protection. */
export class ClaudeCatalog {
  private readonly views = new Set<View>()

  /** @param runtime Shared private daemon.
   * @param account The connection's account, shared with the Sessions.
   * @param report Host warning for a check that failed on a live connection.
   */
  constructor(
    private readonly runtime: Runtime<Client>,
    private readonly account: ClaudeAccount,
    private readonly report: (error: unknown) => void,
  ) {}

  /** @param query Host and directory to describe.
   * @param signal Ends the stream and releases its lease.
   * @returns A baseline, then upserts. A lost connection reports the agent unreachable until a lease is regained.
   */
  follow(query: CatalogQuery, signal: AbortSignal): AsyncIterableIterator<ReportFrame> {
    return outlet(this.frames(query, signal))
  }

  private async *frames(query: CatalogQuery, signal: AbortSignal): AsyncGenerator<Offer<ReportFrame>> {
    let first = true
    const frame = (entry: AgentReport): ReportFrame => {
      const kind = first ? 'baseline' : 'upsert'
      first = false
      return kind === 'baseline' ? { kind, entries: [entry] } : { kind, entry }
    }
    const unreachableNow: Offer<ReportFrame> = () => (signal.aborted ? undefined : frame(unreachable(query)))
    for await (const lease of leases(this.runtime, signal)) {
      if (!lease) {
        yield unreachableNow
        continue
      }
      const scope = AbortSignal.any([signal, lease.lost])
      for await (const offer of scoped(this.observe(lease, query, scope), scope)) {
        yield () => {
          const entry = offer()
          return entry && frame(entry)
        }
      }
      if (lease.lost.aborted) {
        yield unreachableNow
      }
    }
  }

  /** An explicit refresh is protected from its start until the daemon answers, even when nothing changed. The account
   * and live views of the same directory then check again. A disabled source is not probed.
   * @param query Directory to refresh.
   * @param signal Caller cancellation.
   */
  refresh(query: CatalogQuery, signal: AbortSignal): Promise<void> {
    return withLease(this.runtime, signal, async (guard) => {
      const { generation } = guard.lease
      const request = query.cwd === undefined ? {} : { cwd: query.cwd }
      const { entries } = (await guard.run(client => client.getProvidersSnapshot(request))).take()
      if (!entries.find(entry => entry.provider === claude)?.enabled) {
        return
      }
      // Several catalogs may share the runtime, so the key must not repeat across them.
      const key = `refresh:${randomUUID()}`
      // The snapshot was taken in this synchronous run, so the refresh below goes out on the same check.
      this.runtime.recordProbe(key, generation, 'start')
      try {
        const { acknowledged } = (await guard.run(client => client.refreshProvidersSnapshot({ providers: [claude], ...request }))).take()
        if (!acknowledged) {
          throw new ProviderFailure('unknown-result', 'Claude refresh was not acknowledged')
        }
      } finally {
        this.runtime.recordProbe(key, generation, 'finish')
      }
      this.account.forget(guard)
      for (const view of this.views) {
        const isSameView = view.query.hostId === query.hostId && view.query.cwd === query.cwd && view.generation === generation
        if (isSameView) {
          view.watch.recheck()
        }
      }
    }, ({ outcome }) => { valueOf(outcome) })
  }

  /** Offers are built where they are handed out (`outlet`), so a frame shows the connection, the snapshot and the
   * account as they are then. The view itself checks it is still live each time it resumes, before it changes anything
   * shared, so a view resuming after its connection was replaced cannot make the newer connection check again.
   */
  private async *observe(lease: Lease<Client>, query: CatalogQuery, scope: AbortSignal): AsyncGenerator<Offer<AgentReport>> {
    const guard = new Guard(lease, scope)
    const watch = new SnapshotWatch({ runtime: this.runtime, guard, cwd: query.cwd, report: this.report })
    const view: View = { query, generation: lease.generation, watch }
    const wakes = watch.changes(scope)
    // The account is shared by every directory on the connection, so a read for any of them updates this view.
    const unwatch = this.account.watch(() => { watch.notify() })
    // A reader parked on a frame may never resume, so its view leaves the live set as soon as it leaves.
    const leave = () => {
      this.views.delete(view)
      unwatch()
    }
    this.views.add(view)
    scope.addEventListener('abort', leave, { once: true })
    let check: Check | undefined
    let checked = 0
    let enablements = 0
    let published = ''
    // Awaits below can end the scope, so read the flag afresh instead of relying on narrowing.
    const ended = () => scope.aborted
    // A refresh, a disabled or re-enabled source or a lost connection makes a check late, before each step and after.
    const isCurrent = () => !ended() && watch.checks === checked && watch.current?.enabled === true
    const offer = (isWanted: () => boolean): Offer<AgentReport> => () => {
      const moment = Moment.of(guard)
      if (!moment || !isWanted()) {
        return undefined
      }
      const entry = claudeEntry(query, watch.current, this.shown(check, moment))
      // A wake may bring no visible change, such as a global probe or a repeated snapshot.
      const text = JSON.stringify(entry)
      if (text === published) {
        return undefined
      }
      published = text
      return entry
    }
    try {
      await watch.open(scope)
      while (!ended()) {
        // A disabled source shows no check, and enabling it again asks for a new one.
        const isOwed = watch.current?.enabled === true && watch.checks !== checked
        if (isOwed) {
          check = undefined
        }
        yield offer(() => true)
        if (!isOwed) {
          await wakes.next()
          continue
        }
        checked = watch.checks
        // A source enabled again may come back under another account, so the shared read starts over. Forgetting checks
        // the view is still live, so a view resuming after its connection was replaced leaves the newer read alone.
        if (watch.enablements !== enablements) {
          enablements = watch.enablements
          this.account.forget(guard)
        }
        for await (const stage of this.check(guard, isCurrent)) {
          if (!isCurrent()) {
            break
          }
          check = stage
          yield offer(isCurrent)
        }
      }
    } catch (error) {
      if (!scope.aborted) {
        throw error
      }
    } finally {
      scope.removeEventListener('abort', leave)
      leave()
      watch.close()
      await wakes.return(undefined)
    }
  }

  /** @param check The view's latest check.
   * @param moment Where its frame is handed out.
   * @returns The check, showing the account's latest answer once the account is known.
   */
  private shown(check: Check | undefined, moment: Moment): Check | undefined {
    const isAccountShown = check?.installation.availability === 'installed' && check.login !== 'checking'
    const login = isAccountShown ? this.account.shown(moment) : undefined
    return check && login !== undefined ? { ...check, login } : check
  }

  /** Inspection comes first. The account is read only for an installed command. No command starts once the check is
   * late, including when the reader resumes after a frame.
   * @param guard The check's request on its connection.
   * @param isCurrent Whether the check is still wanted.
   * @yields The installation, then the account.
   */
  private async *check(guard: Guard<Client>, isCurrent: () => boolean): AsyncGenerator<Check> {
    if (!isCurrent()) {
      return
    }
    const { lease } = guard
    let installation: Installation
    try {
      installation = (await guard.run(client => inspectClaude(client))).take()
    } catch (error) {
      // A failed inspection reads as an error. A lost connection, a reader that left or a later check explains it.
      if (!lease.lost.aborted && isCurrent()) {
        this.report(error)
      }
      installation = { availability: 'error' }
    }
    if (installation.availability !== 'installed') {
      yield { installation, login: 'not-applicable' }
      return
    }
    yield { installation, login: 'checking' }
    if (!isCurrent()) {
      return
    }
    yield { installation, login: await this.account.login(guard) }
  }
}
