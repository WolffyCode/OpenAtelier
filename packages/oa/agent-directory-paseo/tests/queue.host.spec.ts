/**
 * Messages that wait, kept and handed over by the released private daemon alone. The commands are stand-ins
 * (`support/stand-in-cli.mjs`): no agent, account or network is used.
 */
import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import { remoteErrorOf } from '@deepseek-ai/dsh-typert-protocol'
import type { Destination, PromptBlock } from '@openatelier/agent-contracts/public'
import { test } from 'vitest'
import { claudeCodeId } from '../../agent-claude/src/agent.ts'
import { codexId } from '../../agent-codex/src/agent.ts'
import { operation, until } from '../../agent-codex/tests/support/real-codex-run.ts'
import { hostId, key, machine, replyMs, signal, supplier, windowOn } from './support/host-machine.ts'

const onClaude: Destination = { agentId: claudeCodeId, supplierId: supplier('official'), modelId: 'claude-haiku-5-5', modeId: 'default' }
const onWork: Destination = { ...onClaude, supplierId: supplier('work'), modelId: 'work-model', modeId: 'acceptEdits' }
const onRelay: Destination = { agentId: codexId, supplierId: supplier('relay'), modelId: 'relay-model', modeId: 'auto', strengthId: 'low' }
const codeOf = (error: unknown): string | undefined => {
  const details = remoteErrorOf(error)?.details
  return details !== undefined && 'code' in details ? details.code : undefined
}
/** Longer than what a request handed over holds. */
const lapsedMs = 35_000

type Box = Awaited<ReturnType<typeof machine>>
type Run = Awaited<ReturnType<Box['start']>>

async function conversation(box: Box, run: Run) {
  const { supplierId, modelId, modeId } = onClaude
  const ref = await run.host.create({ operationId: operation('create'), hostId, agentId: claudeCodeId, cwd: box.paths.work, supplierId, modelId, modeId }, signal)
  return { ref, chat: windowOn(run.host, ref) }
}

const words = (prompt: readonly PromptBlock[] = []) => prompt.flatMap(block => block.type === 'text' ? [block.text] : []).join()
const queued = (chat: ReturnType<typeof windowOn>) => (chat.state.session.queue ?? []).map(({ prompt }) => words(prompt))
/** The last line of each message a command was given, with its name. */
const taken = (box: Box) => box.noted('message').map(({ name, text }) => [name, text.trim().split('\n').at(-1)])

test.concurrent('what waits is taken in order, one is taken back whole and one sent now takes those before it along', { timeout: 3 * 60_000 }, async () => {
  const box = await machine()
  const run = await box.start()
  try {
    const { ref, chat } = await conversation(box, run)
    const picture = { type: 'image', mimeType: 'image/png', data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==' } as const
    await chat.answered('SAY one', 'one')
    await chat.send('COUNT 400')
    await until(() => chat.reply().includes('\n3'), replyMs, 'the count')
    await chat.send('SAY first', undefined, 'queue')
    const { messageId: back } = await run.host.send(ref, {
      operationId: operation('picture'), prompt: [{ type: 'text', text: 'with a picture' }, picture], to: onWork, whenBusy: 'queue',
    }, signal)
    const { messageId: second } = await chat.send('SAY second', undefined, 'queue')
    await chat.send('SAY third', undefined, 'queue')
    await until(() => queued(chat).length === 4, replyMs, 'all to wait')
    assert.deepEqual(queued(chat), ['SAY first', 'with a picture', 'SAY second', 'SAY third'])
    const [, shown] = chat.state.session.queue ?? []
    assert.deepEqual([shown?.to, shown?.prompt.at(-1)?.type], [onWork, 'resource_link'])
    assert.equal((await chat.entry()).supplierId, 'official')
    // Taken back it is whole, waits no more, and leaves nothing of where it was to go.
    const withdrawn = await run.host.withdraw(ref, back, signal)
    assert.deepEqual([withdrawn.to, withdrawn.prompt[0], withdrawn.prompt[1]?.type], [onWork, { type: 'text', text: 'with a picture' }, 'image'])
    await assert.rejects(run.host.withdraw(ref, back, signal), error => codeOf(error) === 'stale')
    await assert.rejects(run.host.promote(ref, back, 'steer', signal), error => codeOf(error) === 'stale')
    // Those before it go with it, the one after it goes on waiting.
    const dispatched = await run.host.promote(ref, second, 'interrupt', signal)
    assert.ok(dispatched.includes(second), JSON.stringify(dispatched))
    await until(() => box.noted('message').some(({ text }) => text.includes('SAY second')), replyMs, 'the second')
    assert.ok(box.noted('message').some(({ text }) => text.includes('SAY first')))
    await until(async () => queued(chat).length === 0 && (await chat.entry()).status === 'idle', replyMs, 'the third')
    assert.equal(taken(box).filter(([, text]) => text === 'SAY third').length, 1)
    assert.equal(box.noted('message').filter(({ text }) => text.includes('with a picture')).length, 0)
    assert.deepEqual([chat.changes(), box.warnings], [[], []])
    await chat.close()
  } finally {
    await run.stop()
    await box.close()
  }
})

test.concurrent('a stop holds what waits, also over a restart, until something is sent', { timeout: 4 * 60_000 }, async () => {
  const box = await machine()
  let run = await box.start()
  try {
    const { ref, chat } = await conversation(box, run)
    await chat.answered('SAY one', 'one')
    await chat.send('COUNT 400')
    await until(() => chat.reply().includes('\n3'), replyMs, 'the count')
    await chat.send('SAY held', undefined, 'queue')
    await chat.send('SAY moved', onWork, 'queue')
    await until(() => queued(chat).length === 2, replyMs, 'both to wait')
    await run.backend.chat.cancel(ref.id)
    await until(() => chat.state.session.queueHeld === true, replyMs, 'the queue to be held')
    await chat.close()
    await run.stop()
    await box.stopDaemon()
    run = await box.start()
    const later = windowOn(run.host, ref)
    await until(() => queued(later).length === 2, replyMs, 'both to be there still')
    assert.deepEqual([later.state.session.queueHeld, later.state.session.queue?.[1]?.to], [true, onWork])
    assert.equal(taken(box).some(([, text]) => text === 'SAY held'), false)
    await later.send('SAY next', undefined, 'steer')
    await until(async () => queued(later).length === 0 && later.reply() === 'moved' && (await later.entry()).status === 'idle', replyMs, 'all to be sent')
    assert.deepEqual(taken(box).slice(-3).map(([, text]) => text), ['SAY next', 'SAY held', 'SAY moved'])
    assert.deepEqual([(await later.entry()).supplierId, box.noted('message').at(-1)?.home], ['work', box.homes.work])
    await later.close()
  } finally {
    await run.stop()
    await box.close()
  }
})

test.concurrent('messages that wait past what a request holds go to the connection each names, with its key, one after another', { timeout: 5 * 60_000 }, async () => {
  const box = await machine()
  const run = await box.start()
  try {
    const { ref, chat } = await conversation(box, run)
    await chat.answered('SAY one', 'one')
    await chat.send('COUNT 2000')
    await until(() => chat.reply().includes('\n3'), replyMs, 'the count')
    await chat.send('SAY relayed', onRelay, 'queue')
    await chat.send('SAY after it', undefined, 'queue')
    await chat.send('SAY worked', onWork, 'queue')
    await until(() => queued(chat).length === 3, replyMs, 'all to wait')
    await new Promise((resolve) => { setTimeout(resolve, lapsedMs) })
    assert.deepEqual([queued(chat).length, chat.changes().length, (await chat.entry()).agentId], [3, 0, claudeCodeId])
    await run.host.promote(ref, chat.state.session.queue![0]!.messageId, 'interrupt', signal)
    await until(async () => queued(chat).length === 0 && chat.reply() === 'worked' && (await chat.entry()).status === 'idle', 3 * replyMs, 'all to be sent')
    const last = box.noted('message').slice(-3)
    assert.deepEqual(last.map(({ name, key: used }) => [name, used]), [['codex', key], ['codex', key], ['claude', '']])
    assert.equal(last.at(-1)?.home, box.homes.work)
    assert.deepEqual(chat.changes(), [[claudeCodeId, 'official', codexId, 'relay'], [codexId, 'relay', claudeCodeId, 'work']])
    const { segments = [], supplierId, modeId } = await chat.entry()
    assert.deepEqual(segments.map(({ agentId, suppliers }) => [agentId, suppliers.at(-1)?.supplierId]), [
      [claudeCodeId, 'official'], [codexId, 'relay'], [claudeCodeId, 'work'],
    ])
    assert.deepEqual([supplierId, modeId], ['work', 'acceptEdits'])
    await chat.close()
    const files = readdirSync(box.paths.data, { recursive: true, withFileTypes: true })
      .filter(entry => entry.isFile()).map(entry => join(entry.parentPath, entry.name))
    assert.deepEqual(files.filter(file => existsSync(file) && readFileSync(file).includes(key)), [])
    assert.deepEqual(box.warnings, [])
  } finally {
    await run.stop()
    await box.close()
  }
})

test.concurrent('one that cannot go where it says is refused at once, or goes back into the queue, which is held, and says why', { timeout: 3 * 60_000 }, async () => {
  const box = await machine()
  const run = await box.start()
  try {
    const { ref, chat } = await conversation(box, run)
    await chat.answered('SAY one', 'one')
    await chat.send('COUNT 2000')
    await until(() => chat.reply().includes('\n3'), replyMs, 'the count')
    await assert.rejects(chat.send('lost?', { ...onRelay, supplierId: supplier('keyless') }, 'queue'), error => codeOf(error) === 'not-switched')
    await chat.send('SAY moved', onRelay, 'queue')
    await until(() => queued(chat).length === 1, replyMs, 'it to wait')
    const messageId = chat.state.session.queue?.[0]?.messageId
    assert.ok(messageId, 'the message waits')
    // Its command is gone by the time its turn comes.
    renameSync(join(box.paths.bin, 'codex'), join(box.paths.bin, 'away'))
    await run.host.promote(ref, messageId, 'interrupt', signal)
    await until(() => chat.state.session.queueHeld === true, 2 * replyMs, 'the queue to be held')
    assert.deepEqual([queued(chat), (await chat.entry()).agentId, chat.changes()], [['SAY moved'], claudeCodeId, []])
    const withdrawn = await run.host.withdraw(ref, messageId, signal)
    assert.deepEqual([words(withdrawn.prompt), withdrawn.to?.supplierId], ['SAY moved', 'relay'])
    await run.backend.chat.cancel(ref.id)
    await until(async () => (await chat.entry()).status === 'idle', replyMs, 'the count to be stopped')
    await chat.answered('SAY here', 'here')
    assert.equal((await chat.entry()).supplierId, 'official')
    await chat.close()
  } finally {
    await run.stop()
    await box.close()
  }
})

test.each([0, 2500, 12_000])('a restart waits for configuration delayed by %i ms', { timeout: 120_000 }, async (delay) => {
  const box = await machine()
  let run = await box.start()
  try {
    const { ref, chat } = await conversation(box, run)
    await chat.answered('SAY ready', 'ready')
    await chat.send('COUNT 400')
    await until(() => chat.reply().includes('\n3'), replyMs, 'count starts')
    await chat.send('SAY first', undefined, 'queue')
    await chat.send('SAY second', undefined, 'queue')
    await until(() => queued(chat).length === 2, replyMs, 'both waiting')
    await chat.close()
    await run.stop()
    await box.stopDaemon()
    run = await box.start(delay)
    const later = windowOn(run.host, ref)
    const received = () => box.noted('message').flatMap(({ text }) => text.match(/SAY (?:first|second)/gu) ?? [])
    if (delay > 10_000) {
      await until(() => later.state.session.queueSetupTimedOut === true, replyMs, 'configuration timeout')
      assert.equal(later.state.session.queueHeld, true)
      assert.deepEqual(queued(later), ['SAY first', 'SAY second'])
      assert.deepEqual(received(), [])
    } else {
      await until(() => received().length >= 2 && queued(later).length === 0, replyMs, 'restored queue to drain')
      assert.deepEqual(received(), ['SAY first', 'SAY second'])
    }
    await later.close()
  } finally {
    await run.stop()
    await box.close()
  }
})
