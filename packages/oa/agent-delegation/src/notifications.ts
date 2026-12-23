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

function pair(task: Task) {
  return JSON.stringify([task.parent.id, task.child.id])
}

/** A child may process several requests from the same sender before it stops. */
class Answer {
  private readonly rows = new Map<string, Row>()
  private readonly progress = { hasBegun: false, isIdle: false }
  private turn: TurnId | undefined
  private background: readonly BackgroundTask[] = []
  private pending = false
  readonly seen = new Set<MessageId>()
  private requestedAt: number | undefined

  apply(frame: ConversationFrame, requests: readonly Task[]) {
    if (frame.kind === 'baseline') {
      this.rows.clear()
      this.pending = frame.page.pending.length > 0
      this.background = frame.page.state.tasks ?? []
    }
    if (frame.kind === 'retire') this.rows.delete(frame.id)
    if (frame.kind === 'pending') this.pending = frame.requests.length > 0
    const state = frame.kind === 'state' ? frame.state : undefined
    const settings = frame.kind === 'baseline' ? frame.page.state : state
    if (state?.tasks) this.background = state.tasks
    const changed = frame.kind === 'upsert' ? [frame.row] : []
    let sent = false
    for (const row of frame.kind === 'baseline' ? frame.page.rows : changed) {
      this.rows.set(row.id, row)
      const { item } = row
      if (item.kind === 'update' && item.update.sessionUpdate === 'user_message_chunk') {
        const { messageId } = item.update
        if (requests.some(task => task.messageId === messageId) && !this.seen.has(messageId)) {
          this.seen.add(messageId)
          this.requestedAt = row.order
          sent = true
        }
      }
      if (this.requestedAt === undefined || row.order < this.requestedAt) continue
      if (frame.kind === 'baseline' || item.kind === 'error' || item.kind === 'turn-end'
        || (item.kind === 'update' && ['agent_message_chunk', 'user_message_chunk'].includes(item.update.sessionUpdate))) {
        this.turn = row.turn
      }
    }
    if (sent) this.progress.isIdle = false
    if (settings?.turn) this.turn = settings.turn.id
    trackTurn(this.progress, frame, sent)
  }

  /** A result sent back to an idle child starts another turn, possibly after delivery returns. */
  expectTurn() {
    if (this.progress.isIdle) {
      this.progress.isIdle = false
      this.progress.hasBegun = false
    }
  }

  outcome(): Outcome | 'empty' | undefined {
    const after = this.requestedAt
    if (after === undefined) return undefined
    const mine = [...this.rows.values()].filter(row => row.turn === this.turn && row.order >= after)
    if (mine.some(({ item }) => item.kind === 'turn-end' && item.reason === 'cancelled')) return 'stopped'
    if (this.pending) return 'needs-user'
    if (!this.progress.isIdle) return undefined
    if (mine.some(row => row.item.kind === 'error')) return 'errored'
    if (this.background.some(task => task.status === 'running')) return undefined
    return this.text().trim() ? 'finished' : 'empty'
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
  private readonly listening = new Map<string, {
    child: SessionRef
    answer: Answer
    stop: () => void
    recheck: () => void
  }>()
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
        else if (child.reachable) this.watch(task)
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

  private group(task: Task) {
    return this.tasks.filter(other => other.parent.id === task.parent.id && other.child.id === task.child.id)
  }

  private async forget(task: Task, settled: readonly Task[] = [task]) {
    const ids = new Set(settled.map(entry => entry.messageId))
    await this.edit(tasks => tasks.filter(item => !ids.has(item.messageId)))
    if (!this.group(task).length) this.listening.get(pair(task))?.stop()
    for (const watch of this.listening.values()) {
      if (watch.child.id === task.parent.id) watch.recheck()
    }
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
      this.watch(task)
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
      for (const watch of this.listening.values()) {
        if (watch.child.id === parent.id) watch.answer.expectTurn()
      }
      const receipt = await this.directory.delegation.send(parent, {
        operationId, prompt: [{ type: 'text', text }], from: child, whenBusy,
      }, signal)
      if (receipt.status !== 'accepted') return false
    }
    if (outcome !== 'needs-user') {
      await this.forget(task)
      return true
    }
    await this.edit(tasks => tasks.map(entry => entry.messageId === messageId
      ? { ...entry, delivery: undefined, toldNeedsInput: true } : entry))
    return true
  }

  private watch(task: Task) {
    const key = pair(task)
    if (this.listening.has(key) || !this.group(task).length) return
    const local = new AbortController()
    const signal = AbortSignal.any([local.signal, this.lifetime.signal])
    const answer = new Answer()
    type Delay = { outcome: 'finished' | 'empty'; timer: ReturnType<typeof setTimeout> }
    let delay: Delay | undefined
    const stop = () => { local.abort() }
    signal.addEventListener('abort', () => {
      clearTimeout(delay?.timer)
      this.listening.delete(key)
    }, { once: true })

    const check = async (frame?: ConversationFrame, expired?: Delay) => {
      if (signal.aborted || (expired && expired !== delay)) return
      const group = this.group(task)
      if (frame) answer.apply(frame, group)
      const seen = group.filter(entry => answer.seen.has(entry.messageId))
      const last = seen.at(-1)
      if (!last) return
      const observed = answer.outcome()
      const waiting = this.tasks.some(other => other.parent.id === task.child.id)
      if (observed !== delay?.outcome || waiting) {
        clearTimeout(delay?.timer)
        delay = undefined
      }
      if (observed === 'stopped') return this.forget(task, seen)
      if (observed === 'needs-user' && seen.some(entry => entry.toldNeedsInput)) return
      const recovering = frame?.kind === 'baseline' && answer.interrupted()
      if (!observed && !recovering) return
      const rows = await this.directory.index.list({ hostId: this.hostId }, signal)
      const parent = rows.find(entry => entry.ref.id === task.parent.id)
      const child = rows.find(entry => entry.ref.id === task.child.id)
      if (!child || !parent || !connected(rows, task)) return this.forget(task, group)
      const interrupted = recovering && child.status === 'closed' && observed !== 'errored'
      let outcome = interrupted ? 'errored' : observed
      signal.throwIfAborted()
      if (!outcome) return
      if (outcome === 'empty' || outcome === 'finished') {
        if (this.tasks.some(other => other.parent.id === task.child.id) || outcome !== answer.outcome()) return
        if (!delay) {
          const ms = outcome === 'empty' ? 30_000 : 3_000
          const timer = setTimeout(() => { void schedule(undefined, pending) }, ms)
          const pending: Delay = { outcome, timer }
          delay = pending
        }
        if (expired !== delay) return
        delay = undefined
        outcome = 'finished'
      }
      const reason = interrupted ? 'The child process closed without a confirmed turn end.\n' : ''
      let text = reason + answer.text()
      if (outcome === 'needs-user') text = 'Waiting for user input.'
      if (outcome === 'finished' && !text.trim()) text = 'The child produced no text reply this turn.'
      const tag = `<openatelier-agent-update agent="${child.ref.id}" title="${escaped(child.title)}" status="${outcome}">`
      const delivery: NonNullable<Task['delivery']> = {
        outcome, text: `${tag}\n${text.replaceAll('</openatelier-agent-update>', '&lt;/openatelier-agent-update>')}\n</openatelier-agent-update>`,
        whenBusy: parent.status === 'running' && parent.actions.includes('steer') ? 'steer' : 'queue',
      }
      // Save one retryable notification and retire the other seen requests in the same write.
      const outgoing = { ...last, delivery }
      await this.edit(tasks => tasks.filter(entry => outcome === 'needs-user' || entry === last || !seen.includes(entry))
        .map(entry => entry === last ? outgoing : entry))
      if (this.tasks.includes(outgoing) && !await this.deliver(outgoing, signal)) stop()
    }
    const fail = () => {
      if (!signal.aborted) process.emitWarning('A delegated task is waiting for its connection')
      stop()
    }
    let serial = Promise.resolve()
    const schedule = (frame?: ConversationFrame, expired?: Delay) => {
      serial = serial.then(() => check(frame, expired)).catch(fail)
      return serial
    }
    this.listening.set(key, { child: task.child, answer, stop, recheck: () => { void schedule() } })
    const run = async () => {
      for (const entry of this.group(task)) {
        if (entry.delivery && !await this.deliver(entry, signal)) return
      }
      if (signal.aborted) return
      for await (const frame of this.directory.conversation.follow(task.child, undefined, signal)) {
        await schedule(frame)
      }
    }
    run().catch(fail).finally(stop)
  }
}
