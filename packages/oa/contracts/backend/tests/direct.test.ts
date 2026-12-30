import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  capabilities, methods, remoteError, restoreError, type Args, type DirectArgs, type AgentHistory, type TimelineItem,
} from '../src/index.ts'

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
  assert.equal(Object.values(capabilities).filter(row => row.kind === 'pass').length, 22)
  assert.equal(Object.values(capabilities).filter(row => row.kind === 'watch').length, 4)
})

test('errors retain native names, fields and nested causes across JSON', () => {
  const cause = Object.assign(new TypeError('inner'), { code: 'inner-code' })
  const original = Object.assign(new Error('provider said no', { cause }), {
    name: 'DaemonRpcError', code: 'native-code', serverId: 'srv', outcome: 'unknown', agent: { id: 'a' },
  })
  Object.defineProperty(original, 'details', { value: { additional: true } })
  const encoded = JSON.stringify(remoteError(original))
  assert.equal(encoded.includes('"stack"'), false)
  const decoded = restoreError(JSON.parse(encoded))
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

test('native tuples stop at the table maximum and preserve optional positions', () => {
  type Refresh = DirectArgs<{ id: 'oa:test.refresh'; kind: 'pass'; method: 'refreshAgent'; max: 1 }>
  const good: Refresh = ['agent']
  // @ts-expect-error The second argument is a private request identifier.
  const bad: Refresh = ['agent', 'private']
  // @ts-expect-error The approval timeout belongs to the client.
  const timeout: Args<typeof methods.respond> = ['agent', 'approval', { behavior: 'allow' }, 1]
  // @ts-expect-error Truncation must not make a required argument optional.
  const missing: Args<typeof methods.send> = ['agent']
  const history: Args<typeof methods.history> = []
  const list: Args<typeof methods.list> = []
  assert.deepEqual([good.length, bad.length, timeout.length, missing.length, history.length, list.length], [1, 2, 4, 1, 0, 0])
})

test('unserializable diagnostic fields fall back to identity and message', () => {
  const error = Object.assign(new Error('failed'), { code: 'original' })
  error.cause = error
  assert.deepEqual(remoteError(error), { name: 'Error', message: 'failed', code: 'original' })
  assert.deepEqual(remoteError(Object.assign(new Error('failed'), { count: 1n })), { name: 'Error', message: 'failed' })
})

test('a custom toJSON cannot turn an Error into a stack-bearing record', () => {
  const marker = crypto.randomUUID()
  class Diagnostic extends Error {
    code = 'native'
    toJSON() { return { stack: this.stack, code: this.code } }
  }
  const nested = Object.assign(new Diagnostic('inner'), { stack: marker })
  const outer = Object.assign(new Diagnostic('outer', { cause: nested }), { stack: marker, errors: [nested] })
  const error = remoteError(outer)
  assert.equal(JSON.stringify(error).includes(marker), false)
  const expected = { name: 'Error', message: 'inner', code: 'native' }
  assert.deepEqual(error, { name: 'Error', message: 'outer', code: 'native', cause: expected, errors: [expected] })
})

test('message and stack in plain data are not an Error even inside a cause or diagnostics array', () => {
  const item = { message: 'data', stack: [{ label: 'first' }, { label: 'second' }] }
  const reason = { code: 'wrapper', stack: 'business field', item }
  const original = Object.assign(Error('failed', { cause: reason }), { diagnostics: [item] })
  assert.deepEqual(remoteError(original), { name: 'Error', message: 'failed', cause: reason, diagnostics: [item] })
})
