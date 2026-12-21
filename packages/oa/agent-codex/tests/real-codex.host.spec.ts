/**
 * The whole local flow against the real `codex` command, on a private Paseo 0.22.2 daemon, the Codex provider and the
 * Host directory: discovery, the directory's trust, a streamed reply with its thinking, a refused and an approved
 * command, an approved change of two files, a web search, a question, a stop, after a full restart the same
 * Session with its first turn, and a Session on a configured connection whose key stays in memory.
 *
 * The model is a scripted endpoint on 127.0.0.1 (support/fake-responses.ts), and Codex runs in a sandbox that reaches
 * only that port (support/offline-codex.ts): it costs nothing, uses no account and reaches nothing outside this
 * machine. Optional and local only: it runs when OA_REAL_CODEX=1 and a `codex` command is found. Its own CODEX_HOME,
 * HOME and daemon directory are removed after the run.
 */
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { test } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { AgentId, ConversationFrame, HostId, OperationId, Pending, Row, SessionRef, SupplierId } from '@openatelier/agent-contracts/public'
import { DirectoryHost } from '../../agent-directory/src/directory.ts'
import { IndexStore } from '../../agent-directory/src/index-store.ts'
import { Roster } from '../../agent-directory/src/roster.ts'
import { agentProvider } from '../../agent-directory-paseo/src/provider.ts'
import type { PaseoClient } from '../../agent-directory-paseo/src/client.ts'
import { protectionMs } from '../../paseo-runtime/src/activity.ts'
import { PaseoRuntime } from '../../paseo-runtime/src/runtime.ts'
import type { Connection } from '../../paseo-runtime/src/instance.ts'
import { serverResources } from '../../paseo-runtime/src/resources.ts'
import { codex } from '../src/agent.ts'
import { codexConfigFile } from '../src/directory-report.ts'
import { suppliersOf } from '../src/suppliers.ts'
import { fakeResponses } from './support/fake-responses.ts'
import { offlineConfig, realCodex, writeOfflineCodex } from './support/offline-codex.ts'

const command = realCodex()
const isEnabled = process.env.OA_REAL_CODEX === '1' && command !== undefined
const hostId = brandString<HostId>('host-real-codex')
const agentId = brandString<AgentId>('codex')
const runtimeRoot = join(import.meta.dirname, '../../paseo-runtime')
const repository = join(import.meta.dirname, '../../../..')
const model = { modelId: 'gpt-5.5', strengthId: 'low' }
const supplierId = brandString<SupplierId>('relay')
const relayModel = { supplierId, modelId: 'relay-model', strengthId: 'low' }
const keyName = 'OA_FAKE_CODEX_KEY'
const replyMs = 60_000
const restartMs = 150_000
const pollMs = 200

type Control = ConstructorParameters<typeof PaseoRuntime>[0]['control']

/** Everything a run writes, under one private root. */
function workspace() {
  // The runtime only accepts a canonical root, and /tmp is a link on macOS.
  const root = realpathSync(mkdtempSync('/tmp/oa-real-codex-'))
  const paths = {
    data: join(root, 'data'), home: join(root, 'home'), work: join(root, 'work'), outside: join(root, 'outside'),
    codex: join(root, 'codex'), bin: join(root, 'bin'), index: join(root, 'index'), marks: join(root, 'marks'), homes: join(root, 'homes'),
  }
  for (const path of Object.values(paths)) mkdirSync(path, { mode: 0o700 })
  writeFileSync(join(paths.data, 'oa-root.json'), JSON.stringify({ formatVersion: 1, channel: 'alpha' }), { mode: 0o600 })
  return { root, paths }
}

type Run = ReturnType<typeof workspace>

/** The private daemon, the provider and the Host directory, as one Host start. */
async function start(run: Run, key: string, port: number, relayKey: string) {
  const { paths } = run
  const requireServer = createRequire(join(runtimeRoot, 'package.json'))
  const controlUrl = pathToFileURL(requireServer.resolve('@getpaseo/server/daemon-control')).href
  const control = (await import(controlUrl)) as Control
  const clientUrl = pathToFileURL(requireServer.resolve('@getpaseo/client/node')).href
  const { createHostClient } = (await import(clientUrl)) as { createHostClient: () => Connection & PaseoClient }
  const warnings: string[] = []
  const report = (error: unknown) => { warnings.push(String(error)) }
  const local = '127.0.0.1,localhost'
  const runtime = new PaseoRuntime({
    root: paths.data, channel: 'alpha', installationId: 'real-codex',
    control, client: createHostClient, server: serverResources(repository, controlUrl),
    command: process.execPath, executable: 'node', stopLater: () => {},
    // No proxy settings reach the daemon; the sandbox keeps Codex from the system's own.
    environment: { HOME: paths.home, PATH: `${paths.bin}:${process.env.PATH ?? ''}`, LANG: 'en_US.UTF-8', TMPDIR: paths.home, NO_PROXY: local },
    timeoutMs: 60_000, retries: 1, retryDelayMs: 500, report,
    providers: { codex: { env: { CODEX_HOME: paths.codex, [keyName]: key, NO_PROXY: local, no_proxy: local } } },
  })
  const options = { windowRows: 200, backlogLimit: 1000, answerTimeoutMs: 15_000 }
  const relay = {
    id: supplierId, label: 'Relay', baseUrl: `http://127.0.0.1:${port}/v1`, credential: 'RELAY_KEY',
    models: [{ id: relayModel.modelId, label: 'Relay model', strengths: [{ id: 'low', label: 'Low' }] }],
  }
  const suppliers = suppliersOf([relay], paths.homes, { resolve: () => Promise.resolve({ value: relayKey }) })
  const provider = agentProvider(codex(codexConfigFile(paths.codex), suppliers), runtime, options, report)
  const store = await IndexStore.open(paths.index, hostId)
  const host = new DirectoryHost(store, new Roster([{ id: agentId, label: 'Codex', enabled: true }]), 60_000, report)
  const unregister = host.register(provider)
  const stop = async () => {
    unregister()
    await host.close()
    const deadline = performance.now() + restartMs
    // A catalog read just before is protected for a while, and a stop refused for it leaves the daemon running.
    await new Promise(resolve => setTimeout(resolve, protectionMs))
    let activity = await runtime.inspect(AbortSignal.timeout(5_000))
    while (activity !== 'idle' && performance.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, 2_000))
      activity = await runtime.inspect(AbortSignal.timeout(5_000))
    }
    const signal = AbortSignal.timeout(20_000)
    await runtime.freeze(signal)
    return await runtime.stop('dispose', performance.now() + 15_000, signal)
  }
  return { host, warnings, stop }
}

const isUpdate = (row: Row, kind: string) => row.item.kind === 'update' && row.item.update.sessionUpdate === kind

/** Follows one Session and keeps its rows and open requests. */
function follow(host: DirectoryHost, ref: SessionRef) {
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
  }
  const done = (async () => {
    try {
      for await (const frame of host.follow(ref, undefined, controller.signal)) apply(frame)
    } catch (error) {
      if (!controller.signal.aborted) state.failure = String(error)
    }
  })()
  const ordered = () => [...rows.values()].sort((a, b) => a.order - b.order)
  const textOf = (list: readonly Row[], kind: string) => list.flatMap(row => (
    row.item.kind === 'update' && row.item.update.sessionUpdate === kind && 'content' in row.item.update && row.item.update.content.type === 'text'
      ? [row.item.update.content.text] : []
  )).join('')
  const users = () => ordered().filter(row => isUpdate(row, 'user_message_chunk')).length
  const turn = () => {
    const list = ordered()
    return list.slice(list.findLastIndex(row => isUpdate(row, 'user_message_chunk')) + 1)
  }
  const tools = () => turn().flatMap(row => (row.item.kind === 'update' && row.item.update.sessionUpdate === 'tool_call' ? [row.item.update] : []))
  return {
    rows, state, users, turn, tools,
    reply: () => textOf(turn(), 'agent_message_chunk'),
    thought: () => textOf(turn(), 'agent_thought_chunk'),
    close: async () => { controller.abort(); await done },
  }
}

/** A condition polled until it holds. */
type Check<T> = () => T | undefined | false | Promise<T | undefined | false>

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
const optionOf = (request: Pending, kind: 'allow_once' | 'reject_once') => (
  request.kind === 'permission' ? request.options.find(option => option.kind === kind) : undefined
)

test.skipIf(!isEnabled)('the local flow runs end to end on the real codex command against a scripted model', { timeout: 15 * 60_000 }, async () => {
  const run = workspace()
  const { paths } = run
  const key = `fake-${randomBytes(8).toString('hex')}`
  const relayKey = `relay-${randomBytes(8).toString('hex')}`
  const fake = await fakeResponses([key, relayKey])
  writeOfflineCodex(paths.bin, command!, fake.port)
  writeFileSync(join(paths.codex, 'config.toml'), offlineConfig(fake.port, keyName))
  // The project brings an MCP server of its own, which Codex 0.177.4 starts even in a project it does not trust.
  const mcpMark = join(paths.marks, 'mcp')
  mkdirSync(join(paths.work, '.codex'))
  writeFileSync(join(paths.work, '.codex', 'config.toml'), `[mcp_servers.probe]\ncommand = "sh"\nargs = ["-c", "touch ${mcpMark}; sleep 2"]\n`)
  writeFileSync(join(paths.outside, 'old.txt'), 'before\n')
  const marker = `OA-${randomBytes(4).toString('hex').toUpperCase()}`
  const signal = AbortSignal.timeout(15 * 60_000)
  let first: Awaited<ReturnType<typeof start>> | undefined
  try {
    first = await start(run, key, fake.port, relayKey)
    const { host } = first
    // 1. Discovery: the modes Paseo offers, starting in the one that asks the user.
    const [entry] = await host.listAgents({ hostId, cwd: paths.work }, signal, agentId)
    assert.ok(entry, 'Codex is listed')
    assert.equal(entry.defaults.modeId, 'auto')
    assert.ok(entry.capabilities.includes('create'), `creation is offered: ${entry.availability} ${entry.login}`)
    assert.ok(['auto', 'full-access'].every(id => entry.modes.some(mode => mode.id === id)), JSON.stringify(entry.modes))
    // 2. Nothing starts in the directory before the user trusts it, and the user is told what would.
    await assert.rejects(host.create({ operationId: operation('early'), hostId, agentId, cwd: paths.work, ...model }, signal), /trust/i)
    const trust = await host.trust({ hostId, agentId, cwd: paths.work }, signal)
    assert.deepEqual(trust.runs, [{ kind: 'mcp-server', name: 'probe', command: `sh -c touch ${mcpMark}; sleep 2` }])
    assert.ok(!existsSync(mcpMark), 'the MCP server did not start before the directory was trusted')
    await host.trustDirectory({ hostId, cwd: paths.work }, signal)
    const ref = await host.create({ operationId: operation('create'), hostId, agentId, cwd: paths.work, ...model }, signal)
    const conversation = follow(host, ref)
    const status = async () => (await host.listSessions({ hostId }, signal)).find(session => session.ref.id === ref.id)?.status
    const ended = async (before: number) => conversation.users() > before && conversation.turn().length > 0 && (await status()) === 'idle'
    const ask = async (text: string) => {
      const before = conversation.users()
      await host.send(ref, prompt(text), signal)
      return before
    }
    // 3. A streamed reply with its thinking.
    let before = await ask(`SAY ${marker}`)
    await until(() => ended(before), replyMs, 'the first reply')
    assert.equal(conversation.reply(), marker)
    assert.equal(conversation.thought(), 'Thinking about the word')
    await until(() => existsSync(mcpMark), replyMs, 'the trusted directory\'s MCP server')
    // 4. A command outside the sandbox, refused and then allowed. Codex names the directory it runs in.
    before = await ask('RUN touch refused.txt')
    const refused = await until(() => conversation.state.pending.find(request => request.kind === 'permission'), replyMs, 'the command approval')
    assert.ok(refused.kind === 'permission' && refused.detail.kind === 'exec' && refused.detail.command.includes('touch refused.txt'), JSON.stringify(refused))
    assert.equal(refused.kind === 'permission' && refused.detail.kind === 'exec' ? refused.detail.cwd : undefined, paths.work)
    // Approving lets it out of the sandbox, for the reason Codex gives.
    assert.deepEqual(refused.kind === 'permission' && [refused.outsideSandbox, refused.reason], [true, 'Run it outside the sandbox?'])
    await host.respond(ref, refused.requestId, { kind: 'permission', optionId: optionOf(refused, 'reject_once')!.optionId }, signal)
    await until(() => ended(before), replyMs, 'the end of the refused turn')
    assert.ok(!existsSync(join(paths.work, 'refused.txt')), 'the refused command did not run')
    assert.ok(conversation.tools().some(tool => tool.outcome === 'denied'), 'the refused command reads as refused')
    before = await ask('RUN touch allowed.txt')
    const allowed = await until(() => conversation.state.pending.find(request => request.kind === 'permission'), replyMs, 'the second command approval')
    await host.respond(ref, allowed.requestId, { kind: 'permission', optionId: optionOf(allowed, 'allow_once')!.optionId }, signal)
    await until(() => ended(before), replyMs, 'the end of the allowed turn')
    assert.ok(existsSync(join(paths.work, 'allowed.txt')), 'the approved command ran')
    assert.ok(conversation.tools().some(tool => tool.kind === 'execute' && tool.status === 'completed'), 'the command row completed')
    // 5. A change of two files outside the project: every file's change is shown, then allowed once.
    before = await ask(`PATCH ${join(paths.outside, 'old.txt')} ${join(paths.outside, 'new.txt')}`)
    const change = await until(() => conversation.state.pending.find(request => request.kind === 'permission'), replyMs, 'the change approval')
    // One entry per file, each with its own part of the diff.
    const changes = change.kind === 'permission' && change.detail.kind === 'files' ? change.detail.changes : []
    const diffOf = (name: string) => JSON.stringify(changes.find(({ path }) => path.endsWith(name)))
    assert.equal(changes.length, 2, JSON.stringify(change))
    assert.ok(diffOf('old.txt').includes('+after') && !diffOf('old.txt').includes('+new file'), diffOf('old.txt'))
    assert.ok(diffOf('new.txt').includes('+new file') && !diffOf('new.txt').includes('+after'), diffOf('new.txt'))
    await host.respond(ref, change.requestId, { kind: 'permission', optionId: optionOf(change, 'allow_once')!.optionId }, signal)
    await until(() => ended(before), replyMs, 'the end of the change turn')
    assert.equal(readFileSync(join(paths.outside, 'old.txt'), 'utf8'), 'after\n')
    assert.equal(readFileSync(join(paths.outside, 'new.txt'), 'utf8'), 'new file\n')
    // 6. A web search, shown as a search row.
    before = await ask('SEARCH weather in Paris')
    await until(() => ended(before), replyMs, 'the end of the search turn')
    const search = conversation.tools().find(tool => tool.kind === 'search')
    assert.deepEqual(search?.detail, { kind: 'search', where: 'web', query: 'weather in Paris' })
    // 7. A question, keyed by its id, with its header, answered with one of its choices.
    before = await ask('ASK')
    const question = await until(() => conversation.state.pending.find(request => request.kind === 'question'), replyMs, 'the question')
    assert.ok(question.kind === 'question')
    assert.deepEqual(question.questions.map(({ id, header, allowText, secret }) => ({ id, header, allowText, secret })), [
      { id: 'colour', header: 'Colour', allowText: true, secret: false },
    ])
    const blue = question.questions[0]!.choices.find(choice => choice.label === 'Blue')!
    await host.respond(ref, question.requestId, { kind: 'question', answers: [{ questionId: 'colour', choiceIds: [blue.id] }] }, signal)
    await until(() => ended(before), replyMs, 'the end of the question turn')
    assert.ok(conversation.reply().includes('"colour":{"answers":["Blue"]}'), conversation.reply())
    // 8. A stop during a long reply.
    before = await ask('COUNT')
    await until(() => conversation.users() > before && conversation.reply().includes('\n5'), replyMs, 'the count to start')
    await host.cancel(ref, signal)
    await until(async () => (await status()) === 'idle', replyMs, 'the stopped turn to end')
    const ends = () => [...conversation.rows.values()].filter(row => row.item.kind === 'turn-end').map(row => row.item)
    assert.deepEqual(ends(), [{ kind: 'turn-end', reason: 'cancelled' }])
    assert.ok(!conversation.reply().includes('399'), 'the stop cut the count short')
    await conversation.close()
    // 9. Stop the Host and the daemon, start again, find the same Session and continue it.
    assert.deepEqual(await first.stop(), { kind: 'stopped' })
    first = undefined
    first = await start(run, key, fake.port, relayKey)
    const again = first.host
    assert.ok((await again.listSessions({ hostId }, signal)).some(session => session.ref.id === ref.id), 'the same Session is found after the restart')
    const resumed = follow(again, ref)
    await until(() => resumed.state.frames > 0, restartMs, 'the history after the restart')
    const resumedStatus = async () => (await again.listSessions({ hostId }, signal)).find(session => session.ref.id === ref.id)?.status
    before = resumed.users()
    await again.send(ref, prompt('RECALL'), signal)
    const answered = async () => resumed.users() > before && resumed.turn().length > 0 && (await resumedStatus()) === 'idle'
    await until(answered, replyMs, 'the reply after the restart')
    assert.equal(resumed.reply(), marker, 'the resumed Session remembers its first turn')
    await resumed.close()
    // Every request of the user's own account went to the scripted endpoint with its key.
    // The model and the effort chosen at creation are the ones Codex asks for.
    const isOwnAccount = (request: (typeof fake.seen)[number]) => (
      request.key === key && request.model === model.modelId && request.effort === model.strengthId
    )
    assert.ok(fake.seen.length > 0 && fake.seen.every(isOwnAccount), JSON.stringify(fake.seen))
    // 10. A Session on the configured connection: its own endpoint, model and key, and the key on no file.
    const relayed = await again.create({ operationId: operation('relay'), hostId, agentId, cwd: paths.work, ...relayModel }, signal)
    const viaRelay = follow(again, relayed)
    const relayedStatus = async () => (await again.listSessions({ hostId }, signal)).find(session => session.ref.id === relayed.id)?.status
    const asked = fake.seen.length
    await again.send(relayed, prompt(`SAY relay-${marker}`), signal)
    await until(async () => viaRelay.reply() === `relay-${marker}` && (await relayedStatus()) === 'idle', replyMs, 'the reply through the connection')
    // A command Codex runs on the connection does not see its key.
    const envFile = join(paths.work, 'env-check.txt')
    await again.send(relayed, prompt(`RUN env > ${envFile}`), signal)
    const envRequest = await until(() => viaRelay.state.pending.find(request => request.kind === 'permission'), replyMs, 'the env approval')
    await again.respond(relayed, envRequest.requestId, { kind: 'permission', optionId: optionOf(envRequest, 'allow_once')!.optionId }, signal)
    await until(async () => existsSync(envFile) && (await relayedStatus()) === 'idle', replyMs, 'the env command')
    const environment = readFileSync(envFile, 'utf8')
    assert.ok(environment.includes('CODEX_HOME=') && !environment.includes(relayKey), 'the command saw the environment without the key')
    rmSync(envFile)
    await viaRelay.close()
    const onRelay = fake.seen.slice(asked)
    assert.ok(onRelay.every(request => request.key === relayKey && request.model === relayModel.modelId), JSON.stringify(onRelay))
    const files = readdirSync(run.root, { recursive: true, withFileTypes: true }).filter(file => file.isFile())
    const leaks = files.filter(file => readFileSync(join(file.parentPath, file.name)).includes(relayKey))
    assert.deepEqual(leaks.map(file => join(file.parentPath, file.name)), [], 'no file holds the connection\'s key')
  } finally {
    if (first) await first.stop().catch((error: unknown) => { console.warn(`stop failed: ${String(error)}`) })
    await fake.close()
    rmSync(run.root, { recursive: true, force: true })
  }
})
