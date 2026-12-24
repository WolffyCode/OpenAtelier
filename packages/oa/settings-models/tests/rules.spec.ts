/** The rules a provider is checked by, in the page and on the Host. */
import { expect, it } from 'vitest'
import { inOrder, isSafeAddress, isSecretName, lineOf, strengthsOf, wordsOf } from '../src/rules.ts'

it('takes a command line apart as a terminal does, and puts it together again', () => {
  expect(wordsOf('/bin/a  --org "7 b" \'c "d"\' e\\ f ""')).toEqual(['/bin/a', '--org', '7 b', 'c "d"', 'e f', ''])
  expect(wordsOf('/bin/a "open')).toBeUndefined()
  expect(wordsOf('  ')).toEqual([])
  for (const words of [['/bin/a', '--x=1'], ['/my dir/a', 'say "hi"', "it's", 'back\\slash', '']]) expect(wordsOf(lineOf(words))).toEqual(words)
})

it('lets a key go only over HTTPS or to this machine', () => {
  expect(['https://a.example', 'http://localhost:1', 'http://[::1]:1', 'http://127.0.0.1'].every(isSafeAddress)).toBe(true)
  expect(['http://a.example', 'a.example', '', 'https://user:key@a.example', 'file:///etc'].some(isSafeAddress)).toBe(false)
})

it('knows secret names, and puts levels in order with unknown ones last', () => {
  expect(['API_KEY', 'authToken', 'DB_PASSWORD', 'CLIENT_SECRET'].every(isSecretName)).toBe(true)
  expect(isSecretName('REGION')).toBe(false)
  expect(inOrder(['max', 'mine', 'off', 'low'])).toEqual(['off', 'low', 'max', 'mine'])
  expect(strengthsOf('deepseek', 'deepseek-official')).toEqual(['off', 'low', 'high', 'max'])
  expect(strengthsOf('codex')).toContain('ultra')
})
