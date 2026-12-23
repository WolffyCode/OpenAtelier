/** A single Host owns the bidirectional Session index and both operation journals. */
import { createHash, randomUUID } from 'node:crypto'
import { lstatSync } from 'node:fs'
import { mkdir, lstat, readFile, open, rename, unlink } from 'node:fs/promises'
import { dirname, isAbsolute, join, normalize } from 'node:path'
import { withFileLock } from '@deepseek-ai/dsh-atomic-write'
import { brandString, type Branded } from '@deepseek-ai/dsh-brand'
import type { PromptBlock, HostId, AgentId, Capability, OperationId, MessageId, SupplierId } from '@openatelier/agent-contracts/public'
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
const agentId = identifier<AgentId>()
const cwd = z.string().refine(path => isAbsolute(path) && normalize(path) === path && !path.includes('\0'))
const operation = { operationId: identifier<OperationId>(), digest: z.string().regex(/^[a-f0-9]{64}$/u) }
/** Every capability, so the compiler reports one the index would refuse to store. */
const capabilities = Object.keys({
  create: true, send: true, follow: true, cancel: true, respond: true, rename: true, archive: true, unarchive: true,
  'mark-read': true, configure: true, steer: true, queue: true, interrupt: true, reconcile: true,
  'add-directory': true, 'rewind-conversation': true,
  'rewind-files': true, fork: true, 'carry-in': true, import: true, limits: true, earlier: true, search: true,
  'follow-task': true, 'stop-task': true, 'archive-task': true,
} satisfies Record<Capability, true>) as [Capability, ...Capability[]]
const binding = z.strictObject({
  id: sessionId, native: z.strictObject({ ...route, id: identifier<NativeId>() }),
  agentId, cwd, title: z.string(), updatedAt: z.number(), lastPromptAt: z.number().optional(), archived: z.boolean(), unread: z.boolean(),
  reachable: z.boolean(), removed: z.boolean(),
  supplierId: identifier<SupplierId>().optional(), modelId: z.string().optional(), modeId: z.string().optional(),
  status: z.enum(['idle', 'running', 'needs-input', 'error', 'closed']),
  recovery: z.enum(['ready', 'requires-resume', 'history-only', 'unknown']),
  actions: z.array(z.enum(capabilities)), problem: z.literal('supplier-removed').optional(),
})
const rejection = z.enum(['invalid', 'unsupported', 'untrusted', 'not-found', 'conflict', 'stale', 'message-first', 'goal-running', 'login-required', 'storage'])
const storedBlock = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('text'), text: z.string() }),
  z.strictObject({ type: z.literal('resource_link'), uri: z.string(), name: z.string(), mimeType: z.string().optional() }),
  z.strictObject({ type: z.literal('image'), digest: operation.digest, mimeType: z.string() }),
  z.strictObject({ type: z.literal('resource'), digest: operation.digest, uri: z.string(), mimeType: z.string().optional() }),
])
const waiting = z.strictObject({
  id: sessionId, revision: z.number().int().nonnegative(), paused: z.boolean(),
  items: z.array(z.strictObject({
    ...operation, messageId: identifier<MessageId>(), queuedAt: z.number(), blocks: z.array(storedBlock),
  })),
})
type StoredBlock = z.output<typeof storedBlock>
const snapshot = z.strictObject({
  queues: z.array(waiting).default([]),
  formatVersion: z.literal(formatVersion), hostId,
  /** Directories the user trusts, by their real path. */
  trusted: z.array(cwd).default([]),
  /** The directories an agent took files from there, as the user was shown them when trusting one. */
  trustedLayers: z.array(z.strictObject({ directory: cwd, agentId, layers: z.array(cwd) })).default([]),
  bindings: z.array(binding),
  creates: z.array(z.strictObject({
    ...operation, ...route, agentId, cwd, proposedId: sessionId, configure: z.literal(true).optional(),
    phase: z.enum(['reserved', 'bound', 'ready', 'unknown', 'failed']), failure: rejection.optional(),
    /** The conversation it continues. */
    origin: z.strictObject({ id: sessionId, until: identifier<MessageId>().optional() }).optional(),
  })),
  sends: z.array(z.discriminatedUnion('status', [
    z.strictObject({ ...operation, id: sessionId, messageId: identifier<MessageId>(), status: z.enum(['accepted', 'unknown']) }),
    z.strictObject({ ...operation, id: sessionId, messageId: identifier<MessageId>(), status: z.literal('failed'), failure: rejection }),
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
  for (const creation of state.creates) {
    const match = byId.get(creation.proposedId)
    if ((creation.phase === 'failed') !== !!creation.failure || (creation.failure && match)) throw failure('conflict')
    if (match) {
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

  subscribe(listener: () => void) {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }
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
    const empty = { queues: [], trusted: [], trustedLayers: [], bindings: [], creates: [], sends: [] }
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
          // Kept to look into. What the last change added is learned again from the agents.
          await rename(path, `${path}${damaged}-${new Date().toISOString().replaceAll(/[:.]/gu, '-')}`)
          await replace(path, JSON.stringify(store.committed))
          store.isRecovered = true
        }
      }
      return store
    } catch (error) {
      await store.close()
      throw failure('storage', error)
    }
  }

  get state(): Snapshot { return this.committed }

  private blob(hash: string) { return join(dirname(this.path), 'queue-data', hash) }

  /** Read only content originally staged by this host, including after a restart. */
  async restore(block: StoredBlock): Promise<PromptBlock> {
    if (block.type === 'text') return block
    if (block.type === 'resource_link') {
      return { type: block.type, uri: block.uri, name: block.name, ...block.mimeType ? { mimeType: block.mimeType } : {} }
    }
    const data = await readFile(this.blob(block.digest))
    if (createHash('sha256').update(data).digest('hex') !== block.digest) throw failure('storage')
    if (block.type === 'image') return { type: 'image', mimeType: block.mimeType, data: data.toString('base64') }
    return { type: 'resource', resource: {
      uri: block.uri, text: data.toString(), ...block.mimeType ? { mimeType: block.mimeType } : {},
    } }
  }

  /** Commit immutable content before the queue publishes a reference to it. */
  async stage(prompt: readonly PromptBlock[]): Promise<StoredBlock[]> {
    const blocks: StoredBlock[] = []
    let images = 0
    for (const block of prompt) {
      if (block.type === 'text' || block.type === 'resource_link') {
        blocks.push(storedBlock.parse(block))
        continue
      }
      const image = block.type === 'image'
      const data = image ? Buffer.from(block.data, 'base64') : Buffer.from(block.resource.text)
      if (image && (++images > 20 || data.length > 10 * 1024 * 1024 || !data.length)) throw failure('invalid')
      const hash = createHash('sha256').update(data).digest('hex')
      const path = this.blob(hash)
      await privateDirectory(dirname(path))
      await replace(path, data)
      if (image) blocks.push({ type: block.type, digest: hash, mimeType: block.mimeType })
      else blocks.push({ type: block.type, digest: hash, uri: block.resource.uri, mimeType: block.resource.mimeType })
    }
    return blocks
  }

  /** Serialize writes without retaining a rejected operation as the next transaction's input. */
  update<T>(edit: (draft: Snapshot) => T | Promise<T>): Promise<T> {
    if (this.closed) throw failure('storage')
    const operation = this.tail.then(async () => {
      const draft = structuredClone(this.committed)
      const result = await edit(draft)
      const next = validate(draft, this.committed.hostId)
      const previous = JSON.stringify(this.committed)
      const content = JSON.stringify(next)
      if (content !== previous) {
        try {
          await replace(this.path + backup, previous)
          await replace(this.path, content)
        } catch (error) {
          throw failure('storage', error)
        }
        const changed = JSON.stringify([next.queues, next.sends]) !== JSON.stringify([this.committed.queues, this.committed.sends])
        this.committed = next
        if (changed) for (const notify of this.listeners) notify()
      }
      return result
    })
    this.tail = operation.then(() => {}, () => { /* The caller receives the original rejection. */ })
    return operation
  }

  async close(): Promise<void> {
    this.closed = true
    await this.tail
    this.release.resolve(undefined)
    await this.writer
  }
}
