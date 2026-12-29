/** Envelope checks are distinct from native transport checks and domain rules. */
import assert from 'node:assert/strict'
import { parseArguments } from '../src/arguments/index.ts'
import { capabilities } from '../src/index.ts'
import { test } from 'node:test'
import { BackendError, methods, parseBootstrap, parseClientFrame } from '../src/index.ts'
import type { Backend, Bootstrap, ClientFrame, Args } from '../src/index.ts'

const agentId = 'a24a4e08-cad8-4a80-b61a-c913cde4fecb'
const other = 'f48d3633-b309-4907-89df-f2b842694c7e'
const text = '  dsh:demo\n oa:demo  '
const create: Args<typeof methods.create>[0] = {
  agentId, provider: 'claude', workspaceId: 'w1', initialPrompt: text, idempotencyKey: 'intent', clientMessageId: 'm1',
}
const page = { limit: 40, projection: 'projected', wholeTurns: true, direction: 'tail' } as const
const cursor = { epoch: 'epoch', seq: 0 }
const call = { type: 'oa:call', requestId: 'r1' } as const
const open = { type: 'oa:stream.open', method: methods.watch, subscriptionId: 's1' } as const
const write = { revision: 0, layout: '{}' }
const cases = {
  'oa:layout.load': { ...call, method: methods.loadLayout, args: [] },
  'oa:layout.save': { ...call, method: methods.saveLayout, args: [write] },
  'oa:agents.list': { ...call, method: methods.list, args: [] },
  'oa:providers.snapshot': { ...call, method: methods.providers, args: [] },
  'oa:agents.history': { ...call, method: methods.history, args: [] },
  'oa:app.bootstrap': { ...call, method: methods.bootstrap, args: [] },
  'oa:chat.create': { ...call, method: methods.create, args: [create] },
  'oa:agents.get': { ...call, method: methods.get, args: [{ agentId }] },
  'oa:chat.send': { ...call, method: methods.send, args: [agentId, text, { messageId: 'm2' }] },
  'oa:chat.cancel': { ...call, method: methods.cancel, args: [agentId] },
  'oa:timeline.fetch': { ...call, method: methods.fetch, args: [agentId, page] },
  'oa:timeline.watch': { ...open, args: [[agentId], { cursors: { [agentId]: cursor } }] },
  'oa:permission.respond': { ...call, method: methods.respond, args: [agentId, 'perm', { behavior: 'deny' }] },
} satisfies Record<keyof Backend, ClientFrame>

function checked(value: unknown): ClientFrame {
  const frame = parseClientFrame(value)
  if (frame.type !== 'oa:call' && frame.type !== 'oa:stream.open') return frame
  const method = frame.method as keyof Backend
  if (!Object.hasOwn(capabilities, method) || (capabilities[method].kind !== 'watch') !== (frame.type === 'oa:call')) {
    throw new BackendError('oa:error.invalid')
  }
  return { ...frame, method, args: parseArguments(method, frame.args) } as ClientFrame
}

function invalid(value: unknown) {
  assert.throws(() => checked(value), (error: unknown) =>
    error instanceof BackendError && error.code === 'oa:error.invalid')
}

function forwarded(value: unknown) {
  const original = structuredClone(value)
  assert.deepEqual(checked(value), original)
}

test('exact capabilities preserve IDs, body whitespace, native arguments and operation kinds', () => {
  assert.deepEqual(Object.values(methods).sort(), Object.keys(cases).sort())
  for (const [name, input] of Object.entries(cases)) {
    assert.equal(name, input.method)
    const frame = checked(input)
    assert.deepEqual(frame, input)
    assert.ok(frame.type === 'oa:call' || frame.type === 'oa:stream.open')
    const row = capabilities[frame.method]
    const local = ['oa:app.bootstrap', 'oa:layout.load', 'oa:layout.save'].includes(name)
    assert.equal(row.kind, local ? 'own' : name === 'oa:timeline.watch' ? 'watch' : 'pass')
    if ('api' in row) {
      const write = ['oa:chat.create', 'oa:chat.send', 'oa:chat.cancel', 'oa:permission.respond'].includes(name)
      assert.equal(row.api.permission, local ? 'oa:app.read' : write ? 'oa:agents.write' : 'oa:agents.read')
    } else assert.equal(name === 'oa:layout.load' || name === 'oa:layout.save', true)
    const extra = { ...input, args: [...input.args, null] }
    if ('max' in row && input.args.length < row.max) {
      forwarded(extra)
      invalid({ ...input, args: [...extra.args, null] })
    } else invalid(extra)
    invalid({ ...input, owner: 'admin' })
  }
})

test('layout writes require exact scope, revision and a bounded JSON document', () => {
  for (const patch of [
    { instanceId: '' }, { workspaceId: ' a' }, { revision: -1 }, { revision: 1.5 },
    { revision: 2 ** 53 }, { layout: null }, { layout: 'null' }, { layout: '[]' }, { layout: '{' },
    { layout: JSON.stringify({ draft: '海'.repeat(2_500_000) }) }, { path: '/tmp' },
  ]) invalid({ ...cases[methods.saveLayout], args: [{ ...write, ...patch }] })
})

test('only the negotiated hello and connection-scoped close are accepted as controls', () => {
  const hello = { type: 'oa:hello', protocol: 'oa:1' }
  const close = { type: 'oa:stream.close', subscriptionId: 's1' }
  assert.deepEqual(parseClientFrame(hello), hello)
  assert.deepEqual(parseClientFrame(close), close)
  for (const value of [
    null, [], {}, 'oa:call', { ...hello, protocol: 'dsh:1' }, { ...hello, token: 'private' },
    { ...close, agentId }, { ...close, subscriptionId: '' }, { ...close, subscriptionId: 's\n1' },
    { ...close, type: 'oa:stream.end' }, { ...call, method: methods.watch, args: [[agentId]] },
  ]) invalid(value)
  const send = cases[methods.send]
  for (const name of ['chat.send', 'dsh:chat.send', 'oa:chat.send ', 'sendAgentMessage', 'oa:files.read', 'constructor', '__proto__']) {
    invalid({ ...send, method: name })
  }
  for (const requestId of [null, 'x'.repeat(257), '', 'a b', 5]) invalid({ ...send, requestId })
  invalid({ ...send, type: 'dsh:call' })
})

test('creation and send preserve native options and text except reserved transport fields', () => {
  for (const key of [
    'config', 'env', 'args', 'command', 'cwd', 'model', 'modeId', 'toolPolicy', 'callerAgentId', 'metadata',
    'sourceAgentId', 'activeTurnBehavior', 'signal', 'onEvent', '__proto__', 'constructor',
  ]) {
    const verify = key === 'signal' || key === 'onEvent' ? invalid : forwarded
    verify({ ...cases[methods.create], args: [{ ...create, [key]: 'override' }] })
    verify({ ...cases[methods.send], args: [agentId, text, { messageId: 'm2', [key]: 'override' }] })
  }
  for (const patch of [
    { provider: 'other/path' }, { provider: 'copilot' }, { family: 'claude' }, { providerSource: '/test' }, { workspaceId: '' }, { agentId: '*' }, { clientMessageId: null }, { idempotencyKey: '' },
  ]) forwarded({ ...cases[methods.create], args: [{ ...create, ...patch }] })
  for (const body of [' \n\t', '', 'x'.repeat(1_048_577), 7]) {
    forwarded({ ...cases[methods.create], args: [{ ...create, initialPrompt: body }] })
    forwarded({ ...cases[methods.send], args: [agentId, body, { messageId: 'm2' }] })
  }
  forwarded({ ...cases[methods.send], args: [agentId, text] })
  forwarded({ ...cases[methods.cancel], args: ['*'] })
  forwarded({ ...cases[methods.get], args: [{ agentId, timeout: 1 }] })
})

test('approval options and decision identifiers reach Paseo unchanged', () => {
  const respond = cases[methods.respond]
  const allow = { ...respond, args: [agentId, 'perm', { behavior: 'allow' }] }
  assert.deepEqual(parseClientFrame(allow), allow)
  for (const response of [
    {}, { behavior: 'always' }, { behavior: 'allow', updatedInput: {} }, { behavior: 'allow', updatedPermissions: [] },
    { behavior: 'deny', interrupt: true }, { behavior: 'allow', selectedActionId: 'all' },
  ]) forwarded({ ...respond, args: [agentId, 'perm', response] })
  forwarded({ ...respond, args: [agentId, '', { behavior: 'allow' }] })
})

test('watch accepts native selections and cursors but not a local signal', () => {
  const first = { ...open, args: [[agentId]] }
  assert.deepEqual(parseClientFrame(first), first)
  for (const args of [[[]], [['*']], [[agentId, other]], [[agentId], { signal: {} }], [[agentId], null]]) {
    const options = args[1]
    if (options && 'signal' in options) invalid({ ...open, args })
    else forwarded({ ...open, args })
  }
  for (const cursors of [
    {}, { [other]: cursor }, { [agentId]: cursor, [other]: cursor }, { [agentId]: cursor, ['__proto__']: cursor },
    { [agentId]: { ...cursor, seq: -1 } }, { [agentId]: { ...cursor, epoch: '' } },
  ]) forwarded({ ...open, args: [[agentId], { cursors }] })
})

test('Paseo owns page size, projection and catch-up positions', () => {
  const fetch = cases[methods.fetch]
  const after = { ...fetch, args: [agentId, { ...page, direction: 'after', cursor }] }
  assert.deepEqual(parseClientFrame(after), after)
  for (const patch of [
    { cursor }, { direction: 'after' }, { direction: 'before', cursor }, { timeout: 2 }, { projection: 'canonical' },
    { limit: 0 }, { limit: 201 }, { limit: 1.5 }, { wholeTurns: false },
    { direction: 'after', cursor: { ...cursor, seq: Number.MAX_SAFE_INTEGER + 1 } },
  ]) forwarded({ ...fetch, args: [agentId, { ...page, ...patch }] })
})

test('bootstrap rejects private configuration at every level and preserves the exact working path', () => {
  const workspace = { id: 'w1', cwd: '/example/work ' }
  const provider = { id: 'codex', family: 'codex', model: 'fixture-model', available: true } as const
  const safe: Bootstrap = { instanceId: 'i1', status: 'oa:ready', workspace }
  assert.deepEqual(parseBootstrap(safe), safe)
  for (const patch of [
    { providers: [provider] }, { env: {} }, { workspace: null }, { workspace: { ...workspace, token: 'private' } },
    { providers: [{ ...provider, command: 'private' }] }, { providers: [provider, provider] },
    { providers: [{ ...provider, apiKey: 'private' }] }, { status: 'ready' },
  ]) assert.throws(() => parseBootstrap({ ...safe, ...patch }), BackendError)
})

test('native cursor contents are not validated or rewritten by transport', () => {
  for (const bad of [null, [], {}, 'x', 0, false, { ['__proto__']: true }]) {
    forwarded({ ...open, args: [[agentId], { cursors: bad }] })
    forwarded({ ...open, args: [[agentId], { cursors: { [agentId]: bad } }] })
    forwarded({ ...open, args: [bad, { cursors: { [agentId]: cursor } }] })
  }
})

test('a feed acknowledgement carries only the connection-local stream identifier', () => {
  const ack = { type: 'oa:stream.ack', subscriptionId: 'f1' }
  assert.deepEqual(parseClientFrame(ack), ack)
  for (const extra of [{ subscriptionId: '' }, { pluginId: 'oa:sample' }, { item: 1 }]) invalid({ ...ack, ...extra })
  const tagged = { ...open, pluginId: 'oa:sample', method: 'oa:sample.feed', args: [] }
  assert.deepEqual(parseClientFrame(tagged), tagged)
})
