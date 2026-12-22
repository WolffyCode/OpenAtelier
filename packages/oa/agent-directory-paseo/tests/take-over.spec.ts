/** Taking over a Session through the directory, whose list it has to be in, when its agent does not start; and a first message
 * while a connection's command has not answered yet.
 */
import assert from 'node:assert/strict'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { onTestFinished, test, vi } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import { remoteErrorOf } from '@deepseek-ai/dsh-typert-protocol'
import type { OperationId, SupplierId } from '@openatelier/agent-contracts/public'
import { DirectoryHost } from '../../agent-directory/src/directory.ts'
import { IndexStore } from '../../agent-directory/src/index-store.ts'
import { Roster } from '../../agent-directory/src/roster.ts'
import { memoryExtensions, noResources } from '../../agent-directory/tests/support/extensions.ts'
import type { CommandCheck, PaseoAgent } from '../src/agent.ts'
import { agentProvider } from '../src/provider.ts'
import { fakePaseo, fakeRuntime, hostId, providerSnapshot, scripted } from './fake-paseo.ts'

const { signal } = new AbortController()
const [work, relay, official] = ['work', 'relay', 'official'].map(id => brandString<SupplierId>(id)) as [SupplierId, SupplierId, SupplierId]
const models = [{ id: 'm', label: 'M', description: '', strengths: [] }]
const waitMs = 2_000

/** A Host over one daemon, which another Host may take the place of. */
async function hosts(agent: PaseoAgent) {
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), 'oa-take-')))
  onTestFinished(() => { rmSync(cwd, { recursive: true, force: true }) })
  const paseo = fakePaseo()
  paseo.state.entries = [providerSnapshot({})]
  const start = async () => {
    const { runtime } = fakeRuntime(paseo.client)
    const store = await IndexStore.open(cwd, hostId)
    const roster = new Roster([{ id: 'scripted', label: 'Scripted', enabled: true }])
    const host = new DirectoryHost(store, roster, waitMs, () => {}, memoryExtensions().extensions)
    host.register(agentProvider(agent, runtime, { windowRows: 9, backlogLimit: 9, answerTimeoutMs: 99, resources: noResources }, () => {}))
    return host
  }
  return { ...paseo, cwd, start }
}

for (const supplierId of [work, official]) {
  test(`a Session that could not be taken over stays in the list and can be taken over again, on ${supplierId}`, async () => {
    const kept = { key: 'k', title: 'Kept', cwd: '', updatedAt: 1 }
    const agent: PaseoAgent = {
      ...scripted, importsSessions: true, keptSessions: id => Promise.resolve(id === supplierId ? [kept] : []),
      suppliers: [{ id: work, label: 'Work', models, environment: () => Promise.resolve({}), command: ['/x'], places: { HOME_OF_AGENT: '/a' } }],
    }
    const { cwd, start, state, calls } = await hosts(agent)
    kept.cwd = cwd
    // As the daemon does, it leaves out what it has an agent for.
    calls.fetchRecentProviderSessions.mockImplementation(async () => ({
      entries: supplierId === work || state.agents.some(({ persistence }) => persistence?.sessionId === 'k') ? [] : [
        { providerHandleId: 'k', cwd, title: 'Kept', firstPromptPreview: null, lastActivityAt: '2026-12-22T00:00:00.000Z' },
      ],
    }))
    let host = await start()
    const listed = async () => (await host.importable({ hostId }, signal)).map(session => [session.key, session.supplierId])
    const take = (operation: string) => host.import({
      operationId: brandString<OperationId>(operation), hostId, agentId: scripted.id, key: 'k', supplierId,
    }, signal)
    const refusal = (reason: string) => (error: unknown) => {
      const details = remoteErrorOf(error)?.details
      return details !== undefined && 'reason' in details && details.reason === reason
    }
    // Neither the start with what it brings nor the first one, and each says why.
    calls.refreshAgent.mockRejectedValueOnce(new Error('launcher: no device key'))
    await assert.rejects(take('one'), refusal('launcher: no device key'))
    assert.deepEqual([await listed(), state.agents], [[['k', supplierId]], []])
    // Of a command that ended only as its mode was set, the daemon gives the exit code and writes its words down later.
    calls.setAgentMode.mockRejectedValueOnce(new Error('exited with code 3'))
    const empty = await calls.fetchAgentTimeline('none', { direction: 'tail', limit: 1, wholeTurns: true })
    calls.fetchAgentTimeline.mockResolvedValueOnce(empty).mockResolvedValueOnce({
      ...empty, entries: [
        { timestamp: '2026-12-22T00:00:00.000Z', seqStart: 1, seqEnd: 1, item: { type: 'assistant_message', text: 'Done[System Error] Stopped\n\nno key here' } },
      ],
    })
    await assert.rejects(take('mode'), refusal('Stopped\n\nno key here'))
    assert.deepEqual([await listed(), state.agents], [[['k', supplierId]], []])
    calls.importAgent.mockRejectedValueOnce(new Error('launcher: offline'))
    await assert.rejects(take('two'), refusal('launcher: offline'))
    assert.deepEqual(await listed(), [['k', supplierId]])
    // Another Host finds it as well, also when the daemon's record could not be taken back.
    calls.setAgentMetadata.mockRejectedValueOnce(new Error('gone'))
    calls.deleteAgent.mockRejectedValueOnce(new Error('gone'))
    await assert.rejects(take('three'))
    assert.equal(state.agents.length, 1)
    await host.close()
    host = await start()
    assert.deepEqual(await listed(), [['k', supplierId]])
    const ref = await take('four')
    assert.deepEqual([await listed(), state.agents.map(({ metadata }) => metadata?.['oa.sessionId'])], [[], [ref.id]])
    await host.close()
  })
}

test('no connection keeps a Session from being created while a command has not answered for the first time', async () => {
  const answer = Promise.withResolvers<CommandCheck>()
  const more = { models, defaultModelId: 'm', environment: () => Promise.resolve({}) }
  const { start, cwd } = await hosts({
    ...scripted, defaultSupplierId: work,
    suppliers: [{ ...more, id: work, label: 'Work', command: ['/x'], check: () => answer.promise }, { ...more, id: relay, label: 'Relay' }],
  })
  const host = await start()
  const create = (supplierId: SupplierId) => host.create({
    operationId: brandString<OperationId>(supplierId), hostId, agentId: scripted.id, cwd, supplierId,
  }, signal)
  await Promise.all([work, relay, official].map(create))
  const problem = async () => (
    (await host.listAgents({ hostId, cwd }, signal, scripted.id))[0]?.suppliers.find(({ id }) => id === work)?.problem
  )
  assert.equal(await problem(), undefined)
  // What it says arrives all the same.
  answer.resolve({ problem: 'command-failed' })
  await vi.waitFor(async () => { assert.equal(await problem(), 'command-failed') })
  await host.close()
})
