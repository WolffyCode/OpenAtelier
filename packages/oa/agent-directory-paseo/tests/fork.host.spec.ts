/** Fork on the private daemon with the stand-in CLI and a local repository. */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { test } from 'vitest'
import { codexId } from '../../agent-codex/src/agent.ts'
import { operation, until } from '../../agent-codex/tests/support/real-codex-run.ts'
import { hostId, machine, replyMs, signal, supplier, windowOn } from './support/host-machine.ts'

test('a fork keeps just the selected reply and a live snapshot stays fixed through the first send', { timeout: 120_000 }, async () => {
  const { start, paths, close, noted } = await machine()
  const run = await start()
  try {
    const input = { hostId, agentId: codexId, cwd: paths.work, supplierId: supplier('relay'), modelId: 'relay-model', modeId: 'auto', strengthId: 'low' }
    const ref = await run.host.create({ ...input, operationId: operation('source') }, signal)
    const chat = windowOn(run.host, ref)
    await chat.answered('SAY first-reply', 'first-reply')
    await chat.answered('SAY second-reply', 'second-reply')
    const replies = chat.ordered().filter(({ item }) => item.kind === 'update' && item.update.sessionUpdate === 'agent_message_chunk')
    for (const [index, row] of replies.entries()) {
      const { epoch, seq } = row.position!
      const boundary = { position: { epoch, seq }, ...row.nativeMessageId && { messageId: row.nativeMessageId } }
      const { snapshot } = await run.host.fork(ref, { workspace: false, boundary }, signal)
      assert.equal(snapshot.includes('second-reply'), index > 0)
      assert.ok(snapshot.includes('first-reply'))
    }
    assert.equal(replies.length, 2)
    assert.equal((await run.host.fork(ref, { workspace: true }, signal)).path, undefined)
    await chat.send('COUNT 40')
    await until(() => chat.reply().includes('\n3'), replyMs, 'count starts')
    const { snapshot } = await run.host.fork(ref, { workspace: false }, signal)
    assert.ok(snapshot.includes('\n3'))
    assert.ok(!snapshot.includes('\n40'))
    await until(() => chat.reply().includes('\n40'), replyMs, 'source completes')
    for (const whenBusy of ['steer', 'queue', 'interrupt'] as const) {
      const child = await run.host.create({ ...input, operationId: operation(whenBusy), origin: { ref, snapshot } }, signal)
      const branch = windowOn(run.host, child)
      await branch.send('SAY child', undefined, whenBusy)
      await until(() => branch.reply() === 'child', replyMs, 'first reply')
      const sent = noted('message').at(-1)!.text
      assert.equal(sent.split(snapshot).length, 2)
      assert.ok(!sent.includes('\n40'))
      await branch.answered('SAY again', 'again')
      assert.ok(!noted('message').at(-1)!.text.includes(snapshot))
      await branch.close()
    }
    await chat.close()
  } finally {
    await run.stop()
    await close()
  }
})

test('the daemon names a checkout from a committed base without moving unstaged edits', { timeout: 120_000 }, async () => {
  const { start, paths, close } = await machine()
  const git = (...args: string[]) => execFileSync('git', args, { cwd: paths.work, encoding: 'utf8' }).trim()
  git('init', '-b', 'main')
  const note = join(paths.work, 'note')
  writeFileSync(note, 'committed')
  git('add', 'note')
  git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-m', 'initial')
  writeFileSync(note, 'dirty')
  const run = await start()
  try {
    const ref = await run.host.create({ hostId, operationId: operation('source'), cwd: paths.work, agentId: codexId,
      supplierId: supplier('relay'), modelId: 'relay-model', modeId: 'auto', strengthId: 'low' }, signal)
    const chat = windowOn(run.host, ref)
    await chat.answered('SAY ready', 'ready')
    const { path } = await run.host.fork(ref, { workspace: true }, signal)
    assert.ok(path && path.startsWith(join(paths.data, 'paseo', 'worktrees') + '/'))
    assert.equal(git('-C', path, 'branch', '--show-current'), basename(path))
    assert.equal(readFileSync(join(path, 'note'), 'utf8'), 'committed')
    assert.equal(readFileSync(note, 'utf8'), 'dirty')
    await chat.close()
  } finally {
    await run.stop()
    await close()
  }
})
