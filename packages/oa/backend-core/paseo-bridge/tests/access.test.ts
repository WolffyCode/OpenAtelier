/** Private native errors are never echoed to the caller. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { publicError } from '@openatelier/contracts-backend'
import { requestError } from '../src/access.ts'

test('native error messages stay local and a lost write receipt cannot claim rejection', () => {
  const timeout = Object.assign(new Error('private-test-data'), { code: 'DAEMON_REQUEST_TIMEOUT' })
  assert.equal(requestError(timeout, true).code, 'oa:error.unconfirmed')
  assert.equal(requestError(timeout, false).code, 'oa:error.timeout')
  assert.deepEqual(publicError(requestError(new Error('private-test-data'), true)), {
    code: 'oa:error.rejected', message: 'Request rejected',
  })
})
