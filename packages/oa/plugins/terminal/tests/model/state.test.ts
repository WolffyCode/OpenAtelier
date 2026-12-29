import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readTabState } from '../../src/client/model/state.ts'

test('a complete record is read as it was written', () => {
  const state = { cwd: '/work/项目 a', shell: '/bin/zsh', fontSize: 14 }
  assert.deepEqual(readTabState(state), state)
})

test('a record that is not an object gives the defaults', () => {
  for (const stored of [undefined, null, 'x', 3, true, [], {}]) assert.deepEqual(readTabState(stored), {})
})

test('one damaged field does not cost the others', () => {
  assert.deepEqual(readTabState({ cwd: 7, shell: '/bin/zsh', fontSize: 14 }), { shell: '/bin/zsh', fontSize: 14 })
  assert.deepEqual(readTabState({ cwd: '/work', shell: '', fontSize: 14 }), { cwd: '/work', fontSize: 14 })
  assert.deepEqual(readTabState({ cwd: 'work', shell: 'zsh' }), {})
})

test('a font size outside the range of the settings, or a fraction, follows the settings', () => {
  for (const fontSize of [7, 33, 12.5, NaN, '12', null]) assert.deepEqual(readTabState({ fontSize }), {})
  for (const fontSize of [8, 32]) assert.deepEqual(readTabState({ fontSize }), { fontSize })
})

test('fields of another writer are left out', () => {
  assert.deepEqual(readTabState({ cwd: '/work', title: 'x' }), { cwd: '/work' })
})
