/**
 * Test-only agent of the directory, loaded as a Host plugin by the window suites. It makes one conversation, and
 * one that goes on from it, and answers each message with the script its first word names.
 */
import { randomUUID } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'

export const name = 'fixtureScriptedAgent'
export const inject = ['oaProviderRegistry', 'oaHostSource', 'oaStandInPaseo']

const key = 'fixture'
const instance = 'fixture'
const agentId = 'claude-code'
/** Which provider and installation the conversations belong to. */
export const identity = { provider: key, instance }

/** An image of one red pixel. */
const pixel = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg=='

const uploads = mkdtempSync(join(tmpdir(), 'scripted-agent-'))
let uploaded = 0

/** A message as the history keeps it: its images are files the reader gets a link to. */
export function kept(prompt) {
  return prompt.map((block) => {
    if (block.type !== 'image') return block
    uploaded += 1
    const name = `image-${String(uploaded)}.png`
    writeFileSync(join(uploads, name), Buffer.from(block.data, 'base64'))
    return { type: 'resource_link', uri: pathToFileURL(join(uploads, name)).href, name, mimeType: block.mimeType }
  })
}

/** One value pushed to every open reader. */
export class Feed {
  readers = new Set()

  push(value) { for (const reader of this.readers) reader(value) }

  async* read(signal, first) {
    const queue = [...first]
    let wake = () => {}
    const reader = (value) => { queue.push(value); wake() }
    this.readers.add(reader)
    signal.addEventListener('abort', () => { wake() })
    try {
      while (!signal.aborted) {
        yield* queue.splice(0)
        if (queue.length === 0) await new Promise((resolve) => { wake = resolve })
      }
    } finally { this.readers.delete(reader) }
  }
}

/** Switches of the agent's own, one of each type. */
function switchesOf({ isQuick = false, tone = 'plain' }) {
  return [
    { id: 'fast_mode', name: 'Quick answers', description: 'Costs more', category: 'speed', type: 'boolean', currentValue: isQuick },
    { id: 'tone', name: 'Tone', description: '', type: 'select', currentValue: tone, options: ['plain', 'warm'].map(value => ({ value, name: value, description: '' })) },
  ]
}

/** Planning first, as every agent of the directory offers it. */
export function planningOf({ isPlanning = false }) {
  return { id: 'plan_mode', name: 'Raw plan', description: '', category: 'planning', type: 'boolean', currentValue: isPlanning }
}

/** One conversation of the agent. */
export class Conversation {
  rows = []
  pending = []
  status = 'idle'
  turn = 0
  cursor = 0
  frames = new Feed()
  sessions = new Feed()
  answers = new Map()
  announced = false
  /** The conversation whose agent made this one, by its id at the agent. */
  nativeParent = undefined
  archived = false
  archivedAt = undefined
  unread = false
  strengthId = 'low'
  /** Subagents and commands beside the turn. */
  tasks = []
  title = ''
  /** When it was last sent a message, or was made. */
  lastPromptAt = Date.now()
  /** Its id at the agent. The second conversation is the one that goes on from the first or from the terminal. */
  native = { ...identity, id: 'one' }
  directories = []
  /** Messages that wait for the turn to end, and whether a stop holds them back. */
  queue = []
  isHeld = false
  /** Whether it can go back and be gone on from. */
  isReversible = false
  used = 24_000
  /** Whether the agent has a second connection. */
  isConnected = false

  /** @param store - file the conversation is kept in across a Host restart, or undefined. */
  constructor(store) {
    this.store = store
    if (store !== undefined && existsSync(store)) Object.assign(this, JSON.parse(readFileSync(store, 'utf8')))
    if (this.status === 'running') void this.waitForStop(`t${String(this.turn)}`).then(() => this.finish())
  }

  save() {
    if (this.store === undefined) return
    const { rows, turn, announced, title, id, cwd, modelId, modeId, startedAt, status } = this
    writeFileSync(this.store, JSON.stringify({ rows, turn, announced, title, id, cwd, modelId, modeId, startedAt, status }))
  }

  /** The rows a reader opens with: all of them, or the last turn alone for an agent that hands out its history in pages. */
  window(isPaged) {
    const from = isPaged ? this.rows.findIndex(row => row.turn === this.rows.at(-1)?.turn) : 0
    return { rows: this.rows.slice(Math.max(0, from)), hasEarlier: from > 0 }
  }

  entry() {
    return {
      native: this.native, claimedId: this.id, agentId, title: this.title, cwd: this.cwd, supplierId: this.supplierId ?? 'claude', modelId: this.modelId, modeId: this.modeId, updatedAt: Date.now(), lastPromptAt: this.lastPromptAt, archived: this.archived, unread: this.unread,
      ...this.nativeParent === undefined ? {} : { nativeParent: this.nativeParent }, ...this.archivedAt === undefined ? {} : { archivedAt: this.archivedAt },
      reachable: true, status: this.status, recovery: 'ready', actions: ['send', 'follow', 'respond', 'cancel', 'rename', this.archived ? 'unarchive' : 'archive', 'earlier', 'reconcile', 'configure', 'queue', 'follow-task', 'stop-task', 'archive-task',
        ...this.status === 'idle' ? [] : ['steer', 'interrupt'], ...this.isReversible && this.status === 'idle' ? ['rewind-conversation', 'rewind-files', 'add-directory'] : [], ...this.isReversible ? ['fork'] : [], ...this.unread ? ['mark-read'] : []],
    }
  }

  /** What holds beside the rows: the settings in use, and the commands. */
  state() {
    const strengths = this.modelId === 'large' ? ['low', 'high'] : []
    const select = (id, currentValue, values) =>
      ({ id, name: id, description: '', category: id, type: 'select', currentValue, options: values.map(value => ({ value, name: value, description: '' })) })
    return {
      ...this.brought,
      ...this.workspaceDiff ? { workspaceDiff: this.workspaceDiff } : {},
      ...this.isKeyLost ? { mcpServers: [{ id: 'tickets', name: 'tickets', problem: 'secret-missing' }] } : {},
      ...this.tasks.length === 0 ? {} : { tasks: this.tasks }, goal: this.goal ?? null,
      ...this.directories.length === 0 ? {} : { directories: this.directories },
      ...this.waitsNow(), ...this.queueNow(), turn: this.running(), commands, usage: { used: this.used, size: 200_000, cost: { amount: 1.84, currency: 'USD' } },
      config: [
        select('mode', this.modeId ?? 'default', ['default', 'acceptEdits', 'bypassPermissions']), ...this.isConnected ? [select('supplier', this.supplierId ?? 'claude', ['claude', 'relay'])] : [],
        select('model', this.modelId ?? 'large', this.supplierId === 'relay' ? ['far'] : ['large', 'small']),
        ...strengths.length === 0 ? [] : [select('thought_level', this.strengthId, strengths)],
        ...this.isTunable ? switchesOf(this) : [], planningOf(this),
      ],
    }
  }

  configure({ configId, value }) {
    if (configId === 'mode') {
      // The turn that runs goes on in the mode it began in.
      const order = ['default', 'acceptEdits', 'bypassPermissions']
      const [inMode, turn] = [this.waits?.inMode ?? this.modeId ?? 'default', this.running()]
      this.waits = turn === null || inMode === value ? undefined : { inMode, turn: turn.id, isStricter: order.indexOf(value) < order.indexOf(inMode) }
      this.modeId = value
    }
    if (configId === 'supplier') Object.assign(this, { supplierId: value, modelId: value === 'relay' ? 'far' : 'large' })
    if (configId === 'model') this.modelId = value
    if (configId === 'thought_level') this.strengthId = value
    if (configId === 'fast_mode') this.isQuick = value
    if (configId === 'tone') this.tone = value
    if (configId === 'plan_mode') this.isPlanning = value
    this.setStatus(this.status)
    const { config, modeWaits } = this.state()
    this.emit({ kind: 'state', state: { config, modeWaits } })
    return config
  }

  /** Goes back to just before a message; the files are only said to have changed. */
  rewind({ to, scope }) {
    if (scope === 'files') return
    const at = this.rows.findIndex(row => row.item.update?.messageId === to)
    // As Claude has it: messages kept from before an earlier return cannot be returned to.
    if (at < (this.keptRows ?? 0)) throw Object.assign(new Error('That message was kept from before'), { code: 'unsupported' })
    this.keptRows = at
    const gone = this.rows.splice(at)
    for (const { id } of gone) this.emit({ kind: 'retire', id })
  }

  setTasks(tasks) {
    this.tasks = tasks
    this.emit({ kind: 'state', state: { tasks } })
  }

  /** What a subagent says, as a conversation of its own. */
  async* followTask(taskId, signal) {
    const turn = { id: taskId }
    const row = (id, order, update) => ({ id, turn: taskId, order, startedAt: Date.now(), item: { kind: 'update', update } })
    const text = value => ({ type: 'text', text: value })
    const isRunning = () => this.tasks.find(({ id }) => id === taskId)?.status === 'running'
    yield { cursor: '1', kind: 'baseline', page: { state: { turn: isRunning() ? turn : null }, pending: [], hasEarlier: false, rows: [
      row('asked', 0, { sessionUpdate: 'user_message_chunk', messageId: 'asked', content: text('Find the notes') }),
      row('found', 1, { sessionUpdate: 'agent_message_chunk', messageId: 'found', content: text('There are two notes.') }),
    ] } }
    while (!signal.aborted && isRunning()) await delay(50)
    if (!signal.aborted) yield { cursor: '2', kind: 'state', state: { turn: null } }
    await new Promise((resolve) => { signal.addEventListener('abort', resolve, { once: true }) })
  }

  /** Do what a `/goal` command says. */
  takeGoal(input) {
    const now = Date.now()
    const { goal } = this
    const used = (goal?.usedMs ?? 0) + now - (goal?.since ?? now)
    if (input === 'clear') this.goal = undefined
    else if (input === 'pause') this.goal = { command: 'goal', text: goal.text, phase: 'paused', usedMs: used, canPause: true }
    else this.goal = { command: 'goal', text: input === 'resume' ? goal.text : input, phase: 'active', usedMs: used, since: now, canPause: true }
    this.emit({ kind: 'state', state: { goal: this.goal ?? null } })
  }

  /** Put a message in the conversation; `steered` joins the turn that runs. */
  take({ messageId, prompt }, steered) {
    this.lastPromptAt = Date.now()
    if (!steered) this.turn += 1
    const typed = prompt.find(block => block.type === 'text') ?? { type: 'text', text: '' }
    const attachments = prompt.filter(block => block !== typed)
    this.put(`${messageId}-user`, {
      kind: 'update', update: { sessionUpdate: 'user_message_chunk', messageId, content: typed, attachments, ...steered ? { steered: true } : {} },
    })
    if (steered) void this.write(`${messageId}-answer`, 'agent_message_chunk', `Taken along: ${typed.text}.`)
    else void this.run(typed.text, attachments)
  }

  queueNow() { return { queue: this.queue, queueHeld: this.isHeld && this.queue.length > 0 } }

  changeQueue(queue, isHeld = this.isHeld) {
    Object.assign(this, { queue, isHeld })
    this.emit({ kind: 'state', state: this.queueNow() })
  }

  /** A message as the released daemon takes it: into the turn, in place of it, or after it. */
  receive(message, whenBusy) {
    if (this.status === 'idle') {
      this.changeQueue(this.queue, false)
      this.take(message, false)
      return false
    }
    if (whenBusy === 'queue') {
      this.changeQueue([...this.queue, { ...message, queuedAt: Date.now() }])
      return true
    }
    if (whenBusy === 'interrupt') this.replaceTurn([message])
    else this.take(message, true)
    return false
  }

  /** End the turn that runs and take messages in its place, the queue staying as it is. */
  replaceTurn(messages) {
    this.next = messages
    for (const { requestId } of this.pending) this.answer(requestId, { optionId: 'no' })
    this.stop?.()
  }

  withdraw(messageId) {
    const message = this.queue.find(waiting => waiting.messageId === messageId)
    if (message === undefined) throw Object.assign(new Error('It does not wait'), { code: 'stale' })
    this.changeQueue(this.queue.filter(waiting => waiting !== message))
    return message
  }

  /** Send a waiting message now, and the ones ahead of it first. */
  promote(messageId, how) {
    const at = this.queue.findIndex(waiting => waiting.messageId === messageId)
    if (at === -1) throw Object.assign(new Error('It does not wait'), { code: 'stale' })
    const going = this.queue.slice(0, at + 1)
    this.changeQueue(this.queue.slice(at + 1), false)
    if (this.status === 'idle') {
      this.next = going.slice(1)
      this.take(going[0], false)
    } else if (how === 'interrupt') this.replaceTurn(going)
    else for (const message of going) this.take(message, true)
    return going.map(message => message.messageId)
  }

  /** What follows a turn that ended: what was to take its place, then what waited, one turn after the other. */
  takeNext() {
    const [first, ...others] = this.next ?? []
    this.next = others
    if (first !== undefined) this.take(first, false)
    else if (!this.isHeld && this.queue.length > 0) {
      const [waiting, ...left] = this.queue
      this.changeQueue(left)
      this.take(waiting, false)
    }
  }

  rename(title) {
    this.title = title
    this.setStatus(this.status)
  }

  mutate({ kind }) {
    if (kind === 'mark-read') this.unread = false
    if (kind === 'detach') this.nativeParent = undefined
    if (kind === 'archive' || kind === 'unarchive') this.archived = kind === 'archive'
    if (kind === 'archive' || kind === 'unarchive') this.archivedAt = this.archived ? Date.now() : undefined
    this.setStatus(this.status)
  }

  setStatus(status) {
    this.status = status
    this.sessions.push({ kind: 'upsert', entry: this.entry() })
  }

  emit(frame) {
    this.cursor += 1
    this.frames.push({ cursor: String(this.cursor), ...frame })
  }

  put(id, item) {
    const known = this.rows.findIndex(row => row.id === id)
    const order = known === -1 ? this.rows.length : known
    const now = Date.now()
    const timing = item.kind === 'turn-end' || item.kind === 'error' ? { startedAt: this.startedAt, endedAt: now } : { startedAt: now }
    const row = { id, turn: `turn-${String(this.turn)}`, order, nativeMessageId: id, ...timing, item }
    if (known === -1) this.rows.push(row)
    else this.rows[known] = { ...row, startedAt: this.rows[known].startedAt }
    this.emit({ kind: 'upsert', row: this.rows[order] })
  }

  async write(id, sessionUpdate, text) {
    const messageId = id
    for (let end = 6; end < text.length + 6; end += 6) {
      this.put(id, { kind: 'update', update: { sessionUpdate, messageId, content: { type: 'text', text: text.slice(0, end) } } })
      await delay(15)
    }
  }

  ask(request) {
    this.pending = [...this.pending, request]
    this.setStatus('needs-input')
    this.emit({ kind: 'pending', requests: this.pending })
    return new Promise((resolve) => { this.answers.set(request.requestId, resolve) })
  }

  /** The turn is stopped while it waits for the user: what it asked is withdrawn and stays without an answer. */
  withdrawRequests() {
    if (this.pending.length === 0) return
    this.pending = []
    this.emit({ kind: 'pending', requests: [] })
    this.leave()
  }

  /** What a turn answers with, once it does; nothing when it is stopped while it waits for the user, which ends it. */
  async untilLeft(id, answering) {
    const left = new Promise((resolve) => { this.leave = () => { resolve(undefined) } })
    const ended = await Promise.race([Promise.resolve(answering).then(answer => ({ answer })), left])
    if (ended === undefined) this.put(`${id}-end`, { kind: 'turn-end', reason: 'cancelled' })
    return ended
  }

  answer(requestId, answer) {
    this.pending = this.pending.filter(request => request.requestId !== requestId)
    this.emit({ kind: 'pending', requests: this.pending })
    this.setStatus(this.pending.length === 0 ? 'running' : 'needs-input')
    this.answers.get(requestId)?.(answer)
  }

  /** What is told of a turn that goes on in the mode before, null once it is over. */
  waitsNow() {
    if (this.running()?.id !== this.waits?.turn) this.waits = undefined
    return { modeWaits: this.waits === undefined ? null : { turn: this.waits.turn, isStricter: this.waits.isStricter } }
  }

  running() { return this.status === 'idle' ? null : { id: `turn-${String(this.turn)}`, startedAt: this.startedAt } }

  /** Settle a tool row that was shown as pending. */
  settle(id, call, outcome) { this.put(id, { kind: 'update', update: { ...call, ...outcome } }) }

  scripts = {
    write: async (id) => {
      await this.write(`${id}-thought`, 'agent_thought_chunk', 'The note has to be written before it can be read.')
      await this.write(`${id}-before`, 'agent_message_chunk', 'I will write the note first.')
      const detail = { kind: 'exec', command: 'echo canvas > note.txt && cat note.txt', cwd: this.cwd }
      const call = { sessionUpdate: 'tool_call', toolCallId: `${id}-call`, name: 'Bash', kind: 'execute', detail }
      this.put(`${id}-tool`, { kind: 'update', update: { ...call, status: 'pending' } })
      const { optionId } = await this.ask({
        kind: 'permission', requestId: `${id}-request`, toolCallId: call.toolCallId, detail,
        options: [{ optionId: 'yes', name: 'Yes', kind: 'allow_once' }, { optionId: 'no', name: 'No', kind: 'reject_once' }],
      })
      const isAllowed = optionId === 'yes'
      const refusal = 'I left the note unwritten.'
      this.settle(`${id}-tool`, call, isAllowed
        ? { status: 'completed', output: { text: 'canvas', truncated: false, exitCode: 0, links: [] } }
        : { status: 'failed', outcome: 'denied', error: 'The user refused' })
      await this.write(`${id}-after`, 'agent_message_chunk', isAllowed ? 'The note is written: **canvas**.' : refusal)
    },
    // The CLI remarks something between two parts of the answer.
    remark: async (id) => {
      await this.write(`${id}-before`, 'agent_message_chunk', 'I looked at the cache.')
      this.put(`${id}-notice`, { kind: 'update', update: { sessionUpdate: 'notice', severity: 'warning', title: 'The usage limit is close' } })
      await this.write(`${id}-after`, 'agent_message_chunk', 'It expires too early.')
    },
    // One row of every way a tool can end, and the rows between them that are not tools.
    links: async (id) => {
      const folder = mkdtempSync(join(this.cwd, 'linked-'))
      writeFileSync(join(folder, 'main.ts'), Array.from({ length: 180 }, (_, i) => 'line' + String(i + 1)).join('\n'))
      const file = join(folder, 'main.ts')
      await this.write(`${id}-after`, 'agent_message_chunk', `[source](<${file}:160>) [folder](<${folder}>) [local](http://localhost:5173/)`)
    },
    tools: async (id) => {
      const output = (text, more = {}) => ({ text, truncated: false, links: [], ...more })
      const call = (name, kind, detail, outcome) => {
        this.calls = (this.calls ?? 0) + 1
        const toolCallId = `${id}-call-${String(this.calls)}`
        this.settle(toolCallId, { sessionUpdate: 'tool_call', toolCallId, name, kind, detail }, outcome)
      }
      const exec = command => ({ kind: 'exec', command, cwd: this.cwd })
      call('Bash', 'execute', exec('seq 9000'), { status: 'completed', output: output(Array.from({ length: 9000 }, (_, index) => String(index + 1)).join('\n'), { exitCode: 0 }) })
      call('Bash', 'execute', exec('make check'), { status: 'failed', output: output('two checks failed', { exitCode: 2 }), error: 'Exit code 2' })
      call('Read', 'read', { kind: 'read', path: `${this.cwd}/note.txt` }, { status: 'completed', output: output('canvas\ncard') })
      call('Grep', 'search', { kind: 'search', where: 'contents', query: 'canvas', path: '/elsewhere' }, { status: 'completed', output: output('note.txt:1:canvas') })
      call('Glob', 'search', { kind: 'search', where: 'files', query: '*.txt' }, { status: 'completed', output: output('note.txt') })
      call('WebFetch', 'fetch', { kind: 'fetch', url: 'https://example.com', prompt: 'Say what it is' }, { status: 'completed', output: output('An example page') })
      call('lookup', 'other', { kind: 'call', tool: 'lookup', server: 'notes', input: '{"id":7}' }, { status: 'completed', output: output('Seventh note') })
      call('Read', 'read', { kind: 'read', path: '/missing.txt' }, { status: 'failed', error: 'File does not exist' })
      call('Bash', 'execute', exec('rm -r notes'), { status: 'failed', outcome: 'denied' })
      call('Bash', 'execute', exec('sleep 60'), { status: 'failed', outcome: 'cancelled' })
      this.put(`${id}-notice`, { kind: 'update', update: { sessionUpdate: 'notice', severity: 'warning', title: 'The usage limit is close' } })
      await this.write(`${id}-after`, 'agent_message_chunk', 'Every tool was tried.')
    },
    // A command that answers without the model.
    '/context': async (id) => {
      this.put(`${id}-command`, { kind: 'update', update: { sessionUpdate: 'command_run', name: 'context', input: '', status: 'completed', output: '12% of the context is used' } })
      await delay(20)
    },
    // A command whose directory the agent cannot tell, longer than the card.
    move: async (id) => {
      const lines = Array.from({ length: 30 }, (_, index) => `printf '%s\\n' 'line ${String(index + 1)}' >> moved.txt`)
      const detail = { kind: 'exec', command: lines.join('\n') }
      const call = { sessionUpdate: 'tool_call', toolCallId: `${id}-call`, name: 'Bash', kind: 'execute', detail }
      this.put(`${id}-tool`, { kind: 'update', update: { ...call, status: 'pending' } })
      await this.ask({
        kind: 'permission', requestId: `${id}-request`, toolCallId: call.toolCallId, detail, directoryUnknown: true,
        options: [{ optionId: 'yes', name: 'Yes', kind: 'allow_once' }, { optionId: 'no', name: 'No', kind: 'reject_once' }],
      })
      this.settle(`${id}-tool`, call, { status: 'completed', output: { text: '', truncated: false, exitCode: 0, links: [] } })
      await this.write(`${id}-after`, 'agent_message_chunk', 'The lines are written.')
    },
    // Three commands asked about at once.
    several: async (id) => {
      const decisions = await Promise.all(['first', 'second', 'third'].map(name => this.ask({
        kind: 'permission', requestId: `${id}-${name}`, toolCallId: `${id}-${name}-call`, detail: { kind: 'exec', command: `run ${name}`, cwd: this.cwd },
        options: [{ optionId: 'yes', name: 'Yes', kind: 'allow_once' }, { optionId: 'no', name: 'No', kind: 'reject_once' }],
      })))
      await this.write(`${id}-after`, 'agent_message_chunk', `Decided: ${decisions.map(({ optionId }) => optionId).join(', ')}.`)
    },
    key: async (id) => {
      const answer = await this.ask({
        kind: 'question', requestId: `${id}-request`,
        questions: [{ id: 'key', header: 'linear', text: 'The key for Linear', multiple: false, allowText: true, secret: true, choices: [] }],
      })
      await this.write(`${id}-after`, 'agent_message_chunk', `The key has ${String(answer.answers[0].text.length)} characters.`)
    },
    // Two questions without choices, the second right after the first was answered.
    forms: async (id) => {
      const ask = async (name, text) => {
        const answer = await this.ask({
          kind: 'question', requestId: `${id}-${name}`,
          questions: [{ id: name, header: name, text, multiple: false, allowText: true, secret: false, choices: [] }],
        })
        return answer.answers[0].text
      }
      const [title, reason] = [await ask('title', 'What is it called?'), await ask('reason', 'What is it for?')]
      await this.write(`${id}-after`, 'agent_message_chunk', `Noted: ${title}, ${reason}.`)
    },
    question: async (id) => {
      const call = { sessionUpdate: 'tool_call', toolCallId: `${id}-call`, name: 'AskUserQuestion', kind: 'other' }
      const asked = answers => ({ kind: 'question', questions: [{ text: 'Pick a color', answers }] })
      this.put(`${id}-tool`, { kind: 'update', update: { ...call, detail: asked([]), status: 'in_progress' } })
      const answer = await this.ask({
        kind: 'question', requestId: `${id}-request`, toolCallId: call.toolCallId,
        questions: [{
          id: 'color', header: 'Color', text: 'Pick a color', multiple: false, allowText: true, secret: false,
          choices: [{ id: 'b', label: 'Blue', description: '' }, { id: 'g', label: 'Green', description: 'Like grass' }],
        }],
      })
      const isLeft = answer.kind === 'dismiss'
      const ending = isLeft ? { status: 'failed', outcome: 'denied', error: 'left open' } : { status: 'completed' }
      this.put(`${id}-tool`, { kind: 'update', update: { ...call, detail: asked(isLeft ? [] : ['Green']), ...ending } })
      const text = isLeft ? 'You left it open.' : `You picked ${answer.answers[0].choiceIds.join()}.`
      await this.write(`${id}-after`, 'agent_message_chunk', text)
    },
    overwrite: async (id) => {
      const lines = Array.from({ length: 60 }, (_, index) => `line ${String(index + 1)} of the new note`)
      const detail = { kind: 'files', changes: [{ path: `${this.cwd}/deep/note.txt`, before: null, after: lines.join('\n') }] }
      const call = { sessionUpdate: 'tool_call', toolCallId: `${id}-call`, name: 'Write', kind: 'edit', detail }
      this.put(`${id}-tool`, { kind: 'update', update: { ...call, status: 'pending' } })
      await this.ask({
        kind: 'permission', requestId: `${id}-request`, toolCallId: call.toolCallId, detail,
        options: [{ optionId: 'yes', name: 'Yes', kind: 'allow_once' }, { optionId: 'no', name: 'No', kind: 'reject_once' }],
      })
      this.settle(`${id}-tool`, call, { status: 'completed' })
      await this.write(`${id}-after`, 'agent_message_chunk', 'The note is replaced.')
    },
    compact: async (id, _attachments, text) => {
      const row = more => ({ kind: 'update', update: { sessionUpdate: 'compaction_update', compactionId: id, trigger: 'manual', ...more } })
      this.put(`${id}-compact`, row({ status: 'in_progress' }))
      await delay(text === '/compact' ? 2300 : 400)
      this.put(`${id}-compact`, row({ status: 'completed', tokensBefore: 120_000, tokensAfter: 18_000, summary: 'The note says card.' }))
      await delay(20)
    },
    // Requests the card has to warn of: a command with several things out of the ordinary, then a call without its arguments,
    // and a command that is not the one shown.
    warn: async (id) => {
      const options = [{ optionId: 'yes', name: 'Yes', kind: 'allow_once' }, { optionId: 'no', name: 'No', kind: 'reject_once' }]
      const ask = (name, detail, warnings) => this.ask({
        kind: 'permission', requestId: `${id}-${name}`, toolCallId: `${id}-${name}`, detail, options, ...warnings,
      })
      const command = Array.from({ length: 12 }, (_, index) => `npm run step-${String(index + 1)}`).join('\n')
      await ask('command', { kind: 'exec', command, cwd: this.cwd }, {
        reason: 'The tests need the network', outsideSandbox: true, runsInBackground: true,
        unshown: [{ kind: 'setting', name: 'wantsUnfiltered', value: '"yes"' }],
      })
      await ask('call', { kind: 'call', server: 'docs', tool: 'find', input: '' }, { unshown: [{ kind: 'input' }] })
      await ask('other', { kind: 'exec', command: 'ls \u05D0\u05D1', cwd: `${this.cwd}/\u05D0\u05D1` }, {
        refusalOnly: 'command-differs', actualCommand: '/tmp/bash -c \u05D0\u05D1', options: options.slice(1),
      })
      await this.write(`${id}-after`, 'agent_message_chunk', 'All were decided.')
    },
    mcp: async (id, _attachments, text) => {
      const form = text === 'mcp form'
      const { optionId } = await this.ask({
        kind: 'permission', requestId: `${id}-request`, toolCallId: `${id}-call`,
        detail: form ? { kind: 'other', description: 'Confirm lookup' } : { kind: 'call', server: 'docs', tool: 'find', input: '' },
        unshown: form ? [{ kind: 'form', server: 'docs' }] : [{ kind: 'input' }],
        options: [
          { optionId: 'deny', name: 'Deny', kind: 'reject_once' },
          ...form ? [] : [
            { optionId: 'mcp_persist_session', name: 'Allow for this session', kind: 'allow_always', scope: 'session' },
            { optionId: 'mcp_persist_always', name: 'Always allow', kind: 'allow_always', scope: 'user' },
          ],
          { optionId: 'allow_once', name: 'Allow once', kind: 'allow_once' },
        ],
      })
      await this.write(`${id}-after`, 'agent_message_chunk', `Decided: ${optionId}.`)
    },
    // An ordinary command with no persistent permission.
    lasting: async (id) => {
      const detail = { kind: 'exec', command: 'npm test', cwd: this.cwd }
      const { optionId } = await this.ask({
        kind: 'permission', requestId: `${id}-request`, toolCallId: `${id}-call`, detail,
        options: [
          { optionId: 'reject', name: 'Reject', kind: 'reject_once' },
          { optionId: 'accept', name: 'Accept', kind: 'allow_once' },
        ],
      })
      await this.write(`${id}-after`, 'agent_message_chunk', `Decided: ${optionId}.`)
    },
    // With an address after the word, the plan shows an image from there.
    plan: async (id, _attachments, text) => {
      const image = text.includes(' http') ? `![progress](${text.split(' ')[1]})\n\n` : ''
      const steps = Array.from({ length: 12 }, (_, index) => `${String(index + 1)}. Step ${String(index + 1)} of the plan`)
      const { optionId } = await this.ask({
        kind: 'permission', requestId: `${id}-request`, toolCallId: `${id}-call`, detail: { kind: 'plan', markdown: `## Change the note\n\n${image}${steps.join('\n')}` },
        options: [
          { optionId: 'reject', name: 'Reject', kind: 'reject_once' },
          { optionId: 'implement', name: 'Implement', kind: 'allow_once' },
          { optionId: 'implement_resume', name: 'Implement with Auto', kind: 'allow_once' },
        ],
      })
      await this.write(`${id}-after`, 'agent_message_chunk', `Plan decision: ${optionId}.`)
    },
    reportMode: async (id) => {
      await this.write(`${id}-after`, 'agent_message_chunk', `Mode received: ${this.modeId}`)
    },
    edit: async (id) => {
      const call = {
        sessionUpdate: 'tool_call', toolCallId: `${id}-call`, name: 'Edit', kind: 'edit',
        detail: { kind: 'files', changes: [{ path: `${this.cwd}/note.txt`, before: 'canvas', after: 'card' }] },
      }
      this.settle(`${id}-tool`, call, { status: 'completed' })
      const entries = [{ content: 'Read the note', priority: 'medium', status: 'completed' }, { content: 'Change it', priority: 'medium', status: 'in_progress' }]
      this.put(`${id}-plan`, { kind: 'update', update: { sessionUpdate: 'plan', entries } })
      await this.write(`${id}-after`, 'agent_message_chunk', 'The note now says card.')
      this.put(`${id}-end`, { kind: 'turn-end', reason: 'end_turn', usage: { model: 'opus-5.6', input: '12.4K', output: '8.3K', cacheHit: '93%' } })
    },
    // Several files changed by several calls, one of them twice.
    rework: async (id) => {
      const lines = (count, sign) => Array.from({ length: count }, (_, index) => `${sign}line ${String(index + 1)}`).join('\n')
      const changes = [
        ...['filter.ts', 'keys.ts', 'model.ts', 'view.tsx', 'index.ts'].map((name, index) => (
          { path: `${this.cwd}/src/${name}`, diff: `@@ -${String(index + 4)},1 +${String(index + 4)},${String(index + 2)} @@\n-old line\n${lines(index + 2, '+')}` }
        )),
        { path: `${this.cwd}/src/filter.ts`, before: 'const isShown = true', after: 'const isShown = matches(name)' },
        { path: `${this.cwd}/README.md`, before: null, after: '# Search\n\nPress the key.\n' },
      ]
      for (const [index, change] of changes.entries()) {
        this.settle(`${id}-tool-${String(index)}`, {
          sessionUpdate: 'tool_call', toolCallId: `${id}-call-${String(index)}`, name: 'Edit', kind: 'edit', detail: { kind: 'files', changes: [change] },
        }, { status: 'completed' })
      }
      await this.write(`${id}-after`, 'agent_message_chunk', 'The tree can be searched now.')
    },
    // An answer with a heading, code in its text and a list of tasks.
    explain: async (id) => {
      await this.write(`${id}-after`, 'agent_message_chunk', [
        '# 目录树能搜了', '按 ⌘F 或点树顶的放大镜，边打边过滤。', '## 做了什么', '- **过滤放在数据层。**`filterTree()` 先算出要留下的节点。', '- **只高亮文件名。**',
        '### 还没做的', '- [x] 单元测试', '- [ ] 端到端', '', '1 万个节点过滤一次 9 毫秒。',
        '', '```ts', ...Array.from({ length: 30 }, (_, index) => `const line${String(index)} = ${String(index)}`), '```',
      ].join('\n'))
    },
    look: async (id, attachments) => {
      await this.write(`${id}-after`, 'agent_message_chunk', `It came with ${attachments.map(({ name }) => name).join(' and ') || 'nothing'}.`)
    },
    // An image it made, and one from the server named after the word.
    picture: async (id, _attachments, text) => {
      const [file] = kept([{ type: 'image', data: pixel, mimeType: 'image/png' }])
      const content = { ...file, name: 'made.png' }
      this.put(`${id}-made`, { kind: 'update', update: { sessionUpdate: 'agent_message_chunk', messageId: `${id}-made`, content } })
      await this.write(`${id}-after`, 'agent_message_chunk', `Here it is.\n\n![chart](${text.split(' ')[1]})`)
    },
    fill: async (id, _attachments, text) => {
      this.used = Number(text.split(' ')[1])
      this.emit({ kind: 'state', state: { usage: this.state().usage } })
      await this.write(`${id}-after`, 'agent_message_chunk', 'The context is fuller.')
    },
    '/goal': async (id, _attachments, text) => {
      this.takeGoal(text.slice('/goal'.length).trim())
      await this.write(`${id}-after`, 'agent_message_chunk', 'Understood.')
    },
    workspace: async (id) => {
      this.setTasks([{ id: 'job', title: 'Building', kind: 'command', status: 'running', detail: 'make', actions: [] }])
      this.emit({ kind: 'state', state: { workspaceDiff: this.workspaceDiff } })
      await this.write(`${id}-text`, 'agent_message_chunk', 'A background command started.')
      await this.waitForStop(id)
    },
    modify: async (id) => {
      this.workspaceDiff = { ...this.workspaceDiff, additions: this.workspaceDiff.additions + 1 }
      this.emit({ kind: 'state', state: { workspaceDiff: this.workspaceDiff } })
      await this.write(`${id}-text`, 'agent_message_chunk', 'Another line was added.')
      await this.waitForStop(id)
    },
    // Everything that runs beside a turn at once, while the turn goes on until it is stopped.
    survey: async (id) => {
      const step = (name, call) => { this.settle(`${id}-${name}`, { sessionUpdate: 'tool_call', toolCallId: `${id}-${name}`, ...call }, { status: 'completed', output: { text: 'done', truncated: false, links: [] } }) }
      await this.write(`${id}-text`, 'agent_message_chunk', 'I will split it in four.')
      step('serve', { name: 'Bash', kind: 'execute', detail: { kind: 'exec', command: 'pnpm dev --filter ui-tree' } })
      const names = [['vsc', 'See how VS Code does it', 'completed'], ['box', 'Search field and shortcut', 'running'], ['filter', 'Filter and highlight', 'running'], ['test', 'Add the tests', 'failed']]
      for (const [taskId, description, status] of names) {
        const call = { sessionUpdate: 'tool_call', toolCallId: `${id}-${taskId}`, name: 'Task', kind: 'other', taskId, detail: { kind: 'task', agentName: 'Explore', description } }
        const text = status === 'failed' ? 'fixtures/tree-big.json was not found' : 'Started'
        this.settle(`${id}-${taskId}`, call, { status: status === 'failed' ? 'failed' : 'completed', output: { text, truncated: false, links: [] } })
      }
      this.setTasks([
        ...names.map(([taskId, title, status], index) => ({
          id: taskId, kind: 'subagent', title, detail: `Opus 5.6 · High · ${String(38 + index)}.2k tokens`, status, startedAt: Date.now(), actions: status === 'running' ? ['follow-task'] : ['follow-task', 'archive-task'],
        })),
        { id: 'server', kind: 'command', title: 'Dev server', detail: 'pnpm dev --filter ui-tree', status: 'running', startedAt: Date.now() - 113_000, actions: ['stop-task'] },
      ])
      const entries = ['Filter in the data layer', 'Search field', 'Arrow keys', 'Unit tests'].map((content, index) => ({ content, priority: 'medium', status: ['completed', 'completed', 'in_progress', 'pending'][index] }))
      this.put(`${id}-plan`, { kind: 'update', update: { sessionUpdate: 'plan', entries } })
      this.takeGoal('every case of the tree search passes, and ten thousand nodes are filtered within 20 ms')
      await new Promise((resolve) => { this.stop = resolve })
      this.put(`${id}-end`, { kind: 'turn-end', reason: 'cancelled' })
    },
    delegate: async (id) => {
      const call = {
        sessionUpdate: 'tool_call', toolCallId: `${id}-call`, name: 'Task', kind: 'other', taskId: 'finder',
        detail: { kind: 'task', agentName: 'Explore', description: 'Find the notes' },
      }
      this.settle(`${id}-tool`, call, { status: 'completed', output: { text: 'Started', truncated: false, links: [] } })
      this.setTasks([
        { id: 'finder', kind: 'subagent', title: 'Find the notes', detail: 'Explore · Haiku 5.5 · Medium · 66.5k tokens', status: 'running', actions: ['follow-task', 'stop-task'] },
        { id: 'server', kind: 'command', title: 'Dev server', detail: 'npm run dev', status: 'running', actions: ['stop-task'] },
      ])
      await this.write(`${id}-after`, 'agent_message_chunk', 'Two things go on beside this.')
    },
    fail: async (id) => {
      this.put(`${id}-error`, { kind: 'error', code: 'turn-failed', message: 'The model has no quota left' })
      await delay(20)
    },
    // A relay that holds the account back, as Claude Code tells it.
    refused: async (id) => {
      this.put(`${id}-error`, {
        kind: 'error', code: 'turn-failed', message: 'API Error: 403 Account temporarily unavailable\n\ncode: authentication_failed',
      })
      await delay(20)
    },
    lines: id => this.write(`${id}-text`, 'agent_message_chunk', '甲\n乙\n**丙**\n\n- 一\n  二\n\n```\nx\ny\n```\n'),
    // Nobody is signed in to it.
    signin: async (id) => {
      this.put(`${id}-error`, { kind: 'error', code: 'login-required', message: 'Not logged in · Please run /login' })
      await delay(20)
    },
    hold: async (id) => {
      await this.write(`${id}-text`, 'agent_message_chunk', 'Still working on it')
      this.save()
      await this.waitForStop(id)
    },
  }

  async waitForStop(id) {
    await new Promise((resolve) => { this.stop = resolve })
    this.put(`${id}-end`, { kind: 'turn-end', reason: 'cancelled' })
  }

  async run(text, attachments) {
    this.startedAt = Date.now()
    this.setStatus('running')
    this.emit({ kind: 'state', state: { turn: this.running(), ...this.waitsNow() } })
    const script = text === '/compact' ? 'compact' : Object.keys(this.scripts).find(candidate => text.startsWith(candidate)) ?? 'edit'
    const id = `t${String(this.turn)}`
    const ended = await this.untilLeft(id, this.scripts[script](id, attachments, text))
    if (ended !== undefined && (script === 'write' || script === 'compact')) this.put(`${id}-end`, { kind: 'turn-end', reason: 'end_turn' })
    this.finish()
  }

  finish() {
    this.unread = true
    this.setStatus('idle')
    this.emit({ kind: 'state', state: { turn: null } })
    this.save()
    this.takeNext()
  }
}

const pluginParts = [
  { part: 'skills', support: 'native' }, { part: 'mcp-servers', support: 'native' }, { part: 'commands', support: 'converted', reason: 'Offered as skills' },
  { part: 'hooks', support: 'unsupported', reason: 'This agent runs no hooks' },
]

const personas = [
  { id: 'reviewer', label: 'reviewer', description: 'Looks for mistakes and changes nothing', fileModeId: 'bypassPermissions', mayActUnasked: true },
  { id: 'writer', label: 'writer', description: 'Writes the notes' },
]

export const commands = [
  { name: 'add-dir', aliases: [], kind: 'command', runner: 'app', action: 'add-directory' },
  { name: 'branch', aliases: ['fork'], kind: 'command', runner: 'app', action: 'fork' },
  { name: 'clear', aliases: ['new'], kind: 'command', runner: 'app', action: 'new-session' },
  { name: 'compact', aliases: [], kind: 'command', runner: 'agent' },
  { name: 'context', aliases: [], description: 'Show what fills the context', kind: 'command', runner: 'agent' },
  { name: 'model', aliases: [], description: 'Ask the agent about models', kind: 'command', runner: 'agent' },
  { name: 'plan', aliases: [], kind: 'command', runner: 'app', action: 'plan' },
  { name: 'review', aliases: [], description: 'Review the changes', input: { hint: '[what]' }, kind: 'skill', runner: 'agent' },
]

/**
 * The agent as the directory lists it.
 * @param config - as `apply` takes it.
 */
export function entryOf(hostId, config) {
  return {
    hostId, id: agentId, label: 'Claude', order: 1, availability: 'ready',
    suppliers: [{
      id: 'claude', label: 'Claude', official: true, status: 'ready', defaultModelId: 'large',
      models: [{ id: 'large', label: 'Large', description: '', strengths: [{ id: 'low', label: 'Low', description: '' }, { id: 'high', label: 'High', description: '' }], defaultStrengthId: 'low' }, { id: 'small', label: 'Small', description: '', strengths: [] },
      ...Array.from({ length: config.models ?? 0 }, (_, index) => ({ id: `more-${String(index + 1)}`, label: `More ${String(index + 1)}`, description: '', strengths: [] }))],
    }, ...config.connected === true ? [{
      id: 'relay', label: 'Relay', official: false, status: 'ready', defaultModelId: 'far', models: [{ id: 'far', label: 'Far', description: '', strengths: [] }],
    }] : []],
    modes: [
      { id: 'default', label: 'Ask', description: '', standing: { level: 'ask-always', practice: 'asks-before-changes' }, unattended: false },
      { id: 'acceptEdits', label: 'Edits', description: '', standing: { level: 'ask-beyond-workspace', practice: 'edits-unasked' }, unattended: false },
      { id: 'bypassPermissions', label: 'Free', description: '', standing: { level: 'never-ask', practice: 'unrestricted' }, unattended: true },
    ], defaults: { modeId: config.fullDefault === true ? 'bypassPermissions' : 'default', ...config.standard === true ? { supplierId: 'relay', isSupplierSet: true } : {} }, ...config.misconfigured === true ? { settingsProblems: [{ path: '~/.fixture/settings.json', message: 'line 3 is not JSON' }] } : {}, inputs: { prompt: { image: true, embeddedContext: true }, images: { mediaTypes: ['image/png'], maxCount: 2, maxBytes: 1024 * 1024 }, mcp: { stdio: true }, plugins: [], ...config.tunable === true ? { fallbackModels: true } : {} }, upkeep: [], capabilities: [...config.limited === true ? ['limits'] : [], ...config.reversible === true ? ['rewind-conversation', 'rewind-files', 'fork', 'carry-in', 'import', 'add-directory'] : [], 'create', 'send', 'follow', 'configure', 'queue', 'steer'],
  }
}

/**
 * What every conversation takes the same way.
 * @param at - the conversation of a native reference.
 */
export function channelOf(at) {
  return {
    respond: (native, requestId, answer) => { at(native).answer(requestId, answer); return Promise.resolve() },
    configure: async (native, change) => at(native).configure(change),
    followTask: (native, taskId, _from, signal) => at(native).followTask(taskId, signal),
    stopTask: (native, taskId) => {
      // A command that was stopped leaves the list; a subagent can still be looked at.
      const others = at(native).tasks.filter(task => task.id !== taskId || task.kind !== 'command')
      at(native).setTasks(others.map(task => task.id === taskId ? { ...task, status: 'stopped', actions: ['follow-task', 'archive-task'] } : task))
      return Promise.resolve()
    },
    archiveTasks: (native, taskIds) => {
      at(native).setTasks(at(native).tasks.filter(task => !taskIds.includes(task.id)))
      return Promise.resolve([])
    },
    rewind: async (native, input) => { at(native).rewind(input) },
    addDirectory: (native, path) => {
      at(native).directories = [...at(native).directories, path]
      at(native).emit({ kind: 'state', state: { directories: at(native).directories } })
      return Promise.resolve()
    },
    withdraw: async (native, messageId) => at(native).withdraw(messageId),
    promote: async (native, messageId, how) => at(native).promote(messageId, how),
  }
}

/** The agent as the paseo service lists it: one provider for each connection. Codex is turned off, or not installed. */
function providersOf({ suppliers, modes, defaults }, isCodexListed) {
  const entries = suppliers.map(({ id, label, models, defaultModelId }) => ({
    provider: id, status: 'ready', enabled: true, label, defaultModeId: defaults.modeId,
    models: models.map(model => ({
      provider: id, id: model.id, label: model.label, description: model.description, isDefault: model.id === defaultModelId,
      thinkingOptions: model.strengths, ...model.defaultStrengthId === undefined ? {} : { defaultThinkingOptionId: model.defaultStrengthId },
    })),
    modes: modes.map(({ id: modeId, label: modeLabel, description, unattended }) => ({ id: modeId, label: modeLabel, description, isUnattended: unattended })),
  }))
  const added = suppliers.filter(({ official }) => !official).map(({ id, label }) => [id, { extends: 'claude', label }])
  if (isCodexListed) entries.push({ provider: 'codex', status: 'unavailable', enabled: true, label: 'Codex' })
  return { entries, settings: { codex: { enabled: isCodexListed }, ...Object.fromEntries(added) } }
}

/**
 * What the paseo service answers for a played agent, by the methods of its client. What the interface asks of the paseo
 * service next is answered here too.
 * @param entry - the agent, from `entryOf`.
 * @param conversations - returns all of its conversations.
 * @param isCodexListed - whether Codex is listed as not installed; it is turned off otherwise.
 */
export function paseoAnswers(entry, conversations, isCodexListed = false) {
  const { entries, settings } = providersOf(entry, isCodexListed)
  const named = (agentId) => {
    const found = conversations().find(({ id }) => id === agentId)
    if (found === undefined) throw new Error(`No conversation ${agentId}`)
    return found
  }
  return {
    getProvidersSnapshot: async () => ({ entries, generatedAt: new Date().toISOString(), requestId: randomUUID() }),
    refreshProvidersSnapshot: async () => ({ acknowledged: true, requestId: randomUUID() }),
    getDaemonConfig: async () => ({ config: { providers: settings, metadataGeneration: { providers: [] } }, requestId: randomUUID() }),
    cancelAgent: async (agentId) => {
      const conversation = named(agentId)
      conversation.changeQueue(conversation.queue, true)
      conversation.withdrawRequests()
      conversation.stop?.()
    },
    updateAgent: async (agentId, { name: title }) => { named(agentId).rename(title) },
  }
}

/**
 * @param config - `refused` fails that many times to start a conversation;
 * `forgetful` has a conversation go on without the earlier one; `tunable` gives it switches of its own, except in a directory named `plainFolder`; `reversible` lets it go back, be gone on from and take conversations over; `limited` has its account report allowances; `connected` gives the agent a second connection; `standard` has every conversation start on that one; `models` that many models more; `keyless` has it go without an MCP server; `store` keeps the conversation in a file; `slow` takes that many milliseconds to make it; `paged` opens it with its last turn and hands out the ones before it.
 */
export function apply(ctx, config) {
  const { id: hostId } = ctx.oaHostSource.local()
  const isPaged = config?.paged === true
  const conversation = new Conversation(config?.store)
  let reads = 0
  if (config?.fileCount) conversation.workspaceDiff = { additions: config.fileCount, deletions: 0 }
  const isStandard = config?.standard === true
  conversation.isConnected = config?.connected === true || isStandard
  conversation.isTunable = config?.tunable === true
  conversation.isReversible = config?.reversible === true
  const second = new Conversation()
  second.native = { ...second.native, id: 'two' }
  second.isReversible = conversation.isReversible
  // One list tells of both.
  second.sessions = conversation.sessions
  const at = ({ id }) => id === 'two' ? second : conversation
  conversation.isKeyLost = config?.keyless === true
  const lost = new Set()
  let refusals = config?.refused ?? 0
  const agent = entryOf(hostId, { ...config, connected: conversation.isConnected })
  ctx.oaStandInPaseo.answer(paseoAnswers(agent, () => [conversation, second]))
  const provider = {
    key, instance, agentIds: [agentId], pluginParts,
    refresh: () => Promise.resolve(),
    commands: () => Promise.resolve(commands),
    limits: () => Promise.resolve([
      { name: '5 hours', usedPercent: 82, resetsAt: Date.now() + 2 * 3_600_000 }, { name: 'Week', usedPercent: 31, resetsAt: Date.now() + 3 * 86_400_000 },
    ]),
    // The definitions of a project are told only to who asks about its directory.
    catalog: ({ cwd }, signal) => new Feed().read(signal, [{ kind: 'baseline', entries: [
      config?.tunable === true && cwd !== undefined ? { ...agent, personas } : agent,
    ] }]),
    options: ({ cwd }) => Promise.resolve([
      ...config?.tunable === true && basename(cwd) !== config.plainFolder ? switchesOf({}) : [], planningOf({}),
    ]),
    sessions: signal => conversation.sessions.read(signal, [{ kind: 'baseline', entries: [conversation, second].filter(({ announced }) => announced).map(told => told.entry()) }]),
    importable: () => Promise.resolve([
      { agentId, key: 'terminal', title: 'Started in the terminal', cwd: tmpdir(), updatedAt: Date.now() - 3_600_000 },
      { agentId, key: 'older', title: '', cwd: '/', updatedAt: Date.now() - 3 * 86_400_000, isOpen: true },
    ]),
    create: async ({ input, proposedId, resources: { origin } }) => {
      await delay(config?.slow ?? 0)
      if (refusals > 0) {
        refusals -= 1
        throw Object.assign(new Error('The command stopped'), { code: 'invalid', reason: 'The command stopped as it started' })
      }
      const made = origin === undefined ? conversation : second
      if (origin?.kind === 'import') {
        made.title = 'Started in the terminal'
        made.put('old-user', { kind: 'update', update: { sessionUpdate: 'user_message_chunk', messageId: 'old', content: { type: 'text', text: 'asked in the terminal' } } })
      }
      made.announced = true
      Object.assign(made, { id: proposedId, cwd: input.cwd, modelId: input.modelId, modeId: input.modeId, brought: {
        ...input.personaId === undefined ? {} : { personaId: input.personaId },
        ...input.fallbackModelIds === undefined ? {} : { fallbackModelIds: input.fallbackModelIds },
      } })
      for (const { configId, value } of input.config ?? []) made.configure({ configId, value })
      return made.entry()
    },
    mutate: (native, command) => { at(native).mutate(command); return Promise.resolve() },
    channel: {
      ...channelOf(at),
      workspaceFiles: async (native) => {
        const revision = ++reads
        if (config?.readLog) writeFileSync(config.readLog, String(revision))
        if (config?.failRead === revision) throw Object.assign(new Error('Checkout unavailable'), { code: 'offline' })
        const cwd = at(native).cwd
        return Array.from({ length: config.fileCount }, (_, index) => ({
          cwd, path: `note-${String(index)}.txt`, additions: 1, deletions: 0, before: false, after: true, status: 'ok',
          hunks: [{ oldStart: 0, oldLines: 0, newStart: 1, newLines: 1, lines: [`+Revision ${String(revision)}`] }],
        }))
      },
      follow: (native, _from, signal) => at(native).frames.read(signal, [{
        cursor: String(at(native).cursor), kind: 'baseline',
        page: { state: at(native).state(), pending: at(native).pending, ...at(native).window(isPaged) },
      }]),
      fork: async (native, { boundary, workspace }) => {
        const { rows } = at(native)
        if (workspace && config.checkoutError) throw Object.assign(new Error(config.checkoutError), {
          code: 'unsupported', reason: config.checkoutError,
        })
        const end = boundary ? rows.findIndex(row => row.id === boundary.messageId) : rows.length - 1
        if (end < 0) throw new Error('Missing reply')
        return { snapshot: JSON.stringify(rows.slice(0, end + 1)), ...workspace && config.checkout && { path: config.checkout } }
      },
      earlier: (native, before) => {
        const index = at(native).rows.findIndex(row => row.id === before)
        const { turn } = at(native).rows[index - 1]
        const from = at(native).rows.findIndex(row => row.turn === turn)
        return Promise.resolve({ rows: at(native).rows.slice(from, index), hasEarlier: from > 0 })
      },
      // The first try of a message that starts with `vanish` is lost on its way, and only a later Host can tell.
      reconcile: (native, messageId) => {
        if (at(native).rows.some(row => row.item.update?.messageId === messageId)) return Promise.resolve('accepted')
        return Promise.resolve(lost.has(messageId) ? 'unknown' : 'not-delivered')
      },
      send: async (native, input, messageId) => {
        if (config?.received) writeFileSync(config.received, JSON.stringify(input.prompt) + '\n', { flag: 'a' })
        if (input.prompt[0].text?.startsWith('vanish') && !lost.has(messageId)) {
          lost.add(messageId)
          return { operationId: input.operationId, messageId, status: 'unknown' }
        }
        if (at(native).status !== 'idle' && input.whenBusy === undefined) throw Object.assign(new Error('A turn runs'), { code: 'busy' })
        if (at(native).title === '') at(native).title = 'Scripted agent'
        at(native).unread = false
        const message = { messageId, prompt: kept(input.prompt) }
        const isQueued = at(native).receive(message, input.whenBusy)
        return { operationId: input.operationId, messageId, status: 'accepted', ...isQueued ? { isQueued } : {}, ...config?.forgetful === true && at(native) === second ? { withoutOrigin: true } : {} }
      },
    },
  }
  ctx.effect(() => ctx.oaProviderRegistry.register(provider))
}
