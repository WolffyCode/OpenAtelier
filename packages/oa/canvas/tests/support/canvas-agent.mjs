/**
 * Test-only stand-in for Claude, loaded as a Host plugin by the canvas window suites. It holds as many conversations as a
 * test starts, keeps them across a Host restart, names each after its first answer, and answers every message with one
 * line, or with the scenario the message names.
 */
import { randomUUID } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import {
  channelOf, commands, Conversation, entryOf, Feed, identity, kept, paseoAnswers, planningOf,
} from '../../../chat-agent-sessions/tests/support/scripted-agent.mjs'
import { blocks, treeAfter, treeBefore } from './canvas-agent-answers.mjs'

export const name = 'fixtureCanvasAgent'
export const inject = ['oaProviderRegistry', 'oaHostSource', 'oaStandInPaseo']

/** How long a held turn goes on when nobody stops it. */
const HELD_MS = 30_000

const allowOnce = [
  { optionId: 'yes', name: 'Allow once', kind: 'allow_once' }, { optionId: 'no', name: 'Deny', kind: 'reject_once' },
]

const output = (text, exitCode) => ({ text, truncated: false, links: [], ...exitCode === undefined ? {} : { exitCode } })

/** Each scenario returns what the conversation answers with at its end; nothing for a turn that was stopped. */
const scenarios = {
  paths: talk => {
    mkdirSync(join(talk.cwd, 'src'), { recursive: true })
    writeFileSync(join(talk.cwd, 'src/auth.ts'), '\n'.repeat(11) + 'export const signedIn = true\n')
    return '登录逻辑在 src/auth.ts，检查入口见 src/auth.ts:12。\n\n没有找到 src/missing.ts。当前版本 1.2.3。'
  },
  link: talk => {
    writeFileSync(join(talk.cwd, 'canvas-note.txt'), 'canvas\n')
    return '[Read the note](./canvas-note.txt)'
  },
  hold: async (talk, id, text) => {
    await talk.write(`${id}-text`, 'agent_message_chunk', 'waiting on the card')
    const stopped = await new Promise((resolve) => {
      const timer = setTimeout(() => { resolve(false) }, HELD_MS)
      talk.stop = () => { clearTimeout(timer); resolve(true) }
    })
    talk.stop = undefined
    if (!stopped) return ''
    const run = /scenario-hold ([01])/u.exec(text)?.[1]
    if (run !== undefined) appendFileSync(join(process.env.HOME, 'stopped-runs'), run)
    talk.put(`${id}-end`, { kind: 'turn-end', reason: 'cancelled' })
    return undefined
  },
  approval: async (talk, id) => {
    const detail = { kind: 'exec', command: 'echo canvas > canvas-note.txt', cwd: talk.cwd }
    const call = { sessionUpdate: 'tool_call', toolCallId: `${id}-call`, name: 'Bash', kind: 'execute', detail }
    talk.put(`${id}-tool`, { kind: 'update', update: { ...call, status: 'pending' } })
    const { optionId } = await talk.ask({
      kind: 'permission', requestId: `${id}-request`, toolCallId: call.toolCallId, detail, options: allowOnce,
    })
    const isAllowed = optionId === 'yes'
    if (isAllowed) writeFileSync(join(talk.cwd, 'canvas-note.txt'), 'canvas\n')
    talk.settle(`${id}-tool`, call, isAllowed ? { status: 'completed', output: output('', 0) } : { status: 'failed', outcome: 'denied' })
    return talk.line
  },
  question: async (talk, id) => {
    const choices = ['Blue', 'Green'].map(label => ({ id: label.toLowerCase(), label, description: '' }))
    const { answers } = await talk.ask({
      kind: 'question', requestId: `${id}-request`,
      questions: [{ id: 'choice', header: 'Color', text: 'Pick a color', multiple: false, allowText: true, secret: false, required: true, choices }],
    })
    return `You picked ${answers[0].choiceIds.join()}.`
  },
  /** Another conversation, started by this one and sent a message, as an agent does it with the tools of its daemon. */
  delegate: (talk) => {
    talk.startChild('tree-child', 'Return the child receipt.')
    return talk.line
  },
  /** A single Markdown file, or a list of three different file types. */
  files: (talk, id, text) => {
    const files = text === 'scenario-files single'
      ? { 'docs/readme.md': '# Documentation\n' }
      : { 'src/App.tsx': 'export const App = () => null\n', 'package.json': '{ "name": "demo" }\n', 'readme.md': '# Demo\n' }
    for (const [index, [file, after]] of Object.entries(files).entries()) {
      const path = join(talk.cwd, file)
      mkdirSync(dirname(path), { recursive: true })
      writeFileSync(path, after)
      const toolCallId = `${id}-write-${String(index)}`
      talk.settle(toolCallId, {
        sessionUpdate: 'tool_call', toolCallId, name: 'Write', kind: 'edit', detail: { kind: 'files', changes: [{ path, before: null, after }] },
      }, { status: 'completed' })
    }
    return talk.line
  },
  independent: () => 'independent child receipt',
  /** A file written, changed and read, a command that succeeds and one that fails; then code, tables and a picture. */
  blocks: (talk, id) => {
    const path = join(talk.cwd, 'src/tree.ts')
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, treeAfter)
    const step = (index, call, outcome) => {
      const toolCallId = `fixture-blocks-${String(index)}`
      talk.settle(`${id}-${toolCallId}`, { sessionUpdate: 'tool_call', toolCallId, ...call }, { status: 'completed', ...outcome })
    }
    const exec = command => ({ name: 'Bash', kind: 'execute', detail: { kind: 'exec', command, cwd: talk.cwd } })
    step(0, { name: 'Write', kind: 'edit', detail: { kind: 'files', changes: [{ path, before: null, after: treeBefore }] } })
    step(1, { name: 'Edit', kind: 'edit', detail: { kind: 'files', changes: [{ path, before: treeBefore, after: treeAfter }] } })
    step(2, { name: 'Read', kind: 'read', detail: { kind: 'read', path } }, { output: output(treeAfter) })
    step(3, exec("printf '✓ tree.spec.ts\\n✓ rows.spec.ts\\n'"), { output: output('✓ tree.spec.ts\n✓ rows.spec.ts', 0) })
    step(4, exec("echo 'ok src/tree.ts'; exit 1"), { status: 'failed', output: output('ok src/tree.ts', 1), error: 'Exit code 1' })
    return blocks
  },
}

class CanvasConversation extends Conversation {
  entry() {
    const session = super.entry()
    return this.nativeParent === undefined ? session : { ...session, strengthId: this.strengthId, context: { used: 10, size: 1000000 } }
  }

  constructor(id, agent) {
    super()
    Object.assign(this, { native: { ...identity, id }, sessions: agent.sessions, line: agent.line, keep: agent.keep,
      startChild: (title, words) => agent.startChild(this, title, words) })
  }

  save() { this.keep() }

  /** As Claude's: putting a conversation away ends the turn that runs. */
  mutate(command) {
    if (command.kind === 'archive') this.stop?.()
    super.mutate(command)
  }

  async run(text, attachments) {
    this.setStatus('running')
    this.emit({ kind: 'state', state: { turn: this.running(), ...this.waitsNow() } })
    const id = `t${String(this.turn)}`
    const answer = (await this.untilLeft(id, this.answerTo(id, text, attachments)))?.answer
    if (answer) {
      await this.write(`${id}-after`, 'agent_message_chunk', answer)
      if (this.title === '') this.title = answer.split('\n')[0]
    }
    this.unread = true
    this.setStatus('idle')
    this.emit({ kind: 'state', state: { turn: null } })
    this.save()
  }

  answerTo(id, text, attachments) {
    const references = attachments.filter(item => item.type === 'forge_issue' || item.type === 'forge_change_request')
    if (references.length) writeFileSync(join(process.env.HOME, 'received-forge.json'), JSON.stringify(references))
    if (text.startsWith('/compact')) return this.scripts.compact(id, attachments, text)
    const scenario = scenarios[/scenario-([a-z]+)/u.exec(text)?.[1]]
    return scenario === undefined ? this.line : scenario(this, id, text)
  }
}

/** What is kept of a conversation across a Host restart. */
function stored({ native, nativeParent, rows, turn, cursor, announced, archived, archivedAt, unread, title, id, cwd, modelId, modeId, lastPromptAt }) {
  return { native, nativeParent, rows, turn, cursor, announced, archived, archivedAt, unread, title, id, cwd, modelId, modeId, lastPromptAt }
}

/** @param config - `line`: what every message is answered with; `codex` lists Codex too, as not installed. */
export function apply(ctx, { line, codex = false }) {
  const { id: hostId } = ctx.oaHostSource.local()
  const entry = entryOf(hostId, { fullDefault: true, reversible: true })
  const store = join(process.env.HOME, 'canvas-agent.json')
  const talks = new Map()
  const sessions = new Feed()
  const keep = () => { writeFileSync(store, JSON.stringify([...talks.values()].map(stored))) }
  const startChild = ({ native, cwd, modelId, modeId }, title, words) => {
    const id = randomUUID()
    const child = make(id)
    Object.assign(child, { announced: true, nativeParent: native.id, id, title, cwd, modelId, modeId })
    child.take({ messageId: randomUUID(), prompt: [{ type: 'text', text: words }] }, false)
  }
  /** As the daemon does it: what a conversation started goes away with it, at the same time. */
  const archiveUnder = ({ native, archivedAt }) => {
    for (const child of [...talks.values()].filter(({ nativeParent, archived }) => nativeParent === native.id && !archived)) {
      child.mutate({ kind: 'archive' })
      child.archivedAt = archivedAt
      child.setStatus(child.status)
      archiveUnder(child)
    }
  }
  const make = (id) => {
    const talk = new CanvasConversation(id, { sessions, line, keep, startChild })
    talks.set(id, talk)
    return talk
  }
  if (existsSync(store)) for (const row of JSON.parse(readFileSync(store, 'utf8'))) Object.assign(make(row.native.id), row)
  ctx.oaStandInPaseo.answer(paseoAnswers(entry, () => [...talks.values()], codex))
  const at = ({ id }) => talks.get(id)
  let failed = false
  const entries = codex ? [entry, { ...entry, id: 'codex', label: 'Codex', order: 2, availability: 'not-installed', suppliers: [] }] : [entry]
  const provider = {
    ...identity, key: identity.provider, agentIds: entries.map(({ id }) => id), pluginParts: [],
    searchForge: async (cwd, query) => {
      appendFileSync(join(process.env.HOME, 'searched-forge'), query + '\n')
      const items = [
        ...cwd.endsWith('editor-project') ? [{ type: 'forge_issue', mimeType: 'application/paseo-forge-issue', forge: 'github', number: 73, title: '编辑器', url: 'https://github.com/atelier/editor/issues/73' }] : [],
      { type: 'forge_issue', mimeType: 'application/paseo-forge-issue', forge: 'github', number: 42, title: '目录树筛选结果不全', url: 'https://github.com/atelier/editor/issues/42' },
      { type: 'forge_change_request', mimeType: 'application/paseo-forge-change-request', forge: 'github', number: 42, title: '修复目录树筛选', url: 'https://github.com/atelier/editor/pull/42', body: 'Filter all rows', baseRefName: 'main', headRefName: 'filter' },
      ]
      return { items: items.filter(item => item.title.includes(query) || String(item.number) === query || item.url === query) }
    },
    upload: async ({ fileName, mimeType, bytes }) => {
      if (fileName === 'retry.csv' && !failed) {
        failed = true
        throw new Error('fixture upload failed')
      }
      const id = randomUUID()
      const path = join(process.env.HOME, id)
      writeFileSync(path, bytes)
      return { type: 'uploaded_file', id, fileName, mimeType, size: bytes.length, path }
    },
    refresh: () => Promise.resolve(),
    commands: () => Promise.resolve(commands),
    catalog: (_query, signal) => new Feed().read(signal, [{ kind: 'baseline', entries }]),
    options: () => Promise.resolve([planningOf({})]),
    sessions: signal => sessions.read(signal, [{ kind: 'baseline', entries: [...talks.values()].map(talk => talk.entry()) }]),
    importable: () => Promise.resolve([]),
    create: ({ input, proposedId }) => {
      const talk = make(proposedId)
      Object.assign(talk, { announced: true, id: proposedId, cwd: input.cwd, modelId: input.modelId, modeId: input.modeId })
      for (const { configId, value } of input.config ?? []) talk.configure({ configId, value })
      keep()
      return Promise.resolve(talk.entry())
    },
    mutate: (native, command) => {
      at(native).mutate(command)
      if (command.kind === 'archive') archiveUnder(at(native))
      keep()
      return Promise.resolve()
    },
    channel: {
      ...channelOf(at),
      follow: (native, _from, signal) => {
        const talk = at(native)
        return talk.frames.read(signal, [{
          cursor: String(talk.cursor), kind: 'baseline', page: { state: talk.state(), pending: talk.pending, ...talk.window(false) },
        }])
      },
      earlier: () => Promise.resolve({ rows: [], hasEarlier: false }),
      reconcile: (native, messageId) =>
        Promise.resolve(at(native).rows.some(row => row.item.update?.messageId === messageId) ? 'accepted' : 'not-delivered'),
      send: (native, input, messageId) => {
        const talk = at(native)
        const isBusy = talk.status !== 'idle'
        if (isBusy && input.whenBusy === undefined) throw Object.assign(new Error('A turn runs'), { code: 'busy' })
        talk.unread = false
        const isQueued = talk.receive({ messageId, prompt: kept(input.prompt) }, input.whenBusy)
        keep()
        return Promise.resolve({ operationId: input.operationId, messageId, status: 'accepted', ...isQueued ? { isQueued } : {} })
      },
    },
  }
  ctx.effect(() => ctx.oaProviderRegistry.register(provider))
}
