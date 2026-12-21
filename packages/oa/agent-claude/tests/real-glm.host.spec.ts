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
import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'vitest'
import type { Answer, Row } from '@openatelier/agent-contracts/public'
import { trustAsShown } from '../../agent-directory/tests/support/trust.ts'
import { redactor, type RelayEntry, relayEntry } from './support/glm-relay.ts'
import {
  agentId, follow, hostId, isEnabled, model, operation, prompt, readJson, replyMs, restartMs, scrubbed, start, until, workspace,
} from './support/real-run.ts'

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
    await trustAsShown(host, { hostId, agentId, cwd: run.paths.work }, signal)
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
    await trustAsShown(current.host, { hostId, agentId, cwd: run.paths.work }, signal)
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
    const calls = kept.flatMap(({ item }) => (item.kind === 'update' && item.update.sessionUpdate === 'tool_call' ? [item.update.outcome] : []))
    assert.deepEqual(calls, ['cancelled'])
    assert.ok(!existsSync(join(run.paths.work, 'waiting.txt')), 'the waiting command never ran')
    const before = resumed.users()
    await host.send(ref, prompt('Leave that command. Do not use any tool. Reply with the single word: back'), signal)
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
