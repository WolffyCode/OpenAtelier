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

test('catalog removal keeps a saved draft unsendable until the user explicitly selects a provider', async () => {
  const model = createChatModel({ draft: 'private', provider: 'removed' })
  const backend = { [methods.bootstrap]: async () => bootstrap } as Backend
  for (let attempt = 0; attempt < 2; attempt++) {
    await model.connect(backend)
    assert.equal(model.getSnapshot().provider, 'removed')
    assert.equal(model.getSnapshot().draft, 'private')
    assert.equal(model.getSnapshot().canSend, false)
    await model.send()
    assert.equal(model.getSnapshot().target, null)
  }
  model.setProvider('claude')
  assert.equal(model.getSnapshot().canSend, true)
  await model.dispose()
})
