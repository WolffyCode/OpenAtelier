/** What a conversation offers after `/`, and who carries a command out. */
import { brandString } from '@deepseek-ai/dsh-brand'
import type { Command, SupplierId } from '@openatelier/agent-contracts/public'
import { expect, it, vi } from 'vitest'
import { AgentCommands, type Speaker } from '../src/client/directory/commands.ts'
import { dictionaries } from '../src/client/locales.ts'
import { entryOf, hostId, refused, scopeWith, sessionId, succeeded, translate } from './support/directory.client.ts'

const context: Command = { name: 'context', aliases: [], description: '', kind: 'command', runner: 'agent' }
const clear: Command = {
  name: 'clear', aliases: ['new'], kind: 'command', runner: 'app', action: 'new-session',
}

function setup(reported?: readonly Command[]) {
  const { ctx, catalog } = scopeWith({})
  const changed = vi.fn()
  ctx.on('session-sources/commands-changed', changed)
  const say = vi.fn<Speaker['say']>(() => succeeded(undefined))
  const query = { hostId, agentId: entryOf([]).agentId, cwd: '/work' }
  const commands = new AgentCommands(ctx, { queryOf: () => query, reportedOf: () => reported, say }, translate)
  const names = async () => {
    const list = await commands.list(sessionId)
    return list.ok ? list.value.map(({ name }) => name) : list.error.message
  }
  return { commands, catalog, changed, say, names, query }
}

it('sends an agent its own commands as text and carries out the ones of the interface, offering only what can be done', async () => {
  const { commands, changed, say, names, catalog } = setup([context, clear])
  expect(await names()).toEqual(['context'])
  const run = vi.fn()
  const stop = commands.register('new-session', run)
  expect(changed).toHaveBeenCalledWith(sessionId)
  expect(await commands.list(sessionId)).toMatchObject({ value: [{}, { name: 'clear', aliases: ['new'], description: 'Archive this conversation and start a new one in its place' }] })
  expect(await commands.execute(sessionId, '/context now')).toMatchObject({ ok: true, value: { result: { kind: 'success' } } })
  expect(say).toHaveBeenCalledExactlyOnceWith(sessionId, '/context now')
  await commands.execute(sessionId, '/new  one more ')
  expect(run).not.toHaveBeenCalled()
  await commands.execute(sessionId, '/new')
  expect(run).toHaveBeenCalledWith(sessionId, '')
  run.mockRejectedValueOnce(new Error('No room'))
  expect(await commands.execute(sessionId, '/clear')).toMatchObject({ ok: false, error: { code: 'session/source-refused', message: 'No room' } })
  expect(await commands.execute(sessionId, '/other')).toEqual({ ok: true, value: undefined })
  stop()
  expect(await names()).toEqual(['context'])
  expect(catalog.commands).not.toHaveBeenCalled()
})

it('says in the language chosen now what a command of the interface does, and passes on what the agent says of its own', async () => {
  let isChinese = false
  const { ctx } = scopeWith({})
  const changed = vi.fn()
  ctx.on('session-sources/commands-changed', changed)
  const plan: Command = { name: 'plan', aliases: [], kind: 'command', runner: 'app', action: 'plan' }
  const fork: Command = { name: 'branch', aliases: ['fork'], kind: 'command', runner: 'app', action: 'fork' }
  const own: Command = { name: 'review', aliases: [], description: 'Review a PR', input: { hint: '[pr]' }, kind: 'skill', runner: 'agent' }
  const speaker: Speaker = { queryOf: () => undefined, reportedOf: () => [plan, fork, own], say: () => succeeded(undefined) }
  const commands = new AgentCommands(ctx, speaker, (key, params) => isChinese ? dictionaries.zh[key] : translate(key, params))
  commands.register('plan', vi.fn())
  commands.register('fork', vi.fn())
  const listed = { name: 'review', description: 'Review a PR', input: { hint: '[pr]', optional: true } }
  expect(await commands.list(sessionId)).toEqual({ ok: true, value: [
    { name: 'plan', description: 'Plan first, and change nothing until you approve', input: { hint: '[what to plan]', optional: true } },
    { name: 'branch', aliases: ['fork'], description: 'Continue from here in a new conversation' }, listed,
  ] })
  changed.mockClear()
  isChinese = true
  commands.relabel()
  expect(changed).toHaveBeenCalledExactlyOnceWith(sessionId)
  expect(await commands.list(sessionId)).toEqual({ ok: true, value: [
    { name: 'plan', description: '先做计划，你同意了再动手', input: { hint: '[要计划什么]', optional: true } },
    { name: 'branch', aliases: ['fork'], description: '从这里另开一个对话接着聊' }, listed,
  ] })
})

it('asks the agent once while the conversation reports none, and leaves the line to the message where it cannot say', async () => {
  const { commands, catalog, names, query } = setup()
  catalog.commands.mockReturnValueOnce(refused('oa/unsupported'))
  expect(await names()).toEqual([])
  catalog.commands.mockReturnValueOnce(refused('oa/offline'))
  expect(await names()).toBe('This CLI cannot be reached. Try again later')
  catalog.commands.mockReturnValue(succeeded([context]))
  expect(await names()).toEqual(['context'])
  await names()
  expect(catalog.commands).toHaveBeenCalledTimes(3)
  expect(catalog.commands).toHaveBeenLastCalledWith(query)
  commands.changed(sessionId)
  await names()
  expect(catalog.commands).toHaveBeenCalledTimes(4)
})

it('asks again when another connection was chosen before the answer came', async () => {
  const { ctx, catalog } = scopeWith({})
  const queryOn = (id: string) => ({ hostId, agentId: entryOf([]).agentId, cwd: '/work', supplierId: brandString<SupplierId>(id) })
  let query = queryOn('one')
  const commands = new AgentCommands(ctx, { queryOf: () => query, reportedOf: () => undefined, say: () => succeeded(undefined) }, translate)
  catalog.commands.mockImplementationOnce(() => {
    query = queryOn('two')
    return succeeded([clear])
  }).mockReturnValue(succeeded([context]))
  expect(await commands.list(sessionId)).toMatchObject({ value: [{ name: 'context' }] })
  expect(catalog.commands.mock.calls.map(([asked]) => (asked as { readonly supplierId: string }).supplierId)).toEqual(['one', 'two'])
})
