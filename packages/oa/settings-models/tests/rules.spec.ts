/** The rules a provider is checked by, in the page and on the Host. */
import { expect, it } from 'vitest'
import {
  inOrder, isSafeAddress, isSecretName, issuesOf, lineOf, organizationCode, organizationDirectory, strengthsOf, waysOf, wordsOf,
} from '../src/rules.ts'
import { input } from './host-context.ts'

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

it('takes an organization by its code, which its folder follows', () => {
  expect(['CODE', ' org-CODE ', 'ORG-CODE'].map(organizationCode)).toEqual(['CODE', 'CODE', 'CODE'])
  expect([organizationDirectory('CODE'), organizationDirectory('')]).toEqual(['~/.rec/claude/accounts/org-CODE/config', ''])
  const issues = (organization: string, directory: string) => issuesOf(input({ way: 'organization', name: '', organization, directory }), { isFixed: false, hasKey: false })
    .map(({ field, fault }) => `${field} ${fault}`)
  expect(issues('CODE', '~/a')).toEqual([])
  expect(issues('', '')).toEqual(['organization missing', 'directory missing'])
  expect([issues('a b', '/a'), issues('a/b', 'a')]).toEqual([['organization malformed'], ['organization malformed', 'directory malformed']])
})

it('knows what the providers of each CLI can run on', () => {
  expect(waysOf({ id: 'reclaude', kind: 'claude' })).toEqual(['organization'])
  expect(waysOf({ id: 'claude-code', kind: 'claude' })).toEqual(['address', 'command'])
  expect(waysOf({ id: 'codex', kind: 'codex' })).toEqual(['address', 'command'])
  expect(waysOf({ id: 'builtin:deepseek', kind: 'deepseek' })).toEqual(['address'])
})
