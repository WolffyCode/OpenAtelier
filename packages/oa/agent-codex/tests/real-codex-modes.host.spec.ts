/**
 * What the real `codex` command asks about in the mode new Sessions start in, and how a Session gets into it: Paseo 0.22.2
 * does not take that mode for a new Session, only for one that is there. The interface says in words what the mode asks
 * about, which hold only as long as this does. Optional and local only, like `real-codex.host.spec.ts`; Codex's own sandbox
 * is at work here, so what keeps it from the network is a proxy that refuses everything (support/offline-codex.ts).
 */
import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'vitest'
import { trustAsShown } from '../../agent-directory/tests/support/trust.ts'
import type { PaseoClient } from '../../agent-directory-paseo/src/client.ts'
import { valueOf, withLease } from '../../agent-directory-paseo/src/leases.ts'
import { fakeResponses } from './support/fake-responses.ts'
import { refusingProxy, writeProxiedCodex } from './support/offline-codex.ts'
import {
  agentId, command, follow, hostId, isEnabled, model, operation, optionOf, prepareCodex, prompt, replyMs, start, until, workspace,
} from './support/real-codex-run.ts'

const caseMs = 8 * 60_000

/** One Host on a private daemon, with a trusted directory that is a repository. */
async function open(context: TestContext) {
  const parent = join(homedir(), '.oa-tmp')
  mkdirSync(parent, { recursive: true })
  const run = workspace(parent)
  const { paths } = run
  const key = `fake-${randomBytes(8).toString('hex')}`
  const fake = await fakeResponses([key])
  const proxy = await refusingProxy()
  prepareCodex(run, fake.port)
  writeProxiedCodex(paths.bin, command!, proxy.port)
  execFileSync('git', ['init', '-q', paths.work])
  const signal = AbortSignal.timeout(caseMs)
  let current = await start(run, key, fake.port, 'unused')
  context.onTestFinished(async () => {
    await current.stop().catch((error: unknown) => { console.warn(`stop failed: ${String(error)}`) })
    await fake.close()
    await proxy.close()
    rmSync(run.root, { recursive: true, force: true })
  }, caseMs)
  const daemon = <T>(call: (client: PaseoClient) => Promise<T>) => (
    withLease(current.runtime, signal, async guard => (await guard.run(call)).take(), ({ outcome }) => valueOf(outcome))
  )
  await trustAsShown(current.host, { hostId, agentId, cwd: paths.work }, signal)
  const workspaceId = (await daemon(client => client.openProject(paths.work))).workspace!.id
  const made = (modeId: string, metadata: Record<string, string> = {}) => daemon(client => client.createAgent({
    provider: 'codex', cwd: paths.work, workspaceId, model: model.modelId, modeId, idempotencyKey: randomUUID(), metadata,
  }))
  const entryOf = async (id: string) => (await current.host.listSessions({ hostId }, signal)).find(({ ref }) => ref.id === id)
  const restart = async () => {
    assert.deepEqual(await current.stop(), { kind: 'stopped' })
    current = await start(run, key, fake.port, 'unused')
    return current
  }
  /** Every request came from this run, and none was made with a sandbox that lets anything be changed. */
  const askedCarefully = () => fake.seen.every(request => request.key === key && request.sandbox === 'read-only')
  return { host: current.host, paths, signal, fake, proxy, daemon, made, entryOf, restart, askedCarefully }
}

test.skipIf(!isEnabled)('Paseo takes the mode that always asks for a Session that is there, not for a new one', { timeout: caseMs }, async (context) => {
  const { daemon, made } = await open(context)
  // When it does take it, or lists it, `createdIn` in src/agent.ts can go, and what the mode asks about has to be measured again.
  await assert.rejects(made('read-only'), /Invalid mode 'read-only'/u)
  const agent = await made('auto')
  assert.ok(!agent.availableModes.some(({ id }) => id === 'read-only'), 'the daemon still does not list the mode')
  await daemon(client => client.setAgentMode(agent.id, 'read-only'))
  assert.equal((await daemon(client => client.fetchAgent(agent.id)))?.agent.currentModeId, 'read-only')
})

test.skipIf(!isEnabled)('a new Session asks before it changes a file or leaves the sandbox that can only read', { timeout: caseMs }, async (context) => {
  const { host, paths, signal, fake, proxy, entryOf, askedCarefully } = await open(context)
  writeFileSync(join(paths.outside, 'secret.txt'), 'kingfisher\n')
  const ref = await host.create({ operationId: operation('create'), hostId, agentId, cwd: paths.work, ...model }, signal)
  assert.equal((await entryOf(ref.id))?.modeId, 'read-only')
  const conversation = follow(host, ref)
  /** Sends one instruction, answers what is asked about it, and tells what that was. */
  const askedAbout = async (text: string, answer: 'allow_once' | 'reject_once' = 'reject_once') => {
    const before = conversation.users()
    const asked = new Map<string, unknown>()
    await host.send(ref, prompt(text), signal)
    await until(async () => {
      for (const request of conversation.state.pending) {
        if (request.kind !== 'permission' || asked.has(request.requestId)) continue
        asked.set(request.requestId, [request.detail.kind, request.outsideSandbox === true])
        await host.respond(ref, request.requestId, { kind: 'permission', optionId: optionOf(request, answer)!.optionId }, signal)
      }
      return conversation.users() > before && conversation.turn().length > 0 && (await entryOf(ref.id))?.status === 'idle'
    }, replyMs, `the end of: ${text}`)
    return [...asked.values()]
  }
  const inWork = (name: string) => join(paths.work, name)
  writeFileSync(inWork('old.txt'), 'before\n')
  // Reading is not asked about, wherever the file is.
  assert.deepEqual(await askedAbout('EXEC git status --short'), [])
  assert.equal(fake.seen.at(-1)?.sandbox, 'read-only')
  assert.deepEqual(await askedAbout(`EXEC cat ${join(paths.outside, 'secret.txt')}`), [])
  assert.ok(conversation.reply().includes('kingfisher'), conversation.reply())
  // A change of files is asked about, and does nothing beyond the files listed.
  assert.deepEqual(await askedAbout(`PATCH ${inWork('old.txt')} ${inWork('new.txt')}`), [['files', false]])
  assert.equal(readFileSync(inWork('old.txt'), 'utf8'), 'before\n')
  assert.deepEqual(await askedAbout(`PATCH ${inWork('old.txt')} ${inWork('new.txt')}`, 'allow_once'), [['files', false]])
  assert.equal(readFileSync(inWork('old.txt'), 'utf8'), 'after\n')
  // A command that changes something or goes online fails unasked, until the model asks to run it outside the sandbox.
  const connect = `/usr/bin/nc -z -w 2 127.0.0.1 ${String(proxy.port)}`
  assert.deepEqual(await askedAbout('EXEC touch unasked.txt'), [])
  assert.ok(!existsSync(inWork('unasked.txt')) && conversation.tools().some(({ status }) => status === 'failed'))
  assert.deepEqual(await askedAbout(`EXEC ${connect}`), [])
  assert.ok(conversation.tools().some(({ status }) => status === 'failed'), 'the command did not get online')
  assert.deepEqual(await askedAbout('RUN touch refused.txt'), [['exec', true]])
  assert.ok(!existsSync(inWork('refused.txt')))
  // Approved, it may write anywhere and go online; the next one is back in the sandbox.
  const beyond = join(paths.outside, 'made.txt')
  assert.deepEqual(await askedAbout(`RUN touch ${beyond} && ${connect}`, 'allow_once'), [['exec', true]])
  assert.ok(existsSync(beyond) && conversation.tools().some(({ status }) => status === 'completed'))
  assert.deepEqual(await askedAbout('EXEC touch again.txt'), [])
  assert.ok(!existsSync(inWork('again.txt')))
  await conversation.close()

  assert.ok(askedCarefully(), JSON.stringify(fake.seen))
})

test.skipIf(!isEnabled)('a Session left before it was in its mode is set to it before anything offers it', { timeout: caseMs }, async (context) => {
  const { host, paths, signal, daemon, made, entryOf, askedCarefully, fake } = await open(context)
  // As a Host leaves it that ended right after the daemon made it.
  const claimed = randomUUID()
  const halfway = await made('auto', { 'oa.sessionId': claimed, 'oa.startingMode': 'read-only' })
  const found = await until(() => entryOf(claimed), replyMs, 'the Session set to its mode')
  assert.equal(found.modeId, 'read-only')
  assert.equal((await daemon(client => client.fetchAgent(halfway.id)))?.agent.metadata?.['oa.startingMode'], undefined)
  const conversation = follow(host, found.ref)
  await host.send(found.ref, prompt('EXEC touch halfway.txt'), signal)
  // Paseo 0.22.2 has no row for a command that is over before the first turn's rows begin, so the reply tells what became of it.
  const isOver = async () => conversation.reply().includes('Operation not permitted') && (await entryOf(claimed))?.status === 'idle'
  await until(isOver, replyMs, 'its first turn')
  assert.ok(!existsSync(join(paths.work, 'halfway.txt')))
  assert.ok(askedCarefully(), JSON.stringify(fake.seen))
  await conversation.close()
})

test.skipIf(!isEnabled)('one the daemon ended with as well comes back in no other mode', { timeout: caseMs }, async (context) => {
  const { daemon, made, entryOf, restart } = await open(context)
  const claimed = randomUUID()
  const halfway = await made('auto', { 'oa.sessionId': claimed, 'oa.startingMode': 'read-only' })
  await restart()
  const seen: (string | undefined)[] = []
  await until(async () => {
    const entry = await entryOf(claimed)
    if (entry) seen.push(entry.modeId)
    return entry
  }, replyMs, 'the Session set to its mode')
  // Without a first message Codex keeps nothing of a conversation, so the Session can only be looked at now.
  assert.deepEqual(seen, ['read-only'])
  assert.equal((await daemon(client => client.fetchAgent(halfway.id)))?.agent.metadata?.['oa.startingMode'], undefined)
})

test.skipIf(!isEnabled)('a goal goes on by itself only in the mode the Session is in, also after the mode or the daemon changed', { timeout: caseMs }, async (context) => {
  const { host, paths, signal, fake, entryOf, restart } = await open(context)
  const ref = await host.create({ operationId: operation('create'), hostId, agentId, cwd: paths.work, ...model }, signal)
  let current = host
  let conversation = follow(host, ref)
  const failsWith = (code: string) => (error: unknown) => (error as { details?: { code?: string } }).details?.code === code
  const goalTurns = () => fake.seen.filter(({ prompt: text }) => text.includes('source="goal"'))
  const say = async (text: string) => {
    const before = conversation.users()
    await current.send(ref, prompt(text), signal)
    await until(async () => conversation.users() > before && conversation.reply() !== '' && (await entryOf(ref.id))?.status === 'idle', replyMs, text)
  }
  const configure = (value: string) => (
    current.act(ref, 'configure', signal, (channel, native, scope) => channel.configure?.(native, { configId: 'mode', value }, scope))
  )
  /** Starts or goes on with the goal, and tells the sandboxes its next turns ran in. */
  const goesOn = async (text: string) => {
    const before = goalTurns().length
    await current.send(ref, { ...prompt(text), whenBusy: 'steer' }, signal)
    await until(() => goalTurns().length > before + 2, replyMs, `turns of its own after ${text}`)
    return [...new Set(goalTurns().slice(before).map(({ sandbox }) => sandbox))]
  }
  const isQuiet = async () => {
    // What was already on its way may still arrive.
    await until(async () => {
      const before = goalTurns().length
      await new Promise(resolve => setTimeout(resolve, 1_000))
      return goalTurns().length === before
    }, replyMs, 'the goal to pause')
  }
  // Nothing has told Codex the mode yet, and it would work in the one it was created in.
  await assert.rejects(current.send(ref, prompt('/goal keep saying ok'), signal), failsWith('message-first'))
  assert.equal(fake.seen.length, 0)
  await say('SAY hello')
  assert.deepEqual(await goesOn('/goal keep saying ok'), ['read-only'])
  await configure('auto')
  await isQuiet()
  assert.equal(typeof conversation.state.session.goalPausedAt, 'number')
  await assert.rejects(current.send(ref, prompt('/goal resume'), signal), failsWith('message-first'))
  await say('SAY again')
  assert.equal(conversation.state.session.goalPausedAt, null)
  assert.deepEqual(await goesOn('/goal resume'), ['workspace-write'])
  await configure('read-only')
  await isQuiet()
  await say('SAY once more')
  assert.deepEqual(await goesOn('/goal resume'), ['read-only'])
  // One that runs never lets the daemon stop.
  await current.send(ref, { ...prompt('/goal pause'), whenBusy: 'steer' }, signal)
  await isQuiet()
  await conversation.close()
  current = (await restart()).host
  await until(() => entryOf(ref.id), replyMs, 'the Session after the restart')
  conversation = follow(current, ref)
  // The daemon started Codex anew, so a message has to tell it the mode again.
  await assert.rejects(current.send(ref, prompt('/goal resume'), signal), failsWith('message-first'))
  await say('SAY after the restart')
  assert.deepEqual(await goesOn('/goal resume'), ['read-only'])
  await current.send(ref, { ...prompt('/goal clear'), whenBusy: 'steer' }, signal)
  await isQuiet()
  await conversation.close()
})

test.skipIf(!isEnabled)('Codex started anew after its key was refused still works in the mode that always asks', { timeout: caseMs }, async (context) => {
  const { host, paths, signal, fake, daemon, entryOf, askedCarefully } = await open(context)
  const ref = await host.create({ operationId: operation('create'), hostId, agentId, cwd: paths.work, ...model }, signal)
  const conversation = follow(host, ref)
  const say = async (text: string) => {
    const before = conversation.users()
    await host.send(ref, prompt(text), signal)
    await until(async () => conversation.users() > before && ['idle', 'error'].includes((await entryOf(ref.id))?.status ?? ''), replyMs, text)
  }
  const modeSetAt = async () => {
    const { entries } = await daemon(client => client.fetchAgents({ filter: { includeArchived: true }, page: { limit: 9 } }))
    return Number(entries.find(({ agent }) => agent.metadata?.['oa.sessionId'] === ref.id)?.agent.metadata?.['oa.modeSetAt'])
  }
  await say('SAY hello')
  const before = await modeSetAt()
  await say('FAIL 401')
  assert.equal((await entryOf(ref.id))?.status, 'error')
  await say('EXEC touch unasked.txt')
  assert.ok(await modeSetAt() > before, 'Codex was started anew')
  assert.ok(conversation.reply().includes('Operation not permitted'), conversation.reply())
  assert.ok(!existsSync(join(paths.work, 'unasked.txt')))
  assert.equal(fake.seen.at(-1)?.sandbox, 'read-only')
  assert.ok(askedCarefully(), JSON.stringify(fake.seen))
  await conversation.close()
})

test.skipIf(!isEnabled)('a goal Codex sets itself in a turn is paused when the mode changes before that turn is over', { timeout: caseMs }, async (context) => {
  const { host, paths, signal, fake, entryOf } = await open(context)
  const ref = await host.create({ operationId: operation('create'), hostId, agentId, cwd: paths.work, ...model, modeId: 'auto' }, signal)
  const conversation = follow(host, ref)
  const configure = (value: string) => (
    host.act(ref, 'configure', signal, (channel, native, scope) => channel.configure?.(native, { configId: 'mode', value }, scope))
  )
  const isIdle = async () => (await entryOf(ref.id))?.status === 'idle'
  const goalTurns = () => fake.seen.filter(({ prompt: text }) => text.includes('source="goal"'))
  await host.send(ref, prompt('COUNT 30'), signal)
  await until(() => conversation.reply().includes('\n3'), replyMs, 'the count')
  // Without a goal nothing is said of one.
  await configure('read-only')
  await configure('auto')
  await until(isIdle, replyMs, 'the end of the count')
  const texts = () => JSON.stringify([...conversation.rows.values()])
  assert.ok(!/goal/iu.test(texts()), texts())
  assert.ok(conversation.reply().startsWith('1\n') && conversation.reply().trim().endsWith('\n30'), 'the count is one reply')
  assert.equal(conversation.state.session.goalPausedAt ?? null, null)

  await host.send(ref, prompt('GOAL keep saying ok'), signal)
  // It finds the tool, calls it, and is answered slowly after that.
  await until(() => fake.seen.filter(({ prompt: text }) => text.startsWith('GOAL ')).length > 2, replyMs, 'the goal set and the turn going on')
  await configure('read-only')
  await until(() => typeof conversation.state.session.goalPausedAt === 'number', replyMs, 'the goal told as paused')
  assert.equal(fake.seen.at(-1)?.sandbox, 'workspace-write')
  await until(isIdle, replyMs, 'the end of the turn')
  // Its own turns would begin at once.
  await new Promise(resolve => setTimeout(resolve, 3_000))
  assert.deepEqual(goalTurns(), [])
  assert.ok(!texts().includes('Goal paused.') && !texts().includes('/goal pause'), texts())
  await conversation.close()
})
