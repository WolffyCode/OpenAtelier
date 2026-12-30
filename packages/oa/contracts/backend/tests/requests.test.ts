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
const cases = {
  'oa:layout.read': { ...open, method: methods.readLayout, args: [] },
  'oa:layout.edit': { ...call, method: methods.editLayout, args: [{ pageId: 'page', sequence: 1, baseRevision: 0, edits: [{ id: 't', drop: true }] }] },
  'oa:layout.last-view': { ...call, method: methods.lastView, args: [] },
  'oa:agents.list': { ...call, method: methods.list, args: [] },
  'oa:providers.snapshot': { ...call, method: methods.providers, args: [] },
  'oa:agents.history': { ...call, method: methods.history, args: [] },
  'oa:app.bootstrap': { ...call, method: methods.bootstrap, args: [] },
  'oa:chat.creation': { ...open, method: methods.watchCreation, args: [{ kind: 'agent', idempotencyKey: 'key' }] },
  'oa:chat.create': { ...call, method: methods.create, args: [create] },
  'oa:agents.get': { ...call, method: methods.get, args: [{ agentId }] },
  'oa:chat.send': { ...call, method: methods.send, args: [agentId, text, { messageId: 'm2' }] },
  'oa:chat.cancel': { ...call, method: methods.cancel, args: [agentId] },
  'oa:timeline.fetch': { ...call, method: methods.fetch, args: [agentId, page] },
  'oa:timeline.watch': { ...open, args: [[agentId], { cursors: { [agentId]: cursor } }] },
  'oa:permission.respond': { ...call, method: methods.respond, args: [agentId, 'perm', { behavior: 'deny' }] },
  'oa:agents.watch': { ...open, method: methods.watchAgents, args: [] },
  'oa:agents.restore': { ...call, method: methods.restore, args: [agentId] },
  'oa:providers.refresh': { ...call, method: methods.refreshProviders, args: [{ cwd: '/w', providers: ['claude'] }] },
  'oa:providers.controls': { ...call, method: methods.providerControls, args: [{ provider: 'codex', cwd: '/w' }] },
  'oa:workspaces.list': { ...call, method: methods.workspaces, args: [] },
  'oa:workspaces.create': { ...call, method: methods.createWorkspace, args: [{ source: { kind: 'directory', path: '/w' }, agent: create }] },
  'oa:settings.mode': { ...call, method: methods.setMode, args: [agentId, 'plan', { expectedProvider: 'claude' }] },
  'oa:settings.model': { ...call, method: methods.setModel, args: [agentId, null] },
  'oa:settings.thinking': { ...call, method: methods.setThinking, args: [agentId, 'high'] },
  'oa:settings.options': { ...call, method: methods.setOptions, args: [agentId, { plan_mode: true }] },
  'oa:queue.watch': { ...open, method: methods.watchQueue, args: [agentId] },
  'oa:queue.retry': { ...call, method: methods.retryQueue, args: [agentId] },
  'oa:queue.withdraw': { ...call, method: methods.withdrawQueued, args: [agentId, 'm1'] },
  'oa:queue.promote': { ...call, method: methods.promoteQueued, args: [agentId, 'm1', 'interrupt'] },
  'oa:directories.suggest': { ...call, method: methods.suggestDirectories, args: [{ query: 'src', limit: 20 }] },
  'oa:events.watch': { ...open, method: methods.watchEvents, args: [['providers_snapshot_update']] },
  'oa:preferences.read': { ...open, method: methods.readPreferences, args: [] },
  'oa:preferences.edit': { ...call, method: methods.editPreferences, args: [{ pageId: 'page', sequence: 1, baseRevision: 0, edits: [{ directory: '/w' }] }] },
  'oa:files.grant': { ...call, method: methods.grantFile, args: [] },
} satisfies Record<keyof Backend, ClientFrame>

const read = 'oa:agents.read'
const write = 'oa:agents.write'
/** Kind and what a plugin needs to call it. Null: plugins cannot. */
const rights: Record<keyof Backend, [string, string | null]> = {
  'oa:app.bootstrap': ['own', 'oa:app.read'],
  'oa:layout.read': ['feed', null], 'oa:layout.edit': ['own', null], 'oa:layout.last-view': ['own', null],
  'oa:preferences.read': ['feed', null], 'oa:preferences.edit': ['own', null], 'oa:files.grant': ['own', null],
  'oa:directories.suggest': ['pass', null], 'oa:events.watch': ['watch', null],
  'oa:agents.list': ['pass', read], 'oa:agents.history': ['pass', read], 'oa:agents.get': ['pass', read],
  'oa:agents.watch': ['watch', read], 'oa:agents.restore': ['pass', write],
  'oa:chat.creation': ['watch', read],
  'oa:chat.create': ['pass', write], 'oa:chat.send': ['pass', write], 'oa:chat.cancel': ['pass', write],
  'oa:timeline.fetch': ['pass', read], 'oa:timeline.watch': ['watch', read], 'oa:permission.respond': ['pass', write],
  'oa:providers.snapshot': ['pass', read], 'oa:providers.refresh': ['pass', write], 'oa:providers.controls': ['pass', read],
  'oa:workspaces.list': ['pass', read], 'oa:workspaces.create': ['pass', write],
  'oa:settings.mode': ['pass', write], 'oa:settings.model': ['pass', write],
  'oa:settings.thinking': ['pass', write], 'oa:settings.options': ['pass', write],
  'oa:queue.watch': ['store', read], 'oa:queue.retry': ['pass', write],
  'oa:queue.withdraw': ['pass', write], 'oa:queue.promote': ['pass', write],
}

function checked(value: unknown): ClientFrame {
  const frame = parseClientFrame(value)
  if (frame.type !== 'oa:call' && frame.type !== 'oa:stream.open') return frame
  const method = frame.method as keyof Backend
  if (!Object.hasOwn(capabilities, method) || (['own', 'pass'].includes(capabilities[method].kind)) !== (frame.type === 'oa:call')) {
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
    assert.deepEqual([row.kind, 'api' in row ? row.api.permission : null], rights[row.id])
    const extra = { ...input, args: [...input.args, null] }
    if ('max' in row && input.args.length < row.max) {
      forwarded(extra)
      invalid({ ...input, args: [...extra.args, null] })
    } else invalid(extra)
    invalid({ ...input, owner: 'admin' })
  }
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
  // The default folder is gone. Everything but a new conversation still works.
  const missing = { ...safe, workspace: null, defaultDirectory: '/Volumes/Example/Project' }
  assert.deepEqual(parseBootstrap(missing), missing)
  assert.throws(() => parseBootstrap({ ...safe, defaultDirectory: '/private' }), BackendError)
  for (const defaultDirectory of [undefined, '', 'relative', '/bad\0name']) {
    assert.throws(() => parseBootstrap({ ...missing, defaultDirectory }), BackendError)
  }
  for (const patch of [
    { providers: [provider] }, { env: {} }, { workspace: { ...workspace, token: 'private' } },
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
