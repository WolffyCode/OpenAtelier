/**
 * The browser end of `canvasStore`: follow the Host's records into {@link CanvasRecords}, send writes, and find the
 * canvas to show. The stream reconnects on its own and replaces the records from each new baseline.
 * @module
 */
import {
  RemoteSnapshotStream, RemoteStreamCarrierError, type ClientRemote,
} from '@deepseek-ai/dsh-api-gateway/client'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import { HarnessError } from '@deepseek-ai/dsh-error'
import { DEFAULT_PROJECT_COLOR } from '@openatelier/ui-brand/client/palette'
import { OA_CANVAS_STORE_FAILED } from '../error-codes.ts'
import type { CanvasChange, CanvasFollowFrame, CanvasId, CanvasRevision, WriteTicket } from '../types.ts'
import { CanvasRecords } from './records.ts'

const STREAM_NAME = 'Canvas state stream'

/** The `canvasStore` methods the browser calls. */
export interface CanvasStoreRemote {
  follow(signal: AbortSignal): AsyncIterable<CanvasFollowFrame>
  write(changes: readonly CanvasChange[], ticket: WriteTicket): Promise<RemoteResult<CanvasRevision>>
  ensureCanvas(name: string, color: string): Promise<RemoteResult<CanvasId>>
}

/** A running connection. */
export interface CanvasConnection {
  readonly records: CanvasRecords
  readonly canvasId: CanvasId
  /** Stop following. */
  dispose(): Promise<void>
}

function valueOf<T>(result: RemoteResult<T>, what: string): T {
  if (!result.ok) throw new HarnessError(`canvas: ${what} failed`, OA_CANVAS_STORE_FAILED, { cause: result.error })
  return result.value
}

/**
 * The error of a follow stream that ended: after its baseline it is a lost carrier and reconnects; before, it failed.
 * @param accepted - whether the stream delivered its baseline.
 * @returns the error the stream reports.
 */
export function streamEndError(accepted: boolean): Error {
  if (accepted) return new RemoteStreamCarrierError(`${STREAM_NAME} ended without a terminal result`)
  return new HarnessError(`${STREAM_NAME} ended before its opening snapshot`, OA_CANVAS_STORE_FAILED)
}

/** What a connection needs besides the store. */
export interface CanvasConnectionOptions {
  readonly firstCanvasName: string
  readonly now: () => number
  /** This window's name among the writers of the store, new for each window. */
  readonly writerId: string
}

/**
 * Numbers a window's writes for the Host, which applies them by number, not by the order their requests arrive in
 * (host/ordered-writes.ts), and tells it which of them are no longer on their way.
 */
export class WriteNumbering {
  private lastSeq = 0
  private answeredThrough = 0
  private readonly answeredAhead = new Set<number>()

  /** @param writer - this window's writer id. */
  constructor(private readonly writer: string) {}

  /**
   * The ticket of the write sent now.
   * @returns its place after every write sent before.
   */
  next(): WriteTicket {
    this.lastSeq += 1
    return { writer: this.writer, seq: this.lastSeq, answeredThrough: this.answeredThrough }
  }

  /**
   * A write had its answer, applied, refused or lost on the way: the Host need not wait for it any longer.
   * @param seq - its number.
   */
  answered(seq: number): void {
    this.answeredAhead.add(seq)
    while (this.answeredAhead.has(this.answeredThrough + 1)) {
      this.answeredThrough += 1
      this.answeredAhead.delete(this.answeredThrough)
    }
  }
}

type BaselineFrame = Extract<CanvasFollowFrame, { readonly type: 'baseline' }>

/**
 * Follow the store until the first baseline arrives, then find or create the canvas to show.
 * @param remote - the Client Remote face, for its stream factory.
 * @param store - the `canvasStore` namespace.
 * @param options - the localized name of a canvas created now, and the clock this window shows its own closes with.
 * @returns the connection.
 */
export async function connectCanvasStore(
  remote: Pick<ClientRemote, '$stream'>, store: CanvasStoreRemote, options: CanvasConnectionOptions,
): Promise<CanvasConnection> {
  const { firstCanvasName, now, writerId } = options
  const numbering = new WriteNumbering(writerId)
  const records = new CanvasRecords(async (changes) => {
    const ticket = numbering.next()
    try {
      return valueOf(await store.write(changes, ticket), 'writing cards')
    } finally {
      numbering.answered(ticket.seq)
    }
  }, now)
  const first = Promise.withResolvers<undefined>()
  const physical = remote.$stream<CanvasFollowFrame>({
    name: STREAM_NAME,
    open: signal => store.follow(signal),
    ended: streamEndError,
  })
  const stream = new RemoteSnapshotStream<BaselineFrame, Exclude<CanvasFollowFrame, BaselineFrame>>(physical, {
    name: STREAM_NAME,
    isSnapshot: (frame): frame is BaselineFrame => frame.type === 'baseline',
    replace: (frame) => {
      records.replace(frame.value, frame.revision)
      first.resolve(undefined)
    },
    update: (frame) => { records.confirm(frame.change, frame.revision) },
    failed: (error) => {
      first.reject(error)
      console.error('canvas: the canvas store stream failed', error)
    },
  })
  stream.start()
  try {
    await first.promise
    const canvasId = valueOf(await store.ensureCanvas(firstCanvasName, DEFAULT_PROJECT_COLOR), 'opening the canvas')
    return { records, canvasId, dispose: () => stream.dispose() }
  } catch (error) {
    await stream.dispose()
    throw error
  }
}
