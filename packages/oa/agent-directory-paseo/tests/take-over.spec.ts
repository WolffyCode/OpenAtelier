/** Taking over a Session through the directory, whose list it has to be in, when its agent does not start. */
import assert from 'node:assert/strict'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { onTestFinished, test } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import { remoteErrorOf } from '@deepseek-ai/dsh-typert-protocol'
import type { OperationId, SupplierId } from '@openatelier/agent-contracts/public'
import { DirectoryHost } from '../../agent-directory/src/directory.ts'
import { IndexStore } from '../../agent-directory/src/index-store.ts'
import { Roster } from '../../agent-directory/src/roster.ts'
import { memoryExtensions, noResources } from '../../agent-directory/tests/support/extensions.ts'
import type { PaseoAgent, TerminalChoice } from '../src/agent.ts'
import { agentProvider } from '../src/provider.ts'
import { fakePaseo, fakeRuntime, hostId, providerSnapshot, scripted } from './fake-paseo.ts'

const { signal } = new AbortController()
const [work, official] = ['work', 'official'].map(id => brandString<SupplierId>(id)) as [SupplierId, SupplierId]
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
    const roster = new Roster([{ id: 'scripted', label: 'Scripted' }])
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
    // The single import opens the process with all its resources or reports why it could not.
    calls.importAgent.mockRejectedValueOnce(new Error('launcher: no device key'))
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
    calls.setAgentMetadata.mockRejectedValueOnce(new Error('launcher: offline'))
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

test('a shared terminal store takes over on the connection and model of the last reply, including a retry', async () => {
  const modelId = 'glm-5.3-flash[1m]'
  const terminalProblem = { kind: 'missing', model: 'removed' } as const
  const answers = new Map<string, TerminalChoice>([['k', { supplierId: work, modelId }], ['unknown', { terminalProblem }]])
  const { cwd, start, state, calls } = await hosts({
    ...scripted, importsSessions: true,
    suppliers: [{ id: work, label: 'Work', models: [{ ...models[0]!, id: modelId }], environment: () => Promise.resolve({ ENDPOINT: 'work' }) }],
    terminalConnections: (_keys, choices) => {
      assert.ok(choices.get(official)?.includes('opus'))
      assert.deepEqual(choices.get(work), [modelId])
      return Promise.resolve(answers)
    },
  })
  const host = await start()
  onTestFinished(() => host.close())
  state.recent = ['k', 'unknown'].map(providerHandleId => ({
    providerHandleId, cwd, title: 'Same title', firstPromptPreview: null, lastActivityAt: '2026-12-22T00:00:00.000Z',
  }))
  const listed = async () => (await host.importable({ hostId }, signal)).map(({ key, supplierId }) => [key, supplierId])
  assert.deepEqual(await listed(), [['k', work], ['unknown', undefined]])
  const take = (operation: string, key: string, supplierId?: SupplierId) => host.import({
    operationId: brandString<OperationId>(operation), hostId, agentId: scripted.id, key, ...supplierId === undefined ? {} : { supplierId },
  }, signal)
  await assert.rejects(take('unknown', 'unknown'), (error: unknown) => {
    const details = remoteErrorOf(error)?.details
    assert.ok(details && 'terminalProblem' in details)
    assert.deepEqual(details.terminalProblem, terminalProblem)
    return true
  })
  await assert.rejects(take('wrong', 'k', official))
  answers.clear()
  await assert.rejects(take('removed', 'k', work))
  assert.equal(calls.importAgent.mock.calls.length, 0)
  answers.set('k', { supplierId: work, modelId })
  calls.setAgentModel.mockRejectedValueOnce(new Error('Cannot select that model'))
  await assert.rejects(take('refused', 'k', work))
  assert.equal(state.agents.length, 0)
  const ref = await take('retry', 'k', work)
  assert.deepEqual(calls.importAgent.mock.calls.at(-1)?.[0].labels, { 'oa.sessionId': ref.id, 'oa.supplierId': work })
  const taken = state.agents.find(agent => agent.metadata?.['oa.sessionId'] === ref.id)
  assert.deepEqual([taken?.metadata?.['oa.supplierId'], taken?.model], [work, modelId])
  assert.deepEqual(await listed(), [['unknown', undefined]])
})
