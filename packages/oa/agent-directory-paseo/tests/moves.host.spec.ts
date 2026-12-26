/**
 * Conversations that go on with another agent, behind the released private daemon. The commands are stand-ins
 * (`support/stand-in-cli.mjs`): no agent, account or network is used.
 */
import assert from 'node:assert/strict'
import { remoteErrorOf } from '@deepseek-ai/dsh-typert-protocol'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { AgentId, Destination, SegmentId } from '@openatelier/agent-contracts/public'
import { test } from 'vitest'
import { claudeCodeId } from '../../agent-claude/src/agent.ts'
import { codexId } from '../../agent-codex/src/agent.ts'
import { operation, prompt, until } from '../../agent-codex/tests/support/real-codex-run.ts'
import { hostId, machine, replyMs, signal, supplier, windowOn } from './support/host-machine.ts'

const onClaude: Destination = { agentId: claudeCodeId, supplierId: supplier('official'), modelId: 'claude-haiku-5-5', modeId: 'default' }
const onOtherClaude: Destination = { ...onClaude, supplierId: supplier('work'), modelId: 'work-model' }
const onCodex: Destination = { agentId: codexId, supplierId: supplier('official'), modelId: 'gpt-5.5', strengthId: 'low', modeId: 'auto' }
const onRelay: Destination = { ...onCodex, supplierId: supplier('relay'), modelId: 'relay-model', modeId: 'auto' }
const onKeyless: Destination = { ...onRelay, supplierId: supplier('keyless') }

const codeOf = (error: unknown): string | undefined => {
  const details = remoteErrorOf(error)?.details
  return details !== undefined && 'code' in details ? details.code : undefined
}

test.concurrent('a conversation goes from Claude to Codex and back as the same one, archives where each part is, and goes on after a restart', { timeout: 5 * 60_000 }, async () => {
  const { noted, start, stopDaemon, close, transcripts, homes, paths, warnings } = await machine()
  const lastMessage = () => noted('message').at(-1)!
  let run = await start()
  try {
    const { supplierId, modelId, modeId } = onClaude
    const ref = await run.host.create({ operationId: operation('create'), hostId, agentId: claudeCodeId, cwd: paths.work, supplierId, modelId, modeId }, signal)
    let chat = windowOn(run.host, ref)
    await chat.answered('first words', 'ok')
    // 1. The same conversation goes on with Codex, which was told what was said.
    await chat.answered('SAY two', 'two', onRelay)
    assert.ok(lastMessage().text.includes('first words'), 'Codex was given the conversation')
    const seat = async () => {
      const { agentId, supplierId: on, modelId: model, modeId: mode } = await chat.entry()
      return [agentId, on, model, mode]
    }
    assert.deepEqual(await seat(), [codexId, 'relay', 'relay-model', 'auto'])
    // 2. Another connection of Claude, in a directory of its own, then Codex's own account, with workspace writes.
    await chat.answered('third words', 'ok', onOtherClaude)
    assert.ok(lastMessage().text.includes('SAY two'), 'Claude was given the conversation')
    await chat.answered('SAY four', 'four', onCodex)
    assert.deepEqual(await seat(), [codexId, 'official', 'gpt-5.5', 'auto'])
    assert.equal(lastMessage().sandbox, 'workspaceWrite')
    const path = [
      [claudeCodeId, 'official', codexId, 'relay'], [codexId, 'relay', claudeCodeId, 'work'], [claudeCodeId, 'work', codexId, 'official'],
    ]
    assert.deepEqual(chat.changes(), path)
    assert.equal(chat.users(), 4)
    const { segments = [] } = await chat.entry()
    const told = segments.map(({ id, agentId, suppliers, endedAt }) => (
      [id, agentId, suppliers.map(stay => stay.supplierId), endedAt !== undefined]
    ))
    assert.deepEqual(told, [
      [`${ref.id}/0`, claudeCodeId, ['official'], true], [`${ref.id}/1`, codexId, ['relay'], true],
      [`${ref.id}/2`, claudeCodeId, ['work'], true], [`${ref.id}/3`, codexId, ['official'], false],
    ])
    assert.equal((await run.host.listSessions({ hostId }, signal)).length, 1)
    // What each part used is read from its own agent's records, once for each message it was given.
    const callsIn = async (part: number) => {
      const found = []
      for await (const batch of run.host.calls(ref, brandString<SegmentId>(`${ref.id}/${String(part)}`), undefined, signal)) {
        found.push(...batch.calls.map(({ input, output }) => [input, output]), ...batch.gap === undefined ? [] : [batch.gap])
      }
      return found
    }
    const one = [10, 5]
    assert.deepEqual(await Promise.all([0, 1, 2, 3].map(callsIn)), [[one], [one], [one], [one]])
    // 3. Archived and taken back, each part is where its own agent keeps it.
    const codexFiles = () => [homes.relay, homes.codex].map(home => [transcripts(home, 'sessions'), transcripts(home, 'archived_sessions')])
    assert.deepEqual(codexFiles(), [[1, 0], [1, 0]])
    await run.host.mutate(ref, { kind: 'archive' }, signal)
    await until(async () => codexFiles().every(([open, archived]) => open === 0 && archived === 1) && (await chat.entry()).archived, replyMs, 'both Codex parts to be archived')
    await run.host.mutate(ref, { kind: 'unarchive' }, signal)
    await until(async () => codexFiles().every(([open]) => open === 1) && !(await chat.entry()).archived, replyMs, 'both Codex parts back')
    assert.deepEqual([transcripts(homes.own, 'projects'), transcripts(homes.work, 'projects')], [1, 1])
    // 4. The parts left behind are no conversations of the agents' own to take over.
    assert.deepEqual(await run.host.importable({ hostId }, signal), [])
    // 5. After a restart of everything it is the same one, in the same place, and goes on.
    await chat.close()
    await run.stop()
    await stopDaemon()
    run = await start()
    chat = windowOn(run.host, ref)
    await until(async () => (await chat.entry())?.agentId === codexId && chat.users() === 4, replyMs, 'the conversation after the restart')
    assert.deepEqual(chat.changes(), path)
    const { session } = lastMessage()
    await chat.answered('SAY five', 'five')
    assert.deepEqual([lastMessage().session, lastMessage().text], [session, 'SAY five'], 'Codex goes on with the Session it had')
    // Those taken away with the archive and back again are found, and so are the parts of before the restart.
    assert.deepEqual(await Promise.all([0, 1, 2, 3].map(callsIn)), [[one], [one], [one], [one, one]])
    await chat.answered('sixth words', 'ok', onOtherClaude)
    assert.deepEqual((await seat()).slice(0, 2), [claudeCodeId, 'work'])
    await chat.close()
    assert.deepEqual(warnings, [])
  } finally {
    await run.stop()
    await close()
  }
})

test.concurrent('a move that does not come about leaves the conversation where it is, and one asked for during a turn waits and is made once', { timeout: 3 * 60_000 }, async () => {
  const { noted, start, close, paths } = await machine()
  const run = await start()
  try {
    const { supplierId, modelId, modeId, strengthId } = onRelay
    const ref = await run.host.create({ operationId: operation('create'), hostId, agentId: codexId, cwd: paths.work, supplierId, modelId, modeId, strengthId: strengthId! }, signal)
    const chat = windowOn(run.host, ref)
    await chat.answered('SAY one', 'one')
    // 1. Without a key nothing is started, and nothing was sent.
    const wrong = [onKeyless, { ...onClaude, modelId: 'no-such-model' }, { ...onClaude, supplierId: supplier('gone') }]
    for (const to of wrong) {
      await assert.rejects(chat.send('lost?', to), error => codeOf(error) === 'not-switched')
    }
    await assert.rejects(chat.send('nobody', { ...onClaude, agentId: brandString<AgentId>('nobody') }), error => codeOf(error) === 'unsupported')
    assert.deepEqual([chat.users(), (await chat.entry()).supplierId, chat.changes()], [1, 'relay', []])
    await chat.answered('SAY still', 'still')
    // 2. During a turn it is refused, unless it may wait. What waits after it goes where the conversation is by then.
    await chat.send('COUNT 40')
    await until(() => chat.reply().includes('\n3'), replyMs, 'the count')
    await assert.rejects(chat.send('now', onClaude), error => codeOf(error) === 'busy')
    await assert.rejects(chat.send('now', onClaude, 'steer'), error => codeOf(error) === 'invalid')
    const waits = { ...prompt('waited words'), to: onClaude, whenBusy: 'queue' as const }
    const receipts = await Promise.all([run.host.send(ref, waits, signal), run.host.send(ref, waits, signal)])
    assert.equal(receipts[0].messageId, receipts[1].messageId)
    await chat.send('after them', undefined, 'queue')
    await until(() => chat.state.session.queue?.length === 2, replyMs, 'both to wait')
    assert.deepEqual(chat.state.session.queue?.map(({ to }) => to?.agentId), [claudeCodeId, undefined])
    assert.equal((await chat.entry()).agentId, codexId)
    await until(async () => chat.users() === 5 && (await chat.entry()).status === 'idle' && chat.state.session.queue?.length === 0, replyMs, 'both to be sent')
    assert.equal((await chat.entry()).agentId, claudeCodeId)
    assert.equal(chat.changes().length, 1)
    assert.deepEqual(noted('message').filter(({ text }) => text.endsWith('waited words')).map(({ name }) => name), ['claude'])
    // 3. Another window that still means the same move finds it made: it changes what differs and sends.
    await chat.answered('from another window', 'ok', { ...onClaude, modeId: 'acceptEdits' })
    assert.deepEqual([chat.changes().length, (await chat.entry()).modeId], [1, 'acceptEdits'])
    // 4. Two windows that move it at once: it goes to one of them, and neither message is lost without a word.
    const both = await Promise.allSettled([chat.send('SAY left', onRelay), chat.send('SAY right', onRelay)])
    const refused = both.flatMap(outcome => outcome.status === 'rejected' ? [codeOf(outcome.reason)] : [])
    await until(async () => (await chat.entry()).status === 'idle' && (await chat.entry()).agentId === codexId, replyMs, 'the move')
    assert.ok(refused.length <= 1 && refused.every(code => code === 'busy'), JSON.stringify(refused))
    assert.equal(chat.users(), 6 + 2 - refused.length)
    await chat.close()
  } finally {
    await run.stop()
    await close()
  }
})

test('the installed daemon chooses permission from the Claude environment and the Codex version', { timeout: 180_000 }, async () => {
  for (const [cloud, version, expectedClaude, expectedCodex] of [
    ['', '0.115.0', 'auto', 'auto-review'],
    ['CLAUDE_CODE_USE_BEDROCK', '0.114.0', 'default', 'auto'],
    ['CLAUDE_CODE_USE_VERTEX', 'broken', 'default', 'auto'],
  ] as const) {
    const { start, close, paths, noted } = await machine(cloud, version)
    const run = await start()
    try {
      for (const [target, expected] of [[onClaude, expectedClaude], [onCodex, expectedCodex]] as const) {
        const { supplierId, agentId, modelId } = target
        const ref = await run.host.create({
          operationId: operation(agentId), hostId, agentId, cwd: paths.work, supplierId, modelId,
        }, signal)
        const chat = windowOn(run.host, ref)
        assert.equal((await chat.entry()).modeId, expected)
        await chat.answered('hello', 'ok')
        const last = noted('message').at(-1)!
        if (agentId === codexId) assert.equal(last.sandbox, 'workspaceWrite')
        else assert.equal(last.mode, expected)
      }
      assert.deepEqual(noted('stray'), [])
    } finally {
      await run.stop()
      await close()
    }
  }
})
