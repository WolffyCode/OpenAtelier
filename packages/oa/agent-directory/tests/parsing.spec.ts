/** Settings and requests as the agent modules read them. */
import assert from 'node:assert/strict'
import { test } from 'vitest'
import { hooksOf, serversOf } from '../src/parsing.ts'

test('masks secrets when reading hook commands and server URLs', () => {
  assert.deepEqual(hooksOf({ Stop: [{ hooks: [{ command: 'x --token=abc' }] }] })[0]?.command, 'x --token=••••')
  assert.deepEqual(serversOf({ docs: { url: 'https://h.invalid/?key=abc' } })[0]?.command, 'https://h.invalid/?key=••••')
})
