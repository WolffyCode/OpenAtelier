import assert from 'node:assert/strict'
import { test } from 'node:test'
import { capabilities, methods, wireArguments } from '../src/index.ts'
import { directArguments } from '../src/arguments/index.ts'

test('each direct row rejects only extra slots and reserved top-level options', () => {
  let checked = 0
  for (const row of Object.values(capabilities)) {
    if (!('method' in row)) continue
    checked++
    const args: unknown[] = Array(row.max).fill(null)
    if ('only' in row) args[0] = [...row.only]
    const checkedAhead = 'only' in row ? 1 : 0
    assert.deepEqual(directArguments(row, args), args)
    assert.throws(() => directArguments(row, [...args, 'extra']), { code: 'oa:error.invalid', message: new RegExp(String(row.max)) })
    for (const field of ['requestId', 'subscribe', 'signal', 'onEvent']) {
      for (let index = checkedAhead; index < args.length; index++) {
        const input = args.with(index, { [field]: null })
        if ('options' in row && index === row.options) {
          assert.throws(() => directArguments(row, input), { code: 'oa:error.invalid', message: new RegExp(field) })
        } else assert.deepEqual(directArguments(row, input), input)
        const nested = args.with(index, { data: { [field]: true } })
        assert.deepEqual(directArguments(row, nested), nested)
      }
    }
  }
  assert.equal(checked, 26)
})

test('only the provider list can be watched for changes, because other events carry the configuration', () => {
  const row = capabilities[methods.watchEvents]
  const allowed = ['providers_snapshot_update']
  assert.deepEqual(directArguments(row, [allowed]), [allowed])
  for (const events of [
    ['status.daemon_config_changed'], [...allowed, 'status.daemon_config_changed'], ['status.server_info'], [], null, 'providers_snapshot_update', {},
  ]) assert.throws(() => directArguments(row, [events]), { code: 'oa:error.invalid', message: /providers_snapshot_update/ })
  assert.throws(() => directArguments(row, []), { code: 'oa:error.invalid' })
})

test('transport preserves omissions, nulls, opaque patches and approval identifiers', () => {
  assert.deepEqual(wireArguments(undefined), [])
  assert.deepEqual(wireArguments(['a', null, undefined, undefined]), ['a', null])
  for (const args of [['a', , 'b'], [undefined, null]]) {
    assert.throws(() => wireArguments(args), { code: 'oa:error.invalid', message: /undefined/ })
  }
  const get = capabilities[methods.get]
  for (const id of ['a', { agentId: 'a' }]) assert.deepEqual(directArguments(get, [id]), [id])
  assert.throws(() => directArguments(get, ['a', {}]), { code: 'oa:error.invalid', message: /1/ })
  assert.throws(() => directArguments(get, {}), { code: 'oa:error.invalid', message: /数组/ })
  const approval = ['a', 'requestId', { behavior: 'allow', updatedInput: { signal: null } }]
  assert.deepEqual(directArguments(capabilities[methods.respond], approval), approval)
  const patch = ['a', { requestId: 'patch' }, {}]
  assert.deepEqual(directArguments({ id: 'oa:test.set', method: 'setAgentOptions', kind: 'pass', max: 3, options: 2 }, patch), patch)
})
