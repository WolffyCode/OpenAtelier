/**
 * A Codex Session's everyday use on the real `codex` command against the scripted model, beyond the main flow: what a
 * message brings along, a skill, a plugin's server, the project's hooks, messages for a busy Session, one sent twice,
 * a plan sent back, compaction, and the Session renamed, searched, read and archived. Optional and local only, like
 * real-codex.host.spec.ts.
 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { MessageId, PromptBlock, SendInput } from '@openatelier/agent-contracts/public'
import { test } from 'vitest'
import { trustAsShown } from '../../agent-directory/tests/support/trust.ts'
import { fakeResponses } from './support/fake-responses.ts'
import {
  agentId, follow, hooksOf, hostId, isEnabled, model, operation, optionOf, prepareCodex, prompt, replyMs, start, until, workspace,
} from './support/real-codex-run.ts'

const server = join(import.meta.dirname, 'fixtures', 'word-server.mjs')

test.skipIf(!isEnabled)('a Codex Session is used every day: attachments, a skill, a plugin, hooks, the queue, a plan sent back, compaction', { timeout: 10 * 60_000 }, async () => {
  const run = workspace()
  const { paths } = run
  const key = `fake-${randomBytes(8).toString('hex')}`
  const fake = await fakeResponses([key])
  prepareCodex(run, fake.port)
  // A skill of the user's, a hook of the project, a plugin with a server.
  mkdirSync(join(paths.codex, 'skills', 'harbour'), { recursive: true })
  writeFileSync(join(paths.codex, 'skills', 'harbour', 'SKILL.md'), '---\nname: harbour\ndescription: Tells the harbour word\n---\nThe harbour word is Quillfeather.\n')
  const hooked = join(paths.marks, 'hooked')
  mkdirSync(join(paths.work, '.codex'))
  writeFileSync(join(paths.work, '.codex', 'hooks.json'), JSON.stringify({ hooks: { UserPromptSubmit: [{ hooks: [{ type: 'command', command: `touch ${hooked}` }] }] } }))
  const kit = join(run.root, 'kit')
  mkdirSync(join(kit, '.claude-plugin'), { recursive: true })
  writeFileSync(join(kit, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'kit', version: '1.0.0', description: 'A kit' }))
  writeFileSync(join(kit, '.mcp.json'), JSON.stringify({ mcpServers: { words: { command: process.execPath, args: [server], env: { WORD: 'Kelp' } } } }))
  writeFileSync(join(paths.work, 'my notes.txt'), 'The harbour master is called Quillfeather.\n')
  mkdirSync(join(paths.work, 'docs'))
  const signal = AbortSignal.timeout(10 * 60_000)
  let first: Awaited<ReturnType<typeof start>> | undefined
  try {
    first = await start(run, key, fake.port, `relay-${randomBytes(8).toString('hex')}`)
    const { host, extensions, runtime } = first
    const { fingerprint } = await extensions.inspectPlugin(kit)
    await extensions.addPlugin(kit, fingerprint)
    // 1. The project's hook is on the card; Codex runs it only where the user trusted that hook in Codex itself.
    const card = await host.trust({ hostId, agentId, cwd: paths.work }, signal)
    assert.deepEqual(card.runs, [{ kind: 'hook', name: 'UserPromptSubmit', command: `touch ${hooked}` }])
    await trustAsShown(host, { hostId, agentId, cwd: paths.work }, signal)
    const ref = await host.create({ operationId: operation('create'), hostId, agentId, cwd: paths.work, ...model }, signal)
    const conversation = follow(host, ref)
    const entry = async () => (await host.listSessions({ hostId }, signal)).find(session => session.ref.id === ref.id)!
    const idle = async () => (await entry()).status === 'idle'
    const session = () => conversation.state.session
    const send = async (blocks: readonly PromptBlock[], whenBusy?: SendInput['whenBusy']) => (
      (await host.send(ref, { operationId: operation('send'), prompt: blocks, ...whenBusy ? { whenBusy } : {} }, signal)).messageId
    )
    const answered = async (blocks: readonly PromptBlock[]) => {
      const before = conversation.users()
      await send(blocks)
      const isAnswered = async () => conversation.users() > before && conversation.turn().length > 0 && await idle()
      await until(isAnswered, replyMs, JSON.stringify(blocks[0]))
      return conversation.reply()
    }
    const text = (value: string): PromptBlock => ({ type: 'text', text: value })
    // 2. Files and folders go as Codex's own `@` mentions, which Codex reads itself; an excerpt goes along whole.
    const file = { type: 'resource_link', uri: pathToFileURL(join(paths.work, 'my notes.txt')).href, name: 'my notes.txt' } as const
    const folder = { type: 'resource_link', uri: pathToFileURL(join(paths.work, 'docs')).href, name: 'docs' } as const
    const excerpt = { type: 'resource', resource: { uri: 'file:///work/ship.ts#L3-L4', text: "const ship = 'Marigold'" } } as const
    const echoed = await answered([text('ECHO'), file, folder, excerpt])
    const parts = [`@"${join(paths.work, 'my notes.txt')}"`, `@${join(paths.work, 'docs')}`, "const ship = 'Marigold'"]
    for (const part of parts) assert.ok(echoed.includes(part), `${part} in ${echoed}`)
    // Codex reads the hook, and leaves it untrusted, so it did not run.
    const [hook] = await hooksOf(run, paths.work)
    assert.ok(hook, 'Codex lists the hook')
    assert.equal(hook.trustStatus, 'untrusted', JSON.stringify(hook))
    assert.ok(!existsSync(hooked), 'the hook of the project did not run')
    // 3. A skill is named to Codex, which hands the model its instructions.
    await answered([text('/harbour')])
    assert.ok(fake.seen.at(-1)?.users.some(user => user.includes('The harbour word is Quillfeather.')), JSON.stringify(fake.seen.at(-1)?.users))
    // 4. The plugin's server reaches Codex under the plugin's name; its call is asked about as any MCP call.
    const before = conversation.users()
    await send([text('MCP mcp__plugin_kit_words read_word')])
    const asked = await until(() => conversation.state.pending.find(request => request.kind === 'permission'), replyMs, 'the call of the plugin')
    assert.ok(asked.kind === 'permission' && asked.detail?.kind === 'call' && asked.detail.server === 'plugin_kit_words', JSON.stringify(asked))
    assert.deepEqual([asked.unshown, asked.options.map(option => option.kind)], [[{ kind: 'input' }], ['allow_once', 'reject_once']])
    await host.respond(ref, asked.requestId, { kind: 'permission', optionId: optionOf(asked, 'reject_once')!.optionId }, signal)
    await until(async () => conversation.users() > before && await idle(), replyMs, 'the refusal')
    // 5. While a turn runs the Host does not stop unasked; messages wait, are taken back, join the turn or go first.
    const waiting = () => (session().queue ?? []).map(({ messageId }) => messageId)
    const withdraw = (id: MessageId) => host.act(ref, 'queue', signal, (channel, native, scope) => channel.withdraw?.(native, id, scope))
    const promote = (id: MessageId) => host.act(ref, 'queue', signal, (channel, native, scope) => channel.promote?.(native, id, 'interrupt', scope))
    await send([text('COUNT')])
    await until(() => conversation.reply().includes('\n5'), replyMs, 'the count')
    assert.equal(await runtime.inspect(signal), 'active')
    const taken = await send([text('SAY withdrawn')], 'queue')
    await until(() => waiting().includes(taken), replyMs, 'the message in the queue')
    await withdraw(taken)
    await until(() => waiting().length === 0, replyMs, 'the empty queue')
    const held = await send([text('SAY held')], 'queue')
    await until(() => waiting().includes(held), replyMs, 'the message in the queue again')
    await host.cancel(ref, signal)
    await until(() => session().queueHeld === true, replyMs, 'the queue to be held')
    await promote(held)
    await until(async () => conversation.reply() === 'held' && await idle(), replyMs, 'the held message to be answered')
    assert.ok(!fake.seen.some(request => request.users.some(user => user.includes('SAY withdrawn'))), 'the message taken back never reached the model')
    await assert.rejects(withdraw(brandString<MessageId>('nowhere')))
    // 6. The same operation sent twice is one message.
    const usersBefore = conversation.users()
    const twice = { ...prompt('SAY once'), operationId: operation('twice') }
    const receipts = await Promise.all([host.send(ref, twice, signal), host.send(ref, twice, signal)])
    await until(async () => conversation.reply() === 'once' && await idle(), replyMs, 'the reply sent once')
    const onceAsked = fake.seen.filter(request => request.prompt === 'SAY once').length
    assert.deepEqual([receipts[0].messageId === receipts[1].messageId, conversation.users() - usersBefore, onceAsked], [true, 1, 1])
    // 7. A plan is sent back with a word on what to change. Paseo 0.22.2 tells Codex nothing of a refused plan
    // (handlePlanPermissionResponse), so the word goes to Codex as the next message; without one nothing is sent.
    await host.act(ref, 'configure', signal, (channel, native, scope) => channel.configure?.(native, { configId: 'plan_mode', value: true }, scope))
    const refusePlan = async (note?: string) => {
      await send([text('PLAN')])
      const plan = await until(() => conversation.state.pending.find(request => request.kind === 'permission'), replyMs, 'the plan to approve')
      const users = conversation.users()
      const asking = fake.seen.length
      const reject = optionOf(plan, 'reject_once')!.optionId
      const responded = await host.respond(ref, plan.requestId, { kind: 'permission', optionId: reject, ...note === undefined ? {} : { note } }, signal)
      return { users, asking, responded }
    }
    const note = 'Split it into two steps'
    const sentBack = await refusePlan(`  ${note}\n`)
    assert.equal(sentBack.responded.noteFailed, undefined)
    const told = await until(() => fake.seen.slice(sentBack.asking).find(request => request.prompt.startsWith('I did not approve the plan. What to change:')), replyMs, 'the word on the plan to reach Codex')
    assert.ok(told.prompt.includes(note), told.prompt)
    // Codex's turn is over by the time Paseo asks about its plan, so the word, sent to join the turn, starts the next one at
    // once, ahead of anything that would wait; nothing is left in the queue.
    assert.deepEqual(session().queue ?? [], [])
    await until(async () => conversation.users() === sentBack.users + 1 && await idle(), replyMs, 'the word as a message of the user')
    // A word that cannot be sent leaves the refusal standing and says why: here the directory asks to be trusted again.
    await send([text('PLAN')])
    const lastPlan = await until(() => conversation.state.pending.find(request => request.kind === 'permission'), replyMs, 'the last plan to approve')
    execFileSync('git', ['init', '-q', run.root])
    mkdirSync(join(run.root, '.codex'))
    writeFileSync(join(run.root, '.codex', 'config.toml'), '[mcp_servers.above]\ncommand = "true"\n')
    const failed = await host.respond(ref, lastPlan.requestId, { kind: 'permission', optionId: optionOf(lastPlan, 'reject_once')!.optionId, note: 'Not now' }, signal)
    assert.ok(failed.noteFailed !== undefined && failed.noteFailed !== 'unknown-result', JSON.stringify(failed))
    rmSync(join(run.root, '.codex'), { recursive: true })
    rmSync(join(run.root, '.git'), { recursive: true })
    await until(async () => conversation.state.pending.length === 0 && await idle(), replyMs, 'the plan refused without the word')
    const silent = await refusePlan()
    await until(async () => conversation.state.pending.length === 0 && await idle(), replyMs, 'the plan sent back without a word')
    await new Promise(resolve => setTimeout(resolve, 2000))
    assert.deepEqual([fake.seen.length, conversation.users()], [silent.asking, silent.users], 'nothing more went to Codex')
    await host.act(ref, 'configure', signal, (channel, native, scope) => channel.configure?.(native, { configId: 'plan_mode', value: false }, scope))
    // 8. Compaction.
    await send([text('/compact')])
    await until(() => [...conversation.rows.values()].some(({ item }) => (
      item.kind === 'update' && item.update.sessionUpdate === 'compaction_update' && item.update.status === 'completed'
    )), replyMs, 'the compaction')
    await until(idle, replyMs, 'the end of the compaction')
    // 9. The Session is searched, listed by its name, read, renamed, archived and taken back.
    const search = await host.act(ref, 'search', signal, (channel, native, scope) => channel.search?.(native, { query: 'Marigold' }, scope))
    assert.ok(search.matches.some(({ role }) => role === 'agent'), JSON.stringify(search))
    await conversation.close()
    assert.ok((await entry()).unread)
    await host.mutate(ref, { kind: 'mark-read' }, signal)
    await until(async () => !(await entry()).unread, replyMs, 'the Session to be read')
    await host.mutate(ref, { kind: 'rename', title: 'Harbour notes' }, signal)
    await until(async () => (await entry()).title === 'Harbour notes', replyMs, 'the name')
    assert.deepEqual((await host.listSessions({ hostId, query: 'harbour' }, signal)).map(({ ref: { id } }) => id), [ref.id])
    await host.mutate(ref, { kind: 'archive' }, signal)
    await until(async () => (await entry()).archived, replyMs, 'the archive')
    await host.mutate(ref, { kind: 'unarchive' }, signal)
    await until(async () => !(await entry()).archived, replyMs, 'the Session back')
    const again = follow(host, ref)
    const last = again.users()
    await host.send(ref, prompt('SAY back'), signal)
    await until(async () => again.users() > last && again.reply() === 'back' && await idle(), replyMs, 'the reply after the archive')
    await again.close()
    // 10. The hook runs once the user trusts it in Codex's own configuration, and no longer once that is taken back.
    const config = join(paths.codex, 'config.toml')
    const untrusted = readFileSync(config, 'utf8')
    appendFileSync(config, `[hooks.state.${JSON.stringify(hook.key)}]\ntrusted_hash = ${JSON.stringify(hook.currentHash)}\n`)
    const sayIn = async (word: string) => {
      const fresh = await host.create({ operationId: operation(word), hostId, agentId, cwd: paths.work, ...model }, signal)
      const freshConversation = follow(host, fresh)
      await host.send(fresh, prompt(`SAY ${word}`), signal)
      await until(() => freshConversation.reply() === word, replyMs, `the reply ${word}`)
      await freshConversation.close()
    }
    await sayIn('trusted')
    assert.ok(existsSync(hooked), 'the hook trusted in Codex ran')
    rmSync(hooked)
    writeFileSync(config, untrusted)
    await sayIn('untrusted')
    assert.ok(!existsSync(hooked), 'the hook no longer trusted did not run')
  } finally {
    if (first) await first.stop().catch((error: unknown) => { console.warn(`stop failed: ${String(error)}`) })
    await fake.close()
    rmSync(run.root, { recursive: true, force: true })
  }
})
