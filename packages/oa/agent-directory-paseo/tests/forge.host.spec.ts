/** Native forge lookup and delivery through the released daemon, with offline stand-ins for gh and the agents. */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'vitest'
import { claudeCodeId } from '../../agent-claude/src/agent.ts'
import { codexId } from '../../agent-codex/src/agent.ts'
import { operation, until } from '../../agent-codex/tests/support/real-codex-run.ts'
import { hostId, machine, replyMs, signal, supplier, windowOn } from './support/host-machine.ts'

const gh = `#!/bin/sh
case "$1" in
  issue) echo '[{"number":42,"title":"Issue","url":"https://github.com/atelier/editor/issues/42","state":"OPEN","body":"Bug","labels":[]}]' ;;
  pr) echo '[{"number":42,"title":"Fix","url":"https://github.com/atelier/editor/pull/42","state":"OPEN","body":"Patch","labels":[],"headRefName":"fix","baseRefName":"main"}]' ;;
  auth) exit 0 ;;
  *) echo '{}' ;;
esac
`

test('keeps the selected forge resource through delivery, a queued move, withdrawal and a restart', { timeout: 120_000 }, async () => {
  const box = await machine()
  const cwd = box.paths.work
  writeFileSync(join(box.paths.bin, 'gh'), gh, { mode: 0o755 })
  execFileSync('git', ['init', '-q'], { cwd })
  // The daemon probes origin with Git independently of gh. Keep the forge URL for detection but forbid transport.
  execFileSync('git', ['config', '--local', 'protocol.https.allow', 'never'], { cwd })
  execFileSync('git', ['remote', 'add', 'origin', 'https://github.com/atelier/editor.git'], { cwd })
  let run = await box.start()
  const query = { agentId: claudeCodeId, hostId, cwd }
  try {
    const result = await run.host.ask(query, 'searchForge', signal, (provider, scope) => provider.searchForge?.(cwd, '42', scope))
    assert.equal(result.problem, undefined)
    const issue = result.items.find(item => item.type === 'forge_issue')
    const change = result.items.find(item => item.type === 'forge_change_request')
    assert.ok(issue && change, JSON.stringify(result))
    const ref = await run.host.create({ ...query, operationId: operation('start'), supplierId: supplier('official'), modelId: 'claude-haiku-5-5' }, signal)
    let chat = windowOn(run.host, ref)
    const { messageId } = await run.host.send(ref, { operationId: operation('first'), prompt: [{ type: 'text', text: 'Review' }, change] }, signal)
    await until(() => chat.reply() === 'ok', replyMs, 'the answer to the change request')
    const received = box.noted('message').at(-1)?.text ?? ''
    assert.ok(received.includes(change.url) && received.includes('Patch') && !received.includes(issue.url), received)
    await chat.send('COUNT 400')
    await until(() => chat.reply().includes('\n3'), replyMs, 'the count')
    const to = { agentId: codexId, supplierId: supplier('relay'), modelId: 'relay-model', modeId: 'auto' }
    const queued = await run.host.send(ref, { operationId: operation('wait'), prompt: [issue], to, whenBusy: 'queue' }, signal)
    await until(() => !!chat.state.session.queue?.length, replyMs, 'the queued issue')
    const withdrawn = await run.host.withdraw(ref, queued.messageId, signal)
    assert.deepEqual(withdrawn.prompt.at(-1), issue)
    await run.backend.chat.cancel(ref.id)
    await until(async () => (await chat.entry()).status === 'idle', replyMs, 'the stopped count')
    await run.host.send(ref, { operationId: operation('move'), prompt: [{ type: 'text', text: 'Review' }, issue], to }, signal)
    await until(() => box.noted('message').some(item => item.name === 'codex' && item.text.includes(issue.url)), replyMs, 'the issue on Codex')
    await chat.close()
    await run.stop()
    await box.stopDaemon()
    run = await box.start()
    chat = windowOn(run.host, ref)
    await until(() => chat.users() >= 3, replyMs, 'the resumed conversation')
    const shown = chat.ordered().flatMap(({ item }) => item.kind === 'update' && item.update.sessionUpdate === 'user_message_chunk'
      && item.update.messageId === messageId ? item.update.attachments ?? [] : [])
    assert.deepEqual(shown.map(item => item.type), ['forge_change_request'])
    assert.equal(shown[0]?.type === 'forge_change_request' && shown[0].url, change.url)
    await chat.close()
  } finally {
    await run.stop()
    await box.close()
  }
})
