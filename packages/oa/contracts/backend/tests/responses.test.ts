import assert from 'node:assert/strict'
import { test } from 'node:test'
import { BackendError, publicError, type EndFrame, type ResultFrame } from '../src/index.ts'

test('only explicit public errors are forwarded, including cancellation and indeterminate writes', () => {
  for (const error of [new Error('private'), { code: 'oa:error.rejected', message: 'private' }, 'private']) {
    assert.deepEqual(publicError(error), { code: 'oa:error.internal', message: 'Internal service error' })
  }
  for (const code of ['oa:error.cancelled', 'oa:error.unconfirmed', 'oa:error.rejected', 'oa:error.offline'] as const) {
    assert.deepEqual(publicError(new BackendError(code, 'public')), { code, message: 'public' })
  }
  const receipt: ResultFrame = { type: 'oa:result', requestId: 'cancel', ok: true, value: null }
  const end: EndFrame = { type: 'oa:stream.end', subscriptionId: 'outer' }
  assert.deepEqual(JSON.parse(JSON.stringify(receipt)), receipt)
  assert.deepEqual(JSON.parse(JSON.stringify(end)), end)
})
