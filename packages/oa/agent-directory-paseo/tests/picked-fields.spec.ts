import { expect, it } from 'vitest'
import { pickedFields } from '../src/picked-fields.ts'

const wanted = { type: true, at: true, message: { id: true, usage: { input: true, output: true } } } as const
const pick = (text: string) => pickedFields(Buffer.from(text), wanted)

it('takes the named fields of an object and nothing else', () => {
  const line = { type: 'assistant', cwd: '/secret', at: 5, message: { content: [{ text: 'hello' }], id: 'm', usage: { input: 1, output: 2, more: { input: 9 } } }, done: null }
  expect(pick(JSON.stringify(line))).toEqual({ type: 'assistant', at: 5, message: { id: 'm', usage: { input: 1, output: 2 } } })
})

it('is not misled by words that were said', () => {
  const said = String.raw`{"type":"x","message":{"id":"no","usage":{"input":7}}} \" \\`
  const line = { note: said, message: { content: [{ usage: { input: 8 } }, said], id: 'yes' }, type: 'y' }
  expect(pick(JSON.stringify(line))).toEqual({ message: { id: 'yes' }, type: 'y' })
})

it('reads blanks, escapes and values of another kind than wanted', () => {
  expect(pick(' { "type" : "a\\u00e9\\"" , "at" : -1.5e3 , "message" : "text" } \r')).toEqual({ type: 'aé"', at: -1500 })
  expect(pick('{"type":{"a":1},"at":[1,2],"message":{}}')).toEqual({ message: {} })
  expect(pick('{}')).toEqual({})
})

it.each(['', 'plain words', '[1]', '{"type":"cut', '{"type":"a"', '{"type" "a"}', '{"at":12x}', '{"at":}', '{"a":1}{"b":2}', '{"a":[1,2}'])(
  'finds no object in %j', (text) => { expect(pick(text)).toBeUndefined() })
