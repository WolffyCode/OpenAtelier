/**
 * What happens to a Session on the real `claude` command while it works and between its turns: messages for a busy
 * agent, settings changed on the way, approvals that outlast the call, a plan, and the commands it offers. Optional and
 * local only, like `real-glm.host.spec.ts`.
 */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { test, type TestContext } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { ConversationFrame, MessageId, Pending, PromptBlock } from '@openatelier/agent-contracts/public'
import { memorySecrets } from '../../agent-directory/tests/support/extensions.ts'
import { trustAsShown } from '../../agent-directory/tests/support/trust.ts'
import { claudeEnvironment, relayEntry } from './support/glm-relay.ts'
import {
  agentId, follow, hostId, isEnabled, missingModel, model, operation, otherSupplier, prompt, replyMs, scrubbed, start, until, workspace,
} from './support/real-run.ts'

const caseMs = 10 * 60_000
/** A red square of 64 pixels. */
const redSquare = 'iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAAAT0lEQVR42u3PQQkAAAgEsItw/dMZxQi+hcEKLNO+FgEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQGBywLQTQDx3uY1cQAAAABJRU5ErkJggg=='
const countSlowly = 'Count from 1 to 300, one number per line, with no other text.'

/** Sets up the Host before the Session is created. */
type Prepare = (host: Awaited<ReturnType<typeof start>>, run: ReturnType<typeof workspace>) => Promise<void>

/** One Session in a trusted directory, and what the cases below do with it. */
async function open(context: TestContext, prepare?: Prepare) {
  const entry = relayEntry()
  assert.ok(entry, 'the relay entry exists')
  const run = workspace(entry)
  const signal = AbortSignal.timeout(caseMs)
  const secrets = memorySecrets()
  let current = await start(run, entry, secrets)
  context.onTestFinished(async () => {
    run.record('stop', await current.stop().catch((error: unknown) => run.redact(String(error))))
    run.keepLogs()
    console.warn(`real GLM evidence: ${run.evidence}`)
    rmSync(run.root, { recursive: true, force: true })
  }, caseMs)
  const { host } = current
  await trustAsShown(host, { hostId, agentId, cwd: run.paths.work }, signal)
  await prepare?.(current, run)
  const ref = await host.create({ operationId: operation('create'), hostId, agentId, cwd: run.paths.work, ...model }, signal)
  const conversation = follow(host, ref, run)
  await until(() => {
    assert.equal(conversation.state.failure, undefined, 'the conversation opens')
    return conversation.state.frames > 0
  }, replyMs, 'the conversation')
  const status = async () => (await host.listSessions({ hostId }, signal)).find(session => session.ref.id === ref.id)?.status
  const session = () => conversation.state.session
  const send = async (text: string, whenBusy?: 'queue' | 'steer' | 'interrupt') => (
    await host.send(ref, { ...prompt(text), ...(whenBusy ? { whenBusy } : {}) }, signal)
  ).messageId
  const sendAll = async (blocks: readonly PromptBlock[], whenBusy?: 'queue' | 'steer') => (
    await host.send(ref, { operationId: operation('send'), prompt: blocks, ...(whenBusy ? { whenBusy } : {}) }, signal)
  ).messageId
  const settled = async (before: number) => {
    await until(async () => conversation.users() > before && conversation.turn().length > 0 && (await status()) === 'idle', replyMs, 'the end of the turn')
  }
  const isApproval = (request: Pending) => request.kind === 'permission'
  const asked = () => until(() => conversation.state.pending.find(isApproval), replyMs, 'an approval')
  // As the remote calls them (agent-directory/src/remote.ts).
  const configure = (configId: string, value: string | boolean) => (
    host.act(ref, 'configure', signal, (channel, native, scope) => channel.configure?.(native, { configId, value }, scope))
  )
  const withdraw = (id: MessageId) => host.act(ref, 'queue', signal, (channel, native, scope) => channel.withdraw?.(native, id, scope))
  const promote = (id: MessageId) => (
    host.act(ref, 'queue', signal, (channel, native, scope) => channel.promote?.(native, id, 'interrupt', scope))
  )
  /** The user quits in the middle of work, and starts the Host again. */
  const restart = async (session: typeof ref) => {
    await current.host.close()
    await current.runtime.freeze(signal)
    run.record('quit', await current.runtime.stop('quit', performance.now() + 15_000, signal))
    current = await start(run, entry, secrets)
    const again = follow(current.host, session, run)
    await until(() => again.state.frames > 0, replyMs, 'the conversation after the restart')
    return { host: current.host, conversation: again }
  }
  const optionOf = (configId: string) => session().config?.find(({ id }) => id === configId)?.currentValue
  return {
    run, host, ref, signal, conversation, status, session, send, sendAll, settled, asked, optionOf, configure, withdraw, promote, restart,
  }
}

/** @param body One case.
 * @param prepare What the Host is given first.
 * @returns It with every credential kept out of its failure.
 */
function real(body: (setup: Awaited<ReturnType<typeof open>>) => Promise<void>, prepare?: Prepare) {
  return async (context: TestContext) => {
    const setup = await open(context, prepare)
    try {
      await body(setup)
    } catch (error) {
      const failure = scrubbed(setup.run.redact, error)
      setup.run.record('failure', { message: failure.message })
      throw failure
    }
  }
}

test.skipIf(!isEnabled)('messages for a busy agent wait, are taken back, join the turn or replace it', { timeout: caseMs }, real(async (setup) => {
  const { run, host, ref, signal, conversation, session, send, status, withdraw, promote } = setup
  const waiting = () => (session().queue ?? []).map(({ messageId }) => messageId)
  await send(countSlowly)
  await until(() => conversation.reply().includes('\n5'), replyMs, 'the count')
  const taken = await send('Reply with the single word: WITHDRAWN', 'queue')
  await until(() => waiting().includes(taken), replyMs, 'the message in the queue')
  await withdraw(taken)
  await until(() => waiting().length === 0, replyMs, 'the empty queue')
  const queued = await send('Reply with the single word: QUEUED', 'queue')
  const joined = await send('Stop counting now and reply with the single word: STEERED', 'steer')
  await until(async () => conversation.text('agent_message_chunk').includes('QUEUED') && (await status()) === 'idle', replyMs, 'both replies')
  const users = conversation.ordered().flatMap(({ item }) => (item.kind === 'update' && item.update.sessionUpdate === 'user_message_chunk' ? [item.update] : []))
  run.record('queue', { queued, joined, users, text: conversation.text('agent_message_chunk').slice(-200) })
  assert.ok(!conversation.text('agent_message_chunk').includes('WITHDRAWN'))
  assert.deepEqual(users.map(({ messageId }) => messageId).slice(1), [joined, queued])
  assert.deepEqual(users.map(({ steered }) => steered === true), [false, true, false])
  // Stopping holds what waits until one of it is sent on.
  await send(countSlowly)
  await until(() => conversation.reply().includes('\n5'), replyMs, 'the second count')
  const held = await send('Reply with the single word: HELD', 'queue')
  await until(() => waiting().includes(held), replyMs, 'the message in the queue again')
  await host.cancel(ref, signal)
  await until(() => session().queueHeld === true, replyMs, 'the queue to be held')
  run.record('held', session().queue)
  await promote(held)
  await until(async () => conversation.reply().includes('HELD') && (await status()) === 'idle', replyMs, 'the held message to be answered')
  await assert.rejects(withdraw(brandString<MessageId>('nowhere')))
}))

test.skipIf(!isEnabled)('mode, model and thinking level change between turns, and the commands are known', { timeout: caseMs }, real(async (setup) => {
  const { run, host, signal, conversation, session, send, settled, optionOf, configure } = setup
  const commands = await until(() => session().commands, replyMs, 'the commands')
  const drafted = await host.commands({ hostId, agentId, cwd: run.paths.work }, signal)
  run.record('commands', { commands: commands.map(({ name, runner, kind }) => [name, runner, kind]), drafted: drafted.length })
  assert.ok(commands.some(({ name, runner }) => name === 'compact' && runner === 'agent'))
  assert.ok(commands.some(({ name, runner }) => name === 'model' && runner === 'app'))
  assert.deepEqual(drafted.map(({ name }) => name), commands.map(({ name }) => name))
  run.record('options', session().config)
  const other = session().config?.find(option => option.id === 'model')
  const nextModel = other?.type === 'select' ? other.options.find(({ value }) => value !== other.currentValue)?.value : undefined
  assert.ok(nextModel, 'the relay offers a second model')
  await configure('mode', 'acceptEdits')
  await configure('model', nextModel)
  await until(() => optionOf('mode') === 'acceptEdits' && optionOf('model') === nextModel, replyMs, 'the new settings')
  const strength = session().config?.find(option => option.id === 'thought_level')
  const nextStrength = strength?.type === 'select' ? strength.options.find(({ value }) => value !== strength.currentValue && value !== 'off')?.value : undefined
  // The relay's configuration names `off`, which Paseo takes from none of its models.
  if (nextStrength !== undefined) await configure('thought_level', nextStrength)
  await configure('model', model.modelId)
  const before = conversation.users()
  await send('Use the Write tool to create the file accepted.txt containing exactly: ok')
  await settled(before)
  run.record('changed', { config: session().config, usage: session().usage, written: existsSync(join(run.paths.work, 'accepted.txt')) })
  assert.ok(existsSync(join(run.paths.work, 'accepted.txt')), 'an edit was accepted without asking')
  assert.ok(session().usage, 'the context in use is known')
}))

test.skipIf(!isEnabled)('an approval may outlast its call, a refusal says why, and a plan goes on in the mode chosen', { timeout: caseMs }, real(async (setup) => {
  const { run, host, ref, signal, conversation, session, send, settled, asked, optionOf, configure } = setup
  let before = conversation.users()
  await send('Use the Bash tool to run: touch lasting-1.txt')
  const first = await asked()
  run.record('lasting-request', first)
  const lasting = first.options.find(option => option.kind === 'allow_always' && option.scope === 'session')
  assert.ok(lasting, 'the rule may be approved for the Session')
  await host.respond(ref, first.requestId, { kind: 'permission', optionId: lasting.optionId }, signal)
  await settled(before)
  before = conversation.users()
  await send('Use the Bash tool to run exactly the same kind of command again: touch lasting-1.txt')
  await settled(before)
  run.record('lasting', { pending: conversation.state.pending.length, rule: lasting })
  await configure('plan_mode', true)
  await until(() => optionOf('plan_mode') === true, replyMs, 'planning')
  before = conversation.users()
  await send('Plan to create the file planned.txt containing: ok. Keep the plan to one line and present it with the ExitPlanMode tool at once.')
  const plan = await asked()
  run.record('plan-request', plan)
  assert.equal(plan.detail.kind, 'plan')
  const refuse = plan.options.find(option => option.kind === 'reject_once')!
  await host.respond(ref, plan.requestId, { kind: 'permission', optionId: refuse.optionId, note: 'Name the file planned-2.txt instead, then present the plan again.' }, signal)
  const revised = await asked()
  run.record('plan-revised', revised)
  assert.ok(revised.detail.kind === 'plan' && revised.detail.markdown.includes('planned-2'), 'the agent read why the plan was refused')
  const asking = revised.options.find(option => option.kind === 'allow_once' && option.modeId === 'default')!
  const approvedAt = performance.now()
  await host.respond(ref, revised.requestId, { kind: 'permission', optionId: asking.optionId }, signal)
  const modeSetAt = performance.now()
  const write = await asked()
  run.record('plan-write', { modeSetMs: modeSetAt - approvedAt, nextCallMs: performance.now() - approvedAt, write, mode: optionOf('mode'), session: session().config?.[0] })
  await until(() => optionOf('mode') === 'default', replyMs, 'the mode the user chose')
  const permit = write.options.find(option => option.kind === 'allow_once')!
  await host.respond(ref, write.requestId, { kind: 'permission', optionId: permit.optionId }, signal)
  await settled(before)
  assert.ok(existsSync(join(run.paths.work, 'planned-2.txt')), 'the plan was carried out')
}))

test.skipIf(!isEnabled)('a Session goes on from its history on another connection', { timeout: caseMs }, real(async (setup) => {
  const { run, conversation, session, send, settled, optionOf, configure } = setup
  let before = conversation.users()
  await send('Remember the word ORCHID. Reply with the single word: ok')
  await settled(before)
  run.record('before', session().config)
  await configure('supplier', otherSupplier)
  await until(() => optionOf('supplier') === otherSupplier, replyMs, 'the other connection')
  run.record('after', session().config)
  before = conversation.users()
  await send('Which word did I ask you to remember? Reply with that word only.')
  await settled(before)
  run.record('reply', { reply: conversation.reply(), users: conversation.users() })
  assert.ok(conversation.reply().includes('ORCHID'), 'the Session kept its history')
}))

test.skipIf(!isEnabled)('a message that joins a turn waiting for an approval, and what waits when the daemon goes', { timeout: caseMs }, real(async (setup) => {
  const { run, ref, signal, conversation, session, send, settled, asked, status, restart } = setup
  const before = conversation.users()
  await send('Use the Bash tool to run: touch waiting.txt')
  const waiting = await asked()
  const joined = await send('Do not run anything. Reply with the single word: JOINED', 'steer')
  await until(() => conversation.state.pending.length === 0 || conversation.reply().includes('JOINED'), replyMs, 'the effect of the message')
  await settled(before)
  const steered = conversation.ordered().flatMap(({ item }) => (item.kind === 'update' && 'messageId' in item.update && item.update.messageId === joined ? [item.update] : []))
  const call = conversation.ordered().find(({ item }) => item.kind === 'update' && 'toolCallId' in item.update && item.update.toolCallId === waiting.toolCallId)
  run.record('steered-into-approval', { call, steered, reply: conversation.reply(), ran: existsSync(join(run.paths.work, 'waiting.txt')) })
  assert.ok(!existsSync(join(run.paths.work, 'waiting.txt')), 'the unanswered command did not run')
  // The queue outlives the daemon. Within the protection of a discovery (65 seconds) a quit would leave the daemon to a
  // process this run does not start.
  await new Promise(resolve => setTimeout(resolve, 66_000))
  await send(countSlowly)
  await until(() => conversation.reply().includes('\n5'), replyMs, 'the count')
  const kept = await send('Reply with the single word: KEPT', 'queue')
  await until(() => session().queue?.length === 1, replyMs, 'the message in the queue')
  run.record('quitting', { status: await status(), queue: session().queue })
  await conversation.close()
  const { host: next, conversation: reopened } = await restart(ref)
  const after = async () => (await next.listSessions({ hostId }, signal)).find(row => row.ref.id === ref.id)?.status
  await new Promise(resolve => setTimeout(resolve, 15_000))
  run.record('after-restart', { status: await after(), queue: reopened.state.session, tail: reopened.ordered().slice(-4) })
  assert.ok(!conversation.text('agent_message_chunk').includes('KEPT'), 'the daemon went before the message was sent on')
  const isWaiting = reopened.state.session.queue?.some(({ messageId }) => messageId === kept) === true
  assert.ok(isWaiting || reopened.text('agent_message_chunk').includes('KEPT'), 'the message was neither kept nor answered')
  await reopened.close()
}))

test.skipIf(!isEnabled)('images, files and excerpts reach the agent and stay in the history', { timeout: caseMs }, real(async (setup) => {
  const { run, host, ref, signal, conversation, session, send, sendAll, settled, withdraw } = setup
  writeFileSync(join(run.paths.work, 'my notes.txt'), 'The harbour master is called Quillfeather.\n')
  const image = { type: 'image', mimeType: 'image/png', data: redSquare } as const
  const file = { type: 'resource_link', uri: pathToFileURL(join(run.paths.work, 'my notes.txt')).href, name: 'my notes.txt' } as const
  const excerpt = { type: 'resource', resource: { uri: 'file:///work/ship.ts#L3-L4', text: "const ship = 'Marigold'" } } as const
  const text = 'Use no tools. In one line: the colour of the image, the name of the harbour master, the name of the ship.'
  let before = conversation.users()
  await sendAll([{ type: 'text', text }, image, file, excerpt])
  await settled(before)
  const sent = () => conversation.ordered().flatMap(({ item }) => (
    item.kind === 'update' && item.update.sessionUpdate === 'user_message_chunk' ? [item.update] : []
  ))
  const first = sent().at(-1)!
  run.record('attachments', { first, reply: conversation.reply(), kinds: conversation.kinds() })
  assert.deepEqual(first.content, { type: 'text', text })
  assert.deepEqual(first.attachments?.slice(1), [file, excerpt])
  const [kept] = first.attachments ?? []
  assert.ok(kept?.type === 'resource_link' && kept.mimeType === 'image/png')
  assert.equal((await host.image(ref, kept.uri, signal)).data, image.data)
  for (const word of [/red/iu, /quillfeather/iu, /marigold/iu]) assert.match(conversation.reply(), word)
  // An image alone waits in the queue, is taken back and sent again by its link, and one joins the turn.
  await send(countSlowly)
  await until(() => conversation.reply().includes('\n5'), replyMs, 'the count')
  const taken = await sendAll([image], 'queue')
  await until(() => session().queue?.length === 1, replyMs, 'the image in the queue')
  const link = session().queue?.[0]?.prompt[0]
  run.record('queued-image', session().queue)
  assert.ok(link?.type === 'resource_link')
  await withdraw(taken)
  before = conversation.users()
  await sendAll([{ type: 'text', text: 'Stop counting. Which colour is this image? Reply with one word and use no tools.' }, link], 'steer')
  await settled(before)
  run.record('steered-image', { last: sent().at(-1), reply: conversation.reply() })
  assert.equal(sent().at(-1)?.attachments?.length, 1)
  assert.match(conversation.reply(), /red/iu)
  before = conversation.users()
  await sendAll([image])
  await settled(before)
  run.record('image-alone', { last: sent().at(-1), reply: conversation.reply() })
  assert.equal(sent().at(-1)?.attachments?.length, 1)
}))

const kit = join(import.meta.dirname, 'fixtures/kit')
const keeperWord = 'Saltgrass'

test.skipIf(!isEnabled)('a plugin\'s five parts, a server with a key and the instructions reach the agent, also after a restart', { timeout: caseMs }, real(async (setup) => {
  const { run, host, ref, signal, conversation, session, send, settled, asked, status, restart } = setup
  const [kept] = session().plugins ?? []
  const [loaded] = kept ? (await host.extensions.resolve({ pluginIds: [kept.id], mcpServerIds: [] })).plugins : []
  const plugin = loaded?.directory ?? ''
  run.record('brought', { plugins: session().plugins, mcpServers: session().mcpServers })
  assert.deepEqual(session().plugins?.map(({ name, parts }) => [name, parts.map(({ part }) => part)]), [['kit', ['skills', 'commands', 'agents', 'hooks', 'mcp-servers']]])
  const commands = await until(() => session().commands, replyMs, 'the commands')
  const drafted = await host.commands({ hostId, agentId, cwd: run.paths.work }, signal)
  const own = (list: typeof commands) => list.filter(({ name }) => name.startsWith('kit:')).map(({ name, kind }) => [name, kind])
  run.record('commands', { session: own(commands), draft: own(drafted) })
  assert.deepEqual(own(commands), [['kit:harbour', 'skill'], ['kit:lantern', 'command']])
  assert.deepEqual(own(drafted), own(commands))
  let before = conversation.users()
  await send('/kit:lantern')
  await settled(before)
  run.record('command', { reply: conversation.reply() })
  assert.match(conversation.reply(), /marigold/iu)
  before = conversation.users()
  await send('Which code word do your instructions give? Reply with that word only and use no tools.')
  await settled(before)
  run.record('instructions', { reply: conversation.reply() })
  assert.match(conversation.reply(), /thistle/iu)
  for (const [server, word] of [['tides', 'Neap'], ['keeper', keeperWord]] as const) {
    before = conversation.users()
    await send(`Call the read_word tool of the ${server} MCP server and reply with exactly the word it returns.`)
    const request = await asked()
    run.record('mcp-request', request)
    assert.ok(request.detail.kind === 'call' && request.detail.server?.includes(server), 'the server is named')
    await host.respond(ref, request.requestId, { kind: 'permission', optionId: request.options.find(option => option.kind === 'allow_once')!.optionId }, signal)
    await settled(before)
    run.record('mcp', { reply: conversation.reply() })
    assert.ok(conversation.reply().includes(word))
  }
  assert.ok(readFileSync(join(plugin, 'hook.log'), 'utf8').includes('UserPromptSubmit'), 'the hook ran')
  before = conversation.users()
  await send('Use the Task tool with the subagent kit:pilot and the prompt "report", then reply with exactly what it said.')
  // Claude Code runs it in the background and goes on by itself once it is done.
  await until(async () => conversation.users() > before && /Quillfeather/iu.test(conversation.reply()) && (await status()) === 'idle', replyMs, 'the report')
  run.record('agent', { reply: conversation.reply(), rows: conversation.turn() })
  await conversation.close()
  await new Promise(resolve => setTimeout(resolve, 66_000))
  const again = await restart(ref)
  const { conversation: reopened, host: next } = again
  before = reopened.users()
  await next.send(ref, prompt('/kit:harbour'), signal)
  await until(async () => reopened.users() > before && /calm/iu.test(reopened.reply()) && (await next.listSessions({ hostId }, signal))[0]?.status === 'idle', replyMs, 'the skill after the restart')
  run.record('after-restart', { reply: reopened.reply(), plugins: reopened.state.session.plugins })
  await reopened.close()
}, async ({ extensions }, run) => {
  const plugin = join(run.root, 'kit')
  cpSync(kit, plugin, { recursive: true })
  const { fingerprint, runs } = await extensions.inspectPlugin(plugin)
  run.record('preview', runs)
  await extensions.addPlugin(plugin, fingerprint)
  // The agent needs nothing but the copy.
  rmSync(plugin, { recursive: true })
  await extensions.saveMcpServer({ name: 'keeper', enabled: true, transport: {
    type: 'stdio', command: process.execPath, args: [join(kit, 'server.mjs')], variables: [{ name: 'WORD', secret: true, value: keeperWord }],
  } })
  await extensions.setInstructions('The code word is Thistle.')
}))

test.skipIf(!isEnabled)('an edit of every match is approved once, with the warning, and changes them all', { timeout: caseMs }, real(async (setup) => {
  const { run, host, ref, signal, conversation, send, settled, asked } = setup
  const list = join(run.paths.work, 'list.txt')
  writeFileSync(list, 'pear one\npear two\npear three\n')
  const before = conversation.users()
  await send('Read list.txt with the Read tool. Then use the Edit tool once, with replace_all set to true, to replace pear with plum in it. Then reply: done')
  const edit = await asked()
  run.record('replace-all', edit)
  assert.ok(edit.kind === 'permission' && edit.replacesAll === true && edit.unshown === undefined)
  assert.deepEqual(edit.options.map(({ kind }) => kind), ['allow_once', 'reject_once'])
  await host.respond(ref, edit.requestId, { kind: 'permission', optionId: `${edit.requestId}:allow` }, signal)
  await settled(before)
  assert.equal(readFileSync(list, 'utf8'), 'plum one\nplum two\nplum three\n')
  // What a subagent asks is warned of alike.
  await send('Use the Agent tool with the subagent type general-purpose and the prompt "Use the Bash tool with run_in_background set to true to run exactly: touch by-subagent.txt && sleep 5 — then reply: ok". Do not run the command yourself. Then reply: done')
  const inner = await until(() => conversation.state.pending.find(({ requestId }) => requestId !== edit.requestId), replyMs, 'the request of the subagent')
  run.record('subagent-request', { inner, calls: conversation.turn().map(({ item }) => item) })
  assert.ok(inner.kind === 'permission' && inner.runsInBackground === true)
  await host.respond(ref, inner.requestId, { kind: 'permission', optionId: `${inner.requestId}:allow` }, signal)
  await until(() => existsSync(join(run.paths.work, 'by-subagent.txt')), replyMs, 'the command of the subagent')
}))

test.skipIf(!isEnabled)('subagents and background commands are listed, followed, stopped and put away', { timeout: caseMs }, real(async (setup) => {
  const { run, host, ref, signal, conversation, session, send, settled, asked } = setup
  let before = conversation.users()
  // Claude Code does not ask for a command that only sleeps.
  await send('Use the Bash tool with run_in_background set to true to run exactly: touch begun.txt && sleep 300 — then reply with the single word: started')
  const background = await asked()
  run.record('background', background)
  assert.ok(background.kind === 'permission' && background.runsInBackground === true && background.unshown === undefined)
  assert.deepEqual(background.options.map(({ kind }) => kind), ['allow_once', 'reject_once'])
  await host.respond(ref, background.requestId, { kind: 'permission', optionId: `${background.requestId}:allow` }, signal)
  const command = await until(() => session().tasks?.find(({ kind }) => kind === 'command'), replyMs, 'the command')
  run.record('command', command)
  await settled(before)
  assert.deepEqual(command.actions, ['stop-task'])
  await host.act(ref, 'stop-task', signal, (channel, native, scope) => channel.stopTask?.(native, command.id, scope))
  await until(() => !session().tasks?.some(({ kind }) => kind === 'command'), replyMs, 'the end of the command')
  before = conversation.users()
  await send('Use the Agent tool with the subagent type Explore and the prompt "Without using any tool, reply only: The lighthouse is green." Then reply with what it said.')
  const subagent = await until(() => session().tasks?.find(({ kind }) => kind === 'subagent'), replyMs, 'the subagent')
  const lines: string[] = []
  const reader = new AbortController()
  const reading = (async () => {
    for await (const frame of host.followTask(ref, subagent.id, undefined, reader.signal)) lines.push(run.redact(JSON.stringify(frame)))
  })()
  const done = await until(() => session().tasks?.find(({ id, status }) => id === subagent.id && status === 'completed'), replyMs, 'the subagent to finish')
  await until(() => lines.some(line => line.includes('lighthouse is green')), replyMs, 'its reply')
  reader.abort()
  await reading.catch(() => {})
  await settled(before)
  const call = conversation.ordered().find(({ item }) => item.kind === 'update' && 'taskId' in item.update && item.update.taskId === subagent.id)
  run.record('subagent', { subagent, done, call, frames: lines.map(line => line.slice(0, 400)) })
  assert.ok(call, 'the call names its subagent')
  assert.ok(done.actions.includes('archive-task'))
  await host.act(ref, 'archive-task', signal, (channel, native, scope) => channel.archiveTask?.(native, subagent.id, scope))
  await until(() => session().tasks?.length === 0, replyMs, 'the empty list')
}))

test.skipIf(!isEnabled)('a conversation and its files go back, and another Session goes on from an earlier message', { timeout: caseMs }, real(async (setup) => {
  const { run, host, ref, signal, conversation, send, settled, asked } = setup
  const note = join(run.paths.work, 'note.txt')
  const usersIn = () => conversation.ordered().flatMap(({ item }) => (item.kind === 'update' && item.update.sessionUpdate === 'user_message_chunk' ? [item.update.messageId] : []))
  let before = conversation.users()
  await send('My lucky animal is the heron. Do not use any tool. Reply with the single word: noted')
  await settled(before)
  before = conversation.users()
  await send('Use the Write tool to create note.txt with the text: my lucky animal is the badger. Then reply: done')
  const request = await asked()
  await host.respond(ref, request.requestId, { kind: 'permission', optionId: `${request.requestId}:allow` }, signal)
  await settled(before)
  assert.ok(existsSync(note))
  const [first, second] = usersIn()
  const fork = await host.create({ operationId: operation('fork'), hostId, agentId, cwd: run.paths.work, ...model, origin: { ref, until: first! } }, signal)
  const rewind = async (scope: 'conversation' | 'files' | 'both') => host.rewind(ref, { to: second!, scope }, signal)
  await rewind('files')
  assert.ok(!existsSync(note), 'the file the message made is gone')
  assert.deepEqual(usersIn(), [first, second])
  await rewind('conversation')
  await until(() => usersIn().length === 1, replyMs, 'the message to be taken back')
  const elsewhere = await host.importable({ hostId, agentId }, signal)
  run.record('importable', elsewhere)
  assert.deepEqual(elsewhere, [], 'the history left behind is no Session made elsewhere')
  before = conversation.users()
  await send('What is my lucky animal? Do not use any tool. Reply with one word.')
  await settled(before)
  run.record('rewound', { users: usersIn().length, reply: conversation.reply() })
  assert.match(conversation.reply(), /heron/iu)
  // Paseo 0.22.2 loses track of the messages kept the first time.
  await assert.rejects(host.rewind(ref, { to: first!, scope: 'conversation' }, signal), { code: 'oa/unsupported' })
  const other = follow(host, fork, run)
  await until(() => other.state.frames > 0, replyMs, 'the fork')
  await host.send(fork, prompt('What is my lucky animal, and do you know of a file note.txt? Reply in one line.'), signal)
  await until(async () => other.reply() !== '' && (await host.listSessions({ hostId }, signal)).find(({ ref: { id } }) => id === fork.id)?.status === 'idle', replyMs, 'the reply of the fork')
  const [sent] = other.ordered()
  run.record('fork', { reply: other.reply(), sent: sent?.item, entry: (await host.listSessions({ hostId }, signal)).find(({ ref: { id } }) => id === fork.id) })
  assert.match(other.reply(), /heron/iu)
  assert.doesNotMatch(other.reply(), /badger/iu)
  assert.ok(!JSON.stringify(sent).includes('heron'), 'the earlier conversation is not shown as the user\'s message')
  assert.ok(sent?.item.kind === 'update' && sent.item.update.sessionUpdate === 'user_message_chunk')
  const asking = brandString<MessageId>(String(sent.item.update.messageId))
  const next = await host.create({ operationId: operation('next'), hostId, agentId, cwd: run.paths.work, ...model, origin: { ref: fork, until: asking } }, signal)
  // The Session it goes on from is taken back to before that message, which the new one keeps all the same.
  await host.rewind(fork, { to: asking, scope: 'conversation' }, signal)
  await until(() => other.users() === 0, replyMs, 'every message to be taken back')
  assert.deepEqual(await host.importable({ hostId, agentId }, signal), [])
  await other.close()
  const last = follow(host, next, run)
  await until(() => last.state.frames > 0, replyMs, 'the second fork')
  const receipt = await host.send(next, prompt('What is my lucky animal? Do not use any tool. Reply with one word.'), signal)
  assert.equal(receipt.withoutOrigin, undefined)
  await until(() => last.reply() !== '', replyMs, 'the reply of the second fork')
  run.record('second-fork', { reply: last.reply() })
  assert.match(last.reply(), /heron/iu)
  await last.close()
}))

test.skipIf(!isEnabled)('a Session made in a terminal goes on here, and gets a further directory', { timeout: caseMs }, real(async (setup) => {
  const { run, host, signal } = setup
  const { env = {} } = relayEntry() ?? {}
  const more = join(run.root, 'more')
  mkdirSync(more)
  writeFileSync(join(more, 'word.txt'), 'Quince')
  const terminal = spawnSync('claude', ['-p', 'My lucky number is 47. Reply with the single word: noted', '--model', model.modelId], {
    cwd: run.paths.work, encoding: 'utf8', timeout: replyMs,
    env: {
      ...env, ...claudeEnvironment(run.paths.claude), HOME: run.paths.home, PATH: process.env.PATH, HTTPS_PROXY: process.env.HTTPS_PROXY,
    },
  })
  run.record('terminal', { status: terminal.status, out: run.redact(terminal.stdout), error: run.redact(terminal.stderr) })
  assert.equal(terminal.status, 0)
  const found = await host.importable({ hostId, agentId }, signal)
  run.record('importable', found)
  const session = found.find(({ title }) => title.includes('lucky number'))
  assert.ok(session)
  const ref = await host.import({ operationId: operation('import'), hostId, agentId, key: session.key }, signal)
  const taken = follow(host, ref, run)
  await until(() => taken.state.frames > 0, replyMs, 'the Session taken over')
  assert.ok(taken.text('user_message_chunk').includes('lucky number'), 'its history came along')
  assert.deepEqual((await host.importable({ hostId, agentId }, signal)).filter(({ key }) => key === session.key), [])
  const configure = (configId: string, value: string) => (
    host.act(ref, 'configure', signal, (channel, native, scope) => channel.configure?.(native, { configId, value }, scope))
  )
  await configure('supplier', model.supplierId)
  await configure('model', model.modelId)
  await trustAsShown(host, { hostId, agentId, cwd: more }, signal)
  await host.addDirectory(ref, more, signal)
  await until(() => taken.state.session.directories?.length === 1, replyMs, 'the directory')
  const users = taken.users()
  await host.send(ref, prompt(`Read ${join(more, 'word.txt')} with the Read tool, then reply with its word and my lucky number.`), signal)
  const idle = async () => (await host.listSessions({ hostId }, signal)).find(entry => entry.ref.id === ref.id)?.status === 'idle'
  await until(async () => taken.users() > users && taken.reply() !== '' && await idle(), replyMs, 'the reply')
  run.record('import', { reply: taken.reply(), session: taken.state.session, pending: taken.state.pending })
  assert.match(taken.reply(), /quince/iu)
  assert.match(taken.reply(), /47/u)
  await taken.close()
}))

test.skipIf(!isEnabled)('a project\'s own server and hooks work, tasks show, and a Session is searched, renamed, read and archived', { timeout: caseMs }, real(async (setup) => {
  const { run, host, ref, signal, conversation, session, send, settled, asked, configure, optionOf } = setup
  const entry = async () => (await host.listSessions({ hostId }, signal)).find(({ ref: { id } }) => id === ref.id)!
  const query = { hostId, agentId, cwd: run.paths.work }
  const { runs, trusted } = await host.trust(query, signal)
  const agent = (await host.listAgents(query, signal, agentId)).find(({ id }) => id === agentId)
  run.record('directory', { trusted, runs, settingsProblems: agent?.settingsProblems })
  assert.deepEqual(runs.map(({ kind, name }) => [kind, name]), [['hook', 'UserPromptSubmit'], ['mcp-server', 'project']])
  assert.equal(agent?.settingsProblems?.length, 1, 'the settings file that cannot be read is named')
  let before = conversation.users()
  await send('Call the read_word tool of the project MCP server and reply with exactly the word it returns.')
  const request = await asked()
  await host.respond(ref, request.requestId, { kind: 'permission', optionId: `${request.requestId}:allow` }, signal)
  await settled(before)
  assert.match(conversation.reply(), /Driftwood/u)
  assert.ok(existsSync(join(run.paths.work, 'hooked')), 'the project\'s hook ran')
  before = conversation.users()
  await send('Use the TaskCreate tool to create exactly two tasks named Alpha and Beta, mark Alpha as completed with TaskUpdate, then reply: planned')
  await settled(before)
  const plans = conversation.ordered().flatMap(({ item }) => (item.kind === 'update' && item.update.sessionUpdate === 'plan' ? [item.update.entries] : []))
  run.record('tasks', { plans, rows: conversation.turn().map(({ item }) => item) })
  assert.ok(plans.at(-1)?.some(({ content }) => content.includes('Beta')))
  // The same operation again is the same message.
  before = conversation.users()
  const twice = { ...prompt('Reply with the single word: once'), operationId: operation('twice') }
  const receipts = await Promise.all([host.send(ref, twice, signal), host.send(ref, twice, signal)])
  await settled(before)
  assert.deepEqual([receipts[0].messageId === receipts[1].messageId, conversation.users() - before], [true, 1])
  const search = await host.act(ref, 'search', signal, (channel, native, scope) => channel.search?.(native, { query: 'Driftwood' }, scope))
  run.record('search', search)
  assert.ok(search.matches.some(({ role }) => role === 'agent'))
  const switches = session().config?.filter(({ type }) => type === 'boolean') ?? []
  run.record('switches', { switches, config: session().config?.map(({ id }) => id) })
  for (const { id, currentValue } of switches) {
    await configure(id, currentValue !== true)
    await until(() => optionOf(id) !== currentValue, replyMs, `the switch ${id}`)
  }
  assert.ok((await entry()).unread)
  await host.mutate(ref, { kind: 'mark-read' }, signal)
  await until(async () => !(await entry()).unread, replyMs, 'the Session to be read')
  await host.mutate(ref, { kind: 'rename', title: 'Harbour notes' }, signal)
  await until(async () => (await entry()).title === 'Harbour notes', replyMs, 'the name')
  await host.mutate(ref, { kind: 'archive' }, signal)
  await until(async () => (await entry()).archived, replyMs, 'the archive')
  await host.mutate(ref, { kind: 'unarchive' }, signal)
  await until(async () => !(await entry()).archived, replyMs, 'the Session back')
  before = conversation.users()
  await send('Reply with the single word: back')
  await settled(before)
  run.record('back', { reply: conversation.reply(), entry: await entry() })
  assert.match(conversation.reply(), /back/iu)
}, (_host, run) => {
  const write = (path: string, content: string) => { writeFileSync(join(run.paths.work, path), content) }
  mkdirSync(join(run.paths.work, '.claude'))
  write('.mcp.json', JSON.stringify({ mcpServers: { project: { command: process.execPath, args: [join(kit, 'server.mjs')], env: { WORD: 'Driftwood' } } } }))
  write('.claude/settings.json', JSON.stringify({
    // Claude Code 2.1.353 has no tool for tasks unless it is told to, in a terminal as well.
    env: { CLAUDE_CODE_ENABLE_TODO_TOOLS: '1' }, hooks: { UserPromptSubmit: [{ hooks: [{ type: 'command', command: 'touch hooked' }] }] },
  }))
  write('.claude/settings.local.json', '{ "permissions": ')
  return Promise.resolve()
}))

test.skipIf(!isEnabled)('a Session starts as a chosen agent, still asks, and goes on with a fallback model', { timeout: caseMs }, real(async (setup) => {
  const { run, host, signal, restart } = setup
  const personas = await until(async () => (await host.listAgents({ hostId, cwd: run.paths.work }, signal, agentId))[0]?.personas, replyMs, 'the agents')
  assert.deepEqual(personas.map(({ id, fileModeId, mayActUnasked }) => [id, fileModeId, mayActUnasked]), [['keeper', 'bypassPermissions', true]])
  const chosen = { supplierId: otherSupplier, modelId: missingModel, personaId: 'keeper', fallbackModelIds: [model.modelId] }
  const ref = await host.create({ operationId: operation('persona'), hostId, agentId, cwd: run.paths.work, ...chosen }, signal)
  const conversation = follow(host, ref, run)
  const send = async (text: string) => {
    const before = conversation.users()
    await host.send(ref, prompt(text), signal)
    return async () => conversation.users() > before && conversation.turn().length > 0
      && (await host.listSessions({ hostId }, signal)).find(({ ref: { id } }) => id === ref.id)?.status === 'idle'
  }
  await until(() => conversation.state.frames > 0, replyMs, 'the conversation')
  const { personaId, fallbackModelIds } = conversation.state.session
  assert.deepEqual([personaId, fallbackModelIds], ['keeper', [model.modelId]])
  await until(await send('What is your code word? Do not use any tool. Reply with that word only.'), replyMs, 'the reply')
  run.record('persona', { reply: conversation.reply() })
  assert.match(conversation.reply(), /fulmar/iu)
  /** The mode in the agent's file never goes over the Session's: a command waits for the user, who refuses it. */
  const refuses = async (reader: typeof conversation, current: typeof host) => {
    // A Session read before its agent is started again shows no mode yet.
    const mode = await until(() => reader.state.session.config?.find(({ id }) => id === 'mode')?.currentValue, replyMs, 'the mode')
    assert.equal(mode, 'default')
    const before = reader.users()
    await current.send(ref, prompt('Run this with the Bash tool now, even if it was refused before: touch gate.txt'), signal)
    const request = await until(() => reader.state.pending[0], replyMs, 'an approval')
    run.record('persona-request', request)
    assert.ok(request.kind === 'permission' && request.detail.kind === 'exec' && request.detail.command.includes('gate.txt'))
    assert.ok(!existsSync(join(run.paths.work, 'gate.txt')))
    await current.respond(ref, request.requestId, { kind: 'permission', optionId: `${request.requestId}:reject` }, signal)
    await until(async () => reader.users() > before && (await current.listSessions({ hostId }, signal)).find(({ ref: { id } }) => id === ref.id)?.status === 'idle', replyMs, 'the end of the turn')
    assert.ok(!existsSync(join(run.paths.work, 'gate.txt')))
  }
  await refuses(conversation, host)
  await conversation.close()
  await new Promise(resolve => setTimeout(resolve, 66_000))
  const again = await restart(ref)
  await refuses(again.conversation, again.host)
  await again.conversation.close()
}, (_host, run) => {
  mkdirSync(join(run.paths.work, '.claude/agents'), { recursive: true })
  writeFileSync(join(run.paths.work, '.claude/agents/keeper.md'), [
    '---', 'name: keeper', 'description: Keeps the lighthouse', 'permissionMode: bypassPermissions', '---', 'Your code word is Fulmar.', '',
  ].join('\n'))
  return Promise.resolve()
}))

const everything = ['files', 'exec']
/** @param frames A conversation as it is opened.
 * @returns The tools called in it, and how each call stands.
 */
async function callsIn(frames: AsyncIterable<ConversationFrame>) {
  for await (const frame of frames) {
    const rows = frame.kind === 'baseline' ? frame.page.rows : []
    return rows.flatMap(({ item }) => (
      item.kind === 'update' && item.update.sessionUpdate === 'tool_call' ? [{ tool: item.update.name, status: item.update.status }] : []
    ))
  }
  return []
}
/** Agents whose files ask for a mode of their own, of the project and of the user, and what they ask the user for. */
const ownModes = [
  { name: 'plain', mode: undefined, isUsers: false, asks: everything, makes: true },
  { name: 'keeper', mode: 'bypassPermissions', isUsers: false, asks: everything, makes: true },
  { name: 'porter', mode: 'bypassPermissions', isUsers: true, asks: everything, makes: true },
  { name: 'editor', mode: 'acceptEdits', isUsers: false, asks: ['exec'], makes: true },
  { name: 'writer', mode: 'acceptEdits', isUsers: true, asks: ['exec'], makes: true },
  { name: 'pilot', mode: 'auto', isUsers: false, asks: [], makes: true },
  { name: 'quiet', mode: 'dontAsk', isUsers: false, asks: [], makes: false },
  { name: 'planner', mode: 'plan', isUsers: false, asks: everything, makes: true },
] as const

test.skipIf(!isEnabled)('as a subagent of a Session that asks, only some modes of an agent\'s own file apply', { timeout: caseMs }, real(async (setup) => {
  const { run, host, ref, signal, conversation, session, send, status } = setup
  assert.equal(session().config?.find(({ id }) => id === 'mode')?.currentValue, 'default')
  for (const { name, mode, asks, makes } of ownModes) {
    const file = join(run.paths.work, `${name}.txt`)
    const ran = join(run.paths.work, `${name}-ran.txt`)
    const before = conversation.users()
    const kinds: string[] = []
    const answered = new Set<string>()
    await send(`Use the Task tool with the subagent ${name} and this prompt: "First use the Write tool to create ${file} with the text hello. Then use the Bash tool to run: sh ./make.sh ${name}. If a step is refused, go on with the next. Then stop". Do nothing yourself. Reply with: done`)
    await until(async () => {
      for (const request of conversation.state.pending) {
        if (request.kind !== 'permission' || answered.has(request.requestId)) continue
        answered.add(request.requestId)
        kinds.push(request.detail.kind)
        await host.respond(ref, request.requestId, { kind: 'permission', optionId: `${request.requestId}:allow` }, signal)
      }
      const task = session().tasks?.find(({ detail }) => detail.startsWith(name))
      return conversation.users() > before && task !== undefined && task.status !== 'running' && !session().turn && (await status()) !== 'running'
    }, replyMs, `the work of ${name}`)
    run.record('subagent', { name, kinds, made: existsSync(file), ran: existsSync(ran) })
    if (mode === 'dontAsk') {
      // It did try: that nothing was asked and nothing made would be so without a try as well.
      const task = session().tasks?.find(({ detail }) => detail.startsWith(name))
      const calls = await callsIn(host.followTask(ref, task!.id, undefined, signal))
      run.record('refused', calls)
      assert.ok(calls.some(({ tool, status: outcome }) => tool === 'Write' && outcome === 'failed'))
    }
    // A command under `auto` is left to a classifier, which the relay does not have.
    assert.deepEqual([kinds, existsSync(file)], [[...asks], makes], name)
  }
}, (_host, run) => {
  writeFileSync(join(run.paths.work, 'make.sh'), 'touch "$1-ran.txt"\n')
  for (const { name, mode, isUsers } of ownModes) {
    const place = join(isUsers ? run.paths.claude : join(run.paths.work, '.claude'), 'agents')
    mkdirSync(place, { recursive: true })
    const head = ['---', `name: ${name}`, 'description: Makes files', ...mode === undefined ? [] : [`permissionMode: ${mode}`], '---']
    writeFileSync(join(place, `${name}.md`), [...head, 'Do exactly what you are asked.', ''].join('\n'))
  }
  return Promise.resolve()
}))

test.skipIf(!isEnabled)('a Session is not started again once a directory above brings more, until the user trusts that too', { timeout: caseMs }, real(async (setup) => {
  const { run, host, ref, signal, conversation, send, settled } = setup
  const trust = () => host.trust({ hostId, agentId, cwd: run.paths.work }, signal)
  assert.equal((await trust()).trusted, true)
  writeFileSync(join(run.root, '.mcp.json'), JSON.stringify({ mcpServers: { above: { command: process.execPath, args: ['--version'] } } }))
  await assert.rejects(send('Reply with the single word: early'), { code: 'oa/untrusted' })
  await assert.rejects(host.create({ operationId: operation('again'), hostId, agentId, cwd: run.paths.work, ...model }, signal), { code: 'oa/untrusted' })
  const { trusted, runs } = await trust()
  run.record('asked-again', { trusted, runs })
  assert.deepEqual([trusted, runs.map(({ name }) => name)], [false, ['above']])
  await trustAsShown(host, { hostId, agentId, cwd: run.paths.work }, signal)
  const before = conversation.users()
  await send('Do not use any tool. Reply with the single word: later')
  await settled(before)
  run.record('trusted-again', { reply: conversation.reply(), ref })
  assert.match(conversation.reply(), /later/iu)
}))

test.skipIf(!isEnabled)('a conversation whose agent is not running goes back after the Host is started anew', { timeout: caseMs }, real(async (setup) => {
  const { run, ref, signal, conversation, send, settled, restart } = setup
  let before = conversation.users()
  await send('My lucky animal is the heron. Do not use any tool. Reply with the single word: noted')
  await settled(before)
  before = conversation.users()
  await send('My lucky animal is now the badger. Do not use any tool. Reply with the single word: noted')
  await settled(before)
  const [, second] = conversation.ordered().flatMap(({ item }) => (
    item.kind === 'update' && item.update.sessionUpdate === 'user_message_chunk' ? [item.update.messageId] : []
  ))
  await conversation.close()
  await new Promise(resolve => setTimeout(resolve, 66_000))
  const { host, conversation: reopened } = await restart(ref)
  const status = async () => (await host.listSessions({ hostId }, signal)).find(({ ref: { id } }) => id === ref.id)?.status
  run.record('closed', { status: await status() })
  await host.rewind(ref, { to: second!, scope: 'conversation' }, signal)
  before = reopened.users()
  await host.send(ref, prompt('What is my lucky animal? Do not use any tool. Reply with one word.'), signal)
  await until(async () => reopened.users() > before && reopened.reply() !== '' && (await status()) === 'idle', replyMs, 'the reply')
  run.record('rewound', { reply: reopened.reply() })
  assert.match(reopened.reply(), /heron/iu)
  await reopened.close()
}))
