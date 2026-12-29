import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createChatModel } from '../../src/client/model/index.ts'
import { bootstrap } from './fixtures.ts'
import { methods, type Backend } from '@openatelier/contracts-backend'

test('a restored draft keeps the catalog selection and does not send during bootstrap', async () => {
  const model = createChatModel({ draft: '  draft  ', provider: 'claude' })
  const backend = { [methods.bootstrap]: async () => bootstrap } as Backend
  await model.connect(backend)
  assert.equal(model.getSnapshot().provider, 'claude')
  assert.equal(model.getSnapshot().draft, '  draft  ')
  assert.equal(model.getSnapshot().target, null)
  assert.equal(model.getSnapshot().pending, null)
  await model.dispose()
})
