/**
 * Going back, going on elsewhere and taking over on the real `codex` command against the scripted model: a Session
 * goes back to an earlier message, another Session goes on from it, and one made in Codex's terminal is taken over
 * here. Optional and local only, like real-codex.host.spec.ts.
 */
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { spawn } from 'node-pty'
import { test } from 'vitest'
import type { SessionRef } from '@openatelier/agent-contracts/public'
import { fakeResponses } from './support/fake-responses.ts'
import { offlineKeyName } from './support/offline-codex.ts'
import {
  agentId, follow, hostId, isEnabled, model, operation, prepareCodex, prompt, replyMs, start, until, workspace,
} from './support/real-codex-run.ts'

test.skipIf(!isEnabled)('a Codex Session goes back, goes on in another, and one from the terminal is taken over', { timeout: 10 * 60_000 }, async () => {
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
    const idle = async (ref: SessionRef) => (await host.listSessions({ hostId }, signal)).find(session => session.ref.id === ref.id)?.status === 'idle'
    const answered = async (ref: SessionRef, conversation: ReturnType<typeof follow>, text: string) => {
      const before = conversation.users()
      await host.send(ref, prompt(text), signal)
      await until(async () => conversation.users() > before && conversation.reply() !== '' && await idle(ref), replyMs, `the reply to ${text}`)
      return conversation.reply()
    }
    const ref = await host.create({ operationId: operation('create'), hostId, agentId, cwd: paths.work, ...model }, signal)
    const conversation = follow(host, ref)
    assert.equal(await answered(ref, conversation, 'SAY heron'), 'heron')
    assert.equal(await answered(ref, conversation, 'SAY badger'), 'badger')
    assert.equal(await answered(ref, conversation, 'SAY crane'), 'crane')
    const [earlier, middle, later] = conversation.messageIds()
    assert.ok(earlier && middle && later, JSON.stringify(conversation.messageIds()))
    // 1. The conversation goes back to before the latest message; the files cannot.
    await assert.rejects(host.rewind(ref, { to: later, scope: 'files' }, signal))
    await host.rewind(ref, { to: later, scope: 'conversation' }, signal)
    await until(() => conversation.messageIds().length === 2, replyMs, 'the latest message to be taken back')
    // Codex goes on in a new thread, and goes back again in that one, to a message from before the first time.
    await host.rewind(ref, { to: middle, scope: 'conversation' }, signal)
    await until(() => conversation.messageIds().length === 1, replyMs, 'the middle message to be taken back')
    assert.equal(await answered(ref, conversation, 'RECALL'), 'heron')
    const seen = fake.seen.at(-1)?.users ?? []
    assert.ok(!seen.some(text => text.includes('badger') || text.includes('crane')), JSON.stringify(seen))
    // The threads left behind are not offered as Sessions made elsewhere.
    assert.deepEqual(await host.importable({ hostId, agentId }, signal), [])
    // 2. Another Session goes on from the earlier message, with the conversation so far as text. One of another agent
    // takes the same way (textOfSession); the Host only asks the agent taking over to offer `carry-in`.
    const [codexEntry] = await host.listAgents({ hostId, cwd: paths.work }, signal, agentId)
    assert.ok(codexEntry?.capabilities.includes('carry-in'), JSON.stringify(codexEntry?.capabilities))
    const reply = conversation.ordered().find(({ item }) => item.kind === 'update' && item.update.sessionUpdate === 'agent_message_chunk')
    const { epoch, seq } = reply!.position!
    const captured = await host.fork(ref, { workspace: false, boundary: { position: { epoch, seq } } }, signal)
    const fork = await host.create({ operationId: operation('fork'), hostId, agentId, cwd: paths.work, ...model, origin: { ref, ...captured } }, signal)
    const other = follow(host, fork)
    await until(() => other.state.frames > 0, replyMs, 'the Session going on')
    assert.equal(await answered(fork, other, 'SAY onward'), 'onward')
    const carried = fake.seen.at(-1)?.prompt ?? ''
    assert.ok(carried.includes('[User] SAY heron') && !carried.includes('badger'), carried)
    assert.equal(other.text('user_message_chunk'), 'SAY onward', 'the conversation carried is not shown as a message of the user')
    await other.close()
    await conversation.close()
    // 3. A Session made in Codex's own terminal is taken over. Codex lists only Sessions of its terminal and of editors,
    // not of `codex exec`, so its terminal runs in a pseudo-terminal, trusting the directory as a Session here does.
    const listed = new Set((await host.importable({ hostId, agentId }, signal)).map(({ key: listedKey }) => listedKey))
    const environment = {
      PATH: `${paths.bin}:${dirname(process.execPath)}:/usr/bin:/bin`, HOME: paths.home, CODEX_HOME: paths.codex, [offlineKeyName]: key,
      NO_PROXY: '127.0.0.1,localhost', no_proxy: '127.0.0.1,localhost', TERM: 'xterm-256color',
    }
    const trusted = `projects={${JSON.stringify(paths.work)}={trust_level="trusted"}}`
    const terminal = spawn(join(paths.bin, 'codex'), ['-c', trusted, '-m', model.modelId, 'SAY lantern'], {
      name: 'xterm-256color', cols: 120, rows: 40, cwd: paths.work, env: environment,
    })
    terminal.onData((screen) => {
      // Codex asks where the cursor is before it draws, and offers a newer model first; the model of the run is kept.
      if (screen.includes('\u001B[6n')) terminal.write('\u001B[1;1R')
      if (screen.replaceAll(/\u001B\[[\d;?]*[a-z]/giu, '').includes('existing')) setTimeout(() => { terminal.write('2\r') }, 300)
    })
    const session = await (async () => {
      await until(() => fake.seen.some(request => request.prompt === 'SAY lantern'), replyMs, 'the terminal to ask the model')
      return until(async () => (await host.importable({ hostId, agentId }, signal)).find(({ key: found }) => !listed.has(found)), replyMs, 'the terminal Session to be listed')
    })().finally(() => { terminal.kill() })
    const taken = await host.import({ operationId: operation('import'), hostId, agentId, key: session.key }, signal)
    const imported = follow(host, taken)
    await until(() => imported.text('user_message_chunk').includes('lantern'), replyMs, 'the history taken over')
    assert.ok(!(await host.importable({ hostId, agentId }, signal)).some(({ key: found }) => found === session.key), 'a Session taken over is listed no more')
    assert.equal(await answered(taken, imported, 'RECALL'), 'lantern')
    await imported.close()
  } finally {
    if (first) await first.stop().catch((error: unknown) => { console.warn(`stop failed: ${String(error)}`) })
    await fake.close()
    rmSync(run.root, { recursive: true, force: true })
  }
})
