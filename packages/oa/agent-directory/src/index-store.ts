/** A single Host owns the bidirectional Session index and both operation journals. */
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, lstatSync } from 'node:fs'
import { mkdir, lstat, readdir, readFile, open, rename, unlink } from 'node:fs/promises'
import { dirname, isAbsolute, join, normalize } from 'node:path'
import { withFileLock } from '@deepseek-ai/dsh-atomic-write'
import { brandString, type Branded } from '@deepseek-ai/dsh-brand'
import type { ImageBlock, PromptBlock, HostId, AgentId, Capability, OperationId, MessageId, SegmentId, SupplierId } from '@openatelier/agent-contracts/public'
import type { OaSessionId } from '@openatelier/agent-contracts/ids'
import type { NativeRef, ProviderKey, InstanceId, NativeId } from '@openatelier/agent-contracts/host'
import { z } from 'zod'
import { failure } from './failures.ts'

const directoryMode = 0o700
const fileMode = 0o600
const formatVersion = 1
// A replacement Host can start while the old process drains interruptible work.
export const writerHandoffMs = 8_000

/** @returns Whether the index can store the value as an identifier. */
export function isStorableId(value: string): boolean {
  return value.length > 0 && value.trim() === value && !value.includes('\0')
}

function identifier<T extends Branded<string>>() {
  return z.string().refine(isStorableId).transform(value => brandString<T>(value))
}

const route = {
  provider: identifier<ProviderKey>(), instance: identifier<InstanceId>(),
}
const hostId = identifier<HostId>()
const sessionId = identifier<OaSessionId>()
const reference = z.strictObject({ hostId, id: sessionId })
const sender = { from: reference.optional() }
const agentId = identifier<AgentId>()
const cwd = z.string().refine(path => isAbsolute(path) && normalize(path) === path && !path.includes('\0'))
const operation = { operationId: identifier<OperationId>(), digest: z.string().regex(/^[a-f0-9]{64}$/u) }
/** Every capability, so the compiler reports one the index would refuse to store. */
const capabilities = Object.keys({
  create: true, send: true, follow: true, cancel: true, respond: true, rename: true, archive: true, unarchive: true,
  'mark-read': true, configure: true, move: true, steer: true, queue: true, interrupt: true, reconcile: true,
  'add-directory': true, 'rewind-conversation': true,
  'rewind-files': true, fork: true, 'carry-in': true, import: true, limits: true, earlier: true, search: true,
  'follow-task': true, 'stop-task': true, 'archive-task': true,
} satisfies Record<Capability, true>) as [Capability, ...Capability[]]
const binding = z.strictObject({
  parent: reference.optional(), id: sessionId, native: z.strictObject({ ...route, id: identifier<NativeId>() }),
  agentId, cwd, title: z.string(), updatedAt: z.number(), lastPromptAt: z.number().optional(), archived: z.boolean(), unread: z.boolean(),
  reachable: z.boolean(), removed: z.boolean(),
  supplierId: identifier<SupplierId>().optional(), modelId: z.string().optional(), modeId: z.string().optional(),
  status: z.enum(['idle', 'running', 'needs-input', 'error', 'closed']),
  recovery: z.enum(['ready', 'requires-resume', 'history-only', 'unknown']),
  segments: z.array(z.strictObject({
    id: identifier<SegmentId>(), agentId, suppliers: z.array(z.strictObject({ supplierId: identifier<SupplierId>(), since: z.number() })),
    modelId: z.string().exactOptional(), lastPromptAt: z.number().exactOptional(), endedAt: z.number().exactOptional(),
    records: z.strictObject({ keys: z.array(z.string()), places: z.record(z.string(), z.string()) }).exactOptional(),
  })).optional(),
  actions: z.array(z.enum(capabilities)), problem: z.literal('supplier-removed').optional(),
})
const rejection = z.enum(['invalid', 'unsupported', 'not-found', 'conflict', 'stale', 'message-first', 'goal-running', 'directory-restored', 'not-switched', 'login-required', 'storage'])
const storedBlock = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('text'), text: z.string() }),
  z.strictObject({ type: z.literal('resource_link'), uri: z.string(), name: z.string(), mimeType: z.string().optional() }),
  z.strictObject({ type: z.literal('resource'), resource: z.strictObject({ uri: z.string(), text: z.string(), mimeType: z.string().optional() }) }),
  /** Its content is a file of its own, named by the digest. */
  z.strictObject({ type: z.literal('image'), digest: operation.digest, mimeType: z.string() }),
])
/** Messages waiting for a turn to end, in the order they will be sent. What became of one that was sent is told by `sends` alone. */
const waiting = z.strictObject({
  id: sessionId, revision: z.number().int().nonnegative(), paused: z.boolean(),
  /** Why the first one could not be sent. */
  problem: rejection.optional(),
  items: z.array(z.strictObject({
    ...operation, ...sender, messageId: identifier<MessageId>(), queuedAt: z.number(), blocks: z.array(storedBlock),
    /** The conversation moves there with it. */
    to: z.strictObject({
      agentId, supplierId: identifier<SupplierId>(), modelId: z.string(), strengthId: z.string().exactOptional(), modeId: z.string(),
    }).optional(),
  })),
})
type StoredBlock = z.output<typeof storedBlock>
type StoredImage = Extract<StoredBlock, { type: 'image' }>
/** Parts an earlier Host kept that this one has no use for are left out as the index is read. */
const snapshot = z.object({
  queues: z.array(waiting).default([]),
  formatVersion: z.literal(formatVersion), hostId,
  bindings: z.array(binding),
  creates: z.array(z.strictObject({
    ...operation, ...route, parent: reference.optional(), agentId, cwd, proposedId: sessionId, configure: z.literal(true).optional(),
    phase: z.enum(['reserved', 'bound', 'ready', 'unknown', 'failed']), failure: rejection.optional(),
    /** The conversation it continues. */
    origin: z.strictObject({ id: sessionId, until: identifier<MessageId>().optional() }).optional(),
  })),
  sends: z.array(z.discriminatedUnion('status', [
    z.strictObject({ ...operation, ...sender, id: sessionId, messageId: identifier<MessageId>(), status: z.enum(['accepted', 'unknown']) }),
    z.strictObject({ ...operation, ...sender, id: sessionId, messageId: identifier<MessageId>(), status: z.literal('failed'), failure: rejection }),
  ])),
})

/** Session metadata persisted without conversation content. */
export type Binding = z.output<typeof binding>
/** One durable generation, scoped to a single local Host. */
export type Snapshot = z.output<typeof snapshot>

/** Native keys cannot collide across installations or contain ambiguous separators. */
export function nativeKey(ref: NativeRef): string {
  return JSON.stringify([ref.provider, ref.instance, ref.id])
}

function unique(keys: readonly string[]): void {
  if (new Set(keys).size !== keys.length) throw failure('conflict')
}

/** @returns What a file holds, or undefined when it is damaged. One of another version is not damaged, and is refused later. */
function parsed(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    // The caller has another one to go by, or fails.
    return undefined
  }
}

function validate(value: unknown, owner: HostId): Snapshot {
  const checked = snapshot.safeParse(value)
  if (!checked.success) throw failure('storage', checked.error)
  const state = checked.data
  if (owner !== state.hostId) throw failure('conflict')
  unique(state.bindings.map(row => row.id))
  unique(state.bindings.map(row => nativeKey(row.native)))
  unique(state.creates.map(row => row.operationId))
  unique(state.creates.map(row => row.proposedId))
  unique(state.sends.map(row => JSON.stringify([row.id, row.operationId])))
  unique(state.sends.map(row => row.messageId))
  const byId = new Map(state.bindings.map(row => [row.id, row]))
  const checkedParents = new Set<OaSessionId>()
  for (const row of state.bindings) {
    let current = row
    const path = new Set<OaSessionId>()
    while (current.parent && !checkedParents.has(current.id)) {
      const parent = byId.get(current.parent.id)
      if (!parent || current.parent.hostId !== owner || path.has(current.id)) throw failure('conflict')
      path.add(current.id)
      current = parent
    }
    for (const id of path) checkedParents.add(id)
  }
  for (const creation of state.creates) {
    const match = byId.get(creation.proposedId)
    if ((creation.phase === 'failed') !== !!creation.failure || (creation.failure && match)) throw failure('conflict')
    if (match) {
      if (match.parent?.id !== creation.parent?.id || match.parent?.hostId !== creation.parent?.hostId) throw failure('conflict')
      if (match.agentId !== creation.agentId || match.cwd !== creation.cwd
        || match.native.provider !== creation.provider || match.native.instance !== creation.instance) throw failure('conflict')
    } else if (creation.phase === 'bound' || creation.phase === 'ready') throw failure('conflict')
  }
  unique(state.queues.map(queue => queue.id))
  for (const queue of state.queues) {
    if (!byId.has(queue.id)) throw failure('conflict')
    unique(queue.items.map(item => item.operationId))
    unique(queue.items.map(item => item.messageId))
  }
  if (state.sends.some(send => !byId.has(send.id))) throw failure('conflict')
  return state
}

/** Beside the index: the one before its last change, and one that could not be read. */
const backup = '.previous'
const damaged = '.damaged'
/** Beside it as well: images of waiting messages. */
const imageFolder = 'queue-images'

async function privateDirectory(path: string): Promise<void> {
  await mkdir(path, { recursive: true, mode: directoryMode })
  const stat = await lstat(path)
  if (!stat.isDirectory() || (stat.mode & 0o077) !== 0) throw failure('storage')
}

async function replace(path: string, content: string | Buffer): Promise<void> {
  const temporary = path + '.' + randomUUID()
  const file = await open(temporary, 'wx', fileMode)
  try {
    try {
      await file.writeFile(content)
      if (!(await readFile(temporary)).equals(Buffer.from(content))) throw failure('storage')
      await file.sync()
    } finally { await file.close() }
    await rename(temporary, path)
  } catch (error) {
    await unlink(temporary)
    throw error
  }
}

/** Transactions publish only after the validated snapshot has replaced its predecessor. */
export class IndexStore {
  private tail = Promise.resolve()
  private readonly listeners = new Set<() => void>()
  private readonly release = Promise.withResolvers<undefined>()
  private writer!: Promise<void>
  private closed = false
  /** Whether the index was damaged when it was opened, and the one before its last change was used instead. */
  isRecovered = false

  private constructor(private readonly path: string, private committed: Snapshot) {}

  /** Open under the deployment root. A foreign snapshot is never overwritten, nor is a damaged one without a sound one before it. */
  static async open(root: string, owner: HostId, waitMs = writerHandoffMs): Promise<IndexStore> {
    const directory = join(root, 'oa', 'contract')
    await privateDirectory(join(root, 'oa'))
    await privateDirectory(directory)
    const path = join(directory, 'index.json')
    const empty = { queues: [], bindings: [], creates: [], sends: [] }
    const store = new IndexStore(path, { formatVersion, hostId: owner, ...empty })
    const acquired = Promise.withResolvers<undefined>()
    store.writer = withFileLock(path, async () => {
      acquired.resolve(undefined)
      await store.release.promise
    }, { waitMs, recordsStart: true })
    await Promise.race([store.writer, acquired.promise])
    try {
      const stat = lstatSync(path, { throwIfNoEntry: false })
      if (stat) {
        if (!stat.isFile() || (stat.mode & 0o077) !== 0) throw failure('storage')
        const text = await readFile(path, 'utf8')
        const content = parsed(text)
        store.committed = validate(content ?? parsed(await readFile(path + backup, 'utf8')), owner)
        if (content === undefined) {
          // The lost change may have been that a waiting message was sent, so the user says when these go on.
          for (const queue of store.committed.queues) queue.paused = queue.items.length > 0
          // Kept to look into. What the last change added is learned again from the agents.
          await rename(path, `${path}${damaged}-${new Date().toISOString().replaceAll(/[:.]/gu, '-')}`)
          await replace(path, JSON.stringify(store.committed))
          store.isRecovered = true
        }
      }
      await store.sweep()
      return store
    } catch (error) {
      await store.close()
      throw failure('storage', error)
    }
  }

  get state(): Snapshot { return this.committed }

  /** @param listener Told when what waits or what was sent has changed.
   * @returns The disposer.
   */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  private get imageDirectory(): string { return join(dirname(this.path), imageFolder) }

  /** @param image An image of a waiting message.
   * @returns Its content, exactly as it was stored.
   */
  async readImage({ digest, mimeType }: StoredImage): Promise<ImageBlock> {
    const data = await readFile(join(this.imageDirectory, digest))
    if (createHash('sha256').update(data).digest('hex') !== digest) throw failure('storage')
    return { type: 'image', mimeType, data: data.toString('base64') }
  }

  /** Store the images of a message inside the transaction that has it wait, before anything names them.
   * @param prompt The message.
   * @returns Its blocks as the index keeps them.
   */
  async stage(prompt: readonly PromptBlock[]): Promise<StoredBlock[]> {
    const blocks: StoredBlock[] = []
    for (const block of prompt) {
      if (block.type !== 'image') {
        blocks.push(storedBlock.parse(block))
        continue
      }
      const data = Buffer.from(block.data, 'base64')
      if (data.length === 0) throw failure('invalid')
      const digest = createHash('sha256').update(data).digest('hex')
      try {
        await privateDirectory(this.imageDirectory)
        await replace(join(this.imageDirectory, digest), data)
      } catch (error) {
        throw failure('storage', error)
      }
      blocks.push({ type: 'image', digest, mimeType: block.mimeType })
    }
    return blocks
  }

  /** Remove the images no waiting message names any more. */
  private async sweep(): Promise<void> {
    const blocks = this.committed.queues.flatMap(queue => queue.items).flatMap(item => item.blocks)
    const kept = new Set(blocks.flatMap(block => (block.type === 'image' ? [block.digest] : [])))
    const names = existsSync(this.imageDirectory) ? await readdir(this.imageDirectory) : []
    const unused = names.filter(name => !kept.has(name))
    // One that stays is found again by the next sweep.
    await Promise.allSettled(unused.map(name => unlink(join(this.imageDirectory, name))))
  }

  /** Serialize writes without retaining a rejected operation as the next transaction's input. */
  update<T>(edit: (draft: Snapshot) => T | Promise<T>): Promise<T> {
    if (this.closed) throw failure('storage')
    const operation = this.tail.then(async () => {
      const before = this.committed
      const draft = structuredClone(before)
      try {
        const result = await edit(draft)
        await this.commit(validate(draft, before.hostId))
        return result
      } catch (error) {
        // It may have stored images nothing names now.
        await this.sweep()
        throw error
      }
    })
    this.tail = operation.then(() => {}, () => { /* The caller receives the original rejection. */ })
    return operation
  }

  private async commit(next: Snapshot): Promise<void> {
    const before = this.committed
    const previous = JSON.stringify(before)
    const content = JSON.stringify(next)
    if (content === previous) return
    try {
      await replace(this.path + backup, previous)
      await replace(this.path, content)
    } catch (error) {
      throw failure('storage', error)
    }
    this.committed = next
    const areQueuesChanged = JSON.stringify(next.queues) !== JSON.stringify(before.queues)
    if (areQueuesChanged) await this.sweep()
    const areSendsChanged = JSON.stringify(next.sends) !== JSON.stringify(before.sends)
    const routesChanged = next.queues.some(({ id, items }) => {
      if (!items.length) return false
      const was = before.bindings.find(row => row.id === id)
      const now = next.bindings.find(row => row.id === id)
      return was?.reachable !== now?.reachable || was?.removed !== now?.removed
    })
    const isMoved = next.bindings.some(row => before.bindings.some(was => was.id === row.id && was.native.provider !== row.native.provider))
    if (areQueuesChanged || areSendsChanged || routesChanged || isMoved) for (const notify of this.listeners) notify()
  }

  async close(): Promise<void> {
    this.closed = true
    await this.tail
    this.release.resolve(undefined)
    await this.writer
  }
}
