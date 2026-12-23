/** Recovery of delegated tasks. The Host stores the exact outgoing notification before its first delivery attempt. */
import { randomUUID } from 'node:crypto'
import { readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { brandString } from '@deepseek-ai/dsh-brand'
import { trackTurn } from '@openatelier/agent-directory'
import type { OaSessionId } from '@openatelier/agent-contracts/ids'
import type { Directory } from '@openatelier/agent-contracts/host'
import type {
  ConversationFrame, HostId, MessageId, OperationId, Row, SessionEntry, SessionRef, Task as BackgroundTask, TurnId,
} from '@openatelier/agent-contracts/public'
import { z } from 'zod'

const ref = z.strictObject({
  id: z.string().transform(value => brandString<OaSessionId>(value)),
  hostId: z.string().transform(value => brandString<HostId>(value)),
})
const taskSchema = z.strictObject({
  child: ref, parent: ref,
  operationId: z.string().transform(value => brandString<OperationId>(value)),
  messageId: z.string().transform(value => brandString<MessageId>(value)),
  askedAt: z.number(), toldNeedsInput: z.boolean(),
  delivery: z.strictObject({
    outcome: z.enum(['needs-user', 'finished', 'errored']), text: z.string(), whenBusy: z.enum(['steer', 'queue']),
  }).optional(),
})
type Task = z.output<typeof taskSchema>
type Outcome = 'needs-user' | 'finished' | 'errored' | 'stopped'
type DirectoryPort = {
  index: Pick<Directory['index'], 'list' | 'follow'>
  delegation: Pick<Directory['delegation'], 'send' | 'accepted'>
  conversation: Pick<Directory['conversation'], 'follow'>
}

/** Follows one message, including when it starts after a queued turn. */
export class Answer {
  private readonly rows = new Map<string, Row>()
  private readonly progress = { hasBegun: false, isIdle: false }
  private turn: TurnId | undefined
  private background: readonly BackgroundTask[] = []
  private requestedAt: number | undefined
  private pending = false

  constructor(private readonly messageId: MessageId) {}

  /** @param frame Next change to the child.
   * @returns What happened to the requested turn, if known.
   */
  apply(frame: ConversationFrame): Outcome | undefined {
    if (frame.kind === 'baseline') {
      this.rows.clear()
      this.pending = frame.page.pending.length > 0
      for (const row of frame.page.rows) this.rows.set(row.id, row)
    }
    if (frame.kind === 'retire') this.rows.delete(frame.id)
    if (frame.kind === 'pending') this.pending = frame.requests.length > 0
    if (frame.kind === 'upsert') this.rows.set(frame.row.id, frame.row)
    const state = frame.kind === 'state' ? frame.state : undefined
    const settings = frame.kind === 'baseline' ? frame.page.state : state
    if (frame.kind === 'baseline' || settings?.tasks) this.background = settings?.tasks ?? []
    const changed = frame.kind === 'upsert' ? [frame.row] : []
    const sent = (frame.kind === 'baseline' ? frame.page.rows : changed).find(({ item }) =>
      item.kind === 'update' && item.update.sessionUpdate === 'user_message_chunk' && item.update.messageId === this.messageId)
    if (sent) this.requestedAt = sent.order
    const idle = trackTurn(this.progress, frame, !!sent)
    const after = this.requestedAt
    if (after === undefined) return undefined
    const active = settings?.turn
    if (active) this.turn = active.id
    if (frame.kind === 'upsert' && frame.row.order >= after) {
      const { item } = frame.row
      if (item.kind === 'turn-end' && item.reason === 'cancelled') return 'stopped'
      if (sent || item.kind === 'error' || (item.kind === 'update' && item.update.sessionUpdate === 'agent_message_chunk')) {
        this.turn = frame.row.turn
      }
    }
    if (this.pending) return 'needs-user'
    if (!idle) return undefined
    if (frame.kind === 'baseline') {
      const latest = frame.page.rows.findLast(row => row.order >= after)
      this.turn = latest?.turn
    }
    const mine = [...this.rows.values()].filter(row => row.turn === this.turn && row.order >= after)
    if (mine.some(({ item }) => item.kind === 'turn-end' && item.reason === 'cancelled')) return 'stopped'
    if (mine.some(row => row.item.kind === 'error')) return 'errored'
    if (this.background.some(task => task.status === 'running')) return undefined
    return this.text().trim() ? 'finished' : undefined
  }

  /** @returns Whether a recovered idle turn was abandoned without a terminal event. */
  interrupted() {
    return this.requestedAt !== undefined && this.progress.isIdle && !this.hasEnd()
  }

  /** @returns Whether the provider recorded a terminal event for this specific turn. */
  hasEnd() {
    return [...this.rows.values()].some(row => row.turn === this.turn && row.item.kind === 'turn-end')
  }

  /** @returns Last reply and failure from this turn only. */
  text() {
    const after = this.requestedAt
    if (after === undefined) return ''
    const rows = [...this.rows.values()].filter(row => row.turn === this.turn && row.order >= after).sort((a, b) => a.order - b.order)
    const words = rows.flatMap(({ item }) => item.kind === 'update' && item.update.sessionUpdate === 'agent_message_chunk'
      && item.update.content.type === 'text' ? [item.update.content.text] : [])
    const failures = rows.flatMap(({ item }) => item.kind === 'error' ? [item.message] : [])
    const text = [...failures, words.at(-1)].filter(Boolean).join('\n')
    return text.length <= 4000 ? text : text.slice(0, 4000) + '\nRead the rest with get_agent_activity.'
  }
}

function escaped(text: string) {
  return text.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
}

function connected(rows: readonly SessionEntry[], task: Task) {
  let row = rows.find(entry => entry.ref.id === task.child.id)
  let found = false
  while (row && !row.archived) {
    if (row.ref.id === task.parent.id) found = true
    const parent: SessionRef | undefined = row.parent
    if (!parent) return found
    row = rows.find(entry => entry.ref.id === parent.id)
  }
  return false
}

/** One writer, owned by the Host alongside the directory. */
export class Notifications {
  private readonly listening = new Map<string, AbortController>()
  private readonly lifetime = new AbortController()
  private tail = Promise.resolve()
  private tasks: Task[] = []

  constructor(private readonly root: string, private readonly directory: DirectoryPort, private readonly hostId: HostId) {}

  private get path() { return join(this.root, 'oa', 'delegations.json') }

  async start() {
    try { this.tasks = z.array(taskSchema).parse(JSON.parse(await readFile(this.path, 'utf8'))) }
    catch (error) {
      if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error
    }
    if (this.tasks.length) this.observe()
  }

  private observing = false

  private observe() {
    if (this.observing) return
    this.observing = true
    this.followIndex().catch(() => {
      if (!this.lifetime.signal.aborted) process.emitWarning('Cannot follow the agent index')
    }).finally(() => { this.observing = false })
  }

  private async followIndex() {
    const rows = new Map<string, SessionEntry>()
    for await (const frame of this.directory.index.follow({ hostId: this.hostId }, this.lifetime.signal)) {
      if (frame.kind === 'baseline') {
        rows.clear()
        for (const row of frame.entries) rows.set(row.ref.id, row)
      } else if (frame.kind === 'upsert') rows.set(frame.entry.ref.id, frame.entry)
      else rows.delete(frame.key.id)
      for (const task of this.tasks) {
        if (task.parent.hostId !== this.hostId || task.child.hostId !== this.hostId) continue
        const child = rows.get(task.child.id)
        if (!child || !rows.has(task.parent.id)) continue
        if (!connected([...rows.values()], task)) await this.forget(task)
        else if (child.reachable && !this.listening.has(task.messageId)) this.watch(task)
      }
    }
  }

  close() { this.lifetime.abort() }

  waiting(id: string) { return this.tasks.some(task => task.child.id === id) }

  private edit(change: (tasks: Task[]) => Task[]) {
    const work = this.tail.then(async () => {
      const next = change(this.tasks)
      const temp = this.path + '.' + randomUUID()
      await writeFile(temp, JSON.stringify(next), { mode: 0o600, flag: 'wx' })
      await rename(temp, this.path)
      this.tasks = next
    })
    this.tail = work.catch(() => { process.emitWarning('Could not save outstanding agent tasks') })
    return work
  }

  private async forget(task: Task) {
    await this.edit(tasks => tasks.filter(item => item.messageId !== task.messageId))
    this.listening.get(task.messageId)?.abort()
  }

  async send(parent: SessionRef, child: SessionRef, text: string) {
    const operationId = brandString<OperationId>(randomUUID())
    const messageId = brandString<MessageId>(randomUUID())
    const task = { operationId, messageId, parent, child, askedAt: Date.now(), toldNeedsInput: false }
    await this.edit(tasks => [...tasks, task])
    try {
      const result = await this.directory.delegation.send(child, {
        operationId, reservedId: messageId, from: parent, prompt: [{ type: 'text', text }], whenBusy: 'queue',
      }, this.lifetime.signal)
      if (!this.listening.has(task.messageId)) this.watch(task)
      this.observe()
      return result
    } catch (error) {
      if (!this.lifetime.signal.aborted) await this.forget(task)
      throw error
    }
  }

  private async deliver(task: Task, signal: AbortSignal) {
    const delivery = task.delivery
    if (!delivery) return true
    const { child, parent, messageId } = task
    const { text, whenBusy, outcome } = delivery
    const operationId = brandString<OperationId>(`agent:${child.id}:${messageId}:${outcome}`)
    if (!this.directory.delegation.accepted(parent, operationId)) {
      const receipt = await this.directory.delegation.send(parent, {
        operationId, prompt: [{ type: 'text', text }], from: child, whenBusy,
      }, signal)
      if (receipt.status !== 'accepted') return false
    }
    if (outcome !== 'needs-user') {
      await this.forget(task)
      return false
    }
    await this.edit(tasks => tasks.map(entry => entry.messageId === messageId
      ? { ...entry, delivery: undefined, toldNeedsInput: true } : entry))
    delete task.delivery
    task.toldNeedsInput = true
    return true
  }

  private watch(task: Task) {
    const local = new AbortController()
    const signal = AbortSignal.any([local.signal, this.lifetime.signal])
    this.listening.set(task.messageId, local)
    const run = async () => {
      if (task.delivery && !await this.deliver(task, signal)) return
      const answer = new Answer(task.messageId)
      for await (const frame of this.directory.conversation.follow(task.child, undefined, signal)) {
        const observed = answer.apply(frame)
        const recovering = frame.kind === 'baseline' && answer.interrupted()
        if (!observed && !recovering) continue
        if (observed === 'needs-user' && task.toldNeedsInput) continue
        if (observed === 'stopped') return this.forget(task)
        const rows = await this.directory.index.list({ hostId: this.hostId }, signal)
        const parent = rows.find(entry => entry.ref.id === task.parent.id)
        const child = rows.find(entry => entry.ref.id === task.child.id)
        if (!child || !parent || !connected(rows, task)) return this.forget(task)
        const interrupted = recovering && child.status === 'closed' && observed !== 'errored'
        const outcome = interrupted ? 'errored' : observed
        if (!outcome) continue
        if (outcome === 'finished' && this.tasks.some(other => other.parent.id === child.ref.id)) continue
        const reason = interrupted ? 'The child process closed without a confirmed turn end.\n' : ''
        const text = outcome === 'needs-user' ? 'Waiting for user input.' : reason + answer.text()
        const tag = `<openatelier-agent-update agent="${child.ref.id}" title="${escaped(child.title)}" status="${outcome}">`
        const delivery: NonNullable<Task['delivery']> = {
          outcome, text: `${tag}\n${text.replaceAll('</openatelier-agent-update>', '&lt;/openatelier-agent-update>')}\n</openatelier-agent-update>`,
          whenBusy: parent.status === 'running' && parent.actions.includes('steer') ? 'steer' : 'queue',
        }
        await this.edit(tasks => tasks.map(entry => entry.messageId === task.messageId ? { ...entry, delivery } : entry))
        task.delivery = delivery
        if (!await this.deliver(task, signal)) return
      }
    }
    run().catch(() => {
      if (!signal.aborted) process.emitWarning('A delegated task is waiting for its connection')
    }).finally(() => {
      local.abort()
      this.listening.delete(task.messageId)
    })
  }
}
