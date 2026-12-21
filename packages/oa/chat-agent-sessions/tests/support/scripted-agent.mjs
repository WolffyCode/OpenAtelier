/**
 * Test-only agent of the directory, loaded as a Host plugin by the window suites. It makes one conversation and
 * answers each message with the script its first word names.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'

export const name = 'fixtureScriptedAgent'
export const inject = ['oaProviderRegistry', 'oaHostSource']

const key = 'fixture'
const instance = 'fixture'
const agentId = 'fixture-agent'
const native = { provider: key, instance, id: 'one' }

/** One value pushed to every open reader. */
class Feed {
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

class Conversation {
  rows = []
  pending = []
  status = 'idle'
  turn = 0
  cursor = 0
  frames = new Feed()
  sessions = new Feed()
  answers = new Map()
  announced = false
  archived = false
  title = ''

  /** @param store - file the conversation is kept in across a Host restart, or undefined. */
  constructor(store) {
    this.store = store
    if (store !== undefined && existsSync(store)) Object.assign(this, JSON.parse(readFileSync(store, 'utf8')))
  }

  save() {
    if (this.store === undefined) return
    const { rows, turn, announced, title, id, cwd, modelId, modeId } = this
    writeFileSync(this.store, JSON.stringify({ rows, turn, announced, title, id, cwd, modelId, modeId }))
  }

  /** The rows a reader opens with: all of them, or the last turn alone for an agent that hands out its history in pages. */
  window(isPaged) {
    const from = isPaged ? this.rows.findIndex(row => row.turn === this.rows.at(-1)?.turn) : 0
    return { rows: this.rows.slice(Math.max(0, from)), hasEarlier: from > 0 }
  }

  entry() {
    return {
      native, claimedId: this.id, agentId, title: this.title, cwd: this.cwd, modelId: this.modelId, modeId: this.modeId, updatedAt: Date.now(), archived: this.archived, unread: false,
      reachable: true, status: this.status, recovery: 'ready', actions: ['send', 'follow', 'respond', 'cancel', 'rename', 'archive', 'unarchive', 'earlier', 'reconcile'],
    }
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
    const row = { id, turn: `turn-${String(this.turn)}`, order, startedAt: Date.now(), item }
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
    this.pending = [request]
    this.setStatus('needs-input')
    this.emit({ kind: 'pending', requests: this.pending })
    return new Promise((resolve) => { this.answers.set(request.requestId, resolve) })
  }

  answer(requestId, answer) {
    this.pending = []
    this.emit({ kind: 'pending', requests: [] })
    this.setStatus('running')
    this.answers.get(requestId)?.(answer)
  }

  running() { return this.status === 'idle' ? null : { id: `turn-${String(this.turn)}` } }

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
      this.settle(`${id}-tool`, call, isAllowed
        ? { status: 'completed', output: { text: 'canvas', truncated: false, exitCode: 0, links: [] } }
        : { status: 'failed', outcome: 'denied', error: 'The user refused' })
      await this.write(`${id}-after`, 'agent_message_chunk', isAllowed ? 'The note is written: **canvas**.' : 'I left the note unwritten.')
    },
    // One row of every way a tool can end, and the rows between them that are not tools.
    tools: async (id) => {
      const output = (text, more = {}) => ({ text, truncated: false, links: [], ...more })
      const call = (name, kind, detail, outcome) => {
        this.calls = (this.calls ?? 0) + 1
        const toolCallId = `${id}-call-${String(this.calls)}`
        this.settle(toolCallId, { sessionUpdate: 'tool_call', toolCallId, name, kind, detail }, outcome)
      }
      const exec = command => ({ kind: 'exec', command, cwd: this.cwd })
      call('Bash', 'execute', exec('seq 9000'), { status: 'completed', output: output('8999\n9000', { truncated: true, exitCode: 0 }) })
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
    question: async (id) => {
      const answer = await this.ask({
        kind: 'question', requestId: `${id}-request`,
        questions: [{
          id: 'color', header: 'Color', text: 'Pick a color', multiple: false, allowText: true, secret: false, required: true,
          choices: [{ id: 'b', label: 'Blue', description: '' }, { id: 'g', label: 'Green', description: 'Like grass' }],
        }],
      })
      const text = answer.kind === 'dismiss' ? 'You left it open.' : `You picked ${answer.answers[0].choiceIds.join()}.`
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
    edit: async (id) => {
      const call = {
        sessionUpdate: 'tool_call', toolCallId: `${id}-call`, name: 'Edit', kind: 'edit',
        detail: { kind: 'files', changes: [{ path: `${this.cwd}/note.txt`, before: 'canvas', after: 'card' }] },
      }
      this.settle(`${id}-tool`, call, { status: 'completed' })
      const entries = [{ content: 'Read the note', priority: 'medium', status: 'completed' }, { content: 'Change it', priority: 'medium', status: 'in_progress' }]
      this.put(`${id}-plan`, { kind: 'update', update: { sessionUpdate: 'plan', entries } })
      await this.write(`${id}-after`, 'agent_message_chunk', 'The note now says card.')
    },
    fail: async (id) => {
      this.put(`${id}-error`, { kind: 'error', code: 'turn-failed', message: 'The model has no quota left' })
      await delay(20)
    },
    hold: async (id) => {
      await this.write(`${id}-text`, 'agent_message_chunk', 'Still working on it')
      await new Promise((resolve) => { this.stop = resolve })
      this.put(`${id}-end`, { kind: 'turn-end', reason: 'cancelled' })
    },
  }

  async run(text) {
    this.setStatus('running')
    this.emit({ kind: 'state', state: { turn: this.running() } })
    const script = Object.keys(this.scripts).find(candidate => text.startsWith(candidate)) ?? 'edit'
    await this.scripts[script](`t${String(this.turn)}`)
    this.setStatus('idle')
    this.emit({ kind: 'state', state: { turn: null } })
    this.save()
  }
}

/**
 * @param config - `untrusted` has the directory bring a hook, so the user is asked before anything starts there;
 * `store` keeps the conversation in a file; `slow` takes that many milliseconds to make it; `paged` opens it with its last turn and hands out the ones before it.
 */
export function apply(ctx, config) {
  const { id: hostId } = ctx.oaHostSource.local()
  const isPaged = config?.paged === true
  const conversation = new Conversation(config?.store)
  const lost = new Set()
  const agent = {
    hostId, id: agentId, label: 'Fixture', order: 1, availability: 'ready', login: 'authenticated',
    suppliers: [{
      id: 'own', label: 'Own', official: true, status: 'ready', defaultModelId: 'large',
      models: [{ id: 'large', label: 'Large', description: '', strengths: [] }, { id: 'small', label: 'Small', description: '', strengths: [] }],
    }],
    modes: [{ id: 'ask', label: 'Ask', description: '', unattended: false }], defaults: { modeId: 'ask' }, inputs: { prompt: {}, mcp: {}, plugins: [] }, upkeep: [], capabilities: ['create', 'send', 'follow'],
  }
  const provider = {
    key, instance, agentIds: [agentId], presentation: 'public',
    refresh: () => Promise.resolve(),
    ...config?.untrusted === true ? { inspectDirectory: () => Promise.resolve({
      trusted: [], unreadable: ['.fixture/broken.json'],
      runs: [
        { kind: 'hook', name: 'PreToolUse', command: './check.sh' },
        { kind: 'mcp-server', name: 'notes', command: 'npx notes', plugin: 'helper' },
        { kind: 'command', name: 'apiKeyHelper', command: './key.sh' },
      ],
      plugins: [{ name: 'helper', readable: true }, { name: 'far', readable: false }],
    }) } : {},
    catalog: (_query, signal) => new Feed().read(signal, [{ kind: 'baseline', entries: [agent] }]),
    sessions: signal => conversation.sessions.read(signal, [{ kind: 'baseline', entries: conversation.announced ? [conversation.entry()] : [] }]),
    create: async ({ input, proposedId }) => {
      await delay(config?.slow ?? 0)
      conversation.announced = true
      Object.assign(conversation, { id: proposedId, cwd: input.cwd, modelId: input.modelId, modeId: input.modeId })
      return conversation.entry()
    },
    mutate: (_native, command) => {
      if (command.kind === 'rename') conversation.title = command.title
      if (command.kind === 'archive' || command.kind === 'unarchive') conversation.archived = command.kind === 'archive'
      conversation.setStatus(conversation.status)
      return Promise.resolve()
    },
    channel: {
      follow: (_native, _from, signal) => conversation.frames.read(signal, [{
        cursor: String(conversation.cursor), kind: 'baseline',
        page: { state: { turn: conversation.running() }, pending: conversation.pending, ...conversation.window(isPaged) },
      }]),
      earlier: (_native, before) => {
        const at = conversation.rows.findIndex(row => row.id === before)
        const { turn } = conversation.rows[at - 1]
        const from = conversation.rows.findIndex(row => row.turn === turn)
        return Promise.resolve({ rows: conversation.rows.slice(from, at), hasEarlier: from > 0 })
      },
      // The first try of a message that starts with `vanish` is lost on its way, and only a later Host can tell.
      reconcile: (_native, messageId) => {
        if (conversation.rows.some(row => row.item.update?.messageId === messageId)) return Promise.resolve('accepted')
        return Promise.resolve(lost.has(messageId) ? 'unknown' : 'not-delivered')
      },
      send: (_native, input, messageId) => {
        if (input.prompt[0].text.startsWith('vanish') && !lost.has(messageId)) {
          lost.add(messageId)
          return Promise.resolve({ operationId: input.operationId, messageId, status: 'unknown' })
        }
        conversation.turn += 1
        if (conversation.title === '') conversation.title = 'Scripted agent'
        conversation.put(`t${String(conversation.turn)}-user`, {
          kind: 'update', update: { sessionUpdate: 'user_message_chunk', messageId, content: input.prompt[0] },
        })
        void conversation.run(input.prompt[0].text)
        return Promise.resolve({ operationId: input.operationId, messageId, status: 'accepted' })
      },
      respond: (_native, requestId, answer) => { conversation.answer(requestId, answer); return Promise.resolve() },
      cancel: () => { conversation.stop?.(); return Promise.resolve() },
    },
  }
  ctx.effect(() => ctx.oaProviderRegistry.register(provider))
}
