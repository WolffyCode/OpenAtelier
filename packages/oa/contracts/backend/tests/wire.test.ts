/** What the page and a plugin process receive equals what was sent, also where JSON has no notation. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { decode, encode, unpack } from '../src/index.ts'

const across = <T>(value: T) => (decode(encode({ value })) as { value: T }).value

test('maps, sets, dates, gaps and errors arrive as they were, at any depth and under any name', () => {
  const values = [
    new Map([['a', { text: 'one' }]]), new Map([[{ id: 1 }, new Set(['x', undefined])]]), new Set(), new Date(0), [undefined, null, 1],
    { list: [{ inner: new Map([['deep', [new Set([1])]]]) }] },
    { 'oa:type': 'map', value: 'the data itself uses this name' }, new Map([['oa:type', { 'oa:type': 'same' }]]),
    JSON.parse('{"__proto__":{"polluted":true},"when":0}'),
  ]
  for (const value of [...values, new Map(values.entries())]) assert.deepEqual(across(value), value)
  assert.equal(({} as { polluted?: boolean }).polluted, undefined)
  const cause = Object.assign(new Error('inner'), { code: 'INNER' })
  const failure = Object.assign(new Error('outer', { cause }), { code: 'OUTER', attempt: 2 })
  const arrived = across({ error: failure }).error
  assert.ok(arrived instanceof Error && arrived.cause instanceof Error)
  assert.deepEqual([arrived.message, arrived.code, arrived.attempt], ['outer', 'OUTER', 2])
  assert.deepEqual([arrived.cause.message, (arrived.cause as typeof cause).code], ['inner', 'INNER'])
  assert.ok(!encode({ error: failure }).includes(import.meta.url))
})

test('an object that a list and a map share is one object again', () => {
  const [first, second] = [{ id: 'a', tags: new Set(['x']) }, { id: 'b', tags: new Set<string>() }]
  const state = { items: [second, first], byId: new Map([['a', first], ['b', second]]) }
  const { items, byId } = across(state)
  assert.deepEqual(items, state.items)
  assert.equal(byId.get('a'), items[1])
  assert.equal(byId.get('b'), items[0])
})

test('plain data travels as plain JSON', () => {
  const value = { text: '"oa:type" inside a text', absent: undefined, list: [1, null, { nested: true }] }
  assert.equal(encode(value), JSON.stringify(value))
  assert.deepEqual(decode(encode(value)), JSON.parse(JSON.stringify(value)))
})

test('what cannot arrive is refused instead of arriving empty', () => {
  for (const value of [new Uint8Array(2), new URL('http://a'), () => {}, 1n, Symbol('a'), NaN, Infinity]) {
    assert.throws(() => encode({ value }), { code: 'oa:error.unsupported' })
    assert.throws(() => encode({ value: new Map([['a', value]]) }), { code: 'oa:error.unsupported' })
  }
})

test('the text of the decoder works alone, as in the process of a plugin', () => {
  const alone = (0, eval)('(' + unpack.toString() + ')') as typeof unpack
  const frame = JSON.parse(encode({ value: new Map([['a', new Error('b')]]) }))
  const { value } = alone(frame, fields => new Error(fields.message)) as { value: Map<string, Error> }
  assert.equal(value.get('a')!.message, 'b')
})
