import assert from 'node:assert/strict'
import { test } from 'node:test'
import { RankedActions, type Candidate } from '../src/actions.ts'
import { loadModule } from '../src/module.ts'

function candidate(id: string, tier: Candidate<string>['tier'], priority: number, available = true) {
  return { id, owner: id + '.owner', tier, priority, available: () => available, value: () => id }
}

test('per action choice, priority, stable tie, inactive fallback and official default', async () => {
  const actions = new RankedActions()
  actions.register('oa:run', candidate('official', 'official', 100))
  const b = actions.register('oa:run', candidate('b', 'user', 1))
  const a = actions.register('oa:run', candidate('a', 'user', 1))
  const c = actions.register('oa:run', candidate('c', 'user', 3))
  actions.register('oa:run', candidate('d', 'user', 8, false))
  assert.equal(await actions.run('oa:run', null), 'c')
  assert.equal(await actions.run('oa:run', null, 'first', 'b.owner'), 'b')
  c()
  assert.equal(await actions.run('oa:run', null), 'a')
  assert.deepEqual(await actions.run('oa:run', null, 'all'), ['a', 'b', 'official'])
  a()
  b()
  assert.equal(await actions.run('oa:run', null), 'official')
})

test('public capabilities cannot be replaced even while unavailable', async () => {
  const actions = new RankedActions()
  actions.register('oa:owner', candidate('core', 'public', 0, false))
  assert.throws(() => actions.register('oa:owner', candidate('plugin', 'user', 10)))
  await assert.rejects(actions.run('oa:owner', {}))
})

test('started failure cannot fall through and sequence stops on rejection', async () => {
  const actions = new RankedActions()
  const calls: string[] = []
  actions.register('oa:run', { ...candidate('x', 'user', 1), value: () => { calls.push('user'); throw new Error('failed') } })
  actions.register('oa:run', { ...candidate('y', 'official', 0), value: () => calls.push('fallback') })
  await assert.rejects(actions.run('oa:run', null), /failed/)
  await assert.rejects(actions.run('oa:run', null, 'sequence'), /failed/)
  assert.deepEqual(calls, ['user', 'user'])
})

test('revocation during ordered dispatch prevents later calls, including same-id replacements', async () => {
  const actions = new RankedActions()
  let release: () => void
  actions.register('oa:run', { ...candidate('x', 'user', 1), value: () => {
    release()
    actions.register('oa:run', candidate('y', 'user', 0))
  } })
  release = actions.register('oa:run', candidate('y', 'user', 0))
  await assert.rejects(actions.run('oa:run', null, 'sequence'), /withdrawn/)
})

test('unsigned or ungranted modules are rejected before browser resolution', async () => {
  const manifest = { id: 'oa:user.x', name: 'Sample', version: '1.0.0', permissions: [], apis: [], contributes: [], frontend: 'frontend.mjs' }
  const record = { manifest, kind: 'user' as const, enabled: true, priority: 1, state: 'active' as const, digest: 'a'.repeat(64) }
  await assert.rejects(loadModule(record), /Unapproved/)
  await assert.rejects(loadModule({ ...record, grants: ['oa:frontend.run'], digest: '../x' }), /Unapproved/)
  await assert.rejects(loadModule({ ...record, grants: ['oa:frontend.run'], enabled: false }), /Unapproved/)
})
