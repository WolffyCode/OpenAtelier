/**
 * A conversation has one id, the one Paseo has for it, however it came about. The released paseo service runs stand-ins for
 * the commands (`agent-directory-paseo/tests/support/stand-in-cli.mjs`): no agent, account or network is used.
 */
import { randomUUID } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Destination, SessionRef } from '@openatelier/agent-contracts/public'
import { expect, it } from 'vitest'
import { claudeCodeId } from '../../agent-claude/src/agent.ts'
import { codexId } from '../../agent-codex/src/agent.ts'
import { operation, until } from '../../agent-codex/tests/support/real-codex-run.ts'
import { hostId, machine, replyMs, signal, supplier, windowOn } from '../../agent-directory-paseo/tests/support/host-machine.ts'

const caseMs = 3 * 60_000
const onClaude: Destination = { agentId: claudeCodeId, supplierId: supplier('official'), modelId: 'claude-haiku-5-5', modeId: 'default' }
const onCodex: Destination = { agentId: codexId, supplierId: supplier('relay'), modelId: 'relay-model', strengthId: 'low', modeId: 'auto' }

type Box = Awaited<ReturnType<typeof machine>>
type Run = Awaited<ReturnType<Box['start']>>

/** @returns every conversation of the paseo service by its id, with its name and what it does. */
async function told({ backend }: Run) {
  const { entries } = await backend.agents.list()
  return new Map(entries.map(({ agent }) => [agent.id, agent]))
}

/** A conversation Claude had in a terminal. */
function inTerminal({ paths, homes }: Box): string {
  const sessionId = randomUUID()
  const cwd = paths.work
  const folder = join(homes.own, 'projects', cwd.replaceAll(/[^a-zA-Z0-9]/gu, '-'))
  const common = { cwd, sessionId, timestamp: new Date().toISOString(), version: '2.1.354', isSidechain: false, userType: 'external' }
  const uuid = randomUUID()
  const reply = {
    id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-haiku-5-5', content: [{ type: 'text', text: 'Noted.' }], stop_reason: 'end_turn',
  }
  const rows = [
    { ...common, type: 'user', uuid, parentUuid: null, message: { role: 'user', content: 'Remember this.' } },
    { ...common, type: 'assistant', uuid: randomUUID(), parentUuid: uuid, message: reply },
  ]
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, `${sessionId}.jsonl`), rows.map(row => JSON.stringify(row)).join('\n') + '\n')
  return sessionId
}

it.concurrent.each([['Claude', onClaude], ['Codex', onCodex]])(
  'a new conversation with %s is stopped and renamed by its id, which a restart keeps', { timeout: caseMs }, async (_name, seat) => {
    const box = await machine()
    let run = await box.start()
    try {
      const ref = await run.host.create({ operationId: operation('create'), hostId, cwd: box.paths.work, ...seat }, signal)
      const chat = windowOn(run.host, ref)
      expect([...(await told(run)).keys()]).toEqual([ref.id])
      await chat.send('COUNT 400')
      await until(() => chat.reply().includes('\n3'), replyMs, 'the count')
      await run.backend.chat.cancel(ref.id)
      await until(async () => (await chat.entry()).status === 'idle', replyMs, 'the stopped count')
      await until(() => chat.ordered().some(({ item }) => item.kind === 'turn-end' && item.reason === 'cancelled'), replyMs, 'the word that it was stopped')
      await run.backend.agents.update(ref.id, { name: 'Harbour notes' })
      await until(async () => (await chat.entry()).title === 'Harbour notes', replyMs, 'the name')
      await chat.close()
      await run.stop()
      await box.stopDaemon()

      run = await box.start()
      const later = windowOn(run.host, ref)
      expect((await told(run)).get(ref.id)?.title).toBe('Harbour notes')
      expect((await later.entry()).title).toBe('Harbour notes')
      await later.answered('SAY back', 'back')
      expect([...(await told(run)).keys()]).toEqual([ref.id])
      await later.close()
    } finally {
      await run.stop()
      await box.close()
    }
  },
)

it.concurrent('one taken over from a terminal and one an agent opened have the id Paseo gave them', { timeout: caseMs }, async () => {
  const box = await machine()
  const key = inTerminal(box)
  const run = await box.start()
  try {
    const [found] = await run.host.importable({ hostId, agentId: claudeCodeId }, signal)
    const taken = await run.host.import({
      operationId: operation('import'), hostId, agentId: claudeCodeId, key, ...found?.supplierId === undefined ? {} : { supplierId: found.supplierId },
    }, signal)
    expect([...(await told(run)).keys()]).toEqual([taken.id])
    const chat = windowOn(run.host, taken)
    await until(() => chat.users() > 0, replyMs, 'the terminal history')
    await chat.answered('SAY here', 'here')

    // The suite offers agents a connection of its own, not the account of whoever runs it.
    const { entries: providers } = await run.backend.providers.snapshot()
    const work = providers.find(({ label }) => label === 'Work')?.provider ?? ''
    const opening = { provider: `${work}/work-model`, title: 'child', initialPrompt: 'SAY found', settings: { modeId: 'default' } }
    await run.backend.settings.mode(taken.id, 'bypassPermissions')
    await chat.send(`TOOL paseo create_agent ${JSON.stringify(opening)}\nSAY opened`)
    const child = await until(async () => (await run.host.listSessions({ hostId }, signal)).find(({ title }) => title === 'child'), replyMs, 'the child')
    const parent: SessionRef | undefined = child.parent
    expect(parent).toEqual(taken)
    expect(new Set((await told(run)).keys())).toEqual(new Set([taken.id, child.ref.id]))
    await run.backend.agents.update(child.ref.id, { name: 'renamed child' })
    await until(async () => (await told(run)).get(child.ref.id)?.title === 'renamed child', replyMs, 'the name of the child')
    await chat.close()
  } finally {
    await run.stop()
    await box.close()
  }
})
