/**
 * Agents that open others with Paseo's own tools, behind the released private daemon. The commands are stand-ins
 * (`support/stand-in-cli.mjs`): no agent, account or network is used.
 */
import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Destination, SessionEntry } from '@openatelier/agent-contracts/public'
import { test } from 'vitest'
import { claudeCodeId } from '../../agent-claude/src/agent.ts'
import { codexId } from '../../agent-codex/src/agent.ts'
import { operation, prompt, until } from '../../agent-codex/tests/support/real-codex-run.ts'
import { hostId, key, machine, replyMs, signal, supplier, windowOn } from './support/host-machine.ts'

const onWork: Destination = { agentId: claudeCodeId, supplierId: supplier('work'), modelId: 'work-model', modeId: 'bypassPermissions' }
const onRelay: Destination = { agentId: codexId, supplierId: supplier('relay'), modelId: 'relay-model', strengthId: 'low', modeId: 'full-access' }

/** @returns Files under a directory that hold the key. One the daemon replaced meanwhile does not. */
function filesWithKey(directory: string): string[] {
  const files = readdirSync(directory, { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile()).map(entry => join(entry.parentPath, entry.name))
  return files.filter(file => existsSync(file) && readFileSync(file).includes(key))
}

type Machine = Awaited<ReturnType<typeof machine>>
type Run = Awaited<ReturnType<Machine['start']>>

/** What the stand-in of a conversation does with Paseo's tools, and what came of it. */
function toolsOf({ noted }: Machine, { host }: Run) {
  const entries = () => host.listSessions({ hostId }, signal)
  const entry = async (title: string): Promise<SessionEntry> => (await entries()).find(session => session.title === title)!
  /** What the daemon told an agent of another one it follows. */
  const notices = (title: string) => noted('message').filter(({ text }) => text.startsWith('Agent ') && text.includes(`(${title})`))
  const answered = (tool: string) => noted('tool').filter(note => note.tool === tool)
  return { entries, entry, notices, answered }
}

/** @returns The line that has the stand-in open an agent. */
function opening(title: string, words: string, provider: string, more: object = {}): string {
  return `TOOL paseo create_agent ${JSON.stringify({ provider, title, initialPrompt: words, ...more })}`
}

/** @returns The daemon's ids of the providers an agent may name, by what they are called. */
function providersIn(text: string): Map<string, string> {
  const { providers } = JSON.parse(text.slice(text.indexOf('{"providers"'))) as { providers: { id: string; label: string }[] }
  return new Map(providers.map(({ id, label }) => [label, id]))
}

test('an agent of either CLI opens one on a connection of the other, which is a conversation under it and is told of once', { timeout: 3 * 60_000 }, async () => {
  const box = await machine()
  const run = await box.start()
  const { entry, notices, answered } = toolsOf(box, run)
  try {
    for (const [from, to, label, command] of [[onWork, onRelay, 'Relay', 'codex'], [onRelay, onWork, 'Work', 'claude']] as const) {
      const ref = await run.host.create({ operationId: operation('create'), hostId, cwd: box.paths.work, ...from }, signal)
      const chat = windowOn(run.host, ref)
      await chat.answered('TOOL paseo list_providers {}\nSAY listed', 'listed')
      const providers = providersIn(answered('list_providers').at(-1)!.text)
      const id = providers.get(label)
      // One without its key is refused with the reason, never started on another account.
      await chat.answered(`${opening('keyless', 'SAY nothing', `${providers.get('Keyless')}/relay-model`)}\nSAY refused`, 'refused')
      assert.deepEqual([answered('create_agent').at(-1)?.isError, await entry('keyless')], [true, undefined])
      assert.match(answered('create_agent').at(-1)!.text, /Keyless cannot be started: its key is missing/u)
      const title = `child on ${label}`
      await run.host.send(ref, prompt(`${opening(title, 'SAY found it', `${id}/${to.modelId}`, { settings: { modeId: to.modeId } })}\nSAY opened`), signal)
      await until(() => notices(title).length > 0, replyMs, 'the notice')
      assert.equal(answered('create_agent').at(-1)?.isError, false)
      const child = await entry(title)
      const { agentId, supplierId, modelId, modeId } = child
      assert.deepEqual([child.parent?.id, agentId, supplierId, modelId, modeId], [ref.id, to.agentId, to.supplierId, to.modelId, to.modeId])
      const given = box.noted('message').findLast(({ text }) => text.startsWith('SAY found it\n'))
      assert.deepEqual([given?.name, given?.key], [command, label === 'Relay' ? key : ''])
      // The call leads to the conversation, the notice as well, and what the parent wrote stands first there.
      await until(() => chat.ordered().some(({ item }) => item.kind === 'update' && item.update.sessionUpdate === 'agent_notice'), replyMs, 'the notice shown')
      const updates = chat.ordered().flatMap(({ item }) => item.kind === 'update' ? [item.update] : [])
      assert.deepEqual(updates.flatMap(update => 'opened' in update ? [update.opened] : []), [child.ref])
      assert.deepEqual(updates.flatMap(update => update.sessionUpdate === 'agent_notice' ? [[update.event, update.from]] : []), [['finished', child.ref]])
      const childChat = windowOn(run.host, child.ref)
      await until(() => childChat.ordered().length > 0, replyMs, 'the rows of the child')
      const [first] = childChat.ordered()
      assert.ok(first?.item.kind === 'update' && first.item.update.sessionUpdate === 'agent_notice')
      assert.deepEqual([first.item.update.event, first.item.update.text, first.item.update.from], ['message', 'SAY found it', ref])
      await childChat.close()
      await chat.close()
      assert.equal(notices(title).length, 1)
    }
    assert.deepEqual([box.noted('stray'), box.warnings, filesWithKey(box.paths.data)], [[], [], []])
  } finally {
    await run.stop()
    await box.close()
  }
})

test('one at work is detached without being stopped, a closed parent is woken to be told, and the others are put away and come back with it', { timeout: 3 * 60_000 }, async () => {
  const box = await machine()
  let run = await box.start()
  let tools = toolsOf(box, run)
  try {
    const ref = await run.host.create({ operationId: operation('create'), hostId, cwd: box.paths.work, ...onWork }, signal)
    const chat = windowOn(run.host, ref)
    await chat.answered('TOOL paseo list_providers {}\nSAY listed', 'listed')
    const id = providersIn(tools.answered('list_providers').at(-1)!.text).get('Work')
    const open = (title: string, words: string) => opening(title, words, `${id}/work-model`, { settings: { modeId: 'bypassPermissions' } })
    await run.host.send(ref, prompt([open('apart', 'COUNT 40'), open('stays', 'SAY done'), 'SAY opened'].join('\n')), signal)
    await until(async () => (await tools.entry('apart'))?.status === 'running' && tools.notices('stays').length > 0, replyMs, 'both')
    const { ref: apart } = await tools.entry('apart')
    await run.host.mutate(apart, { kind: 'detach' }, signal)
    assert.deepEqual([(await tools.entry('apart')).parent, (await tools.entry('apart')).status], [undefined, 'running'])
    const apartChat = windowOn(run.host, apart)
    await until(() => apartChat.reply()?.trimEnd().endsWith('40'), replyMs, 'its last word')
    await apartChat.close()
    assert.equal(tools.notices('apart').length, 0)
    await chat.close()

    // The daemon starts the parent by itself to tell it, once neither of the two runs any more.
    await run.stop()
    await box.stopDaemon()
    run = await box.start()
    tools = toolsOf(box, run)
    const stays = await tools.entry('stays')
    assert.equal(stays.parent?.id, ref.id)
    const before = tools.notices('stays').length
    const childChat = windowOn(run.host, stays.ref)
    await childChat.answered('SAY more', 'more')
    await until(() => tools.notices('stays').length === before + 1, replyMs, 'the parent to be told')
    await childChat.close()

    await run.host.mutate(ref, { kind: 'archive' }, signal)
    const archived = async () => Object.fromEntries(await Promise.all(['apart', 'stays'].map(async title => [title, (await tools.entry(title)).archived] as const)))
    await until(async () => (await archived()).stays === true, replyMs, 'the one below to be put away')
    assert.equal((await archived()).apart, false)
    await run.host.mutate(ref, { kind: 'unarchive' }, signal)
    await until(async () => (await archived()).stays === false, replyMs, 'the one below to be back')

    await run.host.mutate(ref, { kind: 'archive' }, signal)
    await until(async () => (await tools.entry('stays')).isArchivedAlong === true, replyMs, 'the one below to be put away again')
    await run.host.mutate(stays.ref, { kind: 'detach' }, signal)
    await until(async () => (await archived()).stays === false, replyMs, 'the one that went off to be back')
    assert.equal((await tools.entry('stays')).parent, undefined)
    assert.deepEqual([box.noted('stray'), box.warnings], [[], []])
  } finally {
    await run.stop()
    await box.close()
  }
})
