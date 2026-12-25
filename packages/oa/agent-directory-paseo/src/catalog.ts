/** An agent's catalog entry for one Host and working directory, kept current from the daemon's snapshots. */
import { randomUUID } from 'node:crypto'
import type { Lease, Runtime } from '@openatelier/paseo-runtime'
import type { AgentReport, Health, OfflineReason, ReportFrame } from '@openatelier/agent-contracts/host'
import type {
  Availability, CatalogQuery, Capability, Login, ModelEntry, SupplierEntry, SupplierId, Unreachable,
} from '@openatelier/agent-contracts/public'
import type { PaseoClient as Client, ProviderSnapshot } from './client.ts'
import type { PaseoAccount } from './account.ts'
import type { AccountLogin, CommandCheck, PaseoAgent, PaseoSupplier } from './agent.ts'
import { inspectInstallation, type Installation } from './discovery.ts'
import { ProviderFailure } from './failure.ts'
import { Guard, leases, Moment, type Offer, outlet, scoped, valueOf, withLease } from './leases.ts'
import { imageLimits } from './message.ts'
import { defaultModeId, modeEntries } from './modes.ts'
import { SnapshotWatch } from './snapshot-watch.ts'
import { knownLogin, officialModels, supplierEntries, supplierFindings, type SupplierFindings, withChecks } from './suppliers.ts'

type CheckedLogin = AccountLogin | Extract<Login, 'checking' | 'not-applicable'>

/** The daemon gives the agent's command five seconds. Whoever wants to start a Session does not wait much longer for an answer. */
const longestLoginMs = 10_000

/** What one check of the command found: its installation, then the account it reports. */
export interface Check {
  readonly installation: Installation
  readonly login: CheckedLogin
  /** What was found out about the connections. */
  readonly suppliers: ReadonlyMap<SupplierId, SupplierFindings>
  /** Definitions the command can start as. */
  readonly personas: NonNullable<AgentReport['personas']>
  /** Settings files the command leaves out. */
  readonly settingsProblems: NonNullable<AgentReport['settingsProblems']>
}

/** A live view that an explicit refresh of the same Host, directory and connection asks to check again. */
interface View {
  readonly query: CatalogQuery
  readonly generation: number
  readonly watch: SnapshotWatch
  /** The connections or their keys changed since they were last looked at. */
  isOutdated: boolean
}

const sendOnly: readonly Capability[] = [
  'send', 'follow', 'cancel', 'respond', 'reconcile', 'earlier', 'search', 'configure', 'steer', 'queue', 'interrupt',
  'follow-task', 'stop-task', 'archive-task',
]

/** @param agent The agent described.
 * @returns What its Sessions can do between turns besides what those of every agent can.
 */
export function betweenTurns({ rewinds = [], takesDirectories }: PaseoAgent): Capability[] {
  return [...rewinds.map(scope => `rewind-${scope}` as const), ...takesDirectories ? ['add-directory' as const] : []]
}

/** @param agent The agent described.
 * @param canCreate Whether it has a model to offer.
 * @returns Everything the provider can do for it while it can be used.
 */
export function usable(agent: PaseoAgent, canCreate = true): Capability[] {
  const { importsSessions, reportsLimits } = agent
  return [
    ...canCreate ? ['create' as const, 'fork' as const, 'carry-in' as const] : [], ...sendOnly, ...betweenTurns(agent),
    ...importsSessions ? ['import' as const] : [], ...reportsLimits ? ['limits' as const] : [],
  ]
}
const states: Record<ProviderSnapshot['status'], Availability> = {
  ready: 'ready', loading: 'loading', error: 'error', unavailable: 'error',
}

/** @param agent The agent described.
 * @param suppliers Its connections.
 * @returns The one a new Session starts on.
 */
function startingSupplier({ defaultSupplierId }: PaseoAgent, suppliers: readonly SupplierEntry[]): AgentReport['defaults'] {
  if (defaultSupplierId !== undefined) {
    return { supplierId: defaultSupplierId, isSupplierSet: true }
  }
  const first = suppliers.find(({ unlisted, status }) => !unlisted && status === 'ready')
  return { ...(first ? { supplierId: first.id } : {}), isSupplierSet: false }
}

/** @param agent An agent that runs only on connections the user adds.
 * @param snapshot Its entry in the daemon snapshot.
 * @returns The models the daemon knows it by, and what a connection's own command listed besides.
 */
function reportedModels(agent: PaseoAgent, snapshot: ProviderSnapshot): ModelEntry[] {
  const known = officialModels(snapshot, agent.newestModelIds)
  return [...known, ...(agent.listedModels ?? []).filter(({ id }) => !known.some(model => model.id === id))]
}

/** Build the public entry from the daemon's view. Unknown or missing information never reads as ready.
 * @param agent The agent described.
 * @param query Host and directory being described.
 * @param snapshot Its entry in the daemon snapshot.
 * @param check The latest check of the command, absent until its installation is known.
 * @returns The public catalog entry.
 */
export function agentEntry(
  agent: PaseoAgent, query: CatalogQuery, snapshot: ProviderSnapshot | undefined, check: Check | undefined,
): AgentReport {
  const entry: AgentReport = {
    hostId: query.hostId, id: agent.id, availability: 'disabled', login: 'not-applicable',
    suppliers: [], modes: [], defaults: startingSupplier(agent, []), capabilities: [],
    // What it can be given does not hang on its command, so it is told also while that is missing or being looked for.
    inputs: {
      prompt: { image: true, embeddedContext: true }, images: imageLimits, mcp: agent.mcpTransports, plugins: agent.pluginParts,
      ...(agent.takesFallbackModels ? { fallbackModels: true } : {}),
    },
  }
  if (!snapshot?.enabled) {
    return entry
  }
  if (!check) {
    return { ...entry, availability: 'loading', login: 'checking' }
  }
  const { installation } = check
  const login = knownLogin(check.login, check.suppliers)
  if (installation.availability !== 'installed') {
    return { ...entry, availability: installation.availability }
  }
  const availability = states[snapshot.status]
  const modes = modeEntries(agent, snapshot.modes ?? [])
  const defaultMode = modes.find(mode => mode.id === defaultModeId(agent))
  const suppliers = supplierEntries(agent, snapshot, login, check.suppliers)
  // Offered once the account's check is done, so what it finds is told before the first message. It holds nothing back: without
  // a sign-in the agent may still run, as on a key of its settings. A connection with its own key does not wait for the check.
  const isSupplied = suppliers.some(({ official, problem }) => !official && problem !== 'key-missing')
  const isUsable = availability === 'ready' && (login !== 'checking' || isSupplied)
  // Creation needs a model to offer. Sending to an existing Session does not.
  const offered = usable(agent, suppliers.length > 0)
  return {
    ...entry,
    availability,
    ...(installation.version === undefined ? {} : { version: installation.version }),
    login,
    suppliers,
    modes,
    defaults: {
      ...startingSupplier(agent, suppliers),
      ...(defaultMode ? { modeId: defaultMode.id } : {}),
    },
    ...(agent.hasOwnAccount === false ? { reportedModels: reportedModels(agent, snapshot) } : {}),
    ...(check.personas.length > 0 ? { personas: check.personas } : {}),
    ...(check.settingsProblems.length > 0 ? { settingsProblems: check.settingsProblems } : {}),
    capabilities: isUsable ? offered : [],
  }
}

/** A dropped connection is made again at once, so it gives no reason: only an attempt that failed does. */
const failures: Readonly<Partial<Record<OfflineReason, Unreachable>>> = {
  leaving: 'leaving', identity: 'not-ours', connection: 'failed',
}

/** The daemon cannot be reached, so nothing about the agent's command is known. */
function unreachable(agent: PaseoAgent, query: CatalogQuery, health: Health): AgentReport {
  const reason = health.state === 'offline' ? failures[health.reason] : undefined
  return {
    ...agentEntry(agent, query, undefined, undefined), availability: 'unreachable', login: 'unknown',
    ...(reason === undefined ? {} : { unreachable: reason }),
  }
}

/** Streams the agent's entry and reports every observed discovery to the runtime's exit protection. */
export class PaseoCatalog {
  private readonly views = new Set<View>()
  /** The questions to the connections' own commands that run now, one at a time for each: a launcher may go over the network. */
  private readonly asking = new Map<SupplierId, Promise<void>>()
  /**
   * Those found in order, which are not asked again before a refresh. What was wrong with another one may have been the
   * network at the start, or was put right in a terminal since, so the next reader asks it again.
   */
  private readonly inOrder = new Set<SupplierId>()
  /** Which connection each answer is of. */
  private readonly asked = new Map<SupplierId, PaseoSupplier>()
  /** The latest answers, which every view shows. */
  private readonly answers = new Map<SupplierId, CommandCheck>()

  /** @param runtime Shared private daemon.
   * @param agent The agent described.
   * @param account The connection's account, shared with the Sessions.
   * @param report Host warning for a check that failed on a live connection.
   */
  constructor(
    private readonly runtime: Runtime<Client>,
    private readonly agent: PaseoAgent,
    private readonly account: PaseoAccount,
    private readonly report: (error: unknown) => void,
  ) {
    // It lasts as long as the agent, whose registration made both.
    this.agent.followSuppliers?.(() => { this.renew() })
  }

  /** The connections changed: what was asked of one that is another now does not hold for it. */
  private renew(): void {
    const { suppliers } = this.agent
    for (const [id, supplier] of this.asked) {
      if (suppliers.includes(supplier)) continue
      this.asked.delete(id)
      this.inOrder.delete(id)
      this.answers.delete(id)
      this.asking.delete(id)
    }
    this.views.forEach((view) => {
      view.isOutdated = true
      view.watch.notify()
    })
  }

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
    const unreachableNow: Offer<ReportFrame> = () => {
      const { health } = this.runtime
      return signal.aborted ? undefined : frame(unreachable(this.agent, query, health))
    }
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

  /** Asks a command again that had something wrong with it, and for all of them who is signed in to the agent itself as
   * well. Every view shows what it answers.
   * @param id The connection it belongs to, or every one.
   */
  recheck(id?: SupplierId): void {
    const wrong = [...this.answers].filter(([asked, { problem }]) => problem !== undefined && (id === undefined || asked === id))
    wrong.forEach(([asked]) => { void this.ask(asked) })
    if (id === undefined) this.account.recheck()
  }

  /** @param id A connection.
   * @returns Settles once its command has answered, now or before.
   */
  private ask(id: SupplierId): Promise<void> {
    const supplier = this.agent.suppliers.find(candidate => candidate.id === id)
    if (supplier?.check === undefined || this.inOrder.has(id)) {
      return Promise.resolve()
    }
    const known = this.asking.get(id)
    if (known !== undefined) {
      return known
    }
    this.asked.set(id, supplier)
    const running: Promise<void> = this.answerOf(supplier.check.bind(supplier)).then((answer) => {
      this.take(supplier, answer)
    }).finally(() => {
      if (this.asking.get(id) === running) this.asking.delete(id)
    })
    this.asking.set(id, running)
    return running
  }

  /** @returns What the command says. That it could not be asked says nothing of the account, so no earlier word of that stands. */
  private async answerOf(check: NonNullable<PaseoSupplier['check']>): Promise<CommandCheck> {
    const { place } = this.agent
    try {
      return await check(place === undefined ? {} : await place.environment() ?? {})
    } catch (error) {
      this.report(error)
      return { problem: 'command-failed' }
    }
  }

  private take(supplier: PaseoSupplier, answer: CommandCheck): void {
    const { id } = supplier
    if (this.asked.get(id) !== supplier) {
      return
    }
    if (answer.problem === undefined) {
      this.inOrder.add(id)
    }
    this.answers.set(id, answer)
    this.views.forEach(({ watch }) => { watch.notify() })
  }

  /** An explicit refresh is protected from its start until the daemon answers, even when nothing changed. The account
   * and live views of the same directory then check again. A disabled source is not probed.
   * @param query Directory to refresh.
   * @param signal Caller cancellation.
   */
  refresh(query: CatalogQuery, signal: AbortSignal): Promise<void> {
    return withLease(this.runtime, signal, async (guard) => {
      const { generation } = guard.lease
      const { provider } = this.agent
      const request = query.cwd === undefined ? {} : { cwd: query.cwd }
      const { entries } = (await guard.run(client => client.getProvidersSnapshot(request))).take()
      if (!entries.find(entry => entry.provider === provider)?.enabled) {
        return
      }
      // Several catalogs may share the runtime, so the key must not repeat across them.
      const key = `refresh:${randomUUID()}`
      // The snapshot was taken in this synchronous run, so the refresh below goes out on the same check.
      this.runtime.recordProbe(key, generation, 'start')
      try {
        const { acknowledged } = (await guard.run(client => client.refreshProvidersSnapshot({ providers: [provider], ...request }))).take()
        if (!acknowledged) {
          throw new ProviderFailure('unknown-result', 'The refresh was not acknowledged')
        }
      } finally {
        this.runtime.recordProbe(key, generation, 'finish')
      }
      this.account.forget(guard)
      this.inOrder.clear()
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
    const watch = new SnapshotWatch({ runtime: this.runtime, guard, provider: this.agent.provider, cwd: query.cwd, report: this.report })
    const view: View = { query, generation: lease.generation, watch, isOutdated: false }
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
      const entry = agentEntry(this.agent, query, watch.current, this.shown(check, moment))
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
        if (view.isOutdated && check?.installation.availability === 'installed') {
          view.isOutdated = false
          check = { ...check, suppliers: await supplierFindings(this.agent, query.cwd) }
          this.agent.suppliers.forEach(({ id }) => { void this.ask(id) })
          continue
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
        for await (const stage of this.check(guard, query, isCurrent)) {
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
   * @returns The check, showing the latest answers of the account and of the connections' commands once the account is known.
   */
  private shown(check: Check | undefined, moment: Moment): Check | undefined {
    const isAccountShown = check?.installation.availability === 'installed' && check.login !== 'checking'
    if (!isAccountShown) {
      return check
    }
    const suppliers = withChecks(check.suppliers, this.answers)
    return { ...check, suppliers, login: this.account.shown(moment) ?? check.login }
  }

  /** @param guard The check's request on its connection.
   * @returns Who is signed in, or that it is not known: a later answer is shown all the same once it is there (`shown`).
   */
  private async loginInTime(guard: Guard<Client>): Promise<AccountLogin> {
    const over = Promise.withResolvers<AccountLogin>()
    const timer = setTimeout(() => { over.resolve('unknown') }, longestLoginMs)
    try {
      return await Promise.race([this.account.login(guard), over.promise])
    } finally {
      clearTimeout(timer)
    }
  }

  /** Inspection comes first. The account is read only for an installed command. No command starts once the check is
   * late, including when the reader resumes after a frame.
   * @param guard The check's request on its connection.
   * @param query Directory checked for.
   * @param isCurrent Whether the check is still wanted.
   * @yields The installation, then the account.
   */
  private async *check(guard: Guard<Client>, query: CatalogQuery, isCurrent: () => boolean): AsyncGenerator<Check> {
    if (!isCurrent()) {
      return
    }
    const { lease } = guard
    let installation: Installation
    try {
      installation = (await guard.run(client => inspectInstallation(client, this.agent.provider))).take()
    } catch (error) {
      // A failed inspection reads as an error. A lost connection, a reader that left or a later check explains it.
      if (!lease.lost.aborted && isCurrent()) {
        this.report(error)
      }
      installation = { availability: 'error' }
    }
    if (installation.availability !== 'installed') {
      yield { installation, login: 'not-applicable', suppliers: new Map(), personas: [], settingsProblems: [] }
      return
    }
    const known = await supplierFindings(this.agent, query.cwd)
    const settingsProblems = await this.agent.settingsProblems?.(query.cwd) ?? []
    const personas = await this.agent.personasIn?.(query.cwd) ?? []
    yield { installation, login: 'checking', suppliers: known, personas, settingsProblems }
    if (!isCurrent()) {
      return
    }
    // Not waited for: one that hangs would keep a Session from being created, on every other connection too.
    this.agent.suppliers.forEach(({ id }) => { void this.ask(id) })
    yield { installation, login: await this.loginInTime(guard), suppliers: known, personas, settingsProblems }
  }
}
