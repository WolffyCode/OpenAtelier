/** One synchronous writer under the application's exclusive data-root lease. */
import { createHash } from 'node:crypto'
import { BackendError, type EditBatch, type EditReceipt, type Source } from '@openatelier/contracts-backend'
import type { privateFile } from './file.ts'

type Batch<Change> = Omit<EditBatch, 'edits'> & { edits: readonly Change[] }
type Snapshot<Data> = { revision: number; records: Data }
type Page = { pageId: string; sequence: number; revision: number }
const pageLimit = 256

/** The domain validates the complete result, including its public size, before publication. */
export interface RecordModel<Data, Change> {
  /** What the user knows the file as. It begins the reason why the file cannot be used. */
  name: string
  initial(): Data
  /** Runs after durable initialization or validation on disk, before any subscriber sees the snapshot. */
  loaded?(): void
  parse(value: unknown, revision: number): Data
  apply(records: Data, edits: readonly Change[]): Data
}

function digest(value: unknown) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex')
}

function invalid(): never {
  throw new BackendError('oa:error.invalid')
}

function decode<Data, Change>(text: string, model: RecordModel<Data, Change>) {
  const { checksum, data } = JSON.parse(text)
  if (checksum !== digest(data) || data.format !== 'oa:records.1') invalid()
  const { revision, records, pages, evictedRevision } = data
  if (!Number.isSafeInteger(revision) || revision < 0 || !Array.isArray(pages) || pages.length > pageLimit) invalid()
  if (!Number.isSafeInteger(evictedRevision) || evictedRevision < 0 || evictedRevision > revision) invalid()
  if (evictedRevision > 0 && pages.length !== pageLimit) invalid()
  const received = new Map<string, Page>()
  let previous = evictedRevision
  for (const page of pages) {
    if (typeof page.pageId !== 'string' || !page.pageId || received.has(page.pageId)
      || !Number.isSafeInteger(page.sequence) || page.sequence < 1
      || !Number.isSafeInteger(page.revision) || page.revision <= previous || page.revision > revision) invalid()
    previous = page.revision
    received.set(page.pageId, page)
  }
  if (pages.length && previous !== revision) invalid()
  return { snapshot: { revision, records: model.parse(records, revision) }, received, evictedRevision }
}

function freeze<Data>(snapshot: Snapshot<Data>) {
  const pending: unknown[] = [snapshot]
  while (pending.length) {
    const value = pending.pop()
    if (!value || typeof value !== 'object' || Object.isFrozen(value)) continue
    Object.freeze(value)
    for (const child of Object.values(value)) pending.push(child)
  }
  return snapshot
}

function failure(error: unknown) {
  if (error instanceof BackendError) return error
  if (error instanceof SyntaxError || error instanceof TypeError) return new BackendError('oa:error.invalid')
  return new BackendError('oa:error.unavailable')
}

/**
 * @param file - The only file containing both records and page receipts.
 * @param model - Operations on the domain's immutable data.
 * @returns A source of committed snapshots, an explicit load and an idempotent writer.
 */
export function openRecords<Data, Change>(file: ReturnType<typeof privateFile>, model: RecordModel<Data, Change>) {
  let current: Snapshot<Data> | undefined
  let received = new Map<string, Page>()
  let evictedRevision = 0
  let committed: string | undefined
  const listeners = new Set<{ changed(): void; failed(error: Error): void }>()

  function replaced() {
    return new BackendError('oa:error.conflict', `${model.name} 被换过或拿走了，请放回原来的文件。`)
  }

  function parseStored(text: string) {
    try { return decode(text, model) } catch (error) {
      const { code } = failure(error)
      throw new BackendError(code, `${model.name} 的内容坏了，请放回完好的文件。`)
    }
  }

  function publish(error?: Error) {
    for (const listener of [...listeners]) {
      try {
        if (error) listener.failed(error)
        else listener.changed()
      } catch {
        console.error('OpenAtelier: 数据监听器执行失败')
      }
    }
  }

  function commit(snapshot: Snapshot<Data>, pages: Map<string, Page>, evicted: number) {
    const data = { format: 'oa:records.1', ...snapshot, evictedRevision: evicted, pages: [...pages.values()] }
    const text = JSON.stringify({ checksum: digest(data), data })
    const next = freeze(snapshot)
    try { file.write(text) } catch (error) { throw failure(error) }
    committed = text
    if (!current) model.loaded?.()
    current = next
    received = pages
    evictedRevision = evicted
    publish()
    return next
  }

  function readOr<T>(missing: () => T): Snapshot<Data> | T {
    try {
      const text = file.read()
      if (text === undefined) return missing()
      if (committed !== undefined && text !== committed) throw replaced()
      if (current) return current
      const saved = parseStored(text)
      committed = text
      model.loaded?.()
      received = saved.received
      evictedRevision = saved.evictedRevision
      current = freeze(saved.snapshot)
      publish()
      return current
    } catch (error) {
      current = undefined
      const cause = failure(error)
      publish(cause)
      throw cause
    }
  }

  /** An optional file stays absent until its first write. A lost file is never treated as new. */
  function read() {
    return readOr(() => {
      if (committed !== undefined) throw replaced()
      return undefined
    })
  }

  function load(): Snapshot<Data> {
    return readOr(() => {
      const initial = model.initial()
      if (committed !== undefined) throw replaced()
      return commit({ revision: 0, records: model.parse(initial, 0) }, new Map(), 0)
    })
  }

  /** An unreadable file says nothing about the batch. Only a refusal of its content may make the page discard it. */
  function stored() {
    try { return load() } catch (error) {
      throw new BackendError('oa:error.unavailable', (error as Error).message)
    }
  }

  function edit({ pageId, sequence, baseRevision, edits }: Batch<Change>): EditReceipt {
    const previous = stored()
    if (!Number.isSafeInteger(baseRevision) || baseRevision < 0 || baseRevision > previous.revision) invalid()
    const last = received.get(pageId)
    if (last && sequence <= last.sequence) return { revision: last.revision }
    // Every receipt is strictly newer than its batch's first observed revision.
    if (!last && baseRevision < evictedRevision) throw new BackendError('oa:error.receipt-expired')
    const revision = previous.revision + 1
    if (!Number.isSafeInteger(revision)) throw new BackendError('oa:error.overflow')
    const records = model.parse(model.apply(previous.records, edits), revision)
    const pages = new Map(received)
    pages.delete(pageId)
    pages.set(pageId, { pageId, sequence, revision })
    let evicted = evictedRevision
    if (pages.size > pageLimit) {
      const oldest = pages.values().next().value!
      evicted = Math.max(evicted, oldest.revision)
      pages.delete(oldest.pageId)
    }
    commit({ revision, records }, pages, evicted)
    return { revision }
  }

  const source: Source<Snapshot<Data>> = {
    getSnapshot: () => current ?? load(),
    subscribe(changed, failed) {
      const listener = { changed, failed }
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
  return { source, read, load, edit }
}
