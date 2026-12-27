/** Taking over a terminal transcript through the released daemon, with only the stand-in CLI. */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'vitest'
import { claudeCodeId } from '../../agent-claude/src/agent.ts'
import { operation, until } from '../../agent-codex/tests/support/real-codex-run.ts'
import { hostId, key, machine, replyMs, signal, supplier, windowOn } from './support/host-machine.ts'

test.each([
  { recorded: 'glm-5.3-flash', model: 'glm-5.3-flash[1m]', connection: 'relay', token: key },
  { recorded: 'claude-haiku-5-5', model: 'claude-haiku-5-5', connection: 'official', token: '' },
])('a terminal Session in a shared directory resumes on $connection, even after restart', { timeout: 120_000 }, async ({ recorded, model, connection, token }) => {
  const { paths, homes, start, stopDaemon, close, noted } = await machine()
  const cwd = paths.work
  const folder = join(homes.own, 'projects', cwd.replaceAll(/[^a-zA-Z0-9]/gu, '-'))
  const sessionId = randomUUID()
  const common = { cwd, sessionId, timestamp: new Date().toISOString(), version: '2.1.354', isSidechain: false, userType: 'external' }
  const uuid = randomUUID()
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, `${sessionId}.jsonl`), [
    { ...common, type: 'user', uuid, parentUuid: null, message: { role: 'user', content: 'Remember this.' } },
    { ...common, type: 'assistant', uuid: randomUUID(), parentUuid: uuid, message: {
      id: 'msg_1', type: 'message', role: 'assistant', model: recorded, content: [{ type: 'text', text: 'Noted.' }], stop_reason: 'end_turn',
    } },
  ].map(row => JSON.stringify(row)).join('\n') + '\n')
  let run = await start()
  try {
    const [found] = await run.host.importable({ hostId, agentId: claudeCodeId }, signal)
    assert.equal(found?.key, sessionId)
    assert.equal(found?.supplierId, supplier(connection))
    const ref = await run.host.import({ operationId: operation('import'), hostId, agentId: claudeCodeId, key: sessionId, supplierId: found.supplierId }, signal)
    for (const answer of ['first', 'second']) {
      const chat = windowOn(run.host, ref)
      await until(() => chat.users() > 0, replyMs, 'the terminal history')
      const starts = () => noted('start').filter(note => note.session === sessionId).length
      if (answer === 'first') assert.equal(starts(), 1)
      assert.equal((await chat.entry()).modelId, model)
      await chat.answered(`SAY ${answer}`, answer)
      if (answer === 'first') assert.equal(starts(), 1)
      const message = noted('message').at(-1)
      assert.deepEqual([message?.session, message?.key, message?.model], [sessionId, token, model])
      assert.equal((await chat.entry()).supplierId, connection)
      if (answer === 'second' && connection === 'official') {
        const next = 'claude-opus-5-6'
        await run.host.act(ref, 'configure', signal, (channel, native, scope) =>
          channel.configure?.(native, { configId: 'model', value: next }, scope))
        await chat.answered('SAY changed', 'changed')
        assert.equal((await chat.entry()).modelId, next)
        assert.equal(noted('message').at(-1)?.model, next)
      }
      await chat.close()
      if (answer === 'first') {
        await run.stop()
        await stopDaemon()
        run = await start()
      }
    }
  } finally {
    await run.stop()
    await close()
  }
})
