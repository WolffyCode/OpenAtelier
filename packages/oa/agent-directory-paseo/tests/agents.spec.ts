/** Two agents over one daemon and the Host directory: adding or removing one touches neither the other nor the directory. */
import assert from 'node:assert/strict'
import { test, vi } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { AgentId, OperationId } from '@openatelier/agent-contracts/public'
import { isolation } from '../../../../openatelier/tests/0311/isolation.ts'
import { DirectoryHost } from '../../agent-directory/src/directory.ts'
import { IndexStore } from '../../agent-directory/src/index-store.ts'
import { Roster } from '../../agent-directory/src/roster.ts'
import type { PaseoAgent } from '../src/agent.ts'
import { agentProvider } from '../src/provider.ts'
import { memoryExtensions, noResources } from '../../agent-directory/tests/support/extensions.ts'
import { fakePaseo, fakeRuntime, hostId, providerSnapshot, scripted } from './fake-paseo.ts'

const { signal } = new AbortController()
const second: PaseoAgent = { ...scripted, id: brandString<AgentId>('second'), provider: 'second', label: 'Second' }
const cwd = import.meta.dirname

test('an agent that is removed keeps its Sessions with the reason, the other goes on, and it serves them again when added', async (context) => {
  const { state, client } = fakePaseo()
  const { runtime } = fakeRuntime(client)
  state.entries = [providerSnapshot(), providerSnapshot({ provider: 'second' })]
  const store = await IndexStore.open(isolation(context).env.OA_DATA_ROOT, hostId)
  const roster = new Roster([{ id: scripted.id, label: 'One', enabled: true }, { id: second.id, label: 'Two', enabled: true }])
  const host = new DirectoryHost(store, roster, 2_000, vi.fn(), memoryExtensions().extensions)
  context.onTestFinished(() => host.close())
  const options = { windowRows: 9, backlogLimit: 9, answerTimeoutMs: 99, resources: noResources }
  const register = (agent: PaseoAgent) => host.register(agentProvider(agent, runtime, options, vi.fn()))
  const create = (agent: PaseoAgent) =>
    host.create({ hostId, agentId: agent.id, cwd, operationId: brandString<OperationId>(agent.provider) }, signal)
  const send = (ref: Awaited<ReturnType<typeof create>>, id: string) =>
    host.send(ref, { operationId: brandString<OperationId>(id), prompt: [{ type: 'text', text: 'hi' }] }, signal)
  const listed = async () => {
    const sessions = await host.listSessions({ hostId }, signal)
    return sessions.map(({ agentId, problem, reachable }) => [agentId, problem, reachable]).sort()
  }
  register(scripted)
  const remove = register(second)
  const kept = await create(scripted)
  const lost = await create(second)
  assert.deepEqual(state.agents.map(agent => agent.provider), ['scripted', 'second'])
  assert.deepEqual(await listed(), [['scripted', undefined, true], ['second', undefined, true]])

  remove()
  assert.deepEqual(await listed(), [['scripted', undefined, true], ['second', 'agent-not-connected', false]])
  await assert.rejects(send(lost, 'to-second'), { code: 'oa/offline' })
  assert.equal((await send(kept, 'to-first')).status, 'accepted')
  const states = (await host.listAgents({ hostId, cwd }, signal)).map(({ id, availability }) => [id, availability])
  assert.deepEqual(states.at(1), ['second', 'not-connected'])

  register(second)
  assert.deepEqual(await listed(), [['scripted', undefined, true], ['second', undefined, true]])
  assert.equal((await send(lost, 'to-second')).status, 'accepted')
})
