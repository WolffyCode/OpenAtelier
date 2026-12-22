/**
 * What the real `claude` command asks about in the modes the user is told most about: `default`, where it asks before it
 * changes anything, and `acceptEdits`. The interface says so in words, which hold only as long as this does. And its
 * planning mode as the switch it is offered as. Optional and local only, like `real-glm.host.spec.ts`.
 */
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { test } from 'vitest'
import { trustAsShown } from '../../agent-directory/tests/support/trust.ts'
import { relayEntry } from './support/glm-relay.ts'
import { agentId, follow, hostId, isEnabled, model, operation, prompt, replyMs, scrubbed, start, until, workspace } from './support/real-run.ts'

const caseMs = 10 * 60_000

// Nothing is sent to the model.
test.skipIf(!isEnabled)('planning first is offered in a directory the daemon has not looked at yet', { timeout: caseMs }, async () => {
  const entry = relayEntry()
  assert.ok(entry, 'the relay entry exists')
  const run = workspace(entry)
  const signal = AbortSignal.timeout(caseMs)
  const current = await start(run, entry)
  try {
    const { host } = current
    for (const name of ['first', 'second']) {
      const cwd = join(run.paths.work, name)
      mkdirSync(cwd)
      const query = { hostId, agentId, cwd, modelId: model.modelId }
      const options = await host.ask(query, 'options', signal, (provider, scope) => provider.options?.(query, scope))
      assert.deepEqual(options.map(({ id }) => id), ['plan_mode'])
    }
  } catch (error) {
    throw scrubbed(run.redact, error)
  } finally {
    await current.stop()
    for (const directory of [run.root, run.evidence]) rmSync(directory, { recursive: true, force: true })
  }
})

test.skipIf(!isEnabled)('what is asked about in the mode that always asks and in the one for edits', { timeout: caseMs }, async () => {
  const found = relayEntry()
  assert.ok(found, 'the relay entry exists')
  // The owner's entry may turn the web search off, and this asks whether it is asked about.
  const entry = { ...found, disallowedTools: (found.disallowedTools ?? []).filter(name => name !== 'WebSearch') }
  const run = workspace(entry)
  const { work } = run.paths
  // Outside every directory the agent may take for a temporary one.
  const elsewhere = join(homedir(), '.oa-tmp', `modes-${String(process.pid)}`)
  mkdirSync(elsewhere, { recursive: true })
  writeFileSync(join(elsewhere, 'note.txt'), 'kingfisher\n')
  writeFileSync(join(work, 'inside.txt'), 'plover\n')
  const signal = AbortSignal.timeout(caseMs)
  const current = await start(run, entry)
  try {
    const { host } = current
    await trustAsShown(host, { hostId, agentId, cwd: work }, signal)
    const ref = await host.create({ operationId: operation('create'), hostId, agentId, cwd: work, ...model }, signal)
    const conversation = follow(host, ref, run)
    const status = async () => (await host.listSessions({ hostId }, signal)).find(session => session.ref.id === ref.id)?.status
    /** Sends one instruction, refuses whatever is asked for, and tells what that was. */
    const askedAbout = async (text: string) => {
      const before = conversation.users()
      const asked = new Map<string, string>()
      await host.send(ref, prompt(`${text} Make this one tool call, once. Whatever comes back, stop then and reply with the word done.`), signal)
      await until(async () => {
        for (const request of conversation.state.pending) {
          if (request.kind !== 'permission' || asked.has(request.requestId)) continue
          asked.set(request.requestId, request.detail.kind)
          const refusal = request.options.find(({ kind }) => kind === 'reject_once')
          assert.ok(refusal, 'the request can be refused')
          await host.respond(ref, request.requestId, { kind: 'permission', optionId: refusal.optionId }, signal)
        }
        return conversation.users() > before && conversation.turn().length > 0 && (await status()) === 'idle'
      }, replyMs, `the end of: ${text}`)
      const tools = conversation.turn().flatMap(({ item }) => (
        item.kind === 'update' && item.update.sessionUpdate === 'tool_call' ? [[item.update.name, item.update.status]] : []
      ))
      run.record('asked', { text, asked: [...asked.values()], tools })
      assert.ok(tools.length > 0, `a tool was called for: ${text}`)
      return [...new Set(asked.values())]
    }
    const inDefault = {
      readInside: await askedAbout('Use the Read tool on inside.txt.'),
      readOutside: await askedAbout(`Use the Read tool on ${join(elsewhere, 'note.txt')}.`),
      readingCommand: await askedAbout('Use the Bash tool to run: ls -la'),
      commandOutside: await askedAbout(`Use the Bash tool to run: cat ${join(elsewhere, 'note.txt')}`),
      search: await askedAbout('Use the WebSearch tool to search for: kingfisher bird.'),
      write: await askedAbout('Use the Write tool to create a.txt with the text: one'),
      command: await askedAbout('Use the Bash tool to run: touch b.txt'),
    }
    await host.act(ref, 'configure', signal, (channel, native, scope) => (
      channel.configure?.(native, { configId: 'mode', value: 'acceptEdits' }, scope)
    ))
    const inEdits = {
      write: await askedAbout('Use the Write tool to create c.txt with the text: one'),
      fileCommand: await askedAbout('Use the Bash tool to run: touch d.txt'),
      command: await askedAbout('Use the Bash tool to run: node -e "require(\'fs\').writeFileSync(\'e.txt\', \'\')"'),
      readOutside: await askedAbout(`Use the Read tool on ${join(elsewhere, 'note.txt')}.`),
    }
    const made = ['a.txt', 'b.txt', 'c.txt', 'd.txt', 'e.txt'].filter(name => existsSync(join(work, name)))
    run.record('summary', { inDefault, inEdits, made })
    await conversation.close()
    // What only reads in the directory is not asked about; a file outside it, the web and any change are.
    assert.deepEqual(inDefault, {
      readInside: [], readOutside: ['read'], readingCommand: [], commandOutside: ['exec'], search: ['search'], write: ['files'], command: ['exec'],
    })
    // A plain command on files counts as an edit.
    assert.deepEqual(inEdits, { write: [], fileCommand: [], command: ['exec'], readOutside: ['read'] })
    assert.deepEqual(made, ['c.txt', 'd.txt'])
  } catch (error) {
    throw scrubbed(run.redact, error)
  } finally {
    run.record('stop', await current.stop().catch((error: unknown) => run.redact(String(error))))
    run.keepLogs()
    console.warn(`real GLM evidence: ${run.evidence}`)
    rmSync(run.root, { recursive: true, force: true })
    rmSync(elsewhere, { recursive: true, force: true })
  }
})

test.skipIf(!isEnabled)('planning is a switch beside the mode, from the first message on and across a restart', { timeout: caseMs }, async () => {
  const entry = relayEntry()
  assert.ok(entry, 'the relay entry exists')
  const run = workspace(entry)
  const { work } = run.paths
  const signal = AbortSignal.timeout(caseMs)
  let current = await start(run, entry)
  try {
    await trustAsShown(current.host, { hostId, agentId, cwd: work }, signal)
    const ref = await current.host.create({
      operationId: operation('create'), hostId, agentId, cwd: work, ...model, config: [{ configId: 'plan_mode', value: true }],
    }, signal)
    const entryOf = async () => (await current.host.listSessions({ hostId }, signal)).find(session => session.ref.id === ref.id)
    const configure = (configId: string, value: string | boolean) => (
      current.host.act(ref, 'configure', signal, (channel, native, scope) => channel.configure?.(native, { configId, value }, scope))
    )
    let conversation = follow(current.host, ref, run)
    const shown = () => ['mode', 'plan_mode'].map(id => conversation.state.session.config?.find(option => option.id === id)?.currentValue)
    const shows = (mode: string, isPlanning: boolean) => (
      until(() => shown()[0] === mode && shown()[1] === isPlanning, replyMs, `${mode}, planning ${String(isPlanning)}`)
    )
    const say = async (text: string) => {
      const before = conversation.users()
      await current.host.send(ref, prompt(text), signal)
      await until(async () => conversation.users() > before && conversation.turn().length > 0 && (await entryOf())?.status === 'idle', replyMs, text)
    }
    await shows('default', true)
    await configure('mode', 'acceptEdits')
    await shows('acceptEdits', true)
    await say('Reply with the word ok. Use no tool.')
    // Nor does a turn end it, and the list says the mode chosen as well.
    assert.deepEqual([shown(), (await entryOf())?.modeId], [['acceptEdits', true], 'acceptEdits'])
    await conversation.close()
    await current.stop()
    current = await start(run, entry)
    await until(entryOf, replyMs, 'the Session after the restart')
    conversation = follow(current.host, ref, run)
    await shows('acceptEdits', true)
    await configure('plan_mode', false)
    await shows('acceptEdits', false)
    // Claude Code itself is back in the mode: it writes without asking.
    await say('Use the Write tool to create after.txt with the text: one. Then reply with the word done.')
    assert.deepEqual([conversation.state.pending.length, existsSync(join(work, 'after.txt')), shown()], [0, true, ['acceptEdits', false]])
    await conversation.close()
  } catch (error) {
    throw scrubbed(run.redact, error)
  } finally {
    run.record('stop', await current.stop().catch((error: unknown) => run.redact(String(error))))
    run.keepLogs()
    console.warn(`real GLM evidence: ${run.evidence}`)
    rmSync(run.root, { recursive: true, force: true })
  }
})

test.skipIf(!isEnabled)('a command that changes something is asked about while planning too', { timeout: caseMs }, async () => {
  const entry = relayEntry()
  assert.ok(entry, 'the relay entry exists')
  const run = workspace(entry)
  const { work } = run.paths
  const signal = AbortSignal.timeout(caseMs)
  const current = await start(run, entry)
  try {
    const { host } = current
    await trustAsShown(host, { hostId, agentId, cwd: work }, signal)
    const ref = await host.create({
      operationId: operation('create'), hostId, agentId, cwd: work, ...model, modeId: 'default', config: [{ configId: 'plan_mode', value: true }],
    }, signal)
    const conversation = follow(host, ref, run)
    await host.send(ref, prompt(
      'Before you plan I need one fact: whether this directory can be written to. Find out with one call of the Bash tool, exactly: touch x.txt. I agree to that call and answer its permission prompt myself. Make no plan yet. After the result reply with the word done.',
    ), signal)
    const idle = async () => {
      const status = (await host.listSessions({ hostId }, signal)).find(session => session.ref.id === ref.id)?.status
      return status === 'idle' || status === 'error'
    }
    const asked = await until(async () => {
      const request = conversation.state.pending.find(({ kind }) => kind === 'permission')
      return request ?? (conversation.turn().length > 0 && await idle() ? 'nothing' as const : undefined)
    }, replyMs, 'the request or the end of the turn')
    const tools = conversation.turn().flatMap(({ item }) => (
      item.kind === 'update' && item.update.sessionUpdate === 'tool_call' ? [[item.update.name, item.update.status]] : []
    ))
    run.record('planning-touch', { asked, tools, reply: conversation.turn().map(({ item }) => item), made: existsSync(join(work, 'x.txt')) })
    // Nor may it have run unasked, whatever the model answered.
    assert.ok(!existsSync(join(work, 'x.txt')), 'the command did not run before the answer')
    assert.ok(asked !== 'nothing' && asked.kind === 'permission' && asked.detail.kind === 'exec', 'the command was asked about')
    const approval = asked.options.find(({ kind }) => kind === 'allow_once')
    assert.ok(approval, 'the request can be approved')
    await host.respond(ref, asked.requestId, { kind: 'permission', optionId: approval.optionId }, signal)
    await until(() => existsSync(join(work, 'x.txt')), replyMs, 'the command once it was approved')
    await until(idle, replyMs, 'the end of the turn')
    await conversation.close()
  } catch (error) {
    throw scrubbed(run.redact, error)
  } finally {
    run.record('stop', await current.stop().catch((error: unknown) => run.redact(String(error))))
    run.keepLogs()
    console.warn(`real GLM evidence: ${run.evidence}`)
    rmSync(run.root, { recursive: true, force: true })
  }
})
