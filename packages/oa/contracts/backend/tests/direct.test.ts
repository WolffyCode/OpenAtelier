import assert from 'node:assert/strict'
import { test } from 'node:test'
import { capabilities, methods, remoteError, restoreError, type Args, type AgentHistory, type TimelineItem } from '../src/index.ts'

test('native argument positions and payloads are not narrowed to the old chat UI', () => {
  const get: Args<typeof methods.get>[] = [['agent'], [{ agentId: 'agent', timeout: 12 }]]
  const send: Args<typeof methods.send> = ['agent', ' text ', { activeTurnBehavior: 'queue' }]
  const approve: Args<typeof methods.respond> = ['agent', 'request', { behavior: 'deny', message: 'because' }]
  const query: Args<typeof methods.history> = [{ search: 'project' }]
  const rows: AgentHistory['entries'] = []
  const event: TimelineItem = { kind: 'snapshot', value: { agentIds: ['a', 'b'], requestId: 'r', subscriptionId: 's' } }
  assert.equal(get.length, 2)
  assert.equal(send[2]?.activeTurnBehavior, 'queue')
  assert.equal(approve[1], 'request')
  assert.equal(query[0]?.search, 'project')
  assert.deepEqual(rows, [])
  assert.deepEqual(event.value.agentIds, ['a', 'b'])
  assert.equal(Object.values(capabilities).filter(row => row.kind === 'pass').length, 9)
  assert.equal(Object.values(capabilities).filter(row => row.kind === 'watch').length, 1)
})

test('errors retain native names, fields and nested causes across JSON', () => {
  const cause = Object.assign(new TypeError('inner'), { code: 'inner-code' })
  const original = Object.assign(new Error('provider said no', { cause }), {
    name: 'DaemonRpcError', code: 'native-code', serverId: 'srv', outcome: 'unknown', agent: { id: 'a' },
  })
  Object.defineProperty(original, 'details', { value: { additional: true } })
  const decoded = restoreError(JSON.parse(JSON.stringify(remoteError(original))))
  assert.equal(decoded.name, 'DaemonRpcError')
  assert.equal(decoded.message, 'provider said no')
  assert.equal(decoded.code, original.code)
  assert.equal(decoded.serverId, original.serverId)
  assert.equal(decoded.outcome, original.outcome)
  assert.deepEqual(decoded.agent, original.agent)
  assert.deepEqual(decoded.details, { additional: true })
  assert.ok(decoded.cause instanceof Error)
  assert.equal(decoded.cause.name, 'TypeError')
  assert.equal(decoded.cause.message, 'inner')
  assert.equal(remoteError(decoded.cause).code, cause.code)
})
