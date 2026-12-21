/**
 * The whole local flow against the real `claude` command, through an Anthropic-compatible relay, on a private Paseo
 * 0.22.2 daemon, the Claude provider and the Host directory: discovery, creation, a streamed reply, an approval, a
 * refused and an approved shell command, a question, a stop, and after a full restart the same Session with its first turn.
 *
 * Optional and local only: it runs when OA_REAL_CLAUDE_GLM=1 and the owner's Paseo configuration has the relay entry.
 * The entry is read once and kept in memory. Its key reaches the command through the daemon's memory, as a configured
 * connection does. Evidence goes to its own directory with every credential and the relay address replaced by <redacted>.
 */
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { test } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type {
  AgentId, Answer, ConversationFrame, HostId, OperationId, Pending, Row, SessionRef, SupplierId,
} from '@openatelier/agent-contracts/public'
import { DirectoryHost } from '../../agent-directory/src/directory.ts'
import { IndexStore } from '../../agent-directory/src/index-store.ts'
import { Roster } from '../../agent-directory/src/roster.ts'
import { PaseoRuntime } from '../../paseo-runtime/src/runtime.ts'
import type { PaseoClient } from '../../agent-directory-paseo/src/client.ts'
import type { Connection } from '../../paseo-runtime/src/instance.ts'
import { serverResources } from '../../paseo-runtime/src/resources.ts'
import { agentProvider } from '../../agent-directory-paseo/src/provider.ts'
import { claudeCode } from '../src/agent.ts'
import { claudeFiles } from '../src/directory-report.ts'
import { suppliersOf } from '../src/suppliers.ts'
import { claudeEnvironment, redactor, type RelayEntry, relayEntry, relayModels } from './support/glm-relay.ts'

const isEnabled = process.env.OA_REAL_CLAUDE_GLM === '1'
const hostId = brandString<HostId>('host-real-glm')
const agentId = brandString<AgentId>('claude-code')
const runtimeRoot = join(import.meta.dirname, '../../paseo-runtime')
// The installed packages live under the repository's store, which is the deployment root here.
const repository = join(import.meta.dirname, '../../../..')
// The cheapest model of the entry at the lowest effort it takes, since Paseo refuses `off` for it: the run checks the
// path, not the model.
const supplierId = brandString<SupplierId>('relay')
const model = { supplierId, modelId: 'glm-5.3-flash[1m]', strengthId: 'low' }
const replyMs = 180_000
const restartMs = 150_000
const pollMs = 250

/** The published daemon-control module, typed as the runtime takes it. */
type Control = ConstructorParameters<typeof PaseoRuntime>[0]['control']

/** @param redact The run's redaction.
 * @param error What the run failed with.
 * @returns The failure as it may be shown: only its redacted text goes on, never the original error.
 */
function scrubbed(redact: (text: string) => string, error: unknown): Error {
  const texts: string[] = []
  // The directory shows a fixed message; what the daemon or its client said is the cause.
  let cause = error
  while (cause instanceof Error) {
    texts.push(cause.stack ?? cause.message)
    cause = cause.cause
  }
  if (cause !== undefined) texts.push(JSON.stringify(cause))
  return new Error(redact(texts.join('\nCaused by: ')))
}

/** Everything a run writes under its private root, and the evidence kept after it. */
function workspace(entry: RelayEntry) {
  const redact = redactor(entry)
  // The runtime only accepts a canonical root, and /tmp is a link on macOS.
  const root = realpathSync(mkdtempSync('/tmp/oa-real-glm-'))
  const evidence = mkdtempSync('/tmp/oa-real-glm-evidence-')
  const paths = { data: join(root, 'data'), home: join(root, 'home'), work: join(root, 'work'), claude: join(root, 'claude'), index: join(root, 'index') }
  for (const path of Object.values(paths)) mkdirSync(path, { mode: 0o700 })
  writeFileSync(join(paths.data, 'oa-root.json'), JSON.stringify({ formatVersion: 1, channel: 'alpha' }), { mode: 0o600 })
  const record = (step: string, facts: unknown) => {
    appendFileSync(join(evidence, 'steps.jsonl'), redact(JSON.stringify({ at: new Date().toISOString(), step, facts })) + '\n')
  }
  // Connections each daemon generation saw: Paseo's own built-in plugins, and this provider's client, which every
  // subscription, read and write shares, so it connects once per generation.
  const connections = () => {
    const log = join(paths.data, 'paseo', 'daemon.log')
    const counts = new Map<number, { plugins: number; clients: number; mostActive: number }>()
    if (!existsSync(log)) return []
    for (const line of readFileSync(log, 'utf8').split('\n')) {
      if (!line.startsWith('{')) continue
      const entry = JSON.parse(line) as { pid?: number; msg?: string; clientId?: unknown; sessions?: { activeConnections?: number } }
      if (entry.pid === undefined) continue
      const count = counts.get(entry.pid) ?? { plugins: 0, clients: 0, mostActive: 0 }
      if (entry.msg === 'Client connected via hello') {
        const isPlugin = typeof entry.clientId === 'string' && entry.clientId.startsWith('plugin:')
        if (isPlugin) count.plugins++
        else count.clients++
      }
      count.mostActive = Math.max(count.mostActive, entry.sessions?.activeConnections ?? 0)
      counts.set(entry.pid, count)
    }
    return [...counts.values()].filter(count => count.plugins + count.clients > 0)
  }
  const keepLogs = () => {
    const home = join(paths.data, 'paseo')
    if (!existsSync(home)) return
    for (const file of readdirSync(home, { recursive: true, encoding: 'utf8' })) {
      if (file.endsWith('.log')) writeFileSync(join(evidence, file.replaceAll('/', '_')), redact(readFileSync(join(home, file), 'utf8')))
    }
  }
  return { root, evidence, paths, record, redact, keepLogs, connections }
}

type Run = ReturnType<typeof workspace>

/** The private daemon, the provider and the Host directory, as one Host start. */
async function start(run: Run, entry: RelayEntry) {
  const { paths } = run
  const requireServer = createRequire(join(runtimeRoot, 'package.json'))
  const controlUrl = pathToFileURL(requireServer.resolve('@getpaseo/server/daemon-control')).href
  const control = (await import(controlUrl)) as Control
  const clientUrl = pathToFileURL(requireServer.resolve('@getpaseo/client/node')).href
  const { createHostClient } = (await import(clientUrl)) as { createHostClient: () => Connection & PaseoClient }
  const warnings: string[] = []
  const report = (error: unknown) => { warnings.push(run.redact(String(error))) }
  const runtime = new PaseoRuntime({
    root: paths.data, channel: 'alpha', installationId: 'real-glm',
    control, client: createHostClient, server: serverResources(repository, controlUrl),
    command: process.execPath, executable: 'node', stopLater: () => {},
    environment: {
      HOME: paths.home, PATH: process.env.PATH, LANG: process.env.LANG ?? 'en_US.UTF-8', TMPDIR: paths.home,
      HTTPS_PROXY: process.env.HTTPS_PROXY, HTTP_PROXY: process.env.HTTP_PROXY, NO_PROXY: '127.0.0.1,localhost',
    },
    timeoutMs: 60_000, retries: 1, retryDelayMs: 500, report,
    providers: {
      claude: {
        env: claudeEnvironment(paths.claude),
        ...(entry.disallowedTools ? { disallowedTools: entry.disallowedTools } : {}),
      },
    },
  })
  const options = { windowRows: 200, backlogLimit: 1000, answerTimeoutMs: 15_000 }
  const { ANTHROPIC_BASE_URL: baseUrl = '', ANTHROPIC_AUTH_TOKEN: key = '' } = entry.env
  const relay = { id: supplierId, label: 'Relay', baseUrl, credential: 'RELAY_KEY', models: relayModels(entry) }
  const suppliers = suppliersOf([relay], { resolve: () => Promise.resolve({ value: key }) })
  const provider = agentProvider(claudeCode(claudeFiles(paths.claude), suppliers), runtime, options, report)
  const store = await IndexStore.open(paths.index, hostId)
  const host = new DirectoryHost(store, new Roster([{ id: agentId, label: 'Claude', enabled: true }]), 60_000, report)
  const unregister = host.register(provider)
  // Like the Host's shutdown coordinator, wait until no probe is protected (about 65 seconds after the last one)
  // before stopping: a stop refused for a probe leaves the daemon to the next launch (finding in the report).
  const stop = async () => {
    unregister()
    await host.close()
    const deadline = performance.now() + restartMs
    let activity = await runtime.inspect(AbortSignal.timeout(5_000))
    while (activity !== 'idle' && performance.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, 2_000))
      activity = await runtime.inspect(AbortSignal.timeout(5_000))
    }
    const signal = AbortSignal.timeout(20_000)
    await runtime.freeze(signal)
    return { activity, result: await runtime.stop('dispose', performance.now() + 15_000, signal) }
  }
  return { runtime, host, store, warnings, stop }
}

/** Follows one Session and keeps its rows and open requests. */
function follow(host: DirectoryHost, ref: SessionRef, run: Run) {
  const rows = new Map<string, Row>()
  const state = { pending: [] as readonly Pending[], frames: 0, failure: undefined as string | undefined }
  const controller = new AbortController()
  const apply = (frame: ConversationFrame) => {
    state.frames++
    if (frame.kind === 'baseline') {
      rows.clear()
      for (const row of frame.page.rows) rows.set(row.id, row)
      state.pending = frame.page.pending
    } else if (frame.kind === 'upsert') {
      rows.set(frame.row.id, frame.row)
    } else if (frame.kind === 'retire') {
      rows.delete(frame.id)
    } else if (frame.kind === 'pending') {
      state.pending = frame.requests
    }
    appendFileSync(join(run.evidence, 'frames.jsonl'), run.redact(JSON.stringify(frame)) + '\n')
  }
  const done = (async () => {
    try {
      for await (const frame of host.follow(ref, undefined, controller.signal)) apply(frame)
    } catch (error) {
      if (!controller.signal.aborted) state.failure = run.redact(String(error))
    }
  })()
  const ordered = () => [...rows.values()].sort((a, b) => sequence(a) - sequence(b))
  const isKind = (row: Row, kind: string) => row.item.kind === 'update' && row.item.update.sessionUpdate === kind
  const textOf = (list: readonly Row[], kind: string) => list
    .flatMap(row => (row.item.kind === 'update' && row.item.update.sessionUpdate === kind && 'content' in row.item.update && row.item.update.content.type === 'text' ? [row.item.update.content.text] : []))
    .join('')
  const users = () => ordered().filter(row => isKind(row, 'user_message_chunk')).length
  // The rows after the newest user message.
  const turn = () => {
    const list = ordered()
    const last = list.findLastIndex(row => isKind(row, 'user_message_chunk'))
    return list.slice(last + 1)
  }
  const reply = () => textOf(turn(), 'agent_message_chunk')
  const text = (kind: string) => textOf(ordered(), kind)
  const kinds = () => [...new Set(ordered().map(row => (row.item.kind === 'update' ? row.item.update.sessionUpdate : row.item.kind)))]
  return { rows, state, text, reply, users, turn, kinds, close: async () => { controller.abort(); await done } }
}

/** @param path A JSON file.
 * @returns Its content, or undefined when it is missing.
 */
function readJson(path: string): unknown {
  return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : undefined
}

/** @param row A conversation row, whose id ends with its first event's sequence.
 * @returns That sequence.
 */
function sequence(row: Row): number {
  return Number(row.id.slice(row.id.lastIndexOf(':') + 1))
}

/** A condition polled until it holds. */
type Check<T> = () => T | undefined | false | Promise<T | undefined | false>

/** @param condition What to wait for.
 * @param timeoutMs How long the model may take.
 * @param what Shown when it never comes.
 */
async function until<T>(condition: Check<T>, timeoutMs: number, what: string): Promise<T> {
  const deadline = performance.now() + timeoutMs
  for (;;) {
    const value = await condition()
    if (value) return value
    if (performance.now() > deadline) throw new Error(`Timed out waiting for ${what}`)
    await new Promise(resolve => setTimeout(resolve, pollMs))
  }
}

const operation = (name: string) => brandString<OperationId>(`${name}-${randomBytes(4).toString('hex')}`)
const prompt = (text: string) => ({ operationId: operation('send'), prompt: [{ type: 'text' as const, text }] })

test.skipIf(!isEnabled)('the local flow runs end to end on the real command through the relay', { timeout: 30 * 60_000 }, async () => {
  const entry = relayEntry()
  if (!entry) {
    console.warn('OA_REAL_CLAUDE_GLM=1 but ~/.paseo/config.json has no glm-opencodebay provider; skipped')
    return
  }
  const run = workspace(entry)
  const marker = `OA-${randomBytes(4).toString('hex').toUpperCase()}`
  const signal = AbortSignal.timeout(30 * 60_000)
  let first: Awaited<ReturnType<typeof start>> | undefined
  try {
    first = await start(run, entry)
    const { host } = first
    const query = { hostId, cwd: run.paths.work }
    // 1. Discovery: installed, a version, the account as the command reports it, and what may be done.
    const agents = await host.listAgents(query, signal, agentId)
    const claude = agents.find(agent => agent.id === agentId)
    run.record('catalog', claude)
    assert.ok(claude, 'Claude Code is listed')
    // OpenAtelier asks before each tool use by default, whatever Paseo's own default (auto) is.
    assert.equal(claude.defaults.modeId, 'default')
    if (!claude.capabilities.includes('create')) {
      run.record('blocked', { reason: 'creation not offered', login: claude.login, availability: claude.availability })
      assert.fail(`Creation is not offered: availability ${claude.availability}, login ${claude.login}`)
    }
    // 2. An empty Session, claimed under the reserved id.
    await assert.rejects(host.create({ operationId: operation('early'), hostId, agentId, cwd: run.paths.work, ...model }, signal), /trust/i)
    await host.trustDirectory({ hostId, cwd: run.paths.work }, signal)
    // No mode chosen: the default asks, so the write and the command below come to the user.
    const ref = await host.create({ operationId: operation('create'), hostId, agentId, cwd: run.paths.work, ...model }, signal)
    const listed = await host.listSessions({ hostId }, signal)
    const claimed = listed.some(session => session.ref.id === ref.id)
    run.record('created', { ref, sessions: listed.length, claimed })
    assert.ok(claimed, 'the created Session is listed under its reserved id')
    const conversation = follow(host, ref, run)
    // The directory has no turn-end row from this provider (finding), so a turn ends when the Session is idle again
    // after a reply to the newest message.
    const status = async () => (await host.listSessions({ hostId }, signal)).find(session => session.ref.id === ref.id)?.status
    const ended = async (before: number) => conversation.users() > before && conversation.turn().length > 0 && (await status()) === 'idle'
    // 3. The first message, answered as a stream.
    let before = conversation.users()
    await host.send(ref, prompt(`Reply with exactly this word and nothing else: ${marker}`), signal)
    await until(() => ended(before), replyMs, 'the first reply')
    run.record('first-reply', { reply: conversation.reply(), kinds: conversation.kinds(), frames: conversation.state.frames })
    assert.ok(conversation.reply().includes(marker), 'the first reply carries the marker')
    // 4. A write that needs approval: the request shows what will be written, then is allowed once.
    const content = `written-${marker}`
    before = conversation.users()
    await host.send(ref, prompt(`Use the Write tool to create the file approval.txt in the current directory containing exactly: ${content}`), signal)
    const write = await until(() => conversation.state.pending.find(request => request.kind === 'permission'), replyMs, 'the write approval')
    run.record('write-request', write)
    const allow = write.kind === 'permission' ? write.options.find(option => option.kind === 'allow_once') : undefined
    assert.ok(allow, 'the write may be allowed once')
    await host.respond(ref, write.requestId, { kind: 'permission', optionId: allow.optionId }, signal)
    await until(() => ended(before), replyMs, 'the end of the write turn')
    const written = join(run.paths.work, 'approval.txt')
    const isWritten = existsSync(written) && readFileSync(written, 'utf8').trim() === content
    run.record('write-result', { exists: existsSync(written), matches: isWritten })
    assert.ok(isWritten, 'the approved write wrote what the request showed')
    // 5. A shell command that changes something (Claude Code runs read-only ones like echo without asking), refused
    // and then allowed. The daemon does not say where it runs.
    before = conversation.users()
    await host.send(ref, prompt('Use the Bash tool to run: touch shell-check.txt'), signal)
    const shell = await until(() => conversation.state.pending.find(request => request.kind === 'permission'), replyMs, 'the shell approval')
    run.record('shell-request', shell)
    const refuse = shell.kind === 'permission' ? shell.options.find(option => option.kind === 'reject_once') : undefined
    assert.ok(refuse, 'the shell command may be refused')
    assert.deepEqual(shell.kind === 'permission' && [shell.detail, shell.directoryUnknown], [{ kind: 'exec', command: 'touch shell-check.txt' }, true])
    await host.respond(ref, shell.requestId, { kind: 'permission', optionId: refuse.optionId }, signal)
    await until(() => ended(before), replyMs, 'the end of the shell turn')
    const isCreated = existsSync(join(run.paths.work, 'shell-check.txt'))
    assert.ok(!isCreated, 'the refused command did not run')
    const refusedCalls = (rows: readonly Row[]) => rows.filter(({ item }) => (
      item.kind === 'update' && 'outcome' in item.update && item.update.outcome === 'denied' && item.update.toolCallId === shell.toolCallId
    )).length
    assert.equal(refusedCalls(conversation.turn()), 1, 'the refused command reads as refused')
    run.record('shell-result', { created: isCreated, reply: conversation.reply(), kinds: conversation.turn().map(row => row.item.kind === 'update' ? row.item.update.sessionUpdate : row.item.kind) })
    before = conversation.users()
    await host.send(ref, prompt('Now it is fine. Use the Bash tool to run: touch shell-allowed.txt'), signal)
    const askedAgain = await until(() => conversation.state.pending.find(request => request.kind === 'permission'), replyMs, 'the second shell approval')
    const permit = askedAgain.kind === 'permission' ? askedAgain.options.find(option => option.kind === 'allow_once') : undefined
    assert.ok(permit, 'the shell command may be allowed once')
    await host.respond(ref, askedAgain.requestId, { kind: 'permission', optionId: permit.optionId }, signal)
    await until(() => ended(before), replyMs, 'the end of the allowed shell turn')
    const isRun = existsSync(join(run.paths.work, 'shell-allowed.txt'))
    run.record('shell-allowed', { request: askedAgain, created: isRun })
    assert.ok(isRun, 'the approved command ran')
    // 6. A question, answered with its own choice ids.
    before = conversation.users()
    await host.send(ref, prompt('Use the AskUserQuestion tool to ask me one question: "Pick a color" with the options Red and Blue. Then tell me what I picked.'), signal)
    const asked = await until(() => conversation.state.pending.find(request => request.kind === 'question'), replyMs, 'the question')
    run.record('question', asked)
    if (asked.kind === 'question') {
      const answer: Answer = { kind: 'question', answers: asked.questions.map(question => ({ questionId: question.id, choiceIds: [question.choices.at(-1)!.id] })) }
      await host.respond(ref, asked.requestId, answer, signal)
    }
    await until(() => ended(before), replyMs, 'the end of the question turn')
    run.record('question-result', { reply: conversation.reply() })
    // 7. A stop during a long turn.
    before = conversation.users()
    await host.send(ref, prompt('Count from 1 to 400, one number per line, with no other text.'), signal)
    await until(() => conversation.users() > before && conversation.reply().includes('\n12'), replyMs, 'the count to start')
    await host.cancel(ref, signal)
    await until(async () => (await status()) === 'idle', replyMs, 'the stopped turn to end')
    const isCutShort = !conversation.reply().includes('399')
    const endOf = (rows: ReturnType<typeof follow>['rows']) => [...rows.values()].filter(row => row.item.kind === 'turn-end').map(row => row.item)
    run.record('stopped', { cutShort: isCutShort, tail: conversation.reply().slice(-40), ends: endOf(conversation.rows) })
    assert.deepEqual(endOf(conversation.rows), [{ kind: 'turn-end', reason: 'cancelled' }])
    assert.ok(isCutShort, 'the stop cut the count short')
    const userMessages = [...conversation.rows.values()].filter(row => row.item.kind === 'update' && row.item.update.sessionUpdate === 'user_message_chunk').length
    await conversation.close()
    // 8. Stop the Host and the private daemon, start again, find the same Session and continue it.
    const daemon = () => (readJson(join(run.paths.data, 'paseo', 'paseo.pid')) as { pid?: number } | undefined)?.pid
    const before1 = daemon()
    const stopped = await first.stop()
    run.record('stop-1', { ...stopped, daemonGone: !existsSync(join(run.paths.data, 'paseo', 'paseo.pid')) })
    assert.deepEqual(stopped.result, { kind: 'stopped' }, 'the first daemon stopped')
    first = undefined
    first = await start(run, entry)
    const again = await first.host.listSessions({ hostId }, signal)
    const same = again.find(session => session.ref.id === ref.id)
    const isNewDaemon = daemon() !== undefined && daemon() !== before1
    run.record('restarted', { found: Boolean(same), sessions: again.length, newDaemon: isNewDaemon })
    assert.ok(isNewDaemon, 'the restart runs a new daemon')
    assert.ok(same, 'the same Session is found after the restart')
    const resumed = follow(first.host, ref, run)
    await until(() => resumed.state.frames > 0, restartMs, 'the history after the restart')
    assert.deepEqual(endOf(resumed.rows), [{ kind: 'turn-end', reason: 'cancelled' }], 'the stopped turn is still told apart')
    assert.equal(refusedCalls([...resumed.rows.values()]), 1, 'the refused command is still told apart')
    const again2 = first.host
    const resumedStatus = async () => (await again2.listSessions({ hostId }, signal)).find(session => session.ref.id === ref.id)?.status
    before = resumed.users()
    await first.host.send(ref, prompt('What was the exact word you replied with in your very first answer in this conversation? Reply with only that word.'), signal)
    await until(async () => resumed.users() > before && resumed.turn().length > 0 && (await resumedStatus()) === 'idle', replyMs, 'the reply after the restart')
    const replies = resumed.reply()
    const afterUser = [...resumed.rows.values()].filter(row => row.item.kind === 'update' && row.item.update.sessionUpdate === 'user_message_chunk').length
    run.record('second-message', { reply: replies, remembers: replies.includes(marker), userMessagesBefore: userMessages, userMessagesWindow: afterUser })
    assert.ok(replies.includes(marker), 'the resumed Session remembers its first turn')
    assert.equal(afterUser, userMessages + 1, 'the second message was delivered once')
    await resumed.close()
    // The daemon's files outlive a crash, so the key must never be in one.
    const daemonFiles = readdirSync(run.paths.data, { recursive: true, withFileTypes: true }).filter(file => file.isFile())
    const leaks = daemonFiles.filter(file => readFileSync(join(file.parentPath, file.name)).includes(entry.env['ANTHROPIC_AUTH_TOKEN'] ?? ''))
    assert.deepEqual(leaks.map(file => file.name), [], 'no file of the daemon holds the key')
    run.record('warnings', first.warnings)
    const seen = run.connections()
    run.record('connections', seen)
    assert.ok(seen.length >= 2 && seen.every(count => count.clients === 1), 'one client connection per daemon generation')
  } catch (error) {
    const failure = scrubbed(run.redact, error)
    run.record('failure', { message: failure.message })
    throw failure
  } finally {
    if (first) run.record('stop-final', await first.stop().catch((error: unknown) => run.redact(String(error))))
    run.keepLogs()
    console.warn(`real GLM evidence: ${run.evidence}`)
    rmSync(run.root, { recursive: true, force: true })
  }
})

test.skipIf(!isEnabled)('quitting while an approval waits counts as interrupting work, and the Session goes on after the restart', { timeout: 10 * 60_000 }, async () => {
  const entry = relayEntry()
  if (!entry) return
  const run = workspace(entry)
  const signal = AbortSignal.timeout(10 * 60_000)
  let current: Awaited<ReturnType<typeof start>> | undefined
  try {
    current = await start(run, entry)
    await current.host.trustDirectory({ hostId, cwd: run.paths.work }, signal)
    const ref = await current.host.create({ operationId: operation('create'), hostId, agentId, cwd: run.paths.work, ...model }, signal)
    const asking = follow(current.host, ref, run)
    await current.host.send(ref, prompt('Use the Bash tool to run: touch waiting.txt'), signal)
    await until(() => asking.state.pending.length > 0, replyMs, 'the approval')
    // Past the protection of the discovery, only the waiting turn can keep the runtime active.
    await new Promise(resolve => setTimeout(resolve, 70_000))
    const activity = await current.runtime.inspect(signal)
    run.record('waiting', { activity, pending: asking.state.pending })
    assert.equal(activity, 'active', 'the user is asked before a quit that ends the turn')
    await asking.close()
    // The user quits all the same.
    await current.host.close()
    await current.runtime.freeze(signal)
    run.record('quit', await current.runtime.stop('quit', performance.now() + 15_000, signal))
    current = undefined
    current = await start(run, entry)
    const { host } = current
    const resumed = follow(host, ref, run)
    await until(() => resumed.state.frames > 0, restartMs, 'the history after the restart')
    const session = async () => (await host.listSessions({ hostId }, signal)).find(row => row.ref.id === ref.id)
    const kept = [...resumed.rows.values()]
    run.record('reopened', { session: await session(), pending: resumed.state.pending, rows: kept })
    // The turn is over, and its history says how: the command was asked for and never ran.
    assert.deepEqual(resumed.state.pending, [])
    assert.deepEqual(kept.map(({ item }) => item.kind === 'update' && 'outcome' in item.update && item.update.outcome), [false, 'cancelled'])
    assert.ok(!existsSync(join(run.paths.work, 'waiting.txt')), 'the waiting command never ran')
    const before = resumed.users()
    await host.send(ref, prompt('Reply with the single word: back'), signal)
    await until(async () => resumed.users() > before && resumed.turn().length > 0 && (await session())?.status === 'idle', replyMs, 'the reply after the restart')
    run.record('continued', { reply: resumed.reply() })
    assert.ok(resumed.reply().includes('back'), 'the Session goes on')
    await resumed.close()
  } catch (error) {
    throw scrubbed(run.redact, error)
  } finally {
    if (current) run.record('stop-final', await current.stop().catch((error: unknown) => run.redact(String(error))))
    run.keepLogs()
    console.warn(`real GLM evidence: ${run.evidence}`)
    rmSync(run.root, { recursive: true, force: true })
  }
})

test('a failure of the run never carries the relay credentials or address', () => {
  const token = 'sk-relay-token-0123456789'
  const entry: RelayEntry = { env: { ANTHROPIC_AUTH_TOKEN: token, ANTHROPIC_BASE_URL: 'https://relay.example.invalid/api', SHORT: 'ab' }, models: [] }
  const redact = redactor(entry)
  const failure = scrubbed(redact, new Error(`POST https://relay.example.invalid/api with ${token} failed`))
  assert.ok(!failure.message.includes(token) && !failure.message.includes('relay.example.invalid'), failure.message)
  assert.ok(failure.message.startsWith('Error: POST <redacted> with <redacted> failed'), failure.message)
  // A value too short to be a credential is left alone.
  assert.equal(redact('ab cd'), 'ab cd')
})
