/**
 * Reads the model calls of every conversation into the ledger: once each turn ends, now and then while one runs, and for
 * those that went on while nothing was read, as soon as the Host is up. The first time, that is all there are, the newest
 * first.
 */
import { setTimeout as delay } from 'node:timers/promises'
import type { CallGap, Directory, ModelCall } from '@openatelier/agent-contracts/host'
import type { HostId, SessionEntry, SessionRef } from '@openatelier/agent-contracts/public'
import type { ModelsSettings } from '@openatelier/settings-models/types'
import { houseFor, houseOf, type KnownHouse } from './houses.ts'
import type { Ledger, Reading } from './ledger.ts'
import type { Rate } from './prices.ts'

/** How often to read. */
export interface Pace {
  /** Milliseconds from the end of a turn until its calls are read. */
  readonly settleMs: number
  /** Milliseconds between two readings of a turn that runs. */
  readonly liveMs: number
  /** Milliseconds until a conversation that could not be read is tried again. */
  readonly retryMs: number
}

/** Where the first reading of the earlier conversations is. */
export interface Filling {
  readonly done: number
  readonly total: number
  /** When the conversation read last was used last. */
  readonly reached: number | undefined
}

/** What the recorder reads from and writes to. */
export interface Sources {
  readonly directory: Pick<Directory, 'index' | 'usage'>
  readonly hostId: HostId
  readonly ledger: Ledger
  /** The price of a call now. */
  readonly rateOf: (house: KnownHouse, call: ModelCall) => Rate | undefined
  readonly report: (error: unknown) => void
}

interface Job {
  readonly entry: SessionEntry
  /** The provider the calls went to. */
  readonly supplierId: string | undefined
  readonly due: number
}

/** Kept once every earlier conversation was read. */
const filledNote = 'filled'

/** Failures that pass by themselves: whoever serves the conversation is not there now. */
const passing: ReadonlySet<unknown> = new Set(['offline', 'timeout', 'cancelled', 'busy', 'not-found'])

function isPassing(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false
  const { code, details } = error as { code?: unknown; details?: { code?: unknown } }
  return passing.has(code) || passing.has(details?.code) || (typeof code === 'string' && passing.has(code.split('/').at(-1)))
}

/** Keeps the ledger up with the conversations. */
export class Recorder {
  private readonly entries = new Map<string, SessionEntry>()
  private readonly jobs = new Map<string, Job>()
  private readonly readings: Map<string, Reading>
  /** When each conversation had been sent a message last as it was first met, or was made. */
  private readonly promptedAt = new Map<string, number | undefined>()
  /** The earlier conversations still to be read the first time, undefined once they were. */
  private toFill: Set<string> | undefined
  private filling: Filling | undefined
  private settings: ModelsSettings = { clis: [] }
  /** The conversation that is being read. What it is afterwards is looked at then. */
  private current: string | undefined
  private isMet = false
  private wake: () => void = () => {}
  private readonly listeners = new Set<() => void>()

  /** @param sources What it reads from and writes to.
   * @param pace How often.
   */
  constructor(private readonly sources: Sources, private readonly pace: Pace) {
    this.readings = sources.ledger.readings()
  }

  /** The conversations there are, by id; undefined until they are known. */
  get conversations(): ReadonlyMap<string, SessionEntry> | undefined { return this.isMet ? this.entries : undefined }

  /** Where the first reading is, undefined when it is over. */
  get progress(): Filling | undefined { return this.filling }

  /** @param listener Told when the conversations or the progress changed.
   * @returns the disposer.
   */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  /** @returns The CLIs of which calls are missing, why, and since when. */
  gaps(): ReadonlyMap<string, { readonly kind: CallGap; readonly since: number }> {
    const found = new Map<string, { kind: CallGap; since: number }>()
    for (const [session, { gap }] of this.readings) {
      const cli = this.entries.get(session)?.agentId
      if (gap === undefined || cli === undefined) continue
      const before = found.get(cli)
      if (before === undefined || gap.since < before.since) found.set(cli, gap)
    }
    return found
  }

  /** Reads again what could not be read.
   * @param cli The CLI whose conversations to try.
   */
  retry(cli: string): void {
    for (const entry of this.entries.values()) {
      if (entry.agentId === cli && this.readings.get(entry.ref.id)?.gap !== undefined) this.plan(entry, 0)
    }
    this.wake()
  }

  /** @param settings The model providers, as they are now. */
  take(settings: ModelsSettings): void {
    this.settings = settings
    this.sources.ledger.name(settings.clis.flatMap(cli => cli.providers.map(provider => houseOf(cli, provider))))
  }

  /** Runs until it is ended.
   * @param signal Ends it.
   */
  async run(signal: AbortSignal): Promise<void> {
    const { directory, hostId, ledger } = this.sources
    const reading = async (): Promise<void> => {
      // Until every provider has told its conversations, those of one that starts slowly cannot be read.
      const all = await directory.index.list({ hostId }, signal)
      if (ledger.note(filledNote) === undefined) this.startFilling(all)
      all.forEach((entry) => { this.meet(entry) })
      await this.work(signal)
    }
    await Promise.all([this.follow(signal), reading()])
  }

  private async follow(signal: AbortSignal): Promise<void> {
    const { directory, hostId } = this.sources
    for await (const frame of directory.index.follow({ hostId }, signal)) {
      if (frame.kind === 'remove') this.forget(frame.key)
      else {
        const entries = frame.kind === 'baseline' ? frame.entries : [frame.entry]
        if (frame.kind === 'baseline') {
          const there = new Set(entries.map(({ ref }) => ref.id.toString()))
          for (const { ref } of [...this.entries.values()]) if (!there.has(ref.id)) this.forget(ref)
        }
        entries.forEach((entry) => { this.meet(entry) })
        this.isMet = true
      }
      this.tell()
      this.wake()
    }
  }

  private forget({ id }: SessionRef): void {
    this.entries.delete(id)
    this.jobs.delete(id)
    this.promptedAt.delete(id)
    this.filled(id)
  }

  private meet(entry: SessionEntry): void {
    const { id } = entry.ref
    const before = this.entries.get(id)
    this.entries.set(id, entry)
    if (before === undefined) this.promptedAt.set(id, entry.lastPromptAt)
    const waiting = this.jobs.get(id)
    // What waits was called on the provider before, and nothing has gone to the new one yet.
    const isMoved = before !== undefined && before.supplierId !== entry.supplierId
    if (isMoved && waiting !== undefined) this.jobs.set(id, { ...waiting, due: 0 })
    else this.planIfNews(entry)
  }

  private planIfNews(entry: SessionEntry): void {
    if (entry.ref.id === this.current) return
    const reading = this.readings.get(entry.ref.id)
    const hasNews = reading === undefined || reading.seen < entry.updatedAt
    // One that is stuck and has nothing new waits for its turn to be tried again.
    const isStuck = reading?.gap !== undefined && !this.jobs.has(entry.ref.id)
    if (!hasNews && !isStuck) return
    this.plan(entry, entry.status === 'running' ? this.pace.liveMs : this.pace.settleMs)
  }

  private plan(entry: SessionEntry, inMs: number): void {
    const { id } = entry.ref
    const waiting = this.jobs.get(id)
    const due = Math.min(Date.now() + inMs, waiting?.due ?? Infinity)
    this.jobs.set(id, { entry, supplierId: waiting === undefined ? entry.supplierId : waiting.supplierId, due })
  }

  private startFilling(all: readonly SessionEntry[]): void {
    const unread = all.filter(({ ref, reachable }) => reachable && !this.readings.has(ref.id))
    this.toFill = new Set(unread.map(({ ref }) => ref.id))
    this.filling = { done: 0, total: unread.length, reached: undefined }
    this.finishFilling()
  }

  private filled(id: string, reached?: number): void {
    if (this.toFill?.delete(id) !== true || this.filling === undefined) return
    const { done, total } = this.filling
    this.filling = { done: done + 1, total, reached: reached ?? this.filling.reached }
    this.finishFilling()
  }

  private finishFilling(): void {
    if (this.toFill?.size !== 0) return
    this.toFill = undefined
    this.filling = undefined
    this.sources.ledger.keep(filledNote, Date.now())
  }

  private async work(signal: AbortSignal): Promise<void> {
    while (!signal.aborted) {
      const next = this.nextJob()
      const waitMs = next === undefined ? undefined : next.due - Date.now()
      if (next === undefined || (waitMs !== undefined && waitMs > 0)) {
        await this.sleep(waitMs, signal)
        continue
      }
      await this.read(next, signal)
    }
  }

  /** The one that is due; of several, the one used last. */
  private nextJob(): Job | undefined {
    const now = Date.now()
    let found: Job | undefined
    for (const job of this.jobs.values()) {
      const isDue = job.due <= now
      if (found === undefined) found = job
      else if (isDue && found.due <= now) found = job.entry.updatedAt > found.entry.updatedAt ? job : found
      else if (job.due < found.due) found = job
    }
    return found
  }

  private async sleep(ms: number | undefined, signal: AbortSignal): Promise<void> {
    const waking = new AbortController()
    this.wake = () => { waking.abort() }
    const scope = AbortSignal.any([signal, waking.signal])
    // The longest a timer takes; it only looks again then.
    await delay(Math.min(ms ?? Infinity, 2 ** 31 - 1), undefined, { signal: scope }).catch(() => undefined)
    this.wake = () => {}
  }

  private async read(job: Job, signal: AbortSignal): Promise<void> {
    const { entry, supplierId } = job
    const { ref, updatedAt, agentId } = entry
    const { id } = ref
    this.jobs.delete(id)
    this.current = id
    try {
      const reading = this.readings.get(id)
      let mark = reading?.mark
      let gap: CallGap | undefined
      for await (const batch of this.sources.directory.usage.calls(ref, mark, signal)) {
        mark = batch.mark
        gap = this.isExpected(entry, batch.gap) ? undefined : batch.gap
        this.write(id, agentId, supplierId, batch.calls, { mark, seen: reading?.seen ?? 0, ...(reading?.gap ? { gap: reading.gap } : {}) })
      }
      const since = reading?.gap?.since ?? updatedAt
      this.write(id, agentId, supplierId, [], { mark, seen: updatedAt, ...(gap === undefined ? {} : { gap: { kind: gap, since } }) })
      this.filled(id, updatedAt)
      if (gap !== undefined && this.entries.has(id)) this.plan(entry, this.pace.retryMs)
    } catch (error) {
      if (signal.aborted) return
      if (!isPassing(error)) this.sources.report(error)
      this.filled(id, updatedAt)
      if (this.entries.has(id)) this.jobs.set(id, { ...job, due: Date.now() + this.pace.retryMs })
    }
    this.current = undefined
    const now = this.entries.get(id)
    if (now !== undefined && !this.jobs.has(id)) this.planIfNews(now)
    this.tell()
  }

  /** Records are only missed where a turn has just been: there are none before the first one, and agents clear old ones away. */
  private isExpected({ ref, status, lastPromptAt }: SessionEntry, gap: CallGap | undefined): boolean {
    const hadTurn = status === 'idle' && this.promptedAt.get(ref.id) !== lastPromptAt
    return gap === 'missing' && !hadTurn
  }

  private write(session: string, cli: string, supplierId: string | undefined, calls: readonly ModelCall[], reading: Reading): void {
    this.sources.ledger.write({
      session, reading,
      calls: calls.map((call) => {
        const house = houseFor(this.settings, cli, call.supplierId ?? supplierId)
        return { call, house, rate: this.sources.rateOf(house, call) }
      }),
    })
    this.readings.set(session, reading)
  }

  private tell(): void {
    this.listeners.forEach((listener) => { listener() })
  }
}
