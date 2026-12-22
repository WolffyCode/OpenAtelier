/**
 * What can be changed and sent while a Codex Session runs, on the real `codex` command against the scripted model:
 * the `/` list, the model and the effort between turns, a message queued behind a turn, one that interrupts it, the
 * plan switch with the plan approved, and the token usage. Optional and local only, like real-codex.host.spec.ts.
 */
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { rmSync } from 'node:fs'
import { test } from 'vitest'
import type { ConfigOption } from '@openatelier/agent-contracts/public'
import { trustAsShown } from '../../agent-directory/tests/support/trust.ts'
import { fakeResponses } from './support/fake-responses.ts'
import {
  agentId, follow, hostId, isEnabled, model, operation, prepareCodex, prompt, replyMs, start, until, workspace,
} from './support/real-codex-run.ts'

const optionValue = (options: readonly ConfigOption[] | undefined, id: string) => options?.find(option => option.id === id)?.currentValue

test.skipIf(!isEnabled)('the list, the model, the effort, the queue, an interruption and a plan work on the real codex command', { timeout: 10 * 60_000 }, async () => {
  const run = workspace()
  const { paths } = run
  const key = `fake-${randomBytes(8).toString('hex')}`
  const fake = await fakeResponses([key])
  prepareCodex(run, fake.port)
  const signal = AbortSignal.timeout(10 * 60_000)
  let first: Awaited<ReturnType<typeof start>> | undefined
  try {
    first = await start(run, key, fake.port, `relay-${randomBytes(8).toString('hex')}`)
    const { host } = first
    await trustAsShown(host, { hostId, agentId, cwd: paths.work }, signal)
    // 1. The `/` list: what OpenAtelier does itself, with what the daemon reports, such as compact and the skills.
    const commands = await host.commands({ hostId, agentId, cwd: paths.work }, signal)
    const names = commands.map(({ name }) => name)
    for (const name of ['plan', 'model', 'permissions', 'new', 'compact']) assert.ok(names.includes(name), `${name} in ${names.join(', ')}`)
    assert.ok(commands.some(({ kind }) => kind === 'skill'), 'the skills are listed')
    const ref = await host.create({ operationId: operation('create'), hostId, agentId, cwd: paths.work, ...model }, signal)
    const conversation = follow(host, ref)
    const status = async () => (await host.listSessions({ hostId }, signal)).find(session => session.ref.id === ref.id)?.status
    const idle = async () => (await status()) === 'idle' && conversation.state.session.turn === null
    const say = async (text: string) => {
      const before = conversation.users()
      await host.send(ref, prompt(text), signal)
      await until(async () => conversation.users() > before && conversation.turn().length > 0 && await idle(), replyMs, text)
    }
    await say('SAY first')
    // 2. The token usage of the turn.
    await until(() => conversation.state.session.usage, replyMs, 'the usage')
    // 3. Another model and effort between turns, which the next request asks for.
    const configure = (configId: string, value: string | boolean) => host.act(ref, 'configure', signal, (channel, native, scope) => channel.configure?.(native, { configId, value }, scope))
    const options = await until(() => conversation.state.session.config, replyMs, 'the options')
    const models = options.find(option => option.id === 'model')
    const other = models?.type === 'select' ? models.options.map(({ value }) => value).find(value => value !== model.modelId) : undefined
    assert.ok(other, JSON.stringify(models))
    await configure('model', other)
    await configure('thought_level', 'high')
    await until(() => optionValue(conversation.state.session.config, 'model') === other, replyMs, 'the model shown')
    await say('SAY second')
    assert.deepEqual([fake.seen.at(-1)?.model, fake.seen.at(-1)?.effort], [other, 'high'])
    // 4. A message queued behind a running turn goes out once it ends.
    const counted = conversation.users()
    await host.send(ref, prompt('COUNT 30'), signal)
    await until(() => conversation.users() > counted && conversation.reply().includes('\n3'), replyMs, 'the count')
    await host.send(ref, { ...prompt('SAY queued'), whenBusy: 'queue' }, signal)
    await until(() => conversation.state.session.queue?.length === 1, replyMs, 'the queued message')
    await until(async () => conversation.reply() === 'queued' && await idle(), replyMs, 'the queued reply')
    // 5. A message that interrupts a running turn stops it and is answered.
    await configure('mode', 'auto')
    const interrupted = conversation.users()
    await host.send(ref, prompt('COUNT'), signal)
    await until(() => conversation.users() > interrupted && conversation.reply().includes('\n3'), replyMs, 'the long count')
    // Codex takes a mode with the next turn, which is said of the one that runs until it is over.
    await configure('mode', 'read-only')
    await until(() => conversation.state.session.modeWaits?.isStricter === true, replyMs, 'the turn that goes on in the mode before')
    await host.send(ref, { ...prompt('SAY interrupting'), whenBusy: 'interrupt' }, signal)
    await until(async () => conversation.reply() === 'interrupting' && await idle(), replyMs, 'the interrupting reply')
    assert.deepEqual([fake.seen.at(-1)?.sandbox, conversation.state.session.modeWaits], ['read-only', null])
    assert.ok([...conversation.rows.values()].some(row => row.item.kind === 'turn-end' && row.item.reason === 'cancelled'), 'the count was stopped')
    // 6. The plan switch: a plan comes to be approved together with the mode it is carried out in, and the switch goes off.
    await configure('plan_mode', true)
    await until(() => optionValue(conversation.state.session.config, 'plan_mode') === true, replyMs, 'the plan switch on')
    const planned = conversation.users()
    await host.send(ref, prompt('PLAN'), signal)
    const plan = await until(() => conversation.state.pending.find(request => request.kind === 'permission' && request.detail.kind === 'plan'), replyMs, 'the plan')
    assert.ok(conversation.users() > planned && plan.kind === 'permission')
    // The most cautious first, and none that does not ask.
    assert.deepEqual(plan.options.map(option => ('modeId' in option ? option.modeId : option.kind)), ['read-only', 'auto', 'reject_once'])
    const carry = plan.options[1]!
    assert.equal(fake.seen.at(-1)?.sandbox, 'read-only')
    const asked = fake.seen.length
    await host.respond(ref, plan.requestId, { kind: 'permission', optionId: carry.optionId }, signal)
    await until(() => optionValue(conversation.state.session.config, 'plan_mode') === false, replyMs, 'the plan switch off')
    await until(() => fake.seen.length > asked, replyMs, 'the plan carried out')
    // The turn the daemon starts for it is in the mode the user chose already, not in the one the plan was made in.
    assert.equal(fake.seen[asked]?.sandbox, 'workspace-write')
    assert.equal(optionValue(conversation.state.session.config, 'mode'), 'auto')
    await conversation.close()
  } finally {
    if (first) await first.stop().catch((error: unknown) => { console.warn(`stop failed: ${String(error)}`) })
    await fake.close()
    rmSync(run.root, { recursive: true, force: true })
  }
})
