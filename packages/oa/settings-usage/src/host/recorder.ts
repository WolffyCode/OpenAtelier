/**
 * Reads the model calls of every conversation into the ledger: once each turn ends, now and then while one runs, and for
 * those that went on while nothing was read, as soon as the Host is up. The first time, that is all there are, the newest
 * first. A conversation that moved to another CLI is read segment by segment, each with a mark of its own, and an ended one
 * is not read again once all of it was.
 */
import { setTimeout as delay } from 'node:timers/promises'
import type { CallGap, Directory, ModelCall } from '@openatelier/agent-contracts/host'
import type { HostId, Segment, SessionEntry, SessionRef } from '@openatelier/agent-contracts/public'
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

/** A segment of a conversation, both as they are now. */
interface Part {
  readonly entry: SessionEntry
  readonly segment: Segment
  /** When it had been sent a message last as the conversation was first met; undefined when the conversation moved to it since. */
  readonly promptedAt: number | undefined
}

/** Kept once every earlier conversation was read. */
const filledNote = 'filled'

/** Failures that pass by themselves: whoever serves the conversation is not there now. */
const passing: ReadonlySet<unknown> = new Set(['offline', 'timeout', 'cancelled', 'busy', 'not-found'])

/** @param part A segment.
 * @returns What moves whenever there is something new to read in it.
 */
function movedAt({ entry, segment }: Part): number {
  return segment.endedAt ?? entry.updatedAt
}

/** @param segment Where a call was made.
 * @param at When it was.
 * @returns The provider it went to. One of before the first is of a conversation that was taken over from elsewhere.
 */
function supplierAt({ suppliers }: Segment, at: number): string | undefined {
  return (suppliers.findLast(({ since }) => since <= at) ?? suppliers[0])?.supplierId
}

/** Records are only missed where a turn has just been: there are none before the first one, and agents clear old ones away.
 * @param part The segment as it was when its reading began.
 * @param gap What its reading ended with.
 * @returns Whether that is no gap.
 */
function isExpected({ entry, segment, promptedAt }: Part, gap: CallGap | undefined): boolean {
  const isOver = segment.endedAt !== undefined || entry.status === 'idle'
  const hadTurn = isOver && segment.lastPromptAt !== undefined && segment.lastPromptAt !== promptedAt
  return gap === 'missing' && !hadTurn
}

function isPassing(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false
  const { code, details } = error as { code?: unknown; details?: { code?: unknown } }
  return passing.has(code) || passing.has(details?.code) || (typeof code === 'string' && passing.has(code.split('/').at(-1)))
}

/** Keeps the ledger up with the conversations. */
export class Recorder {
  private readonly entries = new Map<string, SessionEntry>()
  /** The segments of all of them, by id. */
  private readonly parts = new Map<string, Part>()
  /** When each segment that waits is to be read. */
  private readonly due = new Map<string, number>()
  /** How far each segment was read. */
  private readonly readings: Map<string, Reading>
  /** The earlier conversations still to be read the first time, with their segments, undefined once they were. */
  private toFill: Map<string, Set<string>> | undefined
  private filling: Filling | undefined
  private settings: ModelsSettings = { clis: [] }
  /** The segment that is being read. What it is afterwards is looked at then. */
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
    for (const [id, { gap }] of this.readings) {
      const cli = this.parts.get(id)?.segment.agentId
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
    for (const [id, { segment }] of this.parts) {
      if (segment.agentId === cli && this.readings.get(id)?.gap !== undefined) this.plan(id, 0)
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
    for (const { id: part } of this.entries.get(id)?.segments ?? []) {
      this.parts.delete(part)
      this.due.delete(part)
      this.filled(id, part)
    }
    this.entries.delete(id)
  }

  private meet(entry: SessionEntry): void {
    const isNew = !this.entries.has(entry.ref.id)
    this.entries.set(entry.ref.id, entry)
    for (const segment of entry.segments ?? []) {
      const before = this.parts.get(segment.id)
      const part = { entry, segment, promptedAt: isNew ? segment.lastPromptAt : before?.promptedAt }
      this.parts.set(segment.id, part)
      this.planIfNews(part)
    }
  }

  private planIfNews(part: Part): void {
    const { entry, segment } = part
    if (segment.id === this.current) return
    const reading = this.readings.get(segment.id)
    const hasNews = reading === undefined || reading.seen < movedAt(part)
    // One that is stuck and has nothing new waits for its turn to be tried again.
    const isStuck = reading?.gap !== undefined && !this.due.has(segment.id)
    if (!hasNews && !isStuck) return
    const isRunning = segment.endedAt === undefined && entry.status === 'running'
    this.plan(segment.id, isRunning ? this.pace.liveMs : this.pace.settleMs)
  }

  private plan(id: string, inMs: number): void {
    this.due.set(id, Math.min(Date.now() + inMs, this.due.get(id) ?? Infinity))
  }

  private startFilling(all: readonly SessionEntry[]): void {
    const unread = all.filter(({ reachable }) => reachable).flatMap(({ ref, segments = [] }) => {
      const parts = segments.filter(({ id }) => !this.readings.has(id)).map(({ id }) => id.toString())
      return parts.length === 0 ? [] : [[ref.id.toString(), new Set(parts)] as const]
    })
    this.toFill = new Map(unread)
    this.filling = { done: 0, total: unread.length, reached: undefined }
    this.finishFilling()
  }

  private filled(session: string, part: string, reached?: number): void {
    const parts = this.toFill?.get(session)
    if (parts?.delete(part) !== true || parts.size > 0 || this.filling === undefined) return
    this.toFill?.delete(session)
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
      const next = this.next()
      const waitMs = next === undefined ? undefined : next.due - Date.now()
      if (next === undefined || (waitMs !== undefined && waitMs > 0)) {
        await this.sleep(waitMs, signal)
        continue
      }
      await this.read(next.part, signal)
    }
  }

  /** The one that is due; of several, the one used last. */
  private next(): { readonly part: Part; readonly due: number } | undefined {
    const now = Date.now()
    let found: { part: Part; due: number } | undefined
    for (const [id, due] of this.due) {
      const part = this.parts.get(id)
      if (part === undefined) continue
      const isFirst = found === undefined || (due <= now && found.due <= now ? movedAt(part) > movedAt(found.part) : due < found.due)
      if (isFirst) found = { part, due }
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

  private async read(part: Part, signal: AbortSignal): Promise<void> {
    const { entry: { ref }, segment: { id } } = part
    const seen = movedAt(part)
    this.due.delete(id)
    this.current = id
    try {
      const reading = this.readings.get(id)
      let mark = reading?.mark
      let gap: CallGap | undefined
      for await (const batch of this.sources.directory.usage.calls(ref, id, mark, signal)) {
        mark = batch.mark
        gap = isExpected(part, batch.gap) ? undefined : batch.gap
        this.write(part, batch.calls, { mark, seen: reading?.seen ?? 0, ...(reading?.gap ? { gap: reading.gap } : {}) })
      }
      const since = reading?.gap?.since ?? seen
      this.write(part, [], { mark, seen, ...(gap === undefined ? {} : { gap: { kind: gap, since } }) })
      this.filled(ref.id, id, seen)
      if (gap !== undefined && this.parts.has(id)) this.plan(id, this.pace.retryMs)
    } catch (error) {
      if (signal.aborted) return
      if (!isPassing(error)) this.sources.report(error)
      this.filled(ref.id, id, seen)
      if (this.parts.has(id)) this.plan(id, this.pace.retryMs)
    }
    this.current = undefined
    const now = this.parts.get(id)
    if (now !== undefined && !this.due.has(id)) this.planIfNews(now)
    this.tell()
  }

  private write(part: Part, calls: readonly ModelCall[], reading: Reading): void {
    // The provider may have been changed since the reading began, and what was called on the new one is read as well.
    const { entry, segment } = this.parts.get(part.segment.id) ?? part
    this.sources.ledger.write({
      session: entry.ref.id, segment: segment.id, reading,
      calls: calls.map((call) => {
        const house = houseFor(this.settings, segment.agentId, call.supplierId ?? supplierAt(segment, call.at))
        return { call, house, rate: this.sources.rateOf(house, call) }
      }),
    })
    this.readings.set(segment.id, reading)
  }

  private tell(): void {
    this.listeners.forEach((listener) => { listener() })
  }
}
