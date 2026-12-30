/** One page owns the edits it has not yet seen in data shared by all windows. */
import { BackendError, remoteError, type EditBatch, type EditReceipt, type PluginStream } from '@openatelier/contracts-backend'

type Feed<Data> = EditReceipt & { records: Data }
type Batch<Change> = Omit<EditBatch, 'edits'> & { edits: Change[] }

/** What differs from one kind of shared data to the next. */
export interface SharedModel<Backend, Value extends Feed<unknown>, Change> {
  read(backend: Backend): PluginStream<Value>
  write(backend: Backend, batch: Batch<Change>): Promise<EditReceipt>
  parse(value: unknown): Value
  /** The backend applies a batch with the same function. */
  apply(records: Value['records'], edits: readonly Change[]): Value['records']
  /** Fewer edits with the same outcome. */
  compact(edits: Change[]): Change[]
}
type Subscription<Backend, Value> = {
  backend: Backend
  feed: PluginStream<Value>
  first: PromiseWithResolvers<void>
}

/** Retains local changes across transports. Only edit() introduces a new write. */
export class SharedRecords<Backend, Value extends Feed<unknown>, Change> {
  private readonly pageId = crypto.randomUUID()
  private sequence = 0
  private subscription?: Subscription<Backend, Value>
  private output?: { backend: Backend }
  private base?: Value
  private pending: Change[] = []
  private flight?: Batch<Change>
  private confirmed: { revision: number; edits: Change[] }[] = []
  private timer?: ReturnType<typeof setTimeout>
  private saving?: PromiseWithResolvers<void>
  private sending = false
  private blocked = false
  private online = false
  private readonly model: SharedModel<Backend, Value, Change>
  private readonly display: (value: Value) => void
  private readonly report: (error: unknown, isUndone?: boolean) => void

  /**
   * @param model - The data, and how it is read and edited.
   * @param display - Draw the records, this window's unsettled edits included.
   * @param report - Say what failed. An undone batch was refused and is off the page; anything else still waits here.
   */
  constructor(model: SharedModel<Backend, Value, Change>, display: (value: Value) => void,
    report: (error: unknown, isUndone?: boolean) => void) {
    this.model = model
    this.display = display
    this.report = report
  }

  get dirty() { return !!this.flight || this.pending.length > 0 }

  /** Subscribe on the new socket. No edit leaves before its first complete snapshot. */
  async resume(backend: Backend) {
    this.suspend()
    const current = { backend, feed: this.model.read(backend), first: Promise.withResolvers<void>() }
    this.subscription = current
    void this.follow(current)
    return current.first.promise
  }

  /** An old page may flush its own batches, but cannot interpret the next build's snapshots. */
  forReload(backend: Backend) {
    this.suspend()
    this.output = { backend }
  }

  /** Release the previous reader and invalidate all its pending replies. */
  suspend() {
    const current = this.subscription
    this.subscription = undefined
    this.output = undefined
    this.online = false
    this.sending = false
    this.cancelTimer()
    const error = new BackendError('oa:error.offline')
    this.saving?.reject(error)
    this.saving = undefined
    if (current) {
      current.first.reject(error)
      void current.feed.release().catch(error => this.report(error))
    }
  }

  private async follow(current: Subscription<Backend, Value>) {
    try {
      for await (const value of current.feed) {
        if (this.subscription !== current) return
        const snapshot = this.model.parse(value)
        if (this.online && this.base && snapshot.revision <= this.base.revision) continue
        this.base = snapshot
        this.publish()
        if (current !== this.subscription) return
        if (!this.online) {
          this.online = true
          this.blocked = false
          current.first.resolve()
          this.send()
        }
      }
      throw new BackendError('oa:error.offline')
    } catch (error) {
      if (this.subscription !== current) return
      const started = this.online
      current.first.reject(error)
      this.suspend()
      if (started) this.report(error)
    }
  }

  /** Update the page immediately and combine the next 100 ms of edits. */
  edit(edits: readonly Change[]) {
    if (!edits.length) return
    const next = this.model.compact([...this.pending, ...structuredClone(edits)])
    const view = this.view(next)
    this.pending = next
    if (this.online && !this.blocked && !this.timer && !this.saving) {
      this.timer = setTimeout(() => {
        this.timer = undefined
        this.send()
      }, 100)
    }
    this.display(view)
  }

  // A rejected batch can leave the next one without what it refers to. Only that batch loses
  // its preview. Keep it queued for an independent verdict from the backend.
  private preview(records: Value['records'], edits: Change[]) {
    try {
      return this.model.apply(records, edits)
    } catch (error) {
      if (error instanceof BackendError && error.code === 'oa:error.invalid') return records
      throw error
    }
  }

  private view(next?: Change[]): Value {
    if (!this.base) throw new BackendError('oa:error.offline')
    let { records } = this.base
    for (const batch of this.confirmed) records = this.model.apply(records, batch.edits)
    if (this.flight) records = this.preview(records, this.flight.edits)
    if (next) records = this.model.apply(records, next)
    else if (this.pending.length) records = this.preview(records, this.pending)
    return { ...this.base, records }
  }

  private publish() {
    if (!this.base) return
    const { revision } = this.base
    this.confirmed = this.confirmed.filter(batch => batch.revision > revision)
    this.display(this.view())
  }

  private cancelTimer() {
    clearTimeout(this.timer)
    this.timer = undefined
  }

  /** Flush immediately, including edits made while waiting for a receipt. Retry a failed disk write. */
  save(): Promise<void> {
    if (!this.online && !this.output) return Promise.reject(new BackendError('oa:error.offline'))
    if (!this.dirty) return Promise.resolve()
    if (this.saving) return this.saving.promise
    this.cancelTimer()
    this.blocked = false
    const saving = Promise.withResolvers<void>()
    this.saving = saving
    this.send()
    return saving.promise
  }

  private send() {
    const current = this.output ?? this.subscription
    if (!current || !(this.online || (this.output && this.saving)) || this.sending || this.blocked || this.timer) return
    if (!this.dirty) {
      this.saving?.resolve()
      this.saving = undefined
      return
    }
    if (!this.base) return
    if (!this.flight) {
      this.flight = {
        pageId: this.pageId, sequence: ++this.sequence, baseRevision: this.base.revision, edits: this.pending,
      }
      this.pending = []
    }
    this.sending = true
    void this.write(current, this.flight)
  }

  private async write(current: { backend: Backend }, batch: Batch<Change>) {
    let revision: number
    try {
      const receipt = await this.model.write(current.backend, batch)
      if (!Number.isSafeInteger(receipt?.revision) || receipt.revision <= batch.baseRevision) {
        throw new BackendError('oa:error.unconfirmed')
      }
      revision = receipt.revision
    } catch (reason) {
      if (current !== (this.output ?? this.subscription)) return
      const { code } = remoteError(reason)
      const expired = code === 'oa:error.receipt-expired'
      const error = expired ? new BackendError(code, '有一处改动没法确认存上没有，请看一下') : reason
      // An incompatible backend must not roll an unsent draft off the old page.
      const rejected = !this.output && (expired || code === 'oa:error.invalid' || code === 'oa:error.overflow')
      this.sending = false
      this.blocked = !rejected
      this.saving?.reject(error)
      this.saving = undefined
      if (rejected) {
        this.flight = undefined
        // What waits may refer to a canvas that just went. On its own way it no longer stands in front of new edits.
        this.cancelTimer()
        this.publish()
      }
      this.report(error, rejected)
      this.send()
      return
    }
    if (current !== (this.output ?? this.subscription)) return
    this.sending = false
    this.flight = undefined
    if (this.base && revision > this.base.revision) this.confirmed.push({ revision, edits: batch.edits })
    else this.publish()
    this.send()
  }
}
